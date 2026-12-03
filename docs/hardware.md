# Hardware, wiring and calibration

Use a **low-voltage miniature DC motor** for this project. All instructions below are for a 5V demonstration circuit. Check module pin labels rather than assuming identical board layouts.

## Minimum parts

| Part | Quantity | Planning cost |
|---|---:|---:|
| NodeMCU ESP8266 CH340 development board | 1 | ₹200–250 |
| MPU6050 / GY-521 module with headers | 1 | ₹150–200 |
| ACS712 **5A** module | 1 | ₹90–130 |
| 5V active-low single-channel relay module | 1 | ₹50–90 |
| 3–6V DC motor, suitable for continuous 5V operation | 1 | ₹25–50 |
| Breadboard and male/female jumper set | 1 each | ₹90–150 |
| Micro-USB data cable | 1 | Reuse, or ₹40–60 |
| Separate regulated 5V supply, ideally 2A, with usable lead/breakout | 1 | Reuse, or ₹150–250 |
| 2N2222/BC547 NPN, 1kΩ, 47kΩ, three 10kΩ resistors | Small set | Included below |
| 1N4007 diode, 100nF ceramic and 470µF electrolytic (≥10V) | 1 each | ₹20–40 together with resistors/transistor |
| Mounting base/tape, hookup wire and inline power switch | Small set | ₹20–40 |

Budget approximately **₹950–1,300 before delivery**; allow ₹1,200–1,500 overall. Borrow a multimeter, soldering iron and basic tools. An external ADC is not needed initially.

## Power arrangement

- Laptop USB powers NodeMCU. Its 3.3V output powers only the MPU6050.
- An **independent regulated 5V supply** powers the motor, relay and ACS712 electronics. Never power the motor or relay coil from NodeMCU 3.3V or its USB-derived rail.
- Join external-supply ground, NodeMCU GND, ACS712 GND and the transistor emitter ground for the control interface described here. Separate power supplies do not mean that every signal ground must remain isolated.
- Route motor current through properly secured hookup wires and the sensor screw terminals, rather than relying on loose breadboard jumpers. Use the breadboard for low-current signal circuitry.
- Fit the 470µF capacitor across the external 5V/GND close to the motor/relay branch; observe its polarity. The 100nF ceramic goes directly across the motor terminals.

## MPU6050

| MPU6050 pin | NodeMCU connection |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SDA | D2 / GPIO4 |
| SCL | D1 / GPIO5 |
| AD0 | GND, selecting address `0x68` |
| INT | Unconnected |

Use 3.3V I²C pullups. Secure the sensor firmly to the motor's mounting plate with its board protected from conductive surfaces. A sensor dangling on wires mostly measures movement of its own board.

The firmware configures ±2g range, about 44Hz filtering, and samples at 100Hz. It estimates gravity with a low-pass filter and reports the RMS magnitude of the remaining acceleration over a 20-sample window. This is a classroom vibration indicator; it does not provide a full industrial vibration spectrum or calibrated bearing diagnosis.

## Relay control with an NPN interface

The firmware assumes an **active-low 5V relay module**, controlled through the transistor below. Verify the module has its own relay-coil driver and coil flyback diode. The transistor here sinks the module's IN signal, not the bare relay coil.

| Connection | Destination |
|---|---|
| Relay VCC / JD-VCC as required by module | External +5V |
| Relay GND | External GND |
| NodeMCU D5 / GPIO14 | 1kΩ resistor → NPN base |
| NPN base | 47kΩ resistor → GND |
| NPN emitter | GND |
| NPN collector | Relay IN |
| Relay IN | 10kΩ pullup → external +5V, if the module lacks a suitable pullup |

Check the transistor's actual pinout; BC547 and 2N2222 packages vary. D5 HIGH turns the transistor on, pulls IN low, energizes the relay, and closes COM–NO. D5 LOW or an unpowered/reset NodeMCU must leave the relay off. The base pulldown supplies the hardware default before firmware runs.

Use **COM and NO**, leaving NC unused. Test this default behavior before attaching the motor: a power-up/reset pulse is a wiring or relay-module issue that must be corrected.

## Motor current path and diode

