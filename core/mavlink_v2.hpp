#pragma once

#include <array>
#include <cstdint>
#include <cstring>
#include <iomanip>
#include <sstream>
#include <string>
#include <vector>

namespace aeroverify::mavlink {

constexpr uint8_t MAVLINK_STX_V2 = 0xFD;

// Official MAVLink v2 message IDs & CRC_EXTRA seeds from common.xml
enum class MsgId : uint32_t {
  HEARTBEAT = 0,
  SYS_STATUS = 1,
  PARAM_REQUEST_READ = 20,
  PARAM_REQUEST_LIST = 21,
  PARAM_VALUE = 22,
  PARAM_SET = 23,
  GPS_RAW_INT = 24,
  ATTITUDE = 30,
  LOCAL_POSITION_NED = 32,
  MISSION_ITEM_INT = 73,
  MISSION_ACK = 47,
  VFR_HUD = 74,
  COMMAND_LONG = 76,
  COMMAND_ACK = 77,
  EKF_STATUS_REPORT = 193,
  STATUSTEXT = 253,
};

inline uint8_t crcExtraForMsgId(uint32_t msgid) {
  switch (msgid) {
    case 0: return 50;    // HEARTBEAT
    case 1: return 124;   // SYS_STATUS
    case 20: return 214;  // PARAM_REQUEST_READ
    case 21: return 159;  // PARAM_REQUEST_LIST
    case 22: return 220;  // PARAM_VALUE
    case 23: return 168;  // PARAM_SET
    case 24: return 24;   // GPS_RAW_INT
    case 30: return 39;   // ATTITUDE
    case 32: return 185;  // LOCAL_POSITION_NED
    case 73: return 38;   // MISSION_ITEM_INT
    case 47: return 153;  // MISSION_ACK
    case 74: return 20;   // VFR_HUD
    case 76: return 152;  // COMMAND_LONG
    case 77: return 143;  // COMMAND_ACK
    case 193: return 71;  // EKF_STATUS_REPORT
    case 253: return 83;  // STATUSTEXT
    default: return 0;
  }
}

inline const char* msgNameForId(uint32_t msgid) {
  switch (msgid) {
    case 0: return "HEARTBEAT";
    case 1: return "SYS_STATUS";
    case 20: return "PARAM_REQUEST_READ";
    case 21: return "PARAM_REQUEST_LIST";
    case 22: return "PARAM_VALUE";
    case 23: return "PARAM_SET";
    case 24: return "GPS_RAW_INT";
    case 30: return "ATTITUDE";
    case 32: return "LOCAL_POSITION_NED";
    case 73: return "MISSION_ITEM_INT";
    case 47: return "MISSION_ACK";
    case 74: return "VFR_HUD";
    case 76: return "COMMAND_LONG";
    case 77: return "COMMAND_ACK";
    case 193: return "EKF_STATUS_REPORT";
    case 253: return "STATUSTEXT";
    default: return "UNKNOWN";
  }
}

// Authentic MAVLink X.25 CRC-16/MCRF4XX
inline void crcAccumulate(uint8_t data, uint16_t& crc) {
  uint8_t tmp = data ^ static_cast<uint8_t>(crc & 0xFF);
  tmp ^= static_cast<uint8_t>(tmp << 4);
  crc = static_cast<uint16_t>((crc >> 8) ^ (static_cast<uint16_t>(tmp) << 8) ^
                              (static_cast<uint16_t>(tmp) << 3) ^ (tmp >> 4));
}

inline uint16_t computeChecksum(const uint8_t* bytes, size_t len, uint8_t crcExtra) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < len; ++i) {
    crcAccumulate(bytes[i], crc);
  }
  crcAccumulate(crcExtra, crc);
  return crc;
}

template <typename T>
inline void writeLE(std::vector<uint8_t>& buf, T val) {
  uint8_t raw[sizeof(T)];
  std::memcpy(raw, &val, sizeof(T));
  for (size_t i = 0; i < sizeof(T); ++i) {
    buf.push_back(raw[i]);
  }
}

template <typename T>
inline T readLE(const std::vector<uint8_t>& buf, size_t offset) {
  T val{};
  if (offset + sizeof(T) <= buf.size()) {
    std::memcpy(&val, buf.data() + offset, sizeof(T));
  }
  return val;
}

struct EncodedFrame {
  uint8_t seq = 0;
  uint8_t sysid = 1;
  uint8_t compid = 1;
  uint32_t msgid = 0;
  uint32_t timestampMs = 0;
  std::vector<uint8_t> rawBytes;
  uint16_t crc = 0;
  bool crcValid = false;
  std::string summaryJson;
};

