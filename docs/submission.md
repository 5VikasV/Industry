# Submission notes: what is implemented and what is demonstrated

Status recorded on **8 December 2026**. Adapt the wording below only after collecting the missing evidence. The [video review](video-review.md) separates observations in the supplied recording from claims that need another demonstration.

## A short answer you can use

Our repository implements a machine condition-monitoring system with an ESP8266 NodeMCU, an MPU6050, an ACS712 and a relay. The local website communicates with a laptop backend, which exchanges MQTT readings and commands with the controller and stores history in SQLite. The source firmware makes the shutdown decision locally. The software also has a labelled simulator for development and demonstration.

The supplied recording shows the assembled prototype and changing readings on a localhost dashboard from approximately **1:46**. It does not yet establish that the exact repository firmware is flashed, that both physical fault conditions open the relay, or that shutdown still works with Wi-Fi disconnected. An Arduino Uno is also visible alongside an ESP board; the purpose and firmware of each board must be confirmed. **ThingSpeak cloud logging has not been completed: no channel or API key has been configured, and the recording shows “Not set up”.** We should present the project as a working software implementation with a partially evidenced hardware integration, with the remaining checks listed below.

## Which protocol do we use: MQTT or HTTPS?

The repository uses both, for different connections:

| Connection | Protocol and behavior in this source |
|---|---|
| NodeMCU → laptop backend | MQTT telemetry on `machine/01/telemetry`, approximately once per second, QoS 0, not retained |
| Controller status → backend | Retained MQTT `machine/01/state`, with a retained offline last will; retained state alone does not prove fresh readings |
| Controller events → backend | MQTT `machine/01/events`, QoS 1 in physical firmware; event IDs allow duplicate suppression |
| Website → backend | HTTP requests for history/settings/commands, plus WebSocket updates at `/ws`; local HTTP/WS is not the same connection as MQTT |
| Backend → controller | Nonretained MQTT `machine/01/control`, QoS 0, a clean session and a five-second command expiry; completion requires the device's application acknowledgement |
| Backend → ThingSpeak | HTTPS `POST https://api.thingspeak.com/update.json`, no faster than once every 20 seconds, only for fresh hardware readings and with a configured write key |
| Hosted website → ThingSpeak | A read-only server-side cloud feed request, polled every 20 seconds; this view cannot start, stop or reset the physical motor |

The local simulator uses the separate `machine/sim-01/` namespace. A browser-only demo is labelled separately and does not prove MQTT delivery, connected hardware or cloud logging. The hosted view requires a channel and appropriate read access before it can show cloud measurements.

For a viva, a concise answer is: **“The implemented local device link uses MQTT; the browser uses HTTP/WebSocket to the backend, and the backend uses HTTPS for periodic ThingSpeak logging. We still need to confirm the code currently flashed on our physical boards and demonstrate a real cloud upload.”**

