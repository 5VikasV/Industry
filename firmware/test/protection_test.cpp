#include "SafetyRules.h"
#include <cassert>
#include <iostream>
#include <limits>

int main() {
  using namespace SafetyRules;
  assert(validThresholds(0.05f, 0.01f));
  assert(validThresholds(5.0f, 4.0f));
  assert(!validThresholds(0.049f, 0.3f));
  assert(!validThresholds(1.0f, 4.1f));
  assert(!validThresholds(std::numeric_limits<float>::quiet_NaN(), 0.3f));
  assert(!freshCommand(0, 5000));
  assert(!freshCommand(1000, 1000));
  assert(!freshCommand(1000, 999));
  assert(!freshCommand(1000, 31001));
  assert(freshCommand(1000, 31000));

  ThresholdDetector detector;
  for (int i = 0; i < 4; ++i) assert(detector.sample(1.3f, 0.1f, 1.2f, 0.35f) == Fault::None);
  assert(detector.sample(1.3f, 0.1f, 1.2f, 0.35f) == Fault::Overcurrent);
  detector.reset();
  for (int i = 0; i < 4; ++i) assert(detector.sample(0.4f, 0.5f, 1.2f, 0.35f) == Fault::None);
  assert(detector.sample(0.4f, 0.5f, 1.2f, 0.35f) == Fault::Vibration);
  detector.reset();
  // A return below the threshold breaks the consecutive-sample requirement.
  for (int i = 0; i < 4; ++i) detector.sample(1.3f, 0.1f, 1.2f, 0.35f);
  assert(detector.sample(0.4f, 0.1f, 1.2f, 0.35f) == Fault::None);
  assert(detector.sample(1.3f, 0.1f, 1.2f, 0.35f) == Fault::None);
  assert(detector.sample(std::numeric_limits<float>::infinity(), 0, 1.2f, 0.35f) == Fault::Sensor);
  detector.reset();
  // Exactly at a threshold is permitted; crossing it triggers the hold counter.
  for (int i = 0; i < 20; ++i) assert(detector.sample(1.2f, 0.35f, 1.2f, 0.35f) == Fault::None);
  // Saturation prevents a persistent condition overflowing the sample counter.
  for (int i = 0; i < 1000; ++i) detector.sample(1.3f, 0.1f, 1.2f, 0.35f);
  assert(detector.sample(1.3f, 0.1f, 1.2f, 0.35f) == Fault::Overcurrent);
  std::cout << "Firmware portable safety rules passed\n";
}
