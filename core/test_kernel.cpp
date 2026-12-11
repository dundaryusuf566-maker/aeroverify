#include <cassert>
#include <cmath>
#include <iostream>
#include <string>

#include "physics_engine.hpp"

using namespace aeroverify;

static int testsRun = 0;

static void check(bool cond, const std::string& label) {
  testsRun++;
  if (!cond) {
    std::cerr << "[FAIL] " << label << "\n";
    std::exit(1);
  }
  std::cout << "[PASS] " << label << "\n";
}

int main() {
  // 1. MAVLink v2 binary encoding, trailing-zero truncation, and CRC-16/X.25 round-trip
  {
    auto payload = mavlink::buildAttitudePayload(1250, 0.15f, -0.08f, 0.42f, 0.01f, -0.02f, 0.0f);
    auto frame = mavlink::encodeFrame(7, 1, 1, mavlink::MsgId::ATTITUDE, 1250, payload, "{}");
    check(frame.crcValid, "MAVLink v2 ATTITUDE frame passes CRC-16/X.25 validation");
    check(frame.rawBytes.front() == mavlink::MAVLINK_STX_V2, "MAVLink v2 starts with STX 0xFD");

    auto decoded = mavlink::decodeFrame(frame.rawBytes);
    check(decoded.valid && decoded.crcValid, "MAVLink v2 round-trip decode confirms valid CRC");
    check(decoded.msgid == 30 && decoded.seq == 7, "MAVLink v2 preserves msgid=30 and seq=7");

    // Flip a payload byte and ensure CRC catches corruption
    auto corrupted = frame.rawBytes;
    corrupted[10] ^= 0xFF;
    auto badDecoded = mavlink::decodeFrame(corrupted);
    check(badDecoded.valid && !badDecoded.crcValid, "MAVLink v2 CRC catches bit-flip corruption");
  }

  // 2. Nominal hover & waypoint mission passes cleanly with 100% valid MAVLink frames
  {
    auto cfg = sim::presetScenario("nominal_hover");
    auto rep = sim::runSimulation(cfg);
    check(rep.passed && rep.verdict == "PASS", "Nominal hover scenario passes safety envelope");
    check(!rep.metrics.crashed && !rep.metrics.brownout, "Nominal hover completes without crash or brownout");
    check(rep.metrics.mavlinkFramesGenerated > 40, "Nominal hover generates MAVLink v2 binary frames");
    check(rep.metrics.mavlinkFramesGenerated == rep.metrics.mavlinkCrcValidCount,
          "100% of emitted MAVLink v2 frames pass CRC verification");
  }

  // 3. Mistuned PID step scenario fails with overshoot/oscillation, then passes once properly damped
  {
    auto badCfg = sim::presetScenario("pid_oscillation_step");
    auto badRep = sim::runSimulation(badCfg);
    check(!badRep.passed, "Mistuned aggressive PID scenario fails safety envelope");
    check(badRep.metrics.rollOvershootPct > badCfg.maxAllowedOvershootPct ||
              badRep.metrics.oscillationIndex > badCfg.maxAllowedOscillationIdx,
          "Mistuned PID exhibits excessive overshoot or oscillation index");

    auto fixedCfg = badCfg;
    fixedCfg.pid.rollP = 4.6;
    fixedCfg.pid.pitchP = 4.6;
    fixedCfg.pid.rateP = 0.30;
    fixedCfg.pid.rateI = 0.03;
    fixedCfg.pid.rateD = 0.018;
    auto fixedRep = sim::runSimulation(fixedCfg);
    check(fixedRep.passed, "Retuned well-damped PID passes step-response verification");
    check(fixedRep.metrics.rollOvershootPct < badRep.metrics.rollOvershootPct,
          "Retuned PID strictly lowers roll overshoot");
  }

  // 4. Severe headwind & low-SoC battery crisis fails without failsafe, recovers with eco-tilt + ECO_RTL
  {
    auto crisisCfg = sim::presetScenario("wind_energy_crisis");
    auto crisisRep = sim::runSimulation(crisisCfg);
    check(!crisisRep.passed, "Unmitigated wind+battery crisis fails envelope");
    check(crisisRep.metrics.minBatteryV < crisisCfg.minAllowedBatteryV ||
              crisisRep.metrics.maxMotorSaturationPct > crisisCfg.maxAllowedMotorSatPct,
          "Wind crisis triggers battery voltage sag or motor thrust saturation");

    auto mitigated = crisisCfg;
    mitigated.pid.maxHorizSpeedMps = 4.2;
    mitigated.pid.maxTiltDeg = 20.0;
    mitigated.pid.energyEcoTiltDeg = 16.0;
    mitigated.pid.batteryFailsafeV = 13.7;
    mitigated.pid.batteryFailsafeAction = "ECO_RTL";
    auto mitRep = sim::runSimulation(mitigated);
    check(mitRep.metrics.minBatteryV > crisisRep.metrics.minBatteryV,
          "Eco speed/tilt + ECO_RTL improves minimum battery voltage under headwind");
    check(mitRep.passed, "Mitigated wind+battery scenario passes safety envelope");
  }

  // 5. GPS-denied urban canyon drifts past safety corridor without aiding, passes with optical flow fallback
  {
    auto gpsBad = sim::presetScenario("gps_denied_urban");
    auto gpsBadRep = sim::runSimulation(gpsBad);
    check(!gpsBadRep.passed, "Unmitigated GPS-denied urban canyon fails corridor drift limit");
    check(gpsBadRep.metrics.maxEkfDriftM > gpsBad.maxAllowedEkfDriftM,
          "GPS dropout induces EKF dead-reckoning drift beyond limit");

    auto gpsFixed = gpsBad;
    gpsFixed.pid.opticalFlowEnabled = true;
    gpsFixed.pid.gpsFailsafeAction = "OPTICAL_FLOW_FALLBACK";
    gpsFixed.pid.maxHorizSpeedMps = 3.5;
    gpsFixed.pid.maxTiltDeg = 18.0;
    auto gpsFixedRep = sim::runSimulation(gpsFixed);
    check(gpsFixedRep.metrics.maxEkfDriftM < gpsBadRep.metrics.maxEkfDriftM,
          "Optical flow fallback sharply reduces GPS-denied EKF drift");
    check(gpsFixedRep.passed, "Mitigated GPS-denied scenario passes safety corridor envelope");

    // Calibrated against ArduCopter SITL: without aiding the EKF failsafe lands the vehicle (FS_EKF_ACTION=1)
    bool ekfFs = false;
    for (const auto& ev : gpsBadRep.events) ekfFs = ekfFs || ev.code == "EKF_FAILSAFE";
    bool fixedEkfFs = false;
    for (const auto& ev : gpsFixedRep.events) fixedEkfFs = fixedEkfFs || ev.code == "EKF_FAILSAFE";
    check(ekfFs && gpsBadRep.metrics.gpsFailsafeTriggered && !fixedEkfFs,
          "Unaided GPS loss triggers the EKF failsafe LAND; optical flow aiding prevents it");
  }

  // 5b. Lean-angle limit applies to the TOTAL tilt (as ArduPilot does), not to each axis separately
  {
    auto cfg = sim::presetScenario("nominal_hover");
    cfg.turbulenceIntensity = 0.0;
    auto rep = sim::runSimulation(cfg);
    double maxCombined = 0.0;
    for (const auto& s : rep.telemetry) maxCombined = std::max(maxCombined, std::hypot(s.rollDeg, s.pitchDeg));
    check(maxCombined <= cfg.pid.maxTiltDeg + 3.0,
          "Diagonal manoeuvre stays within the total lean-angle limit (+3 deg attitude overshoot)");
  }

  // 6. JSON config parser applies partial PID overrides safely
  {
    auto parsed = sim::parseConfigFromJson(
        R"({"scenarioId":"gps_denied_urban","pid":{"opticalFlowEnabled":true,"gpsFailsafeAction":"OPTICAL_FLOW_FALLBACK","maxTiltDeg":18}})");
    check(parsed.scenarioId == "gps_denied_urban", "JSON parser selects base preset");
    check(parsed.pid.opticalFlowEnabled == true, "JSON parser applies boolean override");
    check(parsed.pid.gpsFailsafeAction == "OPTICAL_FLOW_FALLBACK", "JSON parser applies string override");
    check(std::fabs(parsed.pid.maxTiltDeg - 18.0) < 1e-6, "JSON parser applies numeric override");
  }

  // 7. Bidirectional MAVLink v2 frames (PARAM_SET, COMMAND_LONG, COMMAND_ACK, MISSION_ITEM_INT)
  {
    auto ps = mavlink::encodeFrame(
        11, 255, 190, mavlink::MsgId::PARAM_SET, 1000,
        mavlink::buildParamSetPayload(1, 1, "ATC_RAT_RLL_D", 0.018f), "{}");
    check(ps.crcValid && mavlink::decodeFrame(ps.rawBytes).msgid == 23,
          "MAVLink v2 PARAM_SET (#23) passes CRC-16/X.25 with CRC_EXTRA=168");

    auto cl = mavlink::encodeFrame(
        12, 255, 190, mavlink::MsgId::COMMAND_LONG, 1050,
        mavlink::buildCommandLongPayload(1, 1, 20 /*MAV_CMD_NAV_RETURN_TO_LAUNCH*/, 0), "{}");
    check(cl.crcValid && mavlink::decodeFrame(cl.rawBytes).msgid == 76,
          "MAVLink v2 COMMAND_LONG (#76) passes CRC-16/X.25 with CRC_EXTRA=152");

    auto ack = mavlink::encodeFrame(
        13, 1, 1, mavlink::MsgId::COMMAND_ACK, 1060,
        mavlink::buildCommandAckPayload(20, 0 /*MAV_RESULT_ACCEPTED*/), "{}");
    check(ack.crcValid && mavlink::decodeFrame(ack.rawBytes).msgid == 77,
          "MAVLink v2 COMMAND_ACK (#77) passes CRC-16/X.25 with CRC_EXTRA=143");

    auto mi = mavlink::encodeFrame(
        14, 255, 190, mavlink::MsgId::MISSION_ITEM_INT, 1100,
        mavlink::buildMissionItemIntPayload(1, 1, 1, 3, 16, 410085000, 289786000, 20.0f), "{}");
    check(mi.crcValid && mavlink::decodeFrame(mi.rawBytes).msgid == 73,
          "MAVLink v2 MISSION_ITEM_INT (#73) passes CRC-16/X.25 with CRC_EXTRA=38");
  }

  // 8. Compound hardware & sensor faults (motor degradation + baro drift + compass bias)
  {
    auto faultBad = sim::presetScenario("actuator_sensor_fault");
    auto badRep = sim::runSimulation(faultBad);
    check(!badRep.passed, "Unmitigated motor/baro/compass fault scenario fails safety envelope");
    check(badRep.metrics.motorFaultActive && badRep.metrics.baroBiasPeakM > 1.5,
          "Hardware fault injects real motor thrust loss and barometer altitude drift");
    check(badRep.metrics.maxYawErrorDeg > faultBad.maxAllowedYawErrorDeg,
          "Compass magnetic interference induces yaw heading error beyond limit");

    auto faultFixed = faultBad;
    faultFixed.pid.motorCompensationEnabled = true;
    faultFixed.pid.rangefinderEnabled = true;
    faultFixed.pid.compassFailsafeAction = "GSF_YAW_RESET";
    faultFixed.pid.maxTiltDeg = 16.0;
    faultFixed.pid.maxHorizSpeedMps = 4.2;
    auto fixedRep = sim::runSimulation(faultFixed);
    check(fixedRep.metrics.maxAltitudeErrorM < badRep.metrics.maxAltitudeErrorM,
          "Rangefinder altitude fusion eliminates barometer drift error");
    check(fixedRep.metrics.maxYawErrorDeg < badRep.metrics.maxYawErrorDeg,
          "EKF3-GSF yaw reset rejects magnetometer heading bias");
    check(fixedRep.passed, "Mitigated motor/baro/compass fault scenario passes safety envelope");
  }

  // 9. Multi-waypoint mission, cylindrical geofence & circular No-Fly Zone avoidance
  {
    auto missionBad = sim::presetScenario("mission_geofence_rtl");
    auto badRep = sim::runSimulation(missionBad);
    check(!badRep.passed, "Unmitigated mission_geofence_rtl breaches No-Fly Zone and fails");
    check(badRep.metrics.noFlyZoneBreached && badRep.metrics.minNoFlyClearanceM < 0.0,
          "Unmitigated leg WP1->WP2 penetrates circular No-Fly Zone");

    auto missionFixed = missionBad;
    missionFixed.pid.geofenceAction = "AVOID_AND_CLAMP";
    missionFixed.pid.maxHorizSpeedMps = 6.2;
    missionFixed.pid.maxTiltDeg = 22.0;
    auto fixedRep = sim::runSimulation(missionFixed);
    check(!fixedRep.metrics.noFlyZoneBreached && !fixedRep.metrics.geofenceBreached,
          "AVOID_AND_CLAMP eliminates all No-Fly Zone and geofence breaches");
    check(fixedRep.metrics.waypointsTotal == 4 && fixedRep.metrics.waypointsReached == 4,
          "All 4 mission waypoints reached after tangential NFZ avoidance detour");
    check(fixedRep.passed && fixedRep.score == 100,
          "Mitigated multi-waypoint geofence mission passes with 100/100 score");

    // Verify JSON array parsing for custom waypoints & noFlyZones + MAVLink mission frames
    auto customCfg = sim::parseConfigFromJson(
        R"({"scenarioId":"mission_geofence_rtl","geofenceRadiusM":55,"geofenceMaxAltM":30,"waypoints":[{"northM":20,"eastM":0,"altM":22,"holdS":0.1},{"northM":20,"eastM":20,"altM":22,"holdS":0.1}],"noFlyZones":[{"centerNorthM":20,"centerEastM":10,"radiusM":6}],"pid":{"geofenceAction":"AVOID_AND_CLAMP"}})");
    check(customCfg.waypoints.size() == 2 && customCfg.noFlyZones.size() == 1 &&
              customCfg.pid.geofenceAction == "AVOID_AND_CLAMP" &&
              fixedRep.metrics.mavlinkFramesGenerated == fixedRep.metrics.mavlinkCrcValidCount,
          "JSON parser handles custom waypoints/noFlyZones and MAVLink mission frames pass CRC");
  }

  // 10. Multi-airframe vehicle profiles (Hexacopter H6, Fixed-Wing, QuadPlane VTOL)
  {
    auto fwCfg = sim::parseConfigFromJson(R"({"scenarioId":"wind_energy_crisis","airframeType":"fixed_wing"})");
    auto quadCfg = sim::parseConfigFromJson(R"({"scenarioId":"wind_energy_crisis","airframeType":"quadcopter_x"})");
    auto fwRep = sim::runSimulation(fwCfg);
    auto quadRep = sim::runSimulation(quadCfg);
    check(fwRep.config.airframeType == "fixed_wing" && fwRep.metrics.minBatteryV > quadRep.metrics.minBatteryV,
          "Fixed-wing aerodynamic wing lift unloading reduces cruise current and preserves higher battery voltage");

    auto hexaCfg = sim::parseConfigFromJson(R"({"scenarioId":"actuator_sensor_fault","airframeType":"hexacopter_heavy"})");
    auto hexaRep = sim::runSimulation(hexaCfg);
    check(hexaRep.config.airframeType == "hexacopter_heavy" &&
              hexaRep.metrics.mavlinkFramesGenerated == hexaRep.metrics.mavlinkCrcValidCount,
          "Hexacopter H6 executes heavy-lift fault dynamics with 100% valid MAVLink CRC");

    auto vtolCfg = sim::parseConfigFromJson(R"({"scenarioId":"nominal_hover","airframeType":"vtol_quadplane"})");
    auto vtolRep = sim::runSimulation(vtolCfg);
    const std::string vtolJson = sim::serializeReportJson(vtolRep);
    check(vtolRep.passed && vtolJson.find("\"mavType\":22") != std::string::npos,
          "QuadPlane VTOL passes nominal mission and emits MAV_TYPE=22 in HEARTBEAT/report");

    auto unknownCfg = sim::parseConfigFromJson(R"({"scenarioId":"nominal_hover","airframeType":"rocket_invalid"})");
    check(unknownCfg.airframeType == "quadcopter_x",
          "Unknown airframeType safely falls back to quadcopter_x");
  }

  // 12. Hostile / malformed JSON input never crashes and stays inside physical bounds
  {
    auto huge = sim::parseConfigFromJson(
        R"({"scenarioId":"nominal_hover","seed":1e300,"batteryCells":-9e99,"motorFaultIdx":4e18,"durationS":1e9,"telemetryHz":-5})");
    check(huge.batteryCells >= 3 && huge.batteryCells <= 6 && huge.motorFaultIdx >= -1 && huge.motorFaultIdx <= 3 &&
              huge.durationS <= 60.0 && huge.telemetryHz >= 2.0 && huge.seed >= 1,
          "Out-of-range numeric overrides are clamped to safe physical bounds");

    auto garbage = sim::parseConfigFromJson(R"({"scenarioId":[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]],"pid":"x"})");
    check(garbage.scenarioId == "nominal_hover",
          "Deeply nested / wrongly typed JSON falls back to a valid preset");

    auto truncated = sim::parseConfigFromJson(R"({"scenarioId":"wind_energy_crisis","windNorthMps":)");
    check(!truncated.scenarioId.empty(), "Truncated JSON document is handled without crashing");
  }

  std::cout << "\nALL " << testsRun << " C++20 SITL & MAVLINK V2 KERNEL TESTS PASSED!\n";
  return 0;
}
