# Assignment report and demonstration guide

## Project objective

Monitor a miniature DC motor using an MPU6050 accelerometer and ACS712 current sensor. The ESP8266 NodeMCU performs local threshold-based fault detection and disconnects motor power through a relay. A custom local website provides readings, controls and persistent event history; a laptop backend forwards periodic readings to ThingSpeak.

## Mapping to the six assignment tasks

| Assignment task | Implementation |
|---|---|
| Interface sensors, independently power motor and relay | MPU6050 over I²C; ACS712 through a board-appropriate A0 divider; external 5V motor/relay supply; NodeMCU powered separately by laptop USB |
| Publish regular readings over MQTT | Approximately one telemetry message per second on `machine/01/telemetry`; sensor sampling runs independently at a nominal 100Hz |
| Detect faults and shut down locally | Filtered current and vibration compared against thresholds on the controller; motor power disconnected before logging/network activity; faults latch |
| Control topic for reset and runtime thresholds | `machine/01/control`, expiring nonretained commands, device acknowledgements, saved limits, reset separated from start |
| Forward periodic readings to cloud by HTTP | Laptop backend sends fresh hardware readings to ThingSpeak via HTTPS every 20 seconds |
| Dashboard with live readings, fault status and event history | React control room, live WebSocket updates, graphs and threshold lines, connection status, event log, SQLite history and CSV export |

Threshold updates require the motor to be stopped so flash writes cannot delay active monitoring. This is a runtime setting change and does not require reflashing firmware.

## Why shutdown must execute on the NodeMCU

The dashboard communicates over a network. A closed browser, laptop failure, Wi-Fi disconnection or delayed network message could prevent a dashboard-only shutdown. The controller has direct sensor access and can open the relay without waiting for the dashboard, broker or cloud.

In this project, a Wi-Fi loss does not itself stop a healthy running motor. While NodeMCU and sensors remain powered, local protection continues, and an excessive reading or detected sensor failure stops the motor. Remote readings become stale, controls become unavailable, and cloud uploads pause. Reconnection preserves the actual motor/fault state and does not replay a previous start command. NodeMCU reset or power loss releases the normally-open relay, disconnecting the motor when the documented default-off hardware interface is correctly wired.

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
| Shutdown response time | Measure detection-to-contact-opening and explain filters | Pending |

Automated backend tests exercise the simulator, command handling, event/history persistence and network interfaces. Build and browser checks verify the website. They do not establish physical circuit behavior or ESP8266 firmware timing.

## Deliverables

- Source code for the website, backend and firmware.
- Wiring diagram/table and bill of materials in [hardware.md](hardware.md).
- Local run and upload instructions in [the README](../README.md).
- Short demonstration video showing normal operation, both faults, reset, Wi-Fi-loss protection and cloud updates.
- This report with actual measured values, test observations, screenshots and conclusions added after hardware testing.
