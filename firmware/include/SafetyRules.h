#pragma once
#include <cmath>
#include <cstdint>

// Portable rules used by both ESP8266 firmware and the native C++ test.
namespace SafetyRules {
enum class Fault { None, Overcurrent, Vibration, Sensor };

inline bool validThresholds(float amps, float vibration) {
  return std::isfinite(amps) && std::isfinite(vibration) &&
         amps >= 0.05f && amps <= 5.0f && vibration >= 0.01f && vibration <= 4.0f;
}

inline bool freshCommand(uint64_t now, uint64_t expiry) {
  return now != 0 && expiry > now && expiry - now <= 30000ULL;
}

class ThresholdDetector {
 public:
  void reset() { currentSamples_ = vibrationSamples_ = 0; }

  Fault sample(float current, float vibration, float currentLimit, float vibrationLimit) {
    if (!std::isfinite(current) || !std::isfinite(vibration) ||
        !validThresholds(currentLimit, vibrationLimit)) return Fault::Sensor;
    currentSamples_ = current > currentLimit ? cappedIncrement(currentSamples_) : 0;
    vibrationSamples_ = vibration > vibrationLimit ? cappedIncrement(vibrationSamples_) : 0;
    if (currentSamples_ >= 5) return Fault::Overcurrent;
    if (vibrationSamples_ >= 5) return Fault::Vibration;
    return Fault::None;
  }

 private:
  static uint8_t cappedIncrement(uint8_t value) { return value < 5 ? value + 1 : 5; }
  uint8_t currentSamples_ = 0;
  uint8_t vibrationSamples_ = 0;
};
}  // namespace SafetyRules
