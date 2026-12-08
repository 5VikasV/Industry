# Assignment report and demonstration guide

## Project objective

The intended system monitors a miniature DC motor using an MPU6050 accelerometer and ACS712 current sensor. The repository's ESP8266 NodeMCU firmware implements local threshold-based fault detection and relay shutdown. A custom local website provides readings, controls and persistent event history; a laptop backend implements periodic ThingSpeak forwarding.

**Evidence status, 8 December 2026:** the supplied video shows assembled hardware, including an Uno and an ESP board, and changing localhost dashboard readings from approximately 1:46. The exact flashed code and role of each board are not confirmed. Physical fault shutdown and protection during Wi-Fi loss have not been demonstrated. The user has no ThingSpeak channel/key configured; the video shows cloud status “Not set up”. Do not mark the entire project or cloud requirement complete. See the [video review](video-review.md) and [submission notes](submission.md).

## Mapping to the six assignment tasks

| Assignment task | Implemented in repository | Evidence and remaining work |
|---|---|---|
| Interface sensors, independently power motor and relay | MPU6050 I²C, ACS712 A0 divider, separate 5V motor/relay supply and USB-powered NodeMCU wiring documented | Hardware appears in video; board roles, flashed sketches, independent rails, ADC voltage and calibration still need confirmation |
| Publish regular readings over MQTT | Approximately 1 Hz nonretained telemetry on `machine/01/telemetry`; nominal 100Hz local sampling | MQTT software-client tests pass; changing localhost values in video do not alone prove actual device MQTT publishing |
| Detect faults and shut down locally | Filtered thresholds, relay-off before network/log work, latched faults | Source/portable rules and simulator tested; physical current/vibration and offline trips still need demonstration |
| Control topic for reset and runtime thresholds | Expiring nonretained `machine/01/control`, device acknowledgements, persisted limits, separate reset/start | Software-tested; physical device acknowledgement, persistence and safe reset behavior still need verification |
| Forward periodic readings to cloud by HTTP | Backend HTTPS uploader for fresh hardware readings, 20-second interval and returned entry-ID validation | Cloud response tests are mocked; no real channel/key configured and no accepted cloud entry demonstrated |
| Dashboard with live readings, fault status and event history | React local control room, WebSocket updates, SQLite, CSV; hosted read-only cloud view and separate explicit demo | Local readings shown; physical fault history/exports and configured hosted cloud feed still need evidence |

Threshold updates require the motor to be stopped so flash writes cannot delay active monitoring. This is a runtime setting change and does not require reflashing firmware.

## Why shutdown must execute on the NodeMCU

The dashboard communicates over a network. A closed browser, laptop failure, Wi-Fi disconnection or delayed network message could prevent a dashboard-only shutdown. The intended controller has direct sensor access and can open the relay without waiting for the dashboard, broker or cloud.

In the repository firmware, a Wi-Fi loss does not itself stop a healthy running motor. While NodeMCU and sensors remain powered, local protection continues, and an excessive reading or detected sensor failure stops the motor. Remote readings become stale, controls become unavailable, and cloud uploads pause. Reconnection preserves the motor/fault state without replaying a previous start command. NodeMCU reset or power loss should release the normally-open relay when the documented default-off hardware interface is correctly wired. These are implementation properties and expected circuit behavior; confirm them on the actual flashed prototype before reporting them as observed results.

The nominal 100Hz sensor schedule, 20-sample vibration RMS filter and five consecutive filtered threshold crossings do not guarantee a particular physical stopping time. Measure sensor-to-contact-opening delay; include filtering, scheduling and relay delay. MQTT and HTTPS provide no deterministic deadline for safety decisions.

## Communication and cloud evidence

