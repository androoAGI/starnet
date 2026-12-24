# StarNet Privacy

_Last reviewed: 2026-12-23, against the 0.17.0 code._

StarNet is a **local-first desktop app**. It runs a small server (the "sidecar") on your own
machine (`localhost`) and does the agent work there. Out of the box there is **no StarNet
account and nothing of yours on a StarNet server** — your agents' work goes only to the providers
and services you choose, with your own keys. There is exactly one opt-in exception: if you choose to buy
**StarNet Credits**, that creates an account on our billing service. It is described in full
under *StarNet Credits* below. Optional connections to services such as Google have their own
data flows, described below, whether you use your own model key or StarNet Credits.
This document is written in plain English and is grounded in an audit of the actual
code — not aspirations.

Support questions: androo.agi@gmail.com.

## The short version

- **The app does not track you.** There is no telemetry, no analytics, no crash reporting, or ad
  SDK. We verified this by searching the whole codebase for the
  usual suspects (Sentry, PostHog, Mixpanel, Segment, Google Analytics, Amplitude, Datadog):
  none are present. The app does make a few small requests by itself, such as the update check;
  section 11 below lists them, and none of them carries your conversations or files or tells us who
  you are. This stays true whether or not you
  buy credits — buying credits adds a billing account, not tracking.
