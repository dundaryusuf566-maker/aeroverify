#pragma once

// Fixed-wing flight model: point-mass energy dynamics with coordinated-turn kinematics, an ArduPlane-style
// L1 navigation / loiter controller and a TECS-style speed & height controller.
//
// Calibrated against REAL ArduPlane SITL (Mission Planner, default "plane" model) with
// mcp/plane_sitl_probe.ts on 2026-12-12 — see calibration/arduplane_sitl_reference.json:
//   * level loiter at 16.45 / 22.82 / 29.0 m/s: throttle 23.9 / 45.5 / 73.3 %, bank 22.1 / 36.7 / 48.6°,
//     radius 90.9 / 96.0 / 101.7 m (WP_LOITER_RAD 80)  →  drag polar, throttle curve, turn efficiency
//   * steady climb 4.7 m/s at 59 % throttle, steady sink 4.7 m/s at 30 % throttle  →  thrust per throttle
//   * loiter in an 8 m/s crosswind: ground speed 14.5–32 m/s, bank 15–60°, radius 97.6 m

#include <algorithm>
#include <cmath>
#include "math.hpp"

namespace aeroverify::sim {

struct FixedWingParams {
  double massKg = 2.0;               // SITL plane model mass
  double thrustPerThrottleN = 28.0;  // thrust is linear in throttle (0..1) in the measured envelope
  double dragQuad = 0.02433;         // N/(m/s)²: parasitic drag D = k·V²
  double dragInduced = 26.5;         // N·(m/s)²: induced drag + k·n²/V² (n = load factor)
  double turnEfficiency = 0.744;     // measured lateral acceleration = η·g·tan(bank), identical at 16/22/28 m/s
  double cruiseAirspeed = 22.0;      // AIRSPEED_CRUISE
  double minAirspeed = 10.0;         // AIRSPEED_MIN
  double maxAirspeed = 30.0;         // AIRSPEED_MAX
  double rollLimitDeg = 65.0;        // ROLL_LIMIT_DEG
  double climbMaxMps = 4.75;         // TECS_CLMB_MAX 5 → 4.7–4.9 measured
  double sinkMaxMps = 4.75;          // TECS_SINK_MAX 5 → 4.7 measured
  double loiterRadiusM = 80.0;       // WP_LOITER_RAD
  double l1PeriodS = 15.0;           // NAVL1_PERIOD
  double l1Damping = 0.75;           // NAVL1_DAMPING
  double trimPitchDeg = -1.5;        // measured pitch offset to the flight-path angle (all speeds, climb & sink)
  double rollRateMaxDps = 90.0;      // measured bank reversal ≈ 85–90 °/s
  double throttleTauS = 0.3;
  double gammaTauS = 2.0;
  double heightGain = 0.42;          // climb-rate demand per metre of height error (measured level-off)
  // Roll attitude loop (natural frequency and damping) at the default ArduCopter-style gains the scenarios
  // carry; the closed-loop agent's rollP / rateD changes move these the same way they move a real PID.
  double rollOmegaNom = 6.0;         // rad/s
  double rollZetaNom = 0.85;
};

/** Equilibrium loiter radius flown by ArduPlane for a commanded radius R0 at airspeed V (fit, ±0.3 m). */
inline double fwLoiterRadius(double r0, double airspeed) {
  return 0.959 * r0 + 0.86 * airspeed;
}

/** Throttle (0..1) that holds a level, coordinated turn at airspeed V and bank φ (no wind, no climb). */
inline double fwLevelThrottle(const FixedWingParams& p, double airspeed, double bankRad) {
  const double v2 = std::max(1.0, airspeed * airspeed);
  const double tanPhiEff = p.turnEfficiency * std::tan(bankRad);
  const double n2 = 1.0 + tanPhiEff * tanPhiEff;  // physical load factor of the actual turn
  const double drag = p.dragQuad * v2 + p.dragInduced * n2 / v2;
  return drag / p.thrustPerThrottleN;
}

struct FixedWingState {
  double airspeed = 22.0;   // true airspeed (m/s)
  double gamma = 0.0;       // air-relative flight-path angle (rad, + climb)
  double bank = 0.0;        // rad
  double bankRate = 0.0;    // rad/s
  double heading = 0.0;     // air-relative heading (rad, 0 = north, + east)
  double throttle = 0.45;   // actual (lagged) throttle 0..1
  double speedInt = 0.0;    // airspeed loop integrator (throttle units)
  bool loitering = false;
  double hDemand = 0.0;     // slewed height demand (m)
};

struct FixedWingInputs {
  double posN = 0.0, posE = 0.0, alt = 0.0;  // navigation position (estimate)
  double windN = 0.0, windE = 0.0, windD = 0.0;
  double targetN = 0.0, targetE = 0.0, targetAlt = 0.0;
  double targetAirspeed = 22.0;
  double bankLimitRad = 65.0 * kDegToRad;
  bool bankOverride = false;   // roll step test / failsafe circle: fly this bank instead of navigating
  double bankOverrideRad = 0.0;
  double rollOmega = 6.0;      // roll loop natural frequency (rad/s)
  double rollZeta = 0.85;      // roll loop damping
  double thrustScale = 1.0;    // battery derating × motor efficiency
  double massKg = 2.0;
  double loiterRadiusCmd = 80.0;
  // false for mission waypoints that are flown through (ArduPlane AUTO) and avoidance detour points
  bool allowLoiter = true;
};

struct FixedWingOutputs {
  double vn = 0.0, ve = 0.0, vd = 0.0;  // ground velocity NED
  double bankCmd = 0.0;
  double pitchCmd = 0.0;
  double rollAccel = 0.0;
};

/** One integration step of the fixed-wing model (explicit, dt ≤ 0.01 s). */
inline FixedWingOutputs fixedWingStep(FixedWingState& s, const FixedWingParams& p, const FixedWingInputs& in, double dt) {
  FixedWingOutputs out;
  const double g = kGravity;
  const double v = std::max(p.minAirspeed * 0.8, s.airspeed);

  // Ground velocity from the air vector plus wind
  const double vAirN = v * std::cos(s.gamma) * std::cos(s.heading);
  const double vAirE = v * std::cos(s.gamma) * std::sin(s.heading);
  const double vgN = vAirN + in.windN;
  const double vgE = vAirE + in.windE;
  const double vg = std::max(1.0, std::hypot(vgN, vgE));

  // ---------------- lateral guidance (ArduPlane L1 waypoint / loiter)
  double latAcc = 0.0;
  const double dN = in.targetN - in.posN;
  const double dE = in.targetE - in.posE;
  const double dist = std::hypot(dN, dE);
  const double rT = fwLoiterRadius(in.loiterRadiusCmd, v);
  if (!in.allowLoiter) {
    s.loitering = false;
  } else {
    if (!s.loitering && dist < rT + 10.0) s.loitering = true;
    if (s.loitering && dist > rT + 220.0) s.loitering = false;  // target moved far away: fly to it again
  }
  if (!s.loitering) {
    // Pursuit of the target point with the L1 lateral acceleration law: a = K·Vg²/L1·sin(η)
    const double l1 = std::max(20.0, (1.0 / kPi) * p.l1Damping * p.l1PeriodS * vg);
    const double brg = std::atan2(dE, dN);
    const double trk = std::atan2(vgE, vgN);
    const double eta = clampVal(wrapPi(brg - trk), -kPi / 2.0, kPi / 2.0);
    const double kL1 = 4.0 * p.l1Damping * p.l1Damping;
    latAcc = kL1 * vg * vg / l1 * std::sin(eta);
  } else {
    // Clockwise circle around the target: centripetal feed-forward + radial PD on the circle error
    const double r = std::max(1.0, dist);
    const double uRn = -dN / r, uRe = -dE / r;          // unit vector centre → aircraft
    const double vRad = vgN * uRn + vgE * uRe;          // outward radial ground speed
    const double vTan = -vgN * uRe + vgE * uRn;         // clockwise tangential ground speed (+)
    const double omega = 2.0 * kPi / p.l1PeriodS;
    const double kP = 2.0 * omega * omega;
    const double kD = 2.0 * p.l1Damping * omega * 1.4;
    const double radErr = r - rT;
    const double vt = std::max(3.0, vTan);
    latAcc = vt * vt / rT + kP * radErr + kD * vRad;
    if (vTan < 0.0) latAcc = std::max(latAcc, g * 0.6);  // flying the wrong way round: turn hard right
  }

  // Lateral acceleration → bank (the airframe makes η·g·tanφ)
  double bankCmd = std::atan2(latAcc, p.turnEfficiency * g);
  if (in.bankOverride) bankCmd = in.bankOverrideRad;
  bankCmd = clampVal(bankCmd, -in.bankLimitRad, in.bankLimitRad);
  out.bankCmd = bankCmd;

  // Roll attitude loop: second order with rate limit
  const double wn = in.rollOmega;
  const double zeta = in.rollZeta;
  double rollAcc = wn * wn * (bankCmd - s.bank) - 2.0 * zeta * wn * s.bankRate;
  const double rateMax = p.rollRateMaxDps * kDegToRad;
  s.bankRate += rollAcc * dt;
  s.bankRate = clampVal(s.bankRate, -rateMax, rateMax);
  s.bank = clampVal(s.bank + s.bankRate * dt, -1.25, 1.25);
  out.rollAccel = rollAcc;

  // ---------------- longitudinal (TECS-style height & speed)
  const double hErr = in.targetAlt - in.alt;
  const double hDotDem = clampVal(p.heightGain * hErr, -p.sinkMaxMps, p.climbMaxMps);
  s.hDemand += clampVal(in.targetAlt - s.hDemand, -p.sinkMaxMps * dt, p.climbMaxMps * dt);
  const double gammaCmd = std::asin(clampVal(hDotDem / v, -0.5, 0.5));
  s.gamma += (gammaCmd - s.gamma) * dt / p.gammaTauS;
  out.pitchCmd = gammaCmd + p.trimPitchDeg * kDegToRad;

  const double vT = clampVal(in.targetAirspeed, p.minAirspeed, p.maxAirspeed);
  const double tanPhiEff = p.turnEfficiency * std::tan(s.bank);
  const double n2 = 1.0 + tanPhiEff * tanPhiEff;
  const double drag = p.dragQuad * v * v + p.dragInduced * n2 / (v * v);
  const double thrustAvail = p.thrustPerThrottleN * std::max(0.05, in.thrustScale);
  const double ff = (drag + in.massKg * g * std::sin(s.gamma)) / thrustAvail;
  const double spdErr = vT - v;
  s.speedInt = clampVal(s.speedInt + 0.02 * spdErr * dt, -0.15, 0.15);
  const double thrCmd = clampVal(ff + 0.06 * spdErr + s.speedInt, 0.0, 1.0);
  s.throttle += (thrCmd - s.throttle) * dt / p.throttleTauS;

  // Energy: dV/dt = (T − D)/m − g·sinγ
  const double thrust = thrustAvail * s.throttle;
  s.airspeed = clampVal(s.airspeed + ((thrust - drag) / in.massKg - g * std::sin(s.gamma)) * dt, 3.0, 45.0);

  // Heading: coordinated turn
  s.heading = wrapPi(s.heading + p.turnEfficiency * g * std::tan(s.bank) / std::max(3.0, s.airspeed) * dt);

  out.vn = s.airspeed * std::cos(s.gamma) * std::cos(s.heading) + in.windN;
  out.ve = s.airspeed * std::cos(s.gamma) * std::sin(s.heading) + in.windE;
  out.vd = -s.airspeed * std::sin(s.gamma) + in.windD;
  return out;
}

}  // namespace aeroverify::sim
