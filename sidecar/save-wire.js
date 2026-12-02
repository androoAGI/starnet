/* sidecar/save-wire.js — what POST /api/save (and /api/save/adopt) answer when a save cannot be taken, by NAME.

   The page's save light and the update drain say why the newest save is not in the station file. They can only be honest
   when the station says which failure it was (10-26 reliability audit, B3 station saves; gh#121, starnet-releases#4):
     • a body over the station file's 16 MiB cap was answered 400 'bad json' — the page called it a failed disk;
     • every failed write was answered 400 with the error text, and the page told the user to "check disk space" for all
       of them, on machines with plenty of disk.
   Now an over-cap body is a 413 that says it is too large, and a failed write carries the errno it failed with. Only ENOSPC
   (the disk is full) and EPERM/EACCES (the folder refused the write) are disk causes; any other failure is named as what it
   was, never as the disk. Pure: no I/O, no host state. */
'use strict';

// Measured long-haul boundary: 5,000 three-turn workstreams serialize to ~8.47 MiB. An explicit 16 MiB ceiling (roughly
// 9,000 at that density) instead of resetting a valid 30-90 day save at the former 8 MiB limit.
const SAVE_BODY_MAX = 16 << 20;
// What POST /api/save READS (GH #207): a save over SAVE_BODY_MAX is still read, up to this, so the station can pack the rows its own
// transcript holds (sidecar/save-pack.js) and write it when the packed save fits SAVE_BODY_MAX. The station FILE stays bounded by
// SAVE_BODY_MAX; only the request may be larger. Past this the body is not read (a 413, as before).
const SAVE_READ_MAX = 64 << 20;

// the 413 a save body over SAVE_BODY_MAX gets (the route answers it; the body is not read past the cap)
// (packed: the station first packed what its transcript holds, and the save was still too large: { rows, bytes } says how far it got)
function tooLargeReply(packed) {
  const out = { ok: false, tooLarge: true, limitBytes: SAVE_BODY_MAX,
    error: 'this station save is larger than the 16 MiB the station file takes, so it was not saved' };
  if (packed && typeof packed === 'object') out.stationPacked = { rows: Number(packed.rows) || 0, bytes: Number(packed.bytes) || 0 };
  return out;
}

// ENOSPC: the disk holding the station file is full. EPERM/EACCES: the folder (or the file) refused the write.
const DISK_CODES = { ENOSPC: 'diskFull', EPERM: 'diskDenied', EACCES: 'diskDenied' };

// a failed station-file write, named: { status, body } for the route to answer. An errno failure is the station's own
// (5xx) and carries its code; the cause names the disk only for the codes above. Anything else (a validation throw) stays
// a 400 with its message, as before.
function writeFailureReply(e) {
  const message = String((e && e.message) || 'save failed');
  const code = e && typeof e.code === 'string' && /^E[A-Z0-9]{2,20}$/.test(e.code) ? e.code : null;
  if (!code) return { status: 400, body: { ok: false, error: message } };
  const disk = DISK_CODES[code] || null;
  return { status: 500, body: Object.assign({ ok: false, error: message, code }, disk ? { cause: disk } : {}) };
}

module.exports = { SAVE_BODY_MAX, SAVE_READ_MAX, tooLargeReply, writeFailureReply, DISK_CODES };
