#pragma once

// Cascaded flight controller: ArduPilot-style position/velocity guidance, altitude, attitude, rate PID and motor mixer.

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 5 — guidance, attitude/rate control and mixing
inline void Simulation::updateControl(double t) {
  if (fixedWing) {
    updateControlFixedWing(t);
    return;
  }
  // 4) Cascaded PID Flight Controller
  rollCmdRad = 0.0;
  pitchCmdRad = 0.0;
  rollRateFf = 0.0;
  pitchRateFf = 0.0;

  inStepWindow = (std::fabs(cfg.stepRollDeg) > 0.1 &&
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

  dpRaw = -(st.p - prevP) / dt;
  dqRaw = -(st.q - prevQ) / dt;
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
  maxMotorCmdPct = clampVal(peakMotorDemandRatio * 100.0, 0.0, 100.0);

  // Desaturate collective thrust slightly if a single motor clips so attitude control stays intact
  if (peakCmdThrust > maxAvailMotorThrust) {
    const double excess = peakCmdThrust - maxAvailMotorThrust;
    const double shift = std::min(excess, std::max(0.0, fBase - 0.15 * maxAvailMotorThrust));
    for (int i = 0; i < 4; ++i) fCmd[i] -= shift;
  }

  motorCmd = {};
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

}

}  // namespace aeroverify::sim
