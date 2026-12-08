// Machine condition monitoring classroom prototype.
// Relay OFF is the default. No network operation runs in the sensor path.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <AsyncMqttClient.h>
#include <ESP8266WiFi.h>
#include <LittleFS.h>
#include <Wire.h>
#include "SafetyRules.h"
#include <math.h>
#include <time.h>

// Use a project-specific filename: generic config.h (even with a relative
// prefix) can resolve through a dependency's include search directories.
#if __has_include("fieldwork_config.h")
#include "fieldwork_config.h"
#else
#include "../include/config.example.h"
#endif

#ifndef MACHINE_TOPIC
#error "Project configuration missing: copy include/config.example.h to include/fieldwork_config.h"
#endif

namespace {
constexpr uint8_t RELAY_PIN = D5;  // HIGH => NPN on => active-low relay on.
constexpr uint8_t MPU_ADDRESS = 0x68;
constexpr uint32_t SAMPLE_MS = 10;
constexpr uint16_t ZERO_SAMPLES = 200;
constexpr uint16_t RMS_SAMPLES = 20;
constexpr size_t MAX_COMMAND_BYTES = 768;
constexpr size_t EVENT_BYTES = 384;
constexpr uint8_t EVENT_CAPACITY = 32;
const String topicBase = MACHINE_TOPIC;
const String topicTelemetry = topicBase + "/telemetry";
const String topicState = topicBase + "/state";
const String topicEvents = topicBase + "/events";
const String topicControl = topicBase + "/control";
const String topicAck = topicBase + "/ack";
const String topicTimeRequest = topicBase + "/time/request";
const String topicTimeResponse = topicBase + "/time/response";

AsyncMqttClient mqtt;
WiFiEventHandler gotIpHandler, disconnectedHandler;
bool motorRunning = false;
String fault;
bool sensorsHealthy = false;
bool mpuConfigured = false;
bool calibrating = true;
uint16_t zeroSamples = 0;
double zeroVoltageSum = 0;
float zeroVoltage = 2.5f;
float currentA = 0;
float vibrationG = 0;
float currentThreshold = DEFAULT_CURRENT_THRESHOLD_A;
float vibrationThreshold = DEFAULT_VIBRATION_THRESHOLD_G;
float gravity[3] = {0, 0, 1};
bool gravityInitialized = false;
float energyWindow[RMS_SAMPLES] = {};
double energySum = 0;
uint8_t energyIndex = 0;
uint16_t rmsSampleCount = 0;
SafetyRules::ThresholdDetector thresholdDetector;
uint32_t sequenceNumber = 0;
uint32_t lastSampleAt = 0, lastTelemetryAt = 0;
uint32_t lastWifiAttemptAt = 0, lastMqttAttemptAt = 0;
uint32_t lastMpuAttemptAt = 0;
uint32_t mpuConfiguredAt = 0;
bool mqttConnecting = false;
bool publishStatePending = true;
bool mqttWasConnected = false;
bool fsReady = false;
uint32_t eventCounter = 0;

struct StoredEvent { char json[EVENT_BYTES]; } eventQueue[EVENT_CAPACITY];
uint8_t eventHead = 0, eventCount = 0;
uint16_t pendingEventPacket = 0;
uint32_t pendingEventAt = 0;
uint32_t droppedEvents = 0;

// MQTT callbacks assemble one bounded message; actual commands execute in loop().
char receiveBuffer[MAX_COMMAND_BYTES + 1] = {};
size_t receiveLength = 0;
String receivingTopic;
bool receivingRetained = false;
bool incomingReady = false;
String incomingTopic;
bool incomingRetained = false;
char incomingBuffer[MAX_COMMAND_BYTES + 1] = {};
size_t incomingLength = 0;

struct CachedAck { String id; bool ok; String error; } ackCache[8];
uint8_t nextAckIndex = 0;

String timeNonce;
uint32_t timeRequestAt = 0;
uint32_t lastTimeAttemptAt = 0;
uint64_t clockEpochAtSync = 0;
uint32_t clockMillisAtSync = 0;
uint32_t bootId = 0;

void setMotor(bool running) {
  const bool changed = motorRunning != running;
  motorRunning = running;
  digitalWrite(RELAY_PIN, running ? HIGH : LOW);
  if (changed) publishStatePending = true;
}

uint64_t epochMillis() {
  // Local backend handshake works without internet. Resync at least hourly.
  if (clockEpochAtSync && uint32_t(millis() - clockMillisAtSync) < 3600000UL)
    return clockEpochAtSync + uint32_t(millis() - clockMillisAtSync);
  const time_t now = time(nullptr);
  return now > 1700000000 ? uint64_t(now) * 1000ULL : 0;
}

void enqueueEvent(const char* type, const String& message) {
  if (eventCount == EVENT_CAPACITY) {
    // Keep an in-flight QoS1 event until acknowledged; drop the newest if full.
    if (pendingEventPacket) { ++droppedEvents; return; }
    eventHead = (eventHead + 1) % EVENT_CAPACITY;
    --eventCount;
    ++droppedEvents;
  }
  JsonDocument doc;
  doc["type"] = type;
  doc["message"] = message;
  const String eventId = String(bootId, HEX) + "-" + String(++eventCounter);
  doc["id"] = eventId;
  JsonObject details = doc["details"].to<JsonObject>();
  details["uptime"] = millis() / 1000;
  details["deviceEventId"] = eventId;
  details["current"] = currentA;
  details["vibration"] = vibrationG;
  const uint64_t now = epochMillis();
  if (now) details["occurredAt"] = now;
  if (droppedEvents) details["droppedEvents"] = droppedEvents;
  const uint8_t tail = (eventHead + eventCount) % EVENT_CAPACITY;
  serializeJson(doc, eventQueue[tail].json, EVENT_BYTES);
  ++eventCount;
  Serial.printf("[%s] %s\n", type, message.c_str());
}

void latchFault(const char* reason, const char* message) {
  setMotor(false);  // Disconnect power BEFORE logging/publishing.
  if (fault.length()) return;
  fault = reason;
  publishStatePending = true;
  enqueueEvent("fault", message);
}

bool validThresholds(float amps, float vibration) {
  return SafetyRules::validThresholds(amps, vibration);
}

bool saveThresholds(float amps, float vibration) {
  if (!fsReady) return false;
  // Atomic rename; write only on configuration changes, never per reading.
  File file = LittleFS.open("/thresholds.tmp", "w");
  if (!file) return false;
  JsonDocument doc;
  doc["current"] = amps;
  doc["vibration"] = vibration;
  const bool written = serializeJson(doc, file) == measureJson(doc);
  file.flush();
  const bool writeError = file.getWriteError() != 0;
  file.close();
  if (!written || writeError) return false;
  return LittleFS.rename("/thresholds.tmp", "/thresholds.json");
}

void loadThresholds() {
  fsReady = LittleFS.begin();
  if (!fsReady) {
    Serial.println("LittleFS unavailable; thresholds cannot be saved.");
    return;
  }
  File file = LittleFS.open("/thresholds.json", "r");
  if (!file) return;
  JsonDocument doc;
  const DeserializationError error = deserializeJson(doc, file);
  file.close();
  if (error) return;
  const float amps = doc["current"] | currentThreshold;
  const float vibration = doc["vibration"] | vibrationThreshold;
  if (validThresholds(amps, vibration)) {
    currentThreshold = amps;
    vibrationThreshold = vibration;
  }
}

bool writeMpu(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU_ADDRESS);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readMpuRegister(uint8_t reg, uint8_t& value) {
  Wire.beginTransmission(MPU_ADDRESS);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDRESS, uint8_t(1)) != 1) return false;
  value = Wire.read();
  return true;
}

