#pragma once

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <sstream>
#include <string>
#include <vector>

#include "json_lite.hpp"
#include "mavlink_v2.hpp"

namespace aeroverify::sim {

constexpr double kPi = 3.14159265358979323846;
constexpr double kDegToRad = kPi / 180.0;
constexpr double kRadToDeg = 180.0 / kPi;
constexpr double kGravity = 9.80665;

inline double clampVal(double v, double lo, double hi) {
  return std::max(lo, std::min(hi, v));
}

inline double wrapPi(double a) {
  while (a > kPi) a -= 2.0 * kPi;
  while (a < -kPi) a += 2.0 * kPi;
  return a;
}

// Deterministic xorshift64* PRNG for reproducible turbulence & sensor noise
class Rng {
 public:
  explicit Rng(uint64_t seed) : state_(seed == 0 ? 0x9E3779B97F4A7C15ULL : seed) {}

  double uniform() {
    uint64_t x = state_;
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    state_ = x;
    return static_cast<double>((x * 2685821657736338717ULL) >> 11) * (1.0 / 9007199254740992.0);
  }

  double normal() {
    double u1 = std::max(1e-12, uniform());
    double u2 = uniform();
    return std::sqrt(-2.0 * std::log(u1)) * std::cos(2.0 * kPi * u2);
  }

 private:
  uint64_t state_;
};

struct PidConfig {
  // Attitude angle outer loop
  double rollP = 5.2;
  double pitchP = 5.2;
  double yawP = 2.8;

  // Angular rate inner PID
  double rateP = 0.21;
  double rateI = 0.08;
  double rateD = 0.012;
  double yawRateP = 0.28;
  double yawRateD = 0.008;

  // Altitude & Position loops
  double altP = 1.6;
  double velZP = 2.8;
  double velZI = 0.45;
  double velZD = 0.08;
  double posP = 0.95;
  double velXyP = 2.4;

  // Envelope limits & failsafe policy
  double maxTiltDeg = 28.0;
  double maxHorizSpeedMps = 7.5;
  double maxClimbSpeedMps = 3.5;
  double batteryFailsafeV = 13.4;       // 4S default (3.35V/cell)
  std::string batteryFailsafeAction = "NONE";  // NONE | RTL | LAND | ECO_RTL
  double energyEcoTiltDeg = 18.0;
  std::string gpsFailsafeAction = "NONE";      // NONE | ALT_HOLD_BRAKE | OPTICAL_FLOW_FALLBACK | LAND
  bool opticalFlowEnabled = false;
  double ekfInnovationGate = 3.5;

  // Hardware & sensor fault mitigations
  bool rangefinderEnabled = false;             // LiDAR / optical rangefinder rejects barometer drift
  std::string compassFailsafeAction = "NONE";  // NONE | GSF_YAW_RESET
  bool motorCompensationEnabled = false;       // Adaptive mixer compensation + derating on motor fault