struct DecodedHeader {
  bool valid = false;
  bool crcValid = false;
  uint8_t payloadLen = 0;
  uint8_t incompatFlags = 0;
  uint8_t compatFlags = 0;
  uint8_t seq = 0;
  uint8_t sysid = 0;
  uint8_t compid = 0;
  uint32_t msgid = 0;
  uint16_t wireCrc = 0;
  uint16_t computedCrc = 0;
  std::vector<uint8_t> payload;
};

inline std::string bytesToHex(const std::vector<uint8_t>& bytes) {
  std::ostringstream oss;
  oss << std::hex << std::uppercase << std::setfill('0');
  for (size_t i = 0; i < bytes.size(); ++i) {
    oss << std::setw(2) << static_cast<int>(bytes[i]);
  }
  return oss.str();
}

inline std::string u16ToHex(uint16_t v) {
  std::ostringstream oss;
  oss << "0x" << std::hex << std::uppercase << std::setfill('0') << std::setw(4) << v;
  return oss.str();
}

// Decode and cryptographically check (CRC-16/X.25) a raw MAVLink v2 frame.
inline DecodedHeader decodeFrame(const std::vector<uint8_t>& raw) {
  DecodedHeader out{};
  if (raw.size() < 12 || raw[0] != MAVLINK_STX_V2) {
    return out;
  }
  out.payloadLen = raw[1];
  if (raw.size() != static_cast<size_t>(10 + out.payloadLen + 2)) {
    return out;
  }
  out.incompatFlags = raw[2];
  out.compatFlags = raw[3];
  out.seq = raw[4];
  out.sysid = raw[5];
  out.compid = raw[6];
  out.msgid = static_cast<uint32_t>(raw[7]) |
              (static_cast<uint32_t>(raw[8]) << 8) |
              (static_cast<uint32_t>(raw[9]) << 16);

  out.payload.assign(raw.begin() + 10, raw.begin() + 10 + out.payloadLen);
  out.wireCrc = static_cast<uint16_t>(raw[10 + out.payloadLen]) |
                (static_cast<uint16_t>(raw[11 + out.payloadLen]) << 8);

  const uint8_t extra = crcExtraForMsgId(out.msgid);
  out.computedCrc = computeChecksum(raw.data() + 1, 9 + out.payloadLen, extra);
  out.crcValid = (out.wireCrc == out.computedCrc);
  out.valid = true;
  return out;
}

// Encode a MAVLink v2 frame with spec-compliant trailing-zero truncation and CRC-16/X.25.
inline EncodedFrame encodeFrame(
    uint8_t seq,
    uint8_t sysid,
    uint8_t compid,
    MsgId msgIdEnum,
    uint32_t timestampMs,
    std::vector<uint8_t> payload,
    const std::string& summaryJson) {
  const uint32_t msgid = static_cast<uint32_t>(msgIdEnum);

  // MAVLink v2 truncates trailing zero bytes from payload (min length 1 if all zeros)
  while (payload.size() > 1 && payload.back() == 0) {
    payload.pop_back();
  }
  const uint8_t plen = static_cast<uint8_t>(payload.size());

  std::vector<uint8_t> raw;
  raw.reserve(12 + plen);
  raw.push_back(MAVLINK_STX_V2);
  raw.push_back(plen);
  raw.push_back(0x00);  // incompat_flags
  raw.push_back(0x00);  // compat_flags
  raw.push_back(seq);
  raw.push_back(sysid);
  raw.push_back(compid);
  raw.push_back(static_cast<uint8_t>(msgid & 0xFF));
  raw.push_back(static_cast<uint8_t>((msgid >> 8) & 0xFF));
  raw.push_back(static_cast<uint8_t>((msgid >> 16) & 0xFF));
  raw.insert(raw.end(), payload.begin(), payload.end());

  const uint8_t extra = crcExtraForMsgId(msgid);
  const uint16_t crc = computeChecksum(raw.data() + 1, 9 + plen, extra);
  raw.push_back(static_cast<uint8_t>(crc & 0xFF));
  raw.push_back(static_cast<uint8_t>((crc >> 8) & 0xFF));

  // Verify round-trip immediately
  const DecodedHeader check = decodeFrame(raw);

  EncodedFrame frame;
  frame.seq = seq;
  frame.sysid = sysid;
  frame.compid = compid;
  frame.msgid = msgid;
  frame.timestampMs = timestampMs;
  frame.rawBytes = std::move(raw);
  frame.crc = crc;
  frame.crcValid = check.valid && check.crcValid;
  frame.summaryJson = summaryJson;
  return frame;
}

