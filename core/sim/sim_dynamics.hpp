#pragma once

// Per-step metrics, RK4 6-DoF rigid-body integration (thrust, drag, gyroscopic terms) and airspace audit.

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 6 — metrics, RK4 integration and ground-truth airspace audit
inline void Simulation::integrateDynamics(double t) {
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

  // 5) 4th-Order Runge-Kutta (RK4) 6-DoF Integration (fixed-wing: point-mass energy model)
  if (fixedWing) {
    integrateFixedWing(t);
  } else {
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

}

}  // namespace aeroverify::sim
