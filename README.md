<div align="center">

<img src="assets/ctrlbridge-logo.png" alt="CtrlBridge logo" width="160">

# CtrlBridge v2027.01.01g

**Bridging how you control your Mixer!**

A self-hosted web application for remotely controlling a **Behringer Wing** digital
mixer and recording multitrack audio — all from your browser, running in Docker.

[![Latest release](https://img.shields.io/github/v/release/foxhoundv/ctrlbridge?style=for-the-badge&label=release)](https://github.com/foxhoundv/ctrlbridge/releases/latest)
[![Release image](https://img.shields.io/github/actions/workflow/status/foxhoundv/ctrlbridge/release-image.yml?style=for-the-badge&label=release%20image)](https://github.com/foxhoundv/ctrlbridge/actions/workflows/release-image.yml)
[![GHCR image](https://img.shields.io/badge/ghcr.io-foxhoundv%2Fctrlbridge-2496ED?style=for-the-badge&logo=github)](https://github.com/foxhoundv/ctrlbridge/pkgs/container/ctrlbridge)

![Docker](https://img.shields.io/badge/docker-linux%2Famd64%20%7C%20linux%2Farm64-2496ED?style=flat-square&logo=docker&logoColor=white)
![Mixer](https://img.shields.io/badge/mixer-Behringer%20Wing-black?style=flat-square)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square)](LICENSE)

[**Install**](#install) · [**Features**](#features) · [**Configuration**](#configuration) · [**Updating**](#updating) · [**Docs**](#docs)

</div>

> Implements the official **Wing Remote Protocols V3.1.0** by Patrick-Gilles Maillot
> (authorized by Behringer/Music Tribe).

If you like this and want to support ongoing development, consider backing the project on Patreon:

[![Support on Patreon](images/webappproducts-preview.png)](https://patreon.com/foxhoundv?utm_medium=unknown&utm_source=join_link&utm_campaign=creatorshare_creator&utm_content=copyLink)

---

## Install

### Prerequisites

- A Linux server (or Proxmox LXC, Windows or macOS with Docker Desktop) running **Docker Engine 24+**; the Compose option needs the Compose v2 plugin (`docker compose`; `required: false` env files need Compose 2.24+).
- A Behringer Wing on the same network with **OSC enabled** (see [Wing Network Setup](#wing-network-setup)) and a static IP.
- Free ports on the server: **8000/tcp**, **2224/udp** and **2225/udp**.
- Optional: the Wing's USB audio cable connected to the server for multitrack recording.

### Option 1 — `docker run` (fastest)

Images are published per release as `ghcr.io/foxhoundv/ctrlbridge:<version>` (no `v` prefix, no `latest` tag).

```bash
docker pull ghcr.io/foxhoundv/ctrlbridge:2027.01.01g

docker run -d --name ctrlbridge --restart unless-stopped --privileged \
  -p 8000:8000 -p 2224:2224/udp -p 2225:2225/udp \
  -v ctrlbridge_data:/data \
  -v ctrlbridge_recordings:/recordings \
  -v ctrlbridge_snapshots:/snapshots \
  ghcr.io/foxhoundv/ctrlbridge:2027.01.01g
```

Open **http://&lt;server-ip&gt;:8000** and create the first administrator; the
[Setup Wizard](#first-run) opens automatically. No `.env` file is required:
the image carries defaults, and the Wing IP you enter in the wizard is stored
in the `ctrlbridge_data` volume.

- `--privileged` is only needed so the container can detect the Wing's USB audio (`/dev/snd`); it can be dropped if you do not record over USB.
- To preset settings, add `-e WING_IP=192.168.1.x` (or `--env-file .env`).
- Optional: add `-v /var/run/docker.sock:/var/run/docker.sock` to let the wizard's **restart** button restart the container. Without it, restart from the host with `docker restart ctrlbridge`.

### Option 2 — Docker Compose (release image)

[`docker-compose.release.yml`](docker-compose.release.yml) runs the published image with named volumes only and does not mount or build anything from this repository.

```bash
curl -fsSLO https://raw.githubusercontent.com/foxhoundv/ctrlbridge/main/docker-compose.release.yml
curl -fsSLO https://raw.githubusercontent.com/foxhoundv/ctrlbridge/main/.env.example
cp .env.example .env        # optional: set WING_IP, CTRLBRIDGE_TAG=2027.01.01g, ...
docker compose -f docker-compose.release.yml up -d
```

(The raw download links work once the repository is public; until then, copy the files from a checkout.)

### Option 3 — Build from source

See [Build from source](#build-from-source) below.

### First run

1. Browse to `http://<server-ip>:8000` and create the first administrator account.
2. In the Setup Wizard enter your **Wing's IP address**, run the OSC test, and finish the audio/recording steps.
3. Wing OSC port is fixed at **2223** (outbound from the server); the server listens on **2224/udp** (OSC push events) and **2225/udp** (meter data). These UDP ports must be reachable **from the Wing** to the server, and the server must reach the Wing on **2223/udp** and **2222/tcp**.

### Networking notes

- **Linux (including Docker in a Proxmox LXC):** use host networking (`--network host` without `-p` flags; `docker-compose.release.yml` already sets `network_mode: host`). Bridge mode cannot deliver the Setup Wizard's UDP broadcast discovery to the Wing, so auto-detect will not find it.
- **Windows / macOS (Docker Desktop):** host networking is not supported; use the port mappings. Docker Desktop also does not expose USB audio devices to containers, so recording from the Wing USB is not available there.
- **Firewall:** allow `8000/tcp`, `2224/udp`, `2225/udp` inbound, e.g. `sudo ufw allow 8000/tcp && sudo ufw allow 2224:2225/udp`.

### Manage the container

```bash
docker logs -f ctrlbridge        # view logs
docker stop ctrlbridge           # stop
docker start ctrlbridge          # start again
docker restart ctrlbridge        # restart (e.g. after connecting Wing USB)
```

With Compose, use `docker compose -f docker-compose.release.yml logs -f | stop | start | restart`.

### Updating

Your data lives in the named volumes, so updating means pulling a new tag and recreating the container. Do not delete the volumes (`docker compose down -v` / `docker volume rm` erase users, settings and recordings).

```bash
docker pull ghcr.io/foxhoundv/ctrlbridge:<new-version>
docker stop ctrlbridge && docker rm ctrlbridge
# re-run the same docker run command from Option 1 with the new tag
```

With Compose: set `CTRLBRIDGE_TAG=<new-version>` in `.env`, then `docker compose -f docker-compose.release.yml pull && docker compose -f docker-compose.release.yml up -d`.

For administrator-approved, rollback-protected updates from the web UI inside a Proxmox LXC, use the [container update service](UPDATE-INSTALLATION.md).

### Docs

- [Proxmox LXC + USB audio setup](PROXMOX-INSTALLATION.md)
- [Container update service](UPDATE-INSTALLATION.md)
- [Release compose file](docker-compose.release.yml) · [`.env.example`](.env.example)

---

## What's New in v2027.01.01g

🎚️ **17-LED Level Meters**:

- Channel strip, Meters view, Routing and Channel Settings meters are now 17 individual LEDs per side: 7 green, 4 yellow, 3 orange, 3 red
- An LED lights only when the level reaches its threshold
- Channel Settings meters now update live

**Previously (v2027.01.01f):**

🎚️ **No More Fader Lag**:

- The Wing parameter hash table is now included where the app looks for it, so live changes arrive over the fast binary stream instead of pausing between OSC subscription renewals

**Previously (v2027.01.01e):**

🔄 **Update Progress Screen**:

- Installing an update now shows a full-screen checklist (Downloading, Applying, Finishing up, Done) and reloads the page automatically when it completes

🔔 **Update Notification Fix**:

- **Update Now** appears in the update notification only when the update service is installed and nothing is recording
- The notification explains when the update service is missing

**Previously (v2027.01.01c):**

⚡ **Faster Connect After Setup**:

- Fixed a 30–40 second delay before Wing changes appeared after finishing the Setup Wizard
- Unrecognised NRP hash events are now buffered and written to SQLite in one batch, and the unresolved-hash report is rebuilt in the background at most every 30 seconds instead of blocking the event loop

🔐 **Auth + Setup Flow Polish** (previous release):

- Corrected first-admin bootstrap field behavior (name/confirm fields only in setup mode)
- Focus now starts on **First Name** for initial admin creation, then **Username** for standard login
- Setup Wizard auto-opens after first admin account is created

🔄 **Deep Query + Snapshot Consistency**:

- Deep-query results now hydrate in one consolidated frontend pass
- WebSocket snapshot and `/api/mixer` responses are aligned to live module state
- Setup Wizard apply step explicitly triggers bulk/deep refresh

📡 **Wing Push + Meter Reliability**:

- Improved TCP 2222 NRP hash mapping (float/raw capture) for push routing reliability
- Restored meter renew and added stalled-stream auto-reconnect
- Reduced meter startup delay and lowered perceived frontend meter lag

🎚 **Hardware Audio I/O Specs** (from v2.4.43):

- USB audio interface supports up to 48 upstream/downstream channels at 24-bit, 44.1 kHz or 48 kHz
- SD card multitrack recording supports 32-bit WAV at 44.1 kHz or 48 kHz
- USB drive playback supports 24-bit audio at 44.1 kHz or 48 kHz

---

## Architecture

As of v2.4.0, CtrlBridge uses a **modular, message-routing architecture**:

- **8 Mixer Modules** — Each mixer component (channels, aux, buses, monitor, etc.) is a self-contained module with state management and bidirectional handlers
- **Central Router** — Routes OSC from Wing and WebSocket from browser to the appropriate module; routes responses back to Wing or all browsers
- **Bidirectional Sync** — Every parameter has two paths: Wing→app (push) and app→Wing (control), keeping hardware and UI in sync
- **Extensible** — Adding a new strip type or control surface requires only a new module class; no changes to dispatcher or routing logic

For detailed architecture documentation, see [MODULAR_ARCHITECTURE.md](MODULAR_ARCHITECTURE.md).

---

## Features

|    | Feature                 | Detail                                                                                                                         |
|----|-------------------------|--------------------------------------------------------------------------------------------------------------------------------|
| 🎚 | **Full Mixer Control**      | All 40 channels, 8 aux, 16 buses, 4 mains, 8 matrix, 16 DCA, 2 monitors                                                        |
| 📊 | **Real Hardware VU Meters** | Live stereo L/R pairs via Wing binary TCP (port 2222, Ch 3); tabbed navigation by group; max 16 per row                        |
| 🎛 | **Channel Settings**        | Full per-channel editor: EQ, Dynamics, Gate, Input, Inserts, Bus/Main Sends                                                    |
| 🖥 | **Monitor Outputs**         | Dual independent stereo mixes (MON 1/2) with EQ, limiter, delay, width, pan                                                    |
| 🔄 | **Bidirectional Sync**      | Full two-way sync: Wing→app via `/*S` push + bulk query on connect; app→Wing via OSC                                             |
| 💡 | **Gate / Dyn LEDs**         | Per-strip G and D indicators lit from hardware meter gate_key / dyn_key                                                        |
| 🎨 | **Three-Theme Mode**        | Dark · Mid Grey · Light — composite icon cycles through all three; preference persisted                                        |
| ⚙  | **Setup Wizard**            | In-app OSC test, audio detection, live IP change — no restart required                                                         |
| 🎙 | **Audio I/O Formats**       | USB audio: up to 48 ch, 24-bit @ 44.1/48 kHz; SD card multitrack WAV: 32-bit @ 44.1/48 kHz; USB playback: 24-bit @ 44.1/48 kHz |
| 🐳 | **Docker**                  | Published multi-arch image (`docker run` / Compose) or `docker compose up --build` from source |
| 🔌 | **Auto-Connect**            | Status indicators update within 500 ms of page load                                                                            |
| 📡 | **Binary Protocol**         | Native Wing NRP support: meters, parameter changes via TCP 2222                                                                |

---

## Build from source

Use this to build the image yourself from a checkout (for the published image, see [Install](#install)).

```bash
# 1. Copy and edit config
cp .env.example .env
nano .env          # set WING_IP to your mixer's IP address

# 2. Build and run
docker compose up --build -d

# 3. Open in browser
open http://localhost:8000
```

`docker-compose.yml` is the source-build file: it mounts `.env`, `logs/`,
the FX thumbnails and the Docker socket from the checkout. For the published
image use [`docker-compose.release.yml`](docker-compose.release.yml) instead.

The **Setup Wizard** launches automatically on first load. It walks through
network config, tests the OSC connection to your Wing, and configures audio
passthrough — all without leaving the browser.

For Docker running inside a Proxmox LXC, see the
[Proxmox USB audio setup guide](PROXMOX-INSTALLATION.md). LXC device access
must be configured on the Proxmox host before the wizard can detect USB audio.

For administrator-approved release updates, install the separate LXC
[container update service](UPDATE-INSTALLATION.md). It deploys versioned
images, preserves persistent data and verifies startup with rollback on failure.

### Development mode (no rebuild on most code edits)

Use the development override file to bind-mount source and enable `uvicorn --reload`:

```bash
# Start dev mode
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d

# Stop dev mode
docker compose -f docker-compose.yml -f docker-compose.dev.yml down
```

In dev mode, changes under `backend/`, `frontend/`, and `entrypoint.sh` are
picked up without rebuilding the Docker image.

Use normal mode when you want a production-like container:

```bash
docker compose up --build -d
```

---

## Themes

Click the theme button in the top-right status bar to cycle through the three
available themes. The button shows a composite icon with three segments:

| Segment | Symbol               | Theme                                                         |
|---------|----------------------|---------------------------------------------------------------|
| Left    | ☀ Half-sun with rays | **Light** — warm off-white, for bright environments               |
| Center  | ⬤ Circle with lines  | **Mid Grey** — desaturated charcoal, balanced for any environment |
| Right   | ☽ Half-crescent      | **Dark** (default) — near-black, ideal for low-light use          |

The active segment is fully opaque; the other two dim to 35%. Your preference
is saved to `localStorage` and restored before the first paint to prevent any
theme flash on reload.

---

## Configuration

Settings come from environment variables (`.env` with Compose from source,
`-e` / `--env-file` with `docker run`, or the in-app Setup Wizard). See
[`.env.example`](.env.example) for every option.

## Wing Network Setup

On the Wing console itself:

1. **SETUP → Network** — note or assign a static IP address
2. **Remote Control → OSC** — enable it
3. Wing OSC port is **fixed at 2223** — do not change it on the console side

In `.env`:

```ini
WING_IP=192.168.1.x   # your Wing's IP
WING_OSC_PORT=2223     # always 2223
LOCAL_OSC_PORT=2224    # port this server listens on for Wing push events
METER_UDP_PORT=2225    # port Wing sends hardware meter data to
```

IP changes made through the Setup Wizard take effect **immediately** — no
container restart required.

---

## Channel Settings

The sidebar's **Main / Alt** input selector follows the console's global
input switch. Its ridged Studio Slider moves left for Main and right for Alt
after the console confirms the selection. Click either half or use Tab and
Enter/Space to select an input. Users with routing permission can change it
from the browser.
Channel names, colors, icons, and active routing follow the console's selected
input; channels configured for independent source selection remain independent.

Click any channel name strip to open the full channel settings panel. The
mixer strips slide away and a Wing-style editor takes over the center area.
All changes are sent to the Wing via OSC as you make them — there is no
Save button.

### Left nav rail

Nine sections with mini-thumbnail canvas previews:

| Section      | What it shows                                                           |
|--------------|-------------------------------------------------------------------------|
| **Home**         | Tabs: Overview · Icon/Color · Name · Tags                               |
| **Input**        | Six pill indicators: 48V · LC · INV · HC · TILT · DLY — lit when active |
| **Gate**         | ON/OFF · Transfer curve · Threshold / Range / Attack / Release          |
| **EQ**           | ON/OFF · Frequency graph · Band tabs with per-band Gain / Freq / Q      |
| **Dynamics**     | ON/OFF · Transfer curve · Envelope (Attack / Hold / Release)            |
| **Insert 1 / 2** | FX processor ON/OFF and type display                                    |
| **Main Sends**   | Four vertical faders · Pan bar visualiser                               |
| **Bus Sends**    | 16 vertical strips with TAP / ON / PAN LNK per bus                      |

### EQ — per-band detail

Band tabs across the top (Low Shelf, PEQ 1–4, High Shelf), colour-coded
green for boost and red for cut. Each band shows:

- **Low Shelf**: Lo-Cut enable/disable · Gain L · Frequency L
- **PEQ 1–4**: Gain · Frequency (log scale 20 Hz–20 kHz) · Q
- **High Shelf**: Hi-Cut enable/disable · Gain H · Frequency H

The EQ graph redraws on every slider movement.

### Dynamics — dual graph

**Left**: compressor transfer curve (threshold, ratio, knee).
**Right**: envelope graph — attack sets the left rising slope, hold sets
the flat top width, release sets the right falling slope. Control-point
circles sit at each vertex.

### Bus Sends — vertical strips

16 vertical strips (scroll horizontally), each showing:

- **TAP** — PRE (amber) or POST (blue)
- Fixed-width dB level display
- Vertical fader
- ON/OFF
- **PAN LNK** — link send pan to channel pan

---

## Bidirectional State Synchronisation

CtrlBridge works exactly like Wing Edit — changes flow in both directions:

**Wing console → App (real-time push)**
The app subscribes to `/*S` on connection and renews every 8 seconds.
Wing pushes every parameter change as a single-value OSC event. The backend
OSC dispatcher routes each push to the correct handler which updates
`app_state.mixer` and broadcasts a typed WebSocket message to all connected
browsers. Parameters covered: fader, mute, pan, solo, name, EQ (all bands),
dynamics (all params), gate (all params), input options (phantom, invert,
lo-cut, hi-cut, delay, gain, trim), icon, colour, inserts, bus sends,
and main sends.

**App → Wing console (immediate OSC SET)**
Every fader drag, mute tap, pan move, or parameter change in the browser
sends an OSC SET message directly to the Wing via UDP. The Wing then
echoes the change back via `/*S`, which keeps all other connected clients
(browsers, Wing Edit, hardware surface) in sync automatically.

**Startup bulk query**
On first Wing connection the backend sends GET requests for every parameter
across all 40 channels, 8 aux, 16 buses, 4 mains, 8 matrix, and 16 DCAs —
roughly 3,500 queries sent in batches of 10 with 20 ms gaps to avoid
flooding. Replies arrive via the same OSC dispatcher and populate the full
mixer state before the first browser client connects.

## Wing OSC Protocol (V3.1.0)

|               | X32 (wrong)      | Wing (correct)     |
|---------------|------------------|--------------------|
| OSC port      | 2222             | **2223** (fixed)       |
| Channel fader | /ch/01/mix/fader | /ch/1/fdr          |
| Channel mute  | /ch/01/mix/on    | /ch/1/mute         |
| Mute value    | 1=muted          | **0=unmuted, 1=muted** |
| Master fader  | /lr/mix/fader    | /main/1/fdr        |
| Solo          | /ch/1/solo       | /ch/1/$solo        |
| Subscription  | /xinfo           | `/*S` every 8 s      |

### Fader value encoding

Wing encodes fader values differently depending on context:

- **GET reply** (`,sff`): `args = (label_str, raw_0_to_1, dB_value)` — use `args[1]`
- `/*S` **push** (`,f`): `args = (dB_value,)` — convert with piecewise formula:

```
dB < -3   → raw = 0.675 × (1 + (dB + 3) / 57)
-3…+4 dB  → raw = 0.75 + dB × 0.025
+4…+10 dB → raw = 0.85 + (dB − 4) × (0.9233 − 0.85) / 6
```

Verified data points from V3.1.0 docs:
`0.675@-3dB · 0.750@0dB · 0.850@+4dB · 0.923@+10dB`

### OSC Command Reference

**Channels (1–40) / Aux (1–8)**

| Path                    | Type | Range       | Description             |
|-------------------------|------|-------------|-------------------------|
| /ch/{n}/fdr             | F    | \-144..10 dB | Fader (raw 0–1 on wire) |
| /ch/{n}/mute            | I    | 0..1        | Mute (0=on, 1=muted)    |
| /ch/{n}/pan             | F    | \-100..100   | Pan                     |
| /ch/{n}/$solo           | I    | 0..1        | Solo                    |
| /ch/{n}/name            | S    | 16 chars    | Name                    |
| /ch/{n}/eq/on           | I    | 0..1        | EQ enable               |
| /ch/{n}/eq/{1-4}g       | F    | \-15..15 dB  | EQ band gain            |
| /ch/{n}/eq/{1-4}f       | F    | 20–20000 Hz | EQ band frequency       |
| /ch/{n}/dyn/on          | I    | 0..1        | Compressor enable       |
| /ch/{n}/dyn/thr         | F    | \-60..0 dB   | Compressor threshold    |
| /ch/{n}/dyn/ratio       | S    | 1.1..100    | Compressor ratio        |
| /ch/{n}/dyn/att         | F    | 0..200 ms   | Attack                  |
| /ch/{n}/dyn/hld         | F    | 0..2000 ms  | Hold                    |
| /ch/{n}/dyn/rel         | F    | 4..3000 ms  | Release                 |
| /ch/{n}/gate/on         | I    | 0..1        | Gate enable             |
| /ch/{n}/gate/thr        | F    | \-80..0 dB   | Gate threshold          |
| /ch/{n}/gate/range      | F    | 3..60 dB    | Gate range              |
| /ch/{n}/send/{1-16}/lvl | F    | \-144..10 dB | Bus send level          |
| /ch/{n}/send/{1-16}/on  | I    | 0..1        | Bus send on/off         |

**Buses (1–16) / Mains (1–4) / Matrix (1–8)**

| Path          | Type | Description                      |
|---------------|------|----------------------------------|
| /bus/{n}/fdr  | F    | Fader                            |
| /bus/{n}/mute | I    | Mute                             |
| /bus/{n}/pan  | F    | Pan                              |
| /main/{n}/fdr | F    | Main fader (main 1 = L/R stereo) |
| /mtx/{n}/fdr  | F    | Matrix fader                     |

**DCAs (1–16) / Mute Groups (1–8)**

| Path           | Type | Description |
|----------------|------|-------------|
| /dca/{n}/fdr   | F    | DCA fader   |
| /dca/{n}/mute  | I    | DCA mute    |
| /mgrp/{n}/mute | I    | Mute group  |

---

## Hardware VU Meters

Meter data uses the Wing **native binary TCP protocol** (port 2222, Channel 3):

1. Opens TCP connection to Wing port 2222
2. Sends meter subscription packet for all strip types
3. Listens on UDP port 2225 for Wing meter pushes (~50 ms cadence)
4. Parses 8 × int16 words per strip (in/out L/R, gate key/gain, dyn key/gain)
5. Converts to 0.0–1.0 and broadcasts to browsers via WebSocket
6. Renews subscription every 4 seconds

Each strip shows left/right VU bars (post-fader output), **G** indicator
(gate active), and **D** indicator (dynamics active).

---

## Audio Recording

Wing USB audio registers as an ALSA device. The container uses `privileged: true`
and an `entrypoint.sh` that detects `/dev/snd` at startup automatically.
For Proxmox LXC installations, first follow the
[Proxmox USB audio setup guide](PROXMOX-INSTALLATION.md).

The setup wizard detects the Wing's network clock rate in the Recording step.
Changing it warns that the console clock will change when **Close** applies
the settings; the wizard verifies the change before saving the recording
rate. Rate changes are blocked while recording or when the Wing uses an
external clock. If detection fails, the existing rate is left unchanged.

```bash
# Connect Wing USB cable, then:
docker compose restart ctrlbridge
```

Recordings are saved as timestamped WAV files in the Docker-managed
`recordings` volume. Configuration in `.env`:

```ini
SAMPLE_RATE=48000      # 44100 or 48000
BIT_DEPTH=24           # USB audio interface: 24-bit
RECORD_CHANNELS=48     # USB audio interface: 1–48
```

---

## REST API

| Method | Endpoint               | Description                         |
|--------|------------------------|-------------------------------------|
| GET    | /api/status            | Server + Wing connection status     |
| GET    | /api/mixer             | Full mixer state snapshot           |
| POST   | /api/osc               | Send a raw OSC message to the Wing  |
| GET    | /api/recordings        | List recorded WAV files             |
| GET    | /api/recordings/{file} | Download a recording                |
| DELETE | /api/recordings/{file} | Delete a recording                  |
| GET    | /api/audio-devices     | List available audio devices        |
| GET    | /api/setup/detect      | Environment detection               |
| POST   | /api/setup/test-osc    | Test Wing OSC connectivity          |
| POST   | /api/setup/apply       | Apply configuration (live)          |
| POST   | /api/setup/restart     | Restart container via Docker socket |

---

## WebSocket Protocol

Connect to `ws://localhost:8000/ws`

### Browser → Server

```json
{ "type": "fader",        "strip": "ch",  "ch": 1, "value": 0.75 }
{ "type": "mute_toggle",  "strip": "ch",  "ch": 1 }
{ "type": "pan",          "strip": "bus", "ch": 3, "value": -0.5  }
{ "type": "osc",          "path": "/ch/1/eq/on", "value": 1 }
{ "type": "record_start", "channels": [1,2,3,4] }
{ "type": "record_stop" }
```

Strip types: `ch` `aux` `bus` `main` `mtx` `dca` `mgrp`

### Server → Browser

```json
{ "type": "snapshot",     "mixer": { "channels": {}, "buses": {}, ... } }
{ "type": "wing_status",  "connected": true, "wing_ip": "192.168.1.x" }
{ "type": "fader",        "strip": "ch", "ch": "1", "value": 0.75 }
{ "type": "mute",         "strip": "ch", "ch": "1", "value": true  }
{ "type": "name",         "strip": "ch", "ch": "1", "value": "KICK" }
{ "type": "eq_band",      "strip": "ch", "ch": "1", "band": 2, "attr": "g", "value": 3.0 }
{ "type": "meters",       "levels": { "ch-1": 0.72, "ch-1-gate": 1 } }
{ "type": "record_status","status": "recording", "file": "session_....wav" }
```

---

## Project Structure

```
ctrlbridge/
├── backend/
│   ├── main.py              FastAPI, OSC bridge, binary meter engine, recording
│   ├── setup.py             Setup wizard: env detection, OSC probe, config apply
│   └── requirements.txt
├── frontend/
│   └── static/
│       ├── index.html       HTML structure (728 lines)
│       ├── css/
│       │   ├── main.css     Mixer UI, strips, meters, panels, channel settings
│       │   └── wizard.css   Setup wizard overlay
│       └── js/
│           ├── state.js     Shared state, LAYERS config, constants
│           ├── strips.js    Mixer model init, layer nav, strip rendering
│           ├── meters.js    Meter animation, EQ canvas helpers
│           ├── faders.js    Fader/knob drag, touch, mute/solo/rec
│           ├── detail.js    Channel selection, detail panel
│           ├── recording.js Recording transport, waveform, param updaters
│           ├── views.js     View switching, all view builders, theme toggle
│           ├── osc.js       WebSocket, OSC, Wing status, message handler, init
│           ├── wizard.js    Setup wizard
│           └── ch-settings.js  Channel settings panel (all 9 sections)
├── entrypoint.sh            Runtime audio device detection
├── Dockerfile               Multi-stage build (static Docker CLI binary)
├── docker-compose.yml
├── .env.example
├── .npmrc                   Suppresses spurious npm warnings during build
├── CHANGELOG.md
└── README.md
├── CHANGELOG.md
└── README.md
```

---

## Troubleshooting

**"Wing did not respond to OSC"**
→ SETUP → Network on Wing → enable OSC Remote Control
→ Wing OSC port is always 2223 — confirm in `.env`
→ Firewall: `sudo ufw allow 2223/udp && sudo ufw allow 2224/udp`

**Faders on physical Wing don't immediately appear in browser**
→ Confirm TCP port 2222 is open: `sudo ufw allow 2222/tcp`
→ Check backend logs: `docker compose logs ctrlbridge | grep NRP`

- Should see `[NRP] Hash table built: 79 fader paths mapped from dump` within 2 seconds
- If missing, Wing is not sending initial state dump — restart Wing or docker-remote container → Move a fader on Wing hardware — value should appear in browser within 100 ms → Verify the fader's hash was learned by checking logs for successful dispatch:
- `[NRP] Dumping fader learning...` (initial capture phase)
- `[NRP] Hash table built: N fader paths...` (assignment phase)

**VU meters not showing**
→ Meter data uses TCP port 2222: `sudo ufw allow 2222/tcp`
→ Check logs: `docker compose logs ctrlbridge | grep -i meter`

**No audio recording**
→ Connect Wing USB, then `docker compose restart ctrlbridge`
→ Check logs for `[entrypoint] /dev/snd detected`
→ WSL1 and macOS Docker Desktop do not expose USB audio devices

**Testing Parameter Sync (All Strip Types)**
After rebuilding with v2.4.1+, verify the fix works:

1. Watch backend logs: `docker compose logs -f ctrlbridge | grep "\[NRP\]"`
2. On Wing console, move any fader (Channel 1, Aux 1, Bus 1, Main 1, etc.)
3. Value should appear in browser within 100 ms
4. Repeat for at least 3 different faders to confirm all strip types work
5. Expected log pattern:

   ```
   [NRP] Hash table built: 79 fader paths mapped from dump
   [NRP] route_osc(/ch/1/fdr, -3.5)       ← when Ch 1 fader moves
   [NRP] route_osc(/main/1/fdr, 0.0)      ← when Main L fader moves
   ```

**Port 8000 in use**
→ `docker run`: change `-p 8000:8000` to `-p 8080:8000`; Compose: edit `ports:` in your compose file
(or any free port)

If you started CtrlBridge with `docker run` or the release compose file, use
`docker logs ctrlbridge` in place of `docker compose logs ctrlbridge` above.

---

## License

CtrlBridge is licensed under the [GNU Affero General Public License v3.0](LICENSE).
If you modify it and run it as a network service, you must make your modified
source available to that service's users.