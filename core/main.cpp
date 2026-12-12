#include <iostream>
#include <iterator>
#include <string>

#include "physics_engine.hpp"

int main(int argc, char** argv) {
  std::string scenarioId = "nominal_hover";
  bool readStdin = false;
  std::string lang = "en";

  for (int i = 1; i < argc; ++i) {
    std::string arg = argv[i];
    if (arg == "--stdin") {
      readStdin = true;
    } else if (arg == "--scenario" && i + 1 < argc) {
      scenarioId = argv[++i];
    } else if (arg == "--lang" && i + 1 < argc) {
      lang = argv[++i];
    } else if (arg == "--list-scenarios") {
      std::cout << "[\"nominal_hover\",\"pid_oscillation_step\",\"wind_energy_crisis\",\"gps_denied_urban\",\"actuator_sensor_fault\",\"mission_geofence_rtl\"]\n";
      return 0;
    }
  }

  aeroverify::sim::ScenarioConfig cfg;
  if (readStdin) {
    std::string input((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
    cfg = aeroverify::sim::parseConfigFromJson(input);
  } else {
    cfg = aeroverify::sim::presetScenario(scenarioId);
    if (lang == "tr") {
      cfg.lang = "tr";
      cfg.name = aeroverify::sim::scenarioNameTr(cfg.scenarioId, cfg.name);
    }
  }

  const auto report = aeroverify::sim::runSimulation(cfg);
  std::cout << aeroverify::sim::serializeReportJson(report) << "\n";
  return 0;
}
