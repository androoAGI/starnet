//! A step of startup that can wait on the person says so in startup.log (b9a241fc, gh#203).
//!
//! The engine starts with the saved keys in its environment, so it waits for the computer's credential store. That store
//! can ask first: macOS shows "StarNet wants to use your confidential information" after an app's signature changed, a
//! locked keyring asks for its password. Until someone answers, the read does not return, and startup.log used to end at
//! `spawn_sidecar root=…` with nothing to say what it was waiting for. There is no safe time limit to put on the read
//! itself: an engine started without the keys would tell the person they have none. So the wait stays and is named.

use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

/// Run `work` on this thread. When it has not ended after `limit`, `slow` runs once, on a thread of its own; when it ends
/// after that, `late` is told how long it took.
pub(crate) fn watched<T>(
    limit: Duration,
    slow: impl FnOnce() + Send + 'static,
    late: impl FnOnce(Duration),
    work: impl FnOnce() -> T,
) -> T {
    let began = Instant::now();
    let (done, wait) = channel::<()>();
    let watcher = std::thread::spawn(move || {
        let ran_out = matches!(wait.recv_timeout(limit), Err(RecvTimeoutError::Timeout));
        if ran_out {
            slow();
        }
        ran_out
    });
    let out = work();
    drop(done);
    if watcher.join().unwrap_or(false) {
        late(began.elapsed());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::watched;
    use std::sync::{mpsc::channel, Arc, Mutex};
    use std::time::Duration;

    #[test]
    fn a_wait_is_named_while_it_still_waits_and_again_when_it_ends() {
        let said = Arc::new(Mutex::new(Vec::new()));
        let (answer, prompt) = channel::<()>();
        let (first, second) = (said.clone(), said.clone());
        let read = watched(
            Duration::from_millis(20),
            move || {
                first.lock().unwrap().push("waiting");
                answer.send(()).unwrap(); // the person answers only after the line is written
            },
            |_| second.lock().unwrap().push("answered"),
            || prompt.recv_timeout(Duration::from_secs(10)).map(|_| "the key"),
        );
        assert_eq!(read, Ok("the key"), "the wait itself is never cut short");
        assert_eq!(*said.lock().unwrap(), ["waiting", "answered"]);
    }

    #[test]
    fn a_quick_read_says_nothing() {
        let said = Arc::new(Mutex::new(0));
        let (a, b) = (said.clone(), said.clone());
        assert_eq!(watched(Duration::from_secs(10), move || *a.lock().unwrap() += 1, |_| *b.lock().unwrap() += 1, || 7), 7);
        assert_eq!(*said.lock().unwrap(), 0);
    }
}