The local browser uses HTTP/WebSocket to Express; the controller and backend use MQTT. Telemetry is QoS 0/nonretained, physical firmware events are QoS 1, and commands are QoS 0/nonretained with clean sessions, five-second expiry and application acknowledgements. Retained state is a last-known state, not proof of fresh readings. See [protocol.md](protocol.md) and the [OASIS MQTT specification](https://docs.oasis-open.org/mqtt/mqtt/v3.1.1/os/mqtt-v3.1.1-os.html).

The cloud path uses HTTPS POST to `/update.json` every 20 seconds. Its eight fields are current, vibration, fault-active flag, motor-running command flag, uptime, current limit, vibration limit and telemetry sequence; upload status identifies schema `fieldwork-v1` and source `hardware-mqtt`. A channel and write key are required. An accepted update needs a positive ThingSpeak entry ID, channel ID, accepted timestamp and a matching channel record. The backend persists the receipt and logs a `cloud_upload` event; a mock response, “configured” badge or HTTP status alone does not establish real cloud delivery. [ThingSpeak write API](https://www.mathworks.com/help/thingspeak/writedata.html), [rate limits](https://www.mathworks.com/help/thingspeak/channel-control.html).

The hosted website reads the cloud feed every 20 seconds and does not actuate the motor. Browser demo data is labelled separately. Neither the hosted demo nor software simulation replaces the local MQTT/hardware demonstration.

## Demonstration sequence

1. Explain the independent supplies and the normally-open relay wiring.
2. Boot with the motor stopped. Show calibration and live sensor values.
3. Start the motor and show normal current/vibration charts.
4. Trigger a controlled vibration condition. Show local motor shutdown, latched fault and dashboard event.
5. Return the condition to normal. Reset the fault; show that reset leaves the motor stopped. Start explicitly.
6. Stop, set current threshold between stopped baseline and normal running current, then start to demonstrate current shutdown without stalling the shaft.
7. Restore a normal limit, reset and restart. Disconnect Wi-Fi, produce a vibration condition, and show that the motor still stops without the dashboard connection.
8. Reconnect and show state recovery and buffered events. Up to 32 events are buffered in RAM; events can be lost if the controller loses power or the buffer overflows during the outage.
9. Show historical readings, timestamped events and CSV export.
10. With internet available, show ThingSpeak updates no faster than the configured 20-second interval.

## Acceptance checklist

Record real observations rather than marking hardware checks passed from a simulator.

| Check | Expected result | Physical result / notes |
|---|---|---|
| Identify boards and flashed code | Confirm NodeMCU/ESP role, Uno role if used, firmware revisions, relay owner and location of shutdown logic | Pending; exact flashed code currently unknown |
| Power-on / reset / USB removal | Relay deenergized, motor off | Pending |
| ACS712 output and A0 range | Output safely scaled; zero calibration plausible | Pending |
| Current versus multimeter | Calibrated agreement within the project's documented tolerance | Pending |
| MPU6050 mounting and readings | Mounted assembly produces clear vibration change | Pending |
| Current threshold crossing | Motor stops and fault stays latched | Pending |
| Vibration threshold crossing | Motor stops and fault stays latched | Pending |
| Detected sensor read failure | Motor stops with sensor fault | Pending |
| MPU6050 unplug/replug or power reset | Fault stays latched; restored sensor reinitializes before reset/start | Pending |
| Reset with healthy stopped machine | Fault clears; motor remains off | Pending |
| Reset while readings unsafe | Command rejected | Pending |
| Browser closed | Local protection remains active | Pending |
| Backend/broker stopped | Local protection remains active | Pending |
| Wi-Fi disconnected | Local fault still stops motor | Pending |
| Reconnection | No automatic restart or replayed command | Pending |
| Threshold persistence | Accepted limits survive controller reboot | Pending |
| Expired / retained command | Device rejects it | Pending |
| Cloud error / internet outage | Local protection unaffected | Pending |
| Actual cloud upload | Positive ThingSpeak entry ID, matching real channel row and timestamp, repeated at the configured interval | Not configured; no channel/key yet |
| Real hardware data export | Original hardware-mode CSV and matching fault/event evidence | Pending |
| Shutdown response time | Measure detection-to-contact-opening and explain filters | Pending |

Automated backend tests exercise the simulator, command handling, event/history persistence and network interfaces. Cloud unit/integration checks use mocked upstream responses. Build and browser checks verify software behavior. They do not establish the code flashed on either physical board, electrical behavior, calibrated sensor accuracy, ESP8266 timing or a real accepted ThingSpeak upload.

## Deliverables

- Source code for the website, backend and firmware.
- Wiring diagram/table and bill of materials in [hardware.md](hardware.md).
- Local run and upload instructions in [the README](../README.md).
- A completed demonstration video showing normal operation, both physical faults, separate reset/start, Wi-Fi-loss protection and accepted cloud updates; the supplied recording is partial evidence, as detailed in [video-review.md](video-review.md).
- This report with actual measured values, test observations, screenshots and conclusions added after hardware testing.
