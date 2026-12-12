#pragma once

// Preset verification scenarios.

#include <algorithm>
#include <string>
#include "types.hpp"

namespace aeroverify::sim {

// Turkish display name of a preset scenario (preset names are English).
inline std::string scenarioNameTr(const std::string& id, const std::string& englishName) {
  if (id == "pid_oscillation_step") return "Agresif PID Salınım & Step Yanıtı Testi";
  if (id == "wind_energy_crisis") return "Şiddetli Karşı Rüzgar & Batarya Voltaj Düşümü";
  if (id == "gps_denied_urban") return "Kentsel Kanyon GPS Kesintisi & EKF Sapması";
  if (id == "actuator_sensor_fault") return "Motor Güç Kaybı, Barometre Kayması & Pusula Paraziti";
  if (id == "mission_geofence_rtl") return "Çoklu Waypoint Görevi, Geofence & Yasak Bölge Kaçınması";
  if (id == "nominal_hover") return "Nominal Uçuş & Referans Doğrulama";
  return englishName;
}

// Preset geometry is sized for multirotors (tens of metres). A fixed-wing cruising at 22 m/s with a ≈ 96 m
// loiter circle needs the same mission stretched: horizontal distances × 10 (geofence × 14, so the turns at
// the outer waypoints fit inside it) and the flight time × 2.5. Fault timings (gusts, GPS loss, motor/sensor
// faults, roll step) stay as they are.
constexpr double kFixedWingDistanceScale = 10.0;
constexpr double kFixedWingFenceScale = 14.0;
constexpr double kFixedWingTimeScale = 2.5;

inline void scaleScenarioForFixedWing(ScenarioConfig& sc) {
  const double k = kFixedWingDistanceScale;
  sc.startNorthM *= k;
  sc.startEastM *= k;
  sc.targetNorthM *= k;
  sc.targetEastM *= k;
  for (auto& wp : sc.waypoints) {
    wp.northM *= k;
    wp.eastM *= k;
  }
  for (auto& z : sc.noFlyZones) {
    z.centerNorthM *= k;
    z.centerEastM *= k;
    z.radiusM *= k;
  }
  sc.geofenceRadiusM *= kFixedWingFenceScale;
  sc.durationS = std::min(120.0, sc.durationS * kFixedWingTimeScale);
}

inline ScenarioConfig presetScenario(const std::string& id) {
  ScenarioConfig sc;
  sc.scenarioId = id;

  if (id == "pid_oscillation_step") {
    sc.name = "Aggressive PID Oscillation & Step Response";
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
    sc.name = "Strong Headwind & Battery Voltage Sag";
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
    sc.name = "Urban Canyon GPS Loss & EKF Drift";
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
    sc.name = "Weak Motor, Barometer Drift & Compass Interference";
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
    sc.name = "Waypoint Mission, Geofence & No-Fly Zone Avoidance";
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
  sc.name = "Nominal Flight & Reference Verification";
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

}  // namespace aeroverify::sim
