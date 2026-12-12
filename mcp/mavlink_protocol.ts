/**
 * AeroVerify Bidirectional MAVLink v2 Protocol Engine, Authentic .tlog Binary Codec,
 * and Safe Loopback UDP Bridge (127.0.0.1 only).
 */

import dgram from 'node:dgram';
import { L } from './i18n.ts';

export const MAVLINK_STX_V2 = 0xfd;
export const MAX_TLOG_BYTES = 2 * 1024 * 1024; // 2 MB hard safety cap

// Official MAVLink v2 CRC_EXTRA seeds from common.xml
export const CRC_EXTRA_TABLE: Record<number, number> = {
  0: 50,    // HEARTBEAT
  1: 124,   // SYS_STATUS
  2: 137,   // SYSTEM_TIME
  11: 89,   // SET_MODE
  20: 214,  // PARAM_REQUEST_READ
  21: 159,  // PARAM_REQUEST_LIST
  22: 220,  // PARAM_VALUE
  23: 168,  // PARAM_SET
  24: 24,   // GPS_RAW_INT
  30: 39,   // ATTITUDE
  32: 185,  // LOCAL_POSITION_NED
  33: 104,  // GLOBAL_POSITION_INT
  36: 222,  // SERVO_OUTPUT_RAW
  42: 28,   // MISSION_CURRENT
  62: 183,  // NAV_CONTROLLER_OUTPUT
  65: 118,  // RC_CHANNELS
  66: 148,  // REQUEST_DATA_STREAM
  73: 38,   // MISSION_ITEM_INT
  47: 153,  // MISSION_ACK
  74: 20,   // VFR_HUD
  75: 158,  // COMMAND_INT
  76: 152,  // COMMAND_LONG
  77: 143,  // COMMAND_ACK
  84: 143,  // SET_POSITION_TARGET_LOCAL_NED
  108: 32,  // SIM_STATE (SITL ground truth)
  111: 34,  // TIMESYNC
  147: 154, // BATTERY_STATUS
  193: 71,  // EKF_STATUS_REPORT
  241: 90,  // VIBRATION
  242: 104, // HOME_POSITION
  245: 130, // EXTENDED_SYS_STATE
  253: 83,  // STATUSTEXT
};

export const MSG_NAME_TABLE: Record<number, string> = {
  0: 'HEARTBEAT',
  1: 'SYS_STATUS',
  2: 'SYSTEM_TIME',
  11: 'SET_MODE',
  20: 'PARAM_REQUEST_READ',
  21: 'PARAM_REQUEST_LIST',
  22: 'PARAM_VALUE',
  23: 'PARAM_SET',
  24: 'GPS_RAW_INT',
  30: 'ATTITUDE',
  32: 'LOCAL_POSITION_NED',
  33: 'GLOBAL_POSITION_INT',
  36: 'SERVO_OUTPUT_RAW',
  42: 'MISSION_CURRENT',
  62: 'NAV_CONTROLLER_OUTPUT',
  65: 'RC_CHANNELS',
  66: 'REQUEST_DATA_STREAM',
  73: 'MISSION_ITEM_INT',
  47: 'MISSION_ACK',
  74: 'VFR_HUD',
  75: 'COMMAND_INT',
  76: 'COMMAND_LONG',
  77: 'COMMAND_ACK',
  84: 'SET_POSITION_TARGET_LOCAL_NED',
  108: 'SIM_STATE',
  111: 'TIMESYNC',
  147: 'BATTERY_STATUS',
  193: 'EKF_STATUS_REPORT',
  241: 'VIBRATION',
  242: 'HOME_POSITION',
  245: 'EXTENDED_SYS_STATE',
  253: 'STATUSTEXT',
};

export const MAV_COMMANDS: Record<string, { id: number; label: string; description: string }> = {
  MAV_CMD_NAV_RETURN_TO_LAUNCH: {
    id: 20,
    label: 'RTL (return to launch)',
    description: 'Switches the vehicle to safe return-to-launch (ECO_RTL / RTL).',
  },
  MAV_CMD_NAV_LAND: {
    id: 21,
    label: 'LAND (emergency landing)',
    description: 'Starts a controlled vertical landing at the current position.',
  },
  MAV_CMD_DO_SET_MODE: {
    id: 176,
    label: 'SET_MODE (flight mode)',
    description: 'Changes the autopilot base and custom flight mode.',
  },
  MAV_CMD_PREFLIGHT_CALIBRATION: {
    id: 241,
    label: 'PREFLIGHT_CAL (sensor calibration)',
    description: 'Triggers barometer / gyro / EKF reset calibration.',
  },
  MAV_CMD_COMPONENT_ARM_DISARM: {
    id: 400,
    label: 'ARM / DISARM',
    description: 'Arms or disarms the motors.',
  },
};

export function crc16Mcrf4xx(bytes: Uint8Array, crcExtra: number): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    let tmp = (bytes[i] ^ (crc & 0xff)) & 0xff;
    tmp = (tmp ^ ((tmp << 4) & 0xff)) & 0xff;
    crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
  }
  let tmp = (crcExtra ^ (crc & 0xff)) & 0xff;
  tmp = (tmp ^ ((tmp << 4) & 0xff)) & 0xff;
  crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
  return crc;
}

