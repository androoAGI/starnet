# StarNet Remote: the phone app, the relay and the station link

The handoff for the whole Remote build, written 2026-12-09. Code is the source of truth: every file named here
has a header comment that says more than this page, so read the header before changing a file.

## 1. What it is

StarNet runs on your computer. **StarNet Remote** puts the station in your pocket. It is a Home Screen app on your
phone that reaches your own station from anywhere, with no port forwarding and no account. From the phone you can:

- see your station: a picture drawn by the desk's own renderer, with the crew walking as their real sprites
- see what needs you, and approve or deny it (Once, This session, Deny), or answer an agent's question
- see your crew: who is idle, who is working and on what, and who is waiting on you
- give any agent a task, with pictures if you want, and watch the reply stream in live
- read every session, the same ones the desk shows, and open the files the crew delivered
- pause or resume routines
- get a push notification ("SCOUT needs your OK") even when the app is closed

**The idea:** the phone is a window onto the station, not a second station. Every word, picture and state on the
phone comes from the station over a sealed channel. The phone never draws or invents station content, and it always
says how old what it shows is (the product's truthful-telemetry law, applied to a phone).

**Who sees what:** nobody in the middle can read anything. The relay only switches sealed blobs between your phone
and your station. It holds no keys. This folder is public so anyone can check that.

## 2. Two different "phone" things (don't mix them up)

| | **StarNet Remote** (this folder) | **The station in a phone browser** |
| --- | --- | --- |
| What | A small PWA built for a phone | The full desktop UI, squeezed (`frontend/css/phone.css`, 11-26) |
| Served by | The relay, `https://remote.starnetos.com` | Your own station, e.g. over Tailscale |
| Reaches the station | Over the sealed relay channel | As the desk page itself |
| Andrew's verdict | **The one he wants.** Reskinned 12-09 on his go | 12-09: "looks awful … too clustered". Don't build on it for phones |

When Andrew says "the phone app" or "the Home Screen Remote app", he means StarNet Remote.

## 3. The three pieces

```
 PHONE (relay/app)              RELAY (relay/server.js)              STATION (sidecar/remote + frontend)
 Home Screen PWA     ── wss ──▶  Fly app starnet-relay   ◀── wss ──   the sidecar dials OUT; no inbound port
 WebCrypto keys                  routes sealed frames                 the desk page draws the station picture
 IndexedDB pairing               holds NO keys                        same functions the desktop uses
```

### The phone app: `relay/app/`

| File | What it is |
| --- | --- |
| `index.html` | One page: the pairing screen, the top bar, the view, the composer, the tab dock, the agent sheet and the full-screen station viewer |
| `app.js` (~1700 lines) | The whole app: link and reconnect, rendering every screen, approvals, the live crew animation, the viewer, push, pictures, settings |
| `app.css` | The look. The base layout is from October. **"THE 0.16 LOOK" section at the end** is the 12-09 reskin (see §8) |
| `phone-client.js` | The phone side of the sealed channel, WebCrypto only. The tests drive this **exact file** under Node, so a green test proves the real browser path |
| `store.js` | IndexedDB: the pairing (its device key is a **non-extractable** CryptoKey) and the last station picture |
| `sw.js` | The service worker: caches the app shell, delivers updates, shows push notifications (§7) |
| `manifest.webmanifest`, `icon*.png/svg` | The Home Screen install (the approved star logo) |

The font is the station's own VT323 (`frontend/assets/fonts/vt323.woff2`), served by the relay at `/vt323.woff2`.

### The relay: `relay/server.js` (+ `ws-lite.js`, a small WebSocket server with no dependencies)

- **Stations** prove who they are with their own P-256 key: they sign a challenge. Their routing id (`rid`) is a hash of
  that public key, so nobody can take over another station's id.
- **Phones** connect with `?rid=…&tok=…`. The station tells the relay which relay-pass hashes it accepts, so strangers
  can't even knock. An unpaired phone may only send a pairing request, at most 10 tries per address per 10 minutes.
- Limits: frame sizes (1 MB station, 256 KB phone, 16 KB before auth), 64 sockets per address (IPv6 counted by its
  /64), rate limits, pings. One bad request can never take the process down.
- It also **serves the phone app** over HTTPS: phone browsers only allow WebCrypto on secure pages. It gzips and ETags
  the files, and sends a strict CSP (`img-src 'self' data: blob:`, `style-src 'self'`, no third-party anything).
- `/healthz` → `{ ok, stations }`.
- The routing table lives in one process, so it must run on **ONE machine** (`--ha=false`).

### The station: `sidecar/remote/` (wired in `sidecar/index.js`, search "THE RELAY")

| File | What it does |
| --- | --- |
| `relay-client.js` | Dials out to the relay. States: off, connecting, online, offline (the desk shows these, never guessed) |
| `crypto.js` | The sealed channel: P-256 ECDH (ephemeral + static), HKDF-SHA256, AES-256-GCM, one key per direction |
| `session.js` | One authenticated phone connection. Rising sequence numbers (no replay), idle expiry after 10 minutes, at most 4 per phone |
| `devices.js` | The station identity and paired phones, in `WORKSPACES/.secrets/remote.json`. Pairing codes live in memory only |
| `gateway.js` | **The fixed menu a phone may order from** (§5). There is no "forward this HTTP request" verb, and there never will be |
| `host.js` | What each verb really does, using the SAME in-process functions as the desk. Phone runs are DETACHED from the phone |
| `approvals.js` | One registry of every open approval (desk, channel, phone), so a phone can answer any of them |
| `run-frames.js` | Turns a run's events into `run.*` frames. Desk runs are mirrored too, so a desk reply streams to the phone live |
| `view.js` | Holds the latest station picture the desk drew, plus the crew positions |
| `push.js` | Web Push (VAPID + RFC 8291), sent by the station straight to Apple/Google/Mozilla. The relay is not involved |
| `portraits.js` | An agent's sprite for the phone's crew cards |
| `voice.js`, `voice-style.js` | Voice for the AIPI-Lite desk companion (hear, speak, speech). Not used by the phone app |
| `lan.js` | A LAN test door (`STARNET_REMOTE_LAN=1`, port 8797). Developers and tests only: phone browsers can't do WebCrypto on plain http |

Desk side, in `frontend/app/`:

- `remote-devices.js`: SETTINGS › REMOTE. The Remote switch, PAIR A PHONE (QR from `qr.js`), the paired-phone list,
  approving a pending phone, and Remove.
- `remoteview.js`: while a phone is looking, this page draws a still of the station with the real renderer
  (`World.renderStill`) and posts it to `/api/remote/view`. Crew positions are sent about 5 times a second, so the
  phone animates the crew between stills. An idle station draws nothing.
- `remotesessions.js`: a conversation started on the phone (`remote_<agent>_<time>` streams) becomes a desk session,
  and shows busy while its run is live.

Environment: `STARNET_REMOTE_RELAY=<url>` points the station at another relay, and `=off` turns the relay link off.
The default is `https://remote.starnetos.com`. Nothing dials out until the Commander switches Remote on.

## 4. Pairing (what happens when you scan the QR)

1. Desk: SETTINGS › REMOTE → switch Remote on → **PAIR A PHONE**. The station makes a single-use pairing: it expires
   in 10 minutes, burns after 5 wrong proofs, and has a **128-bit secret**. The QR is a link,
   `https://remote.starnetos.com/#pair=…`. The secret rides in the URL **fragment** (field `c`), which browsers never
   send to a server.
2. Phone: the app makes its own non-extractable P-256 key, proves the secret with an HMAC bound to that key, and
   sends `{t:'pair'}` through the relay. The station answers with a device id, a **relay pass** (only its hash is
   kept) and a fingerprint.
3. **The new phone is PENDING** (GHSA-2hpj #7). The phone shows a "Phone code". The desk shows the same code, and
   someone at the desk approves the phone there. Until then the phone gets no session.
4. From then on each open is `hello` → `welcome` (fresh ephemeral keys, forward secrecy), followed by sealed `call`s
   and sealed `ev` pushes.

**iPhone quirk:** a Home Screen app keeps its OWN storage, apart from Safari. So when the link opens in Safari, the
app says: copy the link, Add to Home Screen, open StarNet from the Home Screen, Paste. Pairing happens inside the
Home Screen app.

Revoking a phone deletes its row, ends its sessions, kicks it at the relay and drops its push subscription. The phone
then shows a "removed" card. "Forget station" on the phone wipes its own pairing.

## 5. What a phone can do (the gateway verbs)

`status`, `threads`, `thread`, `send` (text + pictures), `attach` (picture parts), `stop`, `approvals`, `decide`,
`reply`, `seen`, `files`, `fetch` (sealed 256 KB chunks), `view`, `portrait`, `sprite`, `activity`, `pushKey`,
`pushOn`, `pushOff`, `pushTest`, `routines`, `routine`, `ping`, and for voice devices `hear`, `speak`, `speech`.
The full list with arguments is in the `gateway.js` header.

**Laws that bind the phone:**

- A phone approves **Once** or **This session**, or **Deny**. It never grants Always or Full Access: standing
  grants are made at the desk.
- For anything that RUNS (a command, a web request, a click, a message sent), a phone offers only Once and Deny, and
  a session answer is applied as Once (GHSA-2hpj #4).
- A phone reads only its agent's workspace, or files the station showed it. A `send` may name only pictures that
  THIS phone attached for THAT agent.
- Phone runs belong to the station. A phone that sleeps, drops or switches network mid-run changes nothing: the run
  finishes, and the phone catches up when it comes back.
- Error messages are plain sentences a person can act on.

## 6. The phone app, screen by screen

- **STATION tab**, in this order:
  - **The station picture**, in a card. A big station is framed on whoever is working. Tap it for the full-screen
    viewer: pinch to zoom, drag to look around, tap a crew member to see their nameplate. The stamp reads LIVE only
    while the link is up and the picture is fresh; otherwise it shows the picture's age.
  - **NEEDS YOU · n** (gold): the approval cards in plain words (a file name and its text, never raw JSON) and the
    agents' questions with answer boxes.
  - **CREW**: one card per agent, with its sprite and a housed lamp: idle green, working amber, needs you gold, and no
    lamp while the link is down. Each card says what the agent is doing in one word, with a clock. Tapping a card
    picks who the composer sends to.
  - **LATEST**: the one session you left off in, plus ALL n › to see the rest.
  - A notification nudge card, until you turn notifications on or dismiss it.
- **SESSIONS tab**: running work, then every conversation (the same list the desk has). Opening one shows the
  conversation: the reply streams live, the agent's steps show as plain-word lines, pictures and delivered files
  open inline, and SHOW EARLIER pages older turns in.
- **Composer**: TO (agent picker sheet), a picture button (photos are shrunk on the phone before upload), the text
  box, and the send key. A half-typed message survives the app reloading.
- **SETTINGS** (gear): Notifications, Routines (Pause and Resume), **This phone** (Station, Phone name, Phone code,
  Relay, **App version**), and Forget station.
- **Top bar**: back, the title, and the **link lamp**: CONNECTING, LINKED, OFFLINE · how long ago, or NOT PAIRED.
  The lamp never says linked on a guess. It reads the `ping` verb.

Truth rules the app keeps: all station text is rendered with `textContent`, never as HTML. A run is shown as working
only when the station said so. The picture always carries its age. While offline, the app says when it last heard
from the station.

(The `app.js` header still mentions a FILES tab. Files are opened from inside conversations; the dock has only
Station and Sessions.)

## 7. How a phone gets a new version (no relink)

Fixed 12-08 (`5fa5f0fd9`), proven on Andrew's iPhone 12-09:

- The relay writes a fingerprint of the shell's exact bytes into `sw.js` (`%SHELL%` → cache name
  `starnet-remote-<12 chars>`). Any change to the app means a changed service worker.
- The service worker opens the app **cache-first**, so it opens instantly, even offline. The browser re-checks
  `sw.js` on every open. A new one installs the whole new shell in one piece (never new markup with an old script),
  takes over, and **reloads open windows** into the new version on the same open.
- **SETTINGS › This phone › App version** shows the fingerprint. Compare it with a fresh fetch of `sw.js` from the
  relay to know whether a phone runs the live build.
- **If you add a file to the app shell, add it to BOTH lists:** `SHELL` in `server.js` (the fingerprint) and `SHELL`
  in `sw.js` (what gets cached).
- Pairing survives updates: it lives in IndexedDB, not in the cache.

**Old phone apps meet new stations, and the reverse.** The relay (and so the phone app) deploys on its own schedule,
apart from desktop releases. A new frame type must be ignorable by an old app. Example: `run.delta` got its own type
because an old app blanked the reply when the change came as a `run.text`.

## 8. The look (12-09 reskin)

Andrew's brief, in his words: "it should be similar to the one we had before, but with the newer UI styling, but it
should not match the desktop … its too clustered … use the previous version as a baseline … just reskin it." He
approved the result ("this looks much better").

So the layout, spacing, screens and sizes are the October app, untouched. Only the **paint** is the 0.16 desktop
chrome device (`frontend/css/vector.css`, body `.vx`, `sn-chrome`):

- the top bar is a steel rail; the title sits in a dark LCD well; back and the gear are round chrome knobs
- all content sits on ONE dark glass screen in a chrome rim, so text keeps its contrast
- the station picture sits in the desk's own baked chrome bezel (`frontend/css/vx/win.png`, inlined as a data URI)
- buttons are glossy smoked caps with glowing ink; Once stays green and Deny stays red
- rows and crew cards are separate glass slots, lit from the left when picked
- the composer is the desk's chrome control deck, with a round picture key and the big lit send key
- the tab dock is steel; the open tab is a pressed, lit key
- under 380 px wide (iPhone SE), the rails and the screen tighten

All of it lives in the **"THE 0.16 LOOK" section at the end of `app.css`**. To change the look, change that section.
Don't touch the layout rules above it unless Andrew asks for a layout change.

**Known gap:** the phone is always amber (`--ph: #ffaa33`). Andrew's desk is set to red (hue 359), and the station
doesn't send its theme to the phone. Making the phone follow the desk's colour would be a small change: add the theme
to `status`, set `--ph` from it, and keep the hard-coded green and red for Once and Deny.

**Design harness** (mock data, no station needed), kept in `Desktop\gen\.scratch\remote-reskin-1209\harness\`:
`node shoot.mjs <path to relay/app> <outPrefix> [port]` serves the app with mock `store.js` and `phone-client.js`
(the agents ULTRON, CYPHER and NOVA, threads, an approval, a question, routines), opens headless Chrome at
393x852 (`W`/`H` env for other sizes), and shoots the station, sessions, a thread, settings and the send-to sheet.
`relaycheck.mjs` serves the app from the real `server.js` and checks that the bezel loads under the real CSP.

## 9. Deploying the relay (= shipping the phone app)

⛔ **Andrew's explicit go for every deploy.** Hand him the command or run it only on his word.

- Fly app **`starnet-relay`**, region iad, one shared-cpu-1x / 512 MB machine, always on, at `remote.starnetos.com`
  (Cloudflare DNS-only A/AAAA records + a Fly certificate).
- Build from a **minimal context**, not the whole repo (the repo is huge). From the lane tree:

  ```
  git archive <commit> relay frontend/assets/fonts/vt323.woff2 | tar -x -C <empty folder>
  cd <empty folder>
  flyctl deploy --config relay/fly.toml --dockerfile relay/Dockerfile --ha=false --remote-only --yes .
  ```

- After deploying: `curl https://remote.starnetos.com/healthz` (stations should come back within seconds), fetch
  `/sw.js` and read its cache name. Then open the app on a phone and check that SETTINGS › App version matches.
- A deploy restarts the process. Every station reconnects on its own backoff, and phones reconnect, with no relink.
- `flyctl releases -a starnet-relay` and `flyctl logs -a starnet-relay --no-tail` are read-only.
- **Rollback:** deploy the previous commit the same way (the commit for each release is listed in §11).

## 10. Running it locally and the tests

- `node relay/server.js` serves on port 8799 (or `PORT=`). Start a station with
  `STARNET_REMOTE_RELAY=http://localhost:8799`. `http://localhost` counts as a secure page in desktop browsers, so
  the app works there for testing.
- The tests that read these files (each is `test/<name>.test.js`). Run them before any change:
  - in `test/fast.list`: `remote.core`, `remote.relay`, `remote-pair-secret`, `remote-desk-mirror`, `remote-sessions`,
    `remote-view`, `remote-pictures`, `remote-push`, `remote-crew-looks`, `remote-routines-scheduler`,
    `remote-dispatch-history`, `remote-voice`, `remote-voice-ownership`, `turnmerge.phone`,
    `turn-retract.phone-refusal`, and `comms-render-seams`, `exact-command-grants`, `outcome-family.census`,
    `no-smooth-infinite-animation` (these four read `app.js` and `app.css`)
  - in `test/http.list`: `remote.relay.e2e`, `remote.e2e`, `remote-desk-live.e2e`, `turn-window.phone.http`,
    `forget.phone.http`
- **Motion bench** (how smoothly the crew are drawn), kept in `Desktop\gen\.scratch\remote-smooth-1209\bench\`:
  `node bench.mjs <path to relay/app> <label>` feeds the app a scripted crew stream with the live relay's timing and
  records every paint (slides, missing frames, stalls, walk-start speed, full-screen pan fps). `livecheck.mjs <old app>
  <new app>` does the same against a real seeded station through a local relay (the desk page drawing in headless
  Chrome, the phone paired and approved through the real flow). Note: a standing agent bobs about a pixel, and the desk
  itself sometimes moves an agent in its standing drawing, so judge "moving" by speed, not by any change.
- `phone-layout.test.js` is the OTHER phone surface (`frontend/css/phone.css`), not this app.
- Some tests pin exact lines of `app.js` and `app.css`: grep `test/` for a line before you change it.

## 11. History

| Date | What happened |
| --- | --- |
| 09-29 | Relay, phone app and the station's outbound link built (`8a696b075`); the public relay goes live; stations use it by default |
| 09-30 | Phone and desk share sessions; the app is redesigned around the station picture and the crew sprites |
| 10-01 | Security pass on the relay (frame, fragment and socket limits); plain-word approvals; crew cards say what each agent does |
| 10-02 | The October look (`582c0ca1a`, "the 0.13 look, a notch less glass"); latency work: cache-first shell, gzip, smooth crew, reply deltas; full session history |
| 10-14 | App icons use the approved star logo |
| 11-02 / 11-03 | Typed run outcomes on the phone (one RunOutcome); turn identity merge |
| 11-08 | Security (GHSA-2hpj): a phone pairs with a 128-bit link secret; a new phone waits for the desk's approval; one approval covers one exact command |
| 12-06 | The phone sees and sends pictures |
| 12-08 | **The app updates itself** on the open that finds a new version (`5fa5f0fd9`); relay deployed as Fly v15 and v16 |
| 12-09 | Andrew's iPhone shows App version `ZftYs3U4kmLc`, the live build, with no relink. **Reskin to the 0.16 chrome look** (`021187169`), approved by Andrew |
| 12-09 | Reskin deployed on Andrew's go: Fly **v17**, built from `7b9761661` (app files identical to `021187169`); App version `ud6iH-TR5Zfi` |
| 12-11 | Smooth crew walking + SETTINGS › COLOUR deployed on Andrew's go: Fly **v18**, built from `389be0596` (lane `agent/remote-smooth-1209`); App version `gK2VqP2kjQS-` |

## 12. Where it stands (2026-12-11)

- **Live relay:** Fly v18, built from `389be0596` on lane `agent/remote-smooth-1209` (tree `gen-trees\remote-smooth-1209`,
  on top of `agent/remote-reskin-1209`): smooth crew walking, the 12-10 review fixes and SETTINGS › COLOUR. App version
  `gK2VqP2kjQS-`. The previous release, v17, was built from `7b9761661`, which is the rollback. After the deploy the
  live `app.js`, `app.css` and `index.html` match the lane byte for byte and `/healthz` showed 407 stations back.
- Proven: the 53 fast + 3 http Remote tests pass on `389be0596`; the walk was measured against a real station (12-10).
- **Not done yet**, each on Andrew's go: merge `agent/remote-reskin-1209` and then `agent/remote-smooth-1209` into
  trunk (merge ritual, full fast gate), then `lane.mjs done` for `remote-reskin-1209`, `remote-smooth-1209` and
  `phone-self-update-1208`. **Nothing here is on trunk yet**, so the live relay is ahead of trunk: never deploy the
  relay from trunk until both lanes are merged.
- **Never checked:** the walk and the colour picker on a real iPhone (they arrive on the next open, App version
  `gK2VqP2kjQS-`), and Android.
- **Lane `agent/remote-smooth-1209`** (on top of the reskin lane): the crew walk smoothly (pose follows playback, no
  vanishing on a new pose, no creep after a quiet spell, an eased playback delay that never jumps back, every frame
  while panning, in-order frame opening). Measured: frames sliding without the walk drawing ~258 -> ~21, frames with
  an agent missing ~47 -> 0, full-screen pan ~34 -> 66 fps (headless); on a real station, stalls while moving 8.4% ->
  2% of frames. Deployed as Fly v18 (12-11), not merged. Left out on purpose: keeping sprites between app opens (touches the pairing
  store), the desk-side items (hidden desk window, faster wake-up, lighter stills), and the phone following the desk's colour by itself.
- **Colour setting** (same lane, Andrew 12-09): SETTINGS › COLOUR on the phone picks one of the desk's six themes (amber, green,
  blue, purple, red, white; the same palettes as `frontend/css/style.css`), kept on the phone only. Approve/deny stay green/red.
- **Open idea:** the phone follows the desk's theme colour by itself (needs the station to send it, §8).
