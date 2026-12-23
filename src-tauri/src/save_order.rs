//! A newer key change always wins (0.17.0 release hold, item 6).
//!
//! Every save runs on a blocking thread of its own, so nothing about the threads says which one ends last. A slow save
//! (a keychain prompt, a busy station) that finished after its correction left the older key in the keychain AND in the
//! station; a failed one put the key before it back over the newer. So one credential's changes stand in one line, in
//! the order the commands arrived. A change holds its turn over the WHOLE of it: reading what was there, the keychain
//! write, the push to the station, and both rollbacks. Two providers stand in two lines and never wait for each other.
//!
//! A change that waits longer than its limit is refused, with nothing touched. It never goes past the one before it.
//!
//! No Tauri and no keychain in here: the store and the station come in as closures, so the tests below run the same
//! sequence the commands run. test/native-process-ownership compiles this file by path, so they run in CI.
use std::collections::{BTreeMap, VecDeque};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// How long a change waits for the one before it. A push has 5 s to answer and its rollback 5 more; a keychain that
/// waits on a prompt can take as long as the person does.
pub(crate) const SAVE_WAIT: Duration = Duration::from_secs(20);

/// The refusal, in the words the page uses for the same thing (frontend/app/harness.js `store`).
pub(crate) const STILL_SAVING: &str = "Not saved: the change before this one is still being saved. If your computer is asking to unlock its saved passwords, answer that first, then try again.";
const ERASED: &str = "Not saved: StarNet was erased while this was waiting.";

/// The shell's one line per credential (`openai`, `channel:telegram`, `credits`).
pub(crate) static SAVES: SaveOrder = SaveOrder::new();

pub(crate) struct SaveOrder {
    line: Mutex<Line>,
    moved: Condvar,
}

struct Line {
    next: u64,
    waiting: BTreeMap<String, VecDeque<u64>>,
    running: usize,
    holds: usize,
    // tickets below this one were waiting when the station was erased: what they carry must not come back after it
    dropped_below: u64,
}

impl SaveOrder {
    pub(crate) const fn new() -> Self {
        SaveOrder {
            line: Mutex::new(Line {
                next: 1,
                waiting: BTreeMap::new(),
                running: 0,
                holds: 0,
                dropped_below: 0,
            }),
            moved: Condvar::new(),
        }
    }

    fn line(&self) -> MutexGuard<'_, Line> {
        self.line.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Take a place in this credential's line. Called where the command arrives, before its work moves to a thread.
    pub(crate) fn arrive(&'static self, slot: &str) -> Place {
        let mut line = self.line();
        let ticket = line.next;
        line.next += 1;
        line.waiting.entry(slot.to_string()).or_default().push_back(ticket);
        Place { order: self, slot: slot.to_string(), ticket, running: false }
    }

    /// No change starts while the hold lives; waits up to `limit` for the ones that already run. `quiet` says whether
    /// they ended. For whoever reads or removes every credential at once (a station start, ERASE EVERYTHING).
    pub(crate) fn hold(&'static self, limit: Duration) -> Hold {
        let until = Instant::now() + limit;
        let mut line = self.line();
        line.holds += 1;
        while line.running > 0 {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            line = self.moved.wait_timeout(line, left).unwrap_or_else(|p| p.into_inner()).0;
        }
        Hold { order: self, quiet: line.running == 0 }
    }
}

/// A place in line. Leaving (a refused change, a finished one, a thread that died) always lets the next one go.
pub(crate) struct Place {
    order: &'static SaveOrder,
    slot: String,
    ticket: u64,
    running: bool,
}

impl Place {
    /// Wait for this change's turn: everything that arrived before it for this credential has ended.
    pub(crate) fn turn(mut self, limit: Duration) -> Result<Turn, String> {
        let until = Instant::now() + limit;
        let order = self.order;
        let mut line = order.line();
        loop {
            if self.ticket < line.dropped_below {
                return Err(self.leave_line(line, ERASED));
            }
            let first = line.waiting.get(&self.slot).and_then(|q| q.front()) == Some(&self.ticket);
            if first && line.holds == 0 {
                line.running += 1;
                self.running = true;
                drop(line);
                return Ok(Turn { _place: self });
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(self.leave_line(line, STILL_SAVING));
            }
            line = order.moved.wait_timeout(line, left).unwrap_or_else(|p| p.into_inner()).0;
        }
    }