MQTT QoS 0 permits message loss; QoS 1 can deliver duplicates. Neither provides a fixed delivery deadline, and an MQTT delivery acknowledgement is different from confirmation that a relay command was executed. Network telemetry here is live monitoring with variable delay, not deterministic real-time protection. See the [OASIS MQTT 3.1.1 specification](https://docs.oasis-open.org/mqtt/mqtt/v3.1.1/os/mqtt-v3.1.1-os.html).

## Advantages and limitations in this implementation

**MQTT** provides a lightweight, persistent publish/subscribe connection. The controller publishes readings once and the broker routes them to interested clients; separate topics carry controls, acknowledgements and faults. This avoids repeated polling for the one-second local telemetry stream and keeps device/backend implementations decoupled. Its limitations are the broker and network dependency, possible lost or duplicated messages according to QoS, and no guaranteed delivery deadline. Expiring commands, fresh-reading checks and application acknowledgements reduce ambiguity, but do not replace a physical relay/speed sensor or local protection.

**HTTPS** fits ThingSpeak's request/response API and periodic cloud storage. TLS protects the write key and readings in transit, and the returned channel/entry ID makes accepted delivery observable. The upload path can fail without interrupting the NodeMCU's local sampling. Its limitations are request/TLS overhead, dependence on internet, service errors and the free-tier update limit. Twenty-second samples can miss short transients, so cloud charts cannot reconstruct every local fault or replace the local event log. The public viewer polls those records; that polling is not MQTT or a safety control loop.

The deliberate combination is therefore **MQTT for frequent device messages and control, HTTPS for slower archival logging, and local firmware for shutdown**. Currently the real cloud step remains incomplete until the channel/key is configured and hardware uploads receive valid receipts.

## Why is the shutdown local?

The source firmware samples on a nominal **10 ms schedule (100 Hz)**, estimates vibration RMS over **20 samples**, filters current, and trips after **five consecutive filtered readings** cross a threshold. It opens the relay before logging or publishing the fault. These settings do **not** establish a measured 50 ms shutdown time: filtering, scheduling and the physical relay add delay that must be measured.

A disconnected browser, broker, laptop or Wi-Fi link cannot be relied on to deliver a shutdown command. While the controller and sensors stay powered, the source firmware continues local monitoring during a network outage. Faults latch; reset clears the latch only when permitted and does not restart the motor. This behavior is implemented in the repository but still needs to be shown on the actual flashed hardware.

## What remains before claiming the six tasks are complete?

| Requirement | Current evidence | Evidence still needed |
|---|---|---|
| Sensors and independent motor/relay power | Interface and wiring source exists; assembled hardware appears in video | Identify both boards and flashed sketches; inspect separate supplies, shared signal ground, safe A0 divider, sensor mounting and default-off relay |
| Periodic MQTT readings | MQTT publisher/backend implemented and exercised with software clients; dashboard values change in video | Capture actual physical-device topic payloads alongside matching serial output; establish the recording's transport and data source |
| Local fault shutdown | Controller logic and portable rules implemented; simulator tests exercise faults | Show physical current and vibration trips, actual relay/motor response, a latched fault, and an offline trip |
| MQTT reset and runtime thresholds | Command/acknowledgement flow, stopped-motor threshold saving and persistence implemented; software-tested | Show the physical device acknowledgement, accepted limits after reboot, reset without restart, and rejection when unsafe |
| Cloud HTTP logging | HTTPS uploader and response validation implemented; automated tests use mocked cloud responses | Create/configure the channel and key; capture a positive ThingSpeak entry ID and matching channel record from real hardware |
| Live dashboard, fault status and event history | Website/backend implemented; local software tests; localhost readings shown in video | Show physical faults in the timeline and export actual hardware readings; configure cloud read access for the hosted view |

## Finish the cloud setup and collect proof

Create a ThingSpeak channel with these fields, and set the backend write key as described in the [README](../README.md). Keep write and private read keys out of screenshots, videos, commits and exported evidence.

| Field | Meaning |
|---|---|
| `field1` | Current, A |
| `field2` | Vibration, RMS g |
| `field3` | Fault active, 0 or 1 |
| `field4` | Motor running command, 0 or 1; not measured shaft speed |
| `field5` | Controller uptime, seconds |
| `field6` | Accepted current threshold, A |
| `field7` | Accepted vibration threshold, RMS g |
| `field8` | Telemetry sequence number |

The upload `status` is JSON identifying `schema: "fieldwork-v1"`, `source: "hardware-mqtt"`, the fault reason and `observedAt`. Simulator records must not be uploaded as hardware data. A successful HTTP request alone is insufficient: this uploader validates the JSON response's positive `entry_id`, positive `channel_id` and `created_at`, and checks the channel against the configured ID when supplied. The plain-text update endpoint instead returns an entry ID on success or `0` on rejection. [ThingSpeak write API](https://www.mathworks.com/help/thingspeak/writedata.html)

After an accepted upload, the local backend persists `cloud.lastEntryId`, `cloud.channelId`, `cloud.lastUpload` and verification state, and logs a `cloud_upload` event with `entryId`, `channelId` and `acceptedAt`. Capture these with the matching actual channel row. These fields remain evidence of an implementation until a real request succeeds; automated mocks do not establish a real upload. The free channel update interval is at least 15 seconds; this project uses 20 seconds. [Rate limits and API keys](https://www.mathworks.com/help/thingspeak/channel-control.html)

Collect one continuous demonstration, or clearly labelled clips, with:

1. The board identities, wiring, power sources, firmware revision and serial boot/calibration messages visible. Confirm who controls the relay and where the threshold decision executes.
2. Real MQTT telemetry, a unique command ID and its matching device acknowledgement. Show the actual current/vibration values and accepted thresholds.
3. Each physical fault stopping the motor, followed by a reset that leaves it stopped and a separate start command.
4. Wi-Fi disconnected **before** producing a fault; show the physical shutdown without a remote command, then reconnect and show the buffered event.
5. At least two accepted cloud entries at the intended interval, with matching local hardware data and actual positive entry IDs.
6. A hardware-mode CSV export, fault/event screenshots and measured calibration/shutdown results. Attach original measurements rather than reconstructed or simulated readings.

Use the [report checklist](report.md) to record observations and dates. Until these checks are complete, describe physical protection and cloud logging as **implemented but not yet validated on the demonstrated hardware**.
