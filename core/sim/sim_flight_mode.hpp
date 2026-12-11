#pragma once

// Flight-mode selection, mission/waypoint sequencing, geofence & NFZ target shaping and heading estimate.

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 4 — flight mode and mission targets
inline void Simulation::updateFlightMode(double t) {
  // 3) Determine active flight mode & mission targets (single target or multi-waypoint plan)
  flightMode = "AUTO_MISSION";
  cmdTargetN = cfg.targetNorthM;
  cmdTargetE = cfg.targetEastM;
  cmdTargetAlt = cfg.targetAltM;
  activeMaxTiltDeg = cfg.pid.maxTiltDeg;
  activeMaxSpeed = cfg.pid.maxHorizSpeedMps * af.cruiseSpeedBoost;
  openLoopAttitudeHold = false;

  if (!cfg.waypoints.empty()) {
    const size_t clampedIdx = std::min(activeWpIdx, cfg.waypoints.size() - 1);
    const auto& curWp = cfg.waypoints[clampedIdx];
    cmdTargetN = curWp.northM;
    cmdTargetE = curWp.eastM;
    cmdTargetAlt = curWp.altM;

    // Advance mission sequence when inside horizontal & vertical acceptance sphere
    if (!batteryFsTriggered && !(gpsLost && gpsFsTriggered) &&
        wpReachedCount < static_cast<int>(cfg.waypoints.size())) {
      const double wpDistH = std::hypot(curWp.northM - st.n, curWp.eastM - st.e);
      const double wpDistV = std::fabs(curWp.altM - (-st.d));
      if (wpDistH <= 2.6 && wpDistV <= 2.6) {
        wpHoldTimer += dt;
        if (wpHoldTimer >= curWp.holdS) {
          wpReachedCount++;
          wpHoldTimer = 0.0;
          pushEvent(t, "INFO", "WAYPOINT_REACHED",
                    "Waypoint WP" + std::to_string(clampedIdx + 1) + " reached (" +
                        json::fmtNum(curWp.northM, 1) + "N, " + json::fmtNum(curWp.eastM, 1) + "E, " +
                        json::fmtNum(curWp.altM, 1) + "m)");
          if (activeWpIdx + 1 < cfg.waypoints.size()) {
            activeWpIdx++;
            emitMissionItem(t, activeWpIdx);
            cmdTargetN = cfg.waypoints[activeWpIdx].northM;
            cmdTargetE = cfg.waypoints[activeWpIdx].eastM;
            cmdTargetAlt = cfg.waypoints[activeWpIdx].altM;
          } else {
            pushMissionFrame(
                t,
                mavlink::encodeFrame(
                    mavSeq++, 1, 1, mavlink::MsgId::MISSION_ACK, static_cast<uint32_t>(t * 1000.0),
                    mavlink::buildMissionAckPayload(255, 190, 0),
                    "{\"type\":\"MISSION_COMPLETED\",\"reached\":" + std::to_string(wpReachedCount) + "}"));
          }
        }
      }
    }
  }

  if (batteryFsTriggered) {
    if (cfg.pid.batteryFailsafeAction == "RTL" || cfg.pid.batteryFailsafeAction == "ECO_RTL") {
      flightMode = (cfg.pid.batteryFailsafeAction == "ECO_RTL") ? "ECO_RTL" : "RTL";
      cmdTargetN = cfg.startNorthM;
      cmdTargetE = cfg.startEastM;
      cmdTargetAlt = cfg.startAltM;
      activeMaxTiltDeg = std::min(activeMaxTiltDeg, cfg.pid.energyEcoTiltDeg);
      activeMaxSpeed = std::min(activeMaxSpeed, 4.2);
    } else if (cfg.pid.batteryFailsafeAction == "LAND") {
      flightMode = "BATT_LAND";
      cmdTargetN = estN;
      cmdTargetE = estE;
      cmdTargetAlt = std::max(3.0, -st.d - 1.0);
      activeMaxTiltDeg = std::min(activeMaxTiltDeg, cfg.pid.energyEcoTiltDeg);
      activeMaxSpeed = std::min(activeMaxSpeed, 3.0);
    }
  }

  if (gpsLost && gpsFsTriggered) {
    if (cfg.pid.gpsFailsafeAction == "ALT_HOLD_BRAKE") {
      flightMode = "GPS_ALT_HOLD";
      openLoopAttitudeHold = true;
    } else if (cfg.pid.gpsFailsafeAction == "LAND") {
      flightMode = "GPS_LAND";
      openLoopAttitudeHold = true;
      cmdTargetAlt = std::max(3.5, cfg.targetAltM - 0.8 * (t - cfg.gpsDropoutStartS));
    } else if (cfg.pid.gpsFailsafeAction == "OPTICAL_FLOW_FALLBACK") {
      flightMode = "OPTFLOW_HOLD";
      cmdTargetN = estN;
      cmdTargetE = estE;
      activeMaxTiltDeg = std::min(activeMaxTiltDeg, 18.0);
      activeMaxSpeed = std::min(activeMaxSpeed, 3.5);
    }
  }

  landDescentMps = -1.0;
  if (ekfFsTriggered) {
    flightMode = "EKF_FAILSAFE_LAND";
    openLoopAttitudeHold = true;
    // LAND_WITH_DELAY: hold altitude for 4 s, then LAND_SPEED_HIGH (1.5 m/s) above LAND_ALT_LOW (10 m),
    // LAND_SPEED (0.5 m/s) below it.
    landDescentMps = (t - ekfFsStartS < 4.0) ? 0.0 : ((-estD > 10.0) ? 1.5 : 0.5);
  }

  if (motorFaultNow && cfg.pid.motorCompensationEnabled) {
    if (flightMode == "AUTO_MISSION") flightMode = "DEGRADED_SAFE";
    activeMaxTiltDeg = std::min(activeMaxTiltDeg, 16.0);
    activeMaxSpeed = std::min(activeMaxSpeed, 4.2);
  }

  // Geofence clamping & tangential No-Fly Zone avoidance when enabled
  geofenceMitigationActive =
      (cfg.pid.geofenceAction == "AVOID_AND_CLAMP" || cfg.pid.geofenceAction == "CLAMP_RTL");
  if (geofenceMitigationActive) {
    if (cfg.geofenceMaxAltM > 0.0) {
      cmdTargetAlt = std::min(cmdTargetAlt, std::max(4.0, cfg.geofenceMaxAltM - 1.5));
    }
    if (cfg.geofenceRadiusM > 0.0) {
      const double safeFenceR = std::max(5.0, cfg.geofenceRadiusM - 2.5);
      const double targR = std::hypot(cmdTargetN, cmdTargetE);
      if (targR > safeFenceR && targR > 1e-3) {
        cmdTargetN *= (safeFenceR / targR);
        cmdTargetE *= (safeFenceR / targR);
      }
    }
    if (cfg.pid.geofenceAction == "AVOID_AND_CLAMP" && !cfg.noFlyZones.empty()) {
      const double safeFenceR = (cfg.geofenceRadiusM > 0.0) ? std::max(5.0, cfg.geofenceRadiusM - 2.5) : 1e6;
      for (const auto& nfz : cfg.noFlyZones) {
        const double safeR = nfz.radiusM + 4.2;
        // Push target outside NFZ if placed inside
        const double tdx = cmdTargetN - nfz.centerNorthM;
        const double tdy = cmdTargetE - nfz.centerEastM;
        const double tDist = std::hypot(tdx, tdy);
        if (tDist < safeR && tDist > 1e-3) {
          cmdTargetN = nfz.centerNorthM + (tdx / tDist) * (safeR + 1.0);
          cmdTargetE = nfz.centerEastM + (tdy / tDist) * (safeR + 1.0);
        }

        // Check line-of-sight intersection from vehicle to target
        const double sdx = cmdTargetN - estN;
        const double sdy = cmdTargetE - estE;
        const double segLenSq = sdx * sdx + sdy * sdy;
        if (segLenSq > 1.0) {
          const double u = clampVal(((nfz.centerNorthM - estN) * sdx + (nfz.centerEastM - estE) * sdy) / segLenSq,
                                    0.0, 1.0);
          const double qN = estN + u * sdx;
          const double qE = estE + u * sdy;
          const double distSeg = std::hypot(nfz.centerNorthM - qN, nfz.centerEastM - qE);
          if (distSeg < safeR) {
            const double segLen = std::sqrt(segLenSq);
            const double ux = sdx / segLen;
            const double uy = sdy / segLen;
            const double bypassR = safeR + 2.8;
            const double c1N = nfz.centerNorthM - uy * bypassR;
            const double c1E = nfz.centerEastM + ux * bypassR;
            const double c2N = nfz.centerNorthM + uy * bypassR;
            const double c2E = nfz.centerEastM - ux * bypassR;
            const double r1Home = std::hypot(c1N, c1E);
            const double r2Home = std::hypot(c2N, c2E);
            const bool c1In = r1Home <= safeFenceR;
            const bool c2In = r2Home <= safeFenceR;
            bool pickC1 = false;
            if (c1In && !c2In) {
              pickC1 = true;
            } else if (c2In && !c1In) {
              pickC1 = false;
            } else {
              // Prefer side closer to origin (inward-curving safe corridor)
              pickC1 = (r1Home <= r2Home);
            }
            cmdTargetN = pickC1 ? c1N : c2N;
            cmdTargetE = pickC1 ? c1E : c2E;
            if (flightMode == "AUTO_MISSION") flightMode = "NFZ_AVOID";
            if (!nfzAvoidLogged) {
              nfzAvoidLogged = true;
              pushEvent(t, "INFO", "NFZ_REROUTE",
                        "Tangential No-Fly Zone avoidance detour active around restricted airspace");
            }
            break;
          }
        }
      }
    }
  }

  // Compass heading estimate (GSF yaw reset rejects 92% of magnetic interference)
  yawCmdRad = 0.0;
  const double yawBiasRad =
      compassInterferenceNow
          ? ((cfg.pid.compassFailsafeAction == "GSF_YAW_RESET" ? 0.08 : 1.0) * cfg.compassBiasDeg * kDegToRad)
          : 0.0;
  estYaw = wrapPi(st.yaw + yawBiasRad);
  cEstPsi = std::cos(estYaw);
  sEstPsi = std::sin(estYaw);
  const double yawErrDeg = std::fabs(wrapPi(yawCmdRad - st.yaw)) * kRadToDeg;
  if (yawErrDeg > report.metrics.maxYawErrorDeg) report.metrics.maxYawErrorDeg = yawErrDeg;

}

}  // namespace aeroverify::sim
