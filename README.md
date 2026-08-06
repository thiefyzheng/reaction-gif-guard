# Reaction GIF Guard

> **🤖 100% vibe coded** — designed, built, debugged and verified with AI agents.
> No humans were harmed (or hand-coded) in the making of this extension.

A Firefox extension (Manifest V3) that blocks annoying, repetitive reaction GIFs on
Reddit — the kind people spam in comment threads (Giphy/Tenor picker GIFs, `.gif`
uploads). Meme GIF **posts** are left alone by default.

## Features

- **Comments-only scope (default)** — blocks GIFs inside comments; post media survives.
  Or switch to *Everywhere* to block GIFs in posts too.
- **Two policies:**
  - *Block all GIFs* — every reaction GIF is replaced with a small `⛔ Reaction GIF blocked` note (default).
  - *Only hide repeats* — the first occurrence of a given GIF is kept; repeats (configurable
    from 2×) get collapsed with a `🔁 … (seen N×)` note. Duplicate tracking is per-tab session.
- **Live settings** — toggle anything in the popup; open pages update instantly, no reload.
- **GIF picker button** — optionally hides the GIF button in the comment composer (best-effort).
- **Undo** — flipping the master switch off restores every blocked element in place.
- **Counter** — cumulative blocked-GIF counter in the popup (resettable).

## Install

### Quick (temporary, dev use)
1. `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…**
2. Pick `manifest.json` (or the built `dist/reaction_gif_guard-1.0.0.zip`).
3. Open any Reddit page → GIFs in comments are replaced by notes.

### Permanent
The `.zip` in `dist/` is a valid unsigned `.xpi`. For a permanent install you need a
signed build:
- `npx web-ext sign --api-key=… --api-secret=…` (AMO account required), or
- upload `dist/reaction_gif_guard-1.0.0.zip` to [addons.mozilla.org](https://addons.mozilla.org/)
  → *Submit a new add-on* → *Self-hosted / On your own* → review + signing → the signed
  `.xpi` installs permanently and can be distributed.

> Manifest declares `data_collection_permissions: ["none"]` — the extension collects
> nothing; all state (settings, counter) stays in your local `storage.local`.

## Settings (popup)

| Setting | Options | Default |
|---|---|---|
| Enabled | on/off | on |
| Where | `comments` / `everywhere` | comments |
| Policy | `block-all` / `dupes-only` | block-all |
| Hide repeats from # | 2–10 (dupes-only) | 2 |
| Hide GIF picker button | on/off | on |

## How it works

`content.js` runs on `*://*.reddit.com/*` and combines a full-page scan + a
`MutationObserver` (childList + attribute changes) so lazily-loaded and infinite-scroll
GIFs are caught the moment they appear.

### Detection heuristics
Verified against real served HTML (old.reddit.com) and live DOM dumps of the new UI
(sh.reddit.com, via a real Firefox + WebDriver BiDi), 2026-08:

- **URL markers** (checked on `src`, `srcset`, `data-src`, `poster`, `data-url`,
  `data-video-url`, `data-href-url`):
  `i.redd.it/xxx.gif` · `preview.redd.it/xxx.gif?width=640&format=mp4` ·
  `external-preview.redd.it/xxx.gif?…` (Reddit converts GIFs to mp4 but keeps the `.gif?`
  in the URL) · `media.giphy.com/media/…` · `media.tenor.com/…` · `gifdeliverynetwork.com` · `reactiongifs`
- **Element markers:** `<shreddit-gif>` · `<shreddit-player src="*.gif?…">` — reaction GIFs on
  the new UI live in a `shreddit-player` light-DOM host whose inner `<video>` sits in its
  **shadow root**; scans are shadow-piercing and block via the host element ·
  `data-testid`/classes containing "gif" · `<video>` whose `<source>` carries a `.gif?` marker ·
  old.reddit embeds `<a class="post-link" href="…gif"><video>…</video></a>`
