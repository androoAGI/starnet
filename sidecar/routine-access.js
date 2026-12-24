/* sidecar/routine-access.js — WHAT A SCHEDULE'S NEXT RUN REALLY GETS OF THE ACCESS SAVED ON IT.

   A person lets a schedule use the terminal, their connected accounts or images with nobody watching, for the model, endpoint, agent
   instructions and skills it runs on at that moment (its drive: index.js routineDriveFor). A run whose drive has moved goes without that
   access. The card used to follow a rule of its own, the model alone: after an agent was renamed its schedule still showed the terminal while
   every run went without it, and a Full Access agent's said "access paused" while its runs, which need no saved access, had everything
   (0.17 review C5, C6). This is the one rule, read by the run (runOnceCore), the list (GET /api/cron) and the edit route.

   IMAGES CAN HAVE A YES OF THEIR OWN. One stamp (job.grantDrive) covered all saved access, so ALLOW IMAGES on a schedule running without its
   terminal and accounts renewed the stamp for those too, behind a dialog that asked about images. A yes for images alone, given while other
   access is withheld, is now stamped beside it (job.imagesDrive) and covers nothing else. A yes for everything drops that second stamp.

   Pure: the caller reads the record, the drive and the agent's power, and hands them in. */
'use strict';

const IMAGES = 'studio';
const NAMES = { workbench: 'the terminal', connectors: 'your connected accounts', studio: 'images' };
const DRIVE_RE = /^d1:[0-9a-f]{32}:(?:[0-9a-f]{32}|-)(?::[0-9a-f]{32})?$/;

/* null while a yes given for the drive `stamp` still stands on the drive `now`, else which part moved and why, in the run's words.
   A '-' endpoint is one the station could not know then: it binds nothing. */
function movedFrom(stamp, now, model, provider) {
  if (typeof stamp !== 'string' || !DRIVE_RE.test(stamp)) return { kind: 'unconfirmed', why: 'the model it runs on was never confirmed with its grants' };
  if (!now) return { kind: 'unread', why: 'its agent\'s instructions and skills could not be read for this run' };
  const was = stamp.split(':'), is = String(now).split(':');
  if (was[1] !== is[1]) return { kind: 'model', why: 'it would run on ' + String(model || 'another model').slice(0, 80) + (provider ? ' (' + String(provider).slice(0, 40) + ')' : '') + ', not the model its grants were given for' };
  if (was[2] !== '-' && is[2] !== '-' && was[2] !== is[2]) return { kind: 'provider', why: 'the endpoint its provider calls changed since its grants were given' };
  // GHSA-2hpj NEW-1: the agent's instructions and the routine's skills, as the desk saw them
  if (!was[3]) return { kind: 'instructions', why: 'its agent\'s instructions and skills were never confirmed with its grants' };
  if (was[3] !== is[3]) return { kind: 'instructions', why: 'its agent\'s instructions or the skills it loads changed since its grants were given' };
  return null;
}

/* accessOf(...) -> { active, withheld, missing, kind, why }
     active    the saved access the run gets
     withheld  the saved access it does not get
     missing   the part of `withheld` its agent cannot do anyway: what the run really goes without, with the first reason in kind + why
   from
     grants        the access saved on the schedule (inputpolicy normalizeUnattendedGrants)
     held          why no saved access can be trusted right now (authoritySeal.held), if so
     scriptOnly    it calls no model, so it has no drive that could move
     stamp         the drive its access was confirmed for (job.grantDrive); imagesStamp: images' own (job.imagesDrive), if they have one
     now           the drive it runs on; nothing when that could not be read
     model, provider   what it runs on, for the words
     covered(g)    its agent can do this without saved access (Full Access) */
function accessOf(o) {
  const out = { active: [], withheld: [], missing: [], kind: '', why: '' };
  for (const g of o.grants) {
    const gone = o.held ? { kind: 'held', why: String(o.held) } : o.scriptOnly ? null
      : movedFrom(g === IMAGES && o.imagesStamp ? o.imagesStamp : o.stamp, o.now, o.model, o.provider);
    if (!gone) { out.active.push(g); continue; }
    out.withheld.push(g);
    if (o.covered && o.covered(g)) continue;
    if (!out.missing.length) { out.kind = gone.kind; out.why = gone.why; }
    out.missing.push(g);
  }
  return out;
}

/* ALLOW IMAGES on a schedule that goes without its other access: this save asks for images and nothing else. Its yes is images' own. Any other
   save that adds access to such a schedule asks about everything it would give back. */
function imagesAlone(added, held, withheld) {
  return added.length === 1 && added[0] === IMAGES && held.some(g => g !== IMAGES && withheld.indexOf(g) >= 0);
}

// what a run that went without some of it says at its start
function notice(access) {
  return 'this schedule ran without its unattended grants' + (access.active.length ? ' (' + access.missing.map(g => NAMES[g] || g).join(' and ') + ')' : '') + ': ' + access.why
    + '. Press REVIEW ACCESS on it in SCHEDULES (StarNet asks you to confirm)';
}

module.exports = { accessOf, movedFrom, imagesAlone, notice, IMAGES };