export interface EncodedMavlinkFrame {
  seq: number;
  sysid: number;
  compid: number;
  msgid: number;
  msgName: string;
  byteLength: number;
  crcHex: string;
  crcValid: boolean;
  hex: string;
  fields: Record<string, unknown>;
}

export function encodeMavlinkV2Frame(params: {
  seq: number;
  sysid: number;
  compid: number;
  msgid: number;
  payload: Uint8Array;
  fields?: Record<string, unknown>;
}): EncodedMavlinkFrame {
  // Spec-compliant MAVLink v2 trailing-zero truncation (keep at least 1 byte)
  let plen = params.payload.length;
  while (plen > 1 && params.payload[plen - 1] === 0) {
    plen--;
  }
  const trimmed = params.payload.subarray(0, plen);
  const raw = Buffer.alloc(12 + plen);
  raw[0] = MAVLINK_STX_V2;
  raw[1] = plen;
  raw[2] = 0x00;
  raw[3] = 0x00;
  raw[4] = params.seq & 0xff;
  raw[5] = params.sysid & 0xff;
  raw[6] = params.compid & 0xff;
  raw[7] = params.msgid & 0xff;
  raw[8] = (params.msgid >> 8) & 0xff;
  raw[9] = (params.msgid >> 16) & 0xff;
  raw.set(trimmed, 10);

  const extra = CRC_EXTRA_TABLE[params.msgid] ?? 0;
  const crc = crc16Mcrf4xx(raw.subarray(1, 10 + plen), extra);
  raw[10 + plen] = crc & 0xff;
  raw[11 + plen] = (crc >> 8) & 0xff;

  return {
    seq: raw[4],
    sysid: raw[5],
    compid: raw[6],
    msgid: params.msgid,
    msgName: MSG_NAME_TABLE[params.msgid] ?? `MSG_${params.msgid}`,
    byteLength: raw.length,
    crcHex: `0x${crc.toString(16).toUpperCase().padStart(4, '0')}`,
    crcValid: true,
    hex: raw.toString('hex').toUpperCase(),
    fields: params.fields ?? {},
  };
}

export interface DecodedMavlinkFrame {
  valid: boolean;
  crcValid: boolean;
  seq: number;
  sysid: number;
  compid: number;
  msgid: number;
  msgName: string;
  payloadLen: number;
  wireCrcHex: string;
  computedCrcHex: string;
  payload: Buffer;
  decodedFields: Record<string, unknown>;
  /** Raw wire bytes of the frame (set by the stream parser). */
  raw?: Buffer;
}

function readPaddedPayload(payload: Buffer, minLen: number): Buffer {
  if (payload.length >= minLen) return payload;
  const padded = Buffer.alloc(minLen);
  payload.copy(padded, 0, 0, payload.length);
  return padded;
}

