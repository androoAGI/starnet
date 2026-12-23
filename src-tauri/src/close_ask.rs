//! Closing the window while an agent works asks first (0.17.0 release hold, item 26a).
//!
//! The page has had the question since GB-4 (quitguard.js: STAY / CLOSE ANYWAY). It never reached anyone: the shell hides
//! the window the moment the X is pressed, and with no routine, chat app, away work or terminal to stay for it quit, with
//! the card drawn behind a window nobody could see. The station now says how many agents are working and decide_close asks.
//!
//! Words this computer could not keep (its storage is full) are on the page only. The page says so in advance
//! (starnet_unsaved_work), and a close that would lose them asks the same way. So does Quit beside the clock; the end of a
//! terminal session, which opens no window, keeps StarNet running instead; an update looks a last time after its download.
//!
//! Asking must never cost the way out. The page answers when the card is up; an ask nobody answered (a page that crashed,
//! hung or never loaded) is the last one, and the next close closes.

use std::sync::atomic::{AtomicBool, Ordering};

/// The page event that puts the card up, `{ working, unsaved }` (quitguard.js SHELL_ASKS).
pub(crate) const CLOSE_ASK_EVENT: &str = "starnet-close-asks";

#[derive(Default)]
pub(crate) struct CloseAsk {
    unanswered: AtomicBool,
    unsaved: AtomicBool,
}

impl CloseAsk {
    /// A close that would end the runs of `working` agents, or lose words nobody could keep: ask? True marks the ask as
    /// waiting for the page's answer.
    pub(crate) fn begin(&self, working: u64) -> bool {
        (working > 0 || self.unsaved()) && !self.unanswered.swap(true, Ordering::SeqCst)
    }

    /// The page holds words that exist nowhere else, or no longer does.
    pub(crate) fn set_unsaved(&self, unsaved: bool) {
        self.unsaved.store(unsaved, Ordering::SeqCst);
    }

    pub(crate) fn unsaved(&self) -> bool {
        self.unsaved.load(Ordering::SeqCst)
    }

    /// The page says the card is on screen: the way out is its CLOSE ANYWAY, and a later close may ask again.
    pub(crate) fn shown(&self) {
        self.unanswered.store(false, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nobody_working_is_never_asked_about() {
        let ask = CloseAsk::default();
        assert!(!ask.begin(0));
        assert!(ask.begin(1), "and leaves nothing behind that would skip the first real question");
    }

    #[test]
    fn a_page_that_shows_the_card_is_asked_every_time() {
        let ask = CloseAsk::default();
        for _ in 0..3 {
            assert!(ask.begin(2));
            ask.shown();
        }
    }

    #[test]
    fn words_nobody_could_keep_are_asked_about_until_they_are_safe() {
        let ask = CloseAsk::default();
        ask.set_unsaved(true);
        assert!(ask.begin(0), "nobody works, but closing would lose them");
        ask.shown();
        assert!(ask.begin(0), "still so at the next close");
        assert!(!ask.begin(0), "a page that did not answer cannot hold the app open");
        ask.shown();
        ask.set_unsaved(false);
        assert!(!ask.begin(0), "saved since: nothing to ask");
    }

    #[test]
    fn a_page_that_never_answers_cannot_hold_the_app_open() {
        let ask = CloseAsk::default();
        assert!(ask.begin(1), "the first close asks");
        assert!(!ask.begin(1), "no answer came: the next close closes");
    }
}
