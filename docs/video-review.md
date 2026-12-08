# Hardware demonstration video: evidence review

This review records what can be established from the supplied demonstration. It is not a certification that the physical prototype passes the assignment. Repository code and documentation describe an implementation, but the video does not establish which versions were uploaded to the boards.

## Source and method

| Property | Value |
|---|---|
| Review date | 8 December 2026 |
| Local source | `/home/vikas/Downloads/WhatsApp Video 2026-12-06 at 20.09.56.mp4` |
| SHA-256 | `058fcfd085165a031b39cb2d4928b77958116ab5177dd2769ad792c3e7e4a862` |
| File size | 27,590,596 bytes |
| Duration reported by ffprobe | 142.497756 seconds, approximately 2 minutes 22.50 seconds |
| Video | H.264, 848 × 478 pixels; reported frame rate 179/6 fps |
| Audio | AAC track present; narration was not transcribed or used as evidence |

The review used a contact sheet and individual frames extracted with ffmpeg at the timestamps below. Times are offsets from the beginning of the video, not the dashboard's displayed clock. Text that is unreadable or blurred has not been treated as confirmed. The date embedded in the filename is not independently verified as the recording date.

The source video remains outside this repository. Neither the video nor extracted frames are included here; distribution of the recording has not been requested. Temporary review frames were extracted under `/tmp` only.

## Timestamped observations

| Video time | Observation | What it establishes, and its limit |
|---|---|---|
| **00:01** | An assembled circuit includes a DC motor, breadboard, a blue UNO board, a separate black development board, a relay module, small sensor modules, and two cylindrical cells in a holder. Several module LEDs are illuminated. | A physical wired prototype exists and is powered. Lit LEDs do not establish correct measurements, relay operation, independent supply rails, or functioning protection. |
| **00:15** | The separate black development board is shown above the UNO. | Its form is consistent with an ESP/NodeMCU-style board. The exact model and pin labels cannot be read confidently from the recording. |
| **00:20** | The blue board's **UNO** marking is visible. A small sensor board is handled near the motor. | The demonstration uses an UNO in addition to the separate development board. A permanent, rigid vibration-sensor mount is not established. The sensor's exact part marking is not legible enough to certify its identity. |
| **00:27** | Wiring, the UNO, small modules, and the relay module are shown at closer range. | Several connections are visible, but crossing leads and obscured terminals prevent a complete pin-to-pin circuit reconstruction. |
| **00:40** | The camera points at the UNO and its connected USB cable. | The UNO is attached over USB. This does not identify the power source of every other board or the motor. |
| **00:50** | The dashboard warns: **“Device bridge unavailable. Readings are stale and remote controls are disabled.”** It displays about **0.02 A**, **0.007 g**, protection **Unknown**, and motor **Stopped**. | The website detects unavailable/stale telemetry. These values are not evidence of fresh measurements at this point. The displayed stopped state alone does not demonstrate an automatic physical shutdown. |
| **01:20–01:24** | Arduino IDE has **Arduino UNO** selected. A visible code fragment handles input from ESP8266 and contains the message **“Relay OFF: Stop command from ESP8266”**, with sampling/reporting code nearby. | A sketch containing an ESP-to-UNO stop-command path is on screen. The full sketch, its upload provenance, the fault-comparison owner, and execution of this branch are not established by the video. |
| **01:42–01:48** | The local website, at `localhost:3001`, shows **Telemetry streaming**, current/vibration plots, and recent connection/stale/reconnection activity. | The dashboard presents recorded measurements and reports that its telemetry connection has recovered. This is stronger evidence of integration than the earlier stale screen, but does not independently establish sensor accuracy or the source of every plotted point. |
| **01:46** | The connection panel reads **NodeMCU controller: Connected**, **MQTT broker: Connected**, and **ThingSpeak cloud: Not set up**. | The website reports a controller and MQTT connection. Its own UI explicitly reports that cloud forwarding is not set up. Connection labels are software status, not proof of relay safety. |
| **01:50** | A latest-readings table contains timestamps, current and vibration values, and many motor-state entries reading **Stopped**. | Recorded telemetry/history is available in the website. The table does not show the physical motor changing from running to stopped because of a local fault. |
| **02:00–02:10** | The current/vibration history is enlarged; vibration spikes cross the displayed dashed threshold. | Sensor-history charts and threshold overlays are demonstrated. The motor/relay is not visible at the same time, and no corresponding confirmed fault-trip event is established. A chart crossing by itself cannot prove local protection worked. |

The later connection screen should be considered alongside the earlier stale warning: the video shows an unavailable connection followed by a reported recovery. It would be inaccurate to describe the entire recording as disconnected, or the entire recording as continuously live.

## Mapping the evidence to the assignment