- **Your saved station data lives on your machine**, under your OS user's app-data directory.
  Content used in agent work can also be sent to your selected model provider and connected services,
  as described below. Local storage paths are —
  Windows: `%APPDATA%\ai.skynet.harness\workspaces\`; macOS:
  `~/Library/Application Support/ai.skynet.harness/workspaces/`; Linux:
  `~/.local/share/ai.skynet.harness/workspaces/`. (The developer-mode sidecar uses
  `%LOCALAPPDATA%\StarNet\` on Windows.) The `ai.skynet.harness` folder name is an intentional
  back-compatibility alias kept from before the app was renamed to StarNet on 2026-06-22 — it
  holds your StarNet data.
- The app talks to the network for the configured or requested work described below, plus the small
  requests of its own in section 11.

## What leaves your machine

StarNet makes outbound network requests in these situations. An agent that browses the web or runs
commands for you also reaches the sites and services that work calls for (section 4).

### 1. Your chosen AI model provider (using your key)

When an agent runs, StarNet calls the model provider **you** configured, authenticated with
**your** API key (or your ChatGPT, Grok or Kimi sign-in). Your prompts, conversation, and any content the
agent works with are sent to that provider so it can generate a response — the same as any app
that uses that provider. StarNet is a pass-through here; it does not sit in the middle.

Depending on what you set up, that provider is one of:

- OpenRouter (`openrouter.ai`)
- OpenAI (`api.openai.com`)
- Anthropic (`api.anthropic.com`)
- Google Gemini (`generativelanguage.googleapis.com`)
- ChatGPT via sign-in (`chatgpt.com` / `auth.openai.com`)
- Grok via sign-in (`api.x.ai` / `auth.x.ai`)
- Kimi for Coding via sign-in (`api.kimi.com` / `auth.kimi.com`, or `api.kimi.ai` /
  `auth.kimi.ai` for a Global account)
- Claude, through **your own installed Claude Code command** (`claude`) and its own sign-in, which
  StarNet never reads. That command talks to Anthropic.
- Google Antigravity, through **your own installed `agy` command** for an Overseer or crewmate.
  StarNet sends agy your setup conversation or current task. When agy starts a new session in a chat,
  StarNet also sends it a recap: the recent messages of that chat, up to about 12,000 characters, and
  how the last turn ended if it did not finish well. The local Overseer's crew link also
  includes its name and a short purpose. Antigravity talks to Google with
  its own sign-in, which StarNet never reads, stores or sends anywhere. agy's own files, commands and
  web use are agy's, under Google's terms; StarNet starts it without your StarNet keys in its
  environment, and asks you before agy acts unless you gave that agent FULL ACCESS. While it works,
  agy can ask StarNet for four things through a local link only that run can use: your crew's names,
  that agent's own StarNet notebook, and handing a crewmate a task (whose answer comes back to agy).
- Ollama, at the address you give it (your own computer unless you change it)
- or another OpenAI-compatible provider you point it at (xAI, Groq, Mistral, DeepSeek,
  Together, Fireworks, Perplexity, Cerebras).

**Your key, your data, your account.** StarNet never sees a StarNet-owned copy — the key is
yours and the request goes straight to the provider you picked.

### 2. Chat channels — only if you connect them

If you connect a chat channel, StarNet talks to that platform to send and receive messages on the
channel you set up, authenticated with the token (or endpoint) **you** provide. Nothing is
contacted unless you connect it:

- **Discord / Telegram** — StarNet calls that platform's API (`discord.com`, `api.telegram.org`)
  with your bot token.
- **Slack** — StarNet calls the Slack API (`slack.com`) with your bot token.
- **Matrix** — StarNet talks to **the homeserver you point it at** — whatever URL you configure,
  whether `matrix.org` or a server you run yourself — using your access token. StarNet does not
  pick a server; you do.
- **Signal** — StarNet talks to **the signal-cli REST endpoint you run** (the URL you configure for
  your own signal-cli bridge), using the account you registered there.

If you never connect a channel, StarNet never contacts any of these services.

### 3. Spotify — only if you enable it

If you enable the Spotify integration and authorize it, StarNet calls the Spotify API
(`api.spotify.com`, `accounts.spotify.com`) to read what's playing and control playback, using
the token you granted. If you don't enable Spotify, no Spotify requests are made.

### 4. Web search, web pages and commands — only when an agent uses them

**Search.** If an agent searches the web, StarNet asks independent, keyless services: Mojeek
(`mojeek.com`), then DuckDuckGo (`duckduckgo.com`), then Bing (`bing.com`) or DuckDuckGo opened in a
browser on your machine. If you have an OpenRouter key, OpenRouter's web plugin is asked last. Only
your search query is sent.

**Reading a page.** The page is fetched **directly from its own host**, so the site sees the request
come from your machine. If you saved a Jina key, StarNet asks Jina Reader (`r.jina.ai`) for the page
first and sends it the page's address. (The fetch tool also refuses to reach private/internal network
addresses, as an anti-abuse guard.)

**Browsing, web requests and commands.** When an agent opens a site in a browser or sends a request to
a web service, that site receives the visit from your machine and whatever the agent types, uploads or
sends there. A command an agent runs on your computer can use the network the way any program can.

### 5. Voice — speaking and listening

**Spoken lines.** When StarNet speaks a line, the text of that line goes to the voice that makes it. In an
ordinary chat that is your own OpenRouter, Google Gemini or OpenAI key if you hold one, and otherwise
Microsoft's free Edge Read Aloud service, which sends the line of text to Microsoft. If your key's service
fails or refuses, for example because its balance is used up, the same line goes to Microsoft as well. If you pick a
built-in voice, in hands-free Live Voice, and on a paired voice device, the built-in Kokoro engine speaks on
your machine and nothing is sent; when Kokoro is not available, Edge Read Aloud speaks instead, and for a
paired voice device your own key after that. If you configure an **ElevenLabs** voice with your own ElevenLabs
key, the line goes to `api.elevenlabs.io`. With voices off, no line is sent to be spoken.
An audio clip an agent makes for you is separate from that setting: its words go to the same services, to each
key you hold in turn until one works and then to Microsoft, or to Microsoft first if the agent picks a Microsoft voice.

**Speech-to-text.** Audio you record with the mic, voice notes and audio files that arrive on a chat
channel you connected, and audio from a paired voice device are turned into text. A Groq, OpenAI or
OpenRouter key you hold is asked first (`api.groq.com`, `api.openai.com`, or the OpenRouter address
saved with that key). Without one, the local voice engine, or for the mic Windows' own offline dictation,
transcribes on your machine. If that is missing or cannot read the clip, a Mistral, Together or Gemini
key you hold is asked (`api.mistral.ai`, `api.together.ai`, `generativelanguage.googleapis.com`). Mic audio
sent to a Groq, OpenAI, Mistral or Together key carries a few of your crew's names as a spelling hint. With
none of those, the mic can use the speech recognition built into the browser or system window StarNet runs
in, and the maker of that window (such as Google, Microsoft or Apple) may process the audio on its own servers.

**Hands-free Live Voice does not use a vendor realtime-voice session.** Listening runs on local
Whisper when installed; on Windows, offline System.Speech dictation can serve as the fallback. On those
paths, **your recorded audio never leaves your machine**. The open Whisper and Kokoro weights may
be fetched from `huggingface.co` on first use and cached in your user profile; that download carries
no audio or transcript. Once cached, listening is offline. Speaking is also offline while Kokoro is
available; if it is not, the Edge Read Aloud fallback described above may send only the answer text
(not your recorded audio) to Microsoft.

### 6. A version check for updates (no personal data)

Automatic update checks are on by default. On first run and at the configured interval, the
desktop app fetches a single public manifest file from GitHub Releases:

```
https://github.com/androoAGI/starnet-releases/releases/latest/download/latest.json
```

This is a plain `GET` for a static file. **No user data, no identifier, and no telemetry are
sent** — it's the same request your browser would make to view that file. Each update's
integrity is cryptographically verified against a key baked into the app before anything is
installed. You can stop automatic checks by turning off **AUTO-CHECK FOR UPDATES** in
**SYSTEM > SETTINGS > APP & BACKUP**; **SYSTEM > UPDATES** still lets you check manually.

### 7. Google Workspace — only when you connect an account

StarNet's local connector calls the Google services you authorize, using the permissions you
approve in Google's consent screen. Gmail, Drive, Calendar, Docs and Sheets are connected separately.
Google also supplies the account identity shown with a connected service.

- **Gmail:** search and read messages, threads and attachments; create drafts and send drafts.
- **Drive:** search files, read file metadata, export file content, and create or update
  file metadata within the permissions granted.
- **Calendar:** read calendars, events and availability.
- **Docs and Sheets:** read, create and edit documents or spreadsheets.
- **Selected Google files:** only the Docs and Sheets you choose in Google's file picker and the files
  StarNet creates (`drive.file`).
- **Gmail with an app password:** no Google sign-in; your computer talks to `imap.gmail.com` and
  `smtp.gmail.com` directly, with the app password you made.

Until StarNet passes Google's review, Google blocks new sign-ins to the first four, and the app says so.

**Use in agent work.** Content returned by these tools can become part of the agent's
conversation and requests to your chosen model provider. If you use StarNet Credits, those model
requests also pass through StarNet's credits gateway. Local execution of the Google connector does
not mean that Google-derived content remains exclusively on your device. The provider you choose
has its own data-handling terms. Saved conversations, downloaded artifacts and agent memories may
retain content from this work.

**Limited Use.** StarNet's use and transfer to any other app of information received from
Google APIs will adhere to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements. Google data is used only to carry out the task you asked an
agent to do. StarNet does not sell it, does not use it for advertising, and does not use it to develop,
improve or train AI models. It is sent to the model provider you selected only to produce that task's
result. No person at StarNet reads it unless you send it to us yourself, for example in a support request.

**Credentials and disconnecting.** In the desktop app, Google sign-in credentials and connector configuration
are stored encrypted under your local StarNet workspace, including the recovery copy; the key that opens them
is held in your OS keychain. (In developer mode there is no keychain, and they are plaintext.) Removing a
connected service verifies removal
of its saved configuration and credentials from the active state and its recovery copy before reporting
success. This does not delete prior conversations, artifacts, memories or documents in Google, and it
does not itself revoke StarNet's authorization in your Google account. Manage or revoke that authorization
separately through [your Google account's third-party connections](https://myaccount.google.com/connections).
Revocation stops future authorized access; it does not erase copies already saved locally or sent to
a model provider. Delete those separately using the relevant app or provider controls.

### 8. The Skill Market — when you open it, and while you use its skills

When you open **CONNECT › ABILITIES › SKILL MARKET**, the app downloads the public skill catalog from
`https://starnetos.com/.well-known/starnet-skills.json`, and when you install a skill it downloads that
skill's files from `https://starnetos.com/skills/`. These are plain `GET`s for static files:
**no user data, no identifier and no telemetry are sent.** While at least one skill you installed from the
market is on this station, the app also re-reads the small list of skills the market has pulled
(`https://starnetos.com/.well-known/starnet-skills-revoked.json`) shortly after it starts and every few minutes,
so a skill found to be unsafe is switched off; with no market skills installed, nothing is fetched in the
background. Every catalog and pulled list is checked against StarNet's signature before it is used. If you
import a skill from GitHub or another address instead, the app downloads it from there.