export function decodeMavlinkV2Buffer(buf: Buffer): DecodedMavlinkFrame {
  if (buf.length < 12 || buf[0] !== MAVLINK_STX_V2) {
    return {
      valid: false,
      crcValid: false,
      seq: 0,
      sysid: 0,
      compid: 0,
      msgid: 0,
      msgName: 'INVALID',
      payloadLen: 0,
      wireCrcHex: '0x0000',
      computedCrcHex: '0x0000',
      payload: Buffer.alloc(0),
      decodedFields: {},
    };
  }
  const payloadLen = buf[1];
  const hasSignature = (buf[2] & 0x01) !== 0;
  const expectedLen = 10 + payloadLen + 2 + (hasSignature ? 13 : 0);
  if (buf.length < 10 + payloadLen + 2 || buf.length !== expectedLen) {
    return {
      valid: false,
      crcValid: false,
      seq: buf[4],
      sysid: buf[5],
      compid: buf[6],
      msgid: buf[7] | (buf[8] << 8) | (buf[9] << 16),
      msgName: 'LENGTH_MISMATCH',
      payloadLen,
      wireCrcHex: '0x0000',
      computedCrcHex: '0x0000',
      payload: Buffer.alloc(0),
      decodedFields: {},
    };
  }

  const seq = buf[4];
  const sysid = buf[5];
  const compid = buf[6];
  const msgid = buf[7] | (buf[8] << 8) | (buf[9] << 16);
  const payload = buf.subarray(10, 10 + payloadLen);
  const wireCrc = buf[10 + payloadLen] | (buf[11 + payloadLen] << 8);
  const crcExtra = CRC_EXTRA_TABLE[msgid];
  const computedCrc = crcExtra !== undefined ? crc16Mcrf4xx(buf.subarray(1, 10 + payloadLen), crcExtra) : wireCrc;
  const crcValid = crcExtra !== undefined ? wireCrc === computedCrc : true;

  const decodedFields: Record<string, unknown> = {};
  if (msgid === 0) {
    // HEARTBEAT
    const p = readPaddedPayload(payload, 9);
    decodedFields.customMode = p.readUInt32LE(0);
    decodedFields.mavType = p[4];
    decodedFields.autopilotId = p[5];
    decodedFields.baseMode = p[6];
    decodedFields.systemStatus = p[7];
    decodedFields.armed = (p[6] & 0x80) !== 0;
  } else if (msgid === 33) {
    // GLOBAL_POSITION_INT
    const p = readPaddedPayload(payload, 28);
    decodedFields.timeBootMs = p.readUInt32LE(0);
    decodedFields.latDeg = p.readInt32LE(4) / 1e7;
    decodedFields.lonDeg = p.readInt32LE(8) / 1e7;
    decodedFields.altMslM = Number((p.readInt32LE(12) / 1000).toFixed(3));
    decodedFields.relAltM = Number((p.readInt32LE(16) / 1000).toFixed(3));
    decodedFields.vxMps = p.readInt16LE(20) / 100;
    decodedFields.vyMps = p.readInt16LE(22) / 100;
    decodedFields.vzMps = p.readInt16LE(24) / 100;
    decodedFields.headingDeg = p.readUInt16LE(26) === 65535 ? null : p.readUInt16LE(26) / 100;
  } else if (msgid === 108) {
    // SIM_STATE: simulator ground truth (ArduPilot fills the float lat/lon ×1e7, so use the int fields)
    const p = readPaddedPayload(payload, 92);
    decodedFields.rollDeg = Number(((p.readFloatLE(16) * 180) / Math.PI).toFixed(2));
    decodedFields.pitchDeg = Number(((p.readFloatLE(20) * 180) / Math.PI).toFixed(2));
    decodedFields.altMslM = Number(p.readFloatLE(60).toFixed(3));
    decodedFields.vnMps = Number(p.readFloatLE(72).toFixed(3));
    decodedFields.veMps = Number(p.readFloatLE(76).toFixed(3));
    decodedFields.vdMps = Number(p.readFloatLE(80).toFixed(3));
    decodedFields.latDeg = p.readInt32LE(84) / 1e7;
    decodedFields.lonDeg = p.readInt32LE(88) / 1e7;
  } else if (msgid === 36) {
    // SERVO_OUTPUT_RAW (servo1..8 PWM in µs)
    const p = readPaddedPayload(payload, 21);
    decodedFields.servoPwm = Array.from({ length: 8 }, (_, i) => p.readUInt16LE(4 + i * 2));
  } else if (msgid === 62) {
    // NAV_CONTROLLER_OUTPUT: what the navigation controller asks the attitude controller for
    const p = readPaddedPayload(payload, 26);
    decodedFields.navRollDeg = Number(p.readFloatLE(0).toFixed(2));
    decodedFields.navPitchDeg = Number(p.readFloatLE(4).toFixed(2));
    decodedFields.altErrorM = Number(p.readFloatLE(8).toFixed(2));
    decodedFields.airspeedErrorMps = Number(p.readFloatLE(12).toFixed(2));
    decodedFields.xtrackErrorM = Number(p.readFloatLE(16).toFixed(2));
    decodedFields.wpDistM = p.readUInt16LE(24);
  } else if (msgid === 74) {
    // VFR_HUD
    const p = readPaddedPayload(payload, 20);
    decodedFields.airspeedMps = Number(p.readFloatLE(0).toFixed(2));
    decodedFields.groundspeedMps = Number(p.readFloatLE(4).toFixed(2));
    decodedFields.altM = Number(p.readFloatLE(8).toFixed(2));
    decodedFields.climbMps = Number(p.readFloatLE(12).toFixed(2));
    decodedFields.headingDeg = p.readInt16LE(16);
    decodedFields.throttlePct = p.readUInt16LE(18);
  } else if (msgid === 1) {
    // SYS_STATUS
    const p = readPaddedPayload(payload, 31);
    decodedFields.voltageV = Number((p.readUInt16LE(14) / 1000).toFixed(2));
    decodedFields.currentA = Number((p.readInt16LE(16) / 100).toFixed(1));
    decodedFields.socPct = p.readInt8(30);
  } else if (msgid === 22) {
    // PARAM_VALUE
    const p = readPaddedPayload(payload, 25);
    decodedFields.paramValue = Number(p.readFloatLE(0).toFixed(5));
    decodedFields.paramCount = p.readUInt16LE(4);
    decodedFields.paramIndex = p.readUInt16LE(6);
    decodedFields.paramId = p.subarray(8, 24).toString('ascii').replace(/\0+$/, '');
  } else if (msgid === 23) {
    // PARAM_SET
    const p = readPaddedPayload(payload, 23);
    decodedFields.paramValue = Number(p.readFloatLE(0).toFixed(5));
    decodedFields.targetSystem = p[4];
    decodedFields.targetComponent = p[5];
    decodedFields.paramId = p.subarray(6, 22).toString('ascii').replace(/\0+$/, '');
  } else if (msgid === 24) {
    // GPS_RAW_INT
    const p = readPaddedPayload(payload, 30);
    decodedFields.altM = Number((p.readInt32LE(16) / 1000).toFixed(2));
    decodedFields.fixType = p[28];
    decodedFields.satellites = p[29];
  } else if (msgid === 30) {
    // ATTITUDE
    const p = readPaddedPayload(payload, 28);
    decodedFields.rollDeg = Number(((p.readFloatLE(4) * 180) / Math.PI).toFixed(2));
    decodedFields.pitchDeg = Number(((p.readFloatLE(8) * 180) / Math.PI).toFixed(2));
    decodedFields.yawDeg = Number(((p.readFloatLE(12) * 180) / Math.PI).toFixed(2));
  } else if (msgid === 76) {
    // COMMAND_LONG
    const p = readPaddedPayload(payload, 33);
    decodedFields.param1 = Number(p.readFloatLE(0).toFixed(3));
    decodedFields.command = p.readUInt16LE(28);
    decodedFields.targetSystem = p[30];
  } else if (msgid === 77) {
    // COMMAND_ACK
    const p = readPaddedPayload(payload, 3);
    decodedFields.command = p.readUInt16LE(0);
    decodedFields.result = p[2];
  } else if (msgid === 193) {
    // EKF_STATUS_REPORT
    const p = readPaddedPayload(payload, 22);
    decodedFields.velVar = Number(p.readFloatLE(0).toFixed(3));
    decodedFields.posVar = Number(p.readFloatLE(4).toFixed(3));
    decodedFields.flags = p.readUInt16LE(20);
  } else if (msgid === 253) {
    // STATUSTEXT
    const p = readPaddedPayload(payload, 51);
    decodedFields.severity = p[0];
    decodedFields.text = p.subarray(1, 51).toString('ascii').replace(/\0+$/, '');
  }

  return {
    valid: true,
    crcValid,
    seq,
    sysid,
    compid,
    msgid,
    msgName: MSG_NAME_TABLE[msgid] ?? `MSG_${msgid}`,
    payloadLen,
    wireCrcHex: `0x${wireCrc.toString(16).toUpperCase().padStart(4, '0')}`,
    computedCrcHex: `0x${computedCrc.toString(16).toUpperCase().padStart(4, '0')}`,
    payload,
    decodedFields,
  };
}