- **Comment scope:** element inside `shreddit-comment` / `[data-testid="comment"]` /
  `[id*="t1_"]` / `.comment` / `.commentarea` → reaction GIF (scope check hops out of
  shadow roots via their hosts). `t3_` (post/ad) containers are excluded in comments-only mode.

### Blocking
The GIF element is paused (if video), removed, and replaced with a `.rbg-note` div.
The original element is kept in a restore-map so disabling the extension brings
everything back without a reload.

## Development

```
manifest.json   MV3 manifest (FF ≥ 140)
content.js      detection + blocking content script
popup.*         settings popup
icons/          generated icons (icons.py, pure stdlib)
test/           jsdom functional tests (node --test)
```

```bash
# lint (Mozilla's validator)
npx web-ext lint --source-dir .

# run the 18 functional tests (jsdom fake-DOM Reddit pages)
cd test && npm install && npm test

# rebuild icons
python3 icons.py

# build unsigned .xpi
npx web-ext build --source-dir . --artifacts-dir ./dist --overwrite-dest
```

### Live verification against real Reddit

The VNC test browser (see below) exposes WebDriver BiDi on `127.0.0.1:9223`
(localhost only). A probe script (`/tmp/rbg_bidi.py` style) can navigate the live
browser and assert blocked counts: `notes = N`, `gif players left = 0` on a
gif-heavy thread. This is how the `shreddit-player`/shadow-DOM fix was verified.

Debug hook: on any Reddit page, `window.__RBG` exposes `{ config(), stats(), scan(),
restoreAll() }` in the page console.

## Remote test environment (VNC — LAN only)

A real Firefox instance with the extension preloaded runs headlessly on the agent LXC
(Xvfb :99, 1600×1000) and is reachable from the home LAN via noVNC:

- **URL**: http://192.168.0.99:6080/vnc.html  (open in any browser, enter the VNC password)
- **VNC password**: `/tmp/rbg_vnc_pw.txt` on the LXC
- **Profile**: `/home/agent/firefox-rbg/` — extension auto-loaded from
  `extensions/reaction-gif-guard@agent.local.xpi`, `xpinstall.signatures.required=false`
  (unsigned dev install). Reddit opens on start; the extension is **active** (check
  `about:addons`).
- **Security**: noVNC binds `192.168.0.99:6080` only (LAN interface, not on the WireGuard
  tunnel); x11vnc binds `127.0.0.1:5900` only. Access gated by the VNC password. This is
  an isolated test profile — no credentials, nothing sensitive.

### Services (systemd, all `User=agent`, auto-start)

| Service | What |
|---|---|
| `rbg-xvfb` | Xvfb :99 virtual display |
| `rbg-wm` | openbox window manager |
| `rbg-x11vnc` | VNC server (loopback only, rfbauth) |
| `rbg-novnc` | websockify → noVNC on 192.168.0.99:6080 |
| `rbg-firefox` | Firefox with the test profile (restart to reload an updated xpi) |

### Updating the extension after edits

```bash
npx web-ext build --source-dir ~/app/reddit-gif-blocker --artifacts-dir ~/app/reddit-gif-blocker/dist --overwrite-dest
cp ~/app/reddit-gif-blocker/dist/reaction_gif_guard-1.0.0.zip ~/firefox-rbg/extensions/reaction-gif-guard@agent.local.xpi
sudo systemctl restart rbg-firefox
```

### Teardown

```bash
sudo systemctl disable --now rbg-firefox rbg-novnc rbg-x11vnc rbg-wm rbg-xvfb
sudo rm /etc/systemd/system/rbg-*.service && sudo systemctl daemon-reload
rm -rf ~/firefox-rbg ~/.rbg-vnc-passwd
```

## Notes & limitations

- New-reddit markup is bot-walled to scrapers; the `shreddit-player` + shadow-DOM
  heuristics were verified live via the VNC browser's WebDriver BiDi endpoint instead.
- "GIF" spelled in *text* (links, titles, comments) is never touched — only media.
- Duplicate tracking resets on page reload / navigation (per-tab session).
- Not available on Firefox for Android (min version is desktop 140).
