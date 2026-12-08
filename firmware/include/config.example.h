#pragma once

// Copy to fieldwork_config.h, then change these values. That private file stays out of Git.
#define WIFI_SSID "YOUR_2_4_GHZ_WIFI"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"
// Use the laptop's LAN IPv4 address, NOT localhost or 127.0.0.1.
#define MQTT_HOST "192.168.1.100"
#define MQTT_PORT 1883
#define MQTT_USERNAME "machine"
#define MQTT_PASSWORD "local-demo-change-me"
#define MACHINE_TOPIC "machine/01"

// These defaults are ONLY for a confirmed NodeMCU A0 input rated 0-3.2V,
// with an external 10k/10k divider. Measure/calibrate your board first.
// The board's own divider loads the external divider, so adjust the gain
// against a multimeter; nominal 2.0 is only a starting estimate.
#define ADC_A0_FULL_SCALE_VOLTS 3.2f
#define ACS_EXTERNAL_DIVIDER_GAIN 2.0f
#define ACS_VOLTS_PER_AMP 0.185f
#define ACS_ZERO_MIN_VOLTS 2.0f
#define ACS_ZERO_MAX_VOLTS 3.0f

#define DEFAULT_CURRENT_THRESHOLD_A 1.2f
#define DEFAULT_VIBRATION_THRESHOLD_G 0.35f