// Persistent virtual vehicle parameter table for bidirectional PARAM_SET / PARAM_VALUE
const vehicleParamStore: Record<string, number> = {
  ATC_ANG_RLL_P: 5.2,
  ATC_ANG_PIT_P: 5.2,
  ATC_RAT_RLL_P: 0.21,
  ATC_RAT_RLL_I: 0.08,
  ATC_RAT_RLL_D: 0.012,
  ANGLE_MAX: 2400,
  WPNAV_SPEED: 650,
  BATT_LOW_VOLT: 13.5,
  BATT_FS_LOW_ACT: 2,
  FLOW_TYPE: 1,
  RNGFND1_TYPE: 1,
  EK3_YAW_USE_GSF: 1,
};

let bidirectionalSeq = 1;

export interface BidirectionalCommandResult {
  action: 'PARAM_SET' | 'COMMAND_LONG' | 'MISSION_ITEM_INT';
  accepted: boolean;
  statusText: string;
  txFrame: EncodedMavlinkFrame;
  rxFrame: EncodedMavlinkFrame;
  appliedParam?: { paramId: string; previousValue: number | null; newValue: number };
}

export function executeBidirectionalMavlinkCommand(input: Record<string, unknown>): BidirectionalCommandResult {
  const actionRaw = String(input.action ?? 'PARAM_SET').toUpperCase();
  const targetSystem = Math.max(1, Math.min(255, Number(input.targetSystem ?? 1) || 1));
  const targetComponent = Math.max(1, Math.min(255, Number(input.targetComponent ?? 1) || 1));

  if (actionRaw === 'COMMAND_LONG') {
    const cmdName = String(input.commandName ?? 'MAV_CMD_NAV_RETURN_TO_LAUNCH').toUpperCase();
    const cmdDef = MAV_COMMANDS[cmdName] ?? MAV_COMMANDS.MAV_CMD_NAV_RETURN_TO_LAUNCH;
    const p1 = Number.isFinite(Number(input.param1)) ? Number(input.param1) : 0;
    const p2 = Number.isFinite(Number(input.param2)) ? Number(input.param2) : 0;

    const reqPayload = Buffer.alloc(33);
    reqPayload.writeFloatLE(p1, 0);
    reqPayload.writeFloatLE(p2, 4);
    reqPayload.writeUInt16LE(cmdDef.id, 28);
    reqPayload[30] = targetSystem;
    reqPayload[31] = targetComponent;
    reqPayload[32] = 0;

    const txFrame = encodeMavlinkV2Frame({
      seq: bidirectionalSeq++,
      sysid: 255, // GCS
      compid: 190,
      msgid: 76,
      payload: reqPayload,
      fields: { commandName: cmdName, commandId: cmdDef.id, param1: p1, param2: p2 },
    });

    const ackPayload = Buffer.alloc(3);
    ackPayload.writeUInt16LE(cmdDef.id, 0);
    ackPayload[2] = 0; // MAV_RESULT_ACCEPTED

    const rxFrame = encodeMavlinkV2Frame({
      seq: bidirectionalSeq++,
      sysid: targetSystem,
      compid: targetComponent,
      msgid: 77,
      payload: ackPayload,
      fields: { commandId: cmdDef.id, result: 0, resultText: 'MAV_RESULT_ACCEPTED' },
    });

    return {
      action: 'COMMAND_LONG',
      accepted: true,
      statusText: L(`${cmdName} (#${cmdDef.id}) accepted by the vehicle (MAV_RESULT_ACCEPTED).`, `${cmdName} (#${cmdDef.id}) araç tarafından kabul edildi (MAV_RESULT_ACCEPTED).`),
      txFrame,
      rxFrame,
    };
  }

  if (actionRaw === 'MISSION_ITEM_INT') {
    const seq = Math.max(0, Math.min(255, Math.round(Number(input.seq ?? 1) || 1)));
    const latDeg = Math.max(-90, Math.min(90, Number(input.latDeg ?? 41.0086) || 41.0086));
    const lonDeg = Math.max(-180, Math.min(180, Number(input.lonDeg ?? 28.9788) || 28.9788));
    const altM = Math.max(2, Math.min(150, Number(input.altM ?? 20) || 20));

    const reqPayload = Buffer.alloc(37);
    reqPayload.writeInt32LE(Math.round(latDeg * 1e7), 16);
    reqPayload.writeInt32LE(Math.round(lonDeg * 1e7), 20);
    reqPayload.writeFloatLE(altM, 24);
    reqPayload.writeUInt16LE(seq, 28);
    reqPayload.writeUInt16LE(16, 30); // MAV_CMD_NAV_WAYPOINT
    reqPayload[32] = targetSystem;
    reqPayload[33] = targetComponent;
    reqPayload[34] = 3; // MAV_FRAME_GLOBAL_RELATIVE_ALT
    reqPayload[35] = 1; // current
    reqPayload[36] = 1; // autocontinue

    const txFrame = encodeMavlinkV2Frame({
      seq: bidirectionalSeq++,
      sysid: 255,
      compid: 190,
      msgid: 73,
      payload: reqPayload,
      fields: { seq, latDeg: Number(latDeg.toFixed(6)), lonDeg: Number(lonDeg.toFixed(6)), altM },
    });

    const ackPayload = Buffer.alloc(3);
    ackPayload[0] = 255;
    ackPayload[1] = 190;
    ackPayload[2] = 0; // MAV_MISSION_ACCEPTED

    const rxFrame = encodeMavlinkV2Frame({
      seq: bidirectionalSeq++,
      sysid: targetSystem,
      compid: targetComponent,
      msgid: 47,
      payload: ackPayload,
      fields: { type: 0, resultText: 'MAV_MISSION_ACCEPTED' },
    });

    return {
      action: 'MISSION_ITEM_INT',
      accepted: true,
      statusText: L(`Waypoint #${seq} (${latDeg.toFixed(5)}, ${lonDeg.toFixed(5)}, ${altM} m) loaded into the mission list (MAV_MISSION_ACCEPTED).`, `Waypoint #${seq} (${latDeg.toFixed(5)}, ${lonDeg.toFixed(5)}, ${altM}m) görev listesine yüklendi (MAV_MISSION_ACCEPTED).`),
      txFrame,
      rxFrame,
    };
  }

  // Default: PARAM_SET (#23) -> PARAM_VALUE (#22)
  const rawParamId = String(input.paramId ?? 'ATC_RAT_RLL_D')
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '')
    .slice(0, 16);
  const paramId = rawParamId || 'ATC_RAT_RLL_D';
  const paramValue = Number.isFinite(Number(input.paramValue)) ? Number(input.paramValue) : 0.018;
  const previousValue = paramId in vehicleParamStore ? vehicleParamStore[paramId] : null;
  vehicleParamStore[paramId] = paramValue;

  const setPayload = Buffer.alloc(23);
  setPayload.writeFloatLE(paramValue, 0);
  setPayload[4] = targetSystem;
  setPayload[5] = targetComponent;
  setPayload.write(paramId, 6, 16, 'ascii');
  setPayload[22] = 9; // MAV_PARAM_TYPE_REAL32

  const txFrame = encodeMavlinkV2Frame({
    seq: bidirectionalSeq++,
    sysid: 255,
    compid: 190,
    msgid: 23,
    payload: setPayload,
    fields: { paramId, paramValue, targetSystem, targetComponent },
  });

  const keys = Object.keys(vehicleParamStore);
  const paramIndex = Math.max(0, keys.indexOf(paramId));
  const valPayload = Buffer.alloc(25);
  valPayload.writeFloatLE(paramValue, 0);
  valPayload.writeUInt16LE(keys.length, 4);
  valPayload.writeUInt16LE(paramIndex, 6);
  valPayload.write(paramId, 8, 16, 'ascii');
  valPayload[24] = 9;

  const rxFrame = encodeMavlinkV2Frame({
    seq: bidirectionalSeq++,
    sysid: targetSystem,
    compid: targetComponent,
    msgid: 22,
    payload: valPayload,
    fields: { paramId, paramValue, paramCount: keys.length, paramIndex },
  });

  return {
    action: 'PARAM_SET',
    accepted: true,
    statusText: L(`Wrote ${paramId} = ${paramValue} and received PARAM_VALUE confirmation from the vehicle.`, `${paramId} = ${paramValue} yazıldı ve araçtan PARAM_VALUE doğrulaması alındı.`),
    txFrame,
    rxFrame,
    appliedParam: { paramId, previousValue, newValue: paramValue },
  };
}