// Payload builders ordered strictly by MAVLink wire-order (largest type first)

inline std::vector<uint8_t> buildHeartbeatPayload(
    uint32_t customMode,
    uint8_t type,
    uint8_t autopilot,
    uint8_t baseMode,
    uint8_t systemStatus) {
  std::vector<uint8_t> p;
  p.reserve(9);
  writeLE<uint32_t>(p, customMode);
  p.push_back(type);
  p.push_back(autopilot);
  p.push_back(baseMode);
  p.push_back(systemStatus);
  p.push_back(3);  // mavlink_version
  return p;
}

inline std::vector<uint8_t> buildSysStatusPayload(
    uint32_t sensorsPresent,
    uint32_t sensorsEnabled,
    uint32_t sensorsHealth,
    uint16_t loadPermille,
    uint16_t voltageMv,
    int16_t currentCa,
    int8_t batteryRemainingPct) {
  std::vector<uint8_t> p;
  p.reserve(31);
  writeLE<uint32_t>(p, sensorsPresent);
  writeLE<uint32_t>(p, sensorsEnabled);
  writeLE<uint32_t>(p, sensorsHealth);
  writeLE<uint16_t>(p, loadPermille);
  writeLE<uint16_t>(p, voltageMv);
  writeLE<int16_t>(p, currentCa);
  writeLE<uint16_t>(p, 0);  // drop_rate_comm
  writeLE<uint16_t>(p, 0);  // errors_comm
  writeLE<uint16_t>(p, 0);  // errors_count1
  writeLE<uint16_t>(p, 0);  // errors_count2
  writeLE<uint16_t>(p, 0);  // errors_count3
  writeLE<uint16_t>(p, 0);  // errors_count4
  p.push_back(static_cast<uint8_t>(batteryRemainingPct));
  return p;
}

inline std::vector<uint8_t> buildAttitudePayload(
    uint32_t timeBootMs,
    float rollRad,
    float pitchRad,
    float yawRad,
    float rollSpeed,
    float pitchSpeed,
    float yawSpeed) {
  std::vector<uint8_t> p;
  p.reserve(28);
  writeLE<uint32_t>(p, timeBootMs);
  writeLE<float>(p, rollRad);
  writeLE<float>(p, pitchRad);
  writeLE<float>(p, yawRad);
  writeLE<float>(p, rollSpeed);
  writeLE<float>(p, pitchSpeed);
  writeLE<float>(p, yawSpeed);
  return p;
}

inline std::vector<uint8_t> buildLocalPositionNedPayload(
    uint32_t timeBootMs,
    float x,
    float y,
    float z,
    float vx,
    float vy,
    float vz) {
  std::vector<uint8_t> p;
  p.reserve(28);
  writeLE<uint32_t>(p, timeBootMs);
  writeLE<float>(p, x);
  writeLE<float>(p, y);
  writeLE<float>(p, z);
  writeLE<float>(p, vx);
  writeLE<float>(p, vy);
  writeLE<float>(p, vz);
  return p;
}

inline std::vector<uint8_t> buildGpsRawIntPayload(
    uint64_t timeUsec,
    int32_t lat1e7,
    int32_t lon1e7,
    int32_t altMm,
    uint16_t eph,
    uint16_t epv,
    uint16_t velCms,
    uint16_t cogCdeg,
    uint8_t fixType,
    uint8_t satellitesVisible) {
  std::vector<uint8_t> p;
  p.reserve(30);
  writeLE<uint64_t>(p, timeUsec);
  writeLE<int32_t>(p, lat1e7);
  writeLE<int32_t>(p, lon1e7);
  writeLE<int32_t>(p, altMm);
  writeLE<uint16_t>(p, eph);
  writeLE<uint16_t>(p, epv);
  writeLE<uint16_t>(p, velCms);
  writeLE<uint16_t>(p, cogCdeg);
  p.push_back(fixType);
  p.push_back(satellitesVisible);
  return p;
}

inline std::vector<uint8_t> buildEkfStatusReportPayload(
    float velocityVariance,
    float posHorizVariance,
    float posVertVariance,
    float compassVariance,
    float terrainAltVariance,
    uint16_t flags) {
  std::vector<uint8_t> p;
  p.reserve(22);
  writeLE<float>(p, velocityVariance);
  writeLE<float>(p, posHorizVariance);
  writeLE<float>(p, posVertVariance);
  writeLE<float>(p, compassVariance);
  writeLE<float>(p, terrainAltVariance);
  writeLE<uint16_t>(p, flags);
  return p;
}

