# Spotify to TouchDesigner — Real-Time Synced Lyrics & Beat Bridge

A lightweight **Spicetify extension** that streams real-time **word-by-word synced lyrics**, **BPM**, **beat pulse**, **track energy**, and **playback state** from **Spotify Desktop** straight into **TouchDesigner** over a local WebSocket (`ws://127.0.0.1:9980`) — **no Spotify Developer API key** and **no external Node/Python server** required.

---

## Features

- **True Word-by-Word / Syllable Sync** via multi-source fallback:
  1. **LyricsPlus** (Apple Music word-level timestamps, Musixmatch, Spotify, Netease) with automatic mirror failover.
  2. **Spotify Native Lyrics** (`Spicetify.CosmosAsync`).
  3. **LRCLIB** (community synced `.lrc` database) with automatic title cleanup (`(feat. ...)`, `- Remastered`, etc.).
- **Single-Word & Cumulative Modes**:
  - `single` — displays one word at a time (kinetic typography style).
  - `cumulative` — reveals words progressively to build each line.
- **Repeated-Word Auto-Blink**: repeated consecutive words (e.g. *"Talk, talk, talk, talk"*) automatically blink (`75 ms`) so each repetition feels rhythmic instead of static.
- **Auto-Clear on Pause / Instrumental / No Lyrics**: sends a 1-byte blank frame (`" "`) so TouchDesigner's `WebServer DAT` immediately clears the screen when paused, on instrumental breaks, or on tracks without lyrics.
- **BPM, Beat Pulse & Energy**: pulls audio analysis via `Spicetify.getAudioData()` with a free **ReccoBeats** fallback.
- **Zero External Server**: connects directly to TouchDesigner's built-in **`WebServer DAT`**.
- **Resilient & Fast**: strict request timeouts (`3.8–4 s`), non-blocking track switching (`loadToken`), in-memory caching, and single-socket auto-reconnect.

---

## Architecture

```mermaid
flowchart LR
    A["Spotify Desktop + Spicetify (td_lyrics.js)"] -->|"WebSocket JSON (ws://127.0.0.1:9980)"| B["TouchDesigner WebServer DAT"]
    B --> C["Text DAT (current_lyric) → Text TOP"]
    B --> D["Constant CHOP (spotify_bpm)"]
```

---

## Repository Structure

```text
spotify-td-lyrics/
├── extensions/
│   └── td_lyrics.js                 # Spicetify extension (main bridge)
├── touchdesigner/
│   └── webserver1_callbacks.py      # Ready-to-paste WebServer DAT callback
├── sync_apply.ps1                   # One-step Windows installer & updater
├── .gitignore
├── LICENSE
└── README.md
```

---

## Setup Guide

### 1. Install the Spicetify Extension

> **Prerequisites:** [Spotify Desktop](https://www.spotify.com/) + [Spicetify CLI](https://spicetify.app/) installed.

#### Option A — Quick Install (Windows)
Run the included PowerShell script from the repo folder:
```powershell
.\sync_apply.ps1
```
*(Automatically copies `extensions/td_lyrics.js` to `%appdata%\spicetify\Extensions\`, enables it, and runs `spicetify apply`.)*

#### Option B — Manual Install (Windows / macOS / Linux)
1. Copy `extensions/td_lyrics.js` into your Spicetify Extensions folder:
   - **Windows:** `%appdata%\spicetify\Extensions\`
   - **macOS / Linux:** `~/.config/spicetify/Extensions/`
2. Enable and apply the extension in your terminal:
   ```bash
   spicetify config extensions td_lyrics.js
   spicetify apply
   ```

---

### 2. Set Up TouchDesigner

Create **4 operators** in your TouchDesigner network:

1. **`Text DAT`** — rename to `current_lyric` (leave empty, **do not** connect any input wire to it).
2. **`Text TOP`** — drag `current_lyric` onto the **DAT** parameter (clear the default *Text* field).
   - Recommended **Font** settings for clean auto-wrapping:
     - **Word Wrap:** `On`
     - **Auto-Fit Font:** `Auto-Fit If Too Large`
     - **Horizontal / Vertical Align:** `Center`
3. **`Constant CHOP`** — rename to `spotify_bpm` and add 4 channels:
   - `bpm` (`0`)
   - `beat_pulse` (`0`)
   - `energy` (`0`)
   - `playing` (`0`)
4. **`WebServer DAT`**:
   - **Port:** `9980`
   - **Active:** `On`
   - **Secure (TLS):** `Off`
   - **Callbacks DAT:** `webserver1_callbacks`
   - Right-click the docked `webserver1_callbacks` DAT → **Edit Contents...** → paste the contents of [`touchdesigner/webserver1_callbacks.py`](touchdesigner/webserver1_callbacks.py), save, and click **Restart** on `webserver1`.

Play any song with lyrics in Spotify — lyrics and audio metadata will stream live into TouchDesigner!

---

## WebSocket JSON Payload

Every ~25 ms (only when state changes), `td_lyrics.js` sends a JSON string:

```json
{
  "lyric": "Blinding",
  "bpm": 171.0,
  "beat_pulse": 0.842,
  "energy": 0.73,
  "playing": 1
}
```

| Field | Type | Description |
|---|---|---|
| `lyric` | `string` | Active word/line, or `" "` (single space) when paused/empty |
| `bpm` | `number` | Track tempo in BPM (`0` if unavailable for the track) |
| `beat_pulse` | `number` | `1.0 → 0.0` exponential decay pulse synced to each beat |
| `energy` | `number` | Track energy (`0.0 – 1.0`) |
| `playing` | `number` | `1` when playing, `0` when paused |

---

## Customization

Open `extensions/td_lyrics.js` and edit the constants at the top:

```javascript
const WS_URL = "ws://127.0.0.1:9980"; // TouchDesigner WebServer DAT port
const WORD_MODE = "single";           // "single" (1 word) or "cumulative" (build line)
const REPEAT_BLINK_MS = 75;           // Blink duration (ms) on repeated words
```

After editing, run `spicetify apply`.

---

## Credits

- [Spicetify](https://spicetify.app/)
- [LyricsPlus](https://github.com/ibratabian17/YouLyPlus)
- [LRCLIB](https://lrclib.net/)
- [ReccoBeats](https://reccobeats.com/)

## License

MIT License — see [LICENSE](LICENSE).
