//! How the page's startup ended reaches startup.log (gh#203).
//!
//! The page-boot line (boot_report.rs) is sent at DOMContentLoaded, before the page starts the station. A startup that
//! threw, or waited on something that never answered, left nothing after it: a Mac stuck on "establishing local uplink"
//! logged only "page-boot: passed". frontend/app/bootguard.js now watches app.js's startup and reports how it ended:
//! passed (the screen it reached and how long it took), STUCK (a step still running past the page's bound) or FAILED (the
//! error's type name, and the station file and line it came from). This module sanitizes that and formats ONE line:
//!
//!   page-start: passed · on screen-game after 3.1 s
//!   page-start: passed · on screen-game after 74.0 s · 1 step was stuck first
//!   page-start: STUCK · step "save" has not finished after 45.0 s
//!   page-start: FAILED · TypeError at app/cloudsave.js:930 during step "save"
//!
//! Only step ids, screen ids, durations, counts, error type names, station paths and line numbers pass; a report with
//! anything else in those fields is dropped, and the line says so without repeating it. Unknown fields are ignored, never
//! logged. It shares boot_report's per-process line budget. Diagnostic only: nothing waits on it and nothing is refused
//! because of it.
//!
//! serde_json + std + boot_report's validators only, and nothing from main.rs.

use crate::boot_report::{error_kind, station_path, Budget};
use serde_json::Value;

/// The longest startup a report may describe (a day: a machine that slept through startup still reports).
const MAX_MS: u64 = 86_400_000;
const MAX_STALLS: u64 = 10_000;
const MAX_LINE_NUMBER: u64 = 10_000_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// startup finished: the screen it left showing (None when the page could not name one) and how many steps were
    /// reported stuck on the way
    Passed { screen: Option<String>, stalls: u32 },
    /// a step is still running past the page's bound
    Stuck,
    /// startup threw: the error's type name, and the first station file and line of its stack (None when it named none)
    Failed {
        kind: String,
        at: Option<(String, u32)>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StartReport {
    pub outcome: Outcome,
    /// the step startup was on (the last one, for a startup that passed)
    pub step: String,
    /// passed and failed: since startup began; stuck: since the step began
    pub ms: u64,
}

/// `save`, `first-run`: a lowercase step id app.js names (bootguard keeps the same shape).
fn step_id(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=24).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `screen-game`, `screen-connect`: the id of one of the page's screens.
fn screen_id(s: &str) -> bool {
    s.len() <= 48
        && s.strip_prefix("screen-").is_some_and(|rest| {
            !rest.is_empty()
                && rest
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        })
}

fn whole(v: Option<&Value>, max: u64, missing: &'static str, range: &'static str) -> Result<Option<u64>, &'static str> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(n) => match n.as_u64() {
            Some(n) if n <= max => Ok(Some(n)),
            Some(_) => Err(range),
            None => Err(missing),
        },
    }
}

/// The report as bootguard sends it, or why it was refused (a fixed phrase: nothing of the page's is repeated).
pub fn sanitize(v: &Value) -> Result<StartReport, &'static str> {
    if !v.is_object() {
        return Err("the report is not an object");
    }
    let step = v.get("step").and_then(Value::as_str).unwrap_or("");
    if !step_id(step) {
        return Err("the step is not a step id");
    }
    let ms = whole(v.get("ms"), MAX_MS, "the duration is not a whole number", "the duration is out of range")?
        .ok_or("the duration is missing")?;
    let outcome = match v.get("outcome").and_then(Value::as_str) {
        Some("passed") => {
            let screen = match v.get("screen") {
                None | Some(Value::Null) => None,
                Some(s) => match s.as_str() {
                    Some(s) if screen_id(s) => Some(s.to_string()),
                    _ => return Err("the screen is not a screen id"),
                },
            };
            let stalls = whole(v.get("stalls"), MAX_STALLS, "the stall count is not a whole number", "the stall count is out of range")?
                .unwrap_or(0) as u32;
            Outcome::Passed { screen, stalls }
        }
        Some("stuck") => Outcome::Stuck,
        Some("failed") => {
            let kind = v.get("kind").and_then(Value::as_str).unwrap_or("");
            if !error_kind(kind) {
                return Err("the error kind is not an error type name");
            }
            let line = whole(v.get("line"), MAX_LINE_NUMBER, "a line number is not a whole number", "a line number is out of range")?;
            let at = match v.get("file") {
                None | Some(Value::Null) => {
                    if line.is_some() {
                        return Err("a line number came without a file");
                    }
                    None
                }
                Some(f) => match f.as_str() {
                    Some(file) if station_path(file) => Some((file.to_string(), line.unwrap_or(0) as u32)),
                    _ => return Err("the error's file is not a station path"),
                },
            };
            Outcome::Failed {
                kind: kind.to_string(),
                at,
            }
        }
        _ => return Err("the outcome is not passed, stuck or failed"),
    };
    Ok(StartReport {
        outcome,
        step: step.to_string(),
        ms,
    })
}

fn seconds(ms: u64) -> String {
    format!("{}.{} s", ms / 1000, (ms % 1000) / 100)
}

/// The one startup.log line for a sanitized report.
pub fn format_line(r: &StartReport) -> String {
    match &r.outcome {
        Outcome::Passed { screen, stalls } => {
            let mut line = match screen {
                Some(s) => format!("page-start: passed · on {s} after {}", seconds(r.ms)),
                None => format!("page-start: passed · after {}", seconds(r.ms)),
            };
            match stalls {
                0 => {}
                1 => line.push_str(" · 1 step was stuck first"),
                n => line.push_str(&format!(" · {n} steps were stuck first")),
            }
            line
        }
        Outcome::Stuck => format!(
            "page-start: STUCK · step \"{}\" has not finished after {}",
            r.step,
            seconds(r.ms)
        ),
        Outcome::Failed { kind, at } => match at {
            Some((file, 0)) => format!("page-start: FAILED · {kind} in {file} during step \"{}\"", r.step),
            Some((file, line)) => format!("page-start: FAILED · {kind} at {file}:{line} during step \"{}\"", r.step),
            None => format!("page-start: FAILED · {kind} during step \"{}\"", r.step),
        },
    }
}