### 9. Remote — only if you switch it on

If you switch on **SETTINGS > REMOTE** and pair a phone, the station opens an outgoing connection to
StarNet's relay (`remote.starnetos.com`) so that phone can reach it from anywhere. The relay only passes sealed
frames between your station and your paired phones. If a paired phone allows notifications, the station also sends
encrypted push messages straight to that phone's own push service (Apple, Google, Mozilla or Microsoft); the push
service carries them and cannot read them. With Remote off, none of this is contacted.

### 10. Other services you connect

If you connect a service under **CONNECT > ABILITIES** — a catalog connector, an MCP service you attach
by URL, or an API key saved under **CONNECTED > API KEYS** — StarNet calls that service's own address, with
the credentials you gave it, when an agent uses it or when the app checks that it is connected. A service you have
not connected is never contacted.

### 11. Small requests the app makes by itself

These happen without an agent asking. None of them carries your conversations or your files. As with any
request, the service sees the internet address it came from.

- **Model lists.** Each time it starts, the app downloads OpenRouter's public list of models
  (`openrouter.ai`), whichever provider you use. It also asks each provider you connected for its list, using
  your key or sign-in for that provider.
- **Model prices.** About once a day the app downloads a public price list from `models.dev`, so it can show
  what a run costs.
- **Model ratings.** When you open the model picker or choose a model in setup, the app downloads StarNet's public list of rated models
  from `account.starnetos.com`. It needs no account, and nothing about you or your station is sent.