bool configureMpu() {
  uint8_t identity = 0;
  if (!readMpuRegister(0x75, identity) || identity != 0x68) return false;
  // DLPF ~44Hz, 100Hz output, +/-2g acceleration.
  const bool ok = writeMpu(0x6B, 0x01) && writeMpu(0x1A, 0x03) &&
                  writeMpu(0x19, 0x09) && writeMpu(0x1C, 0x00);
  if (ok) mpuConfiguredAt = millis();
  return ok;
}

bool readAcceleration(float (&accel)[3]) {
  // A re-powered MPU6050 defaults to sleep. I2C ACKs alone are not proof
  // that acceleration is being measured after an unplug/replug or brownout.
  uint8_t powerManagement = 0;
  if (!readMpuRegister(0x6B, powerManagement) || (powerManagement & 0x40)) return false;
  Wire.beginTransmission(MPU_ADDRESS);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDRESS, uint8_t(6)) != 6) return false;
  for (uint8_t i = 0; i < 3; ++i) {
    // Each read advances the I2C receive buffer. Evaluate them separately:
    // the operands of bitwise OR do not guarantee left-to-right execution.
    const uint8_t highByte = Wire.read();
    const uint8_t lowByte = Wire.read();
    const int16_t raw = int16_t((uint16_t(highByte) << 8) | lowByte);
    if (raw >= 32700 || raw <= -32700) return false;  // Clipped measurement.
    accel[i] = raw / 16384.0f;
  }
  return true;
}

