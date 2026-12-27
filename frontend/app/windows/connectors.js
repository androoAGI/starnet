/* STARNET — windows/connectors.js : the TOOLSETS & CONNECTORS window (extracted verbatim from stationui.js).
   Loads AFTER stationui.js (see index.html) and registers itself via StationUI.registerWindow;
   the only stationui internals it touches are the enumerated StationUI.h helper surface
   (esc/sfx/notify/fmtRel, mountConsole, and openSignIn for catalog OAuth flows). */
'use strict';
(() => {
  if (typeof StationUI === 'undefined' || !StationUI.registerWindow) return;
  const H = StationUI.h;
  const esc = H.esc, sfx = H.sfx, notify = H.notify, fmtRel = H.fmtRel;
  const mountConsole = H.mountConsole, openSignIn = H.openSignIn;

  // CATALOG DEEP-LINK (tutorial lane 2, 2026-08-22): StationUI.connectorJump(id) opens ABILITIES on the CATALOG
  // rail and scrolls/flashes that connector's card (the same cc-jump flash the ▸ VIA action uses) — the
  // Commander still presses the card's OWN ▸ SIGN IN, so the existing OAuth path stays the only door. The id
  // parks here until ccRefresh has rendered the cards (the window builds async).
  let ccJumpPending = null;
  // WHY a service did not connect, in words that say what to do. What the service itself answered stays as it is; only a failure on
  // the way there is put plainly (the raw line stays under "Error & connection details").
  function connectWhy(name, detail, next) {
    const raw = String(detail || '');
    if (!raw) return name + ' did not connect. To try again, ' + next + '.';
    return /fetch failed|did not resolve|DNS lookup failed|connection was reset|connection timed out|timed out or was cancelled|connection to the mail server failed/.test(raw)
      ? name + ' could not be reached. Check your internet connection, then ' + next + '.' : raw;
  }
  // COPIED only when the copy happened; else the code beside the key is selected for a manual copy
  function copyCode(btn, text) {
    U.copyText(text).then(ok => {
      btn.textContent = ok ? 'COPIED' : 'SELECT';
      if (ok) sfx('tick'); else try { getSelection().selectAllChildren(btn.previousElementSibling); } catch (__) {}
      setTimeout(() => { btn.textContent = 'COPY'; }, 1500);
    });
  }
  function ccFlash(target) {
    // An API result can live under the same service as a sign-in connector.
    const parent = target.closest('.cc-service');
    if (parent && target === parent.lastElementChild) parent.querySelector('.cc-details').open = true;
    for (let p = target.parentElement; p; p = p.parentElement) { if (p.tagName === 'DETAILS') p.open = true; }
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.remove('cc-jump'); void target.offsetWidth;
    target.classList.add('cc-jump');
    setTimeout(() => target.classList.remove('cc-jump'), 2500);
  }
  StationUI.connectorJump = function (id) {
    ccJumpPending = String(id || '') || null;
    if (typeof StationUI.openTerm === 'function') StationUI.openTerm('connectors', 'catalog');
  };

  /* LOCKED CREDENTIAL STORAGE — the next step the panel names under the sidecar's own message. A held file ('busy':
     antivirus, backup or sync) and an unreachable OS store ('key-unavailable') leave an intact store that a restart or
     an unlock fixes, and START FRESH would only set it aside, so neither is told its files are unreadable: the restart
     or the unlock comes first and START FRESH stays as the exit when that fails. A busy lock's sidecar message already
     says restart, then START FRESH, so the line adds nothing for it. The sidecar sends canStartFresh for every lock
     today; a lock with no START FRESH and no fix of its own leaves the sidecar's message to speak. */
  function storageNextStep(storage) {
    const s = storage || {};
    if (s.reason === 'busy') return s.canStartFresh ? '' : ' Restart StarNet to try again.';
    if (s.reason === 'key-unavailable') return s.canStartFresh ? ' Use START FRESH only if you cannot unlock or repair the credential store.' : ' Unlock the credential store and restart StarNet.';
    return s.canStartFresh ? ' START FRESH sets the unreadable files aside and lets you sign in to each service again.' : '';
  }
  /* An open store's storage notes. `notice` is a store StarNet does not count as encrypted (fallback, or a seal not yet
     checked), so it is headed that way. `migrationNotice` is an older sign-in file left beside a SEALED store: a plain
     heading, never 'not encrypted'. */
  function storageNoticeHtml(storage) {
    const s = storage || {};
    return (s.notice ? '<div class="mc-notice"><b>Credential storage · not encrypted</b>' + esc(s.notice) + '</div>' : '') +
      (s.migrationNotice ? '<div class="mc-notice"><b>Credential storage</b>' + esc(s.migrationNotice) + '</div>' : '');
  }
  /* START FRESH's answer: where the old files went. Finishing an interrupted attempt also returns `previous`, the
     folders that attempt filled; with nothing left to move it has no movedTo, and the marker that named those folders
     is gone, so this toast is the one place left that says where the old files are. */
  function startFreshKeptText(answer) {
    const j = answer || {};
    const previous = Array.isArray(j.previous) ? j.previous.filter(p => typeof p === 'string' && p) : [];
    const where = (typeof j.movedTo === 'string' && j.movedTo) || previous[0] || 'the connectors folder';
    const earlier = previous.filter(p => p !== where);
    return 'Connector storage started fresh. Old files kept in ' + where + (earlier.length ? ' (earlier copies in ' + earlier.join(', ') + ')' : '');
  }

  /* ============== CONNECTORS — attach MCP servers so agents gain external tools ==============
     A connector is a remote MCP (Model Context Protocol) server. Once added + connected, its tools
     become real agent tools, gated by the same consent prompt as everything else. The server URL +
     optional bearer token are stored by the sidecar (never displayed) via /api/connectors. */
  function buildConnectors(body) {
    // CONSOLE MODE: TOOLSETS & CONNECTORS. TOOLSETS (first) is the standard organized surface — one CRT
    // pill-switch row per capId FAMILY (web, files, workbench, delegation, studio, memory, jukebox), each a
    // kill-switch layered on object=capability (available = object placed AND toolset enabled). The JUKEBOX row
    // is where Spotify now lives (the connect flow is hosted inline, all sp-* ids intact). MCP CONNECTORS (second)
    // is the pre-existing generic manager, unchanged except each row gains a per-connector ENABLE pill.
    // mountConsole appends its host to `body`, so the existing body.querySelector wiring (setupSpotify, the MCP
    // form/list handlers) resolves against the mounted panes with no rewrite.
    // ---- TOOLSETS pane: rendered async from GET /api/toolsets; the Spotify flow markup is embedded in-line so
    //      the JUKEBOX row can host it (kept verbatim from the old SPOTIFY section, ids unchanged). ----
    // FOLDED, NOT REMOVED (UX night 10-26, "pretend these users are like 5"): the developer-app setup stood open in the
    // middle of the TOOLS list ("Redirect URI to whitelist", "OAuth PKCE"). The status line stays in sight; the steps
    // and fields are one click away, numbered, every sp-* id unchanged so setupSpotify() is untouched.
    const spotifyInline =
      '<div class="ts-spotify" id="ts-spotify">' +
        '<div id="sp-status" class="mc-url dim">checking…</div>' +
        '<details class="mc-add-fold" id="sp-setup-fold"><summary>Connect your Spotify</summary>' +
        '<p class="set-about">1. Make a free app at <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com/dashboard ↗</a>.<br>2. Add the Redirect URI below to that app.<br>3. Paste the app’s Client ID here, then choose CONNECT SPOTIFY. ' +
          '<span class="dim">StarNet never stores a client secret.</span></p>' +
        '<div class="mc-form">' +
          '<input id="sp-client" class="key-input" placeholder="Spotify Client ID" autocomplete="off" spellcheck="false" maxlength="64">' +
          '<div class="mc-url dim">Redirect URI: <code id="sp-redir">…</code> <button class="bb xs" id="sp-copy" type="button" disabled>COPY</button></div>' +
          '<div class="mc-acts">' +
            '<button class="bb sm" id="sp-connect">▶ CONNECT SPOTIFY</button>' +
            '<button class="bb xs danger" id="sp-disconnect" style="display:none">✕ DISCONNECT</button>' +
          '</div>' +
        '</div></details>' +
        '<div id="sp-msg" class="msg" role="status" aria-live="polite"></div>' +
      '</div>';
    // The picker changes the readout only. The switches still apply station-wide.
    const secToolsets =
      '<div class="ts-console"><div class="ts-bar">' +
        '<label class="mc-hint" for="ts-agent">Show abilities of</label><select id="ts-agent" class="ab-agent-pick"></select>' +
        '<div id="ts-authority" role="status"></div>' +
        '<button class="bb sm" id="ts-refresh" type="button">REFRESH ACCESS</button>' +
      '</div>' +
      '<div id="ts-list"><span class="loading pulse">Checking tools…</span></div>' +
      '<div class="ts-core set-row"><span class="ts-glyph" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg></span>' +
        '<span class="ts-name">COMPUTE</span><span>Thinking and chat are always on.</span></div></div>';
    // ---- CONNECTORS pane markup (unchanged generic MCP manager) ----
    // The lead sentence that used to open this pane restated the section `desc` verbatim; only the two
    // asides were load-bearing, so only they remain. The CHANNELS pointer earns its place because
    // "connect Slack" is genuinely ambiguous — tools-INTO-the-agent lives here, chat-FROM-Slack does not.
    const secMcp =
      // No ✉ in the prose: a symbol glyph falls back to a non-VT323 face, and mid-sentence it took its
      // own line break with it ("That’s ✉ / CHANNELS."). Glyphs stay in glyph SLOTS (the front-door
      // column, the rail), never inside a running sentence.
      // ⛔ "Remote http(s) MCP servers." is a SURFACE LOCATOR for the `manual-mcp-connect` claim in
      // qa/product-perfect/claims.json — the ledger anchors that advertised claim to this exact sentence.
      // A first pass at this paragraph reworded it and turned the claims audit BLOCKED. The claim is
      // still true and still stated, so the honest repair is to keep the canonical phrase here rather
      // than re-point the audit needle at whatever the copy happens to say now.
      '<div id="mc-overview" class="mc-overview" role="status"></div>' +
      '<div id="mc-notices"></div>' +
      '<div id="mc-list" class="mc-list"><span class="loading pulse">loading…</span></div>' +
      '<details class="mc-adv"><summary>About connected services</summary>' +
        '<p class="set-about">Remote http(s) MCP servers. Secrets stay on this computer and are never shown. ' +
        'Looking to chat with your agent <i>from</i> Slack or Telegram instead? That’s the <b>CHANNELS</b> window.</p></details>' +
      // CONNECTED shows what you have first (UX night 10-26): this form stood open under the list, so a newcomer's first
      // sight of the section was "a short handle for this server … mcp__<id>__<tool>". It is one click away instead.
      '<details class="mc-add-fold" id="mc-add-fold"><summary><span id="mc-form-h">Add a service by its address</span> <span class="dim">(advanced)</span></summary>' +
      '<div class="mc-form" id="mc-form">' +
        '<input id="mc-id" class="key-input" placeholder="id — e.g. github (a-z 0-9 _ -)" autocomplete="off" spellcheck="false" maxlength="40">' +
        '<div class="mc-hint">A short handle for this server. Its tools appear to agents as <code>mcp__&lt;id&gt;__&lt;tool&gt;</code>.</div>' +
        '<input id="mc-label" class="key-input" placeholder="label (optional) — e.g. GitHub" autocomplete="off" spellcheck="false">' +
        '<div class="mc-seg" id="mc-transport" role="tablist">' +
          '<button type="button" class="mc-seg-btn active" data-tp="http" role="tab" aria-selected="true">HTTP</button>' +
          '<button type="button" class="mc-seg-btn" data-tp="oauth" role="tab" aria-selected="false">OAUTH</button>' +
          '<button type="button" class="mc-seg-btn" data-tp="stdio" role="tab" aria-selected="false">STDIO (Safe Cell)</button>' +
        '</div>' +
        // ---- HTTP fields ----
        '<div class="mc-tp-fields" data-tp="http oauth">' +
          '<input id="mc-url" class="key-input" placeholder="https://server.example/mcp" autocomplete="off" spellcheck="false">' +
          '<div class="mc-hint">The server’s Streamable-HTTP endpoint. <code>http://</code> is allowed only for localhost.</div>' +
          '<div id="mc-token-fields">' +
            '<input id="mc-token" type="password" class="key-input" placeholder="bearer token (optional)" autocomplete="off" spellcheck="false">' +
            '<div class="mc-hint">Sent as <code>Authorization: Bearer …</code>. Leave blank when editing to keep the saved token.</div>' +
          '</div>' +
          '<div id="mc-oauth-note" class="mc-hint" style="display:none">A secure browser window will open for sign-in. The OAuth grant is stored locally and refreshed automatically.</div>' +
        '</div>' +
        // ---- STDIO fields ----
        // Arbitrary stdio server code is bound to one named agent's persistent Docker Safe Cell.
        '<div class="mc-tp-fields" data-tp="stdio" style="display:none">' +
          '<select id="mc-agent" class="key-input" aria-label="Safe Cell owner"><option value="">loading Safe Cell agents…</option></select>' +
          '<div class="mc-hint" id="mc-agent-hint">The server runs inside this agent’s persistent Safe Cell, never as an interactive host child.</div>' +
          '<input id="mc-command" class="key-input" placeholder="command — e.g. npx" autocomplete="off" spellcheck="false">' +
          '<textarea id="mc-args" class="key-input mc-kv" placeholder="arguments, one per line:&#10;-y&#10;@modelcontextprotocol/server-filesystem&#10;/workspace" spellcheck="false" rows="3"></textarea>' +
          '<input id="mc-cwd" class="key-input" placeholder="container cwd (optional; default /workspace)" autocomplete="off" spellcheck="false">' +
          '<textarea id="mc-env" class="key-input mc-kv" placeholder="environment (optional), one per line:&#10;SERVICE_TOKEN=value" spellcheck="false" rows="2"></textarea>' +
          '<div class="mc-hint">Command and arguments use exact argv with no shell. Secrets stay out of process listings; blank env while editing keeps the saved values.</div>' +
        '</div>' +
        // FOLDED, NOT REMOVED. Adding a server needs an id and a URL; custom headers and a hand-set
        // timeout are power-user fields, and stacked open they made the common path look like a
        // six-field form. Both keep their ids, so edit-prefill and the add handler are unchanged.
        // (Deliberately NOT `open` by default — unlike the CHANNELS setup guide, which is instructions
        // needed at exactly the moment it was folded away, these are settings almost nobody sets.)
        '<details class="mc-adv"><summary>advanced — custom headers, timeout</summary>' +
          '<textarea id="mc-headers" class="key-input mc-kv" placeholder="extra headers (optional), one per line:&#10;X-Api-Version: 2024-01" spellcheck="false" rows="2"></textarea>' +
          '<div class="mc-hint">Custom request headers as <code>Name: value</code>, one per line.</div>' +
          '<input id="mc-timeout" class="key-input" type="number" min="1000" max="600000" placeholder="timeout ms (optional, default 30000)" autocomplete="off">' +
          '<div class="mc-hint">How long to wait for the handshake / a tool call before giving up. Default 30s.</div>' +
        '</details>' +
        '<div class="mc-acts">' +
          '<button class="bb sm" id="mc-add">+ ADD &amp; CONNECT</button>' +
          '<button class="bb xs" id="mc-cancel" style="display:none">CANCEL EDIT</button>' +
        '</div>' +
      '</div></details>' +
      '<div id="mc-msg" class="msg" role="status" aria-live="polite"></div>';
    // ---- CATALOG pane markup: one-click, vetted MCP servers and platform APIs. Cards render async from
    //      both catalog endpoints and route through the existing connector/key setup flows. ----
    // The setup tiers are the FILTER: "What can I add without any setup right now?" is the first question a newcomer
    // has, and "which of these am I already on?" was unanswerable without reading every card. CRT glyphs, not emoji.
    // LEAD WITH THE SERVICES (UX night 10-25): a second intro paragraph and a legend line restated the section desc
    // and the chips' own words, and in the docked window they pushed the first service below the fold. What each
    // tier means now rides its chip as the hover tip, so the pane opens on the catalog itself.
    const secCatalog =
      (typeof Tutorial !== 'undefined' && Tutorial.platformGuideHTML ? Tutorial.platformGuideHTML('apps') : '') +
      '<div class="cc-filters" id="cc-filters" role="group" aria-label="Filter connectors by setup type">' +
        '<button type="button" class="cc-filter active" data-cc-filter="all" aria-pressed="true" data-tip="Every service in the catalog">ALL</button>' +
        '<button type="button" class="cc-filter cc-lg-none" data-cc-filter="none" aria-pressed="false" data-tip="No credentials needed: add it and it works">NO SETUP</button>' +
        '<button type="button" class="cc-filter cc-lg-key" data-cc-filter="apikey" aria-pressed="false" data-tip="You paste a key from your account; the setup walks you through it">API KEY</button>' +
        '<button type="button" class="cc-filter cc-lg-oauth" data-cc-filter="oauth" aria-pressed="false" data-tip="Connect through your browser">SIGN IN</button>' +
        '<button type="button" class="cc-filter" data-cc-filter="manual" aria-pressed="false" data-tip="Needs a one-time app setup on the service first">MANUAL SETUP</button>' +
        '<button type="button" class="cc-filter cc-f-on" data-cc-filter="installed" aria-pressed="false" data-tip="Services you have set up (a saved setup, not a live connection check)">YOUR SERVICES</button>' +
      '</div>' +
      '<div id="cc-list" class="cc-list"><span class="loading pulse">loading catalog…</span></div>' +
      '<div id="cc-msg" class="msg" role="status" aria-live="polite"></div>' +
      // the two cross-window answers the old ADD AN ABILITY fold gave live here now: chat apps are the CHANNELS tab above
      '<p class="set-about dim">Not listed? Add it yourself in <b>CONNECTED</b>: a service by its address, or any platform’s API key. AI models like Claude or ChatGPT are set up in <b>SETTINGS › AI &amp; MODELS</b>.</p>';
    // ---- KEYS pane markup: every platform key the agents hold, in one place. Top = keyed catalog/MCP platforms
    //      currently connected (truth from /api/connectors — managed on their own tab, read-only here). Bottom =
    //      encrypted API credentials (POST /api/servicekeys): the sidecar exposes each as an env var in
    //      the agents' shell, so an agent can call ANY service's API with it. Values render masked, never whole. ----
    /* SHAPE (2026-08-13, Andrew's call): "keys should just be the list of keys available and connected,
       and underneath should allow users to add custom keys." The pane was FIVE stacked top-level sections
       — two lists, then a whole platform DIRECTORY, then the form — measured at 1560px of scroll in a
       599px pane, so the add form (the pane's only verb) sat a full screen below the fold with a catalog
       wedged between it and the list it belongs to.
       Now: ONE list block, then the form. The two lists stay SEPARATE rows inside that block because they
       are not the same thing — a keyed CATALOG/MCP platform is read-only here and managed where it was
       added, a custom key is editable and deletable — but they are demoted from full section rules to the
       shared `.set-sub` label, which is what they always were: two groups of one list. Their counts stay
       SPLIT for the same reason the code already refuses to fake one: if the /api/connectors read fails
       we say so rather than assert a zero, and a single summed total could not stay honest through that.
       The curated platform directory now lives in CATALOG, where discovery belongs. Its cards route here
       and prefill this form; KEYS stays the inventory/setup surface for credentials the Commander actually
       holds, plus the escape hatch for a custom platform the catalog does not list. */
    const secKeys =
      '<div class="sec" id="ab-keys"><span class="sec-l">API KEYS</span><span class="sec-r"></span><span class="sec-nd"></span></div>' +
      // ONE EMPTY LINE (UX night 10-26): with nothing saved, two labelled lists each said "none yet" and each offered OPEN
      // SERVICES. The keyed-platform group shows only when it has rows (or a failed read to report); the key list's own
      // label shows only beside it, where the two groups need telling apart.
      '<div class="set-sub" id="ky-plat-head" hidden><span class="set-sub-k">CONNECTED PLATFORMS</span><span class="set-sub-d" id="ky-plat-n">0</span></div>' +
      '<div id="ky-platforms" class="mc-list" hidden></div>' +
      '<div class="set-sub" id="ky-mine-head" hidden><span class="set-sub-k">CONNECTED API KEYS</span><span class="set-sub-d" id="ky-mine-n">0</span></div>' +
      '<div id="ky-list" class="mc-list"></div>' +
      '<details class="mc-add-fold" id="ky-add-fold"><summary>Add an API key</summary>' +
      '<div class="mc-form">' +
        '<div id="ky-guide" class="mc-hint" hidden></div>' +
        '<input id="ky-name" class="key-input" placeholder="platform name — e.g. Resend" autocomplete="off" spellcheck="false" maxlength="64">' +
        '<input id="ky-key" type="password" class="key-input" placeholder="API key — or a 1Password reference (op://vault/item/field)" autocomplete="off" spellcheck="false">' +
        '<input id="ky-docs" class="key-input" placeholder="API docs URL (optional — helps agents use the service)" autocomplete="off" spellcheck="false">' +
        '<div class="mc-acts"><button class="bb sm" id="ky-add">+ SAVE KEY</button></div>' +
      '</div></details>' +
        '<details class="mc-inspect"><summary>More about keys</summary>' +
        '<div class="mc-hint">Kept on this computer and shown as ····last4 only. Agents get it as an environment variable ' +
          '(e.g. <code>RESEND_API_KEY</code>) in their shell, so they can call the platform’s API directly.</div>' +
        // 1PASSWORD: the same field takes a secret reference. Only the reference is saved; the sidecar reads the key with
        // the 1Password CLI when an agent needs it and keeps it in memory (sidecar/onepassword.js).
        '<div class="mc-hint">Keep keys in 1Password? Paste the field’s secret reference instead (in 1Password: the field’s menu → Copy Secret Reference). ' +
          'StarNet saves only the reference and reads the key with the 1Password CLI (<code>op</code>) when an agent needs it.</div>' +
        // TRUTHFUL TELEMETRY: the key alone is not enough. The shell it is handed to only exists when a WORKBENCH
        // prop is placed (capability/office.js grants it nowhere by default), and workspace-process tools are not
        // projected onto unattended surfaces at all (inputpolicy.js), so a saved key is inert until both hold.
        '<div class="mc-hint">These API keys are used through the terminal. Check the selected agent in TOOLS: access may come from a workbench, an execution profile or Full Access. ' +
          'Scheduled work also follows its saved unattended access settings. Saving a key does not verify that the service accepts it.</div></details>' +
      '<div id="ky-msg" class="msg" role="status" aria-live="polite"></div>';
    /* ---- EXTENSIONS: the Commander's OWN code, running inside the station ----
       Sits in this console and not in SETTINGS because "MCP server", "hook" and "plugin" are one user intent —
       things I plug into my station — and splitting them by which subsystem implements them is how a settings
       screen becomes a junk drawer. The two lists stay SEPARATE inside the tab because they are not the same
       promise: a hook is a script the station shells out to, a plugin is code loaded into the station itself.

       The PENDING rows are the reason this panel exists at all. Both gates are opt-in by design, so an
       unapproved extension is silently inert — and an extension you wrote that never ran, with nothing on
       screen saying why, is the worst failure this design can produce. */
    const secExt = `
      <div class="ext-workspace">
        <div class="ext-choices" aria-label="Add an extension">
          <button class="ext-choice" data-ext-editor="hook" aria-controls="hk-form" aria-expanded="false">
            <span class="ext-choice-icon" aria-hidden="true">${RailIcons.svg('terminal')}</span>
            <span><b>Run a command automatically</b><small>Choose when StarNet runs your script.</small></span><span aria-hidden="true">＋</span>
          </button>
          <button class="ext-choice" data-ext-editor="plugin" aria-controls="pl-form" aria-expanded="false">
            <span class="ext-choice-icon" aria-hidden="true">${RailIcons.svg('puzzle')}</span>
            <span><b>Create a plugin</b><small>Start with working code you can customize.</small></span><span aria-hidden="true">＋</span>
          </button>
        </div>
        <div id="ext-msg" class="msg" role="status" aria-live="polite"></div>
        <section class="ext-editor mc-form" id="hk-form" aria-label="Run a command automatically" hidden>
          <div class="ext-editor-head"><b>Run a command automatically</b><button class="bb xs" data-ext-editor="">CANCEL</button></div>
          <label for="hk-event">When to run</label>
          <select id="hk-event" class="key-input fbc-sel"></select>
          <label for="hk-cmd">Command</label>
          <input id="hk-cmd" class="key-input" placeholder="e.g. node scripts/run-summary.js" autocomplete="off" spellcheck="false">
          <details class="ext-details"><summary>Name &amp; technical details</summary>
            <label for="hk-name">Name <span class="dim">(optional)</span></label>
            <input id="hk-name" class="key-input" placeholder="e.g. Run summary" autocomplete="off" maxlength="60">
            <p class="mc-hint">This is a hook. The event arrives as JSON on stdin. Commands run without a shell; put pipes and redirects in a script. Before-tool hooks can block a tool by printing <code>{"decision":"block","reason":"why"}</code>.</p>
          </details>
          <p class="mc-hint">Runs with your computer’s permissions. Enable only commands you trust.</p>
          <div class="mc-acts"><button class="bb sm" id="hk-add">+ ADD &amp; ENABLE</button></div>
        </section>
        <section class="ext-editor mc-form" id="pl-form" aria-label="Create a plugin" hidden>
          <div class="ext-editor-head"><b>Create a plugin</b><button class="bb xs" data-ext-editor="">CANCEL</button></div>
          <p class="mc-hint">Your starter comes with its own window, styled like the rest of the station, plus code that counts tool calls each run. Open the window, then edit its files to make it yours.</p>
          <label for="pl-name">Plugin name</label>
          <input id="pl-name" class="key-input" placeholder="e.g. PR Radar" autocomplete="off" maxlength="60">
          <details class="ext-details" id="pl-options"><summary>Optional settings</summary>
            <label for="pl-desc">Description</label>
            <input id="pl-desc" class="key-input" placeholder="A short note about this plugin" autocomplete="off" maxlength="140">
            <label for="pl-id">Folder ID <span class="dim">(filled from the name)</span></label>
            <input id="pl-id" class="key-input" autocomplete="off" spellcheck="false" maxlength="64" aria-describedby="pl-id-hint">
            <p id="pl-id-hint" class="mc-hint">Letters, numbers, dots, dashes or underscores. Use a different ID if this name is already taken.</p>
          </details>
          <p class="mc-hint">Runs with your computer’s permissions. Creating it enables the starter code.</p>
          <div class="mc-acts"><button class="bb sm" id="pl-add">+ CREATE &amp; ENABLE</button></div>
        </section>
        <div class="sec"><span class="sec-l">YOUR EXTENSIONS</span><span class="sec-r"></span><span class="sec-nd"></span></div>
        <div class="ext-list-heading">AUTOMATIC COMMANDS <span class="dim">/ hooks</span></div>
        <div id="hk-list" class="mc-list"><span class="loading pulse">Loading commands…</span></div>
        <div class="ext-list-heading">PLUGINS</div>
        <div id="pl-list" class="mc-list"><span class="loading pulse">Loading plugins…</span></div>
        <button class="bb xs" id="pl-where">COPY PLUGINS FOLDER PATH</button>
      </div>`;

    const frag = h => (el => { el.innerHTML = h; });
    // NAV CONDENSE 2 (2026-08-04): the standalone SKILLS window merged in here — one window owns
    // the whole "what agents can do" axis. stationui.js pushes its skill-library/agent-skills lane
    // onto window.AbilityLanes ((body)=>({sections,wire}), the windows/automation.js shape); the
    // lanes' sections mount in THIS console and their wire() runs after ours, against the same body.
    const lanes = (window.AbilityLanes || []).map(fn => { try { return fn(body); } catch (_) { return null; } }).filter(l => l && Array.isArray(l.sections));
    /* ONE FLAT LIST (UX night 10-26, Andrew: "more like the settings menu where u can see all the different options …
       better off perfectly organizing every category, and condensing those that need it"). The rail was three intent
       keys (INSTALLED / DISCOVER / CREATE) that each swapped in a different set of sections, so most of the window was
       always out of sight, and above every section an ADD AN ABILITY fold asked "what are you adding?" all over again.
       Now every place shows at once, like SETTINGS, in the order a newcomer needs them: find an app, see what is
       connected, get skills, the skills you have, the built-in tools, your own code. Four sections became blocks of the
       neighbour that already held the same kind of thing (API keys under CONNECTED, COMPUTER CONTROL under TOOLS, and in
       the skills lane SKILL EXCHANGE under SKILL MARKET, AGENT SKILLS under SKILLS); every element id is unchanged and
       every old section id still opens on its block (stationui SECTION_ALIAS). Chat apps stay the CHANNELS tab. */
    const secComputer =
      '<div class="sec" id="ab-computer"><span class="sec-l">COMPUTER CONTROL</span><span class="sec-r"></span><span class="sec-nd"></span></div>' +
      // plain first (UX night 10-26): what it does and when it works; how the drivers work is one click away
      '<div class="set-about">Agents can click and type with local FULL ACCESS or a request from your paired Telegram chat.</div>' +
      '<div id="cu-status" class="set-about" role="status" aria-live="polite">Checking computer control…</div>' +
      '<div class="mc-acts" role="group" aria-label="Computer control backend">' +
      '<button type="button" class="bb sm" data-cu-backend="cua" data-tip="Finds buttons and fields by name, and can work in the background where Windows allows it. Install it first.">CUA · ACCESSIBILITY</button>' +
      '<button type="button" class="bb sm" data-cu-backend="win32" data-tip="The Windows driver StarNet already has: nothing to install">WINDOWS · CLASSIC</button>' +
      '<button type="button" class="bb sm" data-cu-backend="off" data-tip="Agents cannot use the apps on your computer">OFF</button></div>' +
      '<div class="mc-acts"><button type="button" class="bb sm" id="cu-install">INSTALL CUA</button>' +
      '<button type="button" class="bb sm" id="cu-check">CHECK DRIVER</button></div>' +
      '<details class="mc-adv"><summary>How it works</summary>' +
        '<div class="set-about">CUA targets windows and accessibility elements, works in the background where supported, and reports evidence for each action. Foreground input can move focus when needed.</div>' +
        '<p class="dim">Install downloads the verified Windows x64 driver from CUA’s official release. Reinstall and backend changes close current CUA sessions; start a new task afterward.</p>' +
      '</details>' +
      '<div id="cu-message" class="msg" role="status" aria-live="polite"></div>';

    // FIRST OPEN LANDS ON SERVICES (first-hour walk 2026-09-28): a newcomer who came here to connect Gmail met "capability
    // grants", "ASK mode" and REFRESH AUTHORITY first. With no remembered section yet, land on SERVICES ("find an app by
    // name"); every later open returns to the section last used.
    if (H.consoleSection && !H.consoleSection.connectors) H.consoleSection.connectors = 'catalog';
    const host = mountConsole(body, 'connectors', [
      { id: 'catalog', label: 'SERVICES', glyph: '⊞', build: slot => {
        slot.innerHTML = secCatalog;
        const guide = slot.querySelector('.platform-guide');
        if (!guide) return;
        const heading = slot.parentElement.querySelector('.con-sec-head');
        const header = document.createElement('div');
        header.className = 'cc-heading';
        slot.before(header);
        header.append(heading, guide);
        guide.querySelector('summary').textContent = 'Setup guide';
      } },
      { id: 'mcp', label: 'CONNECTED', glyph: '⧉', desc: 'Everything you have connected: services and API keys. Add your own here too.', build: frag(
        '<div class="sec" id="ab-services"><span class="sec-l">SERVICES</span><span class="sec-r"></span><span class="sec-nd"></span></div>' + secMcp + secKeys) }
    ].concat(lanes.reduce((acc, l) => acc.concat(l.sections), []), [   // SKILL MARKET, SKILLS
      { id: 'toolsets', label: 'TOOLS', glyph: '▤', build: frag(secToolsets + secComputer) },
      { id: 'extensions', label: 'EXTENSIONS', glyph: '⌥', desc: 'Advanced: run your own scripts and plugins inside StarNet.', build: frag(secExt) }
    ]), {
      search: true,
      searchLabel: 'Search abilities',
      searchPlaceholder: 'Search',
      searchEmptyText: 'No abilities match that search. Try another platform, tool, or skill.'
    });
    lanes.forEach(l => { try { if (typeof l.wire === 'function') l.wire(); } catch (_) {} });
    if (typeof Tutorial !== 'undefined' && Tutorial.wirePlatformGuide) Tutorial.wirePlatformGuide(body);

    // a task waiting on a connection says so above every section, with the way back to that task
    const handoffEl = document.createElement('div');
    handoffEl.className = 'mc-hint'; handoffEl.setAttribute('aria-live', 'polite');
    if (host) host.insertBefore(handoffEl, host.firstChild);
    function renderHandoffs(connectors) {
      handoffEl.replaceChildren();
      if (typeof Workstreams === 'undefined' || !Workstreams.connectorHandoff) return;
      for (const ws of Workstreams.list()) {
        const h = Workstreams.connectorHandoff(ws.id); if (!h) continue;
        const c = connectors.find(x => x.id === h.connectorId);
        const ready = c && c.enabled && c.state === 'up' && !c.authRequired;
        const dormant = c && c.enabled && c.state === 'cached' && !c.authRequired;
        // a handoff held while the task's question is open only ever RETURNS to it — continuing would answer it
        const supported = !h.awaitingAnswer && (dormant || (ready && (!h.toolName || (c.tools || []).includes(h.toolName))));
        const line = document.createElement('div');
        const caption = document.createElement('span');
        caption.textContent = (ws.title || 'Task') + ' · ' + h.connectorId + ' — '
          + (h.awaitingAnswer ? (ready || dormant ? 'connected — answer the task\'s open question to continue. ' : 'waiting for connection; the task has an open question. ')
            : dormant ? 'saved connection will be checked. ' : supported ? 'connection ready. ' : ready ? 'requested operation is unavailable. ' : 'waiting for connection. ');
        line.appendChild(caption);
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'bb xs';
        btn.textContent = h.awaitingAnswer ? 'RETURN TO TASK' : dormant ? 'CHECK & CONTINUE TASK' : supported ? 'CONTINUE TASK' : 'RETURN TO TASK';
        btn.onclick = async () => {
          if (!supported) { App.openWorkstream(ws.id); return; }
          btn.disabled = true;
          await Chat.continueConnectorTask(ws.id);
          if (btn.isConnected) btn.disabled = false;
          refresh();
        };
        line.appendChild(btn); handoffEl.appendChild(line);
      }
    }
    // Delegated on the whole console body, not just the strip: `data-ab-to` is the jump CONTRACT for this
    // window, and the empty states reuse it (KEYS' "no keyed platform yet" offers OPEN CATALOG). Binding
    // to the strip alone would have left those buttons inert — a new dead end shipped beside a cured one.
    body.addEventListener('click', ev => {
      const btn = ev.target.closest('.ab-route, [data-ab-to], [data-ab-term]'); if (!btn) return;
      sfx('click');
      // in-console jump: click the REAL rail button so the console's own selection + persistence run.
      const to = btn.dataset.abTo;
      if (to) {
        const tab = body.querySelector('#con-tab-connectors-' + to);
        if (tab) { tab.click(); host.scrollTop = 0; }
        return;
      }
      // cross-window jump: openTerm is idempotent (resumes a suspended window in place).
      const term = btn.dataset.abTerm;
      if (term && typeof H.openTerm === 'function') H.openTerm(term, btn.dataset.abSection || undefined);
    });

    /* ===== EXTENSIONS: hooks + plugins, straight off /api/hooks and /api/plugins =====
       TRUTHFUL TELEMETRY, strictly: every badge here reads a state the sidecar can prove. "active" means the
       hook spine actually registered it this boot — not that it appears in a config file. That distinction is
       the entire value of the panel, because a configured-but-unapproved extension looks identical to a
       working one from the outside. */
    /* The picker says WHEN in plain language. "post_tool_call" is the wire name and it is meaningless to
       anyone who has not read the source; the value stays the wire name, only the label is human. */
    const EVENT_LABEL = {
      pre_tool_call: 'before the agent uses a tool  (can block it)',
      post_tool_call: 'after the agent uses a tool',
      pre_llm_call: 'before every model call  (can add a note, or block)',
      post_llm_call: 'after every model call',
      on_session_start: 'when a run starts',
      on_session_end: 'when a run finishes',
      subagent_stop: 'when a delegated worker finishes',
      on_pre_compress: 'just before history is compacted',
      on_memory_write: 'when something is written to memory'
    };
    let extPluginDir = '';
    const extMsg = body.querySelector('#ext-msg');
    function extSay(text, bad) {
      if (!extMsg) return;
      extMsg.textContent = text || '';
      extMsg.style.color = bad ? 'var(--bad)' : 'var(--ok)';
    }
    // Actions carry their own busy state: a double-click on APPROVE must not fire two re-installs.
    async function extPost(url, payload, btn) {
      if (btn) { btn.disabled = true; btn.classList.add('busy'); }
      try {
        // Harness.api: a 2xx {ok:false} is a refusal too, and every refusal is worded from the station's own answer
        const r = await Harness.api.post(url, payload);
        if (!r.ok) { extSay(Harness.api.why(r), true); return false; }
        return true;
      } catch (e) { extSay('could not reach the station: ' + ((e && e.message) || e), true); return false; }
      finally { if (btn) { btn.disabled = false; btn.classList.remove('busy'); } }
    }

    function extBadge(state) {
      return ({
        active: ['var(--ok)', '● On'],
        pending: ['var(--gold)', '○ Off · needs approval'],
        error: ['var(--bad)', '✕ error']
      })[state] || ['var(--ph-dim)', '○ Off'];
    }
    // A findings block is DISCLOSURE at the approval moment — the guard is not a boundary, so the Commander
    // has to be able to see what they are about to say yes to.
    // The sidecar's guard returns a LIST of findings ({ severity, description, file, line }); the old {level, hits}
    // shape this used to read never existed, so every plugin's findings silently rendered as nothing.
    function extFindings(f) {
      if (Array.isArray(f)) {
        if (!f.length) return '<div class="mc-hint">scanner: nothing suspicious found</div>';
        const rank = { critical: 3, high: 2, medium: 1, low: 0 };
        const worst = f.reduce((w, x) => (rank[x && x.severity] || 0) > (rank[w] || 0) ? x.severity : w, 'low');
        const lines = f.slice(0, 6).map(x => esc(String((x && x.description) || 'finding')) + ' <span class="mc-hint">(' + esc(String((x && x.file) || '')) + ':' + esc(String((x && x.line) || '')) + ')</span>').join('<br>');
        return '<div class="mc-hint">scanner: <b>' + esc(String(f.length)) + ' finding' + (f.length === 1 ? '' : 's') + ' · worst ' + esc(String(worst)) + '</b><br>' + lines +
          (f.length > 6 ? '<br>…and ' + esc(String(f.length - 6)) + ' more' : '') + '</div>';
      }
      if (!f || !f.level) return '';
      const hits = Array.isArray(f.hits) && f.hits.length ? ' — ' + f.hits.map(h => esc(String(h))).join(', ') : '';
      return '<div class="mc-hint">scanner: <b>' + esc(String(f.level)) + '</b>' + hits + '</div>';
    }
    // A plugin's TOOLS (what its process actually registered) and its terminal in the station — the tools reach an
    // agent only through that terminal (object = capability), so the row says where it stands or offers to place it.
    function extTools(p) {
      const tools = Array.isArray(p.tools) ? p.tools : [];
      if (!p.active || !tools.length) return '';
      const host = typeof PluginHost !== 'undefined' ? PluginHost : null;
      const term = host && host.terminalOf ? host.terminalOf(p.id) : null;
      return '<div class="mc-hint">Tools: ' + tools.map(t => '<code>' + esc(t) + '</code>').join(' ') + '<br>' +
        (term ? 'Its terminal stands in the station: agents in that room can use these. Each call asks you first unless you choose Always or Full access.'
          : 'No terminal in the station yet, so no agent can use these. <button class="bb xs" data-ext="plugin-place" data-id="' + esc(p.id) + '">PLACE TERMINAL</button>') +
        '</div>';
    }
    // A plugin's windows (plugin.json `screens`), openable only while it is approved and live.
    function extScreens(p) {
      const list = Array.isArray(p.screens) ? p.screens : [];
      if (!list.length) return '';
      if (!p.active) return '<div class="mc-hint">Has ' + list.length + ' window' + (list.length === 1 ? '' : 's') + ' — approve it to open ' + (list.length === 1 ? 'it' : 'them') + '.</div>';
      return list.map(s => '<button class="bb xs" data-ext="plugin-open" data-id="' + esc(p.id) + '" data-screen="' + esc(s.id) + '">OPEN ' + esc(String(s.title || s.id).toUpperCase()) + '</button>').join('');
    }

    // Keep drafts in the DOM while changing editors; never ask for two setups at once.
    function extEditor(kind, focus = true) {
      body.querySelector('#hk-form').hidden = kind !== 'hook';
      body.querySelector('#pl-form').hidden = kind !== 'plugin';
      body.querySelectorAll('.ext-choice').forEach(btn => {
        btn.setAttribute('aria-expanded', String(btn.dataset.extEditor === kind));
      });
      if (focus && kind) body.querySelector(kind === 'hook' ? '#hk-event' : '#pl-name').focus();
    }
    body.querySelectorAll('[data-ext-editor]').forEach(btn => btn.addEventListener('click', () => {
      const kind = btn.dataset.extEditor;
      const prior = body.querySelector('#hk-form').hidden ? 'plugin' : 'hook';
      extEditor(kind);
      extSay('');
      if (!kind) body.querySelector('[data-ext-editor="' + prior + '"]').focus();
    }));
    const pluginName = body.querySelector('#pl-name'), pluginId = body.querySelector('#pl-id');
    let pluginIdEdited = false;
    function suggestedPluginId(name) {
      return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'my-plugin';
    }
    pluginName.addEventListener('input', () => {
      if (!pluginIdEdited) pluginId.value = suggestedPluginId(pluginName.value);
    });
    pluginId.addEventListener('input', () => { pluginIdEdited = !!pluginId.value.trim(); });

    async function renderExtensions() {
      const hkEl = body.querySelector('#hk-list'), plEl = body.querySelector('#pl-list');
      if (!hkEl || !plEl) return false;
      // A failed read is unavailable state, never an empty list. Keep the other list usable.
      const read = async (url, key) => {
        const r = await fetch(url);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const data = await r.json();
        if (!Array.isArray(data[key])) throw new Error('Invalid extension response');
        return data;
      };
      const results = await Promise.allSettled([read('/api/hooks', 'hooks'), read('/api/plugins', 'plugins')]);
      const hooks = results[0].status === 'fulfilled' ? results[0].value : null;
      const plugins = results[1].status === 'fulfilled' ? results[1].value : null;
      // nothing left to approve: the bell's "extensions awaiting your approval" leaves NEEDS YOU (it stayed lit for good)
      if (hooks && plugins && !((hooks.pending || []).length + plugins.plugins.filter(x => x && x.pending).length)
        && typeof StationUI !== 'undefined' && StationUI.settleNotifs) StationUI.settleNotifs('extensions-pending');
      extPluginDir = plugins ? plugins.dir || '' : '';
      body.querySelector('#pl-where').hidden = !extPluginDir || !plugins.plugins.length;
      const unavailable = label => '<div class="mc-hint">Could not load ' + label + '. <button class="bb xs" data-ext="retry">TRY AGAIN</button></div>';
      const evSel = body.querySelector('#hk-event');
      if (hooks && evSel && !evSel.options.length && Array.isArray(hooks.events)) {
        evSel.innerHTML = hooks.events.map(e => '<option value="' + esc(e) + '">' + esc(EVENT_LABEL[e] || e) + '</option>').join('');
        if (hooks.events.includes('on_session_end')) evSel.value = 'on_session_end';
      }
      body.querySelector('#hk-add').disabled = !hooks || !evSel.options.length;
      hkEl.innerHTML = !hooks ? unavailable('commands') : hooks.hooks.map(h => {
        const badge = extBadge(h.active ? 'active' : 'pending');
        const dat = ' data-event="' + esc(h.event) + '" data-command="' + esc(h.command) + '"';
        return '<div class="mc-row ext-row"><div class="mc-top"><b>' + esc(h.name || h.command) + '</b>' +
          '<span class="mc-state" style="color:' + badge[0] + '">' + badge[1] + '</span></div>' +
          '<div class="mc-hint">' + esc(EVENT_LABEL[h.event] || h.event) + '</div>' +
          '<div class="mc-acts"><button class="bb xs" data-ext="hook-' + (h.active ? 'revoke' : 'allow') + '"' + dat + '>' +
          (h.active ? 'TURN OFF' : 'APPROVE &amp; ENABLE') + '</button></div>' +
          '<details class="ext-details"><summary>Details</summary><code class="ext-command">' + esc(h.command) + '</code>' +
          (!h.active ? '<p class="mc-hint">Runs with your computer’s permissions when enabled.</p>' : '') +
          '<button class="bb xs danger" data-ext="hook-delete"' + dat + '>REMOVE COMMAND</button></details></div>';
      }).join('') || '<div class="ext-empty">No automatic commands yet.</div>';
      plEl.innerHTML = !plugins ? unavailable('plugins') : plugins.plugins.map(p => {
        const badge = extBadge(p.active ? 'active' : (p.pending ? 'pending' : 'inert'));
        return '<div class="mc-row ext-row"><div class="mc-top"><b>' + esc(p.name || p.id) + '</b>' +
          '<span class="mc-state" style="color:' + badge[0] + '">' + badge[1] + '</span></div>' +
          (p.description ? '<div class="mc-hint">' + esc(p.description) + '</div>' : '') +
          (!p.active ? extFindings(p.findings) : '') +
          '<div class="mc-acts">' + (p.active ? extScreens(p) : '') + '<button class="bb xs" data-ext="plugin-' + (p.active ? 'revoke' : 'allow') + '" data-id="' + esc(p.id) + '" data-digest="' + esc(p.digest || '') + '">' +
          (p.active ? 'TURN OFF' : 'APPROVE &amp; ENABLE') + '</button></div>' +
          (!p.active ? extScreens(p) : '') +
          extTools(p) +
          (p.process && p.process.state === 'crashed' ? '<div class="mc-hint" style="color:var(--bad)">Its code crashed: ' + esc(p.process.error || 'unknown') + '. It restarts on its next use.</div>' : '') +
          '<details class="ext-details"><summary>Details &amp; code</summary>' +
          '<p class="mc-hint">Folder: <code>' + esc(p.id) + '</code> · Version ' + esc(p.version || '0') +
          '<br>Open its folder to edit the code. Starters use <code>index.js</code> and <code>ui/index.html</code>.</p>' +
          (p.active ? extFindings(p.findings) : (p.hasCode === false
            ? '<p class="mc-hint">Window-only plugin: its pages run sandboxed inside their windows, with no access to your station or computer.</p>'
            : '<p class="mc-hint">Enabling loads this code with your computer’s permissions.</p>')) +
          '<div class="mc-acts"><button class="bb xs" data-ext="plugin-where" data-id="' + esc(p.id) + '">COPY FOLDER PATH</button>' +
          '<button class="bb xs danger" data-ext-remove="' + esc(p.id) + '">DELETE PLUGIN</button></div>' +
          '<p class="mc-hint">Deleting also removes its code from disk.</p></details></div>';
      }).join('') || '<div class="ext-empty">No plugins yet.</div>';
      plEl.querySelectorAll('[data-ext-remove]').forEach(btn => {
        ArmConfirm.wire(btn, {
          armedLabel: 'SURE? DELETE CODE', restLabel: 'DELETE PLUGIN', timeoutMs: 4000,
          onArm: () => sfx('bad'),
          onConfirm: async () => {
            if (await extPost('/api/plugins/delete', { id: btn.dataset.extRemove }, btn)) {
              if (typeof PluginHost !== 'undefined') { try { await PluginHost.refresh(); } catch (_) {} }
              const refreshed = await renderExtensions();
              if (refreshed) extSay('Plugin deleted.');
            }
          }
        });
      });
      const errors = (hooks ? hooks.errors || [] : ['Could not load commands. Try again.'])
        .concat(plugins ? plugins.errors || [] : ['Could not load plugins. Try again.']);
      extSay(errors[0] || '', !!errors.length);
      return !errors.length;
    }

    // The three form buttons carry no data-ext of their own (they live in the markup, not in a rendered row),
    // so they are mapped to actions here rather than duplicating the handler.
    const EXT_FORM_BTNS = { 'hk-add': 'hook-add', 'pl-add': 'plugin-add', 'pl-where': 'plugin-where' };
    body.addEventListener('click', async (ev) => {
      const formBtn = ev.target.closest('#hk-add, #pl-add, #pl-where');
      const btn = formBtn || ev.target.closest('[data-ext]');
      if (!btn || !body.contains(btn) || btn.disabled) return;
      const kind = formBtn ? EXT_FORM_BTNS[formBtn.id] : btn.getAttribute('data-ext');
      let ok = false;
      // Set AFTER the re-render, never before: renderExtensions() clears the message line to drop stale
      // errors, so a success set inline is wiped the instant it is written (caught live).
      let done = '';
      let openAfter = '';   // a freshly created plugin opens its window, so the first thing seen is that it works
      if (kind === 'retry') { await renderExtensions(); return; }
      if (kind === 'hook-allow') ok = await extPost('/api/hooks/allow', { event: btn.dataset.event, command: btn.dataset.command }, btn);
      else if (kind === 'hook-revoke') ok = await extPost('/api/hooks/revoke', { event: btn.dataset.event, command: btn.dataset.command }, btn);
      else if (kind === 'hook-delete') ok = await extPost('/api/hooks/delete', { event: btn.dataset.event, command: btn.dataset.command }, btn);
      else if (kind === 'plugin-allow') ok = await extPost('/api/plugins/allow', { id: btn.dataset.id, digest: btn.dataset.digest }, btn);
      else if (kind === 'plugin-revoke') ok = await extPost('/api/plugins/revoke', { id: btn.dataset.id }, btn);
      else if (kind === 'plugin-place') {
        const host = typeof PluginHost !== 'undefined' ? PluginHost : null;
        const r = host ? host.placeTerminal(btn.dataset.id) : { ok: false, msg: 'plugin windows are not available in this build' };
        if (!r || !r.ok) { extSay('Could not place its terminal: ' + ((r && (r.msg || r.error)) || 'unknown') + '. Place a PLUGIN TERMINAL in BUILD MODE instead.', true); return; }
        try { sfx('ok'); } catch (_) {}
        await renderExtensions();
        extSay('Its terminal now stands in the lead’s room.');
        return;
      }
      else if (kind === 'plugin-open') {
        const host = typeof PluginHost !== 'undefined' ? PluginHost : null;
        if (!host) { extSay('plugin windows are not available in this build', true); return; }
        if (!host.open(btn.dataset.id, btn.dataset.screen)) {
          await host.refresh();   // approved in another window, or just now: learn about it, then try once more
          if (!host.open(btn.dataset.id, btn.dataset.screen)) extSay('that window is not available — is the plugin still on?', true);
        }
        return;
      }
      else if (kind === 'hook-add') {
        const ev = body.querySelector('#hk-event'), cmd = body.querySelector('#hk-cmd'), nm = body.querySelector('#hk-name');
        if (!cmd.value.trim()) { extSay('Enter the command you want to run.', true); cmd.focus(); return; }
        ok = await extPost('/api/hooks/create', { event: ev.value, command: cmd.value.trim(), name: nm.value.trim() }, btn);
        if (ok) { cmd.value = ''; nm.value = ''; done = 'Command added.'; extEditor('', false); }
      }
      else if (kind === 'plugin-add') {
        const id = body.querySelector('#pl-id'), nm = body.querySelector('#pl-name'), ds = body.querySelector('#pl-desc');
        if (!nm.value.trim()) { extSay('Give your plugin a name.', true); nm.focus(); return; }
        if (!pluginIdEdited) id.value = suggestedPluginId(nm.value);
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id.value.trim())) {
          body.querySelector('#pl-options').open = true;
          extSay('Use letters or numbers at the start of the folder ID, then letters, numbers, dots, dashes or underscores.', true);
          id.focus(); return;
        }
        const newId = id.value.trim();
        ok = await extPost('/api/plugins/create', { id: newId, name: nm.value.trim(), description: ds.value.trim() }, btn);
        if (!ok) body.querySelector('#pl-options').open = true;
        if (ok) { openAfter = newId; done = 'Plugin created and its window opened. Find its code under Details & code.'; id.value = ''; nm.value = ''; ds.value = ''; pluginIdEdited = false; extEditor('', false); }
      }
      else if (kind === 'plugin-where') {
        if (!extPluginDir) { extSay('the station has not reported a plugins folder yet', true); return; }
        const path = extPluginDir + (btn.dataset.id ? '/' + btn.dataset.id : '');
        // the one clipboard: "copied" only when the copy happened; else the path is shown rather than failing silently
        U.copyText(path).then(ok => extSay(ok ? 'Path copied to your clipboard.' : path));
        return;
      }
      else return;
      if (ok) {
        try { sfx('ok'); } catch (_) {}
        // an approve / turn-off / add / remove changes what waits on approval: NEEDS YOU (rail, NOTIFICATIONS, the bell)
        // re-reads the station now, never up to a minute later (org P01)
        if (typeof NeedsYou !== 'undefined' && NeedsYou.refreshFeeds) NeedsYou.refreshFeeds(true);
        // plugin windows follow approval immediately: a turned-off plugin's open window says so, a new one can open
        if (/^plugin-/.test(kind) && typeof PluginHost !== 'undefined') {
          try {
            await PluginHost.refresh();
            if (openAfter && !PluginHost.open(openAfter)) done = 'Plugin created. Find its code under Details & code.';
            // INSTALL PLACES THE TERMINAL: a plugin that came up with tools gets its body in the lead's room now,
            // so "approve" is the only step between writing a tool and the crew being able to use it.
            const pid = openAfter || (kind === 'plugin-allow' ? btn.dataset.id : '');
            const p = pid ? PluginHost.list().find(x => x.id === pid) : null;
            // FIRST TIME ONLY: a terminal the Commander deliberately removed is not put back by a later re-approve
            // (that would quietly hand the tools back) — the row keeps offering PLACE TERMINAL instead
            let placedBefore = [];
            try { placedBefore = JSON.parse(localStorage.getItem('starnet.pluginTerminalsPlaced') || '[]'); } catch (_) { placedBefore = []; }
            if (p && p.active && Array.isArray(p.tools) && p.tools.length && placedBefore.indexOf(pid) < 0) {
              const r = PluginHost.placeTerminal(pid);
              if (r && r.ok) { try { localStorage.setItem('starnet.pluginTerminalsPlaced', JSON.stringify(placedBefore.concat([pid]).slice(-200))); } catch (_) { /* per-browser memory only */ } }
              const n = p.tools.length + ' tool' + (p.tools.length === 1 ? '' : 's');
              const note = r && r.ok ? (r.existing ? '' : ' Its terminal now stands in the lead’s room, so the lead can use its ' + n + '.')
                : ' Its terminal could not be placed (' + ((r && (r.msg || r.error)) || 'unknown') + ') — place a PLUGIN TERMINAL in BUILD MODE.';
              done = (done || 'Plugin on.') + note;
            }
          } catch (_) {}
        }
        const refreshed = await renderExtensions(); if (done && refreshed) extSay(done);
      }
    });
    renderExtensions();

    // Computer control settings reflect host facts, never a guessed connection badge.
    const cuStatus = body.querySelector('#cu-status');
    const cuMessage = body.querySelector('#cu-message');
    const cuInstall = body.querySelector('#cu-install');
    const cuCheck = body.querySelector('#cu-check');
    const cuChoices = [...body.querySelectorAll('[data-cu-backend]')];
    let cuState = null, cuBusy = false;
    function cuRender(state) {
      cuState = state;
      cuStatus.textContent = (state.backend === 'cua' ? 'CUA' : state.backend === 'win32' ? 'WINDOWS CLASSIC' : 'OFF') + ' — ' + state.detail + (state.envLocked ? ' Selection is controlled by the launch environment.' : '');
      for (const button of cuChoices) {
        button.setAttribute('aria-pressed', String(button.dataset.cuBackend === state.backend));
        button.disabled = cuBusy || state.envLocked || ((!state.desktopShell || !state.nativeSupported) && button.dataset.cuBackend !== 'off') || (button.dataset.cuBackend === 'cua' && (!state.supported || !state.installed));
      }
      cuInstall.textContent = state.installing ? 'INSTALLING CUA…' : (state.installed ? 'REINSTALL CUA ' : 'INSTALL CUA ') + state.version;
      cuInstall.hidden = state.customBinary;
      cuInstall.style.display = state.customBinary ? 'none' : '';
      cuInstall.disabled = cuBusy || state.installing || !state.supported || !state.desktopShell;
      cuCheck.disabled = cuBusy || !state.installed;
    }
    async function cuRefresh() {
      try {
        const state = await Harness.api.get('/api/computer-control');
        cuRender(state);
        if (state.installing) setTimeout(() => { if (cuStatus.isConnected) cuRefresh(); }, 1500);
      }
      catch (_) { cuStatus.textContent = 'Computer control status unavailable. Reopen Abilities after reconnecting.'; }
    }
    async function cuAction(payload) {
      if (cuBusy) return;
      cuBusy = true;
      if (cuState) cuRender(cuState);
      cuMessage.textContent = payload.action === 'install' ? 'Downloading and verifying CUA…' : 'Checking…';
      try {
        const response = await Harness.api.post('/api/computer-control', payload, { timeoutMs: 240000 });
        if (!response.ok || response.j?.error) throw new Error(response.j?.error || 'Computer control request failed');
        cuRender(response.j);
        cuMessage.textContent = response.j.checkDetail || (payload.action === 'install' ? 'Installed. Select CUA to use it for new runs.' : 'Selection saved. Start a new run to use it.');
      } catch (e) { cuMessage.textContent = e.message || 'Computer control request failed'; }
      finally { cuBusy = false; await cuRefresh(); }
    }
    for (const button of [...cuChoices, cuInstall, cuCheck]) button.disabled = true;
    for (const button of cuChoices) button.addEventListener('click', () => cuAction({ action: 'select', backend: button.dataset.cuBackend }));
    cuInstall.addEventListener('click', () => cuAction({ action: 'install', repair: !!cuState?.installed }));
    cuCheck.addEventListener('click', () => cuAction({ action: 'check' }));
    cuRefresh();

    // ===== TOOLSETS: render pill-switch rows from GET /api/toolsets, honestly reflecting placement + consent =====
    const tsListEl = body.querySelector('#ts-list');
    // Refresh the selected agent's workspace projection alongside its host authority.
    let placedTypes = [];
    // How many tool chips a row shows before folding the rest behind a count. WEB & BROWSER grants 36:
    // unfolded they ran seven lines deep and pushed every other toolset below the fold, so the pane's
    // first screen was a wall of `browser.*` instead of the seven families it exists to present. The
    // full list is still one click away — this hides nothing, it just stops one row eating the pane.
    const TS_TOOLS_SHOWN = 8;
    /* THE TOOLSET ICONS (old-UI review 10-26 #5): drawn on the 16px icon grid the dock and row menus use, in a fixed column so
       every name starts on one edge. The sidecar's emoji (🛰 📡 🗄 🔧 🕸 🎨 📓 ♫) drew in colour beside VT323, each a different
       width, so the names started anywhere from 279 to 290 px. */
    const TS_ICON = {
      core: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
      web: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c-2.5 2-2.5 10 0 12M8 2c2.5 2 2.5 10 0 12',
      comms: 'M8 8v6M5 14h6M4.5 4.5a5 5 0 0 0 0 7M11.5 4.5a5 5 0 0 1 0 7M6.5 6.5a2 2 0 0 0 0 3M9.5 6.5a2 2 0 0 1 0 3',
      cabinet: 'M3 2h10v12H3zM3 8h10M7 5h2M7 11h2',
      workbench: 'M2 3h12v10H2zM4.5 6l2 2-2 2M8 10h3.5',
      orchestrator: 'M6 2h4v3H6zM2 11h4v3H2zM10 11h4v3h-4zM8 5v3M4 11V8h8v3',
      studio: 'M2 3h12v10H2zM2 11l4-4 3 3 2-2 3 3M10 5.5h1',
      memory: 'M4 2h9v12H4zM4 2v12M2 5h2M2 8h2M2 11h2M7 5h4M7 8h3',
      jukebox: 'M6 12V3l7-1.5V10.5M6 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM13 10.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'
    };
    const tsIcon = id => '<svg viewBox="0 0 16 16" focusable="false"><path d="' + (TS_ICON[id] || 'M4 4h8v8H4z') + '"/></svg>';
    // TASK DELEGATION is no prop's grant (it comes from the lead run, #192): it never reads NEEDS PROP
    function tsAvailability(t) {
      if (t.available) return 'AVAILABLE';
      if (t.switchEffective && !t.enabled) return 'DISABLED';
      if (t.switchEffective && !t.placed && !t.profileGranted && t.object !== 'orchestrator') return 'NEEDS PROP';
      return 'UNAVAILABLE';
    }
    // where this agent's gear must stand, as GET /api/toolsets proved it (room + workstation), or null
    let tsScope = null;
    /* A DIAGNOSIS WITHOUT A CURE. This span named the exact missing prop and offered nothing to click, so the one row that
       knows what is wrong was the one row you could not act on. The button hands off to the same BUILD MODE deep-link the
       SKILLS library's PLACE uses (arms the palette on the prop), which is the honest path: the prop still lands where the
       Commander puts it. #192: it also names the ROOM the gear must stand in and the workstation the agent already owns (a
       CONSOLE is its seat and compute, nothing more), when the sidecar could prove them; never PLACE ONE for orchestration. */
    function tsInertHint(t, scope) {
      const name = H.gearNames[t.object] || String(t.object || 'prop').toUpperCase(), gear = esc((/^[AEIOU]/.test(name) ? 'an ' : 'a ') + name);   // the name BUILD and SKILLS use
      const where = scope && scope.roomName
        ? (scope.workstation && scope.workstation.label
          ? esc(scope.workstation.label) + ' = this agent’s workstation (compute); other abilities come from gear in ' + esc(scope.roomName)
          : 'this agent’s abilities come from gear in ' + esc(scope.roomName)) + ' — it needs ' + gear + ' there'
        : 'this ability needs ' + gear + ' in this agent’s room';
      const place = t.object && t.object !== 'orchestrator';
      return '<span class="ts-inert" data-tip="' + where + '">' +
          'Needs ' + gear + ' in ' + (scope && scope.roomName ? esc(scope.roomName) : 'the room') +
          (place ? '<button class="bb xs ts-place" type="button" data-ts-place="' + esc(t.object) + '">PLACE ' + esc(name) + '</button>' : '') +
        '</span>';
    }
    function tsRowHTML(t, ri) {
      const off = !t.available;
      const availability = tsAvailability(t);
      const inert = availability === 'NEEDS PROP';
      const hint = inert ? tsInertHint(t, tsScope) : '';
      const source = t.grantSource === 'Full Access' ? 'FULL ACCESS' : t.grantSource;
      const meta = ['<span class="ts-tag">' + (t.available ? esc(source || 'granted') : 'not granted') + '</span>',
        t.consentGated ? '<span class="ts-tag">risky actions may ask</span>' : '']
        .filter(Boolean).join('<span class="ts-sep" aria-hidden="true"> · </span>');
      const isJuke = t.id === 'jukebox';
      const all = (t.tools && t.tools.length) ? t.tools : [];
      const rest = all.length - TS_TOOLS_SHOWN;
      const tools = all.length
        ? '<div class="ts-tools">' + all.map((n, i) =>
            '<code' + (i >= TS_TOOLS_SHOWN ? ' class="ts-tool-more" hidden' : '') + '>' + esc(n) + '</code>').join('') +
            (rest > 0 ? '<button class="ts-more" type="button" data-ts-more="' + esc(t.id) + '">+' + rest + ' more</button>' : '') +
          '</div>'
        : '';
      return '<div class="set-row ts-row' + (off ? ' ts-off' : '') + (inert ? ' ts-inert-row' : '') + '" data-id="' + esc(t.id) + '" style="--ci:' + (ri || 0) + '">' +
          '<details class="ts-inspect"><summary>' +
            '<span class="ts-glyph" aria-hidden="true">' + tsIcon(t.id) + '</span>' +
            '<span class="ts-name">' + esc(t.label) + '</span>' +
            '<span class="ts-count">' + t.toolCount + ' tool' + (t.toolCount === 1 ? '' : 's') + '</span>' +
            '<span class="ts-availability' + (t.available ? ' available' : '') + '">' + availability + '</span>' +
          '</summary><div class="ts-main">' +
            '<span class="ts-desc">' + esc(t.desc) + '</span>' +
            '<span class="ts-meta">' + meta + '</span>' + tools +
          '</div></details>' +
          '<input type="checkbox" data-ts-toggle="' + esc(t.id) + '"' + (t.enabled ? ' checked' : '') + ' aria-label="Enable ' + esc(t.label) + ' for every agent without Full Access"' + (t.switchEffective ? ' data-tip="Turns ' + esc(t.label) + ' on or off for every agent without Full Access"' : ' disabled data-tip-below data-tip="FULL ACCESS overrides this saved switch. Change access first."') + '>' +
          hint + (isJuke ? spotifyInline : '') +
        '</div>';
    }
    const tsAgentEl = body.querySelector('#ts-agent');
    const tsAuthorityEl = body.querySelector('#ts-authority');
    const agents = H.present || [];
    tsAgentEl.innerHTML = agents.map(a => '<option value="' + esc(a.id) + '">' + esc(a.name || a.id) + '</option>').join('') || '<option value="">Station defaults</option>';
    // ORG P21: open on the same agent the skills lane in this console shows (sent from a dossier, or the dossier's own)
    const openOn = typeof H.skillsAgentId === 'function' ? H.skillsAgentId() : (agents[H.sel] && agents[H.sel].id);
    if (openOn && agents.some(a => a.id === openOn)) tsAgentEl.value = openOn; else if (agents[H.sel]) tsAgentEl.value = agents[H.sel].id;
    // Full Access may be limited to a project or a remote machine. Only the live
    // authority can say which limits and switches still apply.
    function tsAccessLine(a) {
      const agent = agents.find(x => x && x.id === a.agentId);
      const P = agent && typeof H.agentPostureOf === 'function' ? H.agentPostureOf(agent) : null;
      const full = a.unrestricted || a.remoteMachine || a.fenced;
      const preset = P && P.approval === 'ask' && P.profile === a.profile ? P : null;
      const label = full ? 'FULL ACCESS' : preset ? preset.label : 'CUSTOM';
      const filesystem = a.profile === 'this-computer' && !full ? 'Local files' : a.filesystemLabel;
      const reach = a.remoteMachine ? 'Remote machine only · switches apply'
        : a.unrestricted ? 'Whole computer · overrides switches'
        : a.fenced ? a.filesystemLabel + ' · overrides switches'
        : preset ? preset.agentBlurb : filesystem + ' · asks first';
      const from = a.source === 'environment' ? 'Launch override'
        : a.source === 'station' ? 'Station override' : '';
      tsAuthorityEl.innerHTML = '<b>' + esc(label) + '</b> ' + esc(reach) +
        (from ? ' · ' + from : '');
      tsAuthorityEl.dataset.tip = a.name + ' · ' + a.approvalLabel + ' · ' + filesystem + '. ' + a.revoke;
    }
    let tsRequest = 0;
    const tsLabels = {};
    tsAgentEl.addEventListener('change', tsRefresh);
    body.querySelector('#ts-refresh').addEventListener('click', tsRefresh);
    // ?placed= for the run preview: a PLUGIN TERMINAL rides by its binding (plugin:<pluginId>), as COMMS hands World.heroCaps
    // to /api/run, so the preview projects that plugin's tools (A5-PROJ-01). Each entry is encoded on its own before the
    // ',' join, so a comma inside a binding stays in that one id (which the run refuses) and never splits off a second entry
    function tsPlacedQuery(caps) {
      return caps.map(c => encodeURIComponent(c.objectType === 'plugin' && c.pluginId ? 'plugin:' + c.pluginId : c.objectType)).join(',');
    }
    async function tsRefresh() {
      const request = ++tsRequest;
      if (tsAuthorityEl.dataset.agent !== tsAgentEl.value) {
        tsAuthorityEl.textContent = 'Checking access…';
        delete tsAuthorityEl.dataset.tip;
        tsListEl.textContent = '';
      }
      try {
        const caps = (typeof World !== 'undefined' && World.heroCaps) ? World.heroCaps(tsAgentEl.value) : [];
        placedTypes = caps.map(c => c.objectType);   // the family rows still read the type
        const j = await Harness.api.get('/api/toolsets?agent=' + encodeURIComponent(tsAgentEl.value) + '&placed=' + encodeURIComponent(tsPlacedQuery(caps)));
        if (request !== tsRequest || !body.isConnected) return;
        if (!j || j.error || !j.authority) throw new Error((j && j.error) || 'authority unavailable');
        const a = j.authority;
        tsAccessLine(a);
        tsAuthorityEl.dataset.agent = tsAgentEl.value;
        const list = (j && j.toolsets) || [];
        tsScope = j.scope || null;
        list.forEach(t => { if (t && t.id) tsLabels[t.id] = t.label || t.id; });   // the toast names the ability, not its id
        tsListEl.innerHTML = '<div class="ability-readout" aria-label="What this agent can use" data-tip="A task or a service can still restrict an available tool.">' +
          '<div><b>' + list.filter(t => t.available).length + '</b><span>AVAILABLE</span></div>' +
          '<div><b>' + list.filter(t => tsAvailability(t) === 'NEEDS PROP').length + '</b><span>NEED A PROP</span></div>' +
          '<div><b>' + list.filter(t => !t.available && tsAvailability(t) !== 'NEEDS PROP').length + '</b><span>UNAVAILABLE</span></div></div>' +
          '<p class="ability-legend">AVAILABLE means this agent has the capability. Each switch below applies to every agent without Full Access.</p>' +
          list.map(tsRowHTML).join('');
        if (body.querySelector('#sp-connect')) setupSpotify(body);   // wire Spotify now the sp-* markup is in the JUKEBOX row
        // Reapply the active search after replacing the rows, including agent changes.
        const search = body.querySelector('.con-search-in');
        if (search && search.value.trim()) search.dispatchEvent(new Event('input', { bubbles: true }));
      } catch (_) {
        if (request !== tsRequest) return;
        delete tsAuthorityEl.dataset.tip;
        tsAuthorityEl.textContent = 'Access unavailable.';
        tsListEl.textContent = ''; H.sayUnread(tsListEl, 'The tools could not be read.', tsRefresh);
      }
    }
    tsListEl.addEventListener('change', async ev => {
      const cb = ev.target.closest('input[data-ts-toggle]'); if (!cb) return;
      const id = cb.dataset.tsToggle; const enabled = cb.checked;
      cb.disabled = true;
      try {
        const r = await Harness.api.post('/api/toolsets/' + encodeURIComponent(id), { enabled });
        const j = r.j || {};
        if (!r.ok || j.error) { cb.checked = !enabled; sfx('bad'); notify('✕ ' + (j.error || 'toggle failed'), 'bad'); }
        else { sfx('tick'); notify((tsLabels[id] || id) + (enabled ? ' on' : ' off') + ' for every agent without Full Access', enabled ? 'good' : undefined); }
      } catch (e) { cb.checked = !enabled; sfx('bad'); notify('✕ ' + ((e && e.message) || 'request failed'), 'bad'); }
      cb.disabled = false;
      tsRefresh();
    });
    // The two non-toggle controls on a toolset row: unfold the rest of the tool chips, and cure an
    // inert row by deep-linking its missing prop into BUILD MODE.
    tsListEl.addEventListener('click', ev => {
      const more = ev.target.closest('button[data-ts-more]');
      if (more) {
        const wrap = more.parentElement;
        if (wrap) wrap.querySelectorAll('.ts-tool-more').forEach(c => { c.hidden = false; });
        more.remove(); sfx('tick'); return;
      }
      const place = ev.target.closest('button[data-ts-place]');
      if (place) {
        sfx('click');
        // H.placeGearForSkill clears this console, opens BUILD MODE and arms the palette on the prop.
        // No mapping for this objectType still opens BUILD MODE + names the gear in a toast, which is the
        // floor of acceptable — never a silent no-op.
        if (typeof H.placeGearForSkill === 'function') H.placeGearForSkill(place.dataset.tsPlace);
        else notify('Open ⚒ BUILD and place a ' + place.dataset.tsPlace + ' to grant these tools', 'warn');
      }
    });
    tsRefresh();

    const listEl = body.querySelector('#mc-list');
    const msgEl = body.querySelector('#mc-msg');
    const formH = body.querySelector('#mc-form-h');
    const addBtn = body.querySelector('#mc-add');
    const cancelBtn = body.querySelector('#mc-cancel');
    const idInput = body.querySelector('#mc-id');
    let editing = null;   // id being edited (null = adding a new connector)
    let stdioAgents = [];

    // ----- transport segmented toggle -----
    function transport() { const on = body.querySelector('.mc-seg-btn.active'); return (on && on.dataset.tp) || 'http'; }
    function setTransport(tp) {
      body.querySelectorAll('.mc-seg-btn').forEach(b => { const a = b.dataset.tp === tp; b.classList.toggle('active', a); b.setAttribute('aria-selected', a ? 'true' : 'false'); });
      body.querySelectorAll('.mc-tp-fields').forEach(f => { f.style.display = String(f.dataset.tp || '').split(/\s+/).indexOf(tp) >= 0 ? '' : 'none'; });
      const tokenFields = body.querySelector('#mc-token-fields'); if (tokenFields) tokenFields.style.display = tp === 'http' ? '' : 'none';
      const oauthNote = body.querySelector('#mc-oauth-note'); if (oauthNote) oauthNote.style.display = tp === 'oauth' ? '' : 'none';
      const dead = tp === 'stdio' && stdioAgents.length === 0;
      addBtn.disabled = dead;
      addBtn.title = dead ? 'set an agent’s execution profile to SAFE CELL first' : '';
      addBtn.textContent = tp === 'oauth' ? (editing ? '✓ SAVE & SIGN IN' : '+ ADD & SIGN IN') : (editing ? '✓ SAVE & RECONNECT' : '+ ADD & CONNECT');
    }
    body.querySelector('#mc-transport').addEventListener('click', ev => {
      const b = ev.target.closest('.mc-seg-btn'); if (!b) return; setTransport(b.dataset.tp); sfx('tick');
    });

    async function loadStdioAgents(selected) {
      const sel = body.querySelector('#mc-agent'); if (!sel) return;
      try {
        const j = await Harness.api.get('/api/execution-profiles');
        stdioAgents = ((j && j.agents) || []).filter(x => x && x.agentId && x.profile && x.profile.id === 'safe-cell' && x.environment && x.environment.effectiveBackend === 'docker' && x.environment.safeCell && x.environment.safeCell.hostileCodeSandbox === true);
      } catch (_) { stdioAgents = []; }
      sel.innerHTML = stdioAgents.length
        ? '<option value="">choose a Safe Cell agent…</option>' + stdioAgents.map(x => '<option value="' + esc(x.agentId) + '">' + esc(x.agentId) + ' — SAFE CELL</option>').join('')
        : '<option value="">no Safe Cell agents available</option>';
      if (selected && stdioAgents.some(x => x.agentId === selected)) sel.value = selected;
      const hint = body.querySelector('#mc-agent-hint');
      if (hint) hint.textContent = stdioAgents.length
        ? 'The server runs inside this agent’s persistent Safe Cell, never as an interactive host child.'
        : 'Set an agent’s execution profile to SAFE CELL first, then return here. Docker must also be available on this machine.';
      if (transport() === 'stdio') setTransport('stdio');
    }

    // ----- key:value textarea parsers (headers use ':' , env uses '=') -----
    function parseKV(text, sep) {
      const out = {}; let bad = null;
      for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim(); if (!line) continue;
        const i = line.indexOf(sep); if (i < 1) { bad = line; break; }
        out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      }
      return { out, bad };
    }

    function resetForm() {
      editing = null;
      formH.textContent = 'Add a service by its address';
      addBtn.textContent = '+ ADD & CONNECT';
      cancelBtn.style.display = 'none';
      idInput.disabled = false;
      ['#mc-id', '#mc-label', '#mc-url', '#mc-token', '#mc-headers', '#mc-timeout', '#mc-command', '#mc-args', '#mc-cwd', '#mc-env']
        .forEach(s => { const el = body.querySelector(s); if (el) el.value = ''; });
      const adv = body.querySelector('#mc-form .mc-adv'); if (adv) adv.open = false;   // a cleared form is the simple form again
      setTransport('http');
    }
    cancelBtn.addEventListener('click', () => { resetForm(); msgEl.textContent = ''; sfx('click'); });

    // populate the form from an existing connector for EDIT (secrets stay blank = keep-saved).
    function startEdit(c) {
      editing = c.id;
      formH.textContent = 'Edit service — ' + (c.label || c.id);
      addBtn.textContent = '✓ SAVE & RECONNECT';
      cancelBtn.style.display = '';
      idInput.disabled = true;
      idInput.value = c.id;
      body.querySelector('#mc-label').value = c.label && c.label !== c.id ? c.label : '';
      body.querySelector('#mc-timeout').value = (c.timeoutMs && c.timeoutMs !== 30000) ? c.timeoutMs : '';
      setTransport(c.transport === 'stdio' ? 'stdio' : (c.oauth ? 'oauth' : 'http'));
      if (c.transport === 'stdio') {
        body.querySelector('#mc-command').value = c.command || '';
        body.querySelector('#mc-args').value = (c.args || []).some(x => x === '<redacted>') ? '' : (c.args || []).join('\n');
        body.querySelector('#mc-cwd').value = '';
        body.querySelector('#mc-env').value = '';
        loadStdioAgents(c.agentId || '');
        msgEl.classList.remove('ok');
        msgEl.textContent = c.hasEnv ? 'Saved environment values are hidden; leave env blank to keep them.' : '';
      } else {
        body.querySelector('#mc-url').value = c.url || '';
        body.querySelector('#mc-token').value = '';   // never round-trip the token
        const hKeys = Object.keys(c.headers || {});
        body.querySelector('#mc-headers').value = hKeys.map(k => k + ': ' + (c.headers[k] === '<redacted>' ? '' : c.headers[k])).join('\n');
        // Unfold the advanced block when this connector actually HAS advanced settings — otherwise an
        // edit would silently hide the headers/timeout it is about to re-save, which reads as data loss.
        const adv = body.querySelector('#mc-form .mc-adv');
        if (adv) adv.open = hKeys.length > 0 || !!(c.timeoutMs && c.timeoutMs !== 30000);
      }
      const addFold = body.querySelector('#mc-add-fold'); if (addFold) addFold.open = true;   // the form is folded by default
      if (host && addFold) host.scrollTop = Math.max(0, addFold.offsetTop - host.offsetTop - 8);   // as the key form does
      (idInput.disabled ? body.querySelector('#mc-label') : idInput).focus({ preventScroll: true });
      sfx('click');
    }

    function badge(state) {
      return ({ up: ['var(--ok)', '● connected'], connecting: ['var(--gold)', '◌ connecting…'],
                cached: ['var(--gold)', '◐ idle · starts on use'],
                down: ['var(--ph-dim)', '○ disabled'], error: ['var(--bad)', '✕ error'] })[state] || ['var(--ph-dim)', '○ ' + esc(state || 'unknown')];
    }
    // msg: this row's own sign-in line ({ text, ok }, from rowMsgs) — said where the SIGN IN was pressed, never only in
    // the pane's bottom line, which sits below the fold (Fiverr 11-30: a refused sign-in "had no visible result").
    function row(c, ri, msg) {
      const b = c.releaseDeferred ? ['var(--gold)', '○ deferred'] : badge(c.state);
      const said = msg && msg.text ? '<div class="msg mc-row-msg' + (msg.ok ? ' ok' : '') + '" role="status" aria-live="polite">' + esc(msg.text) + '</div>' : '';
      const tools = (c.tools && c.tools.length) ? '<div class="mc-tools">' + c.tools.map(t => '<code>' + esc(t) + '</code>').join('') + '</div>' : '';
      const next = c.releaseDeferred ? (c.credentialSaved ? 'Saved connection retained.' : 'Unavailable in this release.') : !c.enabled ? 'Turn on the switch above to let agents use this service.'
        : c.oauth && (c.authRequired || !c.oauthAuthorized) ? 'Sign in below to restore access to this account.'
        : c.catalogSignIn ? 'This service now connects by browser sign-in. SIGN IN below replaces the saved token only after you approve.'
        : c.state === 'error' ? connectWhy(c.label || c.id, c.detail, 'press RELOAD')
        : '';
      const detail = (c.state === 'error' && c.detail && c.detail !== next) ? '<div class="mc-detail">' + esc(c.detail) + '</div>' : '';
      const where = c.transport === 'stdio'
        ? ('<span class="mc-tag">stdio</span> <code>' + esc([c.command].concat(c.args || []).join(' ')) + '</code>' + (c.hasEnv ? ' · env set' : '') +
           '<div class="mc-hint">isolated owner: ' + esc(c.agentId || 'unbound') + ' · persistent Safe Cell</div>')
        : ('<span class="mc-tag">' + (c.oauth ? 'oauth' : 'http') + '</span> ' + esc(c.url)
          // COPY TRUTH: a row must never read "OAuth authorized" AND "reauthentication required" at once — a
          // rejected grant (authRequired) outranks token presence (oauthAuthorized derives from a stored token).
          + (c.releaseDeferred ? (c.credentialSaved ? ' · saved connection retained' : '') : c.oauth ? (c.authRequired ? ' · OAuth grant rejected — sign in again' : (c.oauthAuthorized ? ' · OAuth authorized' : ' · OAuth sign-in needed')) : (c.hasToken ? ' · token saved' : ''))
          + (c.hasHeaders ? ' · headers set' : ''));
      const timeout = (c.timeoutMs && c.timeoutMs !== 30000) ? '<span class="dim"> · ' + Math.round(c.timeoutMs / 1000) + 's</span>' : '';
      return '<div class="mc-row" data-service data-id="' + esc(c.id) + '" data-enabled="' + (c.enabled ? '1' : '0') + '" style="--ci:' + (ri || 0) + '">' +
        '<div class="mc-top">' +
          '<span class="set-row mc-enable"><input type="checkbox" data-act="toggle"' + (c.enabled ? ' checked' : '') + (c.releaseDeferred ? ' disabled' : '') + ' aria-label="Use ' + esc(c.label || c.id) + '"></span>' +
          '<b>' + esc(c.label || c.id) + '</b>' +
          '<span class="mc-state" style="color:' + b[0] + '">' + b[1] + (c.toolCount ? ' · ' + c.toolCount + ' tool' + (c.toolCount === 1 ? '' : 's') : '') + '</span></div>' +
        (c.account && c.account.email ? '<div class="mc-summary">Account at last sign-in: ' + esc(c.account.email) + '</div>' : '') +
        (next ? '<div class="mc-summary">' + esc(next) + '</div>' : '') + said +
        '<details class="mc-inspect"><summary>' + (detail ? 'Error &amp; connection details' : 'Connection details') + (c.tools && c.tools.length ? ' · ' + c.tools.length + ' tools' : '') + '</summary>' +
          '<div class="mc-hint">Service ID: <code>' + esc(c.id) + '</code></div>' +
          '<div class="mc-url dim">' + where + timeout + '</div>' +
          '<div class="mc-hint">' + (c.account && c.account.email ? '' : 'Account identity: not verified by StarNet. ') + 'Browser logins are separate from this connection.</div>' +
          detail + tools +
        '</details>' +
        '<div class="mc-acts">' +
          // an OAuth connector's stored grant can die provider-side (token revoked, DCR client deleted) — a state
          // RELOAD can't cure (it reconnects with the same dead grant) and EDIT can't reach (its form is the
          // http-bearer/stdio editor; there is no bearer to paste). A fresh browser consent is the only cure, so
          // the row always carries it — same engine as the catalog card's ▸ SIGN IN (ccSignIn), which is otherwise
          // unreachable here: the catalog card renders a disabled ✓ ADDED for every installed connector.
          // catalogSignIn = a saved-token row whose catalog entry now signs in: the same engine, and its callback
          // swaps the token for the grant only after consent (EDIT → OAUTH would drop the token first).
          ((c.oauth || c.catalogSignIn) && !c.releaseDeferred ? '<button class="bb xs" data-act="resign" title="' + (c.id === 'google-files' ? 'choose files in Google’s picker">CHOOSE GOOGLE FILES' : c.oauthAuthorized
            ? 're-run the browser OAuth sign-in — the fix for a revoked or expired grant">⏼ RE-SIGN-IN'
            : 'open the browser OAuth sign-in">⏼ SIGN IN') + '</button>' : '') +
          (c.releaseDeferred ? '' :
          '<button class="bb xs" data-act="reload">↻ RELOAD</button>' +
          (c.id === 'google-files' ? '' : '<button class="bb xs" data-act="edit">✎ EDIT</button>')) +
          '<button class="bb xs danger" data-act="remove">✕ REMOVE</button>' +
        '</div></div>';
    }
    let lastList = [];
    // A row's SIGN IN progress and outcome live with that row: kept across list repaints until its next SIGN IN or
    // RELOAD (or its removal). ccSignIn writes through rowSay(id) exactly as it writes any message line.
    const rowMsgs = new Map();   // connector id -> { text, ok }
    function rowSay(id) {
      const cur = () => rowMsgs.get(id) || { text: '', ok: false };
      const paint = () => {
        const m = cur();
        if (!m.text) rowMsgs.delete(id); else rowMsgs.set(id, m);
        const rowEl = listEl.querySelector('.mc-row[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
        if (!rowEl) return;   // repainted later from rowMsgs by refresh()
        let line = rowEl.querySelector(':scope > .mc-row-msg');
        if (!m.text) { if (line) line.remove(); return; }
        if (!line) {
          line = document.createElement('div'); line.className = 'msg mc-row-msg';
          line.setAttribute('role', 'status'); line.setAttribute('aria-live', 'polite');
          rowEl.insertBefore(line, rowEl.querySelector(':scope > .mc-inspect'));
        }
        line.classList.toggle('ok', !!m.ok); line.textContent = m.text;
      };
      const set = (patch) => { rowMsgs.set(id, Object.assign({}, cur(), patch)); paint(); };
      return {
        get textContent() { return cur().text; },
        set textContent(v) { set({ text: String(v == null ? '' : v) }); },
        classList: {
          add: c => { if (c === 'ok') set({ ok: true }); },
          remove: c => { if (c === 'ok') set({ ok: false }); },
          contains: c => c === 'ok' && !!cur().ok
        },
        before: node => msgEl.before(node)   // the Google disclosure keeps its place above the pane's message line
      };
    }
    // ⏼ SIGN IN on a row: one click = at most one auth flow. ccSignIn marks the id pending before its first await, so a
    // second click while that flow runs starts nothing and leaves the row's line as it is.
    function startRowSignIn(id) {
      if (ccPending.has(id)) { sfx('bad'); return false; }
      rowMsgs.delete(id);
      ccSignIn(id, rowSay(id));
      return true;
    }
    async function refresh() {
      try {
        const j = await Harness.api.get('/api/connectors');
        const list = (j && j.connectors) || []; lastList = list;
        const storage = (j && j.credentialStorage) || {};
        const storageError = storage.error;
        renderHandoffs(list);
        const overview = body.querySelector('#mc-overview');
        const notices = body.querySelector('#mc-notices');
        const connected = list.filter(c => !c.releaseDeferred && c.state === 'up').length;
        const deferred = list.filter(c => c.releaseDeferred);
        const attention = list.filter(c => !c.releaseDeferred && (c.state === 'error' || c.authRequired)).length;
        overview.textContent = list.length + ' service' + (list.length === 1 ? '' : 's') + ' · ' + connected + ' connected' + (deferred.length ? ' · ' + deferred.length + ' deferred' : '') + (attention ? ' · ' + attention + ' need attention' : '');
        // "0 services · 0 connected" over NOTHING CONNECTED YET said the same thing twice (UX night 10-26)
        overview.hidden = !list.length && !storageError;
        // A release-wide explanation belongs once above the list, not in every saved service.
        notices.innerHTML = Array.from(new Set(deferred.map(c => c.detail).filter(Boolean))).map(note =>
          '<div class="mc-notice"><b>Service availability</b>' + esc(note) + '</div>').join('');
        if (storageError) {
          overview.textContent = 'Saved services unavailable';
          notices.innerHTML += '<div class="mc-notice"><b>Credential storage</b>' + esc(storageError) + '</div>';
          // START FRESH is the exit the sidecar offers for a store it cannot open (wrong key, damaged, unrecognized):
          // the old files are moved aside, never deleted, and every service is signed in again.
          listEl.innerHTML = '<div class="mc-detail">Your saved connections have not been erased.' + storageNextStep(storage) + '</div>' +
            (storage.canStartFresh ? '<div class="mc-acts"><button class="bb sm danger" id="mc-start-fresh" type="button">START FRESH</button></div>' : '');
          const fresh = listEl.querySelector('#mc-start-fresh');
          if (fresh && typeof ArmConfirm !== 'undefined' && ArmConfirm.wire) {
            ArmConfirm.wire(fresh, {
              armedLabel: 'SURE? SIGN IN AGAIN', restLabel: 'START FRESH', timeoutMs: 4000,
              onArm: () => sfx('bad'),
              onConfirm: async () => {
                fresh.disabled = true;
                let r = null;
                try { r = await Harness.api.post('/api/connectors/storage/start-fresh', { confirm: true }); } catch (_) {}
                if (r && r.ok) { sfx('ok'); notify(startFreshKeptText(r.j)); }
                else { sfx('bad'); notify('START FRESH failed: ' + (r ? Harness.api.why(r) : 'the station did not answer')); }   // a refusal is an answer
                refresh();
              }
            });
          }
          return;
        }
        notices.innerHTML += storageNoticeHtml(storage);
        if (list.length) {
          const expanded = new Set(Array.from(listEl.querySelectorAll('.mc-inspect[open]')).map(el => el.closest('.mc-row').dataset.id));
          listEl.innerHTML = list.map((c, i) => row(c, i, rowMsgs.get(c.id))).join('');
          listEl.querySelectorAll('.mc-inspect').forEach(el => { el.open = expanded.has(el.closest('.mc-row').dataset.id); });
        }
        else {
          // the way in for almost everyone is an app from SERVICES; a service by its own address is the fold below
          listEl.innerHTML = '<div class="empty-state"><span class="es-glyph">⧉</span>' +
            '<b>NOTHING CONNECTED YET</b><span>Connect Gmail, Notion or GitHub from SERVICES.</span>' +
            '<button class="es-cta" id="mc-empty-cta" type="button" data-ab-to="catalog">⊞ OPEN SERVICES</button></div>';
        }
        wireRemoveButtons();
      } catch (_) {
        body.querySelector('#mc-overview').hidden = true;
        body.querySelector('#mc-notices').textContent = '';
        listEl.textContent = ''; H.sayUnread(listEl, 'Your services could not be read.', refresh);
      } finally { kyPlatformsRefresh(); }   // CONNECTED PLATFORMS on the same page shows these connections too
    }
    // "✓ connected" from an earlier press is no longer true once a service is removed or switched
    function clearDone() {
      for (const el of [msgEl, ccMsgEl, kyMsgEl]) if (el.classList.contains('ok')) { el.classList.remove('ok'); el.textContent = ''; }
    }
    // EVERY JSON EXCHANGE HERE IS Harness.api.post (truthful acks, 2026-11-03): a refusal is the station's answer, worded by
    // Harness.api.why, and "connected" / "saved" appear only on r.ok. The bare postJSON helper threw the Response away at
    // three sites, so a plain-text refusal parsed to {} and read as "not connected" or "the station did not answer".
    // A save or reload waits on the server's connector handshake (up to 120 s), so its deadline outlasts that.
    const CONNECT_WAIT = { timeoutMs: 180000 };

    /* ⛔ AN ERRORED ENDPOINT IS NOT AN EMPTY ONE, AND A REFUSAL IS NOT AN OFFLINE STATION.
       `(await fetch(u)).json()` resolves on 4xx/5xx: a JSON error body parses fine, `j.groups` comes back
       undefined, and the panel prints "no platform directory available" / "No keyed platform connected yet" —
       a CONFIRMED EMPTY over a read that never succeeded. A non-JSON error (the plain-text `forbidden token`
       a 403 returns) throws instead, and the catch printed "offline — start it", which is the opposite
       of true: the station answered, it just refused. Both readings send a Commander to fix the wrong thing —
       or to re-add a key they already have.

       Returns {ok, json, status, offline} so a caller can say which of the three actually happened. */
    async function readJSON(path) {
      let r;
      try { r = await fetch(path, { cache: 'no-store' }); }
      catch (_) { return { ok: false, offline: true, status: 0, json: null }; }
      if (!r.ok) return { ok: false, offline: false, status: r.status, json: null };
      try { return { ok: true, offline: false, status: r.status, json: await r.json() }; }
      catch (_) { return { ok: false, offline: false, status: r.status, json: null }; }
    }
    // the one honest sentence for a failed read: offline vs the station refusing/erroring, with the key that reads it again.
    function readFailed(el, res, offlineMsg, again) {
      const count = el.previousElementSibling.querySelector('.set-sub-d'); if (count) count.textContent = '';   // unread is not 0
      el.textContent = '';
      H.sayUnread(el, res.offline ? offlineMsg : 'The station answered, but could not read this list' + (res.status ? ' (error ' + res.status + ')' : '') + '. If it stays, restart StarNet.', again);
    }
    const nameOf = id => { const c = lastList.find(x => x.id === id); return (c && c.label) || id; };   // what the page calls it, never its inner id
    async function removeConnector(id, btn) {
      const name = nameOf(id);
      if (btn) btn.disabled = true;
      try {
        const r = await Harness.api.post('/api/connectors/remove', { id });
        if (!r.ok) {
          notify(name + ' was NOT removed', 'warn');
          msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + Harness.api.why(r); sfx('bad');
        } else {
          notify(name + ' removed'); sfx('click'); rowMsgs.delete(id); ccSaid.delete(id); clearDone(); if (editing === id) resetForm(); ccRefresh();
        }
      } catch (e) { msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + ((e && e.message) || 'request failed'); sfx('bad'); }
      if (btn && btn.isConnected) btn.disabled = false;
      refresh();
    }
    function wireRemoveButtons() {
      if (typeof ArmConfirm === 'undefined' || !ArmConfirm.wire) return;
      listEl.querySelectorAll('button[data-act="remove"]').forEach(btn => {
        const rowEl = btn.closest('.mc-row'); const id = rowEl && rowEl.dataset.id;
        if (!id) return;
        btn.dataset.wired = '1';
        ArmConfirm.wire(btn, {
          armedLabel: 'SURE? REMOVE',
          restLabel: '✕ REMOVE',
          timeoutMs: 4000,
          onArm: () => sfx('bad'),
          onConfirm: () => removeConnector(id, btn)
        });
      });
    }
    listEl.addEventListener('click', async ev => {
      const btn = ev.target.closest('button[data-act]'); if (!btn) return;
      const rowEl = ev.target.closest('.mc-row'); const id = rowEl && rowEl.dataset.id; if (!id) return;
      const act = btn.dataset.act;
      if (act === 'edit') { const c = lastList.find(x => x.id === id); if (c) startEdit(c); return; }
      // ⏼ RE-SIGN-IN: a fresh OAuth consent for an installed connector — the callback upserts new tokens and
      // reconnects, so this works for revoked/expired grants where RELOAD just re-errors. ccSignIn owns the
      // pending/poll state; its progress and outcome land on THIS ROW (rowSay), not the pane's off-screen bottom line.
      if (act === 'resign') { if (startRowSignIn(id)) { ccSaid.delete(id); ccSayPaint(id); sfx('click'); } return; }
      if (act === 'remove' && btn.dataset.wired === '1') return; // ArmConfirm owns both clicks.
      if (act === 'remove') { await removeConnector(id, btn); return; } // defensive fallback for stripped builds.
      btn.disabled = true;
      try {
        if (act === 'reload') {
          if (!ccPending.has(id)) { rowMsgs.delete(id); ccSaid.delete(id); ccSayPaint(id); }   // a fresh look at the row retires its last line, here and on its card
          msgEl.classList.remove('ok'); msgEl.textContent = 'reloading ' + nameOf(id) + '…';
          const r = await Harness.api.post('/api/connectors/refresh', { id }, CONNECT_WAIT);
          const j = r.j || {};
          if (r.ok && j.status && j.status.state === 'up') { msgEl.classList.add('ok'); msgEl.textContent = '✓ ' + nameOf(id) + ' connected — ' + (j.status.toolCount || 0) + ' tool(s)'; }
          else {
            const name = nameOf(id), why = r.ok || (j.status && j.status.detail) ? connectWhy(name, j.status && j.status.detail, 'press RELOAD again') : Harness.api.why(r);
            msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + (why.startsWith(name) ? '' : name + ' — ') + why;
          }
          sfx('click');
        }
      } catch (e) { msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + ((e && e.message) || 'request failed'); sfx('bad'); }
      refresh();
    });
    // per-connector ENABLE pill switch (upgraded presentation of the old DISABLE/ENABLE button; same server flag).
    listEl.addEventListener('change', async ev => {
      const cb = ev.target.closest('input[data-act="toggle"]'); if (!cb) return;
      const rowEl = ev.target.closest('.mc-row'); const id = rowEl && rowEl.dataset.id; if (!id) return;
      const c = lastList.find(x => x.id === id) || {};
      cb.disabled = true;
      try {
        const r = await Harness.api.post('/api/connectors', { id, transport: c.transport, enabled: cb.checked }, CONNECT_WAIT);
        if (!r.ok) {
          cb.checked = !cb.checked; msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + Harness.api.why(r); sfx('bad');
        } else { sfx('tick'); rowMsgs.delete(id); ccSaid.delete(id); ccSayPaint(id); clearDone(); }
      }
      catch (e) { cb.checked = !cb.checked; msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + ((e && e.message) || 'request failed'); sfx('bad'); }
      cb.disabled = false;
      refresh();
    });
    addBtn.addEventListener('click', async () => {
      const id = (idInput.value || '').trim();
      const label = (body.querySelector('#mc-label').value || '').trim();
      const tp = transport();
      if (!id) { sfx('bad'); msgEl.classList.remove('ok'); msgEl.textContent = 'an id is required'; return; }
      const httpMode = tp !== 'stdio';
      const payload = { id, label, transport: httpMode ? 'http' : 'stdio', enabled: true };
      if (httpMode) {
        const url = (body.querySelector('#mc-url').value || '').trim();
        if (!url) { sfx('bad'); msgEl.classList.remove('ok'); msgEl.textContent = 'a server URL is required'; return; }
        payload.url = url;
        payload.oauth = tp === 'oauth';
        const token = body.querySelector('#mc-token').value || '';
        if (tp === 'http' && token) payload.token = token;   // blank keeps the saved one (on edit)
        const h = parseKV(body.querySelector('#mc-headers').value, ':');
        if (h.bad) { sfx('bad'); msgEl.classList.remove('ok'); msgEl.textContent = 'header needs "Name: value" — check: ' + h.bad; return; }
        payload.headers = h.out;
      } else {
        const agentId = (body.querySelector('#mc-agent').value || '').trim();
        const command = (body.querySelector('#mc-command').value || '').trim();
        if (!agentId) { sfx('bad'); msgEl.classList.remove('ok'); msgEl.textContent = 'choose a Safe Cell agent'; return; }
        if (!command) { sfx('bad'); msgEl.classList.remove('ok'); msgEl.textContent = 'a stdio command is required'; return; }
        payload.agentId = agentId;
        payload.command = command;
        const argText = body.querySelector('#mc-args').value || '';
        if (argText.trim() || !editing) payload.args = argText.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        const cwd = (body.querySelector('#mc-cwd').value || '').trim();
        if (cwd) payload.cwd = cwd;
        const envText = body.querySelector('#mc-env').value || '';
        if (envText.trim()) {
          const e = parseKV(envText, '=');
          if (e.bad) { sfx('bad'); msgEl.classList.remove('ok'); msgEl.textContent = 'environment needs "NAME=value" — check: ' + e.bad; return; }
          payload.env = e.out;
        }
      }
      const to = (body.querySelector('#mc-timeout').value || '').trim();
      if (to) payload.timeout = Number(to);
      msgEl.classList.remove('ok'); msgEl.textContent = (editing ? 'saving ' : 'connecting ') + id + '…';
      try {
        const r = await Harness.api.post('/api/connectors', payload, CONNECT_WAIT);
        const j = r.j || {};
        // saved:true is the station's verdict even when the live handshake failed (200 {ok:false, saved:true}): an OAuth row
        // signs in next. Any other refusal is said in the station's words.
        if (tp === 'oauth' && j.saved) {
          // The unsigned 401 is expected between the durable config save and the callback. Start the same proven
          // browser flow as catalog connectors; the poll waits for oauthAuthorized before treating that 401 as final.
          await ccSignIn(id, msgEl, label || id);
          if (ccPending.has(id)) resetForm();
        } else if (!r.ok && !j.saved) { msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + Harness.api.why(r); sfx('bad'); }
        else if (j.status && j.status.state === 'up') {
          msgEl.classList.add('ok'); msgEl.textContent = '✓ connected — ' + (j.status.toolCount || 0) + ' tool(s) available'; sfx('click');
          notify((label || id) + (editing ? ' saved' : ' connected'), 'good');
          resetForm();
        } else { msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + connectWhy(label || id, j.error || (j.status && j.status.detail), 'check its address and press RELOAD'); sfx('bad'); }
      } catch (e) { msgEl.classList.remove('ok'); msgEl.textContent = '✕ ' + ((e && e.message) || 'the station did not answer'); sfx('bad'); }
      refresh();
    });
    refresh();
    loadStdioAgents('');
    // NB: setupSpotify(body) is invoked from tsRefresh() above, once the JUKEBOX toolset row has mounted the sp-* markup.

    // ===== CATALOG: unified discovery over connector and platform API catalogs =====
    // Each card installs by pre-filling the SAME POST /api/connectors upsert the manual form uses; the manager
    // then really connects and reports honest live state, so a card never claims more than the backend proves.
    const ccListEl = body.querySelector('#cc-list');
    const ccMsgEl = body.querySelector('#cc-msg');
    // What a service answers is said on its own card, where the key was pressed, and stays over a repaint until its next press. The line
    // under the whole list (far below the window's edge) is left for a service that has no card.
    const ccSaid = new Map();   // card id -> { text, ok }
    const ccCardOf = id => ccListEl.querySelector('.cc-card[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
    function ccSayPaint(id) {
      const card = ccCardOf(id), said = ccSaid.get(id) || { text: '', ok: false }; if (!card) return;
      let line = card.querySelector('.cc-said');
      if (!line) {
        if (!said.text) return;
        line = document.createElement('div'); line.className = 'msg cc-said';
        line.setAttribute('role', 'status'); line.setAttribute('aria-live', 'polite');
        card.appendChild(line);
      }
      line.classList.toggle('ok', !!said.ok); line.textContent = said.text;
    }
    function ccSay(id) {
      if (!ccCardOf(id)) return ccMsgEl;
      const set = patch => { ccSaid.set(id, Object.assign({ text: '', ok: false }, ccSaid.get(id), patch)); ccSayPaint(id); };
      return {
        get textContent() { return (ccSaid.get(id) || { text: '' }).text; },
        set textContent(v) { set({ text: String(v == null ? '' : v) }); },
        classList: { add: () => set({ ok: true }), remove: () => set({ ok: false }) },
        before: node => ccMsgEl.before(node),   // a sign-in's own question keeps its place; when it is gone show() goes back to the card
        show: () => { const card = ccCardOf(id); if (card) card.scrollIntoView({ block: 'center' }); }
      };
    }
    let ccCache = [];   // flat catalog entries, so a click reads the authoritative id/url/name (never re-typed)
    let ccAlternatives = new Map();
    // CATEGORY FOLDS (UX night 10-25): eighteen categories as one ~23,000px wall was the catalog a newcomer met. Popular
    // stays open; every other category is a one-line fold with its count, so the whole catalog reads as an index.
    // A fold the Commander opens or closes stays that way while the window lives (refreshes re-render every card).
    const ccFoldOpen = new Map();
    const ccDefaultOpen = cat => ccFoldOpen.has(cat) ? ccFoldOpen.get(cat) : cat === 'Popular';
    const ccEntry = id => ccCache.find(x => (x.catalogId || x.id) === id);
    const ccPending = new Set();   // connector ids with an in-flight OAuth sign-in (guards duplicate popups/pollers)
    const ccTimers = new Map();    // id -> live poll interval, so a CANCEL / panel-close can clear it (EL-11 #13)
    const ccPendingWin = new Map();// id -> popup window handle (browser) so a CANCEL can close a still-open consent tab
    const ccAttempts = new Map();  // id -> { attemptId, controller }; CANCEL reaches backend discovery too
    // Stop and forget the poll for a connector — used by success/error/cap paths, the CANCEL affordance, and the
    // panel-leaves-DOM self-terminate guard. Idempotent (a missing id is a no-op).
    function stopCcPoll(id) { const t = ccTimers.get(id); if (t) { clearInterval(t); ccTimers.delete(id); } }
    // Restore a signing-in card's action button back to its idle SIGN IN state so a re-click starts fresh.
    function ccResetSignBtn(id) {
      const btn = ccListEl && ccListEl.querySelector('.cc-card[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] button[data-cc-act]');
      if (btn && (btn.dataset.ccAct === 'signin' || btn.dataset.ccAct === 'signin-cancel')) {
        btn.dataset.ccAct = 'signin'; btn.textContent = btn.dataset.idleLabel || 'SIGN IN'; btn.disabled = false;
        btn.title = 'opens a secure browser sign-in (OAuth)';
      }
    }
    // auth tier chip: glyph, label, colour. Drives the honest "what will adding this cost me" cue.
    // CRT glyphs, not emoji (⚡🔑🔒 punched holes in the phosphor look). ▸ = no setup; API key + OAUTH ride as plain
    // colour-coded text chips (gold / dim) — VT323 has no key/lock glyph that renders (⚿ came out as tofu), and the
    // task says plain text chips are fine. The render below omits the leading glyph when it's empty.
    const CC_CHIP = { none: ['▸', 'no setup', 'var(--ok)'], apikey: ['', 'API key', 'var(--gold)'], oauth: ['', 'sign in', 'var(--ph-dim)'] };
    // Shared local brand marks. SPOD's wordmark needs a wider frame than square symbols.
    function ccSeal(e) {
      return '<span class="cc-brand' + (e.id === 'spod' ? ' cc-brand-wide' : '') + '" aria-hidden="true">' + (ClassIcons.brandIcon(e) || esc(e.name.slice(0, 2).toUpperCase())) + '</span>';
    }
    function ccCard(e, ci, paired = false) {
      const cardId = e.catalogId || e.id;
      const chip = e.platformApi && e.unattendedSupported === false
        ? ['', 'manual setup', 'var(--gold)']
        : e.appPassword ? ['', 'app password', 'var(--gold)']
        : e.signInHeld ? ['', 'blocked by Google', 'var(--gold)']
        : (e.signInAvailable === false ? ['', e.releaseDeferred ? 'deferred' : 'sign-in unavailable', 'var(--gold)'] : (CC_CHIP[e.authType] || CC_CHIP.none));
      const origin = e.googleApi ? '<span class="cc-badge cc-official" title="StarNet connector using Google’s APIs">STARNET · GOOGLE API</span>' : e.platformApi
        ? (e.apiVia ? '<span class="cc-badge cc-community" title="this vendor publishes no API of its own">via ' + esc(e.apiVia) + '</span>'
                    : '<span class="cc-badge cc-official" title="first-party REST API documented by the vendor">✓ official API</span>')
        : (e.official ? '<span class="cc-badge cc-official" title="first-party server, run by the vendor">✓ official</span>'
                      : '<span class="cc-badge cc-community" title="community-run server">community</span>');
      const signLabel = e.id === 'google-files' ? 'CHOOSE GOOGLE FILES' : e.deviceFlow ? 'SIGN IN WITH CODE' : e.googleApi ? 'SIGN IN WITH GOOGLE' : 'SIGN IN';
      let action;
      if (e.installed) action = '<button class="bb xs" data-cc-act="manage" data-id="' + esc(cardId) + '">MANAGE SERVICE</button>' +
        // a rejected or revoked app password is fixed HERE (the login error says so): re-open the same form
        (e.appPassword ? '<button class="bb xs" data-cc-act="key" data-id="' + esc(cardId) + '">NEW APP PASSWORD</button>' : '');
      else if (e.platformApi) action = '<button class="bb xs" data-cc-act="platform" data-id="' + esc(cardId) + '">' + (paired ? 'ADD KEY FOR SCRIPTS' : 'SET UP API KEY') + '</button>';
      else if (e.googleApi && e.signInAvailable === false) action =
        '<button class="bb xs" disabled>' + (e.releaseDeferred ? 'DEFERRED' : 'UNAVAILABLE') + '</button>';
      else if (e.authType === 'oauth') action = e.url
        ? '<button class="bb xs" data-cc-act="signin" data-id="' + esc(cardId) + '" data-idle-label="' + signLabel + '" title="opens a secure browser sign-in (OAuth)">' + signLabel + '</button>'
        : (e.via
          // url-less oauth entry reachable through an aggregator: a LIVE jump to that card, never a mute dead button.
          ? '<button class="bb xs" data-cc-act="via" data-id="' + esc(cardId) + '" data-via="' + esc(e.via) + '" title="no direct endpoint — jump to the connector that reaches it">▸ VIA ' + esc(e.via.toUpperCase()) + '</button>'
          : '<button class="bb xs" data-cc-act="soon" disabled title="not directly wired yet — see the note">SOON</button>');   // an oauth entry with no endpoint and no aggregator is honestly not sign-in-able
      else if (e.authType === 'apikey') action = '<button class="bb xs" data-cc-act="key" data-id="' + esc(cardId) + '">' + (e.appPassword ? 'SET UP APP PASSWORD' : 'SET UP API KEY') + '</button>';
      else action = '<button class="bb sm" data-cc-act="add" data-id="' + esc(cardId) + '">+ ADD</button>';
      const keyDelivery = e.keyHeader
        ? '<code>' + esc(e.keyHeader) + ': &hellip;</code>'
        : '<code>Authorization: Bearer &hellip;</code>';
      const keyField = e.appPassword
        // address FIRST: both Google links then open as that account (authuser), so a browser signed in to several
        // Google accounts never mints the password on the wrong one (the #1 cause of "Gmail did not accept")
        ? '<div class="cc-key cc-apppw" style="display:none"><label>1. Gmail address' +
            '<input type="text" inputmode="email" class="key-input" data-cc-addr="' + esc(cardId) + '" aria-label="Gmail address" placeholder="you@gmail.com" autocomplete="off" spellcheck="false"></label>' +
            '<div>2. For this account, <a data-g-acct="https://myaccount.google.com/signinoptions/two-step-verification" href="https://myaccount.google.com/signinoptions/two-step-verification" target="_blank" rel="noopener">enable 2-Step Verification ↗</a> then ' +
            '<a data-g-acct="' + esc(e.homepage || 'https://myaccount.google.com/apppasswords') + '" href="' + esc(e.homepage || 'https://myaccount.google.com/apppasswords') + '" target="_blank" rel="noopener">create an app password ↗</a>.</div>' +
            '<label>3. Paste the 16-letter app password' +
            '<input type="password" class="key-input" data-cc-key="' + esc(cardId) + '" aria-label="Google app password" placeholder="16-letter app password" autocomplete="off" spellcheck="false"></label>' +
            '<div class="mc-hint">StarNet saves the password on this computer. Mail read here is never sent to StarNet credits.</div>' +
            '<details class="cc-help"><summary>Account help &amp; privacy</summary>' +
              '<div class="mc-hint">Both links use the address above. Work or school administrators can disable app passwords. StarNet uses IMAP and SMTP directly and never displays the saved password again. Remove the connection in Connected or revoke the app password in Google.</div>' +
              '<div class="mc-hint">' + esc(e.blurb) + '</div>' + origin +
            '</details></div>'
        : (e.authType === 'apikey' || e.deviceFlow) && !e.platformApi
        ? '<div class="cc-key" style="display:none"><div class="mc-hint">1. Open your ' + esc(e.name) + ' account and create an API key or token. ' + (e.homepage ? '<a href="' + esc(e.homepage) + '" target="_blank" rel="noopener">Open ' + esc(e.name) + ' ↗</a>' : '') + '<br>2. Paste it below, then choose CONNECT.</div><input type="password" class="key-input" data-cc-key="' + esc(cardId) + '" aria-label="' + esc(e.name) + ' API key or token" placeholder="' + esc(e.name) + ' API key / token" autocomplete="off" spellcheck="false">' +
            '<div class="mc-hint">Kept on this computer, sent as ' + keyDelivery + ', never displayed again.</div></div>'
        : '';
      const clientField = e.installed && e.googleApi && e.signInAvailable === false
        ? '<div class="mc-hint">' + esc(e.signInMessage || 'Google sign-in is not available in this build. StarNet needs to finish enabling it. No account setup is required from you.') + '</div>' : '';
      const home = e.homepage ? ' <a class="cc-home dim" href="' + esc(e.homepage) + '" target="_blank" rel="noopener">Open ' + esc(e.name) + ' ↗</a>' : '';
      // data-search: the console search box (stationui.js doFilter) matches textContent + this attribute, so a
      // Commander typing "google drive" reaches the Google Workspace card even though those words are only in
      // its blurb by luck. Off-screen matching text only — never rendered.
      const alias = (Array.isArray(e.aliases) && e.aliases.length) ? ' data-search="' + esc(e.aliases.join(' ')) + '"' : '';
      const presets = (Array.isArray(e.presets) && e.presets.length)
        ? '<div class="mc-hint">PRESETS · ' + e.presets.map(esc).join(' · ') + '</div>'
        : '';
      const platformMeta = e.platformApi
        ? (e.note ? '<div class="mc-hint">' + esc(e.note) + '</div>' : '') +
          '<div class="mc-url dim"><code>' + esc(e.envVar) + '</code>' +
            (e.docsUrl ? ' · <a class="dim" href="' + esc(e.docsUrl) + '" target="_blank" rel="noopener">docs ↗</a>' : '') + '</div>'
        : '';
      const setupHint = e.installed ? (e.releaseDeferred ? 'Saved connection retained. Open Manage Service to view or remove it.' : 'Setup saved. Open Manage Service to check access or reconnect.')
        : e.signInAvailable === false ? (e.signInMessage || 'Sign-in is unavailable in this build.')
        : e.platformApi ? (e.unattendedSupported === false ? 'Manual setup required. See the service instructions before adding a key.' : 'Requires an API key from your account. Guided setup opens the key form.')
        : e.appPassword ? 'Needs a Google app password.'
        : e.authType === 'apikey' ? 'Requires an API key or token from your account.'
        : e.deviceFlow ? 'Enter the short code on GitHub, then return here.'
        : e.authType === 'oauth' ? (e.url ? 'Sign in in your browser, then return here to check the connection.' : 'Connect through the service shown below.')
        : e.local ? 'Start the local service first, then connect.' : 'No account credentials needed.';
      // The summary owns both info and setup. OAuth stays outside it so Cancel is
      // always reachable. An API-only filter still needs a complete standalone row.
      const brief = {
        'gmail-app-password': 'Read, draft & send mail', notion: 'Pages & databases', github: 'Repositories & issues',
        canva: 'Designs', linear: 'Issues & projects', stripe: 'Payments & invoices', asana: 'Tasks & projects',
        clickup: 'Tasks, docs & spaces'
      };
      const failed = !!e.live && e.live.state === 'error';
      const warning = e.releaseDeferred || e.signInAvailable === false || e.signInHeld || e.unattendedSupported === false;
      // the row says what the service is for; how it is set up is on the key beside it
      const what = String(e.blurb || '').replace(/\s+(?:Needs .{1,40} sign-in \(OAuth\)|Paste (?:your|an?) .{1,40}|Sign in with Google to connect your account)\.$/, '');
      // a long one stops at its first pause, not in the middle of a word; the hover tip and the opened card have all of it
      const about = brief[cardId] || (what.length > 70 && (/^.{20,}?(?=\. | — |: | \()/.exec(what) || [])[0]) || what || chip[1];
      // what CONNECTED says of it, when the station has just said so; else only that it is set up
      const live = e.live && (e.live.enabled === false ? 'Switched off' : e.live.state === 'error' ? 'Not working'
        : e.live.state === 'up' ? 'Connected' + (e.live.toolCount ? ' · ' + e.live.toolCount + ' tool' + (e.live.toolCount === 1 ? '' : 's') : '') : '');
      const note = warning ? chip[1] : e.installed ? live || 'Setup saved' : e.local ? 'Local service · ' + about : about;
      const codeSignIn = e.deviceFlow && !warning && !e.installed;
      const name = e.id === 'gmail-app-password' && !e.installed ? 'Gmail' : e.name;
      return '<div class="cc-card' + (e.installed ? ' cc-on' : '') + '" data-id="' + esc(cardId) + '"' + alias +
          ' data-auth="' + esc(e.authType || 'none') + '" data-installed="' + (e.installed ? '1' : '0') + '"' +
          ' style="--ci:' + (ci || 0) + '" role="group" aria-label="' + esc(e.name) + '">' +
          (paired ? '<div class="cc-api-label"><b>' + esc(e.name) + ' API</b>' +
            (warning || e.installed ? '<span class="cc-brief' + (warning ? ' cc-warning' : '') + '">' + esc(note) + '</span>' : '') +
            platformMeta + '</div>' : '') +
          '<details class="cc-details"><summary aria-label="Connection details for ' + esc(e.name) + ' — ' + esc(note) + '">' +
            '<span class="cc-head">' + ccSeal(e) + '<span class="cc-identity"><b>' + esc(name) + '</b></span></span>' +
            '<span class="cc-brief' + (warning || failed ? ' cc-warning' : '') + '" data-tip="' + esc(note === about && !brief[cardId] ? what || note : note) + '">' + esc(note) + '</span></summary>' +
            '<div class="cc-details-body">' +
              '<div class="cc-blurb">' + esc(codeSignIn ? e.blurb : what) + '</div>' +
              (codeSignIn && e.blurb ? '' : '<div class="mc-hint cc-setup-hint">' + esc(setupHint) + '</div>') +
              clientField + presets + platformMeta + '<div class="cc-source">' + origin + home + '</div>' +
            '</div>' + keyField + '</details>' +
          '<div class="cc-acts">' + action +
            (e.deviceFlow && !e.installed ? '<button class="bb sm cc-token" data-cc-act="key" data-id="' + esc(cardId) + '">USE PERSONAL ACCESS TOKEN</button>' : '') +
          '</div>' +
        '</div>';
    }
    function ccGroupHTML(g) {
      if (!g.connectors || !g.connectors.length) return '';
      return '<details class="cc-group" data-cat="' + esc(g.category) + '"' + (ccDefaultOpen(g.category) ? ' open' : '') + '>' +
          '<summary class="sec"><span class="sec-l">' + esc(g.category) + '</span>' +
          '<span class="sec-tag">' + g.connectors.length + '</span><span class="sec-r"></span><span class="sec-nd"></span></summary>' +
        '<div class="cc-grid">' + g.connectors.map((e, i) => {
          const alternate = ccAlternatives.get(e.catalogId || e.id);
          return alternate ? '<div class="cc-service">' + ccCard(e, i) + ccCard(alternate, i, true) + '</div>' : ccCard(e, i);
        }).join('') + '</div></details>';
    }
    const ccReplaced = e => !!(e.signInHeld && e.useInstead && !e.installed);
    // Editorial picks, not a claim about measured customer usage. Move rather than duplicate
    // cards so sign-in progress, search results and saved-service counts have one owner.
    function ccPopularGroups(groups) {
      const picks = ['gmail', 'gmail-app-password', 'google-drive', 'google-calendar', 'notion', 'github', 'canva', 'linear', 'stripe', 'asana', 'clickup'];
      const entries = groups.flatMap(g => g.connectors);
      const popular = picks.map(id => entries.find(e => e.id === id && !e.platformApi && e.signInAvailable !== false && !e.releaseDeferred && e.url)).filter(Boolean).slice(0, 8);
      const selected = new Set(popular);
      return (popular.length ? [{ category: 'Popular', connectors: popular }] : []).concat(
        groups.map(g => ({ category: g.category, connectors: g.connectors.filter(e => !selected.has(e)) })).filter(g => g.connectors.length));
    }
    async function ccRefresh() {
      try {
        const pair = await Promise.all([
          Harness.api.get('/api/connectors/catalog'),
          Harness.api.get('/api/servicekeys/catalog'),
          Harness.api.get('/api/connectors').catch(() => null)   // only says more about a saved service: without it a row says "Setup saved"
        ]);
        const j = pair[0] || {}, keyed = pair[1] || {};
        // A platform API is catalog-worthy but it is NOT an MCP connector. Normalize only the card grammar;
        // `platformApi` keeps its action on the KEYS/servicekeys path and prevents ccInstall from ever seeing it.
        const platformGroups = ((keyed && keyed.groups) || []).map(g => ({
          category: g.category,
          connectors: (g.platforms || []).map(p => Object.assign({}, p, {
            authType: p.unattendedSupported === false ? 'manual' : 'apikey',
            official: true,
            platformApi: true,
            catalogId: 'platform:' + p.id
          }))
        }));
        // Platform categories lead: a Commander asking for Printify should not have to scroll past the entire
        // MCP directory. Exact-name categories merge so Developer Tools does not render twice.
        const groups = [];
        ccAlternatives = new Map();
        const connections = ((j && j.groups) || []).flatMap(g => g.connectors || []);
        for (const c of (pair[2] && pair[2].connectors) || []) { const e = connections.find(x => x.id === c.id); if (e) e.live = c; }
        const serviceName = value => String(value || '').trim().toLowerCase();
        for (const group of platformGroups) {
          group.connectors = group.connectors.filter(platform => {
            const primary = connections.find(c => serviceName(c.name) === serviceName(platform.name));
            if (!primary) return true;
            ccAlternatives.set(primary.catalogId || primary.id, platform);
            return false;
          });
        }
        for (const g of platformGroups.concat((j && j.groups) || [])) {
          let out = groups.find(x => x.category === g.category);
          if (!out) { out = { category: g.category, connectors: [] }; groups.push(out); }
          out.connectors.push.apply(out.connectors, g.connectors || []);
        }
        ccCache = groups.flatMap(g => g.connectors).concat([...ccAlternatives.values()]);
        // a sign-in Google blocks, with another connection that works (Gmail): its only key opened that one's card, so only that one is listed
        for (const g of groups) g.connectors = g.connectors.filter(e => !ccReplaced(e));
        ccListEl.innerHTML = ccPopularGroups(groups).map(ccGroupHTML).join('') || '<div class="mc-detail">catalog is empty.</div>';
        for (const id of ccSaid.keys()) ccSayPaint(id);
        ccApplyFilter();   // a refresh re-renders every card, so re-assert the active tier filter
        const search = body.querySelector('.con-search-in');
        if (search && search.value.trim()) search.dispatchEvent(new Event('input', { bubbles: true }));
        if (ccJumpPending) {
          const asked = ccEntry(ccJumpPending), jid = asked && ccReplaced(asked) ? asked.useInstead : ccJumpPending; ccJumpPending = null;
          const card = ccListEl.querySelector('.cc-card[data-id="' + (window.CSS && CSS.escape ? CSS.escape(jid) : jid) + '"]');
          if (card) { if (card.hidden) ccSetFilter('all'); ccFlash(card); }
          else { ccMsgEl.classList.remove('ok'); ccMsgEl.textContent = '✕ "' + jid + '" is not in the catalog'; }
        }
      } catch (_) {
        if (!ccListEl.querySelector('.cc-card')) ccListEl.textContent = '';   // a list that is already there stays, with the line above it
        H.sayUnread(ccListEl, 'The services could not be read.', ccRefresh);
      }
    }
    /* Tier filter. Hides cards, then hides any category group left with nothing visible — a category
       heading over an empty grid reads as a broken render. The per-group count re-states what is SHOWN
       rather than the authored total, because a header claiming "7" above three cards is exactly the kind
       of small lie this project treats as a bug. */
    let ccFilter = 'all';
    const ccFiltersEl = body.querySelector('#cc-filters');
    function ccApplyFilter() {
      if (!ccListEl) return;
      let shown = 0;
      ccListEl.querySelectorAll('.cc-group').forEach(g => {
        let vis = 0;
        g.querySelectorAll('.cc-card').forEach(c => {
          const hit = ccFilter === 'all' ? true
            : ccFilter === 'installed' ? c.dataset.installed === '1'
            : c.dataset.auth === ccFilter;
          c.hidden = !hit;
        });
        // Count services, including one whose saved setup uses the alternate API path.
        for (const service of g.querySelector('.cc-grid').children) {
          if (service.matches('.cc-card') ? !service.hidden : service.querySelector('.cc-card:not([hidden])')) vis++;
        }
        g.hidden = vis === 0;
        const tag = g.querySelector('.sec-tag');
        if (tag) tag.textContent = String(vis);
        shown += vis;
        // a picked tier is already the short list, so every category it leaves shows its cards; ALL is the index again.
        // While searching, the console search owns the folds (it opens the ones holding a hit and closes them after).
        if (!body.classList.contains('con-searching')) g.open = ccFilter !== 'all' || ccDefaultOpen(g.dataset.cat);
      });
      // An empty result is a real answer and must say which filter produced it — never a blank pane.
      let none = ccListEl.querySelector('.cc-nores');
      if (!shown && ccFilter !== 'all') {
        if (!none) {
          none = document.createElement('div');
          none.className = 'mc-detail cc-nores';
          ccListEl.appendChild(none);
        }
        none.hidden = false;
        none.textContent = ccFilter === 'installed'
          ? 'No saved services from the catalog yet — pick ALL to connect one.'
          : 'No catalog entry uses that setup type.';
      } else if (none) none.hidden = true;
    }
    function ccSetFilter(f) {
      ccFilter = f;
      if (ccFiltersEl) ccFiltersEl.querySelectorAll('.cc-filter').forEach(x => {
        const active = x.dataset.ccFilter === f;
        x.classList.toggle('active', active);
        x.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      ccApplyFilter();
    }
    // An explicit tier choice or a cross-service jump must not leave its target
    // hidden by a previous console search (for example, Atlassian → Zapier).
    const ccSearchIn = body.querySelector('.con-search-in');
    function clearCatalogSearch() {
      if (!ccSearchIn || !ccSearchIn.value) return;
      // mountConsole's header click clears the search AND selects this section, even if the
      // search began on a different tab. Clicking the rail would also rebuild the catalog.
      ccListEl.closest('.con-sec').querySelector('.con-sec-head').click();
    }
    if (ccFiltersEl) ccFiltersEl.addEventListener('click', ev => {
      const b = ev.target.closest('button[data-cc-filter]'); if (!b) return;
      clearCatalogSearch();
      ccSetFilter(b.dataset.ccFilter); sfx('tick');
    });
    // remember the Commander's own fold choice (a click on the category line; Enter/Space on it clicks too). The click
    // lands before the fold toggles, so the choice is the opposite of its state now.
    if (ccListEl) ccListEl.addEventListener('click', ev => {
      const head = ev.target.closest('summary'); const g = head && head.parentElement;
      if (g && g.matches('details.cc-group')) ccFoldOpen.set(g.dataset.cat, !g.open);
    });
    // Folding setup must hide the form and turn CONNECT back into the opener.
    // Never allow a later tap on the collapsed row to submit a hidden credential.
    ccListEl.addEventListener('toggle', ev => {
      const details = ev.target;
      if (!details.matches('details.cc-details') || details.open) return;
      const wrap = details.querySelector('.cc-key-open');
      if (!wrap) return;
      wrap.classList.remove('cc-key-open');
      wrap.style.display = 'none';
      const btn = details.closest('.cc-card').querySelector('button[data-cc-act="key"]');
      btn.textContent = btn.dataset.idleLabel;
      btn.classList.remove('refit-primary');
    }, true);
    // SEARCH BEATS THE TIER FILTER. The console search (stationui doFilter) marks a matching card
    // `.con-hit`, but a card this filter set `hidden` stays display:none — so searching "stripe" with
    // "▸ no setup" active lit the CATALOG rail and showed NOTHING (probed live: hit:true, painted:false).
    // The Commander who types a name has stated a stronger intent than a chip they clicked earlier, so
    // entering search resets the filter to ALL rather than leaving two filters silently ANDed.
    if (ccSearchIn) ccSearchIn.addEventListener('input', () => {
      if ((ccSearchIn.value || '').trim() && ccFilter !== 'all') ccSetFilter('all');
    });
    async function ccInstall(id, token) {
      const e = ccEntry(id);
      if (!e || !e.url) { sfx('bad'); return; }
      const out = ccSay(id);
      out.classList.remove('ok'); out.textContent = 'connecting ' + e.name + '…';
      const payload = { id: e.id, label: e.name, transport: 'http', url: e.url, enabled: true };
      if (token) payload.token = token;
      try {
        const r = await Harness.api.post('/api/connectors', payload, CONNECT_WAIT);
        const j = r.j || {};
        if (!r.ok && !j.saved) { out.textContent = '✕ ' + Harness.api.why(r); sfx('bad'); }   // saved but not connected = 200 {ok:false, saved:true}
        else if (j.status && j.status.state === 'up') {
          out.classList.add('ok'); out.textContent = '✓ ' + e.name + ' connected — ' + (j.status.toolCount || 0) + ' tool(s) available'; sfx('click');
          notify(e.name + ' connected', 'good');
        } else { out.textContent = '✕ ' + connectWhy(e.name, j.error || (j.status && j.status.detail), 'press RELOAD in CONNECTED'); sfx('bad'); }
      } catch (err) { out.textContent = '✕ ' + ((err && err.message) || 'the station did not answer'); sfx('bad'); }
      ccRefresh();   // reflect the new installed state on the cards
      refresh();     // and repaint the MCP CONNECTORS list (same underlying connector set)
    }
    // A sign-in that never came back. On an early-access Google card the likely cause is a consent Google hard-blocks
    // ("This app is blocked", no Advanced): say there is no way through yet and name Selected Google files, but only when
    // that card can sign in on this build (the sidecar's signInAvailable verdict).
    function ccTimeoutText(e, files) {
      const line = 'Sign-in timed out. Sign in again, then return to your task.';
      if (!e || !e.earlyAccess) return line;
      return line + ' If Google said the app is blocked, there is no way through yet' +
        (files && files.name && files.signInAvailable !== false ? ' — use ' + files.name + ' instead.' : '.');
    }
    // OAuth sign-in: start the flow, open the provider's consent (browser tab on desktop, popup in a browser),
    // then poll until the connector connects — but only if the consent window actually opened.
    async function ccSignIn(id, msgOut, labelOverride, googleDisclosed = false) {
      // progress lands in the caller's message line: the service's card by default, the MCP CONNECTORS pane's when the
      // ⏼ RE-SIGN-IN row action drives this (the user is looking at that tab — the catalog line is off-screen).
      const out = msgOut || ccSay(id);
      if (ccPending.has(id)) { sfx('bad'); out.classList.remove('ok'); out.textContent = 'a sign-in is already in progress for this connector…'; return; }
      const e = ccEntry(id); const label = labelOverride || (e && e.name) || id;
      if (e && (e.releaseDeferred || e.signInHeld)) { out.classList.remove('ok'); out.textContent = e.signInMessage; return; }
      // Disclose the actual model/data path in the app immediately before Google consent.
      // No OAuth attempt exists until the explicit Continue action; dismissing this panel is not consent.
      if (!googleDisclosed && ((e && e.googleApi) || /^(gmail|google-(drive|calendar|docs|sheets))$/.test(id))) {
        body.querySelectorAll('.google-disclosure').forEach(node => node.remove());
        const notice = document.createElement('section');
        notice.className = 'ext-editor mc-form google-disclosure';
        notice.setAttribute('role', 'group');
        notice.setAttribute('aria-label', 'Google connection and data use');
        notice.innerHTML = '<strong>CONNECT ' + esc(label.toUpperCase()) + '</strong>' +
          '<p>' + esc((e && e.blurb) || 'Connect the selected Google service using the permissions you approve in Google.') + '</p>' +
          '<p>When an agent uses this connection, content from the Google service can be sent to your selected AI model provider. With StarNet Credits, those requests also pass through the StarNet credits gateway.</p>' +
          '<p>Sign-in credentials are saved on this device. Conversations, files and memories may retain content from your requests. Removing the connection clears its saved credentials; it does not erase previous work or revoke access in your Google account.</p>' +
          '<p><a class="bb sm" href="https://starnetos.com/legal/privacy#google-workspace" target="_blank" rel="noopener">Google data use and removal details ↗</a></p>' +
          '<div class="mc-acts"><button class="bb sm" data-google-continue>CONTINUE TO GOOGLE</button><button class="bb sm" data-google-cancel>CANCEL</button></div>';
        out.classList.remove('ok'); out.textContent = '';
        out.before(notice);
        const proceed = notice.querySelector('[data-google-continue]');
        proceed.addEventListener('click', () => {
          if (!body.isConnected || !notice.isConnected) return;
          proceed.disabled = true; notice.remove(); if (out.show) out.show();
          ccSignIn(id, msgOut, labelOverride, true);
        });
        notice.querySelector('[data-google-cancel]').addEventListener('click', () => {
          notice.remove(); out.textContent = 'Google sign-in cancelled — no connection was started.'; if (out.show) out.show();
        });
        notice.scrollIntoView({ block: 'center' }); proceed.focus({ preventScroll: true });
        return;
      }
      ccPending.add(id);   // one in-flight sign-in per connector — no duplicate popups / concurrent pollers
      out.classList.remove('ok'); out.textContent = 'starting sign-in for ' + label + '…';
      const attemptId = 'cc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      const controller = new AbortController();
      ccAttempts.set(id, { attemptId, controller });
      const earlyCancel = ccListEl.querySelector('.cc-card[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] button[data-cc-act]');
      if (earlyCancel) { earlyCancel.dataset.ccAct = 'signin-cancel'; earlyCancel.textContent = 'CANCEL'; earlyCancel.disabled = false; }
      let url, device;
      try {
        // the CANCEL key's abort rides the request (Harness.api honours the signal); a refusal is said in the station's words
        const startRes = await Harness.api.post('/api/connectors/oauth/start', { id: id, attemptId: attemptId }, { signal: controller.signal, timeoutMs: 120000 });
        const j = startRes.j || {};
        if (!startRes.ok || !j.url) { out.textContent = '✕ ' + (startRes.ok ? 'could not start sign-in' : connectWhy(label, Harness.api.why(startRes), 'try the sign-in again')); sfx('bad'); ccPending.delete(id); ccAttempts.delete(id); ccResetSignBtn(id); return; }
        url = j.url;
        if (j.deviceFlow) device = j;
      } catch (err) {
        ccPending.delete(id); ccAttempts.delete(id); ccResetSignBtn(id);
        if (controller.signal.aborted) { out.textContent = 'sign-in for ' + label + ' cancelled — press SIGN IN to try again.'; return; }
        out.textContent = '✕ ' + ((err && err.message) || 'request failed'); sfx('bad'); return;
      }
      if (controller.signal.aborted) return;
      if (device) { await ccDeviceSignIn(id, out, device, controller); return; }
      const opened = await openSignIn(url);
      if (!opened.opened) {
        // The consent window never opened (popup-blocked in a browser, or the OS-browser hand-off failed on
        // desktop). Do NOT start the poll — a "waiting for sign-in" claim against a window that doesn't exist
        // is the exact lie this fix removes. Tell the truth and stop.
        out.textContent = '✕ couldn’t open the sign-in page for ' + label + (opened.where === 'popup' ? ' — allow pop-ups for this site, then try again.' : ' — try again.'); sfx('bad'); ccPending.delete(id); ccAttempts.delete(id); ccResetSignBtn(id); return;
      }
      const win = opened.win;   // popup handle when in a browser; null on desktop (opened in the real browser)
      ccPendingWin.set(id, win || null);   // remembered so a CANCEL can close a still-open popup
      out.textContent = 'complete the sign-in for ' + label + (opened.where === 'browser' ? ' in your browser…' : ' in the popup window…');
      // Turn the card's SIGN IN button into a visible CANCEL affordance for the duration of the poll — before this
      // the only way out of a stalled/abandoned sign-in was to wait out the 5-minute cap (EL-11 #13).
      const signBtn = ccListEl.querySelector('.cc-card[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] button[data-cc-act]');
      if (signBtn) { signBtn.dataset.ccAct = 'signin-cancel'; signBtn.textContent = '✕ CANCEL'; signBtn.disabled = false; signBtn.title = 'stop waiting for this sign-in'; }
      let tries = 0;
      const timer = setInterval(async () => {
        // Self-terminate the moment the panel body leaves the DOM (window closed / rerendered) — the same guard
        // buildMessaging._poll uses. Without it an abandoned sign-in kept hitting /api/connectors for ~5 min.
        if (!document.body.contains(body)) { stopCcPoll(id); ccPending.delete(id); ccPendingWin.delete(id); ccAttempts.delete(id); return; }
        tries++;
        try {
          const j = await Harness.api.get('/api/connectors');
          const found = (j.connectors || []).find(x => x.id === id);
          // Only an OAuth row is proof of a finished sign-in: a saved-token row moving to sign-in (catalogSignIn) is
          // already up — or already erroring — before consent, and stays non-oauth until the callback lands.
          const c = found && found.oauth ? found : null;
          if (c && c.state === 'up') { stopCcPoll(id); ccPending.delete(id); ccPendingWin.delete(id); ccAttempts.delete(id); sfx('click'); notify('Connector "' + label + '" connected', 'good'); out.classList.add('ok'); out.textContent = '✓ ' + label + ' signed in — ' + (c.toolCount || 0) + ' tool(s)'; ccRefresh(); refresh(); try { if (win && !win.closed) win.close(); } catch (_) {} return; }
          if (c && c.state === 'error' && (!c.oauth || c.oauthAuthorized)) { stopCcPoll(id); ccPending.delete(id); ccPendingWin.delete(id); ccAttempts.delete(id); sfx('bad'); out.textContent = '✕ ' + label + ' — ' + (c.detail || 'connection failed'); ccRefresh(); refresh(); return; }
        } catch (_) {}
        if (tries > 150) { stopCcPoll(id); ccPending.delete(id); ccPendingWin.delete(id); ccAttempts.delete(id); ccResetSignBtn(id); out.classList.remove('ok'); out.textContent = ccTimeoutText(e, ccEntry('google-files')); }   // ~5-minute cap
      }, 2000);
      ccTimers.set(id, timer);
      if (H.scopeOf) H.scopeOf(body).own('cc-signin-' + id, () => { stopCcPoll(id); ccPending.delete(id); ccPendingWin.delete(id); ccAttempts.delete(id); });   // close stops the wait at once
    }
    async function ccDeviceSignIn(id, out, device, controller) {
      // the question stands in this window, right above the line that reports it, as Google's does
      body.querySelectorAll('.github-device-code').forEach(node => node.remove());
      const notice = document.createElement('section');
      notice.className = 'ext-editor mc-form github-device-code';
      notice.setAttribute('role', 'group');
      notice.setAttribute('aria-label', 'Sign in with GitHub');
      notice.tabIndex = -1;   // a click on its words keeps the keyboard, and Escape, in here
      notice.innerHTML = '<strong>CONNECT GITHUB</strong><p>1. Copy this code: <code>' + esc(device.userCode) + '</code> <button class="bb sm" data-device-copy>COPY CODE</button></p>' +
        '<p>2. Open GitHub, enter the code, and approve StarNet’s repository, organization and workflow access.</p>' +
        '<p>3. Return here. StarNet will check and save your connection on this device.</p>' +
        '<div class="mc-acts"><button class="bb sm" data-device-open>OPEN GITHUB</button><button class="bb sm" data-device-cancel>CANCEL</button></div><p data-device-status role="status"></p>';
      out.before(notice); out.textContent = '';   // the card says how it goes until it is gone, then this line says how it ended
      notice.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ccCancelSignIn(id); } });
      const progress = message => { notice.querySelector('[data-device-status]').textContent = message; };
      const copy = notice.querySelector('[data-device-copy]');
      copy.addEventListener('click', () => {
        U.copyText(device.userCode).then(ok => { copy.textContent = ok ? 'COPIED' : 'SELECT CODE ABOVE'; });   // the one clipboard
      });
      const open = async () => {
        const result = await openSignIn(device.url);
        if (!result.opened) progress('Could not open GitHub. Allow pop-ups and choose OPEN GITHUB.');
        else { ccPendingWin.set(id, result.win || null); progress('Waiting for you to enter the code and approve StarNet in GitHub…'); }
      };
      notice.querySelector('[data-device-open]').addEventListener('click', open);
      notice.querySelector('[data-device-cancel]').addEventListener('click', () => ccCancelSignIn(id));
      const remove = () => {
        const held = notice.contains(document.activeElement); notice.remove();
        if (!held) return;
        const q = (window.CSS && CSS.escape ? CSS.escape(id) : id);   // the keyboard goes back to the key that asked
        const key = (out === ccMsgEl || out.show ? ccListEl.querySelector('.cc-card[data-id="' + q + '"] button[data-cc-act]') : listEl.querySelector('.mc-row[data-id="' + q + '"] button[data-act="resign"]'));
        if (key) key.focus({ preventScroll: true });
        if (out.show) out.show();
      };
      notice.scrollIntoView({ block: 'center' }); copy.focus({ preventScroll: true });
      controller.signal.addEventListener('abort', remove, { once: true });
      try {
        await open();
        const until = Date.now() + device.expiresIn * 1000;
        while (!controller.signal.aborted && body.isConnected && Date.now() < until) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          if (controller.signal.aborted || !body.isConnected) break;
          const res = await Harness.api.post('/api/connectors/oauth/device/poll', { attemptId: device.attemptId }, { signal: controller.signal });
          const j = res.j || {};
          if (res.ok && j.state === 'pending') continue;
          if (controller.signal.aborted) break;
          if (res.ok && j.state === 'connected') {
            out.classList.add('ok'); out.textContent = '✓ GitHub connected as ' + j.login + ' — ' + j.toolCount + ' tool(s)';
            sfx('click'); notify(out.textContent, 'good');
          } else { out.classList.remove('ok'); out.textContent = (res.ok ? j.error : Harness.api.why(res)) || 'GitHub sign-in failed. Try again.'; notify(out.textContent, 'bad'); }
          ccRefresh(); refresh(); return;
        }
        if (!controller.signal.aborted && body.isConnected) { out.textContent = 'GitHub code expired. Sign in again to get a new code.'; notify(out.textContent, 'bad'); }
      } catch (_) { if (!controller.signal.aborted) { out.textContent = 'Could not finish GitHub sign-in. Please try again.'; notify(out.textContent, 'bad'); } }
      finally {
        controller.signal.removeEventListener('abort', remove); remove();
        Harness.api.post('/api/connectors/oauth/cancel', { id, attemptId: device.attemptId }).catch(() => {});
        if (ccAttempts.get(id) && ccAttempts.get(id).attemptId === device.attemptId) {
          ccPending.delete(id); ccAttempts.delete(id); ccPendingWin.delete(id); ccResetSignBtn(id);
        }
      }
    }
    // CANCEL a still-polling sign-in: clear the timer, drop the in-flight guard, close any popup we opened, and reset
    // the card so a re-click can start over. Honest neutral message — we are NOT claiming a failure, the user opted out.
    function ccCancelSignIn(id) {
      stopCcPoll(id);
      ccPending.delete(id);
      const attempt = ccAttempts.get(id); ccAttempts.delete(id);
      if (attempt) {
        try { attempt.controller.abort(); } catch (_) {}
        Harness.api.post('/api/connectors/oauth/cancel', { id: id, attemptId: attempt.attemptId }).catch(() => {});
      } else Harness.api.post('/api/connectors/oauth/cancel', { id: id }).catch(() => {});
      const w = ccPendingWin.get(id); ccPendingWin.delete(id);
      try { if (w && !w.closed) w.close(); } catch (_) {}
      ccResetSignBtn(id);
      const e = ccEntry(id); const label = (e && e.name) || id;
      const out = ccSay(id);
      out.classList.remove('ok'); out.textContent = 'sign-in for ' + label + ' cancelled — press SIGN IN to try again.'; sfx('tick');
    }
    ccListEl.addEventListener('click', async ev => {
      const copyBtn = ev.target.closest('button[data-cc-copy]');
      if (copyBtn) {
        copyCode(copyBtn, copyBtn.dataset.ccCopy);
        return;
      }
      const btn = ev.target.closest('button[data-cc-act]'); if (!btn) return;
      const act = btn.dataset.ccAct, id = btn.dataset.id;
      if (act === 'manage') {
        const entry = ccEntry(id);
        if (!entry) return;
        const tab = body.querySelector('#con-tab-connectors-mcp');   // CONNECTED holds both services and API keys
        if (tab) tab.click();
        if (entry.platformApi) { await kyRefresh(); await kyPlatformsRefresh(); const keysH = body.querySelector('#ab-keys'); if (keysH && host) host.scrollTop = Math.max(0, keysH.offsetTop - host.offsetTop - 8); }
        else {
          await refresh();
          const target = Array.from(listEl.querySelectorAll('.mc-row')).find(r => r.dataset.id === entry.id);
          if (target) ccFlash(target);
          else { msgEl.classList.remove('ok'); msgEl.textContent = 'This saved connection is no longer listed. Go back to SERVICES and refresh to check its setup.'; }
        }
      }
      else if (act === 'add') { btn.disabled = true; await ccInstall(id); }
      else if (act === 'platform') {
        const entry = ccEntry(id);
        if (entry) ccPrefillPlatform(entry);
      }
      else if (act === 'key') {
        // first tap reveals the inline key field; the second (now ▶ CONNECT) submits it — no modal.
        const card = ev.target.closest('.cc-card');
        const wrap = card && card.querySelector('.cc-key');
        const input = wrap && wrap.querySelector('input[data-cc-key]');
        const addrIn = wrap && wrap.querySelector('input[data-cc-addr]');
        // the class (not the inline style) is what menu-glass.css's :has() keys on: a :has() reading [style] re-checks on every inline-style write in the page
        const details = card && card.querySelector('.cc-details');
        if (wrap && (!details.open || wrap.style.display === 'none')) {
          details.open = true;
          wrap.style.display = ''; wrap.classList.add('cc-key-open');
          if (!btn.dataset.idleLabel) btn.dataset.idleLabel = btn.textContent;
          btn.textContent = 'CONNECT'; btn.classList.add('refit-primary');
          if (addrIn || input) (addrIn || input).focus();
          sfx('tick'); return;
        }
        let token = ((input && input.value) || '').trim();
        if (addrIn) {
          const addr = (addrIn.value || '').trim();
          if (!addr || !token) { sfx('bad'); const out = ccSay(id); out.classList.remove('ok'); out.textContent = 'enter your Gmail address and the 16-letter app password first'; return; }
          token = addr + ':' + token.replace(/\s+/g, '');
          input.value = '';   // the password never lingers in the page
        }
        if (!token) { sfx('bad'); const out = ccSay(id); out.classList.remove('ok'); out.textContent = 'paste the API key first'; return; }
        btn.disabled = true; await ccInstall(id, token);
      }
      else if (act === 'signin') { btn.disabled = true; await ccSignIn(id); btn.disabled = false; }
      else if (act === 'signin-cancel') { ccCancelSignIn(id); }
      else if (act === 'via') {
        // Jump to the aggregator card that actually reaches this platform (e.g. Atlassian -> Zapier).
        const viaId = btn.dataset.via;
        const target = ccListEl.querySelector('.cc-card[data-id="' + (window.CSS && CSS.escape ? CSS.escape(viaId) : viaId) + '"]');
        const e = ccEntry(id), v = ccEntry(viaId);
        ccMsgEl.classList.remove('ok');
        if (!target || !v) { ccMsgEl.textContent = '✕ the "' + viaId + '" connector is not in the catalog'; sfx('bad'); return; }
        const out = ccSay(viaId);   // the view goes to that card
        out.classList.remove('ok'); out.textContent = ((e && e.name) || id) + ' connects through ' + v.name + ' — add ' + v.name + ' with one API key.';
        clearCatalogSearch();
        if (target.hidden) ccSetFilter('all');
        ccFlash(target);
        sfx('tick');
      }
    });
    // The app-password form's Google links follow the typed address (authuser), so they open THAT account.
    ccListEl.addEventListener('input', ev => {
      const addrIn = ev.target.closest('input[data-cc-addr]'); if (!addrIn) return;
      const addr = addrIn.value.trim(), wrap = addrIn.closest('.cc-apppw');
      if (wrap) wrap.querySelectorAll('a[data-g-acct]').forEach(a => {
        try {
          const u = new URL(a.dataset.gAcct);
          if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) u.searchParams.set('authuser', addr);
          a.href = u.href;
        } catch (_) {}
      });
    });
    ccRefresh();

    // ===== KEYS: connected keyed platforms (truth from /api/connectors + catalog) + custom /api/servicekeys =====
    const kyPlatEl = body.querySelector('#ky-platforms');
    const kyListEl = body.querySelector('#ky-list');
    const kyMsgEl = body.querySelector('#ky-msg');
    const kyNameEl = body.querySelector('#ky-name');
    const kyKeyEl = body.querySelector('#ky-key');
    const kyDocsEl = body.querySelector('#ky-docs');
    // a service sent the person: its name and docs are filled in and out of sight, only the key is asked; folding the form ends that
    const kyFor = p => {
      body.querySelector('#ky-guide').hidden = !p; kyNameEl.hidden = kyDocsEl.hidden = !!p;
      kyNameEl.value = p ? p.name : ''; kyDocsEl.value = (p && p.docsUrl) || ''; kyKeyEl.value = ''; kyKeyEl.type = 'password';
    };
    body.querySelector('#ky-add-fold').addEventListener('toggle', ev => { if (!ev.target.open && kyNameEl.hidden) { kyFor(null); kyMsgEl.textContent = ''; } });
    // a 1Password reference is not a secret (it names where the key lives): show it while it is typed or pasted
    const kyIsRef = v => /^op:\/\//i.test(String(v || '').trim());
    kyKeyEl.addEventListener('input', () => { kyKeyEl.type = kyIsRef(kyKeyEl.value) ? 'text' : 'password'; });
    // CATALOG owns discovery; KEYS owns the credential. A platform card lands on the real add form and
    // carries only public setup metadata from /api/servicekeys/catalog — never a secret or invented state.
    function ccPrefillPlatform(p) {
      const tab = body.querySelector('#con-tab-connectors-mcp');   // the key form lives in CONNECTED › API KEYS
      if (tab) tab.click();
      const keyFold = body.querySelector('#ky-add-fold'); if (keyFold) keyFold.open = true;
      kyFor(p);
      const guide = body.querySelector('#ky-guide');
      guide.innerHTML = '<b>Connect ' + esc(p.name) + '</b><br>1. ' + (p.docsUrl ? '<a href="' + esc(p.docsUrl) + '" target="_blank" rel="noopener">Open ' + esc(p.name) + ' API instructions ↗</a>' : 'Open your ' + esc(p.name) + ' account settings.') +
        '<br>2. Create a key or token using those instructions, then paste it below. Use an API key, not your account password.' +
        '<br>3. Choose SAVE KEY, then ask your agent to try a task with ' + esc(p.name) + '. Saving a key does not verify access.';
      kyMsgEl.classList.remove('ok');
      kyMsgEl.textContent = p.unattendedSupported === false
        ? p.name + ' is watched/manual only — ' + (p.unattendedReason || 'unattended use is unsupported') : '';
      if (host && keyFold) host.scrollTop = Math.max(0, keyFold.offsetTop - host.offsetTop - 8);
      kyKeyEl.focus();
      sfx('click');
    }
    // TOP: platforms whose credential is a saved key/token on a live connector config. Read-only here — each is
    // managed where it was added (its CATALOG card / MCP CONNECTORS row). hasToken/hasHeaders are the backend's honest flags;
    // we never see (or show) the value. OAuth connectors are keyless by design and stay off this list.
    // the keyed-platform group (and the label that tells the two groups apart) shows only when it has something to say
    function kyPlatShown(on) {
      kyPlatEl.hidden = !on;
      const head = body.querySelector('#ky-plat-head'); if (head) head.hidden = !on;
      const mine = body.querySelector('#ky-mine-head'); if (mine) mine.hidden = !on;
    }
    let kyPlatTurn = 0;
    async function kyPlatformsRefresh() {
      try {
        const turn = ++kyPlatTurn;   // two changes in a row: only the newest read may draw
        const [cRes, gRes] = await Promise.all([readJSON('/api/connectors'), readJSON('/api/connectors/catalog')]);
        if (turn !== kyPlatTurn) return;
        // The CONNECTORS read is what decides "you have none" — if it failed, say so instead of asserting zero.
        // The catalog is only display sugar (names); a failed catalog degrades labels, never the count.
        if (!cRes.ok) { kyPlatShown(true); readFailed(kyPlatEl, cRes, 'The station is not answering.', kyPlatformsRefresh); return; }
        const cj = cRes.json, gj = gRes.json;
        const byId = {};
        for (const e of ((gj && gj.connectors) || [])) byId[e.id] = e;
        const keyed = ((cj && cj.connectors) || []).filter(c => (c.hasToken || c.hasHeaders) && !c.oauth);
        const n = body.querySelector('#ky-plat-n'); if (n) n.textContent = String(keyed.length);
        // none: the group stays out of sight; the key list's own empty line already points at SERVICES
        kyPlatShown(keyed.length > 0);
        if (!keyed.length) { kyPlatEl.innerHTML = ''; return; }
        kyPlatEl.innerHTML = keyed.map((c, i) => {
          const cat = byId[c.id];
          const b = c.state === 'up' ? ['var(--ok)', '● connected'] : (c.state === 'cached' ? ['var(--gold)', '◐ idle · starts on use'] : (c.state === 'error' ? ['var(--bad)', '✕ error'] : ['var(--ph-dim)', '○ ' + esc(c.state || 'off')]));
          return '<div class="mc-row" style="--ci:' + i + '">' +
            '<div class="mc-top"><b>' + esc((cat && cat.name) || c.label || c.id) + '</b>' +
              '<span class="mc-state" style="color:' + b[0] + '">' + b[1] + (c.toolCount ? ' · ' + c.toolCount + ' tool' + (c.toolCount === 1 ? '' : 's') : '') + '</span></div>' +
            '<div class="mc-url dim"><span class="mc-tag">' + (c.hasHeaders && !c.hasToken ? 'header saved' : 'token saved') + '</span> managed in the list above</div>' +
          '</div>';
        }).join('');
      } catch (_) { kyPlatShown(true); readFailed(kyPlatEl, { offline: true }, 'The station is not answering.', kyPlatformsRefresh); }
    }
    // BOTTOM: the custom store. Checkbox = kill-switch (key stays saved, agents stop seeing it); ✕ deletes.
    // "read 4 min ago" from the sidecar's own read time (refReadAt) — never a client-side guess
    function kyReadAgo(t) {
      const s = Math.max(0, Math.round((Date.now() - Number(t || 0)) / 1000));
      return s < 60 ? 'just now' : (s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago');
    }
    function kyRow(k, i) {
      const unattendedSupported = k.unattendedSupported !== false;
      const docs = k.docsUrl ? ' <a class="dim" href="' + esc(k.docsUrl) + '" target="_blank" rel="noopener">docs ↗</a>' : '';
      // A 1Password row is "live" only when the sidecar actually holds a value it read (refReady); until the first
      // read it says it reads on use, and a failed read says why in the row itself.
      const op = k.source === '1password';
      const notYet = op && !k.refReady && /^not read yet/.test(k.refError || '');
      const state = !k.enabled ? ['var(--ph-dim)', '○ off']
        : (!op || k.refReady ? ['var(--ok)', '● live for agents']
          : (notYet ? ['var(--gold)', '◐ reads from 1Password on use'] : ['var(--bad)', '✕ 1Password not read']));
      return '<div class="mc-row" data-id="' + esc(k.id) + '" style="--ci:' + (i || 0) + '">' +
        '<div class="mc-top">' +
          '<span class="set-row mc-enable"><input type="checkbox" data-ky-act="toggle"' + (k.enabled ? ' checked' : '') + ' aria-label="Enable key ' + esc(k.name) + '"></span>' +
          '<b>' + esc(k.name) + '</b> <span class="dim">' + esc(op ? '1Password' : k.last4) + '</span>' +
          '<span class="mc-state" style="color:' + state[0] + '">' + state[1] + '</span></div>' +
        '<div class="mc-url dim">agents read it as <code>' + esc(k.envVar) + '</code>' + docs + '</div>' +
        (op ? '<div class="mc-url dim">from <code>' + esc(k.ref) + '</code>' + (k.refReady && k.refReadAt ? ' · read ' + kyReadAgo(k.refReadAt) : '') + '</div>' +
          (k.refError && !notYet ? '<div class="mc-url ' + (k.refReady ? 'warn' : 'bad') + '" style="color:' + (k.refReady ? 'var(--gold)' : 'var(--bad)') + '">' + esc(k.refError) + '</div>' : '') : '') +
        // THE UNATTENDED GRANT, stated plainly. `enabled` = an agent may spend this while you watch;
        // this second switch = ...and while you don't (cron, Night Shift, a Telegram message). Default OFF
        // and never inferred, so pasting a key can't silently change what happens overnight.
        '<div class="set-row ky-auto"><input type="checkbox" data-ky-act="autonomy"' + (k.autonomous ? ' checked' : '') +
          (k.enabled && unattendedSupported ? '' : ' disabled') + ' aria-label="Allow unattended use of ' + esc(k.name) + '">' +
          '<span class="dim">' + (!unattendedSupported
            ? 'Used only while you watch: ' + esc(k.unattendedReason || 'it does not work without you')
            : (k.autonomous
              ? 'Schedules and messages may use it too' + (op ? ' while 1Password can answer without you (unlocked, or a service account)' : '')
              : 'Used only while you watch. Switch on to let schedules and messages use it too.')) + '</span></div>' +
        '<div class="mc-acts"><button class="bb xs danger" data-ky-act="remove">✕ REMOVE</button></div>' +
      '</div>';
    }
    async function kyRefresh() {
      // same law as readJSON's banner above: an errored read must never render as a CONFIRMED
      // empty key list, and a refusal (403 plain-text) is not an offline station.
      const res = await readJSON('/api/servicekeys');
      if (!res.ok) { readFailed(kyListEl, res, 'Your keys could not be read. The station is not answering.', kyRefresh); return; }
      const list = (res.json && res.json.keys) || [];
      const n = body.querySelector('#ky-mine-n'); if (n) n.textContent = String(list.length);
      kyListEl.innerHTML = list.length ? list.map(kyRow).join('')
        // an empty list is not a fault: calm words like the SERVICES empty state above, never the alarm-red .mc-detail (old-UI review 10-26 #7)
        : '<div class="ky-empty">No API keys yet. Pick a service in SERVICES, or add your own key below. ' +
          '<button type="button" class="es-cta" data-ab-to="catalog">⊞ OPEN SERVICES</button></div>';
    }
    body.querySelector('#ky-add').addEventListener('click', async () => {
      const name = (kyNameEl.value || '').trim(), key = (kyKeyEl.value || '').trim(), docsUrl = (kyDocsEl.value || '').trim();
      kyMsgEl.classList.remove('ok');
      if (!name) { kyMsgEl.textContent = 'give the platform a name first'; sfx('bad'); kyNameEl.focus(); return; }
      if (!key) { kyMsgEl.textContent = 'paste the API key'; sfx('bad'); kyKeyEl.focus(); return; }
      // the sidecar reads a reference before it answers: say so, since 1Password may be asking for approval right now
      if (kyIsRef(key)) kyMsgEl.textContent = 'reading from 1Password — approve StarNet in the 1Password app if it asks…';
      try {
        // A body that carries `key` is a structured verdict (saved:false = live-this-session, handled below) even on a 500,
        // so only a key-less answer is a refusal, said in the station's words. The deadline outlasts the station's own 60 s
        // wait on a 1Password approval.
        const r = await Harness.api.post('/api/servicekeys', { name, key, docsUrl }, { timeoutMs: 120000 });
        const j = r.j || {};
        if (!j.key && (!r.ok || j.error)) { kyMsgEl.textContent = '✕ ' + (r.ok ? j.error : Harness.api.why(r)) + ' — the key was NOT saved'; sfx('bad'); return; }
        // saved:false still means LIVE this session — surface the persistence truth instead of a flat "saved".
        // A 1Password reference is saved even when the read failed; the message says which happened.
        const opUnread = !!(j.key && j.key.source === '1password' && !j.key.refReady);
        kyMsgEl.classList.toggle('ok', j.saved !== false && !opUnread);
        kyMsgEl.textContent = j.saved === false
          ? '⚠ ' + name + ' is active for this session, but saving to disk failed — it may not survive a restart'
          : (opUnread
            ? '⚠ ' + name + ' saved, but 1Password could not be read: ' + (j.key.refError || 'no answer') + ' — agents get ' + j.key.envVar + ' once it can'
            : '✓ ' + name + ' saved' + (j.key && j.key.source === '1password' ? ' and read from 1Password' : '') + ' — agents can use ' + ((j.key && j.key.envVar) || 'it') + ' in their shell');
        sfx(j.saved === false || opUnread ? 'bad' : 'click');
        if (j.saved !== false && !opUnread) notify('Key "' + name + '" saved', 'good');
        kyFor(null);
      } catch (e) { kyMsgEl.textContent = '✕ ' + ((e && e.message) || 'the station did not answer'); sfx('bad'); }
      ccRefresh(); kyRefresh();
    });
    kyListEl.addEventListener('click', async ev => {
      const btn = ev.target.closest('button[data-ky-act]'); if (!btn) return;
      const rowEl = ev.target.closest('.mc-row'); const id = rowEl && rowEl.dataset.id; if (!id) return;
      if (btn.dataset.kyAct === 'remove') {
        try {
          const r = await Harness.api.post('/api/servicekeys/remove', { id });
          const j = r.j || {};
          if (!r.ok || (j.error && !j.ok)) { kyMsgEl.classList.remove('ok'); kyMsgEl.textContent = '✕ ' + (r.ok ? j.error : Harness.api.why(r)) + ' — the key was NOT removed'; sfx('bad'); }
          else { sfx('tick'); notify('Key removed'); clearDone(); }
        } catch (_) { kyMsgEl.classList.remove('ok'); kyMsgEl.textContent = '✕ could not reach the station — the key was NOT removed'; sfx('bad'); }
        ccRefresh(); kyRefresh();
      }
    });
    kyListEl.addEventListener('change', async ev => {
      const cb = ev.target.closest('input[data-ky-act="toggle"], input[data-ky-act="autonomy"]'); if (!cb) return;
      const rowEl = ev.target.closest('.mc-row'); const id = rowEl && rowEl.dataset.id; if (!id) return;
      const isAutonomy = cb.dataset.kyAct === 'autonomy';
      cb.disabled = true;
      try {
        // the unattended-grant switch: a ticked box the station never recorded is a false grant
        // readout, so any non-ok answer reverts the checkbox to the state the harness can prove.
        const r = isAutonomy
          ? await Harness.api.post('/api/servicekeys/autonomy', { id, autonomous: cb.checked })
          : await Harness.api.post('/api/servicekeys/toggle', { id, enabled: cb.checked });
        const j = r.j || {};
        if (j.key && j.saved === false) {
          // structured 500: the switch IS live this session (list + env already updated) — keep the
          // box truthful to the live state and surface the persistence gap instead of reverting.
          sfx('bad'); notify('⚠ the switch is live for this session, but saving to disk failed — it may not survive a restart', 'warn');
        }
        else if (!r.ok || (j.error && !j.ok)) { cb.checked = !cb.checked; sfx('bad'); notify('✕ ' + (r.ok ? j.error : Harness.api.why(r)) + ' — nothing changed', 'bad'); }
        else sfx('tick');
      } catch (_) { cb.checked = !cb.checked; sfx('bad'); }
      cb.disabled = false;
      ccRefresh(); kyRefresh();
    });
    kyRefresh();
    // panes mount once and tab clicks only toggle visibility — re-poll both lists when the Commander
    // lands on KEYS, so a connector keyed on the CATALOG tab moments ago shows up without a window reopen.
    const kyTab = body.querySelector('#con-tab-connectors-mcp');   // CONNECTED shows the API keys too
    if (kyTab) kyTab.addEventListener('click', () => { refresh(); kyRefresh(); });   // refresh reads the keyed platforms too
    const ccTab = body.querySelector('#con-tab-connectors-catalog');
    if (ccTab) ccTab.addEventListener('click', ccRefresh);
  }

  /* ---- SPOTIFY connect (OAuth PKCE): open the consent window, then poll /api/spotify/status until the
     callback lands. The Client ID + tokens live in the sidecar; the browser only triggers the flow. ---- */
  function setupSpotify(body) {
    const statusEl = body.querySelector('#sp-status');
    const msgEl = body.querySelector('#sp-msg');
    const redirEl = body.querySelector('#sp-redir'), copyBtn = body.querySelector('#sp-copy');
    copyBtn.onclick = () => copyCode(copyBtn, redirEl.textContent);
    const connectBtn = body.querySelector('#sp-connect');
    const disconnectBtn = body.querySelector('#sp-disconnect');
    const clientInput = body.querySelector('#sp-client');
    let pollTimer = null;
    async function refreshStatus() {
      try {
        const j = await Harness.api.get('/api/spotify/status');
        if (redirEl && j.redirectUri) { redirEl.textContent = j.redirectUri; copyBtn.disabled = false; }
        // the setup fold holds RECONNECT / DISCONNECT once connected, so its name follows the state
        const foldName = body.querySelector('#sp-setup-fold > summary');
        if (foldName) foldName.textContent = j.connected ? 'Spotify connection' : 'Connect your Spotify';
        if (j.connected) {
          // the OAuth scope list is a developer detail: it rides the tip, the line says connected
          statusEl.innerHTML = '<span style="color:var(--ok)"' + (j.scope ? ' data-tip="' + esc('Spotify access: ' + j.scope) + '"' : '') + '>● connected</span>';
          connectBtn.textContent = '↻ RECONNECT';
          disconnectBtn.style.display = '';
        } else {
          statusEl.innerHTML = j.hasClientId ? '<span class="dim">○ not connected (Client ID saved)</span>' : '<span class="dim">○ not connected</span>';
          disconnectBtn.style.display = 'none';
          connectBtn.textContent = '▶ CONNECT SPOTIFY';
        }
        return j;
      } catch (_) { statusEl.textContent = 'The station is not answering. Open the StarNet app to connect Spotify.'; return null; }
    }
    connectBtn.addEventListener('click', async () => {
      const clientId = (clientInput.value || '').trim();
      msgEl.textContent = 'opening Spotify…';
      try {
        const r = await Harness.api.post('/api/spotify/auth/start', clientId ? { clientId } : {});
        const j = r.j;
        // a refusal (any body, or none) says the station's reason; only a confirmed answer opens a sign-in page
        if (!r.ok || !j.url) { msgEl.textContent = '✕ ' + (r.ok ? 'the station did not return a sign-in link' : Harness.api.why(r)); sfx('bad'); return; }
        const opened = await openSignIn(j.url);
        if (!opened.opened) {
          // No consent window opened → don't poll and don't claim one is waiting (truthful-telemetry law).
          msgEl.textContent = '✕ couldn’t open the Spotify sign-in page' + (opened.where === 'popup' ? ' — allow pop-ups for this site, then try again.' : ' — try again.'); sfx('bad'); return;
        }
        msgEl.textContent = 'Approve access in ' + (opened.where === 'browser' ? 'your browser' : 'the window that opened') + ', then return here — this updates automatically.';
        sfx('click');
        let n = 0, fails = 0; clearInterval(pollTimer);
        if (H.scopeOf) H.scopeOf(body).own('spotify-signin', () => clearInterval(pollTimer));   // the render contract: close stops the wait at once
        pollTimer = setInterval(async () => {
          // Panel closed -> stop. Without this the poll outlived the window for its full ~120s
          // (writing status into a detached tree, notifying from a dead panel), and a re-opened
          // panel's fresh CONNECT couldn't clear it (new closure, new pollTimer) — two live polls.
          // Same law as the connector-card poll above (stopCcPoll on !contains(body)).
          if (!document.body.contains(body)) { clearInterval(pollTimer); return; }
          // E6d: guard the poll body so a throw can't leak an unhandled rejection AND never stops the timer.
          // Count consecutive failures toward an EARLY bail so a persistently-broken poll gives up instead of
          // spinning the full ~120s window; a success resets the streak.
          n++;
          let s = null;
          try { s = await refreshStatus(); fails = 0; }
          catch (_) { fails++; }
          if ((s && s.connected) || n > 60 || fails >= 5) {
            clearInterval(pollTimer);
            if (s && s.connected) { msgEl.textContent = '✓ Spotify connected'; notify('Spotify connected', 'good'); sfx('click'); }
          }
        }, 2000);
      } catch (e) { msgEl.textContent = '✕ ' + ((e && e.message) || 'the station did not answer'); sfx('bad'); }
    });
    disconnectBtn.addEventListener('click', async () => {
      disconnectBtn.disabled = true;
      try {
        const out = await Harness.api.post('/api/spotify/disconnect');
        if (!out.ok || !out.j || out.j.ok === false) {
          const why = (out.j && out.j.error) || 'the station did not confirm the change';
          msgEl.textContent = '✕ ' + why;
          notify('Spotify was NOT disconnected', 'warn'); sfx('bad');
          return;
        }
        clearInterval(pollTimer); msgEl.textContent = 'disconnected'; notify('Spotify disconnected'); sfx('click');
      } catch (_) {
        msgEl.textContent = '✕ could not reach the station — Spotify was not disconnected';
        notify('Spotify was NOT disconnected', 'warn'); sfx('bad');
      } finally {
        disconnectBtn.disabled = false;
        refreshStatus();
      }
    });
    refreshStatus();
  }

  // The title must match the dock button that opens it — a window whose chrome disagrees with the button you
  // pressed reads as the wrong window, and this console now covers more than toolsets and connectors.
  StationUI.registerWindow('connectors', 'ABILITIES', buildConnectors, { console: true });
})();
