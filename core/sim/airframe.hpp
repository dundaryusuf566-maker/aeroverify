#pragma once

// Airframe catalogue (mass, inertia, thrust, drag) — quad drag calibrated against ArduPilot SITL.

#include <string>

namespace aeroverify::sim {

struct AirframeSpec {
  std::string id = "quadcopter_x";
  std::string label = "Quadcopter X4";
  uint8_t mavType = 2;              // MAV_TYPE_QUADROTOR
  int rotorCount = 4;
  double baseMassKg = 1.80;
  double Ixx = 0.029;
  double Iyy = 0.029;
  double Izz = 0.055;
  double armEff = 0.1697;
  double tauMotor = 0.030;
  double kDragXy = 0.032;
  double kDragZ = 0.055;
  double maxMotorThrustNom = 10.4;
  double torqueYawMax = 0.65;
  double motorFaultAttenuation = 1.0;
  double wingLiftUnloadMax = 0.0;
  double wingTransitionAirspeedMps = 0.0;
  double powerDrawScale = 1.0;
  double cruiseSpeedBoost = 1.0;
  double capScale = 1.0;
  // Linear (rotor momentum) horizontal drag, N per m/s of airspeed. Zero keeps the pure quadratic model.
  double kDragLinXy = 0.0;
};

inline std::string normalizeAirframeType(const std::string& raw) {
  if (raw == "hexacopter_heavy" || raw == "fixed_wing" || raw == "vtol_quadplane") {
    return raw;
  }
  return "quadcopter_x";
}

// Turkish display label for an airframe id (the spec table itself is in English).
inline std::string airframeLabelTr(const std::string& id, const std::string& englishLabel) {
  if (id == "hexacopter_heavy") return "Hexacopter H6 Ağır Yük";
  if (id == "fixed_wing") return "Sabit Kanat İHA (Fixed-Wing)";
  if (id == "vtol_quadplane") return "QuadPlane VTOL Hibrit";
  return englishLabel;
}

inline AirframeSpec resolveAirframeSpecEn(const std::string& rawType) {
  const std::string id = normalizeAirframeType(rawType);
  if (id == "hexacopter_heavy") {
    return {
        "hexacopter_heavy", "Hexacopter H6 Heavy Lift", 13 /*MAV_TYPE_HEXAROTOR*/, 6,
        3.20, 0.054, 0.054, 0.102, 0.225, 0.036, 0.042, 0.072,
        19.6, 1.12, 0.60, 0.0, 0.0, 1.12, 0.94, 1.65,
    };
  }
  if (id == "fixed_wing") {
    return {
        // Fixed-wing flight itself is simulated by core/sim/fixed_wing.hpp (calibrated against ArduPlane SITL);
        // the rotor-style constants below only feed shared bookkeeping.
        "fixed_wing", "Fixed-Wing UAV", 1 /*MAV_TYPE_FIXED_WING*/, 1,
        2.00, 0.040, 0.050, 0.080, 0.235, 0.034, 0.014, 0.090,
        13.2, 0.85, 0.88, 0.56, 4.0, 0.72, 1.38, 1.20,
    };
  }
  if (id == "vtol_quadplane") {
    return {
        "vtol_quadplane", "QuadPlane VTOL Hybrid", 22 /*MAV_TYPE_VTOL_TILTROTOR*/, 5,
        3.05, 0.052, 0.062, 0.104, 0.215, 0.036, 0.020, 0.078,
        18.4, 1.04, 0.82, 0.44, 5.5, 0.92, 1.24, 1.48,
    };
  }
  // Quadcopter X4 drag calibrated against the ArduPilot SITL multicopter frame (SIM_FRAME_* defaults:
  // 45° lean ⇒ 15 m/s; momentum drag ≈ 0.20 /s, bluff-body ≈ 0.034 /m per kg), measured with
  // run_sitl_fidelity_benchmark. The former 0.032 N/(m/s)² under-predicted drag by ~2.5×.
  AirframeSpec quad{};
  quad.kDragXy = 0.060;
  quad.kDragLinXy = 0.36;
  return quad;
}

// Airframe spec with its display label in the requested language ("en" or "tr").
inline AirframeSpec resolveAirframeSpec(const std::string& rawType, const std::string& lang = "en") {
  AirframeSpec af = resolveAirframeSpecEn(rawType);
  if (lang == "tr") af.label = airframeLabelTr(af.id, af.label);
  return af;
}

}  // namespace aeroverify::sim
