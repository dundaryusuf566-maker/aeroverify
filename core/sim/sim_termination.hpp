#pragma once

// End-of-step checks: controlled failsafe touchdown and crash detection.

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 8 — touchdown / crash; returns false to stop the run
inline bool Simulation::checkTermination(double t) {
  // Controlled touchdown in a LAND failsafe: disarm and end the run (not a crash)
  if (landDescentMps > 0.0 && -st.d <= 0.6 && std::fabs(st.vd) < 1.2) {
    landed = true;
    pushEvent(t, "INFO", "LANDED", "Failsafe landing completed; motors disarmed");
    return false;
  }

  // Check ground impact or extreme flip crash
  if (-st.d <= 0.4 || std::fabs(st.roll) > 1.28 || std::fabs(st.pitch) > 1.28) {
    crashed = true;
    pushEvent(t, "CRITICAL", "CRASH_DETECTED", "Vehicle lost stability or impacted terrain");
    return false;
  }
  return true;
}

}  // namespace aeroverify::sim