inline std::vector<uint8_t> buildStatustextPayload(uint8_t severity, const std::string& text) {
  std::vector<uint8_t> p;
  p.reserve(51);
  p.push_back(severity);
  for (size_t i = 0; i < 50; ++i) {
    p.push_back(i < text.size() ? static_cast<uint8_t>(text[i]) : 0);
  }
  return p;
}

// Bidirectional MAVLink v2 payload builders (MAVLink wire-order: largest types first)
inline std::vector<uint8_t> buildParamSetPayload(
    uint8_t targetSystem,
    uint8_t targetComponent,
    const std::string& paramId,
    float paramValue,
    uint8_t paramType = 9 /* MAV_PARAM_TYPE_REAL32 */) {
  std::vector<uint8_t> p;
  p.reserve(23);
  writeLE<float>(p, paramValue);
  p.push_back(targetSystem);
  p.push_back(targetComponent);
  for (size_t i = 0; i < 16; ++i) {
    p.push_back(i < paramId.size() ? static_cast<uint8_t>(paramId[i]) : 0);
  }
  p.push_back(paramType);
  return p;
}

inline std::vector<uint8_t> buildParamValuePayload(
    const std::string& paramId,
    float paramValue,
    uint16_t paramCount,
    uint16_t paramIndex,
    uint8_t paramType = 9) {
  std::vector<uint8_t> p;
  p.reserve(25);
  writeLE<float>(p, paramValue);
  writeLE<uint16_t>(p, paramCount);
  writeLE<uint16_t>(p, paramIndex);
  for (size_t i = 0; i < 16; ++i) {
    p.push_back(i < paramId.size() ? static_cast<uint8_t>(paramId[i]) : 0);
  }
  p.push_back(paramType);
  return p;
}

inline std::vector<uint8_t> buildCommandLongPayload(
    uint8_t targetSystem,
    uint8_t targetComponent,
    uint16_t command,
    uint8_t confirmation,
    float p1 = 0.0f,
    float p2 = 0.0f,
    float p3 = 0.0f,
    float p4 = 0.0f,
    float p5 = 0.0f,
    float p6 = 0.0f,
    float p7 = 0.0f) {
  std::vector<uint8_t> p;
  p.reserve(33);
  writeLE<float>(p, p1);
  writeLE<float>(p, p2);
  writeLE<float>(p, p3);
  writeLE<float>(p, p4);
  writeLE<float>(p, p5);
  writeLE<float>(p, p6);
  writeLE<float>(p, p7);
  writeLE<uint16_t>(p, command);
  p.push_back(targetSystem);
  p.push_back(targetComponent);
  p.push_back(confirmation);
  return p;
}

inline std::vector<uint8_t> buildCommandAckPayload(uint16_t command, uint8_t result) {
  std::vector<uint8_t> p;
  p.reserve(3);
  writeLE<uint16_t>(p, command);
  p.push_back(result);
  return p;
}

inline std::vector<uint8_t> buildMissionItemIntPayload(
    uint8_t targetSystem,
    uint8_t targetComponent,
    uint16_t seq,
    uint8_t frame,
    uint16_t command,
    int32_t xLat1e7,
    int32_t yLon1e7,
    float zAltM) {
  std::vector<uint8_t> p;
  p.reserve(37);
  writeLE<float>(p, 0.0f);  // param1
  writeLE<float>(p, 0.0f);  // param2
  writeLE<float>(p, 0.0f);  // param3
  writeLE<float>(p, 0.0f);  // param4
  writeLE<int32_t>(p, xLat1e7);
  writeLE<int32_t>(p, yLon1e7);
  writeLE<float>(p, zAltM);
  writeLE<uint16_t>(p, seq);
  writeLE<uint16_t>(p, command);
  p.push_back(targetSystem);
  p.push_back(targetComponent);
  p.push_back(frame);
  p.push_back(1);  // current
  p.push_back(1);  // autocontinue
  return p;
}

inline std::vector<uint8_t> buildMissionAckPayload(
    uint8_t targetSystem,
    uint8_t targetComponent,
    uint8_t type) {
  std::vector<uint8_t> p;
  p.reserve(3);
  p.push_back(targetSystem);
  p.push_back(targetComponent);
  p.push_back(type);
  return p;
}

}  // namespace aeroverify::mavlink
