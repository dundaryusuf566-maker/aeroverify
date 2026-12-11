#pragma once

// AeroVerify C++20 SITL kernel — public entry point.
//
// The kernel is split into focused headers under core/sim/ (see core/sim/README.md for the map);
// this umbrella header keeps the original API: presetScenario(), parseConfigFromJson(),
// runSimulation() and serializeReportJson().

#include "sim/math.hpp"
#include "sim/types.hpp"
#include "sim/airframe.hpp"
#include "sim/scenarios.hpp"
#include "sim/config_json.hpp"
#include "sim/simulation_run.hpp"
#include "sim/report_json.hpp"

namespace aeroverify::sim {

inline SimulationReport runSimulation(const ScenarioConfig& cfg) {
  Simulation simulation(cfg);
  return simulation.run();
}

}  // namespace aeroverify::sim
