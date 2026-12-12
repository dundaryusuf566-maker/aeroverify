#pragma once

// Fixed-wing variants of the control (stage 5) and dynamics (stage 6) steps. Guidance, TECS and the flight
// model live in fixed_wing.hpp; this file maps the shared run state (targets, failsafes, wind, battery,
// faults, scenario PID gains) onto it and writes the result back into the common 6-DoF state.

#include <algorithm>
#include <cmath>
#include "simulation.hpp"

namespace aeroverify::sim {

inline void Simulation::updateControlFixedWing(double t) {
  inStepWindow = (std::fabs(cfg.stepRollDeg) > 0.1 && t >= cfg.stepStartS && t <= (cfg.stepStartS + cfg.stepDurationS));

  fwIn.posN = estN;
  fwIn.posE = estE;
  fwIn.alt = -estD;
  fwIn.windN = windN;
  fwIn.windE = windE;
  fwIn.windD = windD;
  fwIn.targetN = cmdTargetN;
  fwIn.targetE = cmdTargetE;
  fwIn.targetAlt = cmdTargetAlt;
  fwIn.massKg = mass;
  fwIn.loiterRadiusCmd = fwp.loiterRadiusM;
  // Intermediate mission waypoints and NFZ detour points are flown through; the last point is circled.
  const bool midMission = !cfg.waypoints.empty() && activeWpIdx + 1 < cfg.waypoints.size() &&
                          (flightMode == "AUTO_MISSION" || flightMode == "NFZ_AVOID");
  // The final mission waypoint is passed through first (captured), then circled.
  const bool finalWpPending = !cfg.waypoints.empty() && !wpCaptured && wpReachedCount < static_cast<int>(cfg.waypoints.size()) &&
                              (flightMode == "AUTO_MISSION" || flightMode == "NFZ_AVOID");
  fwIn.allowLoiter = !midMission && !finalWpPending && flightMode != "NFZ_AVOID";

  // Energy-saving modes fly slower with gentler banks (ArduPlane: lower AIRSPEED_CRUISE / ROLL_LIMIT)
  const bool ecoNav = (flightMode == "ECO_RTL" || flightMode == "DEGRADED_SAFE");
  fwIn.targetAirspeed = ecoNav ? 18.0 : fwp.cruiseAirspeed;
  fwIn.bankLimitRad = (ecoNav ? 45.0 : fwp.rollLimitDeg) * kDegToRad;

  // Roll attitude loop follows the scenario gains: a stiffer angle loop raises the bandwidth, rate-loop
  // D damping raises the damping ratio (same direction as on a real PID).
  fwIn.rollOmega = fwp.rollOmegaNom * std::sqrt(clampVal(cfg.pid.rollP / 5.2, 0.3, 4.0));
  fwIn.rollZeta = clampVal(fwp.rollZetaNom * std::pow(std::max(1e-5, cfg.pid.rateD) / 0.012, 0.35) *
                               std::pow(clampVal(5.2 / std::max(0.5, cfg.pid.rollP), 0.25, 4.0), 0.25),
                           0.08, 1.6);

  // Thrust available: battery derating × faulted motor (single propeller). A full pack gives the nominal
  // thrust the model was calibrated with (ArduPlane SITL thrust does not rise with pack voltage); only sag derates.
  double eff = 1.0;
  if (motorFaultNow) {
    eff = cfg.pid.motorCompensationEnabled ? std::min(1.0, motorEff[cfg.motorFaultIdx] + 0.10)
                                           : motorEff[cfg.motorFaultIdx];
  }
  fwIn.thrustScale = std::min(1.0, thrustDerate) * eff;

  fwIn.bankOverride = false;
  if (inStepWindow) {
    flightMode = "PID_STEP_TEST";
    fwIn.bankOverride = true;
    fwIn.bankOverrideRad = cfg.stepRollDeg * kDegToRad;
  } else if (openLoopAttitudeHold) {
    // No usable position: ArduPlane keeps flying and circles gently on its last heading
    fwIn.bankOverride = true;
    fwIn.bankOverrideRad = 12.0 * kDegToRad;
  }

  rollCmdRad = fwIn.bankOverride ? fwIn.bankOverrideRad : rollCmdRad;
  pitchCmdRad = st.pitch;

  maxMotorCmdPct = clampVal(fws.throttle * 100.0, 0.0, 100.0);
  motorCmd = {fws.throttle, 0.0, 0.0, 0.0};
  if (maxMotorCmdPct > report.metrics.maxMotorSaturationPct) report.metrics.maxMotorSaturationPct = maxMotorCmdPct;
  if (maxMotorCmdPct >= 96.0 && !satWarnLogged) {
    satWarnLogged = true;
    pushEvent(t, "WARN", "MOTOR_SATURATION", "Motor thrust saturation exceeded 96% under load");
  }
}

inline void Simulation::integrateFixedWing(double /*t*/) {
  const double prevYaw = fws.heading;
  const FixedWingOutputs out = fixedWingStep(fws, fwp, fwIn, dt);
  rollCmdRad = out.bankCmd;
  pitchCmdRad = out.pitchCmd;
  dpRaw = out.rollAccel;
  dqRaw = 0.0;

  st.vn = out.vn;
  st.ve = out.ve;
  st.vd = out.vd;
  st.n += st.vn * dt;
  st.e += st.ve * dt;
  st.d += st.vd * dt;
  st.roll = fws.bank;
  st.pitch = fws.gamma + fwp.trimPitchDeg * kDegToRad;
  st.yaw = fws.heading;
  st.p = fws.bankRate;
  st.q = 0.0;
  st.r = wrapPi(fws.heading - prevYaw) / dt;
  st.motor = {fws.throttle, 0.0, 0.0, 0.0};
  altSetpointSlew = fws.hDemand;
}

}  // namespace aeroverify::sim
