# Local API and MQTT protocol

The browser calls the local backend; broker credentials and ThingSpeak write keys stay on the backend. The NodeMCU connects to the laptop LAN address over MQTT. The physical device uses base topic **`machine/01`**. The simulator uses **`machine/sim-01`** with the same message shapes and subtopics, keeping simulation commands away from a real controller. Examples below show the physical namespace.

## Device messages

Telemetry is published once per second, not retained:

```json
{"current":0.42,"vibration":0.08,"motor":"running","fault":null,"uptime":120,"sequence":42,"thresholds":{"current":1.2,"vibration":0.35}}
```

- `current`: filtered absolute motor current in amperes.
- `vibration`: RMS magnitude of gravity-removed acceleration in g.
- `motor`: `running` or `stopped`, representing the controller's relay command; this is not a measured shaft-speed signal.
- `fault`: `null`, `overcurrent`, `vibration` or `sensor`.
- `sequence`: increments per published telemetry attempt during the current boot.
- `uptime`: controller milliseconds since boot divided by 1000.

On connect and state changes, `machine/01/state` is retained:

```json
{"online":true,"telemetry":{"current":0.0,"vibration":0.02,"motor":"stopped","fault":null,"uptime":8,"sequence":1,"thresholds":{"current":1.2,"vibration":0.35}},"thresholds":{"current":1.2,"vibration":0.35},"calibrating":false,"sensorHealthy":true}
```

The retained last will is `{"online":false}`. The backend uses fresh nonretained telemetry to establish that current readings are live; a retained state alone must not make stale data appear fresh.

Events use QoS1 on `machine/01/events`:

```json
{"id":"boot-event","type":"fault","message":"Motor stopped: vibration threshold exceeded","details":{"uptime":120,"deviceEventId":"boot-event","current":0.42,"vibration":0.6,"occurredAt":1793194200000}}
```

The backend deduplicates event IDs. Event `details.occurredAt` is epoch milliseconds when a clock is available; `details.uptime` is available otherwise. Up to 32 device events are buffered in RAM and sent after reconnection. Full buffers drop events and report a dropped count in subsequent details. RAM buffers do not survive a controller reboot.

## Commands and acknowledgement

Publish commands with **retain=false** to `machine/01/control`:

```json
{"id":"unique-command-id","action":"thresholds","values":{"current":1.0,"vibration":0.3},"expiresAt":1793194205000}
```

Actions are `start`, `stop`, `reset` and `thresholds`. `values` is required for thresholds. The firmware rejects retained commands and invalid/expired start, reset or threshold commands. It caches recent IDs to avoid executing duplicates. Stop is permitted even without clock synchronization. Limits are 0.05–5A and 0.01–4g; change them only while stopped. Reset is allowed only with healthy sensors and readings below limits, and never starts the motor.

The device replies on `machine/01/ack`:

```json
{"id":"unique-command-id","ok":true}
```

A rejection adds `"error":"reason"`. The browser displays a pending command until acknowledged or timed out. An HTTP request being accepted is not device confirmation.

## Local clock handshake

On connect and periodically, the firmware publishes `{"nonce":"unpredictable-request-id"}` to `machine/01/time/request`. The backend publishes `{"nonce":"same-request-id","epochMs":1793194200000}` on `machine/01/time/response`, **not retained**. The firmware accepts only the current nonce within three seconds, then advances the synchronized clock with its monotonic milliseconds. NTP is an optional fallback. MQTT credentials protect this local exchange; this is not designed as an unauthenticated public internet time service.

## HTTP and WebSocket interfaces

| Method/path | Behavior |
|---|---|
| `GET /api/state` | Mode, connection state, latest telemetry, thresholds, cloud status and pending commands |
| `GET /api/history?range=15m` | Timestamped readings; ranges `15m`, `1h`, `24h` |
| `GET /api/events?limit=100` | Recent timestamped events |
| `POST /api/commands` | Body `{action,values?}`; `202 {id,status:"pending"}` on submission |
| `POST /api/simulator` | Body `{scenario}`; simulator-only scenario controls |
| `GET /api/export?range=1h` | Readings as CSV |
| `WS /ws` | Messages `{type,data}` for `state`, `telemetry`, `event`, `command` |

Simulator scenarios are `normal`, `vibration`, `overcurrent`, `sensor`, `disconnect` and `reconnect`. Simulation uses `machine/sim-01/` topics and a separate database mode, and is never forwarded to ThingSpeak. Physical firmware continues using `machine/01/`. Invalid requests return a JSON `error` message.