/// The line to write for one report, or None once the budget is spent.
pub fn accept(report: &Value, budget: &Budget) -> Option<String> {
    if !budget.take() {
        return None;
    }
    Some(match sanitize(report) {
        Ok(r) => format_line(&r),
        Err(why) => format!("page-start: the page sent a startup report that was dropped ({why})"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::boot_report::MAX_LINES;
    use serde_json::json;

    fn line(v: Value) -> String {
        accept(&v, &Budget::new()).unwrap()
    }

    #[test]
    fn a_startup_that_finished_names_its_screen_and_time() {
        assert_eq!(
            line(json!({ "outcome": "passed", "step": "station", "ms": 3149, "stalls": 0, "screen": "screen-game" })),
            "page-start: passed · on screen-game after 3.1 s"
        );
        assert_eq!(
            line(json!({ "outcome": "passed", "step": "station", "ms": 74012, "stalls": 1, "screen": "screen-game" })),
            "page-start: passed · on screen-game after 74.0 s · 1 step was stuck first"
        );
        assert_eq!(
            line(json!({ "outcome": "passed", "step": "resume", "ms": 900, "stalls": 2 })),
            "page-start: passed · after 0.9 s · 2 steps were stuck first"
        );
    }

    #[test]
    fn a_stuck_step_is_named_with_how_long_it_has_run() {
        assert_eq!(
            line(json!({ "outcome": "stuck", "step": "save", "ms": 45003 })),
            "page-start: STUCK · step \"save\" has not finished after 45.0 s"
        );
    }

    #[test]
    fn a_failed_startup_names_the_error_type_file_and_line() {
        assert_eq!(
            line(json!({ "outcome": "failed", "step": "save", "ms": 2100, "kind": "TypeError", "file": "app/cloudsave.js", "line": 930 })),
            "page-start: FAILED · TypeError at app/cloudsave.js:930 during step \"save\""
        );
        assert_eq!(
            line(json!({ "outcome": "failed", "step": "first-run", "ms": 10, "kind": "Error", "file": "app/app.js" })),
            "page-start: FAILED · Error in app/app.js during step \"first-run\""
        );
        assert_eq!(
            line(json!({ "outcome": "failed", "step": "keys", "ms": 10, "kind": "RangeError" })),
            "page-start: FAILED · RangeError during step \"keys\""
        );
    }

    #[test]
    fn only_ids_counts_kinds_paths_and_lines_pass() {
        let budget = Budget::new();
        let dropped = |v: Value| {
            let l = accept(&v, &budget).unwrap();
            assert!(
                l.starts_with("page-start: the page sent a startup report that was dropped ("),
                "{l}"
            );
            assert!(!l.contains("SECRET") && !l.contains("sk-"), "{l}");
        };
        for step in ["SECRET", "save; sk-SECRET", "", "Save", "a-very-long-step-id-SECRET-x", "save\nSECRET"] {
            dropped(json!({ "outcome": "stuck", "step": step, "ms": 1 }));
        }
        for screen in ["screen-", "game", "screen-SECRET", "screen-a b", "screen-x?ticket=SECRET"] {
            dropped(json!({ "outcome": "passed", "step": "station", "ms": 1, "screen": screen }));
        }
        for kind in ["TypeError: sk-SECRET", "SECRETS", "typeError", ""] {
            dropped(json!({ "outcome": "failed", "step": "save", "ms": 1, "kind": kind }));
        }
        for file in ["../SECRET.js", "C:\\Users\\SECRET\\a.js", "app/a.js?ticket=SECRET", "/app/a.js", "assets/sk-SECRET.js"] {
            dropped(json!({ "outcome": "failed", "step": "save", "ms": 1, "kind": "TypeError", "file": file, "line": 1 }));
        }
        dropped(json!({ "outcome": "failed", "step": "save", "ms": 1, "kind": "TypeError", "line": 5 }));
        dropped(json!({ "outcome": "failed", "step": "save", "ms": 1, "kind": "TypeError", "file": "app/a.js", "line": "SECRET" }));
        dropped(json!({ "outcome": "SECRET", "step": "save", "ms": 1 }));
        dropped(json!({ "outcome": "stuck", "step": "save" }));
        dropped(json!({ "outcome": "stuck", "step": "save", "ms": 1.5 }));
        dropped(json!({ "outcome": "stuck", "step": "save", "ms": MAX_MS + 1 }));
        dropped(json!({ "outcome": "passed", "step": "save", "ms": 1, "stalls": -1 }));
        dropped(json!("SECRET"));
        // unknown fields never reach the log
        let l = accept(
            &json!({ "outcome": "stuck", "step": "save", "ms": 45000, "message": "sk-SECRET", "text": "SECRET" }),
            &budget,
        )
        .unwrap();
        assert_eq!(l, "page-start: STUCK · step \"save\" has not finished after 45.0 s");
    }

    #[test]
    fn the_line_budget_is_shared_and_bounded() {
        let budget = Budget::new();
        for _ in 0..MAX_LINES {
            assert!(accept(&json!({ "outcome": "stuck", "step": "save", "ms": 1 }), &budget).is_some());
        }
        assert_eq!(accept(&json!({ "outcome": "stuck", "step": "save", "ms": 1 }), &budget), None);
    }
}