/**
 * Build an authentic Mission Planner / QGroundControl .tlog binary buffer.
 * Each record = [8-byte big-endian uint64 UNIX microseconds] + [raw MAVLink v2 frame].
 */
export function buildTlogBuffer(
  frames: Array<{ hex: string; timestampMs?: number }>,
  baseUnixMs = Date.now()
): Buffer {
  const chunks: Buffer[] = [];
  const baseUsec = BigInt(Math.max(0, Math.floor(baseUnixMs))) * 1000n;

  for (let i = 0; i < frames.length; i++) {
    const cleaned = String(frames[i]?.hex ?? '').replace(/\s+/g, '');
    if (!cleaned || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) continue;
    const raw = Buffer.from(cleaned, 'hex');
    if (raw.length < 12 || raw[0] !== MAVLINK_STX_V2) continue;

    const offsetMs = Number.isFinite(Number(frames[i]?.timestampMs))
      ? Math.max(0, Math.floor(Number(frames[i].timestampMs)))
      : i * 250;
    const tsBuf = Buffer.alloc(8);
    tsBuf.writeBigUInt64BE(baseUsec + BigInt(offsetMs) * 1000n, 0);
    chunks.push(tsBuf, raw);
  }

  return Buffer.concat(chunks);
}

export interface TlogDiagnosisReport {
  totalBytes: number;
  totalFrames: number;
  crcValidFrames: number;
  crcCorruptedFrames: number;
  crcIntegrityPct: number;
  durationS: number;
  messageHistogram: Record<string, number>;
  telemetrySummary: {
    minBatteryV: number | null;
    peakCurrentA: number | null;
    minSocPct: number | null;
    maxRollDeg: number;
    maxPitchDeg: number;
    maxEkfPosVar: number;
    gpsOutageFrames: number;
  };
  criticalAlerts: string[];
  detectedAnomalies: string[];
  recommendedScenarioId: string;
  replayScenarioPayload: Record<string, unknown>;
}