  // Geofence & No-Fly Zone avoidance policy
  std::string geofenceAction = "NONE";         // NONE | CLAMP_RTL | AVOID_AND_CLAMP
};

struct Waypoint {
  double northM = 0.0;
  double eastM = 0.0;
  double altM = 20.0;
  double holdS = 0.0;
};

struct NoFlyZone {
  double centerNorthM = 0.0;
  double centerEastM = 0.0;
  double radiusM = 8.0;
};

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

inline AirframeSpec resolveAirframeSpec(const std::string& rawType) {
  const std::string id = normalizeAirframeType(rawType);
  if (id == "hexacopter_heavy") {
    return {
        "hexacopter_heavy", "Hexacopter H6 Ağır Yük", 13 /*MAV_TYPE_HEXAROTOR*/, 6,
        3.20, 0.054, 0.054, 0.102, 0.225, 0.036, 0.042, 0.072,
        19.6, 1.12, 0.60, 0.0, 0.0, 1.12, 0.94, 1.65,
    };
  }
  if (id == "fixed_wing") {
    return {
        "fixed_wing", "Sabit Kanat İHA (Fixed-Wing)", 1 /*MAV_TYPE_FIXED_WING*/, 1,
        2.25, 0.040, 0.050, 0.080, 0.235, 0.034, 0.014, 0.090,
        13.2, 0.85, 0.88, 0.56, 4.0, 0.72, 1.38, 1.20,
    };
  }
  if (id == "vtol_quadplane") {
    return {
        "vtol_quadplane", "QuadPlane VTOL Hibrit", 22 /*MAV_TYPE_VTOL_TILTROTOR*/, 5,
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

struct ScenarioConfig {
  std::string scenarioId = "custom";
  std::string name = "Custom SITL Scenario";
  std::string airframeType = "quadcopter_x";
  double durationS = 24.0;
  double dtS = 0.0025;          // 400 Hz RK4 inner physics loop
  double telemetryHz = 10.0;    // 10 Hz telemetry logging
  uint64_t seed = 42;

  // Mission target (NED: North, East, AltUp in meters)
  double startNorthM = 0.0;
  double startEastM = 0.0;
  double startAltM = 18.0;
  double targetNorthM = 45.0;
  double targetEastM = 0.0;
  double targetAltM = 20.0;

  // Optional attitude step response test
  double stepRollDeg = 0.0;
  double stepStartS = 3.0;
  double stepDurationS = 5.0;

  // Wind & Dryden-like turbulence
  double windNorthMps = 0.0;
  double windEastMps = 0.0;
  double windDownMps = 0.0;
  double turbulenceIntensity = 0.4;
  double gustStartS = -1.0;
  double gustDurationS = 0.0;
  double gustNorthMps = 0.0;
  double gustEastMps = 0.0;
  double gustDownMps = 0.0;

  // Battery & propulsion fault parameters (4S LiPo default)
  int batteryCells = 4;
  double batteryCapacityMah = 4500.0;
  double initialSoc = 0.78;
  double internalResistanceOhm = 0.042;
  double payloadMassKg = 0.0;

  // GPS & IMU fault parameters
  double gpsDropoutStartS = -1.0;
  double gpsDropoutDurationS = 0.0;
  double imuAccelBiasMps2 = 0.14;
  double imuGyroBiasRps = 0.008;

  // Deep hardware & sensor fault injection
  int motorFaultIdx = -1;            // 0..3 or -1 (disabled)
  double motorEfficiency = 1.0;      // 0.55..1.0 thrust scaling on faulted rotor
  double motorFaultStartS = -1.0;    // onset time in seconds
  double baroDriftMps = 0.0;         // barometer altitude bias drift (m/s), -0.6..+0.6
  double baroFaultStartS = -1.0;
  double compassBiasDeg = 0.0;       // magnetometer heading interference (deg), -45..+45
  double windShearMpsPer10m = 0.0;   // vertical wind shear gradient per 10m altitude above 10m

  // Pass/Fail Safety Envelope Criteria
  double maxAllowedOvershootPct = 22.0;
  double maxAllowedSettlingS = 2.8;
  double maxAllowedOscillationIdx = 18.0;
  double minAllowedBatteryV = 12.8;
  double maxAllowedMotorSatPct = 94.0;
  double maxAllowedAltErrorM = 3.5;
  double maxAllowedEkfDriftM = 4.0;
  double maxAllowedYawErrorDeg = 18.0;
  double minSafeAltM = 2.0;

  // Multi-waypoint mission & geofence geometry
  std::vector<Waypoint> waypoints;
  double geofenceRadiusM = 0.0;   // 0 = disabled
  double geofenceMaxAltM = 0.0;   // 0 = disabled
  std::vector<NoFlyZone> noFlyZones;

  PidConfig pid;
};

struct State6Dof {
  // Position in NED (meters)
  double n = 0.0, e = 0.0, d = -18.0;
  // Ground velocity in NED (m/s)
  double vn = 0.0, ve = 0.0, vd = 0.0;
  // Euler angles ZYX (rad): roll (phi), pitch (theta), yaw (psi)
  double roll = 0.0, pitch = 0.0, yaw = 0.0;
  // Body angular rates (rad/s)
  double p = 0.0, q = 0.0, r = 0.0;
  // Normalized motor outputs [0..1] (with ESC lag)
  std::array<double, 4> motor = {0.46, 0.46, 0.46, 0.46};
};

struct TelemetrySample {
  double tS = 0.0;
  double northM = 0.0;
  double eastM = 0.0;
  double altM = 0.0;
  double targetNorthM = 0.0;
  double targetEastM = 0.0;
  double targetAltM = 0.0;
  double speedMps = 0.0;
  double rollDeg = 0.0;
  double pitchDeg = 0.0;
  double yawDeg = 0.0;
  double rollCmdDeg = 0.0;
  double pitchCmdDeg = 0.0;
  double windSpeedMps = 0.0;
  double batteryV = 15.0;
  double currentA = 14.0;
  double socPct = 80.0;
  double motorSatPct = 46.0;
  std::array<double, 4> motors = {0.46, 0.46, 0.46, 0.46};
  int gpsFix = 3;
  int satellites = 12;
  double ekfDriftM = 0.0;
  double ekfPosVar = 0.04;
  std::string flightMode = "AUTO_MISSION";
};

struct SimEvent {
  double tS = 0.0;
  std::string severity = "INFO";  // INFO | WARN | CRITICAL
  std::string code;
  std::string message;
};

struct SimMetrics {
  double maxRollDeg = 0.0;
  double maxPitchDeg = 0.0;
  double rollOvershootPct = 0.0;
  double settlingTimeS = 0.0;
  double oscillationIndex = 0.0;
  double rmsAttitudeErrDeg = 0.0;
  double minBatteryV = 99.0;
  double endSocPct = 100.0;
  double peakCurrentA = 0.0;
  double maxMotorSaturationPct = 0.0;
  double maxAltitudeErrorM = 0.0;
  double minAltitudeM = 999.0;
  double maxHorizontalErrorM = 0.0;
  double finalGoalDistM = 0.0;
  double maxEkfDriftM = 0.0;
  double maxEkfPosVariance = 0.0;
  double maxYawErrorDeg = 0.0;
  double baroBiasPeakM = 0.0;
  bool motorFaultActive = false;
  double gpsDropoutDurationS = 0.0;
  bool crashed = false;
  bool brownout = false;
  bool rtlTriggered = false;
  bool gpsFailsafeTriggered = false;
  int waypointsTotal = 0;
  int waypointsReached = 0;
  bool geofenceBreached = false;
  int geofenceBreachCount = 0;
  double maxGeofenceExcursionM = 0.0;
  bool noFlyZoneBreached = false;
  double minNoFlyClearanceM = 999.0;
  int mavlinkFramesGenerated = 0;
  int mavlinkCrcValidCount = 0;
  int simSteps = 0;
  double computeTimeMs = 0.0;
};

struct SimulationReport {
  ScenarioConfig config;
  bool passed = false;
  std::string verdict = "FAIL";
  int score = 0;
  std::vector<std::string> failureReasons;
  std::vector<std::string> rootCauses;
  SimMetrics metrics;
  std::vector<TelemetrySample> telemetry;
  std::vector<mavlink::EncodedFrame> mavlinkFrames;
  std::vector<SimEvent> events;
};

inline ScenarioConfig presetScenario(const std::string& id) {
  ScenarioConfig sc;
  sc.scenarioId = id;

  if (id == "pid_oscillation_step") {
    sc.name = "Agresif PID Salınım & Step Yanıtı Testi";
    sc.durationS = 12.0;
    sc.startNorthM = 0.0;
    sc.startEastM = 0.0;
    sc.startAltM = 15.0;
    sc.targetNorthM = 0.0;
    sc.targetEastM = 0.0;
    sc.targetAltM = 15.0;
    sc.stepRollDeg = 16.0;
    sc.stepStartS = 1.5;
    sc.stepDurationS = 4.5;
    sc.windNorthMps = 1.5;
    sc.windEastMps = 1.0;
    sc.turbulenceIntensity = 0.25;
    sc.initialSoc = 0.88;
    // Deliberately mistuned: over-aggressive outer angle P & rate I with under-damped rate D
    sc.pid.rollP = 11.5;
    sc.pid.pitchP = 11.5;
    sc.pid.rateP = 0.11;
    sc.pid.rateI = 0.42;
    sc.pid.rateD = 0.0002;
    sc.pid.maxTiltDeg = 28.0;
    sc.maxAllowedOvershootPct = 16.0;
    sc.maxAllowedSettlingS = 2.0;
    sc.maxAllowedOscillationIdx = 14.0;
    return sc;
  }

  if (id == "wind_energy_crisis") {
    sc.name = "Şiddetli Karşı Rüzgar & Batarya Voltaj Düşümü";
    sc.durationS = 24.0;
    sc.startNorthM = 0.0;
    sc.startEastM = 0.0;
    sc.startAltM = 22.0;
    sc.targetNorthM = 85.0;
    sc.targetEastM = 10.0;
    sc.targetAltM = 22.0;
    sc.windNorthMps = -9.5;   // Strong 34 km/h headwind blowing South
    sc.windEastMps = -2.5;
    sc.turbulenceIntensity = 0.85;
    sc.gustStartS = 4.0;
    sc.gustDurationS = 10.0;
    sc.gustNorthMps = -6.5;   // Peak 16 m/s (~58 km/h) gust
    sc.gustEastMps = -1.5;
    sc.gustDownMps = 0.9;     // Downdraft
    sc.batteryCells = 4;
    sc.batteryCapacityMah = 4200.0;
    sc.initialSoc = 0.60;     // Mid-mission pack under heavy wind load
    sc.internalResistanceOhm = 0.048;
    sc.payloadMassKg = 0.25;
    // Risky default config: high cruise speed, aggressive tilt, no battery failsafe
    sc.pid.maxTiltDeg = 36.0;
    sc.pid.maxHorizSpeedMps = 11.5;
    sc.pid.batteryFailsafeV = 12.0;
    sc.pid.batteryFailsafeAction = "NONE";
    sc.pid.energyEcoTiltDeg = 16.0;
    sc.minAllowedBatteryV = 12.8;
    sc.maxAllowedMotorSatPct = 92.0;
    sc.maxAllowedAltErrorM = 3.5;
    return sc;
  }

  if (id == "gps_denied_urban") {
    sc.name = "Kentsel Kanyon GPS Kesintisi & EKF Sapması";
    sc.durationS = 22.0;
    sc.startNorthM = 0.0;
    sc.startEastM = 0.0;
    sc.startAltM = 18.0;
    sc.targetNorthM = 32.0;
    sc.targetEastM = 10.0;
    sc.targetAltM = 18.0;
    sc.windNorthMps = -4.0;
    sc.windEastMps = 3.5;
    sc.turbulenceIntensity = 0.55;
    sc.initialSoc = 0.80;
    sc.gpsDropoutStartS = 4.0;
    sc.gpsDropoutDurationS = 11.0;
    sc.imuAccelBiasMps2 = 0.18;
    sc.imuGyroBiasRps = 0.010;
    // Risky default: no GPS failsafe, no optical flow
    sc.pid.gpsFailsafeAction = "NONE";
    sc.pid.opticalFlowEnabled = false;
    sc.pid.maxTiltDeg = 24.0;
    sc.pid.maxHorizSpeedMps = 6.5;
    sc.maxAllowedEkfDriftM = 3.8;
    return sc;
  }

  if (id == "actuator_sensor_fault") {
    sc.name = "Motor Güç Kaybı, Barometre Kayması & Pusula Paraziti";
    sc.durationS = 20.0;
    sc.startNorthM = 0.0;
    sc.startEastM = 0.0;
    sc.startAltM = 18.0;
    sc.targetNorthM = 36.0;
    sc.targetEastM = 6.0;
    sc.targetAltM = 20.0;
    sc.windNorthMps = -4.5;
    sc.windEastMps = 2.0;
    sc.windShearMpsPer10m = 1.6;
    sc.turbulenceIntensity = 0.45;
    sc.initialSoc = 0.84;
    // Compound hardware & sensor faults:
    // M2 loses 22% thrust at t=2.5s, barometer drifts +0.34 m/s at t=2.0s, compass biased +28 deg
    sc.motorFaultIdx = 1;
    sc.motorEfficiency = 0.78;
    sc.motorFaultStartS = 2.5;
    sc.baroDriftMps = 0.34;
    sc.baroFaultStartS = 2.0;
    sc.compassBiasDeg = 28.0;
    // Unmitigated baseline configuration
    sc.pid.maxTiltDeg = 28.0;
    sc.pid.maxHorizSpeedMps = 8.0;
    sc.pid.rangefinderEnabled = false;
    sc.pid.compassFailsafeAction = "NONE";
    sc.pid.motorCompensationEnabled = false;
    sc.maxAllowedMotorSatPct = 92.0;
    sc.maxAllowedAltErrorM = 3.0;
    sc.maxAllowedYawErrorDeg = 14.0;
    return sc;
  }

  if (id == "mission_geofence_rtl") {
    sc.name = "Çoklu Waypoint Görevi, Geofence & Yasak Bölge Kaçınması";
    sc.durationS = 34.0;
    sc.startNorthM = 0.0;
    sc.startEastM = 0.0;
    sc.startAltM = 18.0;
    sc.targetNorthM = 0.0;
    sc.targetEastM = 0.0;
    sc.targetAltM = 18.0;
    sc.windNorthMps = -5.0;
    sc.windEastMps = 1.8;
    sc.turbulenceIntensity = 0.42;
    sc.initialSoc = 0.74;
    sc.geofenceRadiusM = 46.0;
    sc.geofenceMaxAltM = 26.0;
    sc.waypoints = {
        {28.0, 0.0, 20.0, 0.15},
        {28.0, 28.0, 22.0, 0.15},
        {2.0, 26.0, 20.0, 0.15},
        {0.0, 0.0, 18.0, 0.0},
    };
    sc.noFlyZones = {
        {28.0, 14.0, 7.5},
    };
    // Unmitigated baseline: geofence avoidance disabled -> breaches NFZ directly on WP1->WP2 leg
    sc.pid.geofenceAction = "NONE";
    sc.pid.maxTiltDeg = 26.0;
    sc.pid.maxHorizSpeedMps = 7.2;
    sc.pid.batteryFailsafeV = 13.2;
    sc.pid.batteryFailsafeAction = "ECO_RTL";
    sc.maxAllowedAltErrorM = 3.8;
    return sc;
  }

  // nominal_hover default
  sc.scenarioId = "nominal_hover";
  sc.name = "Nominal Uçuş & Referans Doğrulama";
  sc.durationS = 18.0;
  sc.startNorthM = 0.0;
  sc.startEastM = 0.0;
  sc.startAltM = 15.0;
  sc.targetNorthM = 30.0;
  sc.targetEastM = 8.0;
  sc.targetAltM = 17.0;
  sc.windNorthMps = -3.0;
  sc.windEastMps = 1.5;
  sc.turbulenceIntensity = 0.30;
  sc.initialSoc = 0.86;
  sc.pid.maxTiltDeg = 22.0;
  sc.pid.maxHorizSpeedMps = 6.5;
  sc.pid.batteryFailsafeV = 13.4;
  sc.pid.batteryFailsafeAction = "ECO_RTL";
  sc.pid.gpsFailsafeAction = "OPTICAL_FLOW_FALLBACK";
  sc.pid.opticalFlowEnabled = true;
  return sc;
}

inline ScenarioConfig parseConfigFromJson(const std::string& rawJson) {
  const json::Value root = json::parse(rawJson);
  std::string presetId = root.get("scenarioId").asString("nominal_hover");
  ScenarioConfig sc = presetScenario(presetId);

  if (root.has("name")) sc.name = root.get("name").asString(sc.name);
  if (root.has("airframeType")) {
    sc.airframeType = normalizeAirframeType(root.get("airframeType").asString("quadcopter_x"));
  }
  sc.durationS = clampVal(root.get("durationS").asDouble(sc.durationS), 4.0, 60.0);
  sc.telemetryHz = clampVal(root.get("telemetryHz").asDouble(sc.telemetryHz), 2.0, 25.0);
  sc.seed = static_cast<uint64_t>(std::max(1, root.get("seed").asInt(static_cast<int>(sc.seed))));

  sc.startNorthM = clampVal(root.get("startNorthM").asDouble(sc.startNorthM), -500.0, 500.0);
  sc.startEastM = clampVal(root.get("startEastM").asDouble(sc.startEastM), -500.0, 500.0);
  sc.startAltM = clampVal(root.get("startAltM").asDouble(sc.startAltM), 2.0, 150.0);
  sc.targetNorthM = clampVal(root.get("targetNorthM").asDouble(sc.targetNorthM), -500.0, 500.0);
  sc.targetEastM = clampVal(root.get("targetEastM").asDouble(sc.targetEastM), -500.0, 500.0);
  sc.targetAltM = clampVal(root.get("targetAltM").asDouble(sc.targetAltM), 2.0, 150.0);

  sc.stepRollDeg = clampVal(root.get("stepRollDeg").asDouble(sc.stepRollDeg), -35.0, 35.0);
  sc.stepStartS = clampVal(root.get("stepStartS").asDouble(sc.stepStartS), 0.5, 40.0);
  sc.stepDurationS = clampVal(root.get("stepDurationS").asDouble(sc.stepDurationS), 0.5, 20.0);

  sc.windNorthMps = clampVal(root.get("windNorthMps").asDouble(sc.windNorthMps), -25.0, 25.0);
  sc.windEastMps = clampVal(root.get("windEastMps").asDouble(sc.windEastMps), -25.0, 25.0);
  sc.windDownMps = clampVal(root.get("windDownMps").asDouble(sc.windDownMps), -6.0, 6.0);
  sc.turbulenceIntensity = clampVal(root.get("turbulenceIntensity").asDouble(sc.turbulenceIntensity), 0.0, 4.0);
  sc.gustStartS = root.get("gustStartS").asDouble(sc.gustStartS);
  sc.gustDurationS = clampVal(root.get("gustDurationS").asDouble(sc.gustDurationS), 0.0, 30.0);
  sc.gustNorthMps = clampVal(root.get("gustNorthMps").asDouble(sc.gustNorthMps), -20.0, 20.0);
  sc.gustEastMps = clampVal(root.get("gustEastMps").asDouble(sc.gustEastMps), -20.0, 20.0);
  sc.gustDownMps = clampVal(root.get("gustDownMps").asDouble(sc.gustDownMps), -6.0, 6.0);

  sc.batteryCells = std::max(3, std::min(6, root.get("batteryCells").asInt(sc.batteryCells)));
  sc.batteryCapacityMah = clampVal(root.get("batteryCapacityMah").asDouble(sc.batteryCapacityMah), 1500.0, 20000.0);
  sc.initialSoc = clampVal(root.get("initialSoc").asDouble(sc.initialSoc), 0.12, 1.0);
  sc.internalResistanceOhm = clampVal(root.get("internalResistanceOhm").asDouble(sc.internalResistanceOhm), 0.01, 0.25);
  sc.payloadMassKg = clampVal(root.get("payloadMassKg").asDouble(sc.payloadMassKg), 0.0, 2.0);

  sc.gpsDropoutStartS = root.get("gpsDropoutStartS").asDouble(sc.gpsDropoutStartS);
  sc.gpsDropoutDurationS = clampVal(root.get("gpsDropoutDurationS").asDouble(sc.gpsDropoutDurationS), 0.0, 40.0);
  sc.imuAccelBiasMps2 = clampVal(root.get("imuAccelBiasMps2").asDouble(sc.imuAccelBiasMps2), 0.0, 1.0);
  sc.imuGyroBiasRps = clampVal(root.get("imuGyroBiasRps").asDouble(sc.imuGyroBiasRps), 0.0, 0.1);

  sc.motorFaultIdx = std::max(-1, std::min(3, root.get("motorFaultIdx").asInt(sc.motorFaultIdx)));
  sc.motorEfficiency = clampVal(root.get("motorEfficiency").asDouble(sc.motorEfficiency), 0.55, 1.0);
  sc.motorFaultStartS = root.get("motorFaultStartS").asDouble(sc.motorFaultStartS);
  sc.baroDriftMps = clampVal(root.get("baroDriftMps").asDouble(sc.baroDriftMps), -0.8, 0.8);
  sc.baroFaultStartS = root.get("baroFaultStartS").asDouble(sc.baroFaultStartS);
  sc.compassBiasDeg = clampVal(root.get("compassBiasDeg").asDouble(sc.compassBiasDeg), -45.0, 45.0);
  sc.windShearMpsPer10m = clampVal(root.get("windShearMpsPer10m").asDouble(sc.windShearMpsPer10m), 0.0, 6.0);

  if (root.has("geofenceRadiusM")) {
    sc.geofenceRadiusM = clampVal(root.get("geofenceRadiusM").asDouble(sc.geofenceRadiusM), 0.0, 500.0);
  }
  if (root.has("geofenceMaxAltM")) {
    sc.geofenceMaxAltM = clampVal(root.get("geofenceMaxAltM").asDouble(sc.geofenceMaxAltM), 0.0, 150.0);
  }
  if (root.has("waypoints")) {
    const json::Value& wps = root.get("waypoints");
    if (wps.type == json::Value::Type::Array) {
      sc.waypoints.clear();
      const size_t lim = std::min<size_t>(wps.arrVal.size(), 12);
      for (size_t i = 0; i < lim; ++i) {
        const json::Value& item = wps.arrVal[i];
        Waypoint wp;
        wp.northM = clampVal(item.get("northM").asDouble(0.0), -400.0, 400.0);
        wp.eastM = clampVal(item.get("eastM").asDouble(0.0), -400.0, 400.0);
        wp.altM = clampVal(item.get("altM").asDouble(20.0), 4.0, 140.0);
        wp.holdS = clampVal(item.get("holdS").asDouble(0.0), 0.0, 10.0);
        sc.waypoints.push_back(wp);
      }
    }
  }
  if (root.has("noFlyZones")) {
    const json::Value& nfzs = root.get("noFlyZones");
    if (nfzs.type == json::Value::Type::Array) {
      sc.noFlyZones.clear();
      const size_t lim = std::min<size_t>(nfzs.arrVal.size(), 6);
      for (size_t i = 0; i < lim; ++i) {
        const json::Value& item = nfzs.arrVal[i];
        NoFlyZone z;
        z.centerNorthM = clampVal(item.get("centerNorthM").asDouble(0.0), -400.0, 400.0);
        z.centerEastM = clampVal(item.get("centerEastM").asDouble(0.0), -400.0, 400.0);
        z.radiusM = clampVal(item.get("radiusM").asDouble(8.0), 2.0, 80.0);
        sc.noFlyZones.push_back(z);
      }
    }
  }

  if (root.has("pid")) {
    const json::Value& p = root.get("pid");
    sc.pid.rollP = clampVal(p.get("rollP").asDouble(sc.pid.rollP), 1.0, 14.0);
    sc.pid.pitchP = clampVal(p.get("pitchP").asDouble(sc.pid.pitchP), 1.0, 14.0);
    sc.pid.yawP = clampVal(p.get("yawP").asDouble(sc.pid.yawP), 0.5, 8.0);
    sc.pid.rateP = clampVal(p.get("rateP").asDouble(sc.pid.rateP), 0.04, 1.2);
    sc.pid.rateI = clampVal(p.get("rateI").asDouble(sc.pid.rateI), 0.0, 0.6);
    sc.pid.rateD = clampVal(p.get("rateD").asDouble(sc.pid.rateD), 0.0, 0.08);
    sc.pid.yawRateP = clampVal(p.get("yawRateP").asDouble(sc.pid.yawRateP), 0.05, 1.0);
    sc.pid.yawRateD = clampVal(p.get("yawRateD").asDouble(sc.pid.yawRateD), 0.0, 0.05);
    sc.pid.altP = clampVal(p.get("altP").asDouble(sc.pid.altP), 0.4, 5.0);
    sc.pid.velZP = clampVal(p.get("velZP").asDouble(sc.pid.velZP), 0.8, 8.0);
    sc.pid.velZI = clampVal(p.get("velZI").asDouble(sc.pid.velZI), 0.0, 2.0);
    sc.pid.velZD = clampVal(p.get("velZD").asDouble(sc.pid.velZD), 0.0, 0.6);
    sc.pid.posP = clampVal(p.get("posP").asDouble(sc.pid.posP), 0.2, 3.0);
    sc.pid.velXyP = clampVal(p.get("velXyP").asDouble(sc.pid.velXyP), 0.5, 6.0);
    sc.pid.maxTiltDeg = clampVal(p.get("maxTiltDeg").asDouble(sc.pid.maxTiltDeg), 8.0, 48.0);
    sc.pid.maxHorizSpeedMps = clampVal(p.get("maxHorizSpeedMps").asDouble(sc.pid.maxHorizSpeedMps), 1.5, 18.0);
    sc.pid.maxClimbSpeedMps = clampVal(p.get("maxClimbSpeedMps").asDouble(sc.pid.maxClimbSpeedMps), 1.0, 8.0);
    sc.pid.batteryFailsafeV = clampVal(p.get("batteryFailsafeV").asDouble(sc.pid.batteryFailsafeV), 9.0, 24.0);
    sc.pid.batteryFailsafeAction = p.get("batteryFailsafeAction").asString(sc.pid.batteryFailsafeAction);
    sc.pid.energyEcoTiltDeg = clampVal(p.get("energyEcoTiltDeg").asDouble(sc.pid.energyEcoTiltDeg), 8.0, 35.0);
    sc.pid.gpsFailsafeAction = p.get("gpsFailsafeAction").asString(sc.pid.gpsFailsafeAction);
    sc.pid.opticalFlowEnabled = p.get("opticalFlowEnabled").asBool(sc.pid.opticalFlowEnabled);
    sc.pid.ekfInnovationGate = clampVal(p.get("ekfInnovationGate").asDouble(sc.pid.ekfInnovationGate), 1.0, 10.0);
    sc.pid.rangefinderEnabled = p.get("rangefinderEnabled").asBool(sc.pid.rangefinderEnabled);
    sc.pid.compassFailsafeAction = p.get("compassFailsafeAction").asString(sc.pid.compassFailsafeAction);
    sc.pid.motorCompensationEnabled = p.get("motorCompensationEnabled").asBool(sc.pid.motorCompensationEnabled);
    const std::string gfAct = p.get("geofenceAction").asString(sc.pid.geofenceAction);
    if (gfAct == "NONE" || gfAct == "CLAMP_RTL" || gfAct == "AVOID_AND_CLAMP") {
      sc.pid.geofenceAction = gfAct;
    }
  }

  return sc;
}

// Open-circuit cell voltage curve for LiPo (3.25V empty -> 4.20V full)
inline double lipoCellVoc(double soc) {
  const double s = clampVal(soc, 0.0, 1.0);
  // Piecewise smooth LiPo discharge knee curve
  return 3.32 + 0.56 * s + 0.32 * s * s - 0.26 * std::exp(-18.0 * s);
}

inline SimulationReport runSimulation(const ScenarioConfig& cfg) {
  const auto wallStart = std::chrono::steady_clock::now();

  SimulationReport report;
  report.config = cfg;

  const AirframeSpec af = resolveAirframeSpec(cfg.airframeType);
  report.config.airframeType = af.id;

  const double mass = af.baseMassKg + cfg.payloadMassKg;
  const double massRatio = mass / af.baseMassKg;
  const double Ixx = af.Ixx * massRatio;
  const double Iyy = af.Iyy * massRatio;
  const double Izz = af.Izz * massRatio;
  const double armEff = af.armEff;
  const double tauMotor = af.tauMotor;
  const double kDragXy = af.kDragXy;
  const double kDragLinXy = af.kDragLinXy;
  const double kDragZ = af.kDragZ;
  const double maxMotorThrustNom = af.maxMotorThrustNom;
  const double vNom = cfg.batteryCells * 3.7;
  const double brownoutV = cfg.batteryCells * 3.12;  // 12.48V for 4S
  const double torqueYawMax = af.torqueYawMax;
  const double effectiveCapacityMah = cfg.batteryCapacityMah * af.capScale;

  State6Dof st;
  st.n = cfg.startNorthM;
  st.e = cfg.startEastM;
  st.d = -cfg.startAltM;
  const double hoverThrottle = clampVal(std::sqrt((mass * kGravity) / (4.0 * maxMotorThrustNom)), 0.25, 0.85);
  st.motor = {hoverThrottle, hoverThrottle, hoverThrottle, hoverThrottle};

  // EKF2-lite internal estimate state
  double estN = st.n, estE = st.e, estD = st.d;
  double estVn = 0.0, estVe = 0.0, estVd = 0.0;
  // EKF error states (estimate − truth), propagated with the IMU and pulled back by the aiding sources
  double errN = 0.0, errE = 0.0, errD = 0.0, errVn = 0.0, errVe = 0.0, errVd = 0.0;
  double ekfPosVar = 0.04;
  double ekfVelVar = 0.02;

  // PID integrators & derivative filters
  double intP = 0.0, intQ = 0.0, intR = 0.0, intVz = 0.0;
  double prevP = 0.0, prevQ = 0.0, prevR = 0.0;
  double dpFilt = 0.0, dqFilt = 0.0, drFilt = 0.0;
  double rollCmdFilt = 0.0, pitchCmdFilt = 0.0;
  // Horizontal guidance state (ArduPilot AC_PosControl-style kinematic shaping + velocity PI)
  double trajN = cfg.startNorthM, trajE = cfg.startEastM;  // shaped target position
  double trajVn = 0.0, trajVe = 0.0;                        // shaped target velocity
  double trajAn = 0.0, trajAe = 0.0;                        // shaped target acceleration (jerk-limited)
  double intVn = 0.0, intVe = 0.0;
  {
    // Scenarios start in a settled hover: pre-load the velocity integrator and attitude with the trim
    // that holds the vehicle against the steady wind (the real autopilot has learned it before t = 0).
    const double w = std::hypot(cfg.windNorthMps, cfg.windEastMps);
    const double dragPerMps = (kDragXy * w + kDragLinXy) / mass;
    intVn = clampVal(-dragPerMps * cfg.windNorthMps, -4.0, 4.0);
    intVe = clampVal(-dragPerMps * cfg.windEastMps, -4.0, 4.0);
    st.pitch = -std::atan2(intVn, kGravity);
    st.roll = std::atan2(intVe * std::cos(st.pitch), kGravity);
    pitchCmdFilt = st.pitch;
    rollCmdFilt = st.roll;
  }

  // Dryden-like correlated turbulence filter state
  Rng rng(cfg.seed);
  double turbN = 0.0, turbE = 0.0, turbD = 0.0;

  // Battery state
  double soc = cfg.initialSoc;
  double batteryV = cfg.batteryCells * lipoCellVoc(soc);
  double currentA = 14.0;

  // Failsafe & event latches
  bool gustLogged = false;
  bool gpsLostLogged = false;
  bool gpsRecoveredLogged = false;
  bool satWarnLogged = false;
  bool ekfWarnLogged = false;
  bool motorFaultLogged = false;
  bool baroFaultLogged = false;
  bool compassFaultLogged = false;
  bool batteryFsTriggered = false;
  bool gpsFsTriggered = false;
  // ArduCopter EKF failsafe (FS_EKF_ACTION = 1 → LAND) when the horizontal position estimate is lost
  double deadReckonS = 0.0;
  bool ekfFsTriggered = false;
  double ekfFsStartS = 0.0;
  bool landed = false;
  bool crashed = false;
  bool brownout = false;
  double baroBiasM = 0.0;

  // Step response tracking
  double stepMaxRollDeg = 0.0;
  double lastOutsideSettlingS = cfg.stepStartS;
  double rmsAttErrSqSum = 0.0;
  double oscAccSqSum = 0.0;
  int oscSamples = 0;

  uint8_t mavSeq = 0;
  auto pushEvent = [&](double tS, const std::string& sev, const std::string& code, const std::string& msg) {
    report.events.push_back({tS, sev, code, msg});
    uint8_t mavSev = (sev == "CRITICAL") ? 2 : (sev == "WARN" ? 4 : 6);
    std::string summary = "{\"severity\":\"" + sev + "\",\"text\":\"" + json::escape(msg) + "\"}";
    auto frame = mavlink::encodeFrame(
        mavSeq++, 1, 1, mavlink::MsgId::STATUSTEXT,
        static_cast<uint32_t>(tS * 1000.0),
        mavlink::buildStatustextPayload(mavSev, msg),
        summary);
    report.metrics.mavlinkFramesGenerated++;
    if (frame.crcValid) report.metrics.mavlinkCrcValidCount++;
    if (report.mavlinkFrames.size() < 160) {
      report.mavlinkFrames.push_back(std::move(frame));
    }
  };

  // Multi-waypoint & geofence tracking state
  size_t activeWpIdx = 0;
  double wpHoldTimer = 0.0;
  int wpReachedCount = 0;
  double altSetpointSlew = cfg.startAltM;
  bool inFenceBreach = false;
  bool inNfzBreach = false;
  bool fenceBreachLogged = false;
  bool nfzBreachLogged = false;
  bool nfzAvoidLogged = false;
  report.metrics.waypointsTotal = static_cast<int>(cfg.waypoints.size());

  auto pushMissionFrame = [&](double tS, const mavlink::EncodedFrame& rawFrame) {
    report.metrics.mavlinkFramesGenerated++;
    if (rawFrame.crcValid) report.metrics.mavlinkCrcValidCount++;
    if (report.mavlinkFrames.size() < 160) {
      report.mavlinkFrames.push_back(rawFrame);
    }
    (void)tS;
  };

  auto emitMissionItem = [&](double tS, size_t wpIndex) {
    if (wpIndex >= cfg.waypoints.size()) return;
    const auto& wp = cfg.waypoints[wpIndex];
    const uint32_t bootMs = static_cast<uint32_t>(tS * 1000.0);
    const int32_t lat = static_cast<int32_t>(41.0082 * 1e7 + wp.northM * 90.0);
    const int32_t lon = static_cast<int32_t>(28.9784 * 1e7 + wp.eastM * 118.0);
    const std::string summary =
        "{\"seq\":" + std::to_string(wpIndex + 1) +
        ",\"northM\":" + json::fmtNum(wp.northM, 1) +
        ",\"eastM\":" + json::fmtNum(wp.eastM, 1) +
        ",\"altM\":" + json::fmtNum(wp.altM, 1) + "}";
    pushMissionFrame(
        tS,
        mavlink::encodeFrame(
            mavSeq++, 1, 1, mavlink::MsgId::MISSION_ITEM_INT, bootMs,
            mavlink::buildMissionItemIntPayload(1, 1, static_cast<uint16_t>(wpIndex + 1), 3, 16, lat, lon,
                                                static_cast<float>(wp.altM)),
            summary));
  };

  pushEvent(0.0, "INFO", "ARMED", "SITL " + af.label + " armed; MAVLink v2 stream active");
  if (!cfg.waypoints.empty()) {
    pushMissionFrame(
        0.0,
        mavlink::encodeFrame(
            mavSeq++, 1, 1, mavlink::MsgId::MISSION_ACK, 0,
            mavlink::buildMissionAckPayload(255, 190, 0 /*MAV_MISSION_ACCEPTED*/),
            "{\"type\":\"MAV_MISSION_ACCEPTED\",\"count\":" + std::to_string(cfg.waypoints.size()) + "}"));
    emitMissionItem(0.0, 0);
  }

  const double dt = cfg.dtS;
  const int totalSteps = static_cast<int>(std::ceil(cfg.durationS / dt));
  const int logStride = std::max(1, static_cast<int>(std::round((1.0 / cfg.telemetryHz) / dt)));
  const int mavStride = std::max(1, static_cast<int>(std::round(0.25 / dt)));  // 4 Hz sampled MAVLink packets

  for (int step = 0; step <= totalSteps; ++step) {
    const double t = step * dt;
    report.metrics.simSteps = step + 1;

    // 1) Compute wind + Dryden correlated turbulence + gust
    const double tauTurb = 1.6;
    const double sigmaScale = cfg.turbulenceIntensity * std::sqrt(2.0 * dt / tauTurb);
    turbN += (-turbN / tauTurb) * dt + sigmaScale * rng.normal();
    turbE += (-turbE / tauTurb) * dt + sigmaScale * rng.normal();
    turbD += (-turbD / tauTurb) * dt + 0.45 * sigmaScale * rng.normal();

    double gustFactor = 0.0;
    if (cfg.gustStartS >= 0.0 && cfg.gustDurationS > 0.0 &&
        t >= cfg.gustStartS && t <= (cfg.gustStartS + cfg.gustDurationS)) {
      const double elapsed = t - cfg.gustStartS;
      const double rem = (cfg.gustStartS + cfg.gustDurationS) - t;
      const double rampIn = clampVal(elapsed / 0.6, 0.0, 1.0);
      const double rampOut = clampVal(rem / 0.6, 0.0, 1.0);
      gustFactor = std::min(rampIn, rampOut);
      if (!gustLogged) {
        gustLogged = true;
        pushEvent(t, "WARN", "GUST_ONSET", "Severe wind gust injected into aerodynamic flow");
      }
    }

    const double altShearFactor =
        (cfg.windShearMpsPer10m > 1e-4)
            ? (1.0 + (cfg.windShearMpsPer10m / 10.0) * std::max(0.0, (-st.d) - 10.0) / 10.0)
            : 1.0;
    const double windN = (cfg.windNorthMps + gustFactor * cfg.gustNorthMps) * altShearFactor + turbN;
    const double windE = (cfg.windEastMps + gustFactor * cfg.gustEastMps) * altShearFactor + turbE;
    const double windD = cfg.windDownMps + gustFactor * cfg.gustDownMps + turbD;
    const double windSpeed = std::sqrt(windN * windN + windE * windE + windD * windD);

    // Hardware/sensor fault states
    const bool motorFaultNow = (cfg.motorFaultIdx >= 0 && cfg.motorFaultIdx < 4 &&
                                cfg.motorEfficiency < 0.995 &&
                                (cfg.motorFaultStartS < 0.0 || t >= cfg.motorFaultStartS));
    std::array<double, 4> motorEff = {1.0, 1.0, 1.0, 1.0};
    if (motorFaultNow) {
      const double attenuatedEff = 1.0 - (1.0 - cfg.motorEfficiency) * af.motorFaultAttenuation;
      motorEff[cfg.motorFaultIdx] = clampVal(attenuatedEff, 0.55, 1.0);
      report.metrics.motorFaultActive = true;
      if (!motorFaultLogged) {
        motorFaultLogged = true;
        pushEvent(t, "CRITICAL", "ACTUATOR_DEGRADATION",
                  "Motor M" + std::to_string(cfg.motorFaultIdx + 1) + " thrust degraded to " +
                      json::fmtNum(motorEff[cfg.motorFaultIdx] * 100.0, 0) + "% (" + af.label + ")");
      }
    }

    const bool baroFaultNow = (std::fabs(cfg.baroDriftMps) > 1e-4 &&
                               (cfg.baroFaultStartS < 0.0 || t >= cfg.baroFaultStartS));
    if (baroFaultNow) {
      baroBiasM = clampVal(baroBiasM + cfg.baroDriftMps * dt, -8.0, 8.0);
      if (std::fabs(baroBiasM) > report.metrics.baroBiasPeakM) {
        report.metrics.baroBiasPeakM = std::fabs(baroBiasM);
      }
      if (!baroFaultLogged) {
        baroFaultLogged = true;
        pushEvent(t, "WARN", "BARO_DRIFT",
                  cfg.pid.rangefinderEnabled
                      ? "Barometer drift detected; rangefinder altitude fusion active"
                      : "Barometer altitude drift detected without rangefinder aiding");
      }
    }

    const bool compassInterferenceNow = (std::fabs(cfg.compassBiasDeg) > 0.5 && t >= 1.0);
    if (compassInterferenceNow && !compassFaultLogged) {
      compassFaultLogged = true;
      pushEvent(t, "WARN", "COMPASS_INTERFERENCE",
                cfg.pid.compassFailsafeAction == "GSF_YAW_RESET"
                    ? "Magnetometer interference rejected via EKF3-GSF yaw reset"
                    : "Magnetometer yaw interference biasing heading estimate");
    }

    // 2) GPS status & EKF2-lite state estimation
    const bool gpsLost = (cfg.gpsDropoutStartS >= 0.0 && cfg.gpsDropoutDurationS > 0.0 &&
                          t >= cfg.gpsDropoutStartS && t < (cfg.gpsDropoutStartS + cfg.gpsDropoutDurationS));
    const int gpsFix = gpsLost ? 0 : 3;
    const int satellites = gpsLost ? 0 : 12;

    if (gpsLost && !gpsLostLogged) {
      gpsLostLogged = true;
      pushEvent(t, "CRITICAL", "GPS_LOST", "GPS fix lost (0 sats); EKF switched to dead-reckoning");
    } else if (!gpsLost && gpsLostLogged && !gpsRecoveredLogged) {
      gpsRecoveredLogged = true;
      pushEvent(t, "INFO", "GPS_RECOVERED", "GPS 3D fix recovered; EKF re-converging");
    }

    // Current attitude trig
    const double cPhi = std::cos(st.roll);
    const double cTh = std::cos(st.pitch);

    // Update battery terminal voltage & available thrust derating
    // Realistic 1.8 kg quadrotor power curve: ~15A hover, ~48-56A sustained full-load against headwind
    const double airSpeedRel = std::hypot(st.vn - windN, st.ve - windE);
    // Aerodynamic wing lift unloading for fixed-wing & QuadPlane VTOL above transition airspeed
    double wingLiftUnload = 0.0;
    if (af.wingLiftUnloadMax > 0.0 && airSpeedRel > af.wingTransitionAirspeedMps) {
      const double ratio = clampVal((airSpeedRel - af.wingTransitionAirspeedMps) / 8.0, 0.0, 1.0);
      wingLiftUnload = af.wingLiftUnloadMax * ratio * ratio;
    }
    const double wingLiftN = wingLiftUnload * mass * kGravity;

    double sumMotorPower = 0.0;
    for (int i = 0; i < 4; ++i) {
      const double u = clampVal(st.motor[i], 0.0, 1.0);
      sumMotorPower += (1.1 + 11.4 * u * u * u) * (1.0 + 0.018 * airSpeedRel);
    }
    currentA = 2.0 + sumMotorPower * af.powerDrawScale;  // Avionics + airframe-scaled propulsion draw
    const double voc = cfg.batteryCells * lipoCellVoc(soc);
    batteryV = std::max(cfg.batteryCells * 2.5, voc - currentA * cfg.internalResistanceOhm);

    // Drain SoC (Ah = A * dt / 3600)
    const double capAh = effectiveCapacityMah / 1000.0;
    const double peukertFactor = 1.0 + 0.010 * std::max(0.0, currentA - 28.0);
    soc = std::max(0.0, soc - (currentA * peukertFactor * dt / 3600.0) / capAh);

    if (batteryV < report.metrics.minBatteryV) report.metrics.minBatteryV = batteryV;
    if (currentA > report.metrics.peakCurrentA) report.metrics.peakCurrentA = currentA;

    // Voltage-dependent thrust derating: thrust scales with (V / Vnom)^1.55
    const double thrustDerate = clampVal(std::pow(batteryV / vNom, 1.55), 0.35, 1.12);
    if (batteryV < brownoutV && !brownout) {
      brownout = true;
      pushEvent(t, "CRITICAL", "BATTERY_BROWNOUT", "Battery terminal voltage collapsed below brownout floor");
    }

    // Check battery failsafe trigger
    if (!batteryFsTriggered && cfg.pid.batteryFailsafeAction != "NONE" &&
        batteryV <= cfg.pid.batteryFailsafeV && t > 1.0) {
      batteryFsTriggered = true;
      report.metrics.rtlTriggered = true;
      pushEvent(t, "WARN", "BATTERY_FAILSAFE",
                "Battery failsafe triggered (" + cfg.pid.batteryFailsafeAction + ")");
    }

    // Check GPS failsafe trigger
    if (gpsLost && !gpsFsTriggered && cfg.pid.gpsFailsafeAction != "NONE") {
      gpsFsTriggered = true;
      report.metrics.gpsFailsafeTriggered = true;
      pushEvent(t, "WARN", "GPS_FAILSAFE",
                "GPS failsafe activated (" + cfg.pid.gpsFailsafeAction + ")");
    }
    if (!gpsLost && gpsFsTriggered) {
      gpsFsTriggered = false;
    }
    // Without GPS failsafe policy and without optical flow the EKF dead-reckons on the IMU until it
    // declares the position invalid; ArduCopter then runs the EKF failsafe: LAND (after a 4 s pause),
    // latched even if GPS returns. Timing measured on ArduCopter 4.8 SITL: 8.4 s of dead-reckoning.
    const bool unaidedDeadReckoning = gpsLost && cfg.pid.gpsFailsafeAction == "NONE" && !cfg.pid.opticalFlowEnabled;
    deadReckonS = unaidedDeadReckoning ? deadReckonS + dt : 0.0;
    if (!ekfFsTriggered && deadReckonS >= 8.4) {
      ekfFsTriggered = true;
      ekfFsStartS = t;
      report.metrics.gpsFailsafeTriggered = true;
      pushEvent(t, "CRITICAL", "EKF_FAILSAFE",
                "EKF horizontal position invalid after GPS loss; failsafe LAND (no position control)");
    }

    // EKF2-lite update (with optional barometer drift vs rangefinder fusion).
    // Modelled as an error-state filter: the estimate is the IMU-propagated truth plus an error that the
    // aiding sources pull back towards their own bias. A real EKF has (almost) no lag on velocity, so a
    // plain low-pass on the measurements would add phantom phase lag to every control loop.
    const double measuredD = cfg.pid.rangefinderEnabled ? st.d : (st.d - baroBiasM);
    {
      // Height: baro (or rangefinder) is always fused
      errD += ((measuredD - st.d) - errD) * clampVal((gpsLost ? 6.0 : 8.0) * dt, 0.0, 1.0);
      errVd -= errVd * clampVal(6.0 * dt, 0.0, 1.0);
      if (!gpsLost) {
        errN -= errN * clampVal(4.5 * dt, 0.0, 1.0);
        errE -= errE * clampVal(4.5 * dt, 0.0, 1.0);
        errVn -= errVn * clampVal(6.0 * dt, 0.0, 1.0);
        errVe -= errVe * clampVal(6.0 * dt, 0.0, 1.0);
        ekfPosVar = std::max(0.03, ekfPosVar * (1.0 - 2.5 * dt));
        ekfVelVar = std::max(0.02, ekfVelVar * (1.0 - 3.0 * dt));
      } else if (cfg.pid.opticalFlowEnabled || cfg.pid.gpsFailsafeAction == "OPTICAL_FLOW_FALLBACK") {
        // Optical flow measures ground velocity with small bounded bias
        const double flowBiasN = 0.08 * std::cos(0.4 * t) + 0.012 * windN;
        const double flowBiasE = 0.08 * std::sin(0.4 * t) + 0.012 * windE;
        errVn += (flowBiasN - errVn) * clampVal(4.0 * dt, 0.0, 1.0);
        errVe += (flowBiasE - errVe) * clampVal(4.0 * dt, 0.0, 1.0);
        errN += errVn * dt;
        errE += errVe * dt;
        ekfPosVar = std::min(0.55, ekfPosVar + 0.032 * dt);
        ekfVelVar = std::min(0.30, ekfVelVar + 0.014 * dt);
      } else {
        // Pure inertial dead-reckoning: IMU accel bias integrates into velocity & position error
        const double biasN = cfg.imuAccelBiasMps2;
        const double biasE = -0.85 * cfg.imuAccelBiasMps2;
        const double gateDamp = clampVal(cfg.pid.ekfInnovationGate / 3.5, 0.5, 1.4);
        errVn = clampVal(errVn + biasN * gateDamp * dt, -3.5, 3.5);
        errVe = clampVal(errVe + biasE * gateDamp * dt, -3.5, 3.5);
        errN += errVn * dt;
        errE += errVe * dt;
        ekfPosVar = std::min(3.5, ekfPosVar + 0.24 * dt);
        ekfVelVar = std::min(2.2, ekfVelVar + 0.16 * dt);
      }
      estN = st.n + errN;
      estE = st.e + errE;
      estD = st.d + errD;
      estVn = st.vn + errVn;
      estVe = st.ve + errVe;
      estVd = st.vd + errVd;
    }

    const double ekfDriftM = std::hypot(st.n - estN, st.e - estE);
    if (ekfDriftM > report.metrics.maxEkfDriftM) report.metrics.maxEkfDriftM = ekfDriftM;
    if (ekfPosVar > report.metrics.maxEkfPosVariance) report.metrics.maxEkfPosVariance = ekfPosVar;
    if (ekfPosVar > 1.0 && !ekfWarnLogged) {
      ekfWarnLogged = true;
      pushEvent(t, "CRITICAL", "EKF_VARIANCE_HIGH", "EKF horizontal position variance exceeded 1.0");
    }

    // 3) Determine active flight mode & mission targets (single target or multi-waypoint plan)
    std::string flightMode = "AUTO_MISSION";
    double cmdTargetN = cfg.targetNorthM;
    double cmdTargetE = cfg.targetEastM;
    double cmdTargetAlt = cfg.targetAltM;
    double activeMaxTiltDeg = cfg.pid.maxTiltDeg;
    double activeMaxSpeed = cfg.pid.maxHorizSpeedMps * af.cruiseSpeedBoost;
    bool openLoopAttitudeHold = false;

    if (!cfg.waypoints.empty()) {
      const size_t clampedIdx = std::min(activeWpIdx, cfg.waypoints.size() - 1);
      const auto& curWp = cfg.waypoints[clampedIdx];
      cmdTargetN = curWp.northM;
      cmdTargetE = curWp.eastM;
      cmdTargetAlt = curWp.altM;

      // Advance mission sequence when inside horizontal & vertical acceptance sphere
      if (!batteryFsTriggered && !(gpsLost && gpsFsTriggered) &&
          wpReachedCount < static_cast<int>(cfg.waypoints.size())) {
        const double wpDistH = std::hypot(curWp.northM - st.n, curWp.eastM - st.e);
        const double wpDistV = std::fabs(curWp.altM - (-st.d));
        if (wpDistH <= 2.6 && wpDistV <= 2.6) {
          wpHoldTimer += dt;
          if (wpHoldTimer >= curWp.holdS) {
            wpReachedCount++;
            wpHoldTimer = 0.0;
            pushEvent(t, "INFO", "WAYPOINT_REACHED",
                      "Waypoint WP" + std::to_string(clampedIdx + 1) + " reached (" +
                          json::fmtNum(curWp.northM, 1) + "N, " + json::fmtNum(curWp.eastM, 1) + "E, " +
                          json::fmtNum(curWp.altM, 1) + "m)");
            if (activeWpIdx + 1 < cfg.waypoints.size()) {
              activeWpIdx++;
              emitMissionItem(t, activeWpIdx);
              cmdTargetN = cfg.waypoints[activeWpIdx].northM;
              cmdTargetE = cfg.waypoints[activeWpIdx].eastM;
              cmdTargetAlt = cfg.waypoints[activeWpIdx].altM;
            } else {
              pushMissionFrame(
                  t,
                  mavlink::encodeFrame(
                      mavSeq++, 1, 1, mavlink::MsgId::MISSION_ACK, static_cast<uint32_t>(t * 1000.0),
                      mavlink::buildMissionAckPayload(255, 190, 0),
                      "{\"type\":\"MISSION_COMPLETED\",\"reached\":" + std::to_string(wpReachedCount) + "}"));
            }
          }
        }
      }
    }

    if (batteryFsTriggered) {
      if (cfg.pid.batteryFailsafeAction == "RTL" || cfg.pid.batteryFailsafeAction == "ECO_RTL") {
        flightMode = (cfg.pid.batteryFailsafeAction == "ECO_RTL") ? "ECO_RTL" : "RTL";
        cmdTargetN = cfg.startNorthM;
        cmdTargetE = cfg.startEastM;
        cmdTargetAlt = cfg.startAltM;
        activeMaxTiltDeg = std::min(activeMaxTiltDeg, cfg.pid.energyEcoTiltDeg);
        activeMaxSpeed = std::min(activeMaxSpeed, 4.2);
      } else if (cfg.pid.batteryFailsafeAction == "LAND") {
        flightMode = "BATT_LAND";
        cmdTargetN = estN;
        cmdTargetE = estE;
        cmdTargetAlt = std::max(3.0, -st.d - 1.0);
        activeMaxTiltDeg = std::min(activeMaxTiltDeg, cfg.pid.energyEcoTiltDeg);
        activeMaxSpeed = std::min(activeMaxSpeed, 3.0);
      }
    }

    if (gpsLost && gpsFsTriggered) {
      if (cfg.pid.gpsFailsafeAction == "ALT_HOLD_BRAKE") {
        flightMode = "GPS_ALT_HOLD";
        openLoopAttitudeHold = true;
      } else if (cfg.pid.gpsFailsafeAction == "LAND") {
        flightMode = "GPS_LAND";
        openLoopAttitudeHold = true;
        cmdTargetAlt = std::max(3.5, cfg.targetAltM - 0.8 * (t - cfg.gpsDropoutStartS));
      } else if (cfg.pid.gpsFailsafeAction == "OPTICAL_FLOW_FALLBACK") {
        flightMode = "OPTFLOW_HOLD";
        cmdTargetN = estN;
        cmdTargetE = estE;
        activeMaxTiltDeg = std::min(activeMaxTiltDeg, 18.0);
        activeMaxSpeed = std::min(activeMaxSpeed, 3.5);
      }
    }

    double landDescentMps = -1.0;
    if (ekfFsTriggered) {
      flightMode = "EKF_FAILSAFE_LAND";
      openLoopAttitudeHold = true;
      // LAND_WITH_DELAY: hold altitude for 4 s, then LAND_SPEED_HIGH (1.5 m/s) above LAND_ALT_LOW (10 m),
      // LAND_SPEED (0.5 m/s) below it.
      landDescentMps = (t - ekfFsStartS < 4.0) ? 0.0 : ((-estD > 10.0) ? 1.5 : 0.5);
    }

    if (motorFaultNow && cfg.pid.motorCompensationEnabled) {
      if (flightMode == "AUTO_MISSION") flightMode = "DEGRADED_SAFE";
      activeMaxTiltDeg = std::min(activeMaxTiltDeg, 16.0);
      activeMaxSpeed = std::min(activeMaxSpeed, 4.2);
    }

    // Geofence clamping & tangential No-Fly Zone avoidance when enabled
    const bool geofenceMitigationActive =
        (cfg.pid.geofenceAction == "AVOID_AND_CLAMP" || cfg.pid.geofenceAction == "CLAMP_RTL");
    if (geofenceMitigationActive) {
      if (cfg.geofenceMaxAltM > 0.0) {
        cmdTargetAlt = std::min(cmdTargetAlt, std::max(4.0, cfg.geofenceMaxAltM - 1.5));
      }
      if (cfg.geofenceRadiusM > 0.0) {
        const double safeFenceR = std::max(5.0, cfg.geofenceRadiusM - 2.5);
        const double targR = std::hypot(cmdTargetN, cmdTargetE);
        if (targR > safeFenceR && targR > 1e-3) {
          cmdTargetN *= (safeFenceR / targR);
          cmdTargetE *= (safeFenceR / targR);
        }
      }
      if (cfg.pid.geofenceAction == "AVOID_AND_CLAMP" && !cfg.noFlyZones.empty()) {
        const double safeFenceR = (cfg.geofenceRadiusM > 0.0) ? std::max(5.0, cfg.geofenceRadiusM - 2.5) : 1e6;
        for (const auto& nfz : cfg.noFlyZones) {
          const double safeR = nfz.radiusM + 4.2;
          // Push target outside NFZ if placed inside
          const double tdx = cmdTargetN - nfz.centerNorthM;
          const double tdy = cmdTargetE - nfz.centerEastM;
          const double tDist = std::hypot(tdx, tdy);
          if (tDist < safeR && tDist > 1e-3) {
            cmdTargetN = nfz.centerNorthM + (tdx / tDist) * (safeR + 1.0);
            cmdTargetE = nfz.centerEastM + (tdy / tDist) * (safeR + 1.0);
          }

          // Check line-of-sight intersection from vehicle to target
          const double sdx = cmdTargetN - estN;
          const double sdy = cmdTargetE - estE;
          const double segLenSq = sdx * sdx + sdy * sdy;
          if (segLenSq > 1.0) {
            const double u = clampVal(((nfz.centerNorthM - estN) * sdx + (nfz.centerEastM - estE) * sdy) / segLenSq,
                                      0.0, 1.0);
            const double qN = estN + u * sdx;
            const double qE = estE + u * sdy;
            const double distSeg = std::hypot(nfz.centerNorthM - qN, nfz.centerEastM - qE);
            if (distSeg < safeR) {
              const double segLen = std::sqrt(segLenSq);
              const double ux = sdx / segLen;
              const double uy = sdy / segLen;
              const double bypassR = safeR + 2.8;
              const double c1N = nfz.centerNorthM - uy * bypassR;
              const double c1E = nfz.centerEastM + ux * bypassR;
              const double c2N = nfz.centerNorthM + uy * bypassR;
              const double c2E = nfz.centerEastM - ux * bypassR;
              const double r1Home = std::hypot(c1N, c1E);
              const double r2Home = std::hypot(c2N, c2E);
              const bool c1In = r1Home <= safeFenceR;
              const bool c2In = r2Home <= safeFenceR;
              bool pickC1 = false;
              if (c1In && !c2In) {
                pickC1 = true;
              } else if (c2In && !c1In) {
                pickC1 = false;
              } else {
                // Prefer side closer to origin (inward-curving safe corridor)
                pickC1 = (r1Home <= r2Home);
              }
              cmdTargetN = pickC1 ? c1N : c2N;
              cmdTargetE = pickC1 ? c1E : c2E;
              if (flightMode == "AUTO_MISSION") flightMode = "NFZ_AVOID";
              if (!nfzAvoidLogged) {
                nfzAvoidLogged = true;
                pushEvent(t, "INFO", "NFZ_REROUTE",
                          "Tangential No-Fly Zone avoidance detour active around restricted airspace");
              }
              break;
            }
          }
        }
      }
    }

    // Compass heading estimate (GSF yaw reset rejects 92% of magnetic interference)
    const double yawCmdRad = 0.0;
    const double yawBiasRad =
        compassInterferenceNow
            ? ((cfg.pid.compassFailsafeAction == "GSF_YAW_RESET" ? 0.08 : 1.0) * cfg.compassBiasDeg * kDegToRad)
            : 0.0;
    const double estYaw = wrapPi(st.yaw + yawBiasRad);
    const double cEstPsi = std::cos(estYaw);
    const double sEstPsi = std::sin(estYaw);
    const double yawErrDeg = std::fabs(wrapPi(yawCmdRad - st.yaw)) * kRadToDeg;
    if (yawErrDeg > report.metrics.maxYawErrorDeg) report.metrics.maxYawErrorDeg = yawErrDeg;

    // 4) Cascaded PID Flight Controller
    double rollCmdRad = 0.0;
    double pitchCmdRad = 0.0;
    double rollRateFf = 0.0;
    double pitchRateFf = 0.0;

    const bool inStepWindow = (std::fabs(cfg.stepRollDeg) > 0.1 &&
                               t >= cfg.stepStartS &&
                               t <= (cfg.stepStartS + cfg.stepDurationS));

    if (inStepWindow) {
      flightMode = "PID_STEP_TEST";
      trajN = estN; trajE = estE; trajVn = estVn; trajVe = estVe; trajAn = 0.0; trajAe = 0.0;
      rollCmdRad = cfg.stepRollDeg * kDegToRad;
      pitchCmdRad = 0.0;
    } else if (openLoopAttitudeHold) {
      trajN = estN; trajE = estE; trajVn = estVn; trajVe = estVe; trajAn = 0.0; trajAe = 0.0;
      if (ekfFsTriggered) {
        // No usable position/velocity: ArduCopter levels the vehicle and drifts with the wind
        rollCmdRad = 0.0;
        pitchCmdRad = 0.0;
      } else {
        rollCmdRad = clampVal(-0.04 * st.ve, -8.0 * kDegToRad, 8.0 * kDegToRad);
        pitchCmdRad = clampVal(0.04 * st.vn, -8.0 * kDegToRad, 8.0 * kDegToRad);
      }
    } else {
      // ArduPilot AC_PosControl structure: a kinematic target trajectory (position + velocity) is shaped
      // towards the commanded point independently of the vehicle — accelerating and braking at the
      // navigation acceleration limit along a sqrt profile — and the vehicle tracks that trajectory with
      // position-P + velocity-PI + acceleration feed-forward. Calibrated against real ArduCopter SITL
      // (see mcp/sitl_fidelity.ts).
      const bool ecoNav = (flightMode == "ECO_RTL" || flightMode == "DEGRADED_SAFE");
      const double navAccel = ecoNav ? 1.6 : 2.5;  // m/s² (ArduCopter WP_ACC default 2.5)
      double aFfN = 0.0, aFfE = 0.0;
      {
        const double tgtErrN = cmdTargetN - trajN;
        const double tgtErrE = cmdTargetE - trajE;
        const double tgtDist = std::hypot(tgtErrN, tgtErrE);
        const double kP = std::max(0.2, cfg.pid.posP);
        const double linLimit = navAccel / (kP * kP);
        double vCmdMag = (tgtDist > linLimit) ? std::sqrt(2.0 * navAccel * (tgtDist - 0.5 * linLimit)) : kP * tgtDist;
        vCmdMag = std::min(vCmdMag, activeMaxSpeed);
        const double vCmdN = tgtDist > 1e-6 ? tgtErrN / tgtDist * vCmdMag : 0.0;
        const double vCmdE = tgtDist > 1e-6 ? tgtErrE / tgtDist * vCmdMag : 0.0;
        // shape_vel_accel: accel demand proportional to velocity error, limited, then jerk-limited
        // (ArduCopter WP_JERK / PSC_JERK_NE default 5 m/s³).
        const double navJerk = 5.0;
        const double kV = navJerk / navAccel;
        double aCmdN = kV * (vCmdN - trajVn);
        double aCmdE = kV * (vCmdE - trajVe);
        const double aCmdMag = std::hypot(aCmdN, aCmdE);
        if (aCmdMag > navAccel) {
          aCmdN *= navAccel / aCmdMag;
          aCmdE *= navAccel / aCmdMag;
        }
        const double daN = aCmdN - trajAn, daE = aCmdE - trajAe;
        const double daMag = std::hypot(daN, daE);
        const double daScale = (daMag > navJerk * dt) ? navJerk * dt / daMag : 1.0;
        trajAn += daN * daScale;
        trajAe += daE * daScale;
        aFfN = trajAn;
        aFfE = trajAe;
        trajVn += trajAn * dt;
        trajVe += trajAe * dt;
        trajN += trajVn * dt;
        trajE += trajVe * dt;
        // Leash: the trajectory may not run away from a vehicle that cannot keep up (headwind, tilt limit)
        const double leash = 4.0;
        const double lagN = trajN - estN, lagE = trajE - estE;
        const double lag = std::hypot(lagN, lagE);
        if (lag > leash) {
          trajN = estN + lagN * leash / lag;
          trajE = estE + lagE * leash / lag;
        }
      }
      double vNDes = trajVn + cfg.pid.posP * (trajN - estN);
      double vEDes = trajVe + cfg.pid.posP * (trajE - estE);

      // Repulsive velocity barrier for geofence & No-Fly Zone hard safety containment
      if (geofenceMitigationActive) {
        if (cfg.pid.geofenceAction == "AVOID_AND_CLAMP") {
          for (const auto& nfz : cfg.noFlyZones) {
            const double rx = estN - nfz.centerNorthM;
            const double ry = estE - nfz.centerEastM;
            const double distC = std::hypot(rx, ry);
            const double repulseR = nfz.radiusM + 5.2;
            if (distC < repulseR && distC > 1e-3) {
              const double gain = 4.4 * (repulseR - distC);
              vNDes += (rx / distC) * gain;
              vEDes += (ry / distC) * gain;
            }
          }
        }
        if (cfg.geofenceRadiusM > 0.0) {
          const double rHome = std::hypot(estN, estE);
          const double fenceMarginR = std::max(4.0, cfg.geofenceRadiusM - 3.2);
          if (rHome > fenceMarginR && rHome > 1e-3) {
            const double pushIn = 3.0 * (rHome - fenceMarginR);
            vNDes -= (estN / rHome) * pushIn;
            vEDes -= (estE / rHome) * pushIn;
          }
        }
      }
      const double vDesMag = std::hypot(vNDes, vEDes);
      const double vDesLimit = activeMaxSpeed * 1.15;
      if (vDesMag > vDesLimit) {
        vNDes *= (vDesLimit / vDesMag);
        vEDes *= (vDesLimit / vDesMag);
      }

      const double velKp = cfg.pid.velXyP * (ecoNav ? 0.65 : 1.0) * (2.0 / 2.4);
      const double velKi = 1.0;
      const double velIMax = 4.0;  // m/s² of trim the integrator may hold (strong headwinds)
      const double evN = vNDes - estVn;
      const double evE = vEDes - estVe;
      double aNDes = aFfN + velKp * evN + intVn;
      double aEDes = aFfE + velKp * evE + intVe;

      // ArduPilot limits the TOTAL lean angle (not each axis separately): scale the acceleration vector.
      const double maxTiltRad = activeMaxTiltDeg * kDegToRad;
      const double aLim = kGravity * std::tan(maxTiltRad);
      const double aMag = std::hypot(aNDes, aEDes);
      const bool accelSaturated = aMag > aLim;
      if (accelSaturated) {
        aNDes *= aLim / aMag;
        aEDes *= aLim / aMag;
      } else {
        // Integrate only while not saturated (anti-windup)
        intVn = clampVal(intVn + velKi * evN * dt, -velIMax, velIMax);
        intVe = clampVal(intVe + velKi * evE * dt, -velIMax, velIMax);
      }

      const double aFwd = cEstPsi * aNDes + sEstPsi * aEDes;
      const double aRight = -sEstPsi * aNDes + cEstPsi * aEDes;
      const double rawPitchCmd = -std::atan2(aFwd, kGravity);
      const double rawRollCmd = std::atan2(aRight * std::cos(rawPitchCmd), kGravity);
      // Attitude input shaping (ATC_INPUT_TC-like, tau = 0.12 s)
      const double navAlpha = clampVal(dt / (0.12 + dt), 0.01, 0.25);
      const double dRollCmd = navAlpha * (rawRollCmd - rollCmdFilt);
      const double dPitchCmd = navAlpha * (rawPitchCmd - pitchCmdFilt);
      rollCmdFilt += dRollCmd;
      pitchCmdFilt += dPitchCmd;
      // Shaped target rate is fed forward to the rate loop (ATC_RATE_FF_ENAB), so the attitude follows
      // the navigation command without the first-order lag of a pure angle-P loop.
      rollRateFf = clampVal(dRollCmd / dt, -1.2, 1.2);
      pitchRateFf = clampVal(dPitchCmd / dt, -1.2, 1.2);
      rollCmdRad = rollCmdFilt;
      pitchCmdRad = pitchCmdFilt;
    }

    // Altitude PID (Up = -D) with realistic vertical acceleration envelope (softer in ECO_RTL)
    const double estAlt = -estD;
    const double estVzUp = -estVd;
    const double activeMaxClimb = (flightMode == "ECO_RTL" || flightMode == "DEGRADED_SAFE")
                                      ? std::min(cfg.pid.maxClimbSpeedMps, 1.5)
                                      : cfg.pid.maxClimbSpeedMps;
    if (!cfg.waypoints.empty()) {
      altSetpointSlew += clampVal(cmdTargetAlt - altSetpointSlew, -activeMaxClimb * 0.85 * dt, activeMaxClimb * 0.85 * dt);
    } else {
      altSetpointSlew = cmdTargetAlt;
    }
    if (landDescentMps >= 0.0) altSetpointSlew = estAlt;  // LAND: vertical speed control, no altitude target
    const double altErr = altSetpointSlew - estAlt;
    const double vzDes = (landDescentMps >= 0.0) ? -landDescentMps
                                                 : clampVal(cfg.pid.altP * altErr, -activeMaxClimb, activeMaxClimb);
    const double vzErr = vzDes - estVzUp;
    intVz = clampVal(intVz + vzErr * dt, -2.2, 2.2);
    const double maxAzUp = (flightMode == "ECO_RTL" || flightMode == "DEGRADED_SAFE") ? 2.2 : 4.2;
    const double azCmd = clampVal(cfg.pid.velZP * vzErr + cfg.pid.velZI * intVz, -3.0, maxAzUp);
    const double tiltCos = std::max(0.55, cPhi * cTh);
    const double netVertForce = std::max(0.20 * mass * kGravity, mass * (kGravity + azCmd) - wingLiftN);
    const double totalThrustCmd = clampVal(netVertForce / tiltCos, 0.15 * mass * kGravity, 4.0 * maxMotorThrustNom * 1.18);

    // Attitude angle -> rate setpoints
    const double maxRate = 4.2;  // rad/s
    const double pDes = clampVal(cfg.pid.rollP * (rollCmdRad - st.roll) + rollRateFf, -maxRate, maxRate);
    const double qDes = clampVal(cfg.pid.pitchP * (pitchCmdRad - st.pitch) + pitchRateFf, -maxRate, maxRate);
    const double rDes = clampVal(cfg.pid.yawP * wrapPi(yawCmdRad - estYaw), -2.5, 2.5);

    // Rate PID with filtered derivative on measurement
    const double ep = pDes - st.p;
    const double eq = qDes - st.q;
    const double er = rDes - st.r;

    intP = clampVal(intP + ep * dt, -1.5, 1.5);
    intQ = clampVal(intQ + eq * dt, -1.5, 1.5);

    const double dpRaw = -(st.p - prevP) / dt;
    const double dqRaw = -(st.q - prevQ) / dt;
    const double drRaw = -(st.r - prevR) / dt;
    prevP = st.p;
    prevQ = st.q;
    prevR = st.r;

    const double lpfAlpha = clampVal(dt / (0.015 + dt), 0.05, 0.5);
    dpFilt += lpfAlpha * (dpRaw - dpFilt);
    dqFilt += lpfAlpha * (dqRaw - dqFilt);
    drFilt += lpfAlpha * (drRaw - drFilt);

    const double inertiaScaleX = af.Ixx / 0.029;
    const double inertiaScaleY = af.Iyy / 0.029;
    const double inertiaScaleZ = (af.Izz / 0.055) * (maxMotorThrustNom / 10.4);
    const double tauX = (cfg.pid.rateP * ep + cfg.pid.rateI * intP + cfg.pid.rateD * dpFilt) * inertiaScaleX;
    const double tauY = (cfg.pid.rateP * eq + cfg.pid.rateI * intQ + cfg.pid.rateD * dqFilt) * inertiaScaleY;
    // Yaw: the mixer's yaw-torque path left a ~2 s rate-loop time constant, so a weak motor's steady yaw
    // torque spun the vehicle while real ArduCopter holds heading. kYawAuthority restores a realistic yaw
    // rate bandwidth (~0.5 s) and the integrator (ATC_RAT_YAW_I-like) trims the steady torque.
    constexpr double kYawAuthority = 4.0;
    const double tauZ = (kYawAuthority * cfg.pid.yawRateP * (er + 0.5 * intR) + cfg.pid.yawRateD * drFilt) * inertiaScaleZ;

    // Multi-airframe normalized mixer with AirMode attitude-priority desaturation
    const double thrustScale = maxMotorThrustNom / 10.4;
    const double fBase = totalThrustCmd / 4.0;
    const double fRoll = clampVal(tauX / (4.0 * armEff), -3.2 * thrustScale, 3.2 * thrustScale);
    const double fPitch = clampVal(tauY / (4.0 * armEff), -3.2 * thrustScale, 3.2 * thrustScale);
    const double fYawRaw = tauZ / (4.0 * torqueYawMax);
    const double fYaw = clampVal(fYawRaw, -1.8 * thrustScale, 1.8 * thrustScale);
    // Yaw rate integrator (ATC_RAT_YAW_I) trims out steady yaw torque, e.g. from a weak motor;
    // conditional integration keeps it from winding up while the yaw output is saturated.
    if (std::fabs(fYawRaw) < 1.8 * thrustScale || fYawRaw * er < 0.0) {
      intR = clampVal(intR + er * dt, -1.5, 1.5);
    }

    std::array<double, 4> fCmd = {
        fBase - fRoll + fPitch - fYaw,
        fBase + fRoll - fPitch - fYaw,
        fBase + fRoll + fPitch + fYaw,
        fBase - fRoll - fPitch + fYaw,
    };

    // Adaptive mixer compensation on degraded rotor when enabled
    if (motorFaultNow && cfg.pid.motorCompensationEnabled) {
      fCmd[cfg.motorFaultIdx] /= std::max(0.65, motorEff[cfg.motorFaultIdx]);
    }

    const double maxAvailMotorThrust = std::max(1.0, maxMotorThrustNom * thrustDerate);
    double peakMotorDemandRatio = 0.0;
    for (int i = 0; i < 4; ++i) {
      const double availI = maxAvailMotorThrust * (cfg.pid.motorCompensationEnabled ? 1.0 : motorEff[i]);
      peakMotorDemandRatio = std::max(peakMotorDemandRatio, fCmd[i] / std::max(0.8, availI));
    }
    double peakCmdThrust = *std::max_element(fCmd.begin(), fCmd.end());
    double maxMotorCmdPct = clampVal(peakMotorDemandRatio * 100.0, 0.0, 100.0);

    // Desaturate collective thrust slightly if a single motor clips so attitude control stays intact
    if (peakCmdThrust > maxAvailMotorThrust) {
      const double excess = peakCmdThrust - maxAvailMotorThrust;
      const double shift = std::min(excess, std::max(0.0, fBase - 0.15 * maxAvailMotorThrust));
      for (int i = 0; i < 4; ++i) fCmd[i] -= shift;
    }

    std::array<double, 4> motorCmd{};
    for (int i = 0; i < 4; ++i) {
      const double rawRatio = fCmd[i] / maxAvailMotorThrust;
      motorCmd[i] = std::sqrt(clampVal(rawRatio, 0.0, 1.0));
    }

    if (maxMotorCmdPct > report.metrics.maxMotorSaturationPct) {
      report.metrics.maxMotorSaturationPct = maxMotorCmdPct;
    }
    if (maxMotorCmdPct >= 96.0 && !satWarnLogged) {
      satWarnLogged = true;
      pushEvent(t, "WARN", "MOTOR_SATURATION", "Motor thrust saturation exceeded 96% under load");
    }

    // Track attitude, altitude & step metrics
    const double rollDeg = st.roll * kRadToDeg;
    const double pitchDeg = st.pitch * kRadToDeg;
    const double altM = -st.d;
    const double altErrAbs = std::fabs(altSetpointSlew - altM);

    if (std::fabs(rollDeg) > report.metrics.maxRollDeg) report.metrics.maxRollDeg = std::fabs(rollDeg);
    if (std::fabs(pitchDeg) > report.metrics.maxPitchDeg) report.metrics.maxPitchDeg = std::fabs(pitchDeg);
    if (altErrAbs > report.metrics.maxAltitudeErrorM) report.metrics.maxAltitudeErrorM = altErrAbs;
    if (altM < report.metrics.minAltitudeM) report.metrics.minAltitudeM = altM;

    const double errRollDeg = (rollCmdRad - st.roll) * kRadToDeg;
    const double errPitchDeg = (pitchCmdRad - st.pitch) * kRadToDeg;
    rmsAttErrSqSum += (errRollDeg * errRollDeg + errPitchDeg * errPitchDeg) * 0.5;
    oscAccSqSum += (dpRaw * dpRaw + dqRaw * dqRaw) * 0.5;
    oscSamples++;

    if (inStepWindow) {
      const double signedRoll = (cfg.stepRollDeg >= 0.0) ? rollDeg : -rollDeg;
      const double targetMag = std::fabs(cfg.stepRollDeg);
      if (signedRoll > stepMaxRollDeg) stepMaxRollDeg = signedRoll;
      if (std::fabs(signedRoll - targetMag) > 0.05 * targetMag) {
        lastOutsideSettlingS = t;
      }
    }

    // 5) 4th-Order Runge-Kutta (RK4) 6-DoF Integration
    auto deriv = [&](const State6Dof& s) -> State6Dof {
      State6Dof ds;
      std::array<double, 4> thrust{};
      for (int i = 0; i < 4; ++i) {
        const double u = clampVal(s.motor[i], 0.0, 1.0);
        thrust[i] = maxMotorThrustNom * thrustDerate * motorEff[i] * u * u;
        ds.motor[i] = (motorCmd[i] - s.motor[i]) / tauMotor;
      }
      const double T = thrust[0] + thrust[1] + thrust[2] + thrust[3];
      const double mx = armEff * ((thrust[1] + thrust[2]) - (thrust[0] + thrust[3]));
      const double my = armEff * ((thrust[0] + thrust[2]) - (thrust[1] + thrust[3]));
      const double mz = (torqueYawMax / maxMotorThrustNom) * ((thrust[2] + thrust[3]) - (thrust[0] + thrust[1]));

      const double cp = std::cos(s.roll), sp = std::sin(s.roll);
      const double ct = std::cos(s.pitch), st_ = std::sin(s.pitch);
      const double cy = std::cos(s.yaw), sy = std::sin(s.yaw);

      // Thrust vector in NED (body -Z thrust rotated to NED)
      const double fxThrust = -T * (cy * st_ * cp + sy * sp);
      const double fyThrust = -T * (sy * st_ * cp - cy * sp);
      const double fzThrust = -T * (ct * cp);

      // Relative velocity against wind -> aerodynamic drag + gust pitch/roll disturbance torque
      const double vRelN = s.vn - windN;
      const double vRelE = s.ve - windE;
      const double vRelD = s.vd - windD;
      const double vRelHoriz = std::hypot(vRelN, vRelE);
      const double fxDrag = -(kDragXy * vRelHoriz + kDragLinXy) * vRelN;
      const double fyDrag = -(kDragXy * vRelHoriz + kDragLinXy) * vRelE;
      const double fzDrag = -kDragZ * std::fabs(vRelD) * vRelD;

      // Subtle aerodynamic gust moment proportional to turbulence
      const double gustTorqueX = 0.004 * turbE;
      const double gustTorqueY = -0.004 * turbN;

      ds.n = s.vn;
      ds.e = s.ve;
      ds.d = s.vd;

      ds.vn = (fxThrust + fxDrag) / mass;
      ds.ve = (fyThrust + fyDrag) / mass;
      ds.vd = (fzThrust + fzDrag - wingLiftN) / mass + kGravity;

      // Euler angle kinematics (clamped pitch to avoid gimbal singularity)
      const double ctSafe = (std::fabs(ct) < 0.15) ? (ct >= 0 ? 0.15 : -0.15) : ct;
      const double tt = st_ / ctSafe;
      ds.roll = s.p + sp * tt * s.q + cp * tt * s.r;
      ds.pitch = cp * s.q - sp * s.r;
      ds.yaw = (sp / ctSafe) * s.q + (cp / ctSafe) * s.r;

      // Rigid-body rotational dynamics + mild aerodynamic rotational damping
      ds.p = (mx + gustTorqueX - 0.008 * s.p - (Izz - Iyy) * s.q * s.r) / Ixx;
      ds.q = (my + gustTorqueY - 0.008 * s.q - (Ixx - Izz) * s.p * s.r) / Iyy;
      ds.r = (mz - 0.015 * s.r - (Iyy - Ixx) * s.p * s.q) / Izz;
      return ds;
    };

    auto addScaled = [](const State6Dof& a, const State6Dof& b, double h) -> State6Dof {
      State6Dof out;
      out.n = a.n + h * b.n;
      out.e = a.e + h * b.e;
      out.d = a.d + h * b.d;
      out.vn = a.vn + h * b.vn;
      out.ve = a.ve + h * b.ve;
      out.vd = a.vd + h * b.vd;
      out.roll = a.roll + h * b.roll;
      out.pitch = a.pitch + h * b.pitch;
      out.yaw = a.yaw + h * b.yaw;
      out.p = a.p + h * b.p;
      out.q = a.q + h * b.q;
      out.r = a.r + h * b.r;
      for (int i = 0; i < 4; ++i) {
        out.motor[i] = clampVal(a.motor[i] + h * b.motor[i], 0.0, 1.0);
      }
      return out;
    };

    const State6Dof k1 = deriv(st);
    const State6Dof k2 = deriv(addScaled(st, k1, 0.5 * dt));
    const State6Dof k3 = deriv(addScaled(st, k2, 0.5 * dt));
    const State6Dof k4 = deriv(addScaled(st, k3, dt));

    st.n += (dt / 6.0) * (k1.n + 2.0 * k2.n + 2.0 * k3.n + k4.n);
    st.e += (dt / 6.0) * (k1.e + 2.0 * k2.e + 2.0 * k3.e + k4.e);
    st.d += (dt / 6.0) * (k1.d + 2.0 * k2.d + 2.0 * k3.d + k4.d);
    st.vn += (dt / 6.0) * (k1.vn + 2.0 * k2.vn + 2.0 * k3.vn + k4.vn);
    st.ve += (dt / 6.0) * (k1.ve + 2.0 * k2.ve + 2.0 * k3.ve + k4.ve);
    st.vd += (dt / 6.0) * (k1.vd + 2.0 * k2.vd + 2.0 * k3.vd + k4.vd);
    st.roll = clampVal(st.roll + (dt / 6.0) * (k1.roll + 2.0 * k2.roll + 2.0 * k3.roll + k4.roll), -1.45, 1.45);
    st.pitch = clampVal(st.pitch + (dt / 6.0) * (k1.pitch + 2.0 * k2.pitch + 2.0 * k3.pitch + k4.pitch), -1.45, 1.45);
    st.yaw = wrapPi(st.yaw + (dt / 6.0) * (k1.yaw + 2.0 * k2.yaw + 2.0 * k3.yaw + k4.yaw));
    st.p = clampVal(st.p + (dt / 6.0) * (k1.p + 2.0 * k2.p + 2.0 * k3.p + k4.p), -20.0, 20.0);
    st.q = clampVal(st.q + (dt / 6.0) * (k1.q + 2.0 * k2.q + 2.0 * k3.q + k4.q), -20.0, 20.0);
    st.r = clampVal(st.r + (dt / 6.0) * (k1.r + 2.0 * k2.r + 2.0 * k3.r + k4.r), -12.0, 12.0);
    for (int i = 0; i < 4; ++i) {
      st.motor[i] = clampVal(st.motor[i] + (dt / 6.0) * (k1.motor[i] + 2.0 * k2.motor[i] + 2.0 * k3.motor[i] + k4.motor[i]), 0.0, 1.0);
    }

    // Ground-truth Geofence & No-Fly Zone containment audit
    {
      bool fenceNow = false;
      if (cfg.geofenceRadiusM > 0.0) {
        const double excR = std::hypot(st.n, st.e) - cfg.geofenceRadiusM;
        if (excR > 0.0) {
          fenceNow = true;
          report.metrics.geofenceBreached = true;
          report.metrics.maxGeofenceExcursionM = std::max(report.metrics.maxGeofenceExcursionM, excR);
        }
      }
      if (cfg.geofenceMaxAltM > 0.0) {
        const double excAlt = (-st.d) - cfg.geofenceMaxAltM;
        if (excAlt > 0.0) {
          fenceNow = true;
          report.metrics.geofenceBreached = true;
          report.metrics.maxGeofenceExcursionM = std::max(report.metrics.maxGeofenceExcursionM, excAlt);
        }
      }
      if (fenceNow && !inFenceBreach) {
        report.metrics.geofenceBreachCount++;
        if (!fenceBreachLogged) {
          fenceBreachLogged = true;
          pushEvent(t, "CRITICAL", "GEOFENCE_BREACH",
                    "Vehicle exceeded configured cylindrical or altitude geofence boundary");
        }
      }
      inFenceBreach = fenceNow;

      bool nfzNow = false;
      for (const auto& nfz : cfg.noFlyZones) {
        const double clearance = std::hypot(st.n - nfz.centerNorthM, st.e - nfz.centerEastM) - nfz.radiusM;
        if (clearance < report.metrics.minNoFlyClearanceM) {
          report.metrics.minNoFlyClearanceM = clearance;
        }
        if (clearance < 0.0) {
          nfzNow = true;
          report.metrics.noFlyZoneBreached = true;
          report.metrics.maxGeofenceExcursionM = std::max(report.metrics.maxGeofenceExcursionM, -clearance);
        }
      }
      if (nfzNow && !inNfzBreach) {
        report.metrics.geofenceBreachCount++;
        if (!nfzBreachLogged) {
          nfzBreachLogged = true;
          pushEvent(t, "CRITICAL", "NFZ_BREACH",
                    "Vehicle penetrated restricted circular No-Fly Zone airspace");
        }
      }
      inNfzBreach = nfzNow;
    }

    // 6) Telemetry sample logging
    if (step % logStride == 0) {
      TelemetrySample sample;
      sample.tS = t;
      sample.northM = st.n;
      sample.eastM = st.e;
      sample.altM = -st.d;
      sample.targetNorthM = cmdTargetN;
      sample.targetEastM = cmdTargetE;
      sample.targetAltM = cmdTargetAlt;
      sample.speedMps = std::hypot(st.vn, st.ve);
      sample.rollDeg = st.roll * kRadToDeg;
      sample.pitchDeg = st.pitch * kRadToDeg;
      sample.yawDeg = st.yaw * kRadToDeg;
      sample.rollCmdDeg = rollCmdRad * kRadToDeg;
      sample.pitchCmdDeg = pitchCmdRad * kRadToDeg;
      sample.windSpeedMps = windSpeed;
      sample.batteryV = batteryV;
      sample.currentA = currentA;
      sample.socPct = soc * 100.0;
      sample.motorSatPct = maxMotorCmdPct;
      sample.motors = st.motor;
      sample.gpsFix = gpsFix;
      sample.satellites = satellites;
      sample.ekfDriftM = ekfDriftM;
      sample.ekfPosVar = ekfPosVar;
      sample.flightMode = flightMode;
      report.telemetry.push_back(std::move(sample));
    }

    // 7) Authentic MAVLink v2 binary frame generation (rotating real message suite)
    if (step % mavStride == 0) {
      const uint32_t bootMs = static_cast<uint32_t>(t * 1000.0);
      const int slot = (step / mavStride) % 5;
      mavlink::EncodedFrame frame;
      if (slot == 0) {
        const uint32_t customMode = batteryFsTriggered ? 6u : (gpsLost ? 2u : 3u);
        frame = mavlink::encodeFrame(
            mavSeq++, 1, 1, mavlink::MsgId::HEARTBEAT, bootMs,
            mavlink::buildHeartbeatPayload(customMode, af.mavType, 3 /*ARDUPILOT*/, 0x81, 4 /*ACTIVE*/),
            "{\"mode\":\"" + flightMode + "\",\"airframe\":\"" + af.id + "\",\"mavType\":" + std::to_string(af.mavType) + ",\"armed\":true}");
      } else if (slot == 1) {
        const uint16_t mv = static_cast<uint16_t>(clampVal(batteryV * 1000.0, 0.0, 65000.0));
        const int16_t ca = static_cast<int16_t>(clampVal(currentA * 100.0, 0.0, 32000.0));
        const int8_t rem = static_cast<int8_t>(clampVal(soc * 100.0, 0.0, 100.0));
        frame = mavlink::encodeFrame(
            mavSeq++, 1, 1, mavlink::MsgId::SYS_STATUS, bootMs,
            mavlink::buildSysStatusPayload(0x3F, 0x3F, gpsLost ? 0x1F : 0x3F, 480, mv, ca, rem),
            "{\"voltageV\":" + json::fmtNum(batteryV, 2) + ",\"currentA\":" + json::fmtNum(currentA, 1) +
                ",\"socPct\":" + json::fmtNum(soc * 100.0, 1) + "}");
      } else if (slot == 2) {
        frame = mavlink::encodeFrame(
            mavSeq++, 1, 1, mavlink::MsgId::ATTITUDE, bootMs,
            mavlink::buildAttitudePayload(bootMs, static_cast<float>(st.roll), static_cast<float>(st.pitch),
                                          static_cast<float>(st.yaw), static_cast<float>(st.p),
                                          static_cast<float>(st.q), static_cast<float>(st.r)),
            "{\"rollDeg\":" + json::fmtNum(st.roll * kRadToDeg, 2) +
                ",\"pitchDeg\":" + json::fmtNum(st.pitch * kRadToDeg, 2) +
                ",\"yawDeg\":" + json::fmtNum(st.yaw * kRadToDeg, 2) + "}");
      } else if (slot == 3) {
        const uint16_t ekfFlags = gpsLost ? 0x0007 : 0x003F;
        frame = mavlink::encodeFrame(
            mavSeq++, 1, 1, mavlink::MsgId::EKF_STATUS_REPORT, bootMs,
            mavlink::buildEkfStatusReportPayload(static_cast<float>(ekfVelVar), static_cast<float>(ekfPosVar),
                                                 0.06f, 0.04f, 0.03f, ekfFlags),
            "{\"posVar\":" + json::fmtNum(ekfPosVar, 3) + ",\"velVar\":" + json::fmtNum(ekfVelVar, 3) +
                ",\"driftM\":" + json::fmtNum(ekfDriftM, 2) + "}");
      } else {
        const int32_t lat = static_cast<int32_t>(41.0082 * 1e7 + st.n * 90.0);
        const int32_t lon = static_cast<int32_t>(28.9784 * 1e7 + st.e * 118.0);
        frame = mavlink::encodeFrame(
            mavSeq++, 1, 1, mavlink::MsgId::GPS_RAW_INT, bootMs,
            mavlink::buildGpsRawIntPayload(static_cast<uint64_t>(bootMs) * 1000ULL, lat, lon,
                                           static_cast<int32_t>((-st.d) * 1000.0), gpsLost ? 9999 : 90,
                                           gpsLost ? 9999 : 120,
                                           static_cast<uint16_t>(std::hypot(st.vn, st.ve) * 100.0), 0,
                                           static_cast<uint8_t>(gpsFix), static_cast<uint8_t>(satellites)),
            "{\"fixType\":" + std::to_string(gpsFix) + ",\"satellites\":" + std::to_string(satellites) + "}");
      }
      report.metrics.mavlinkFramesGenerated++;
      if (frame.crcValid) report.metrics.mavlinkCrcValidCount++;
      if (report.mavlinkFrames.size() < 160) {
        report.mavlinkFrames.push_back(std::move(frame));
      }
    }

    // Controlled touchdown in a LAND failsafe: disarm and end the run (not a crash)
    if (landDescentMps > 0.0 && -st.d <= 0.6 && std::fabs(st.vd) < 1.2) {
      landed = true;
      pushEvent(t, "INFO", "LANDED", "Failsafe landing completed; motors disarmed");
      break;
    }

    // Check ground impact or extreme flip crash
    if (-st.d <= 0.4 || std::fabs(st.roll) > 1.28 || std::fabs(st.pitch) > 1.28) {
      crashed = true;
      pushEvent(t, "CRITICAL", "CRASH_DETECTED", "Vehicle lost stability or impacted terrain");
      break;
    }
  }

  if (!crashed && !landed) {
    pushEvent(cfg.durationS, "INFO", "MISSION_COMPLETE", "SITL simulation horizon completed cleanly");
  }

  // Finalize aggregate metrics
  report.metrics.crashed = crashed;
  report.metrics.brownout = brownout;
  report.metrics.endSocPct = soc * 100.0;
  report.metrics.waypointsReached = wpReachedCount;
  if (cfg.noFlyZones.empty()) {
    report.metrics.minNoFlyClearanceM = 999.0;
  }
  report.metrics.gpsDropoutDurationS = (cfg.gpsDropoutStartS >= 0.0) ? cfg.gpsDropoutDurationS : 0.0;
  report.metrics.rmsAttitudeErrDeg = (oscSamples > 0) ? std::sqrt(rmsAttErrSqSum / oscSamples) : 0.0;
  report.metrics.oscillationIndex = (oscSamples > 0) ? std::sqrt(oscAccSqSum / oscSamples) : 0.0;
  const double goalN = cfg.waypoints.empty() ? cfg.targetNorthM : cfg.waypoints.back().northM;
  const double goalE = cfg.waypoints.empty() ? cfg.targetEastM : cfg.waypoints.back().eastM;
  report.metrics.finalGoalDistM = std::hypot(goalN - st.n, goalE - st.e);
  report.metrics.maxHorizontalErrorM = std::max(report.metrics.maxEkfDriftM,
                                                (std::fabs(goalN - cfg.startNorthM) < 0.1 && cfg.waypoints.empty())
                                                    ? std::hypot(st.n - goalN, st.e - goalE)
                                                    : report.metrics.maxEkfDriftM);

  if (std::fabs(cfg.stepRollDeg) > 0.1) {
    const double targetMag = std::fabs(cfg.stepRollDeg);
    report.metrics.rollOvershootPct = std::max(0.0, ((stepMaxRollDeg - targetMag) / targetMag) * 100.0);
    report.metrics.settlingTimeS = std::max(0.0, lastOutsideSettlingS - cfg.stepStartS);
  }

  // Evaluate Safety Envelope & Root Causes
  int score = 100;
  if (report.metrics.crashed) {
    score -= 60;
    report.failureReasons.push_back("Araç kontrol kaybı veya zemin çarpması yaşadı.");
    report.rootCauses.push_back("LOSS_OF_CONTROL");
  }
  if (report.metrics.brownout || report.metrics.minBatteryV < cfg.minAllowedBatteryV) {
    score -= 32;
    report.failureReasons.push_back("Batarya voltajı güvenli tabanın (" +
                                    json::fmtNum(cfg.minAllowedBatteryV, 2) + "V) altına düştü: " +
                                    json::fmtNum(report.metrics.minBatteryV, 2) + "V.");
    report.rootCauses.push_back("BATTERY_VOLTAGE_SAG");
  }
  if (report.metrics.maxMotorSaturationPct > cfg.maxAllowedMotorSatPct) {
    score -= 22;
    report.failureReasons.push_back("Motor itki doyumu %" +
                                    json::fmtNum(report.metrics.maxMotorSaturationPct, 1) +
                                    " ile güvenli sınırı aştı.");
    report.rootCauses.push_back("MOTOR_THRUST_SATURATION");
  }
  if (std::fabs(cfg.stepRollDeg) > 0.1) {
    if (report.metrics.rollOvershootPct > cfg.maxAllowedOvershootPct) {
      score -= 24;
      report.failureReasons.push_back("Roll adım aşımı (overshoot) %" +
                                      json::fmtNum(report.metrics.rollOvershootPct, 1) +
                                      " ile sınırı (%" + json::fmtNum(cfg.maxAllowedOvershootPct, 0) + ") aştı.");
      report.rootCauses.push_back("PID_OVER_AGGRESSIVE_P");
    }
    if (report.metrics.settlingTimeS > cfg.maxAllowedSettlingS) {
      score -= 18;
      report.failureReasons.push_back("Yerleşme süresi " + json::fmtNum(report.metrics.settlingTimeS, 2) +
                                      "s ile sınırı (" + json::fmtNum(cfg.maxAllowedSettlingS, 1) + "s) aştı.");
      report.rootCauses.push_back("PID_UNDERDAMPED_SETTLING");
    }
  }
  if (report.metrics.oscillationIndex > cfg.maxAllowedOscillationIdx) {
    score -= 20;
    report.failureReasons.push_back("Yüksek frekanslı açısal salınım indeksi (" +
                                    json::fmtNum(report.metrics.oscillationIndex, 1) + ") tespit edildi.");
    report.rootCauses.push_back("PID_HIGH_FREQ_OSCILLATION");
  }
  if (report.metrics.maxAltitudeErrorM > cfg.maxAllowedAltErrorM) {
    score -= 18;
    report.failureReasons.push_back("İrtifa hatası " + json::fmtNum(report.metrics.maxAltitudeErrorM, 2) +
                                    "m ile sınırı (" + json::fmtNum(cfg.maxAllowedAltErrorM, 1) + "m) aştı.");
    if (report.metrics.baroBiasPeakM > 1.2 && !cfg.pid.rangefinderEnabled) {
      report.rootCauses.push_back("BARO_ALTITUDE_DRIFT");
    } else {
      report.rootCauses.push_back("ALTITUDE_HOLD_DEFICIT");
    }
  }
  if (report.metrics.motorFaultActive && !cfg.pid.motorCompensationEnabled &&
      (report.metrics.maxMotorSaturationPct > cfg.maxAllowedMotorSatPct || report.metrics.rmsAttitudeErrDeg > 2.2)) {
    score -= 20;
    report.failureReasons.push_back("Motor itki düşüşü adaptif karıştırıcı olmadan kontrol marjını zorladı.");
    report.rootCauses.push_back("ACTUATOR_DEGRADATION");
  }
  if (report.metrics.maxYawErrorDeg > cfg.maxAllowedYawErrorDeg) {
    score -= 18;
    report.failureReasons.push_back("Pusula sapması nedeniyle yaw yönelim hatası " +
                                    json::fmtNum(report.metrics.maxYawErrorDeg, 1) + "° ile sınırı (" +
                                    json::fmtNum(cfg.maxAllowedYawErrorDeg, 0) + "°) aştı.");
    report.rootCauses.push_back("COMPASS_YAW_INTERFERENCE");
  }
  if (report.metrics.maxEkfDriftM > cfg.maxAllowedEkfDriftM) {
    score -= 28;
    report.failureReasons.push_back("GPS kesintisinde EKF yatay sürüklenmesi " +
                                    json::fmtNum(report.metrics.maxEkfDriftM, 2) + "m ile koridor sınırını (" +
                                    json::fmtNum(cfg.maxAllowedEkfDriftM, 1) + "m) aştı.");
    report.rootCauses.push_back("GPS_DENIED_EKF_DRIFT");
  }
  if (report.metrics.geofenceBreached || report.metrics.noFlyZoneBreached) {
    score -= 32;
    report.failureReasons.push_back("Hava sahası geofence veya Yasak Bölge (NFZ) sınırı ihlal edildi (maks. taşma: " +
                                    json::fmtNum(report.metrics.maxGeofenceExcursionM, 2) + "m).");
    report.rootCauses.push_back("GEOFENCE_BREACH");
  }
  if (report.metrics.waypointsTotal > 0 && report.metrics.waypointsReached < report.metrics.waypointsTotal &&
      !report.metrics.rtlTriggered) {
    score -= 20;
    report.failureReasons.push_back("Çoklu görev noktaları tamamlanamadı: " +
                                    std::to_string(report.metrics.waypointsReached) + "/" +
                                    std::to_string(report.metrics.waypointsTotal) + " waypoint ulaşıldı.");
    report.rootCauses.push_back("MISSION_INCOMPLETE");
  }

  // Single-target mission that made (almost) no headway towards its goal without any failsafe explaining
  // it — e.g. a headwind stronger than the lean-angle limit can overcome. Slow but steady progress (a
  // deliberately derated, degraded-safe flight) is not penalised: the run horizon is not a deadline.
  if (cfg.waypoints.empty() && !report.metrics.crashed && !report.metrics.rtlTriggered &&
      !report.metrics.gpsFailsafeTriggered && std::fabs(cfg.stepRollDeg) < 0.1) {
    const double legM = std::hypot(goalN - cfg.startNorthM, goalE - cfg.startEastM);
    const double allowedM = std::max(5.0, 0.75 * legM);
    if (legM > 1.0 && report.metrics.finalGoalDistM > allowedM) {
      score -= 20;
      report.failureReasons.push_back("Görev hedefine doğru ilerleme sağlanamadı: süre sonunda hedefe " +
                                      json::fmtNum(report.metrics.finalGoalDistM, 1) + " m kaldı (rota " +
                                      json::fmtNum(legM, 1) + " m).");
      report.rootCauses.push_back("MISSION_NO_HEADWAY");
    }
  }

  report.score = std::max(0, std::min(100, score));
  report.passed = report.failureReasons.empty();
  // Crashes and airspace violations are hard safety failures whatever the remaining score
  const bool hardFail = report.metrics.crashed || report.metrics.geofenceBreached || report.metrics.noFlyZoneBreached;
  report.verdict = report.passed ? "PASS" : ((report.score >= 65 && !hardFail) ? "WARN" : "FAIL");

  const auto wallEnd = std::chrono::steady_clock::now();
  report.metrics.computeTimeMs =
      std::chrono::duration<double, std::milli>(wallEnd - wallStart).count();

  return report;
}

inline std::string serializeReportJson(const SimulationReport& r) {
  std::ostringstream o;
  o << "{";
  const AirframeSpec af = resolveAirframeSpec(r.config.airframeType);
  o << "\"engine\":\"aeroverify-cpp20-rk4\",";
  o << "\"scenarioId\":\"" << json::escape(r.config.scenarioId) << "\",";
  o << "\"scenarioName\":\"" << json::escape(r.config.name) << "\",";
  o << "\"airframeType\":\"" << json::escape(af.id) << "\",";
  o << "\"airframe\":{"
    << "\"id\":\"" << json::escape(af.id) << "\","
    << "\"label\":\"" << json::escape(af.label) << "\","
    << "\"mavType\":" << static_cast<int>(af.mavType) << ","
    << "\"rotorCount\":" << af.rotorCount << ","
    << "\"massKg\":" << json::fmtNum(af.baseMassKg + r.config.payloadMassKg, 2) << ","
    << "\"wingLiftCapable\":" << (af.wingLiftUnloadMax > 0.0 ? "true" : "false") << ","
    << "\"redundancyFactor\":" << json::fmtNum(1.0 - af.motorFaultAttenuation, 2)
    << "},";
  o << "\"summary\":{";
  o << "\"passed\":" << (r.passed ? "true" : "false") << ",";
  o << "\"verdict\":\"" << r.verdict << "\",";
  o << "\"score\":" << r.score << ",";
  o << "\"failureReasons\":[";
  for (size_t i = 0; i < r.failureReasons.size(); ++i) {
    if (i) o << ",";
    o << "\"" << json::escape(r.failureReasons[i]) << "\"";
  }
  o << "],\"rootCauses\":[";
  for (size_t i = 0; i < r.rootCauses.size(); ++i) {
    if (i) o << ",";
    o << "\"" << json::escape(r.rootCauses[i]) << "\"";
  }
  o << "]},";

  // Active PID & failsafe configuration snapshot
  const auto& p = r.config.pid;
  o << "\"pid\":{";
  o << "\"rollP\":" << json::fmtNum(p.rollP, 3) << ",";
  o << "\"pitchP\":" << json::fmtNum(p.pitchP, 3) << ",";
  o << "\"yawP\":" << json::fmtNum(p.yawP, 3) << ",";
  o << "\"rateP\":" << json::fmtNum(p.rateP, 4) << ",";
  o << "\"rateI\":" << json::fmtNum(p.rateI, 4) << ",";
  o << "\"rateD\":" << json::fmtNum(p.rateD, 5) << ",";
  o << "\"altP\":" << json::fmtNum(p.altP, 3) << ",";
  o << "\"velZP\":" << json::fmtNum(p.velZP, 3) << ",";
  o << "\"velZI\":" << json::fmtNum(p.velZI, 3) << ",";
  o << "\"posP\":" << json::fmtNum(p.posP, 3) << ",";
  o << "\"velXyP\":" << json::fmtNum(p.velXyP, 3) << ",";
  o << "\"maxTiltDeg\":" << json::fmtNum(p.maxTiltDeg, 1) << ",";
  o << "\"maxHorizSpeedMps\":" << json::fmtNum(p.maxHorizSpeedMps, 2) << ",";
  o << "\"batteryFailsafeV\":" << json::fmtNum(p.batteryFailsafeV, 2) << ",";
  o << "\"batteryFailsafeAction\":\"" << json::escape(p.batteryFailsafeAction) << "\",";
  o << "\"energyEcoTiltDeg\":" << json::fmtNum(p.energyEcoTiltDeg, 1) << ",";
  o << "\"gpsFailsafeAction\":\"" << json::escape(p.gpsFailsafeAction) << "\",";
  o << "\"opticalFlowEnabled\":" << (p.opticalFlowEnabled ? "true" : "false") << ",";
  o << "\"ekfInnovationGate\":" << json::fmtNum(p.ekfInnovationGate, 2) << ",";
  o << "\"rangefinderEnabled\":" << (p.rangefinderEnabled ? "true" : "false") << ",";
  o << "\"compassFailsafeAction\":\"" << json::escape(p.compassFailsafeAction) << "\",";
  o << "\"motorCompensationEnabled\":" << (p.motorCompensationEnabled ? "true" : "false") << ",";
  o << "\"geofenceAction\":\"" << json::escape(p.geofenceAction) << "\"";
  o << "},";

  // Mission & Geofence geometry snapshot
  o << "\"mission\":{";
  o << "\"geofenceRadiusM\":" << json::fmtNum(r.config.geofenceRadiusM, 1) << ",";
  o << "\"geofenceMaxAltM\":" << json::fmtNum(r.config.geofenceMaxAltM, 1) << ",";
  o << "\"waypoints\":[";
  for (size_t i = 0; i < r.config.waypoints.size(); ++i) {
    if (i) o << ",";
    const auto& wp = r.config.waypoints[i];
    o << "{\"northM\":" << json::fmtNum(wp.northM, 2)
      << ",\"eastM\":" << json::fmtNum(wp.eastM, 2)
      << ",\"altM\":" << json::fmtNum(wp.altM, 2)
      << ",\"holdS\":" << json::fmtNum(wp.holdS, 2) << "}";
  }
  o << "],\"noFlyZones\":[";
  for (size_t i = 0; i < r.config.noFlyZones.size(); ++i) {
    if (i) o << ",";
    const auto& z = r.config.noFlyZones[i];
    o << "{\"centerNorthM\":" << json::fmtNum(z.centerNorthM, 2)
      << ",\"centerEastM\":" << json::fmtNum(z.centerEastM, 2)
      << ",\"radiusM\":" << json::fmtNum(z.radiusM, 2) << "}";
  }
  o << "]},";

  // Metrics
  const auto& m = r.metrics;
  o << "\"metrics\":{";
  o << "\"maxRollDeg\":" << json::fmtNum(m.maxRollDeg, 2) << ",";
  o << "\"maxPitchDeg\":" << json::fmtNum(m.maxPitchDeg, 2) << ",";
  o << "\"rollOvershootPct\":" << json::fmtNum(m.rollOvershootPct, 2) << ",";
  o << "\"settlingTimeS\":" << json::fmtNum(m.settlingTimeS, 3) << ",";
  o << "\"oscillationIndex\":" << json::fmtNum(m.oscillationIndex, 2) << ",";
  o << "\"rmsAttitudeErrDeg\":" << json::fmtNum(m.rmsAttitudeErrDeg, 2) << ",";
  o << "\"minBatteryV\":" << json::fmtNum(m.minBatteryV, 3) << ",";
  o << "\"endSocPct\":" << json::fmtNum(m.endSocPct, 2) << ",";
  o << "\"peakCurrentA\":" << json::fmtNum(m.peakCurrentA, 2) << ",";
  o << "\"maxMotorSaturationPct\":" << json::fmtNum(m.maxMotorSaturationPct, 2) << ",";
  o << "\"maxAltitudeErrorM\":" << json::fmtNum(m.maxAltitudeErrorM, 3) << ",";
  o << "\"minAltitudeM\":" << json::fmtNum(m.minAltitudeM, 2) << ",";
  o << "\"maxHorizontalErrorM\":" << json::fmtNum(m.maxHorizontalErrorM, 3) << ",";
  o << "\"finalGoalDistM\":" << json::fmtNum(m.finalGoalDistM, 2) << ",";
  o << "\"maxEkfDriftM\":" << json::fmtNum(m.maxEkfDriftM, 3) << ",";
  o << "\"maxEkfPosVariance\":" << json::fmtNum(m.maxEkfPosVariance, 3) << ",";
  o << "\"maxYawErrorDeg\":" << json::fmtNum(m.maxYawErrorDeg, 2) << ",";
  o << "\"baroBiasPeakM\":" << json::fmtNum(m.baroBiasPeakM, 2) << ",";
  o << "\"motorFaultActive\":" << (m.motorFaultActive ? "true" : "false") << ",";
  o << "\"gpsDropoutDurationS\":" << json::fmtNum(m.gpsDropoutDurationS, 1) << ",";
  o << "\"crashed\":" << (m.crashed ? "true" : "false") << ",";
  o << "\"brownout\":" << (m.brownout ? "true" : "false") << ",";
  o << "\"rtlTriggered\":" << (m.rtlTriggered ? "true" : "false") << ",";
  o << "\"gpsFailsafeTriggered\":" << (m.gpsFailsafeTriggered ? "true" : "false") << ",";
  o << "\"waypointsTotal\":" << m.waypointsTotal << ",";
  o << "\"waypointsReached\":" << m.waypointsReached << ",";
  o << "\"geofenceBreached\":" << (m.geofenceBreached ? "true" : "false") << ",";
  o << "\"geofenceBreachCount\":" << m.geofenceBreachCount << ",";
  o << "\"maxGeofenceExcursionM\":" << json::fmtNum(m.maxGeofenceExcursionM, 2) << ",";
  o << "\"noFlyZoneBreached\":" << (m.noFlyZoneBreached ? "true" : "false") << ",";
  o << "\"minNoFlyClearanceM\":" << json::fmtNum(m.minNoFlyClearanceM, 2) << ",";
  o << "\"mavlinkFramesGenerated\":" << m.mavlinkFramesGenerated << ",";
  o << "\"mavlinkCrcValidCount\":" << m.mavlinkCrcValidCount << ",";
  o << "\"simSteps\":" << m.simSteps << ",";
  o << "\"computeTimeMs\":" << json::fmtNum(m.computeTimeMs, 3);
  o << "},";

  // Events
  o << "\"events\":[";
  for (size_t i = 0; i < r.events.size(); ++i) {
    if (i) o << ",";
    const auto& ev = r.events[i];
    o << "{\"tS\":" << json::fmtNum(ev.tS, 2)
      << ",\"severity\":\"" << json::escape(ev.severity) << "\""
      << ",\"code\":\"" << json::escape(ev.code) << "\""
      << ",\"message\":\"" << json::escape(ev.message) << "\"}";
  }
  o << "],";

  // Telemetry samples
  o << "\"telemetry\":[";
  for (size_t i = 0; i < r.telemetry.size(); ++i) {
    if (i) o << ",";
    const auto& s = r.telemetry[i];
    o << "{\"t\":" << json::fmtNum(s.tS, 2)
      << ",\"n\":" << json::fmtNum(s.northM, 2)
      << ",\"e\":" << json::fmtNum(s.eastM, 2)
      << ",\"alt\":" << json::fmtNum(s.altM, 2)
      << ",\"tn\":" << json::fmtNum(s.targetNorthM, 2)
      << ",\"te\":" << json::fmtNum(s.targetEastM, 2)
      << ",\"talt\":" << json::fmtNum(s.targetAltM, 2)
      << ",\"spd\":" << json::fmtNum(s.speedMps, 2)
      << ",\"roll\":" << json::fmtNum(s.rollDeg, 2)
      << ",\"pitch\":" << json::fmtNum(s.pitchDeg, 2)
      << ",\"yaw\":" << json::fmtNum(s.yawDeg, 2)
      << ",\"rcmd\":" << json::fmtNum(s.rollCmdDeg, 2)
      << ",\"pcmd\":" << json::fmtNum(s.pitchCmdDeg, 2)
      << ",\"wind\":" << json::fmtNum(s.windSpeedMps, 2)
      << ",\"battV\":" << json::fmtNum(s.batteryV, 2)
      << ",\"currA\":" << json::fmtNum(s.currentA, 1)
      << ",\"soc\":" << json::fmtNum(s.socPct, 1)
      << ",\"sat\":" << json::fmtNum(s.motorSatPct, 1)
      << ",\"m\":[" << json::fmtNum(s.motors[0], 3) << "," << json::fmtNum(s.motors[1], 3) << ","
      << json::fmtNum(s.motors[2], 3) << "," << json::fmtNum(s.motors[3], 3) << "]"
      << ",\"gps\":" << s.gpsFix
      << ",\"sats\":" << s.satellites
      << ",\"drift\":" << json::fmtNum(s.ekfDriftM, 2)
      << ",\"ekfVar\":" << json::fmtNum(s.ekfPosVar, 3)
      << ",\"mode\":\"" << json::escape(s.flightMode) << "\"}";
  }
  o << "],";

  // MAVLink v2 binary frames
  o << "\"mavlinkFrames\":[";
  for (size_t i = 0; i < r.mavlinkFrames.size(); ++i) {
    if (i) o << ",";
    const auto& f = r.mavlinkFrames[i];
    o << "{\"seq\":" << static_cast<int>(f.seq)
      << ",\"sysid\":" << static_cast<int>(f.sysid)
      << ",\"compid\":" << static_cast<int>(f.compid)
      << ",\"msgid\":" << f.msgid
      << ",\"msgName\":\"" << mavlink::msgNameForId(f.msgid) << "\""
      << ",\"timestampMs\":" << f.timestampMs
      << ",\"byteLength\":" << f.rawBytes.size()
      << ",\"crcHex\":\"" << mavlink::u16ToHex(f.crc) << "\""
      << ",\"crcValid\":" << (f.crcValid ? "true" : "false")
      << ",\"hex\":\"" << mavlink::bytesToHex(f.rawBytes) << "\""
      << ",\"fields\":" << f.summaryJson << "}";
  }
  o << "]";

  o << "}";
  return o.str();
}

}  // namespace aeroverify::sim
