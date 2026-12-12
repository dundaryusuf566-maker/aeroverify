#pragma once

// JSON scenario/PID input parsing with clamping of every untrusted value.

#include <string>
#include "../json_lite.hpp"
#include "math.hpp"
#include "airframe.hpp"
#include "scenarios.hpp"
#include "types.hpp"

namespace aeroverify::sim {

inline ScenarioConfig parseConfigFromJson(const std::string& rawJson) {
  const json::Value root = json::parse(rawJson);
  std::string presetId = root.get("scenarioId").asString("nominal_hover");
  ScenarioConfig sc = presetScenario(presetId);

  sc.lang = root.get("lang").asString("en") == "tr" ? "tr" : "en";
  if (sc.lang == "tr") sc.name = scenarioNameTr(sc.scenarioId, sc.name);
  if (root.has("name")) sc.name = root.get("name").asString(sc.name);
  if (root.has("airframeType")) {
    sc.airframeType = normalizeAirframeType(root.get("airframeType").asString("quadcopter_x"));
  }
  // Preset geometry is stretched for a fixed-wing; values given explicitly below are taken as they are.
  if (sc.airframeType == "fixed_wing") scaleScenarioForFixedWing(sc);
  sc.durationS = clampVal(root.get("durationS").asDouble(sc.durationS), 4.0, 120.0);
  sc.telemetryHz = clampVal(root.get("telemetryHz").asDouble(sc.telemetryHz), 2.0, 25.0);
  sc.seed = static_cast<uint64_t>(std::max(1, root.get("seed").asInt(static_cast<int>(sc.seed))));

  sc.startNorthM = clampVal(root.get("startNorthM").asDouble(sc.startNorthM), -3000.0, 3000.0);
  sc.startEastM = clampVal(root.get("startEastM").asDouble(sc.startEastM), -3000.0, 3000.0);
  sc.startAltM = clampVal(root.get("startAltM").asDouble(sc.startAltM), 2.0, 150.0);
  sc.targetNorthM = clampVal(root.get("targetNorthM").asDouble(sc.targetNorthM), -3000.0, 3000.0);
  sc.targetEastM = clampVal(root.get("targetEastM").asDouble(sc.targetEastM), -3000.0, 3000.0);
  sc.targetAltM = clampVal(root.get("targetAltM").asDouble(sc.targetAltM), 2.0, 150.0);

  sc.fixedWingCruiseMps = root.get("fixedWingCruiseMps").asDouble(0.0) > 0.0
                              ? clampVal(root.get("fixedWingCruiseMps").asDouble(0.0), 12.0, 30.0)
                              : 0.0;
  {
    const double hdg = root.get("startHeadingDeg").asDouble(-999.0);
    sc.startHeadingDeg = (hdg >= -360.0 && hdg <= 360.0) ? hdg : -999.0;
  }
  sc.stepRollDeg = clampVal(root.get("stepRollDeg").asDouble(sc.stepRollDeg), -35.0, 35.0);
  sc.stepStartS = clampVal(root.get("stepStartS").asDouble(sc.stepStartS), 0.5, 40.0);
  sc.stepDurationS = clampVal(root.get("stepDurationS").asDouble(sc.stepDurationS), 0.5, 20.0);

  sc.windNorthMps = clampVal(root.get("windNorthMps").asDouble(sc.windNorthMps), -25.0, 25.0);
  sc.windEastMps = clampVal(root.get("windEastMps").asDouble(sc.windEastMps), -25.0, 25.0);
  sc.windDownMps = clampVal(root.get("windDownMps").asDouble(sc.windDownMps), -6.0, 6.0);
  sc.turbulenceIntensity = clampVal(root.get("turbulenceIntensity").asDouble(sc.turbulenceIntensity), 0.0, 4.0);
  sc.gustStartS = root.get("gustStartS").asDouble(sc.gustStartS);
  sc.gustDurationS = clampVal(root.get("gustDurationS").asDouble(sc.gustDurationS), 0.0, 30.0);
  sc.gustNorthMps = clampVal(root.get("gustNorthMps").asDouble(sc.gustNorthMps), -20.0, 20.0);
  sc.gustEastMps = clampVal(root.get("gustEastMps").asDouble(sc.gustEastMps), -20.0, 20.0);
  sc.gustDownMps = clampVal(root.get("gustDownMps").asDouble(sc.gustDownMps), -6.0, 6.0);

  sc.batteryCells = std::max(3, std::min(6, root.get("batteryCells").asInt(sc.batteryCells)));
  sc.batteryCapacityMah = clampVal(root.get("batteryCapacityMah").asDouble(sc.batteryCapacityMah), 1500.0, 20000.0);
  sc.initialSoc = clampVal(root.get("initialSoc").asDouble(sc.initialSoc), 0.12, 1.0);
  sc.internalResistanceOhm = clampVal(root.get("internalResistanceOhm").asDouble(sc.internalResistanceOhm), 0.01, 0.25);
  sc.payloadMassKg = clampVal(root.get("payloadMassKg").asDouble(sc.payloadMassKg), 0.0, 2.0);

  sc.gpsDropoutStartS = root.get("gpsDropoutStartS").asDouble(sc.gpsDropoutStartS);
  sc.gpsDropoutDurationS = clampVal(root.get("gpsDropoutDurationS").asDouble(sc.gpsDropoutDurationS), 0.0, 40.0);
  sc.imuAccelBiasMps2 = clampVal(root.get("imuAccelBiasMps2").asDouble(sc.imuAccelBiasMps2), 0.0, 1.0);
  sc.imuGyroBiasRps = clampVal(root.get("imuGyroBiasRps").asDouble(sc.imuGyroBiasRps), 0.0, 0.1);

  sc.motorFaultIdx = std::max(-1, std::min(3, root.get("motorFaultIdx").asInt(sc.motorFaultIdx)));
  sc.motorEfficiency = clampVal(root.get("motorEfficiency").asDouble(sc.motorEfficiency), 0.55, 1.0);
  sc.motorFaultStartS = root.get("motorFaultStartS").asDouble(sc.motorFaultStartS);
  sc.baroDriftMps = clampVal(root.get("baroDriftMps").asDouble(sc.baroDriftMps), -0.8, 0.8);
  sc.baroFaultStartS = root.get("baroFaultStartS").asDouble(sc.baroFaultStartS);
  sc.compassBiasDeg = clampVal(root.get("compassBiasDeg").asDouble(sc.compassBiasDeg), -45.0, 45.0);
  sc.windShearMpsPer10m = clampVal(root.get("windShearMpsPer10m").asDouble(sc.windShearMpsPer10m), 0.0, 6.0);

  if (root.has("geofenceRadiusM")) {
    sc.geofenceRadiusM = clampVal(root.get("geofenceRadiusM").asDouble(sc.geofenceRadiusM), 0.0, 3000.0);
  }
  if (root.has("geofenceMaxAltM")) {
    sc.geofenceMaxAltM = clampVal(root.get("geofenceMaxAltM").asDouble(sc.geofenceMaxAltM), 0.0, 150.0);
  }
  if (root.has("waypoints")) {
    const json::Value& wps = root.get("waypoints");
    if (wps.type == json::Value::Type::Array) {
      sc.waypoints.clear();
      const size_t lim = std::min<size_t>(wps.arrVal.size(), 12);
      for (size_t i = 0; i < lim; ++i) {
        const json::Value& item = wps.arrVal[i];
        Waypoint wp;
        wp.northM = clampVal(item.get("northM").asDouble(0.0), -3000.0, 3000.0);
        wp.eastM = clampVal(item.get("eastM").asDouble(0.0), -3000.0, 3000.0);
        wp.altM = clampVal(item.get("altM").asDouble(20.0), 4.0, 140.0);
        wp.holdS = clampVal(item.get("holdS").asDouble(0.0), 0.0, 10.0);
        sc.waypoints.push_back(wp);
      }
    }
  }
  if (root.has("noFlyZones")) {
    const json::Value& nfzs = root.get("noFlyZones");
    if (nfzs.type == json::Value::Type::Array) {
      sc.noFlyZones.clear();
      const size_t lim = std::min<size_t>(nfzs.arrVal.size(), 6);
      for (size_t i = 0; i < lim; ++i) {
        const json::Value& item = nfzs.arrVal[i];
        NoFlyZone z;
        z.centerNorthM = clampVal(item.get("centerNorthM").asDouble(0.0), -3000.0, 3000.0);
        z.centerEastM = clampVal(item.get("centerEastM").asDouble(0.0), -3000.0, 3000.0);
        z.radiusM = clampVal(item.get("radiusM").asDouble(8.0), 2.0, 500.0);
        sc.noFlyZones.push_back(z);
      }
    }
  }

  if (root.has("pid")) {
    const json::Value& p = root.get("pid");
    sc.pid.rollP = clampVal(p.get("rollP").asDouble(sc.pid.rollP), 1.0, 14.0);
    sc.pid.pitchP = clampVal(p.get("pitchP").asDouble(sc.pid.pitchP), 1.0, 14.0);
    sc.pid.yawP = clampVal(p.get("yawP").asDouble(sc.pid.yawP), 0.5, 8.0);
    sc.pid.rateP = clampVal(p.get("rateP").asDouble(sc.pid.rateP), 0.04, 1.2);
    sc.pid.rateI = clampVal(p.get("rateI").asDouble(sc.pid.rateI), 0.0, 0.6);
    sc.pid.rateD = clampVal(p.get("rateD").asDouble(sc.pid.rateD), 0.0, 0.08);
    sc.pid.yawRateP = clampVal(p.get("yawRateP").asDouble(sc.pid.yawRateP), 0.05, 1.0);
    sc.pid.yawRateD = clampVal(p.get("yawRateD").asDouble(sc.pid.yawRateD), 0.0, 0.05);
    sc.pid.altP = clampVal(p.get("altP").asDouble(sc.pid.altP), 0.4, 5.0);
    sc.pid.velZP = clampVal(p.get("velZP").asDouble(sc.pid.velZP), 0.8, 8.0);
    sc.pid.velZI = clampVal(p.get("velZI").asDouble(sc.pid.velZI), 0.0, 2.0);
    sc.pid.velZD = clampVal(p.get("velZD").asDouble(sc.pid.velZD), 0.0, 0.6);
    sc.pid.posP = clampVal(p.get("posP").asDouble(sc.pid.posP), 0.2, 3.0);
    sc.pid.velXyP = clampVal(p.get("velXyP").asDouble(sc.pid.velXyP), 0.5, 6.0);
    sc.pid.maxTiltDeg = clampVal(p.get("maxTiltDeg").asDouble(sc.pid.maxTiltDeg), 8.0, 48.0);
    sc.pid.maxHorizSpeedMps = clampVal(p.get("maxHorizSpeedMps").asDouble(sc.pid.maxHorizSpeedMps), 1.5, 18.0);
    sc.pid.maxClimbSpeedMps = clampVal(p.get("maxClimbSpeedMps").asDouble(sc.pid.maxClimbSpeedMps), 1.0, 8.0);
    sc.pid.batteryFailsafeV = clampVal(p.get("batteryFailsafeV").asDouble(sc.pid.batteryFailsafeV), 9.0, 24.0);
    sc.pid.batteryFailsafeAction = p.get("batteryFailsafeAction").asString(sc.pid.batteryFailsafeAction);
    sc.pid.energyEcoTiltDeg = clampVal(p.get("energyEcoTiltDeg").asDouble(sc.pid.energyEcoTiltDeg), 8.0, 35.0);
    sc.pid.gpsFailsafeAction = p.get("gpsFailsafeAction").asString(sc.pid.gpsFailsafeAction);
    sc.pid.opticalFlowEnabled = p.get("opticalFlowEnabled").asBool(sc.pid.opticalFlowEnabled);
    sc.pid.ekfInnovationGate = clampVal(p.get("ekfInnovationGate").asDouble(sc.pid.ekfInnovationGate), 1.0, 10.0);
    sc.pid.rangefinderEnabled = p.get("rangefinderEnabled").asBool(sc.pid.rangefinderEnabled);
    sc.pid.compassFailsafeAction = p.get("compassFailsafeAction").asString(sc.pid.compassFailsafeAction);
    sc.pid.motorCompensationEnabled = p.get("motorCompensationEnabled").asBool(sc.pid.motorCompensationEnabled);
    const std::string gfAct = p.get("geofenceAction").asString(sc.pid.geofenceAction);
    if (gfAct == "NONE" || gfAct == "CLAMP_RTL" || gfAct == "AVOID_AND_CLAMP") {
      sc.pid.geofenceAction = gfAct;
    }
  }

  return sc;
}

// Open-circuit cell voltage curve for LiPo (3.25V empty -> 4.20V full)

}  // namespace aeroverify::sim