void sampleSensors() {
  if (mpuConfigured && uint32_t(millis() - mpuConfiguredAt) < 100) return;
  float accel[3];
  const int rawCurrent = analogRead(A0);
  const bool analogPlausible = rawCurrent > 5 && rawCurrent < 1018;
  if (!mpuConfigured || !readAcceleration(accel)) {
    mpuConfigured = false;  // Reinitialize a restored sensor while stopped.
    sensorsHealthy = false;
    gravityInitialized = false;
    latchFault("sensor", "MPU6050 reading failed or sensor returned to sleep");
    return;
  }
  if (!analogPlausible) {
    sensorsHealthy = false;
    latchFault("sensor", "Current sensor reading exceeded its measurement range");
    return;
  }
  const float sensorVoltage = (rawCurrent / 1023.0f) * ADC_A0_FULL_SCALE_VOLTS *
                              ACS_EXTERNAL_DIVIDER_GAIN;
  if (calibrating) {
    // Motor is held OFF for all 200 calibration samples (~2 seconds).
    zeroVoltageSum += sensorVoltage;
    ++zeroSamples;
    if (zeroSamples >= ZERO_SAMPLES) {
      zeroVoltage = zeroVoltageSum / zeroSamples;
      calibrating = false;
      if (zeroVoltage < ACS_ZERO_MIN_VOLTS || zeroVoltage > ACS_ZERO_MAX_VOLTS) {
        sensorsHealthy = false;
        latchFault("sensor", "ACS712 zero calibration invalid; verify power and ADC divider");
        return;
      }
      enqueueEvent("calibration", "Motor-off current calibration completed");
      publishStatePending = true;
    }
  }
  if (!gravityInitialized) {
    for (uint8_t i = 0; i < 3; ++i) gravity[i] = accel[i];
    gravityInitialized = true;
  }
  float energy = 0;
  for (uint8_t i = 0; i < 3; ++i) {
    gravity[i] += 0.02f * (accel[i] - gravity[i]);
    const float dynamic = accel[i] - gravity[i];
    energy += dynamic * dynamic;
  }
  energySum -= energyWindow[energyIndex];
  energyWindow[energyIndex] = energy;
  energySum += energy;
  energyIndex = (energyIndex + 1) % RMS_SAMPLES;
  if (rmsSampleCount < RMS_SAMPLES) ++rmsSampleCount;
  vibrationG = sqrtf(max(0.0, energySum) / rmsSampleCount);
  const float measuredCurrent = fabsf((sensorVoltage - zeroVoltage) / ACS_VOLTS_PER_AMP);
  currentA += 0.2f * (measuredCurrent - currentA);
  if (calibrating) currentA = 0;
  const bool previouslyHealthy = sensorsHealthy;
  sensorsHealthy = !calibrating && zeroVoltage >= ACS_ZERO_MIN_VOLTS &&
                   zeroVoltage <= ACS_ZERO_MAX_VOLTS;
  if (sensorsHealthy != previouslyHealthy) publishStatePending = true;
  if (!motorRunning) {
    thresholdDetector.reset();
    return;
  }
  const auto reason = thresholdDetector.sample(currentA, vibrationG, currentThreshold, vibrationThreshold);
  if (reason == SafetyRules::Fault::Overcurrent)
    latchFault("overcurrent", "Motor stopped: current threshold exceeded");
  else if (reason == SafetyRules::Fault::Vibration)
    latchFault("vibration", "Motor stopped: vibration threshold exceeded");
  else if (reason == SafetyRules::Fault::Sensor)
    latchFault("sensor", "Motor stopped: invalid filtered sensor reading");
}