    // the guard goes before `self` does: Drop takes the same lock
    fn leave_line(&self, line: MutexGuard<'_, Line>, why: &str) -> String {
        drop(line);
        why.to_string()
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let mut line = self.order.line();
        let empty = match line.waiting.get_mut(&self.slot) {
            Some(q) => {
                q.retain(|t| *t != self.ticket);
                q.is_empty()
            }
            None => false,
        };
        if empty {
            line.waiting.remove(&self.slot);
        }
        if self.running {
            line.running -= 1;
        }
        drop(line);
        self.order.moved.notify_all();
    }
}

/// This change's turn. While it lives, no other change of the same credential reads, writes or tells the station.
pub(crate) struct Turn {
    _place: Place,
}

impl Turn {
    /// One whole change: remember what is there, write the new value, tell the station. When the station does not take
    /// it, both go back to what was there, still inside this turn; a part that would not go back is named.
    /// `tell(value, true)` is the call that puts the station back.
    pub(crate) fn replace<T>(
        &self,
        previous: impl FnOnce() -> T,
        next: T,
        keep: impl Fn(&T) -> Result<(), String>,
        tell: impl Fn(&T, bool) -> Result<(), String>,
    ) -> Result<(), String> {
        let previous = previous();
        keep(&next)?;
        if let Err(e) = tell(&next, false) {
            let mut failures = Vec::new();
            if let Err(restore) = keep(&previous) {
                failures.push(format!("keychain restore failed: {restore}"));
            }
            if let Err(restore) = tell(&previous, true) {
                failures.push(format!("sidecar restore failed: {restore}"));
            }
            return Err(rollback_error(e, failures));
        }
        Ok(())
    }
}

pub(crate) struct Hold {
    order: &'static SaveOrder,
    /// every change that was already running ended in time
    pub(crate) quiet: bool,
}

impl Hold {
    /// Refuse every change that is waiting now (ERASE EVERYTHING): a key typed before the erase must not land after it.
    pub(crate) fn drop_waiting(&self) {
        let mut line = self.order.line();
        line.dropped_below = line.next;
        drop(line);
        self.order.moved.notify_all();
    }
}

impl Drop for Hold {
    fn drop(&mut self) {
        self.order.line().holds -= 1;
        self.order.moved.notify_all();
    }
}

