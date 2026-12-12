#pragma once

// Plain data types: PID/failsafe configuration, scenario definition, vehicle state, telemetry, events, metrics and the report.

#include <array>
#include <cstdint>
#include <string>
#include <vector>
#include "../mavlink_v2.hpp"

namespace aeroverify::sim {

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

struct ScenarioConfig {
  std::string scenarioId = "custom";
  std::string name = "Custom SITL Scenario";
  std::string airframeType = "quadcopter_x";
  std::string lang = "en";      // language of human-readable texts: "en" (default) or "tr"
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

  // Fixed-wing only: AIRSPEED_CRUISE override (0 = model default 22 m/s) and an optional initial heading
  // (degrees from north; -999 = head for the first target). Used by the ArduPlane fidelity benchmark.
  double fixedWingCruiseMps = 0.0;
  double startHeadingDeg = -999.0;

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

}  // namespace aeroverify::sim
