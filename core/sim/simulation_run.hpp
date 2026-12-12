#pragma once

// Simulation construction (initial trim, battery, mission upload), the step loop and metric finalisation.

#include <chrono>
#include <cmath>
#include <string>
#include "evaluation.hpp"
#include "simulation.hpp"
#include "sim_environment.hpp"
#include "sim_power_failsafe.hpp"
#include "sim_estimator.hpp"
#include "sim_flight_mode.hpp"
#include "sim_control.hpp"
#include "sim_dynamics.hpp"
#include "sim_fixed_wing.hpp"
#include "sim_telemetry.hpp"
#include "sim_termination.hpp"

namespace aeroverify::sim {

inline Simulation::Simulation(const ScenarioConfig& config)
    : cfg(config), wallStart(std::chrono::steady_clock::now()), rng(config.seed) {

  report.config = cfg;

  af = resolveAirframeSpec(cfg.airframeType, cfg.lang);
  report.config.airframeType = af.id;

  mass = af.baseMassKg + cfg.payloadMassKg;
  massRatio = mass / af.baseMassKg;
  Ixx = af.Ixx * massRatio;
  Iyy = af.Iyy * massRatio;
  Izz = af.Izz * massRatio;
  armEff = af.armEff;
  tauMotor = af.tauMotor;
  kDragXy = af.kDragXy;
  kDragLinXy = af.kDragLinXy;
  kDragZ = af.kDragZ;
  maxMotorThrustNom = af.maxMotorThrustNom;
  vNom = cfg.batteryCells * 3.7;
  brownoutV = cfg.batteryCells * 3.12;  // 12.48V for 4S
  torqueYawMax = af.torqueYawMax;
  effectiveCapacityMah = cfg.batteryCapacityMah * af.capScale;

  st.n = cfg.startNorthM;
  st.e = cfg.startEastM;
  st.d = -cfg.startAltM;
  hoverThrottle = clampVal(std::sqrt((mass * kGravity) / (4.0 * maxMotorThrustNom)), 0.25, 0.85);
  st.motor = {hoverThrottle, hoverThrottle, hoverThrottle, hoverThrottle};

  // EKF2-lite internal estimate state
  estN = st.n;
  estE = st.e;
  estD = st.d;
  estVn = 0.0;
  estVe = 0.0;
  estVd = 0.0;
  // EKF error states (estimate − truth), propagated with the IMU and pulled back by the aiding sources
  errN = 0.0;
  errE = 0.0;
  errD = 0.0;
  errVn = 0.0;
  errVe = 0.0;
  errVd = 0.0;
  ekfPosVar = 0.04;
  ekfVelVar = 0.02;

  // PID integrators & derivative filters
  intP = 0.0;
  intQ = 0.0;
  intR = 0.0;
  intVz = 0.0;
  prevP = 0.0;
  prevQ = 0.0;
  prevR = 0.0;
  dpFilt = 0.0;
  dqFilt = 0.0;
  drFilt = 0.0;
  rollCmdFilt = 0.0;
  pitchCmdFilt = 0.0;
  // Horizontal guidance state (ArduPilot AC_PosControl-style kinematic shaping + velocity PI)
  trajN = cfg.startNorthM;
  trajE = cfg.startEastM;  // shaped target position
  trajVn = 0.0;
  trajVe = 0.0;                        // shaped target velocity
  trajAn = 0.0;
  trajAe = 0.0;                        // shaped target acceleration (jerk-limited)
  intVn = 0.0;
  intVe = 0.0;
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
  turbN = 0.0;
  turbE = 0.0;
  turbD = 0.0;

  // Battery state
  soc = cfg.initialSoc;
  batteryV = cfg.batteryCells * lipoCellVoc(soc);
  currentA = 14.0;

  // Failsafe & event latches
  gustLogged = false;
  gpsLostLogged = false;
  gpsRecoveredLogged = false;
  satWarnLogged = false;
  ekfWarnLogged = false;
  motorFaultLogged = false;
  baroFaultLogged = false;
  compassFaultLogged = false;
  batteryFsTriggered = false;
  gpsFsTriggered = false;
  // ArduCopter EKF failsafe (FS_EKF_ACTION = 1 → LAND) when the horizontal position estimate is lost
  deadReckonS = 0.0;
  ekfFsTriggered = false;
  ekfFsStartS = 0.0;
  landed = false;
  crashed = false;
  brownout = false;
  baroBiasM = 0.0;

  // Step response tracking
  stepMaxRollDeg = 0.0;
  lastOutsideSettlingS = cfg.stepStartS;
  rmsAttErrSqSum = 0.0;
  oscAccSqSum = 0.0;
  oscSamples = 0;

  // Multi-waypoint & geofence tracking state
  activeWpIdx = 0;
  wpHoldTimer = 0.0;
  wpReachedCount = 0;
  altSetpointSlew = cfg.startAltM;
  inFenceBreach = false;
  inNfzBreach = false;
  fenceBreachLogged = false;
  nfzBreachLogged = false;
  nfzAvoidLogged = false;
  report.metrics.waypointsTotal = static_cast<int>(cfg.waypoints.size());

  // Fixed-wing: start in level cruise flight at AIRSPEED_CRUISE, heading for the first target
  fixedWing = (af.id == "fixed_wing");
  if (fixedWing) {
    mass = fwp.massKg + cfg.payloadMassKg;
    const double firstN = cfg.waypoints.empty() ? cfg.targetNorthM : cfg.waypoints.front().northM;
    const double firstE = cfg.waypoints.empty() ? cfg.targetEastM : cfg.waypoints.front().eastM;
    if (cfg.fixedWingCruiseMps > 0.0) fwp.cruiseAirspeed = cfg.fixedWingCruiseMps;
    fws.heading = cfg.startHeadingDeg > -999.0 ? cfg.startHeadingDeg * kDegToRad
                                                : std::atan2(firstE - cfg.startEastM, firstN - cfg.startNorthM);
    fws.airspeed = fwp.cruiseAirspeed;
    fws.throttle = clampVal(fwLevelThrottle(fwp, fws.airspeed, 0.0), 0.0, 1.0);
    fws.hDemand = cfg.startAltM;
    st.yaw = fws.heading;
    st.roll = 0.0;
    st.pitch = fwp.trimPitchDeg * kDegToRad;
    st.vn = fws.airspeed * std::cos(fws.heading) + cfg.windNorthMps;
    st.ve = fws.airspeed * std::sin(fws.heading) + cfg.windEastMps;
    st.vd = 0.0;
    st.p = st.q = st.r = 0.0;
    st.motor = {fws.throttle, 0.0, 0.0, 0.0};
    rollCmdFilt = 0.0;
    pitchCmdFilt = st.pitch;
  }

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

  dt = cfg.dtS;
  totalSteps = static_cast<int>(std::ceil(cfg.durationS / dt));
  logStride = std::max(1, static_cast<int>(std::round((1.0 / cfg.telemetryHz) / dt)));
  mavStride = std::max(1, static_cast<int>(std::round(0.25 / dt)));  // 4 Hz sampled MAVLink packets
}

inline void Simulation::pushEvent(double tS, const std::string& sev, const std::string& code, const std::string& msg) {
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
}

inline void Simulation::pushMissionFrame(double tS, const mavlink::EncodedFrame& rawFrame) {
  report.metrics.mavlinkFramesGenerated++;
  if (rawFrame.crcValid) report.metrics.mavlinkCrcValidCount++;
  if (report.mavlinkFrames.size() < 160) {
    report.mavlinkFrames.push_back(rawFrame);
  }
  (void)tS;
}

inline void Simulation::emitMissionItem(double tS, size_t wpIndex) {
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
}

inline SimulationReport Simulation::run() {
  for (int step = 0; step <= totalSteps; ++step) {
    const double t = step * dt;
    report.metrics.simSteps = step + 1;
    updateEnvironment(t);
    updatePowerAndFailsafes(t);
    updateEstimator(t);
    updateFlightMode(t);
    updateControl(t);
    integrateDynamics(t);
    emitTelemetry(step, t);
    if (!checkTermination(t)) break;
  }

  if (!crashed && !landed) {
    pushEvent(cfg.durationS, "INFO", "MISSION_COMPLETE", "SITL simulation horizon completed cleanly");
  }
  finalizeMetrics();
  evaluateSafetyEnvelope(report, cfg);

  const auto wallEnd = std::chrono::steady_clock::now();
  report.metrics.computeTimeMs =
      std::chrono::duration<double, std::milli>(wallEnd - wallStart).count();

  return report;
}

inline void Simulation::finalizeMetrics() {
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
  if (fixedWing) {
    // A fixed-wing "holds" a point by circling it: count the distance outside its loiter circle
    const double onStationM = fwLoiterRadius(fwp.loiterRadiusM, fws.airspeed) + 25.0;
    report.metrics.finalGoalDistM = std::max(0.0, report.metrics.finalGoalDistM - onStationM);
  }
  report.metrics.maxHorizontalErrorM = std::max(report.metrics.maxEkfDriftM,
                                                (std::fabs(goalN - cfg.startNorthM) < 0.1 && cfg.waypoints.empty())
                                                    ? std::hypot(st.n - goalN, st.e - goalE)
                                                    : report.metrics.maxEkfDriftM);

  if (std::fabs(cfg.stepRollDeg) > 0.1) {
    const double targetMag = std::fabs(cfg.stepRollDeg);
    report.metrics.rollOvershootPct = std::max(0.0, ((stepMaxRollDeg - targetMag) / targetMag) * 100.0);
    report.metrics.settlingTimeS = std::max(0.0, lastOutsideSettlingS - cfg.stepStartS);
  }
}

}  // namespace aeroverify::sim
