#pragma once

// Wind, Dryden-like turbulence, gusts, wind shear and hardware/sensor fault injection.

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 1 — environment and injected faults
inline void Simulation::updateEnvironment(double t) {
  // 1) Compute wind + Dryden correlated turbulence + gust
  const double tauTurb = 1.6;
  const double sigmaScale = cfg.turbulenceIntensity * std::sqrt(2.0 * dt / tauTurb);
  turbN += (-turbN / tauTurb) * dt + sigmaScale * rng.normal();
  turbE += (-turbE / tauTurb) * dt + sigmaScale * rng.normal();
  turbD += (-turbD / tauTurb) * dt + 0.45 * sigmaScale * rng.normal();

  double gustFactor = 0.0;
  if (cfg.gustStartS >= 0.0 && cfg.gustDurationS > 0.0 &&
      t >= cfg.gustStartS && t <= (cfg.gustStartS + cfg.gustDurationS)) {
    const double elapsed = t - cfg.gustStartS;
    const double rem = (cfg.gustStartS + cfg.gustDurationS) - t;
    const double rampIn = clampVal(elapsed / 0.6, 0.0, 1.0);
    const double rampOut = clampVal(rem / 0.6, 0.0, 1.0);
    gustFactor = std::min(rampIn, rampOut);
    if (!gustLogged) {
      gustLogged = true;
      pushEvent(t, "WARN", "GUST_ONSET", "Severe wind gust injected into aerodynamic flow");
    }
  }

  const double altShearFactor =
      (cfg.windShearMpsPer10m > 1e-4)
          ? (1.0 + (cfg.windShearMpsPer10m / 10.0) * std::max(0.0, (-st.d) - 10.0) / 10.0)
          : 1.0;
  windN = (cfg.windNorthMps + gustFactor * cfg.gustNorthMps) * altShearFactor + turbN;
  windE = (cfg.windEastMps + gustFactor * cfg.gustEastMps) * altShearFactor + turbE;
  windD = cfg.windDownMps + gustFactor * cfg.gustDownMps + turbD;
  windSpeed = std::sqrt(windN * windN + windE * windE + windD * windD);

  // Hardware/sensor fault states
  motorFaultNow = (cfg.motorFaultIdx >= 0 && cfg.motorFaultIdx < 4 &&
                   cfg.motorEfficiency < 0.995 &&
                   (cfg.motorFaultStartS < 0.0 || t >= cfg.motorFaultStartS));
  motorEff = {1.0, 1.0, 1.0, 1.0};
  if (motorFaultNow) {
    const double attenuatedEff = 1.0 - (1.0 - cfg.motorEfficiency) * af.motorFaultAttenuation;
    motorEff[cfg.motorFaultIdx] = clampVal(attenuatedEff, 0.55, 1.0);
    report.metrics.motorFaultActive = true;
    if (!motorFaultLogged) {
      motorFaultLogged = true;
      pushEvent(t, "CRITICAL", "ACTUATOR_DEGRADATION",
                "Motor M" + std::to_string(cfg.motorFaultIdx + 1) + " thrust degraded to " +
                    json::fmtNum(motorEff[cfg.motorFaultIdx] * 100.0, 0) + "% (" + af.label + ")");
    }
  }

  const bool baroFaultNow = (std::fabs(cfg.baroDriftMps) > 1e-4 &&
                             (cfg.baroFaultStartS < 0.0 || t >= cfg.baroFaultStartS));
  if (baroFaultNow) {
    baroBiasM = clampVal(baroBiasM + cfg.baroDriftMps * dt, -8.0, 8.0);
    if (std::fabs(baroBiasM) > report.metrics.baroBiasPeakM) {
      report.metrics.baroBiasPeakM = std::fabs(baroBiasM);
    }
    if (!baroFaultLogged) {
      baroFaultLogged = true;
      pushEvent(t, "WARN", "BARO_DRIFT",
                cfg.pid.rangefinderEnabled
                    ? "Barometer drift detected; rangefinder altitude fusion active"
                    : "Barometer altitude drift detected without rangefinder aiding");
    }
  }

  compassInterferenceNow = (std::fabs(cfg.compassBiasDeg) > 0.5 && t >= 1.0);
  if (compassInterferenceNow && !compassFaultLogged) {
    compassFaultLogged = true;
    pushEvent(t, "WARN", "COMPASS_INTERFERENCE",
              cfg.pid.compassFailsafeAction == "GSF_YAW_RESET"
                  ? "Magnetometer interference rejected via EKF3-GSF yaw reset"
                  : "Magnetometer yaw interference biasing heading estimate");
  }

}

}  // namespace aeroverify::sim