- **Voice check.** Shortly after each start, the app asks Microsoft's free Edge Read Aloud service to speak the
  fixed words "StarNet voice check.", so it can tell you when that voice is down. This happens even with voices off.
- **Downloads a feature needs.** If your computer has no Chrome, Edge or Chromium, the app downloads Google's
  Chrome for Testing by itself shortly after the first start, before any agent needs a browser
  (`googlechromelabs.github.io`, `storage.googleapis.com`).
  Voice models come from `huggingface.co` when a local voice is first used. The optional computer-control helper
  comes from `github.com` when you press install.
- **Update check.** Described in section 6.

## What StarNet stores on your machine (and how)

Everything below lives under your per-user app-data directory (see the paths in "The short
version" above for Windows/macOS/Linux). It never leaves your machine except as described
above. Where this document says "OS keychain," that means Windows Credential Manager, the
macOS Keychain, or the Linux Secret Service (e.g. GNOME Keyring), depending on your platform —
always under the service name `ai.skynet.harness`.

| What | Where | How it's stored |
| --- | --- | --- |
| Conversation transcripts | `transcript.jsonl` | **Plaintext** JSON on disk |
| Run history + cost ledger | `runs.jsonl`, `ledger.jsonl` | **Plaintext** JSON on disk |
| Agent memory / beliefs / to-dos | `<agent>.notebook.json`, `<agent>.todo.json`, dossier/goals | **Plaintext** JSON on disk |
| Voice cache (spoken-line audio) | `voice-cache/` | **Plaintext** audio files on disk |
| Discord, Telegram, Slack and Matrix tokens | OS keychain (desktop) | **OS keychain** (Windows Credential Manager); plaintext fallback in bare/dev mode — see below |
| Your model-provider API keys | OS keychain (desktop) | **OS keychain** (Windows Credential Manager); loaded into app memory at launch, and the desktop app never writes them to a file; plaintext fallback in bare/dev mode — see below |
| API keys you save for other services (**CONNECTED > API KEYS**) | `connectors/servicekeys.json` and its recovery copy | **Plaintext** JSON on disk, also on desktop |
| Spotify OAuth token | `.secrets/spotify.json` | **Plaintext** JSON on disk |
| Google and other connector credentials, account identity and configuration | `connectors/state.json` and its recovery copy | **AES-256-GCM encrypted on desktop**, with an encryption key in the OS keychain; bare sidecar development without a supplied key remains plaintext |
| ChatGPT / Codex sign-in token | `codex/tokens.json` | **Plaintext** JSON on disk |
| Grok sign-in token | `grok/tokens.json` | **Plaintext** JSON on disk |
| Kimi sign-in token | `kimi/tokens.json` | **Plaintext** JSON on disk |
| Extra ChatGPT, Grok or Kimi accounts you add | `.secrets/accounts/` | **Plaintext** JSON on disk |
| Extra Claude accounts you add | `.secrets/accounts/claude-cli/` | One folder per account. Claude Code writes its own sign-in there, on Windows as a **plaintext** file; StarNet never reads it |
| Websites you signed in to in the agents' browser | `.browser-profile/` | A Chrome profile folder (cookies, site data, history), protected only as far as that browser protects it itself |
| Remote pairing (this station's private key and your paired phones) | `.secrets/remote.json` | **Plaintext** JSON on disk |
| The link to your StarNet account, if you made one | OS keychain (desktop) | **OS keychain** (Windows Credential Manager); plaintext fallback in bare/dev mode |
| Channel message history (Discord/Telegram chats the bot saw) | `channels/*.history.json` | **Plaintext** JSON on disk |
| Agent memory ledgers (accepted/declined memory proposals, dossiers, goals) | per-agent `*.json` | **Plaintext** JSON on disk |
| Station state (widgets, sub-agents, routing, quests, XP) | various `*.json` | **Plaintext** JSON on disk |
| Settings, roster, permissions, cron | various `*.json` | **Plaintext** JSON on disk |

### Secrets: keychain vs. plaintext — the honest picture

On the **desktop build**, your provider API keys and your Discord, Telegram, Slack and Matrix tokens are held
in the **OS keychain** (Windows Credential Manager, under service `ai.skynet.harness`), not in
a plaintext file. When you upgrade from an older build, any bot token found in the old
plaintext `channels/secrets.json` is migrated into the keychain and stripped from that file.

Connector credentials use a separate encryption key under the same keychain service,
account `connectors:encryption:v1`. Desktop startup encrypts and verifies both active
and recovery copies before removing legacy connector credential files. If the keychain
is locked or the original key is missing, StarNet preserves the encrypted files and
reports that saved connections are unavailable; it does not replace them with empty data.
Copies of those files alone cannot unlock connections on another OS account or computer.
Protect and retain your OS credential store when restoring backups. This protects
connector credentials, not the conversations, memories or exported files that may contain
Google content; their storage is listed separately above.

If you instead run the bare sidecar directly (developer mode / `node sidecar/index.js` /
tests), the OS keychain isn't reachable, so those secrets **fall back to plaintext files**:
bot tokens in `channels/secrets.json`, provider keys in `.secrets/provider-keys.json` and
`.secrets/channel-credentials.json`. This is called out plainly in the code rather than hidden.

These secrets are **plaintext even on desktop** today: the **Spotify** OAuth token
(`.secrets/spotify.json`), the **ChatGPT/Codex**, **Grok**, and **Kimi** sign-in tokens
(`codex/tokens.json`, `grok/tokens.json`, `kimi/tokens.json` and `.secrets/accounts/`), the **API keys you
save for other services** (`connectors/servicekeys.json`), and this station's own **Remote** key
(`.secrets/remote.json`). If that matters to you, keep
those integrations off. (Transcripts are run through a redaction step at write-time to avoid
capturing secret-shaped tokens in your chat history, but the transcript file itself is plaintext.)

Because this data sits in plaintext files under your user profile, anyone with access to your
Windows user account can read it. The same goes for the agents' browser: whoever can copy its profile folder may
be able to use the sites you signed in to there. Protect your machine account accordingly.

## What we do NOT do

- We do **not** run analytics or telemetry of any kind.
- We do **not** collect crash reports.
- We do **not** require a StarNet account. Unless you buy credits, no account exists, and no
  StarNet backend holds anything of yours.
- We do **not** sell your conversations, keys, or files. The app transmits content and
  authentication information as needed for the model requests and connected-service operations
  described above.
- We do **not** store your prompts or your agents' replies on our servers, even on the credits
  path — see below. The words of a prop you ask us to make are the one exception.

## StarNet Credits — only if you buy them

Credits are optional and off by default. If you never buy them, skip this section: nothing in it
applies to you, and the app behaves exactly as described above.

If you do buy credits, you create an account on StarNet's billing service, and these things
become true:

- **What we hold.** Your email address, your credit balance and the ledger of grants and charges
  behind it, an identifier, name and last-used time for each station you link, your plan, auto-reload and
  invite settings if you use them, and the customer/subscription identifiers our
  payment processor gives us.
- **Card details never reach us.** Checkout runs on **Stripe**, in your browser. StarNet never
  sees, receives, or stores a card number — the app has no payment form at all.
- **How you sign in.** By emailed one-time link. There is no StarNet password to steal.
- **Model runs go through our gateway.** This is the part worth being blunt about: on the credits
  path your prompts and your agents' replies are relayed through StarNet's servers to the model
  provider, because that is the only way we can pay for the call on your behalf. We relay them; we
  do **not** store their contents, and we do **not** train on them. What we keep is the metering —
  model name, token counts, cost, timestamp — which is what your balance is computed from.
  **If you use your own key or sign-in instead, those runs go straight to that provider and not through us.
  Pictures are the exception, if this station is linked to a StarNet account.** When an agent uses its picture
  tools to look at a picture (a screenshot of a web page it is browsing, for example), the picture and the
  question about it go through our gateway. So do the description of a picture it makes and any picture it starts
  from. This happens whenever the chat runs on anything other than an OpenRouter key, an OpenAI key or a ChatGPT
  sign-in, for example on an Anthropic or Gemini key or your Claude Code sign-in, even if you also saved an
  OpenRouter key. It uses your credits and is handled like the model runs above. A station that is not linked
  never does this.
- **Props you ask for.** If you use MAKE A PROP, the few words you type go to StarNet's servers, which
  draw the prop through a model provider. We keep the finished picture for two weeks and the job's record,
  with your words, for ninety days, so a prop you paid for can still reach you.
- **Deleting it.** Email androo.agi@gmail.com and we'll delete the account and its data. We keep
  the minimum transaction records that tax and payment rules require us to keep.

## Deleting your data

Your data is just files. In the desktop app, **Settings → APP & BACKUP → ERASE EVERYTHING** deletes
all of it on this computer (station data, the app window's own storage, the voice-model download and
the credentials StarNet saved in the OS keychain), lists anything it could not remove, and restarts at
first run. Project folders you let agents use are never touched. The full per-OS list of locations is in
the [troubleshooting guide](https://starnetos.com/docs/troubleshooting.html#where-starnet-keeps-your-data).
To wipe it by hand, uninstall StarNet and delete the `ai.skynet.harness`
app-data folders for your OS — Windows: `%APPDATA%\ai.skynet.harness\`
(`C:\Users\<you>\AppData\Roaming\ai.skynet.harness\`) and `%LOCALAPPDATA%\ai.skynet.harness\`
(the app window's storage and the voice-model download); macOS:
`~/Library/Application Support/ai.skynet.harness/`; Linux: `~/.local/share/ai.skynet.harness/`.
Older versions kept the voice-model download in `%LOCALAPPDATA%\StarNet\models\` on Windows and
`~/Library/Application Support/StarNet/models/` on macOS. StarNet moves it the first time it loads a
voice model; if it is still there, delete it too.
If you ever ran the developer-mode sidecar on Windows, also delete `%LOCALAPPDATA%\StarNet\`.
Provider API keys and channel tokens held in the OS keychain can be removed there too (search
your credential manager / keychain for `ai.skynet.harness`).

Deleting local files or uninstalling StarNet does not revoke permissions granted in a Google
account or remove data already held by Google or a model provider. For connected Google accounts,
follow the disconnect and revocation steps in section 7. Copies in backups
you made outside the workspace must also be deleted separately.

## Changes

If this changes, we'll update this document. Questions: androo.agi@gmail.com.
