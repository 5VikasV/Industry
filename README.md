# Fieldwork · Machine condition monitoring

A local machine control room for the NodeMCU / MPU6050 / ACS712 assignment. The project includes a React website, a Node backend, persistent SQLite history, MQTT communication, an interactive simulator, ThingSpeak forwarding, and ESP8266 firmware.

The simulator makes the complete website usable before you buy parts. Its readings are labelled simulated. Simulation uses separate `machine/sim-01/` MQTT topics and separate database records; physical firmware uses `machine/01/`. Real motor protection belongs to the NodeMCU and continues when the browser, backend, broker or Wi-Fi disconnects.

## Run on your laptop

Install **Node.js 24 or newer** (this project uses built-in SQLite), then run:

```bash
npm install
npm run dev
```

Open **http://localhost:5173**. The API runs on `127.0.0.1:3001`; the development server proxies API and WebSocket requests. A local MQTT broker starts with the backend. You do not need a Raspberry Pi, cloud host or separate broker installation.

Start the simulated motor, inject a vibration or current fault, observe the shutdown, return the simulated condition to normal, and reset the fault. Reset leaves the motor stopped. A new motor-start command is required.

For a production build served entirely by the local backend:

```bash
npm run build
npm start
```

Open **http://localhost:3001**. Stop the development server before starting production if port 3001 is still in use.

## Configuration

Copy `.env.example` to `.env` when you need to change the defaults. The default mode is `simulator`. Change `DEVICE_MODE=hardware` to connect the physical NodeMCU. Restart the backend after changing environment settings.

The broker's default username/password are `machine` / `local-demo-change-me`. Set your own values in `.env` and the firmware config before using the physical controller. These local demonstration defaults are not internet hosting credentials. Keep the website bound to localhost and do not forward the MQTT port to the internet.

SQLite data is saved to `data/industry.sqlite` unless `DB_PATH` is changed. Historical data and events remain after backend restarts; no reading is invented for a disconnected period.

## Connect the hardware

1. Follow [the complete wiring and calibration guide](docs/hardware.md). Verify the actual NodeMCU A0 input range before connecting ACS712 output.
2. Copy `firmware/include/config.example.h` to `firmware/include/config.h` and fill in your Wi-Fi details, laptop LAN IPv4 address, and MQTT credentials. The ESP8266 needs **2.4GHz Wi-Fi**.
3. Install [PlatformIO](https://platformio.org/install), then build and upload from the project root:

   ```bash
   pio run -d firmware
   pio run -d firmware -t upload
   pio device monitor -d firmware
   ```

4. Set `DEVICE_MODE=hardware` in `.env`, start the backend, and allow the NodeMCU's LAN address to reach TCP port 1883 through your laptop firewall. A phone hotspot may isolate clients; use a router or hotspot that permits communication between devices.
5. Keep the motor disconnected while verifying relay startup behavior and current-sensor calibration. Reconnect motor power only after the relay remains off throughout boot/reset.

The controller synchronizes its command-expiry clock with the laptop over a nonce-based MQTT exchange, so local operation does not require internet. It refuses start/reset/configuration commands until its clock is synchronized; stop remains available. Reconnecting never restarts the motor.

Thresholds are changed at runtime while the motor is **stopped**. This keeps flash writes out of the active monitoring path. Accepted limits persist in NodeMCU flash; the simulator persists its own settings in SQLite. The two ranges are current **0.05–5A** and vibration **0.01–4g RMS**. Calibrate limits for your actual motor; the initial 1.2A / 0.35g values are demonstration defaults.

## Optional ThingSpeak cloud channel

Create a free noncommercial [ThingSpeak](https://thingspeak.mathworks.com/) channel. Enable `field1` current (A), `field2` vibration (RMS g), `field3` fault active (0/1), and `field4` motor running (0/1). Put its write key in `.env` as `THINGSPEAK_WRITE_KEY` and restart the backend.

The backend forwards fresh **hardware** readings over HTTPS every 20 seconds; simulated data is never uploaded. Uploads require internet and the laptop backend to be running. Protection on the NodeMCU is independent of both. The free channel limit is one update per 15 seconds: [official limits](https://www.mathworks.com/help/thingspeak/channel-control.html).

## Verification and assignment submission

```bash
npm test
npm run build
npm run test:browser
```

The browser suite uses Chromium. If no cached browser is available, run `npx playwright install chromium` first. Set `PLAYWRIGHT_CHROMIUM_PATH` to use an existing compatible Chromium installation. To verify the built application instead of the development server, run `npm run test:browser -- --config=playwright.production.config.ts` after building. Tests use an isolated temporary database and simulator broker port 1886.

The interface bundles its fonts and graphics locally, so it needs no external font or image service after installation. Reading and event history is retained for seven days; export CSV for longer storage.

The portable protection rules used by the firmware also have a native C++ check (requires `g++`):

```bash
g++ -std=c++17 -Wall -Wextra -Werror -Ifirmware/include firmware/test/protection_test.cpp -o /tmp/industry-protection-test
/tmp/industry-protection-test
```

See [the assignment report and demonstration checklist](docs/report.md) for the six task mappings, acceptance scenarios, and the Wi-Fi-loss explanation. [Protocol documentation](docs/protocol.md) describes device messages and acknowledgements. [Budget hardware and course resources](docs/resources.md) includes the shopping list and free learning links.

Verified during development: production website build, eight backend integration tests, five browser scenarios against both development and production servers, and the portable C++ protection-rule test. Browser scenarios cover motor controls, separate fault reset/start, thresholds, CSV/history/events, responsive layout, current/sensor faults, and offline shutdown with buffered events.

No physical motor or sensors were available during development. PlatformIO was installed locally, but the ESP8266 platform/toolchain download failed at the registry; full firmware compilation remains unverified. Complete compilation and physical validation with the toolchain and hardware before treating the circuit as verified. This low-voltage classroom prototype is a threshold-monitoring demonstration, not an industrial safety controller.