void fillTelemetry(JsonObject obj) {
  obj["current"] = currentA;
  obj["vibration"] = vibrationG;
  obj["motor"] = motorRunning ? "running" : "stopped";
  if (fault.length()) obj["fault"] = fault; else obj["fault"] = nullptr;
  obj["uptime"] = millis() / 1000;
  obj["sequence"] = sequenceNumber;
  JsonObject limits = obj["thresholds"].to<JsonObject>();
  limits["current"] = currentThreshold;
  limits["vibration"] = vibrationThreshold;
}

void publishDocument(const String& topic, JsonDocument& doc, uint8_t qos = 0,
                     bool retained = false) {
  if (!mqtt.connected() || ESP.getFreeHeap() < 12000) return;
  char json[768];
  const size_t length = serializeJson(doc, json, sizeof(json));
  if (length && length < sizeof(json)) mqtt.publish(topic.c_str(), qos, retained, json, length);
}

void publishState() {
  JsonDocument doc;
  doc["online"] = true;
  doc["calibrating"] = calibrating;
  doc["sensorHealthy"] = sensorsHealthy;
  fillTelemetry(doc["telemetry"].to<JsonObject>());
  doc["thresholds"]["current"] = currentThreshold;
  doc["thresholds"]["vibration"] = vibrationThreshold;
  publishDocument(topicState, doc, 0, true);
  publishStatePending = false;
}

void publishAck(const String& id, bool ok, const String& error = "", bool cache = true) {
  JsonDocument doc;
  doc["id"] = id;
  doc["ok"] = ok;
  if (error.length()) doc["error"] = error;
  publishDocument(topicAck, doc, 1, false);
  if (cache) {
    ackCache[nextAckIndex] = {id, ok, error};
    nextAckIndex = (nextAckIndex + 1) % 8;
  }
}

void handleControl(JsonDocument& doc, bool retained) {
  const String id = doc["id"] | "";
  if (!id.length() || id.length() > 100) return;
  if (retained) { publishAck(id, false, "Retained commands are prohibited"); return; }
  const String action = doc["action"] | "";
  // A stop is always safe, including while the clock is not synchronized.
  // Reassert OFF even for a duplicate stop: a newer start may have occurred
  // after the original stop, so replaying only its success ACK is unsafe.
  if (action == "stop") {
    setMotor(false);
    for (const auto& cached : ackCache) {
      if (cached.id == id && cached.ok) {
        publishState();
        publishAck(id, true, "", false);
        return;
      }
    }
    enqueueEvent("motor_stopped", "Motor stopped by operator");
    publishState();
    publishAck(id, true);
    return;
  }
  for (const auto& cached : ackCache) {
    if (cached.id == id) { publishAck(id, cached.ok, cached.error, false); return; }
  }
  const uint64_t now = epochMillis();
  const uint64_t expiry = doc["expiresAt"] | uint64_t(0);
  if (!now) { publishAck(id, false, "Device clock is synchronizing; try again"); return; }
  if (!SafetyRules::freshCommand(now, expiry)) {
    publishAck(id, false, "Command expired or invalid expiry"); return;
  }
  if (action == "start") {
    if (fault.length()) { publishAck(id, false, "Reset the latched fault before starting"); return; }
    if (!sensorsHealthy) { publishAck(id, false, "Sensors are not ready"); return; }
    if (currentA > currentThreshold || vibrationG > vibrationThreshold) {
      publishAck(id, false, "Readings exceed the current thresholds"); return;
    }
    setMotor(true);
    enqueueEvent("motor_started", "Motor started by operator");
  } else if (action == "reset") {
    if (motorRunning) { publishAck(id, false, "Stop the motor before resetting"); return; }
    if (!sensorsHealthy || currentA > currentThreshold || vibrationG > vibrationThreshold) {
      publishAck(id, false, "Sensors must be healthy and readings below thresholds"); return;
    }
    fault = "";
    thresholdDetector.reset();
    setMotor(false);
    enqueueEvent("fault_reset", "Fault reset; motor remains stopped");
  } else if (action == "thresholds") {
    if (!doc["values"]["current"].is<float>() || !doc["values"]["vibration"].is<float>()) {
      publishAck(id, false, "Both numeric thresholds are required"); return;
    }
    const float amps = doc["values"]["current"];
    const float vibration = doc["values"]["vibration"];
    if (!validThresholds(amps, vibration)) {
      publishAck(id, false, "Thresholds outside supported ranges"); return;
    }
    // Flash writes can pause execution, so persist changes only with motor OFF.
    if (motorRunning) { publishAck(id, false, "Stop the motor before changing thresholds"); return; }
    if ((amps != currentThreshold || vibration != vibrationThreshold) && !saveThresholds(amps, vibration)) {
      publishAck(id, false, "Could not save thresholds to flash"); return;
    }
    currentThreshold = amps;
    vibrationThreshold = vibration;
    enqueueEvent("thresholds_updated", "Current and vibration thresholds updated");
    publishStatePending = true;
  } else {
    publishAck(id, false, "Unknown action"); return;
  }
  publishState();
  publishAck(id, true);
}

