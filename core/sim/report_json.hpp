#pragma once

// Simulation report → JSON serialisation.

#include <sstream>
#include <string>
#include "../json_lite.hpp"
#include "airframe.hpp"
#include "types.hpp"

namespace aeroverify::sim {

inline std::string serializeReportJson(const SimulationReport& r) {
  std::ostringstream o;
  o << "{";
  const AirframeSpec af = resolveAirframeSpec(r.config.airframeType, r.config.lang);
  o << "\"engine\":\"aeroverify-cpp20-rk4\",";
  o << "\"scenarioId\":\"" << json::escape(r.config.scenarioId) << "\",";
  o << "\"scenarioName\":\"" << json::escape(r.config.name) << "\",";
  o << "\"airframeType\":\"" << json::escape(af.id) << "\",";
  o << "\"airframe\":{"
    << "\"id\":\"" << json::escape(af.id) << "\","
    << "\"label\":\"" << json::escape(af.label) << "\","
    << "\"mavType\":" << static_cast<int>(af.mavType) << ","
    << "\"rotorCount\":" << af.rotorCount << ","
    << "\"massKg\":" << json::fmtNum(af.baseMassKg + r.config.payloadMassKg, 2) << ","
    << "\"wingLiftCapable\":" << (af.wingLiftUnloadMax > 0.0 ? "true" : "false") << ","
    << "\"redundancyFactor\":" << json::fmtNum(1.0 - af.motorFaultAttenuation, 2)
    << "},";
  o << "\"summary\":{";
  o << "\"passed\":" << (r.passed ? "true" : "false") << ",";
  o << "\"verdict\":\"" << r.verdict << "\",";
  o << "\"score\":" << r.score << ",";
  o << "\"failureReasons\":[";
  for (size_t i = 0; i < r.failureReasons.size(); ++i) {
    if (i) o << ",";
    o << "\"" << json::escape(r.failureReasons[i]) << "\"";
  }
  o << "],\"rootCauses\":[";
  for (size_t i = 0; i < r.rootCauses.size(); ++i) {
    if (i) o << ",";
    o << "\"" << json::escape(r.rootCauses[i]) << "\"";
  }
  o << "]},";

  // Active PID & failsafe configuration snapshot
  const auto& p = r.config.pid;
  o << "\"pid\":{";
  o << "\"rollP\":" << json::fmtNum(p.rollP, 3) << ",";
  o << "\"pitchP\":" << json::fmtNum(p.pitchP, 3) << ",";
  o << "\"yawP\":" << json::fmtNum(p.yawP, 3) << ",";
  o << "\"rateP\":" << json::fmtNum(p.rateP, 4) << ",";
  o << "\"rateI\":" << json::fmtNum(p.rateI, 4) << ",";
  o << "\"rateD\":" << json::fmtNum(p.rateD, 5) << ",";
  o << "\"altP\":" << json::fmtNum(p.altP, 3) << ",";
  o << "\"velZP\":" << json::fmtNum(p.velZP, 3) << ",";
  o << "\"velZI\":" << json::fmtNum(p.velZI, 3) << ",";
  o << "\"posP\":" << json::fmtNum(p.posP, 3) << ",";
  o << "\"velXyP\":" << json::fmtNum(p.velXyP, 3) << ",";
  o << "\"maxTiltDeg\":" << json::fmtNum(p.maxTiltDeg, 1) << ",";
  o << "\"maxHorizSpeedMps\":" << json::fmtNum(p.maxHorizSpeedMps, 2) << ",";
  o << "\"batteryFailsafeV\":" << json::fmtNum(p.batteryFailsafeV, 2) << ",";
  o << "\"batteryFailsafeAction\":\"" << json::escape(p.batteryFailsafeAction) << "\",";
  o << "\"energyEcoTiltDeg\":" << json::fmtNum(p.energyEcoTiltDeg, 1) << ",";
  o << "\"gpsFailsafeAction\":\"" << json::escape(p.gpsFailsafeAction) << "\",";
  o << "\"opticalFlowEnabled\":" << (p.opticalFlowEnabled ? "true" : "false") << ",";
  o << "\"ekfInnovationGate\":" << json::fmtNum(p.ekfInnovationGate, 2) << ",";
  o << "\"rangefinderEnabled\":" << (p.rangefinderEnabled ? "true" : "false") << ",";
  o << "\"compassFailsafeAction\":\"" << json::escape(p.compassFailsafeAction) << "\",";
  o << "\"motorCompensationEnabled\":" << (p.motorCompensationEnabled ? "true" : "false") << ",";
  o << "\"geofenceAction\":\"" << json::escape(p.geofenceAction) << "\"";
  o << "},";

  // Mission & Geofence geometry snapshot
  o << "\"mission\":{";
  o << "\"geofenceRadiusM\":" << json::fmtNum(r.config.geofenceRadiusM, 1) << ",";
  o << "\"geofenceMaxAltM\":" << json::fmtNum(r.config.geofenceMaxAltM, 1) << ",";
  o << "\"waypoints\":[";
  for (size_t i = 0; i < r.config.waypoints.size(); ++i) {
    if (i) o << ",";
    const auto& wp = r.config.waypoints[i];
    o << "{\"northM\":" << json::fmtNum(wp.northM, 2)
      << ",\"eastM\":" << json::fmtNum(wp.eastM, 2)
      << ",\"altM\":" << json::fmtNum(wp.altM, 2)
      << ",\"holdS\":" << json::fmtNum(wp.holdS, 2) << "}";
  }
  o << "],\"noFlyZones\":[";
  for (size_t i = 0; i < r.config.noFlyZones.size(); ++i) {
    if (i) o << ",";
    const auto& z = r.config.noFlyZones[i];
    o << "{\"centerNorthM\":" << json::fmtNum(z.centerNorthM, 2)
      << ",\"centerEastM\":" << json::fmtNum(z.centerEastM, 2)
      << ",\"radiusM\":" << json::fmtNum(z.radiusM, 2) << "}";
  }
  o << "]},";

  // Metrics
  const auto& m = r.metrics;
  o << "\"metrics\":{";
  o << "\"maxRollDeg\":" << json::fmtNum(m.maxRollDeg, 2) << ",";
  o << "\"maxPitchDeg\":" << json::fmtNum(m.maxPitchDeg, 2) << ",";
  o << "\"rollOvershootPct\":" << json::fmtNum(m.rollOvershootPct, 2) << ",";
  o << "\"settlingTimeS\":" << json::fmtNum(m.settlingTimeS, 3) << ",";
  o << "\"oscillationIndex\":" << json::fmtNum(m.oscillationIndex, 2) << ",";
  o << "\"rmsAttitudeErrDeg\":" << json::fmtNum(m.rmsAttitudeErrDeg, 2) << ",";
  o << "\"minBatteryV\":" << json::fmtNum(m.minBatteryV, 3) << ",";
  o << "\"endSocPct\":" << json::fmtNum(m.endSocPct, 2) << ",";
  o << "\"peakCurrentA\":" << json::fmtNum(m.peakCurrentA, 2) << ",";
  o << "\"maxMotorSaturationPct\":" << json::fmtNum(m.maxMotorSaturationPct, 2) << ",";
  o << "\"maxAltitudeErrorM\":" << json::fmtNum(m.maxAltitudeErrorM, 3) << ",";
  o << "\"minAltitudeM\":" << json::fmtNum(m.minAltitudeM, 2) << ",";
  o << "\"maxHorizontalErrorM\":" << json::fmtNum(m.maxHorizontalErrorM, 3) << ",";
  o << "\"finalGoalDistM\":" << json::fmtNum(m.finalGoalDistM, 2) << ",";
  o << "\"maxEkfDriftM\":" << json::fmtNum(m.maxEkfDriftM, 3) << ",";
  o << "\"maxEkfPosVariance\":" << json::fmtNum(m.maxEkfPosVariance, 3) << ",";
  o << "\"maxYawErrorDeg\":" << json::fmtNum(m.maxYawErrorDeg, 2) << ",";
  o << "\"baroBiasPeakM\":" << json::fmtNum(m.baroBiasPeakM, 2) << ",";
  o << "\"motorFaultActive\":" << (m.motorFaultActive ? "true" : "false") << ",";
  o << "\"gpsDropoutDurationS\":" << json::fmtNum(m.gpsDropoutDurationS, 1) << ",";
  o << "\"crashed\":" << (m.crashed ? "true" : "false") << ",";
  o << "\"brownout\":" << (m.brownout ? "true" : "false") << ",";
  o << "\"rtlTriggered\":" << (m.rtlTriggered ? "true" : "false") << ",";
  o << "\"gpsFailsafeTriggered\":" << (m.gpsFailsafeTriggered ? "true" : "false") << ",";
  o << "\"waypointsTotal\":" << m.waypointsTotal << ",";
  o << "\"waypointsReached\":" << m.waypointsReached << ",";
  o << "\"geofenceBreached\":" << (m.geofenceBreached ? "true" : "false") << ",";
  o << "\"geofenceBreachCount\":" << m.geofenceBreachCount << ",";
  o << "\"maxGeofenceExcursionM\":" << json::fmtNum(m.maxGeofenceExcursionM, 2) << ",";
  o << "\"noFlyZoneBreached\":" << (m.noFlyZoneBreached ? "true" : "false") << ",";
  o << "\"minNoFlyClearanceM\":" << json::fmtNum(m.minNoFlyClearanceM, 2) << ",";
  o << "\"mavlinkFramesGenerated\":" << m.mavlinkFramesGenerated << ",";
  o << "\"mavlinkCrcValidCount\":" << m.mavlinkCrcValidCount << ",";
  o << "\"simSteps\":" << m.simSteps << ",";
  o << "\"computeTimeMs\":" << json::fmtNum(m.computeTimeMs, 3);
  o << "},";

  // Events
  o << "\"events\":[";
  for (size_t i = 0; i < r.events.size(); ++i) {
    if (i) o << ",";
    const auto& ev = r.events[i];
    o << "{\"tS\":" << json::fmtNum(ev.tS, 2)
      << ",\"severity\":\"" << json::escape(ev.severity) << "\""
      << ",\"code\":\"" << json::escape(ev.code) << "\""
      << ",\"message\":\"" << json::escape(ev.message) << "\"}";
  }
  o << "],";

  // Telemetry samples
  o << "\"telemetry\":[";
  for (size_t i = 0; i < r.telemetry.size(); ++i) {
    if (i) o << ",";
    const auto& s = r.telemetry[i];
    o << "{\"t\":" << json::fmtNum(s.tS, 2)
      << ",\"n\":" << json::fmtNum(s.northM, 2)
      << ",\"e\":" << json::fmtNum(s.eastM, 2)
      << ",\"alt\":" << json::fmtNum(s.altM, 2)
      << ",\"tn\":" << json::fmtNum(s.targetNorthM, 2)
      << ",\"te\":" << json::fmtNum(s.targetEastM, 2)
      << ",\"talt\":" << json::fmtNum(s.targetAltM, 2)
      << ",\"spd\":" << json::fmtNum(s.speedMps, 2)
      << ",\"roll\":" << json::fmtNum(s.rollDeg, 2)
      << ",\"pitch\":" << json::fmtNum(s.pitchDeg, 2)
      << ",\"yaw\":" << json::fmtNum(s.yawDeg, 2)
      << ",\"rcmd\":" << json::fmtNum(s.rollCmdDeg, 2)
      << ",\"pcmd\":" << json::fmtNum(s.pitchCmdDeg, 2)
      << ",\"wind\":" << json::fmtNum(s.windSpeedMps, 2)
      << ",\"battV\":" << json::fmtNum(s.batteryV, 2)
      << ",\"currA\":" << json::fmtNum(s.currentA, 1)
      << ",\"soc\":" << json::fmtNum(s.socPct, 1)
      << ",\"sat\":" << json::fmtNum(s.motorSatPct, 1)
      << ",\"m\":[" << json::fmtNum(s.motors[0], 3) << "," << json::fmtNum(s.motors[1], 3) << ","
      << json::fmtNum(s.motors[2], 3) << "," << json::fmtNum(s.motors[3], 3) << "]"
      << ",\"gps\":" << s.gpsFix
      << ",\"sats\":" << s.satellites
      << ",\"drift\":" << json::fmtNum(s.ekfDriftM, 2)
      << ",\"ekfVar\":" << json::fmtNum(s.ekfPosVar, 3)
      << ",\"mode\":\"" << json::escape(s.flightMode) << "\"}";
  }
  o << "],";

  // MAVLink v2 binary frames
  o << "\"mavlinkFrames\":[";
  for (size_t i = 0; i < r.mavlinkFrames.size(); ++i) {
    if (i) o << ",";
    const auto& f = r.mavlinkFrames[i];
    o << "{\"seq\":" << static_cast<int>(f.seq)
      << ",\"sysid\":" << static_cast<int>(f.sysid)
      << ",\"compid\":" << static_cast<int>(f.compid)
      << ",\"msgid\":" << f.msgid
      << ",\"msgName\":\"" << mavlink::msgNameForId(f.msgid) << "\""
      << ",\"timestampMs\":" << f.timestampMs
      << ",\"byteLength\":" << f.rawBytes.size()
      << ",\"crcHex\":\"" << mavlink::u16ToHex(f.crc) << "\""
      << ",\"crcValid\":" << (f.crcValid ? "true" : "false")
      << ",\"hex\":\"" << mavlink::bytesToHex(f.rawBytes) << "\""
      << ",\"fields\":" << f.summaryJson << "}";
  }
  o << "]";

  o << "}";
  return o.str();
}

}  // namespace aeroverify::sim