pub(crate) fn rollback_error(primary: String, failures: Vec<String>) -> String {
    if failures.is_empty() {
        primary
    } else {
        format!("{primary}; rollback incomplete: {}", failures.join("; "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::sync::Arc;
    use std::thread::{self, JoinHandle};

    const LONG: Duration = Duration::from_secs(10);

    /// One keychain and one station, both plain maps. A value named in `gates` waits inside the keychain write until it is
    /// let go; one named in `refused` is written and then refused by the station, as a rejected push is.
    #[derive(Default)]
    struct World {
        keychain: Mutex<HashMap<String, String>>,
        station: Mutex<HashMap<String, String>>,
        gates: Mutex<HashMap<String, Receiver<()>>>,
        refused: Vec<&'static str>,
        steps: Mutex<Vec<String>>,
    }

    impl World {
        fn gate(&self, value: &str) -> Sender<()> {
            let (open, wait) = channel();
            self.gates.lock().unwrap().insert(value.to_string(), wait);
            open
        }
        fn put(map: &Mutex<HashMap<String, String>>, slot: &str, value: &str) {
            let mut map = map.lock().unwrap();
            if value.is_empty() {
                map.remove(slot);
            } else {
                map.insert(slot.to_string(), value.to_string());
            }
        }
        fn left(&self, slot: &str) -> (String, String) {
            let of = |m: &Mutex<HashMap<String, String>>| m.lock().unwrap().get(slot).cloned().unwrap_or_default();
            (of(&self.keychain), of(&self.station))
        }
        fn step(&self, what: String) {
            self.steps.lock().unwrap().push(what);
        }
    }

    fn order() -> &'static SaveOrder {
        Box::leak(Box::new(SaveOrder::new()))
    }

    /// What a command does: arrive on the caller's thread, then the whole change on a thread of its own.
    fn save(order: &'static SaveOrder, world: &Arc<World>, slot: &'static str, value: &'static str, wait: Duration) -> JoinHandle<Result<(), String>> {
        let place = order.arrive(slot);
        let world = world.clone();
        thread::spawn(move || {
            let turn = place.turn(wait)?;
            world.step(format!("{slot} {value} starts"));
            let out = turn.replace(
                || world.keychain.lock().unwrap().get(slot).cloned().unwrap_or_default(),
                value.to_string(),
                |v| {
                    let gate = world.gates.lock().unwrap().remove(v.as_str());
                    if let Some(gate) = gate {
                        let _ = gate.recv_timeout(LONG);
                    }
                    World::put(&world.keychain, slot, v);
                    Ok(())
                },
                |v, _| {
                    if world.refused.contains(&v.as_str()) {
                        return Err(format!("the station refused {v}"));
                    }
                    World::put(&world.station, slot, v);
                    Ok(())
                },
            );
            world.step(format!("{slot} {value} ends"));
            out
        })
    }

    fn both(value: &str) -> (String, String) {
        (value.to_string(), value.to_string())
    }

    #[test]
    fn a_slow_first_save_never_lands_on_its_correction() {
        let (order, world) = (order(), Arc::new(World::default()));
        let open = world.gate("wrong");
        let first = save(order, &world, "openai", "wrong", LONG);
        let second = save(order, &world, "openai", "right", LONG);
        thread::sleep(Duration::from_millis(80));
        assert_eq!(*world.steps.lock().unwrap(), vec!["openai wrong starts"], "the correction waits, untouched");
        open.send(()).unwrap();
        assert_eq!((first.join().unwrap(), second.join().unwrap()), (Ok(()), Ok(())));
        assert_eq!(world.left("openai"), both("right"), "keychain and station both end on the newer key");
    }

    #[test]
    fn a_failed_first_save_is_rolled_back_before_the_next_one_starts() {
        let (order, world) = (order(), Arc::new(World { refused: vec!["bad"], ..Default::default() }));
        World::put(&world.keychain, "openai", "old");
        World::put(&world.station, "openai", "old");
        let open = world.gate("bad");
        let first = save(order, &world, "openai", "bad", LONG);
        let second = save(order, &world, "openai", "right", LONG);
        thread::sleep(Duration::from_millis(50));
        open.send(()).unwrap();
        assert_eq!(first.join().unwrap(), Err("the station refused bad".to_string()));
        assert_eq!(second.join().unwrap(), Ok(()));
        assert_eq!(world.left("openai"), both("right"), "the rollback never comes back over the newer key");
        assert_eq!(
            *world.steps.lock().unwrap(),
            vec!["openai bad starts", "openai bad ends", "openai right starts", "openai right ends"]
        );
        // …and with nothing after it, the failed one leaves exactly what was there before
        assert!(save(order, &world, "openai", "bad", LONG).join().unwrap().is_err());
        assert_eq!(world.left("openai"), both("right"));
    }

    #[test]
    fn a_clear_after_a_save_leaves_nothing_and_a_save_after_a_clear_stays() {
        let (order, world) = (order(), Arc::new(World::default()));
        let open = world.gate("key");
        let first = save(order, &world, "openai", "key", LONG);
        let clear = save(order, &world, "openai", "", LONG);
        thread::sleep(Duration::from_millis(50));
        open.send(()).unwrap();
        first.join().unwrap().unwrap();
        clear.join().unwrap().unwrap();
        assert_eq!(world.left("openai"), both(""));
        let open = world.gate("");
        let clear = save(order, &world, "openai", "", LONG);
        let again = save(order, &world, "openai", "again", LONG);
        thread::sleep(Duration::from_millis(50));
        open.send(()).unwrap();
        clear.join().unwrap().unwrap();
        again.join().unwrap().unwrap();
        assert_eq!(world.left("openai"), both("again"));
    }

    #[test]
    fn many_replacements_end_on_the_last_one_whatever_each_takes() {
        const KEYS: [&str; 8] = ["k0", "k1", "k2", "k3", "k4", "k5", "k6", "k7"];
        for round in 0..5usize {
            let (order, world) = (order(), Arc::new(World { refused: vec!["k2", "k5"], ..Default::default() }));
            let all: Vec<_> = KEYS
                .iter()
                .enumerate()
                .map(|(i, key)| {
                    let open = world.gate(key);
                    let slow = Duration::from_millis(((i * 7 + round * 3) % 11) as u64);
                    thread::spawn(move || {
                        thread::sleep(slow);
                        let _ = open.send(());
                    });
                    save(order, &world, "openai", key, LONG)
                })
                .collect();
            for (key, one) in KEYS.iter().zip(all) {
                assert_eq!(one.join().unwrap().is_ok(), !["k2", "k5"].contains(key), "{key}");
            }
            assert_eq!(world.left("openai"), both("k7"), "round {round}");
        }
    }

    #[test]
    fn two_providers_do_not_wait_for_each_other() {
        let (order, world) = (order(), Arc::new(World::default()));
        let open = world.gate("stuck");
        let stuck = save(order, &world, "openai", "stuck", LONG);
        thread::sleep(Duration::from_millis(30));
        assert_eq!(save(order, &world, "groq", "fine", Duration::from_millis(500)).join().unwrap(), Ok(()));
        assert_eq!((world.left("groq"), world.left("openai")), (both("fine"), both("")), "saved while the other is still open");
        open.send(()).unwrap();
        stuck.join().unwrap().unwrap();
        assert_eq!(world.left("openai"), both("stuck"));
    }

    #[test]
    fn a_change_that_waits_too_long_is_refused_untouched_and_the_line_goes_on() {
        let (order, world) = (order(), Arc::new(World::default()));
        let open = world.gate("stuck");
        let stuck = save(order, &world, "openai", "stuck", LONG);
        thread::sleep(Duration::from_millis(30));
        assert_eq!(save(order, &world, "openai", "late", Duration::from_millis(60)).join().unwrap(), Err(STILL_SAVING.to_string()));
        let third = save(order, &world, "openai", "third", LONG);
        thread::sleep(Duration::from_millis(30));
        open.send(()).unwrap();
        stuck.join().unwrap().unwrap();
        third.join().unwrap().unwrap();
        assert_eq!(world.left("openai"), both("third"));
        assert!(!world.steps.lock().unwrap().iter().any(|s| s.contains("late")), "the refused change never started");
        assert!(order.line().waiting.is_empty() && order.line().running == 0, "and nobody is left in line");
    }

    #[test]
    fn a_rollback_that_cannot_finish_is_named() {
        let turn = order().arrive("openai").turn(LONG).unwrap();
        let out = turn.replace(
            || "old",
            "new",
            |v| if *v == "old" { Err("locked".into()) } else { Ok(()) },
            |_, putting_back| Err(if putting_back { "still down".into() } else { "station down".into() }),
        );
        assert_eq!(
            out,
            Err("station down; rollback incomplete: keychain restore failed: locked; sidecar restore failed: still down".into())
        );
    }

    #[test]
    fn a_hold_waits_for_the_running_change_and_an_erase_drops_the_waiting_ones() {
        let (order, world) = (order(), Arc::new(World::default()));
        let open = world.gate("running");
        let running = save(order, &world, "openai", "running", LONG);
        thread::sleep(Duration::from_millis(30));
        assert!(!order.hold(Duration::from_millis(40)).quiet, "a hold says when a change would not end");
        let waiting = save(order, &world, "openai", "waiting", LONG);
        open.send(()).unwrap();
        let hold = order.hold(LONG);
        assert!(hold.quiet);
        // the waiting one may have run before the hold: what matters is that nothing starts from here on
        let after_hold = world.steps.lock().unwrap().len();
        let blocked = save(order, &world, "groq", "blocked", LONG);
        thread::sleep(Duration::from_millis(60));
        assert_eq!(world.steps.lock().unwrap().len(), after_hold, "nothing starts while a station start or an erase holds the line");
        hold.drop_waiting();
        assert_eq!(blocked.join().unwrap(), Err(ERASED.to_string()));
        drop(hold);
        running.join().unwrap().unwrap();
        let _ = waiting.join().unwrap();
        assert_eq!(save(order, &world, "groq", "new", LONG).join().unwrap(), Ok(()), "a key typed after the erase is saved");
        assert_eq!(world.left("groq"), both("new"));
    }

    #[test]
    fn rollback_errors_never_hide_incomplete_restoration() {
        assert_eq!(
            rollback_error("push failed".to_string(), Vec::new()),
            "push failed"
        );
        assert_eq!(
            rollback_error(
                "push failed".to_string(),
                vec!["keychain restore failed".to_string()],
            ),
            "push failed; rollback incomplete: keychain restore failed"
        );
    }
}