```text
External +5V → switch → relay COM
Relay NO → ACS712 IP+ screw terminal
ACS712 IP− screw terminal → motor +
Motor − → external GND
```

Put a **1N4007 diode directly across motor terminals**: striped cathode to motor +; anode to motor −. It is reverse-biased in normal operation and suppresses the motor's inductive voltage when power is interrupted.

The relay's own coil diode does not replace the motor diode. Keep motor wires away from I²C/analog wiring.

## ACS712 electronics and NodeMCU analog input

| ACS712 signal pin | Connection |
|---|---|
| VCC | External regulated +5V |
| GND | Common GND |
| OUT | Divider described below → NodeMCU A0 |

The 5A ACS712 has nominal **185mV/A** sensitivity and an output near 2.5V at zero current. Other ACS712 ranges have different sensitivities; some retailer descriptions mix them up. Use the [Allegro datasheet](https://www.allegromicro.com/-/media/Files/Datasheets/ACS712-Datasheet.ashx) as the source of truth.

**Do not connect OUT directly to A0 without checking the exact board.** A bare ESP8266 ADC accepts 0–1V; some NodeMCU boards have an onboard divider that permits about 3.2–3.3V at their A0 header. See [the ESP8266 reference](https://arduino-esp8266.readthedocs.io/en/latest/reference.html).

For a **confirmed 0–3.2V A0 header**, use:

```text
ACS712 OUT → 10kΩ → junction → NodeMCU A0
                         │
                        10kΩ
                         │
                        GND
```

This approximately halves the sensor voltage. The board's onboard divider loads the external divider, so gain is not exactly 2. Calibrate `ADC_A0_FULL_SCALE_VOLTS` and `ACS_EXTERNAL_DIVIDER_GAIN` in firmware config using a multimeter. Defaults of 3.2V and 2.0 are starting estimates only. For a 0–1V A0 board, design an appropriately larger divider and change the config; the 10k/10k example does **not** protect that input over the sensor's full output range.

## First power-up and calibration

1. Disconnect motor power. Verify supply polarity, shared grounds, transistor pinout, diode direction and A0 maximum voltage.
2. Power the external 5V rail and NodeMCU. Confirm the relay remains off during boot, reset and USB disconnect/reconnect.
3. Check that the sensor output is about 2.5V and A0 is about half that for the illustrated divider. Measure rather than guessing.
4. The firmware holds the motor off for 200 samples (approximately 2 seconds) and calibrates zero current automatically. Sensor power must already be present. Invalid calibration latches a sensor fault.
5. Open serial monitor at 115200 baud. Confirm successful calibration, Wi-Fi connection and clock synchronization.
6. With power off, reconnect the motor current path, then start it from the dashboard. Compare indicated current with a multimeter in series. Correct the analog scale factor if necessary.
7. Observe normal readings and choose thresholds above normal variation. The initial limits of 1.2A and 0.35g are demonstration defaults, not universal motor limits.

At low currents the ACS712 is noisy: 100mA produces only an 18.5mV change before voltage scaling. Use filtering and a clear threshold margin. Fault detection requires five consecutive filtered samples over the limit (nominally 50ms after the filtered reading crosses it). The full response also includes sensor filtering, sample scheduling, and mechanical relay delay; measure actual shutdown time during the demonstration.

Demonstrate overcurrent by briefly choosing a threshold below normal running current while stopped and then starting. If the stopped readings exceed the selected limit, start is refused; choose a limit above the stopped baseline but below normal running current. Do not stall the motor by holding its shaft. For vibration, use a controlled movement of the mounted assembly without touching rotating parts.

## Physical verification still required

Software simulation cannot verify relay wiring, analog accuracy, electrical noise, startup behavior, or actual shutdown timing. Complete the physical checklist in [report.md](report.md) before presenting hardware results. Unplugging/reconnecting MPU6050 must latch a sensor fault, reinitialize the restored sensor while stopped, and require reset plus a new start. The firmware checks the chip identity during initialization and its sleep bit during sampling. ADC plausibility checks catch clipping/disconnection-like values, but cannot detect every plausible-but-wrong analog sensor failure.
