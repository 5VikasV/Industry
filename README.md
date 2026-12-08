# FIELDWORK · Machine condition monitoring

An Industry 4.0 assignment implementation with a React dashboard, MQTT device communication, local fault protection, SQLite history and HTTPS logging to ThingSpeak.

**Submission status (8 December 2026): the software paths are implemented, but the physical project is not yet fully verified.** The supplied video shows an UNO/ESP prototype and a localhost dashboard receiving changing readings. It also shows **ThingSpeak: Not set up**. The sketches actually flashed on those boards are unavailable; the repository firmware targets a single NodeMCU. Do not claim they are the same implementation without obtaining and comparing the sketches.

See [the evidence assessment and MQTT/HTTP answer](docs/submission.md), [timestamped video review](docs/video-review.md), and [physical demonstration checklist](docs/report.md).

## Three explicit data sources

| Source | What runs | What it proves |
|---|---|---|
| Local MQTT backend | Laptop Node.js service, MQTT broker, SQLite; physical NodeMCU **or** a separately labelled MQTT simulator | Device communication only when configured in hardware mode with actual matching firmware; simulator tests are software evidence |
| ThingSpeak cloud records | Vercel static frontend plus `api/cloud.js`, polling every 20 seconds | Stored channel samples with original timestamps; **read-only**, no live relay control |
| Browser demo | An explicitly selected browser-only model with separate browser storage | Interface/model behaviour only; no MQTT, hardware or cloud connection |

Localhost defaults to the local backend; public hosts default to cloud records. Use the Data source selector or `?source=local`, `?source=cloud`, `?source=demo`. There is **no silent simulator fallback** when hardware/cloud is unavailable. Simulator and hardware MQTT topics (`machine/sim-01/` vs `machine/01/`) and database records are separate.

## Run the complete local dashboard

Use Node.js **24 or newer**:

```bash
npm ci
npm run dev
```

Open **http://localhost:5173**. The API/WebSocket service runs at `127.0.0.1:3001`; Vite proxies it during development. The backend starts an authenticated local MQTT broker, so a separate Mosquitto installation is unnecessary.

The default `DEVICE_MODE=simulator` uses a software MQTT client. Start the model, inject a fault, restore Normal, reset, and start separately. Its data must never be presented as physical measurements.

For the built app and local backend together:

```bash
npm run build
npm start
```

Open **http://localhost:3001**. Stop the development server first to release port 3001. SQLite readings/events are stored in `data/industry.sqlite` for seven days. Export data for longer storage. Fonts and graphics are bundled locally.

## Physical hardware

1. Obtain both sketches used in the UNO/ESP video, identify the sensors/pins and relay wiring, and reconcile their protocol with [the repository protocol](docs/protocol.md). Uploading the single-NodeMCU reference firmware onto an unidentified UNO/ESP circuit is not a valid substitute.
2. If building the documented **single NodeMCU** variant, follow [the wiring/calibration guide](docs/hardware.md). Motor and relay use an independent 5V supply; NodeMCU uses USB. Confirm the A0 voltage divider for the actual board and verify relay OFF on boot/reset.
3. Copy `firmware/include/config.example.h` to `firmware/include/fieldwork_config.h`; set 2.4GHz Wi-Fi credentials, laptop LAN IP and MQTT credentials. Credentials stay untracked. The documented relay uses D5 through an NPN interface; HIGH energizes the active-low module.
4. Build the reference firmware with PlatformIO:

   ```bash
   npm run firmware:build
   pio run -d firmware -t upload
   pio device monitor -d firmware
   ```

   The build runner uses a local `.venv/bin/pio` if available, otherwise `pio` on PATH. PlatformIO can be installed with `python -m pip install platformio==6.2.0`. Compilation does not upload or control hardware.
5. Copy `.env.example` to `.env`, select `DEVICE_MODE=hardware`, and restart. The NodeMCU must reach the laptop MQTT port 1883; use a LAN without client isolation. Default demonstration credentials are `machine` / `local-demo-change-me`; change both backend and firmware together.

The reference firmware samples locally, latches faults, and stays OFF after boot/reset. Wi-Fi loss does not itself stop a healthy motor; local fault detection continues. Reset never starts the motor. Threshold updates require a stopped motor to keep flash writes out of active monitoring and persist across reboot. Initial 1.2A / 0.35g limits require actual calibration. Reported motor state means the relay **command**, not measured motor speed or contact feedback.

## Complete the required ThingSpeak logging