| Assignment requirement | Evidence in this recording | Remaining evidence needed |
|---|---|---|
| Interface MPU6050 and ACS712 with NodeMCU; power motor and relay independently | A wired prototype and multiple modules are visible. An UNO and separate development board are present. | Identify both boards and sensors, obtain the uploaded sketches, trace the actual connections, and verify the power arrangement. The recording does not certify the reference pin table in [hardware.md](hardware.md). |
| Publish regular vibration/current readings over MQTT | The website shows telemetry history and reports the MQTT broker connected later in the recording. | Confirm firmware topic/payload and publish interval from the actual sketch and a live broker capture. The video alone does not establish the sampling/publishing interval. |
| NodeMCU detects a threshold crossing and opens the relay without dashboard dependence | Visible code mentions an ESP8266 stop command to the UNO. Charts include threshold crossings. | Identify where fault comparison and latching actually execute, then record the physical shutdown while the dashboard/network path is unavailable. No such complete demonstration is established here. |
| Runtime threshold updates and dashboard fault reset through a control topic | Dashboard/control-related UI exists. | Show a changed limit acknowledged by the device, an actual latched fault, and a successful reset. Merely opening the website or showing a control does not establish that the command reached the hardware. |
| Periodic cloud forwarding over HTTP within the platform limit | The UI explicitly says **ThingSpeak cloud: Not set up**. | Configure a real channel/key and demonstrate accepted uploads and cloud timestamps. The user has confirmed that no cloud channel or API key exists yet; this requirement remains incomplete. |
| Live readings, fault status, and logged event history | Readings, graphs, connection status, and connection-event history are visible. | Confirm an actual fault event and its corresponding device state. The early protection status is Unknown; this video does not prove correct fault reporting throughout. |

## The UNO + ESP variant must be identified

The recording is not a single-board NodeMCU-only circuit: it clearly includes an UNO and another development board. It may use the UNO for sensor acquisition or relay control and the ESP for networking, but these roles cannot be concluded from board appearance or the short IDE fragment alone.

The user is unsure which Arduino sketch another person uploaded. Therefore, obtain the actual source for **both** boards, including library versions, board selections, pin assignments, relay polarity, analog scaling/calibration, threshold logic, and the inter-board protocol. A sketch saved in this repository is not evidence that it is the one currently flashed. If upload provenance cannot be established, inspect the wiring and deliberately upload reviewed, matching sketches before making claims about their behavior.

The assignment explicitly places the shutdown decision on the **NodeMCU itself**. If the UNO performs the threshold comparison and independently opens the relay, that demonstrates local protection on the UNO, but is a deviation from this stated requirement. If a website/backend makes the decision and sends a stop command through the ESP, that does not establish autonomous NodeMCU protection. Resolve the actual architecture from the source before presenting it as compliant.

The current reference wiring and firmware behavior in [hardware.md](hardware.md) and [report.md](report.md) must not be represented as a verified description of this recorded circuit until that comparison has been completed.

## Minimum practical rerun after obtaining the sketches

Use a continuous recording with readable values and a visible motor or other clear motor-motion indicator. Keep the source version used for each board with the test notes. Record actual observations; leave an unperformed check pending.

1. **Identify and trace the circuit.** Show board/sensor markings and the real motor/relay supply path. Confirm relay polarity, normally-open wiring, ADC voltage scaling, and boot/reset behavior against the actual source and a multimeter. Do not assume the original reference pin table matches this variant.
2. **Establish a normal baseline.** Show the motor stopped, then running, with fresh device timestamps, current/vibration readings, MQTT messages, and the corresponding dashboard state. Record the observed values and calibration method without inventing an accuracy tolerance.
3. **Demonstrate each fault separately.** Produce a controlled vibration change, and separately use a suitable current threshold below normal running current to demonstrate overcurrent without deliberately stalling the shaft. For each, show the measured value crossing its configured limit, physical motor shutdown, latched device fault, and matching logged event. State the actual filtering/confirmation behavior from the sketch rather than assuming immediate response.
4. **Demonstrate the control topic.** Change a threshold at runtime and show the device acknowledgement/effective value. Clear a fault only after the condition is normal; show reset and restart as separate actions, as intended by this project. Record rejected/accepted command behavior from the actual implementation.
5. **Prove independence from the dashboard and Wi-Fi.** Keep the controller and sensors powered, disconnect the relevant network/dashboard path, and induce a fault while the motor is running. Show the physical stop and later state/event recovery after reconnecting. Source inspection must establish that the NodeMCU makes the decision; a physical stop alone cannot identify which processor made it.
6. **Complete cloud setup and verification.** Create the ThingSpeak channel and configure its write key privately. Run with internet access, show accepted HTTP uploads and matching readings/timestamps on the actual channel, and record the observed upload spacing against the service's update limit. The reference backend uses a 20-second forwarding interval; verify the active configuration rather than assuming it was used in this recording. Never include the write key in the video or public repository.

There are no newly measured current tolerances, relay-response timings, physical test passes, or successful cloud uploads to report from this review.