void processIncoming() {
  if (!incomingReady) return;
  JsonDocument doc;
  const DeserializationError error = deserializeJson(doc, incomingBuffer, incomingLength);
  const String topic = incomingTopic;
  const bool retained = incomingRetained;
  incomingReady = false;
  if (error) return;
  if (topic == topicControl) {
    handleControl(doc, retained);
  } else if (topic == topicTimeResponse && !retained && timeNonce.length()) {
    const String nonce = doc["nonce"] | "";
    const uint64_t epoch = doc["epochMs"] | uint64_t(0);
    const uint32_t rtt = millis() - timeRequestAt;
    if (nonce == timeNonce && rtt < 3000 && epoch > 1700000000000ULL) {
      clockEpochAtSync = epoch + rtt / 2;
      clockMillisAtSync = millis();
      timeNonce = "";
      Serial.println("Device clock synchronized with laptop");
    }
  }
}

void onMessage(char* topic, char* payload, AsyncMqttClientMessageProperties properties,
               size_t len, size_t index, size_t total) {
  if (total > MAX_COMMAND_BYTES || incomingReady) return;
  if (index == 0) {
    receiveLength = 0;
    receivingTopic = topic;
    receivingRetained = properties.retain;
  }
  if (receivingTopic != topic || index != receiveLength || index + len > total) return;
  memcpy(receiveBuffer + index, payload, len);
  receiveLength += len;
  if (receiveLength == total) {
    receiveBuffer[total] = '\0';
    memcpy(incomingBuffer, receiveBuffer, total + 1);
    incomingLength = total;
    incomingTopic = receivingTopic;
    incomingRetained = receivingRetained;
    incomingReady = true;
  }
}

