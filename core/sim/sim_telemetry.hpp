#pragma once

// Telemetry sampling and the rotating MAVLink v2 message stream.

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "simulation.hpp"

namespace aeroverify::sim {

// Stage 7 — telemetry and MAVLink stream
inline void Simulation::emitTelemetry(int step, double t) {
  // 6) Telemetry sample logging
  if (step % logStride == 0) {
    TelemetrySample sample;
    sample.tS = t;
    sample.northM = st.n;
    sample.eastM = st.e;
    sample.altM = -st.d;
    sample.targetNorthM = cmdTargetN;
    sample.targetEastM = cmdTargetE;
    sample.targetAltM = cmdTargetAlt;
    sample.speedMps = std::hypot(st.vn, st.ve);
    sample.rollDeg = st.roll * kRadToDeg;
    sample.pitchDeg = st.pitch * kRadToDeg;
    sample.yawDeg = st.yaw * kRadToDeg;
    sample.rollCmdDeg = rollCmdRad * kRadToDeg;
    sample.pitchCmdDeg = pitchCmdRad * kRadToDeg;
    sample.windSpeedMps = windSpeed;
    sample.batteryV = batteryV;
    sample.currentA = currentA;
    sample.socPct = soc * 100.0;
    sample.motorSatPct = maxMotorCmdPct;
    sample.motors = st.motor;
    sample.gpsFix = gpsFix;
    sample.satellites = satellites;
    sample.ekfDriftM = ekfDriftM;
    sample.ekfPosVar = ekfPosVar;
    sample.flightMode = flightMode;
    report.telemetry.push_back(std::move(sample));
  }

  // 7) Authentic MAVLink v2 binary frame generation (rotating real message suite)
  if (step % mavStride == 0) {
    const uint32_t bootMs = static_cast<uint32_t>(t * 1000.0);
    const int slot = (step / mavStride) % 5;
    mavlink::EncodedFrame frame;
    if (slot == 0) {
      const uint32_t customMode = batteryFsTriggered ? 6u : (gpsLost ? 2u : 3u);
      frame = mavlink::encodeFrame(
          mavSeq++, 1, 1, mavlink::MsgId::HEARTBEAT, bootMs,
          mavlink::buildHeartbeatPayload(customMode, af.mavType, 3 /*ARDUPILOT*/, 0x81, 4 /*ACTIVE*/),
          "{\"mode\":\"" + flightMode + "\",\"airframe\":\"" + af.id + "\",\"mavType\":" + std::to_string(af.mavType) + ",\"armed\":true}");
    } else if (slot == 1) {
      const uint16_t mv = static_cast<uint16_t>(clampVal(batteryV * 1000.0, 0.0, 65000.0));
      const int16_t ca = static_cast<int16_t>(clampVal(currentA * 100.0, 0.0, 32000.0));
      const int8_t rem = static_cast<int8_t>(clampVal(soc * 100.0, 0.0, 100.0));
      frame = mavlink::encodeFrame(
          mavSeq++, 1, 1, mavlink::MsgId::SYS_STATUS, bootMs,
          mavlink::buildSysStatusPayload(0x3F, 0x3F, gpsLost ? 0x1F : 0x3F, 480, mv, ca, rem),
          "{\"voltageV\":" + json::fmtNum(batteryV, 2) + ",\"currentA\":" + json::fmtNum(currentA, 1) +
              ",\"socPct\":" + json::fmtNum(soc * 100.0, 1) + "}");
    } else if (slot == 2) {
      frame = mavlink::encodeFrame(
          mavSeq++, 1, 1, mavlink::MsgId::ATTITUDE, bootMs,
          mavlink::buildAttitudePayload(bootMs, static_cast<float>(st.roll), static_cast<float>(st.pitch),
                                        static_cast<float>(st.yaw), static_cast<float>(st.p),
                                        static_cast<float>(st.q), static_cast<float>(st.r)),
          "{\"rollDeg\":" + json::fmtNum(st.roll * kRadToDeg, 2) +
              ",\"pitchDeg\":" + json::fmtNum(st.pitch * kRadToDeg, 2) +
              ",\"yawDeg\":" + json::fmtNum(st.yaw * kRadToDeg, 2) + "}");
    } else if (slot == 3) {
      const uint16_t ekfFlags = gpsLost ? 0x0007 : 0x003F;
      frame = mavlink::encodeFrame(
          mavSeq++, 1, 1, mavlink::MsgId::EKF_STATUS_REPORT, bootMs,
          mavlink::buildEkfStatusReportPayload(static_cast<float>(ekfVelVar), static_cast<float>(ekfPosVar),
                                               0.06f, 0.04f, 0.03f, ekfFlags),
          "{\"posVar\":" + json::fmtNum(ekfPosVar, 3) + ",\"velVar\":" + json::fmtNum(ekfVelVar, 3) +
              ",\"driftM\":" + json::fmtNum(ekfDriftM, 2) + "}");
    } else {
      const int32_t lat = static_cast<int32_t>(41.0082 * 1e7 + st.n * 90.0);
      const int32_t lon = static_cast<int32_t>(28.9784 * 1e7 + st.e * 118.0);
      frame = mavlink::encodeFrame(
          mavSeq++, 1, 1, mavlink::MsgId::GPS_RAW_INT, bootMs,
          mavlink::buildGpsRawIntPayload(static_cast<uint64_t>(bootMs) * 1000ULL, lat, lon,
                                         static_cast<int32_t>((-st.d) * 1000.0), gpsLost ? 9999 : 90,
                                         gpsLost ? 9999 : 120,
                                         static_cast<uint16_t>(std::hypot(st.vn, st.ve) * 100.0), 0,
                                         static_cast<uint8_t>(gpsFix), static_cast<uint8_t>(satellites)),
          "{\"fixType\":" + std::to_string(gpsFix) + ",\"satellites\":" + std::to_string(satellites) + "}");
    }
    report.metrics.mavlinkFramesGenerated++;
    if (frame.crcValid) report.metrics.mavlinkCrcValidCount++;
    if (report.mavlinkFrames.size() < 160) {
      report.mavlinkFrames.push_back(std::move(frame));
    }
  }

}

}  // namespace aeroverify::sim