Cloud logging is **required by the assignment**. Having upload code is not evidence of a successful upload. As of this review, no real channel/key has been supplied and no real upload has been verified.

Create a free noncommercial [ThingSpeak](https://thingspeak.mathworks.com/) channel with eight enabled fields:

| Field | Value |
|---|---|
| 1 | Current A |
| 2 | Vibration RMS g |
| 3 | Fault active 0/1 |
| 4 | Motor relay command 0/1 |
| 5 | Controller uptime seconds |
| 6 | Accepted current threshold A |
| 7 | Accepted vibration threshold g |
| 8 | Telemetry sequence |

For the **laptop backend**, put the channel's Write API Key and nonsecret channel ID in `.env`:

```env
DEVICE_MODE=hardware
THINGSPEAK_CHANNEL_ID=your_numeric_channel_id
THINGSPEAK_WRITE_KEY=your_channel_write_key
```

With actual fresh hardware MQTT readings, the backend posts to `https://api.thingspeak.com/update.json` every 20 seconds. It records positive entry/channel IDs and the server timestamp from valid receipts in SQLite and a `cloud_upload` event. It rejects `0`, invalid receipts and channel mismatches; it never uploads simulator data. The retry interval is persisted across backend restarts. Do not add keys to Git or screenshots.

For the **hosted reader**, set these in Vercel project environment variables and redeploy:

```env
THINGSPEAK_CHANNEL_ID=your_numeric_channel_id
THINGSPEAK_READ_KEY=your_private_channel_read_key
```

A public channel needs no read key. The hosted reader never needs the Write API Key. Never prefix secret keys with `VITE_` because that exposes them in the browser bundle.

Verify real delivery by comparing local `cloud_upload` entry IDs with the actual ThingSpeak records. `npm run check:cloud` reads the configured channel without uploading invented test values; add `THINGSPEAK_READ_KEY` to the local `.env` too if checking a private channel. Current source metadata is uploader-declared provenance, not cryptographic proof of sensor origin. Old samples keep their real date and are marked historical; unknown values stay unknown.

ThingSpeak allows free noncommercial use with at least 15 seconds between updates; this project uses 20 seconds. [Official limits](https://www.mathworks.com/help/thingspeak/channel-control.html).

## Deploy the public website

Vercel builds the frontend using `npm run build` and also deploys **`api/cloud.js`** as a function; `vercel.json` supplies the configuration. Do not upload only `dist/` and expect the device backend to be present.

The old deployment's `/api/state` returned HTTP404 because the Vite assets were hosted but the separate laptop Express/MQTT/SQLite process was absent. Vite's proxy exists only in development. The hosted source now uses `/api/cloud`, with no nonexistent `/api/state` polling or WebSocket retries. Missing configuration is shown as missing configuration, not as simulated live hardware.

The local TCP MQTT broker, SQLite files and background uploader remain on the laptop. The hosted cloud viewer is not an internet motor-control service. The full remote-control flow is available through the local backend. Implementing public motor control would additionally need a reachable persistent authenticated command bridge/broker.

After deployment:

```bash
npm run check:deployment -- https://industry-six-sigma.vercel.app
```

Preview this hosted architecture locally with `npm run build && npm run preview:hosted`, then open **http://localhost:4173/?source=cloud**. This preview runs no MQTT broker or database.

## Verify the software and reference firmware

```bash
npm test
npm run build
npm run test:browser
npm run test:hosted
```

Browser tests use Chromium; run `npx playwright install chromium` if needed, or set `PLAYWRIGHT_CHROMIUM_PATH` to an existing compatible Chromium. The local browser suite runs on an isolated MQTT/SQLite backend. The hosted suite runs the built frontend plus cloud function **without the device backend**, testing the deployment topology that previously failed. Cloud fixtures are tests, not shipped evidence.

Portable protection-rule check:

```bash
g++ -std=c++17 -Wall -Wextra -Werror -Ifirmware/include firmware/test/protection_test.cpp -o /tmp/industry-protection-test
/tmp/industry-protection-test
```

The GitHub workflow runs software/browser checks and a separate full ESP8266 build. A workflow file alone does not mean CI passed; inspect the actual run. Local full compilation remains unverified because PlatformIO's platform archive download fails before compilation. Native C++ rule tests cannot establish ESP8266 timing or electrical behaviour.

This low-voltage classroom prototype needs actual calibration, physical fault/offline testing, matching flashed source, and real cloud receipts before it can be described as fully validated. [Hardware and course resources](docs/resources.md).
