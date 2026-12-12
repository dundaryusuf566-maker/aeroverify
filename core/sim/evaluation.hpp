#pragma once

// Safety-envelope evaluation: score, failure reasons, root causes and PASS/WARN/FAIL verdict.

#include <algorithm>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "types.hpp"

namespace aeroverify::sim {

// Scores the finished run against the scenario's safety envelope and sets passed / verdict / root causes.
inline void evaluateSafetyEnvelope(SimulationReport& report, const ScenarioConfig& cfg) {
  const double goalN = cfg.waypoints.empty() ? cfg.targetNorthM : cfg.waypoints.back().northM;
  const double goalE = cfg.waypoints.empty() ? cfg.targetEastM : cfg.waypoints.back().eastM;
  // Evaluate Safety Envelope & Root Causes
  const bool tr = cfg.lang == "tr";
  const auto L = [tr](const std::string& en, const std::string& trText) { return tr ? trText : en; };
  int score = 100;
  if (report.metrics.crashed) {
    score -= 60;
    report.failureReasons.push_back(L("The vehicle lost control or hit the ground.", "Araç kontrol kaybı veya zemin çarpması yaşadı."));
    report.rootCauses.push_back("LOSS_OF_CONTROL");
  }
  if (report.metrics.brownout || report.metrics.minBatteryV < cfg.minAllowedBatteryV) {
    score -= 32;
    report.failureReasons.push_back(
        tr ? "Batarya voltajı güvenli tabanın (" + json::fmtNum(cfg.minAllowedBatteryV, 2) + "V) altına düştü: " +
                 json::fmtNum(report.metrics.minBatteryV, 2) + "V."
           : "Battery voltage fell below the safe floor (" + json::fmtNum(cfg.minAllowedBatteryV, 2) + " V): " +
                 json::fmtNum(report.metrics.minBatteryV, 2) + " V.");
    report.rootCauses.push_back("BATTERY_VOLTAGE_SAG");
  }
  if (report.metrics.maxMotorSaturationPct > cfg.maxAllowedMotorSatPct) {
    score -= 22;
    report.failureReasons.push_back(
        tr ? "Motor itki doyumu %" + json::fmtNum(report.metrics.maxMotorSaturationPct, 1) + " ile güvenli sınırı aştı."
           : "Motor thrust saturation of " + json::fmtNum(report.metrics.maxMotorSaturationPct, 1) +
                 "% exceeded the safe limit.");
    report.rootCauses.push_back("MOTOR_THRUST_SATURATION");
  }
  if (std::fabs(cfg.stepRollDeg) > 0.1) {
    if (report.metrics.rollOvershootPct > cfg.maxAllowedOvershootPct) {
      score -= 24;
      report.failureReasons.push_back(
          tr ? "Roll adım aşımı (overshoot) %" + json::fmtNum(report.metrics.rollOvershootPct, 1) + " ile sınırı (%" +
                   json::fmtNum(cfg.maxAllowedOvershootPct, 0) + ") aştı."
             : "Roll step overshoot of " + json::fmtNum(report.metrics.rollOvershootPct, 1) + "% exceeded the limit (" +
                   json::fmtNum(cfg.maxAllowedOvershootPct, 0) + "%).");
      report.rootCauses.push_back("PID_OVER_AGGRESSIVE_P");
    }
    if (report.metrics.settlingTimeS > cfg.maxAllowedSettlingS) {
      score -= 18;
      report.failureReasons.push_back(
          tr ? "Yerleşme süresi " + json::fmtNum(report.metrics.settlingTimeS, 2) + "s ile sınırı (" +
                   json::fmtNum(cfg.maxAllowedSettlingS, 1) + "s) aştı."
             : "Settling time of " + json::fmtNum(report.metrics.settlingTimeS, 2) + " s exceeded the limit (" +
                   json::fmtNum(cfg.maxAllowedSettlingS, 1) + " s).");
      report.rootCauses.push_back("PID_UNDERDAMPED_SETTLING");
    }
  }
  if (report.metrics.oscillationIndex > cfg.maxAllowedOscillationIdx) {
    score -= 20;
    report.failureReasons.push_back(
        tr ? "Yüksek frekanslı açısal salınım indeksi (" + json::fmtNum(report.metrics.oscillationIndex, 1) +
                 ") tespit edildi."
           : "High-frequency attitude oscillation detected (index " + json::fmtNum(report.metrics.oscillationIndex, 1) +
                 ").");
    report.rootCauses.push_back("PID_HIGH_FREQ_OSCILLATION");
  }
  if (report.metrics.maxAltitudeErrorM > cfg.maxAllowedAltErrorM) {
    score -= 18;
    report.failureReasons.push_back(
        tr ? "İrtifa hatası " + json::fmtNum(report.metrics.maxAltitudeErrorM, 2) + "m ile sınırı (" +
                 json::fmtNum(cfg.maxAllowedAltErrorM, 1) + "m) aştı."
           : "Altitude error of " + json::fmtNum(report.metrics.maxAltitudeErrorM, 2) + " m exceeded the limit (" +
                 json::fmtNum(cfg.maxAllowedAltErrorM, 1) + " m).");
    if (report.metrics.baroBiasPeakM > 1.2 && !cfg.pid.rangefinderEnabled) {
      report.rootCauses.push_back("BARO_ALTITUDE_DRIFT");
    } else {
      report.rootCauses.push_back("ALTITUDE_HOLD_DEFICIT");
    }
  }
  if (report.metrics.motorFaultActive && !cfg.pid.motorCompensationEnabled &&
      (report.metrics.maxMotorSaturationPct > cfg.maxAllowedMotorSatPct || report.metrics.rmsAttitudeErrDeg > 2.2)) {
    score -= 20;
    report.failureReasons.push_back(L("Lost motor thrust strained the control margin without the adaptive mixer.",
                                      "Motor itki düşüşü adaptif karıştırıcı olmadan kontrol marjını zorladı."));
    report.rootCauses.push_back("ACTUATOR_DEGRADATION");
  }
  if (report.metrics.maxYawErrorDeg > cfg.maxAllowedYawErrorDeg) {
    score -= 18;
    report.failureReasons.push_back(
        tr ? "Pusula sapması nedeniyle yaw yönelim hatası " + json::fmtNum(report.metrics.maxYawErrorDeg, 1) +
                 "° ile sınırı (" + json::fmtNum(cfg.maxAllowedYawErrorDeg, 0) + "°) aştı."
           : "Compass interference caused a yaw error of " + json::fmtNum(report.metrics.maxYawErrorDeg, 1) +
                 "°, above the limit (" + json::fmtNum(cfg.maxAllowedYawErrorDeg, 0) + "°).");
    report.rootCauses.push_back("COMPASS_YAW_INTERFERENCE");
  }
  if (report.metrics.maxEkfDriftM > cfg.maxAllowedEkfDriftM) {
    score -= 28;
    report.failureReasons.push_back(
        tr ? "GPS kesintisinde EKF yatay sürüklenmesi " + json::fmtNum(report.metrics.maxEkfDriftM, 2) +
                 "m ile koridor sınırını (" + json::fmtNum(cfg.maxAllowedEkfDriftM, 1) + "m) aştı."
           : "EKF horizontal drift during the GPS outage reached " + json::fmtNum(report.metrics.maxEkfDriftM, 2) +
                 " m, outside the corridor (" + json::fmtNum(cfg.maxAllowedEkfDriftM, 1) + " m).");
    report.rootCauses.push_back("GPS_DENIED_EKF_DRIFT");
  }
  if (report.metrics.geofenceBreached || report.metrics.noFlyZoneBreached) {
    score -= 32;
    report.failureReasons.push_back(
        tr ? "Hava sahası geofence veya Yasak Bölge (NFZ) sınırı ihlal edildi (maks. taşma: " +
                 json::fmtNum(report.metrics.maxGeofenceExcursionM, 2) + "m)."
           : "The geofence or a no-fly zone (NFZ) was breached (max excursion " +
                 json::fmtNum(report.metrics.maxGeofenceExcursionM, 2) + " m).");
    report.rootCauses.push_back("GEOFENCE_BREACH");
  }
  if (report.metrics.waypointsTotal > 0 && report.metrics.waypointsReached < report.metrics.waypointsTotal &&
      !report.metrics.rtlTriggered) {
    score -= 20;
    report.failureReasons.push_back(
        (tr ? "Çoklu görev noktaları tamamlanamadı: " : "The mission was not completed: ") +
        std::to_string(report.metrics.waypointsReached) + "/" + std::to_string(report.metrics.waypointsTotal) +
        (tr ? " waypoint ulaşıldı." : " waypoints reached."));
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
      report.failureReasons.push_back(
          tr ? "Görev hedefine doğru ilerleme sağlanamadı: süre sonunda hedefe " +
                   json::fmtNum(report.metrics.finalGoalDistM, 1) + " m kaldı (rota " + json::fmtNum(legM, 1) + " m)."
             : "No headway towards the mission goal: " + json::fmtNum(report.metrics.finalGoalDistM, 1) +
                   " m still to go at the end (leg " + json::fmtNum(legM, 1) + " m).");
      report.rootCauses.push_back("MISSION_NO_HEADWAY");
    }
  }

  report.score = std::max(0, std::min(100, score));
  report.passed = report.failureReasons.empty();
  // Crashes and airspace violations are hard safety failures whatever the remaining score
  const bool hardFail = report.metrics.crashed || report.metrics.geofenceBreached || report.metrics.noFlyZoneBreached;
  report.verdict = report.passed ? "PASS" : ((report.score >= 65 && !hardFail) ? "WARN" : "FAIL");
}

}  // namespace aeroverify::sim
