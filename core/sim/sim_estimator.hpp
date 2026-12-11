#pragma once

// EKF2-lite error-state estimator (GPS, baro/rangefinder, optical flow, dead-reckoning).

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 3 — state estimation
inline void Simulation::updateEstimator(double t) {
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

  ekfDriftM = std::hypot(st.n - estN, st.e - estE);
  if (ekfDriftM > report.metrics.maxEkfDriftM) report.metrics.maxEkfDriftM = ekfDriftM;
  if (ekfPosVar > report.metrics.maxEkfPosVariance) report.metrics.maxEkfPosVariance = ekfPosVar;
  if (ekfPosVar > 1.0 && !ekfWarnLogged) {
    ekfWarnLogged = true;
    pushEvent(t, "CRITICAL", "EKF_VARIANCE_HIGH", "EKF horizontal position variance exceeded 1.0");
  }

}

}  // namespace aeroverify::sim
