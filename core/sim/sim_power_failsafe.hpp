#pragma once

// GPS status, battery/power model and failsafe triggers (battery, GPS, ArduCopter EKF failsafe).

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 2 — GPS, battery and failsafe triggers
inline void Simulation::updatePowerAndFailsafes(double t) {
  // 2) GPS status & EKF2-lite state estimation
  gpsLost = (cfg.gpsDropoutStartS >= 0.0 && cfg.gpsDropoutDurationS > 0.0 &&
             t >= cfg.gpsDropoutStartS && t < (cfg.gpsDropoutStartS + cfg.gpsDropoutDurationS));
  gpsFix = gpsLost ? 0 : 3;
  satellites = gpsLost ? 0 : 12;

  if (gpsLost && !gpsLostLogged) {
    gpsLostLogged = true;
    pushEvent(t, "CRITICAL", "GPS_LOST", "GPS fix lost (0 sats); EKF switched to dead-reckoning");
  } else if (!gpsLost && gpsLostLogged && !gpsRecoveredLogged) {
    gpsRecoveredLogged = true;
    pushEvent(t, "INFO", "GPS_RECOVERED", "GPS 3D fix recovered; EKF re-converging");
  }

  // Current attitude trig
  cPhi = std::cos(st.roll);
  cTh = std::cos(st.pitch);

  // Update battery terminal voltage & available thrust derating
  // Realistic 1.8 kg quadrotor power curve: ~15A hover, ~48-56A sustained full-load against headwind
  const double airSpeedRel = std::hypot(st.vn - windN, st.ve - windE);
  // Aerodynamic wing lift unloading for fixed-wing & QuadPlane VTOL above transition airspeed
  double wingLiftUnload = 0.0;
  if (af.wingLiftUnloadMax > 0.0 && airSpeedRel > af.wingTransitionAirspeedMps) {
    const double ratio = clampVal((airSpeedRel - af.wingTransitionAirspeedMps) / 8.0, 0.0, 1.0);
    wingLiftUnload = af.wingLiftUnloadMax * ratio * ratio;
  }
  wingLiftN = wingLiftUnload * mass * kGravity;

  if (fixedWing) {
    // Single pusher/puller motor: avionics + propulsion current, quadratic in throttle (≈ 8 A cruise, 32 A full)
    const double u = clampVal(fws.throttle, 0.0, 1.0);
    currentA = 2.0 + 30.0 * u * u;
    wingLiftN = 0.0;
  } else {
  double sumMotorPower = 0.0;
  for (int i = 0; i < 4; ++i) {
    const double u = clampVal(st.motor[i], 0.0, 1.0);
    sumMotorPower += (1.1 + 11.4 * u * u * u) * (1.0 + 0.018 * airSpeedRel);
  }
  currentA = 2.0 + sumMotorPower * af.powerDrawScale;  // Avionics + airframe-scaled propulsion draw
  }
  const double voc = cfg.batteryCells * lipoCellVoc(soc);
  batteryV = std::max(cfg.batteryCells * 2.5, voc - currentA * cfg.internalResistanceOhm);

  // Drain SoC (Ah = A * dt / 3600)
  const double capAh = effectiveCapacityMah / 1000.0;
  const double peukertFactor = 1.0 + 0.010 * std::max(0.0, currentA - 28.0);
  soc = std::max(0.0, soc - (currentA * peukertFactor * dt / 3600.0) / capAh);

  if (batteryV < report.metrics.minBatteryV) report.metrics.minBatteryV = batteryV;
  if (currentA > report.metrics.peakCurrentA) report.metrics.peakCurrentA = currentA;

  // Voltage-dependent thrust derating: thrust scales with (V / Vnom)^1.55
  thrustDerate = clampVal(std::pow(batteryV / vNom, 1.55), 0.35, 1.12);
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

}

}  // namespace aeroverify::sim