void serviceNetworking() {
  const uint32_t now = millis();
  if (WiFi.status() != WL_CONNECTED) {
    if (uint32_t(now - lastWifiAttemptAt) > 10000) {
      lastWifiAttemptAt = now;
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    return;
  }
  if (!mqtt.connected()) {
    if (mqttConnecting && uint32_t(now - lastMqttAttemptAt) > 12000) {
      // Recover even when a DNS/TCP failure provides no disconnect callback.
      mqtt.disconnect(true);
      mqttConnecting = false;
      lastMqttAttemptAt = now;
    }
    if (!mqttConnecting && uint32_t(now - lastMqttAttemptAt) > 5000) {
      lastMqttAttemptAt = now;
      mqttConnecting = true;
      mqtt.connect();  // Asynchronous; loop keeps monitoring.
    }
    return;
  }
  if (!mqttWasConnected) {
    mqttWasConnected = true;
    publishStatePending = true;
    lastTelemetryAt = now - 1000;
    lastTimeAttemptAt = now - 30001;
    enqueueEvent("connected", "MQTT connected; motor state preserved");
  }
  if (uint32_t(now - lastTimeAttemptAt) > (epochMillis() ? 60000UL : 5000UL)) {
    lastTimeAttemptAt = now;
    timeNonce = String(bootId, HEX) + "-" + String(now) + "-" + String(ESP.random());
    timeRequestAt = now;
    JsonDocument doc;
    doc["nonce"] = timeNonce;
    publishDocument(topicTimeRequest, doc);
  }
  if (publishStatePending) publishState();
  if (uint32_t(now - lastTelemetryAt) >= 1000) {
    lastTelemetryAt = now;
    ++sequenceNumber;
    JsonDocument doc;
    fillTelemetry(doc.to<JsonObject>());
    publishDocument(topicTelemetry, doc);
  }
  // Bound event traffic to one QoS1 event in flight, preserving RAM during outages.
  if (eventCount && !pendingEventPacket && ESP.getFreeHeap() > 14000) {
    pendingEventPacket = mqtt.publish(topicEvents.c_str(), 1, false, eventQueue[eventHead].json);
    pendingEventAt = now;
  }
  if (pendingEventPacket && uint32_t(now - pendingEventAt) > 10000) {
    // Force reconnection; resend can duplicate event ID, which backend can deduplicate.
    mqtt.disconnect(true);
  }
}
}  // namespace

void setup() {
  // First executable instructions prevent software-induced startup relay pulses.
  digitalWrite(RELAY_PIN, LOW);
  pinMode(RELAY_PIN, OUTPUT);
  Serial.begin(115200);
  bootId = ESP.random() ^ ESP.getChipId() ^ ESP.getCycleCount();
  loadThresholds();
  Wire.begin(D2, D1);
  Wire.setClock(100000);
  Wire.setClockStretchLimit(1500);  // Bound stalled I2C reads.
  mpuConfigured = configureMpu();
  if (!mpuConfigured) latchFault("sensor", "MPU6050 not detected at startup");
  enqueueEvent("boot", "Controller booted; motor held OFF during calibration");

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCredentials(MQTT_USERNAME, MQTT_PASSWORD);
  mqtt.setClientId("industry-machine-01");
  mqtt.setCleanSession(true);
  mqtt.setKeepAlive(10);
  mqtt.setWill(topicState.c_str(), 1, true, "{\"online\":false}");
  mqtt.onMessage(onMessage);
  mqtt.onConnect([](bool) {
    mqttConnecting = false;
    mqtt.subscribe(topicControl.c_str(), 1);
    mqtt.subscribe(topicTimeResponse.c_str(), 0);
  });
  mqtt.onDisconnect([](AsyncMqttClientDisconnectReason) {
    mqttConnecting = false;
    mqttWasConnected = false;
    pendingEventPacket = 0;
    timeNonce = "";
    lastMqttAttemptAt = millis();
  });
  mqtt.onPublish([](uint16_t id) {
    if (pendingEventPacket && id == pendingEventPacket && eventCount) {
      eventHead = (eventHead + 1) % EVENT_CAPACITY;
      --eventCount;
      pendingEventPacket = 0;
    }
  });
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  gotIpHandler = WiFi.onStationModeGotIP([](const WiFiEventStationModeGotIP&) {
    Serial.print("Wi-Fi connected: "); Serial.println(WiFi.localIP());
    lastMqttAttemptAt = millis() - 5001;
  });
  disconnectedHandler = WiFi.onStationModeDisconnected([](const WiFiEventStationModeDisconnected&) {
    mqttConnecting = false;
    mqttWasConnected = false;
    // Deliberately no motor change: local protection continues through Wi-Fi loss.
  });
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWifiAttemptAt = millis();
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");  // Optional online fallback.
}

void loop() {
  const uint32_t now = millis();
  // Sensor checks have priority over command handling and network publishing.
  if (uint32_t(now - lastSampleAt) >= SAMPLE_MS) {
    lastSampleAt = now;
    sampleSensors();
  }
  if (!mpuConfigured && !motorRunning && uint32_t(now - lastMpuAttemptAt) > 2000) {
    lastMpuAttemptAt = now;
    mpuConfigured = configureMpu();
  }
  processIncoming();
  serviceNetworking();
  yield();  // Feed ESP8266 background work without a blocking delay.
}