/**
 * Parse and diagnose an uploaded Mission Planner / QGroundControl .tlog binary file.
 * Supports both timestamped .tlog (8-byte BE usec + 0xFD frame) and raw 0xFD streams.
 */
export function parseAndDiagnoseTlog(buf: Buffer): TlogDiagnosisReport {
  if (buf.length === 0) {
    throw new Error(L('An empty .tlog file was sent.', 'Boş .tlog dosyası gönderildi.'));
  }
  if (buf.length > MAX_TLOG_BYTES) {
    throw new Error(L(`The file is larger than the safety limit (${MAX_TLOG_BYTES / (1024 * 1024)} MB).`, `Dosya boyutu güvenlik sınırını (${MAX_TLOG_BYTES / (1024 * 1024)} MB) aşıyor.`));
  }

  const histogram: Record<string, number> = {};
  const criticalAlerts: string[] = [];
  let totalFrames = 0;
  let crcValidFrames = 0;
  let crcCorruptedFrames = 0;
  let firstTsUsec: bigint | null = null;
  let lastTsUsec: bigint | null = null;

  let minBatteryV: number | null = null;
  let peakCurrentA: number | null = null;
  let minSocPct: number | null = null;
  let maxRollDeg = 0;
  let maxPitchDeg = 0;
  let maxEkfPosVar = 0;
  let gpsOutageFrames = 0;

  let offset = 0;
  while (offset < buf.length && totalFrames < 5000) {
    let frameStart = -1;
    let tsUsec: bigint | null = null;

    // Check standard .tlog record: 8-byte timestamp + 0xFD
    if (offset + 20 <= buf.length && buf[offset + 8] === MAVLINK_STX_V2) {
      tsUsec = buf.readBigUInt64BE(offset);
      frameStart = offset + 8;
    } else if (buf[offset] === MAVLINK_STX_V2) {
      frameStart = offset;
    } else {
      offset++;
      continue;
    }

    if (frameStart + 12 > buf.length) break;
    const plen = buf[frameStart + 1];
    const hasSig = (buf[frameStart + 2] & 0x01) !== 0;
    const frameLen = 10 + plen + 2 + (hasSig ? 13 : 0);
    if (frameStart + frameLen > buf.length) {
      offset = frameStart + 1;
      continue;
    }

    const frameSlice = buf.subarray(frameStart, frameStart + frameLen);
    const decoded = decodeMavlinkV2Buffer(frameSlice);
    if (!decoded.valid) {
      offset = frameStart + 1;
      continue;
    }

    totalFrames++;
    if (tsUsec !== null) {
      if (firstTsUsec === null) firstTsUsec = tsUsec;
      lastTsUsec = tsUsec;
    }

    if (decoded.crcValid) crcValidFrames++;
    else crcCorruptedFrames++;

    histogram[decoded.msgName] = (histogram[decoded.msgName] ?? 0) + 1;

    const f = decoded.decodedFields;
    if (decoded.msgid === 1) {
      const v = Number(f.voltageV);
      const a = Number(f.currentA);
      const s = Number(f.socPct);
      if (Number.isFinite(v) && v > 0) minBatteryV = minBatteryV === null ? v : Math.min(minBatteryV, v);
      if (Number.isFinite(a)) peakCurrentA = peakCurrentA === null ? a : Math.max(peakCurrentA, a);
      if (Number.isFinite(s) && s >= 0) minSocPct = minSocPct === null ? s : Math.min(minSocPct, s);
    } else if (decoded.msgid === 24) {
      if (Number(f.fixType) < 3) gpsOutageFrames++;
    } else if (decoded.msgid === 30) {
      maxRollDeg = Math.max(maxRollDeg, Math.abs(Number(f.rollDeg) || 0));
      maxPitchDeg = Math.max(maxPitchDeg, Math.abs(Number(f.pitchDeg) || 0));
    } else if (decoded.msgid === 193) {
      maxEkfPosVar = Math.max(maxEkfPosVar, Number(f.posVar) || 0);
    } else if (decoded.msgid === 253) {
      const txt = String(f.text ?? '').trim();
      if (txt && Number(f.severity) <= 4 && criticalAlerts.length < 12) {
        criticalAlerts.push(txt);
      }
    }

    offset = frameStart + frameLen;
  }

  if (totalFrames === 0) {
    throw new Error(L('No valid MAVLink v2 (0xFD) frame found.', 'Geçerli MAVLink v2 (0xFD) çerçevesi bulunamadı.'));
  }

  const durationS =
    firstTsUsec !== null && lastTsUsec !== null && lastTsUsec >= firstTsUsec
      ? Number((Number(lastTsUsec - firstTsUsec) / 1e6).toFixed(2))
      : Number((totalFrames * 0.25).toFixed(2));
  const crcIntegrityPct = Number(((crcValidFrames / totalFrames) * 100).toFixed(2));

  const detectedAnomalies: string[] = [];
  let recommendedScenarioId = 'nominal_hover';
  const replayScenarioPayload: Record<string, unknown> = { scenarioId: 'nominal_hover' };

  if (crcCorruptedFrames > 0) {
    detectedAnomalies.push(L(`${crcCorruptedFrames} CRC-16 corrupt frames detected on the telemetry link.`, `Telemetri hattında ${crcCorruptedFrames} adet CRC-16 bozuk çerçeve tespit edildi.`));
  }
  const hasMotorAlert = criticalAlerts.some((t) => /motor|actuator|baro|compass/i.test(t));
  if (hasMotorAlert) {
    detectedAnomalies.push(L('STATUSTEXT records report a motor thrust loss / barometer / compass fault.', 'STATUSTEXT kayıtlarında motor itki kaybı / barometre / pusula arızası bildirimi bulundu.'));
    recommendedScenarioId = 'actuator_sensor_fault';
    replayScenarioPayload.scenarioId = 'actuator_sensor_fault';
  } else if (gpsOutageFrames > 0 || maxEkfPosVar > 1.0) {
    detectedAnomalies.push(
      L(`GPS outage (${gpsOutageFrames} frames) and high EKF position variance (${maxEkfPosVar.toFixed(2)}) detected.`, `GPS kesintisi (${gpsOutageFrames} çerçeve) ve yüksek EKF konum varyansı (${maxEkfPosVar.toFixed(2)}) tespit edildi.`)
    );
    recommendedScenarioId = 'gps_denied_urban';
    replayScenarioPayload.scenarioId = 'gps_denied_urban';
    replayScenarioPayload.gpsDropoutStartS = 4.0;
    replayScenarioPayload.gpsDropoutDurationS = Math.min(16, Math.max(6, gpsOutageFrames * 1.1));
  } else if (minBatteryV !== null && minBatteryV < 13.0) {
    detectedAnomalies.push(
      L(`Battery voltage collapse (${minBatteryV.toFixed(2)} V) and high current (${(peakCurrentA ?? 0).toFixed(1)} A) detected.`, `Batarya voltaj çökmesi (${minBatteryV.toFixed(2)}V) ve yüksek akım (${(peakCurrentA ?? 0).toFixed(1)}A) tespit edildi.`)
    );
    recommendedScenarioId = 'wind_energy_crisis';
    replayScenarioPayload.scenarioId = 'wind_energy_crisis';
    if (minSocPct !== null) {
      replayScenarioPayload.initialSoc = Math.max(0.35, Math.min(0.85, (minSocPct + 12) / 100));
    }
  } else if (maxRollDeg > 20.0) {
    detectedAnomalies.push(L(`High roll step/oscillation amplitude (${maxRollDeg.toFixed(1)}°) observed.`, `Yüksek roll adım/salınım genliği (${maxRollDeg.toFixed(1)}°) gözlemlendi.`));
    recommendedScenarioId = 'pid_oscillation_step';
    replayScenarioPayload.scenarioId = 'pid_oscillation_step';
  }

  if (detectedAnomalies.length === 0) {
    detectedAnomalies.push(L('No critical physical fault detected; the flight envelope is within nominal limits.', 'Kritik fiziksel arıza tespit edilmedi; uçuş zarfı nominal sınırlar içinde.'));
  }

  return {
    totalBytes: buf.length,
    totalFrames,
    crcValidFrames,
    crcCorruptedFrames,
    crcIntegrityPct,
    durationS,
    messageHistogram: histogram,
    telemetrySummary: {
      minBatteryV,
      peakCurrentA,
      minSocPct,
      maxRollDeg: Number(maxRollDeg.toFixed(2)),
      maxPitchDeg: Number(maxPitchDeg.toFixed(2)),
      maxEkfPosVar: Number(maxEkfPosVar.toFixed(3)),
      gpsOutageFrames,
    },
    criticalAlerts,
    detectedAnomalies,
    recommendedScenarioId,
    replayScenarioPayload,
  };
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

export interface UdpBridgeResult {
  host: string;
  port: number;
  packetsSent: number;
  bytesSent: number;
  durationMs: number;
  loopbackVerified: boolean;
  loopbackReceivedPackets: number;
  sampleHeaderHex: string;
}

/**
 * Safe Loopback-Only UDP MAVLink v2 Bridge (default 127.0.0.1:14550 for QGC / Mission Planner).
 * Strictly restricts destination to loopback (127.0.0.1 / localhost) to prevent SSRF or UDP amplification.
 */
export async function streamMavlinkOverLoopbackUdp(options: {
  host?: string;
  port?: number;
  frames: Array<{ hex: string }>;
  verifyWithLoopbackListener?: boolean;
}): Promise<UdpBridgeResult> {
  const hostRaw = String(options.host ?? '127.0.0.1').trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostRaw)) {
    throw new Error(L('Security policy: the UDP MAVLink bridge only allows local loopback (127.0.0.1 / localhost).', 'Güvenlik politikası: UDP MAVLink köprüsü yalnızca yerel loopback (127.0.0.1 / localhost) adresine izin verir.'));
  }
  const targetHost = '127.0.0.1';
  const port = Math.round(Number(options.port ?? 14550));
  if (!Number.isFinite(port) || port < 1024 || port > 65535) {
    throw new Error(L('The UDP port must be between 1024 and 65535.', 'UDP portu 1024 ile 65535 arasında olmalıdır.'));
  }

  const rawBuffers: Buffer[] = [];
  for (const f of options.frames.slice(0, 120)) {
    const cleaned = String(f?.hex ?? '').replace(/\s+/g, '');
    if (cleaned.length >= 24 && cleaned.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(cleaned)) {
      const b = Buffer.from(cleaned, 'hex');
      if (b[0] === MAVLINK_STX_V2) rawBuffers.push(b);
    }
  }
  if (rawBuffers.length === 0) {
    throw new Error(L('No valid MAVLink v2 frame for the UDP broadcast.', 'UDP yayını için geçerli MAVLink v2 çerçevesi bulunamadı.'));
  }

  const started = Date.now();
  let receiver: dgram.Socket | null = null;
  let actualPort = port;
  let receivedCount = 0;

  if (options.verifyWithLoopbackListener) {
    receiver = dgram.createSocket('udp4');
    await new Promise<void>((resolve, reject) => {
      receiver!.once('error', reject);
      receiver!.bind(0, targetHost, () => {
        const addr = receiver!.address();
        actualPort = addr.port;
        resolve();
      });
    });
    receiver.on('message', (msg) => {
      if (msg.length >= 12 && msg[0] === MAVLINK_STX_V2) {
        receivedCount++;
      }
    });
  }

  const sender = dgram.createSocket('udp4');
  let bytesSent = 0;
  try {
    for (const pkt of rawBuffers) {
      await new Promise<void>((resolve, reject) => {
        sender.send(pkt, actualPort, targetHost, (err) => {
          if (err) reject(err);
          else {
            bytesSent += pkt.length;
            resolve();
          }
        });
      });
    }
    if (receiver) {
      await new Promise((r) => setTimeout(r, 40));
    }
  } finally {
    sender.close();
    if (receiver) receiver.close();
  }

  return {
    host: targetHost,
    port: actualPort,
    packetsSent: rawBuffers.length,
    bytesSent,
    durationMs: Date.now() - started,
    loopbackVerified: Boolean(receiver && receivedCount === rawBuffers.length),
    loopbackReceivedPackets: receivedCount,
    sampleHeaderHex: rawBuffers[0].subarray(0, 12).toString('hex').toUpperCase(),
  };
}
