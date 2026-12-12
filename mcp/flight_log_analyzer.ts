/**
 * AeroVerify Authentic Flight Log Binary Codec & Anomaly Analyzer
 * Supports:
 *  - ArduPilot DataFlash (.bin) — 0xA3 0x95 framed FMT/ATT/BAT/GPS/VIBE/XKF4/RCOU/MSG
 *  - PX4 ULog v1 (.ulg)         — "ULog\x01\x12\x35" framed Header/Format/Info/AddLogged/Data/String
 *  - MAVLink v2 (.tlog)         — 8-byte BE usec + 0xFD delegation
 *
 * Security hardening:
 *  - Hard decoded size cap (4 MB)
 *  - Hard record iteration cap (25,000) & strictly monotonic cursor advancement
 *  - Bounded reads with explicit length checks on every field
 */

import { parseAndDiagnoseTlog } from './mavlink_protocol.ts';
import { L } from './i18n.ts';

export const MAX_FLIGHT_LOG_BYTES = 4 * 1024 * 1024; // 4 MB hard safety cap
const MAX_RECORDS = 25000;
const DATAFLASH_HEAD1 = 0xa3;
const DATAFLASH_HEAD2 = 0x95;
const ULOG_MAGIC = Buffer.from([0x55, 0x4c, 0x6f, 0x67, 0x01, 0x12, 0x35]); // "ULog\x01\x12\x35"

export type FlightLogFormat = 'ARDUPILOT_DATAFLASH' | 'PX4_ULOG' | 'MAVLINK_TLOG';

export interface FlightLogSparklinePoint {
  t: number;
  battV: number;
  rollDeg: number;
  vibMps2: number;
  ekfVar: number;
}

export interface FlightLogAnalysisReport {
  format: FlightLogFormat;
  formatLabel: string;
  autopilotDetected: 'ArduPilot' | 'PX4' | 'MAVLink GCS';
  filename?: string;
  totalBytes: number;
  totalRecords: number;
  durationS: number;
  firmwareInfo: string;
  messageHistogram: Record<string, number>;
  telemetrySummary: {
    minBatteryV: number | null;
    peakCurrentA: number | null;
    maxRollDeg: number;
    maxPitchDeg: number;
    maxVibrationMps2: number;
    totalAccelClips: number;
    maxEkfPosVar: number;
    gpsOutageCount: number;
    maxMotorSpreadPct: number;
  };
  criticalMessages: string[];
  detectedAnomalies: string[];
  recommendedScenarioId: string;
  replayScenarioPayload: Record<string, unknown>;
  sparklineSamples: FlightLogSparklinePoint[];
}

export interface TelemetryExportSample {
  t: number;
  roll?: number;
  pitch?: number;
  yaw?: number;
  alt?: number;
  battV?: number;
  currA?: number;
  soc?: number;
  gps?: number;
  sats?: number;
  ekfVar?: number;
  sat?: number;
  m?: [number, number, number, number];
}

// ============================================================================
// 1. ARDUPILOT DATAFLASH (.bin) PARSER & AUTHENTIC ENCODER
// ============================================================================

interface DataFlashFmt {
  type: number;
  length: number;
  name: string;
  format: string;
  labels: string[];
}

function dataFlashFieldSize(ch: string): number {
  switch (ch) {
    case 'b':
    case 'B':
    case 'M':
      return 1;
    case 'h':
    case 'H':
    case 'c':
    case 'C':
      return 2;
    case 'i':
    case 'I':
    case 'f':
    case 'e':
    case 'E':
    case 'L':
    case 'n':
      return 4;
    case 'd':
    case 'q':
    case 'Q':
      return 8;
    case 'N':
      return 16;
    case 'Z':
      return 64;
    default:
      return 0;
  }
}

function readDataFlashField(buf: Buffer, pos: number, ch: string): { value: number | string; size: number } {
  const size = dataFlashFieldSize(ch);
  if (size <= 0 || pos + size > buf.length) return { value: 0, size: 0 };
  switch (ch) {
    case 'b':
      return { value: buf.readInt8(pos), size };
    case 'B':
    case 'M':
      return { value: buf.readUInt8(pos), size };
    case 'h':
      return { value: buf.readInt16LE(pos), size };
    case 'H':
      return { value: buf.readUInt16LE(pos), size };
    case 'c':
      return { value: buf.readInt16LE(pos) * 0.01, size };
    case 'C':
      return { value: buf.readUInt16LE(pos) * 0.01, size };
    case 'i':
      return { value: buf.readInt32LE(pos), size };
    case 'I':
      return { value: buf.readUInt32LE(pos), size };
    case 'e':
      return { value: buf.readInt32LE(pos) * 0.01, size };
    case 'E':
      return { value: buf.readUInt32LE(pos) * 0.01, size };
    case 'L':
      return { value: buf.readInt32LE(pos) * 1e-7, size };
    case 'f':
      return { value: buf.readFloatLE(pos), size };
    case 'd':
      return { value: buf.readDoubleLE(pos), size };
    case 'q':
      return { value: Number(buf.readBigInt64LE(pos)), size };
    case 'Q':
      return { value: Number(buf.readBigUInt64LE(pos)), size };
    case 'n':
    case 'N':
    case 'Z':
      return {
        value: buf
          .subarray(pos, pos + size)
          .toString('ascii')
          .replace(/\0.*$/, '')
          .trim(),
        size,
      };
    default:
      return { value: 0, size: 0 };
  }
}

function parseArdupilotDataFlash(buf: Buffer, filename?: string): FlightLogAnalysisReport {
  const fmts = new Map<number, DataFlashFmt>();
  const histogram: Record<string, number> = {};
  const criticalMessages: string[] = [];

  let totalRecords = 0;
  let firstTimeUs: number | null = null;
  let lastTimeUs: number | null = null;
  let firmwareInfo = 'ArduCopter DataFlash';

  let minBatteryV: number | null = null;
  let peakCurrentA: number | null = null;
  let maxRollDeg = 0;
  let maxPitchDeg = 0;
  let maxVibrationMps2 = 0;
  let totalAccelClips = 0;
  let maxEkfPosVar = 0;
  let gpsOutageCount = 0;
  let maxMotorSpreadPct = 0;

  let curBattV = 15.2;
  let curRoll = 0;
  let curVib = 0;
  let curEkf = 0;
  const rawSparkline: FlightLogSparklinePoint[] = [];

  let offset = 0;
  while (offset + 3 <= buf.length && totalRecords < MAX_RECORDS) {
    if (buf[offset] !== DATAFLASH_HEAD1 || buf[offset + 1] !== DATAFLASH_HEAD2) {
      offset += 1;
      continue;
    }

    const msgType = buf[offset + 2];

    // Standard FMT descriptor (msgType === 128, fixed 89 bytes total)
    if (msgType === 128) {
      const fmtLen = 89;
      if (offset + fmtLen > buf.length) break;
      const defType = buf[offset + 3];
      const defLen = buf[offset + 4];
      const name = buf.subarray(offset + 5, offset + 9).toString('ascii').replace(/\0.*$/, '').trim();
      const format = buf.subarray(offset + 9, offset + 25).toString('ascii').replace(/\0.*$/, '').trim();
      const labelsRaw = buf.subarray(offset + 25, offset + 89).toString('ascii').replace(/\0.*$/, '').trim();
      if (defLen >= 3 && name) {
        fmts.set(defType, {
          type: defType,
          length: defLen,
          name,
          format,
          labels: labelsRaw ? labelsRaw.split(',') : [],
        });
      }
      histogram.FMT = (histogram.FMT ?? 0) + 1;
      totalRecords++;
      offset += fmtLen;
      continue;
    }

    const fmt = fmts.get(msgType);
    if (!fmt || fmt.length < 3) {
      offset += 1;
      continue;
    }
    if (offset + fmt.length > buf.length) break;

    const payloadEnd = offset + fmt.length;
    const fields: Record<string, number | string> = {};
    let pos = offset + 3;
    for (let i = 0; i < fmt.format.length && pos < payloadEnd; i++) {
      const ch = fmt.format[i];
      const { value, size } = readDataFlashField(buf, pos, ch);
      if (size <= 0) break;
      const label = fmt.labels[i] ?? `f${i}`;
      fields[label] = value;
      pos += size;
    }

    totalRecords++;
    histogram[fmt.name] = (histogram[fmt.name] ?? 0) + 1;

    const timeUs = Number(fields.TimeUS);
    if (Number.isFinite(timeUs) && timeUs >= 0) {
      if (firstTimeUs === null) firstTimeUs = timeUs;
      lastTimeUs = timeUs;
    }
    const tRelS =
      firstTimeUs !== null && Number.isFinite(timeUs) ? Math.max(0, (timeUs - firstTimeUs) / 1e6) : totalRecords * 0.05;

    if (fmt.name === 'ATT') {
      const roll = Number(fields.Roll ?? 0);
      const pitch = Number(fields.Pitch ?? 0);
      if (Number.isFinite(roll)) {
        maxRollDeg = Math.max(maxRollDeg, Math.abs(roll));
        curRoll = roll;
      }
      if (Number.isFinite(pitch)) {
        maxPitchDeg = Math.max(maxPitchDeg, Math.abs(pitch));
      }
      rawSparkline.push({
        t: Number(tRelS.toFixed(2)),
        battV: Number(curBattV.toFixed(2)),
        rollDeg: Number(curRoll.toFixed(2)),
        vibMps2: Number(curVib.toFixed(2)),
        ekfVar: Number(curEkf.toFixed(3)),
      });
    } else if (fmt.name === 'BAT' || fmt.name === 'CURR') {
      const v = Number(fields.Volt ?? fields.V ?? NaN);
      const a = Number(fields.Curr ?? fields.C ?? NaN);
      if (Number.isFinite(v) && v > 0.5 && v < 80) {
        minBatteryV = minBatteryV === null ? v : Math.min(minBatteryV, v);
        curBattV = v;
      }
      if (Number.isFinite(a) && a >= 0 && a < 400) {
        peakCurrentA = peakCurrentA === null ? a : Math.max(peakCurrentA, a);
      }
    } else if (fmt.name === 'GPS') {
      const status = Number(fields.Status ?? 3);
      const nsats = Number(fields.NSats ?? 10);
      if ((Number.isFinite(status) && status < 3) || (Number.isFinite(nsats) && nsats < 5)) {
        gpsOutageCount++;
      }
    } else if (fmt.name === 'VIBE') {
      const vx = Math.abs(Number(fields.VibeX ?? 0));
      const vy = Math.abs(Number(fields.VibeY ?? 0));
      const vz = Math.abs(Number(fields.VibeZ ?? 0));
      const vMag = Math.max(vx, vy, vz);
      if (Number.isFinite(vMag)) {
        maxVibrationMps2 = Math.max(maxVibrationMps2, vMag);
        curVib = vMag;
      }
      const clips =
        Math.max(0, Number(fields.Clip0 ?? 0)) +
        Math.max(0, Number(fields.Clip1 ?? 0)) +
        Math.max(0, Number(fields.Clip2 ?? 0));
      if (Number.isFinite(clips)) {
        totalAccelClips = Math.max(totalAccelClips, Math.round(clips));
      }
    } else if (fmt.name === 'XKF4' || fmt.name === 'NKF4') {
      const sp = Math.abs(Number(fields.SP ?? fields.SV ?? 0));
      if (Number.isFinite(sp)) {
        maxEkfPosVar = Math.max(maxEkfPosVar, sp);
        curEkf = sp;
      }
    } else if (fmt.name === 'RCOU') {
      const chs = [fields.C1, fields.C2, fields.C3, fields.C4]
        .map((x) => Number(x))
        .filter((x) => Number.isFinite(x) && x >= 900 && x <= 2200);
      if (chs.length >= 4) {
        const mn = Math.min(...chs);
        const mx = Math.max(...chs);
        const spreadPct = ((mx - mn) / 1000) * 100;
        maxMotorSpreadPct = Math.max(maxMotorSpreadPct, spreadPct);
      }
    } else if (fmt.name === 'MSG') {
      const txt = String(fields.Message ?? '').trim();
      if (txt) {
        if (/ArduCopter|ArduPlane|ChibiOS|PX4/i.test(txt)) {
          firmwareInfo = txt.slice(0, 64);
        }
        if (
          /failsafe|ekf|battery|vibe|clip|motor|compass|baro|fence|crash|rtl|error|warn/i.test(txt) &&
          criticalMessages.length < 12
        ) {
          criticalMessages.push(txt);
        }
      }
    }

    offset += fmt.length;
  }

  if (totalRecords === 0 || fmts.size === 0) {
    throw new Error(L('No valid ArduPilot DataFlash (.bin) FMT/data records found.', 'Geçerli ArduPilot DataFlash (.bin) FMT/veri kaydı bulunamadı.'));
  }

  const durationS =
    firstTimeUs !== null && lastTimeUs !== null && lastTimeUs >= firstTimeUs
      ? Number(((lastTimeUs - firstTimeUs) / 1e6).toFixed(2))
      : Number((totalRecords * 0.05).toFixed(2));

  return finalizeFlightLogDiagnosis({
    format: 'ARDUPILOT_DATAFLASH',
    formatLabel: 'ArduPilot DataFlash (.bin)',
    autopilotDetected: 'ArduPilot',
    filename,
    totalBytes: buf.length,
    totalRecords,
    durationS,
    firmwareInfo,
    messageHistogram: histogram,
    minBatteryV,
    peakCurrentA,
    maxRollDeg,
    maxPitchDeg,
    maxVibrationMps2,
    totalAccelClips,
    maxEkfPosVar,
    gpsOutageCount,
    maxMotorSpreadPct,
    criticalMessages,
    rawSparkline,
  });
}

function writeDataFlashFmt(
  defType: number,
  defLen: number,
  name: string,
  format: string,
  labels: string
): Buffer {
  const b = Buffer.alloc(89);
  b[0] = DATAFLASH_HEAD1;
  b[1] = DATAFLASH_HEAD2;
  b[2] = 128; // FMT
  b[3] = defType & 0xff;
  b[4] = defLen & 0xff;
  b.write(name.slice(0, 4), 5, 4, 'ascii');
  b.write(format.slice(0, 16), 9, 16, 'ascii');
  b.write(labels.slice(0, 64), 25, 64, 'ascii');
  return b;
}

/**
 * Generates a 100% spec-compliant ArduPilot DataFlash .bin file from SITL telemetry samples.
 */
export function buildSampleArdupilotBin(
  telemetry: TelemetryExportSample[],
  events: Array<{ message?: string; code?: string }> = [],
  firmwareBanner = 'ArduCopter V4.5.7 AeroVerify-SITL'
): Buffer {
  const chunks: Buffer[] = [];
  // Define FMT headers
  // MSG (130): Q(8) + Z(64) = 72 + 3 = 75
  chunks.push(writeDataFlashFmt(130, 75, 'MSG', 'QZ', 'TimeUS,Message'));
  // ATT (131): Q(8) + c(2)*3 = 14 + 3 = 17
  chunks.push(writeDataFlashFmt(131, 17, 'ATT', 'Qccc', 'TimeUS,Roll,Pitch,Yaw'));
  // BAT (132): Q(8) + f(4)*2 = 16 + 3 = 19
  chunks.push(writeDataFlashFmt(132, 19, 'BAT', 'Qff', 'TimeUS,Volt,Curr'));
  // GPS (133): Q(8) + B(1) + B(1) + f(4) = 14 + 3 = 17
  chunks.push(writeDataFlashFmt(133, 17, 'GPS', 'QBBf', 'TimeUS,Status,NSats,Alt'));
  // VIBE (134): Q(8) + f(4)*3 + I(4) = 24 + 3 = 27
  chunks.push(writeDataFlashFmt(134, 27, 'VIBE', 'QfffI', 'TimeUS,VibeX,VibeY,VibeZ,Clip0'));
  // XKF4 (135): Q(8) + f(4)*2 = 16 + 3 = 19
  chunks.push(writeDataFlashFmt(135, 19, 'XKF4', 'Qff', 'TimeUS,SV,SP'));
  // RCOU (136): Q(8) + H(2)*4 = 16 + 3 = 19
  chunks.push(writeDataFlashFmt(136, 19, 'RCOU', 'QHHHH', 'TimeUS,C1,C2,C3,C4'));

  const writeMsg = (timeUs: bigint, text: string) => {
    const b = Buffer.alloc(75);
    b[0] = DATAFLASH_HEAD1;
    b[1] = DATAFLASH_HEAD2;
    b[2] = 130;
    b.writeBigUInt64LE(timeUs, 3);
    b.write(text.slice(0, 63), 11, 63, 'ascii');
    chunks.push(b);
  };

  writeMsg(0n, firmwareBanner);

  const samples = telemetry.length > 0 ? telemetry.slice(0, 400) : [
    { t: 0, roll: 0, pitch: 0, yaw: 0, alt: 18, battV: 15.6, currA: 18, gps: 3, sats: 12, ekfVar: 0.12, m: [0.46, 0.46, 0.46, 0.46] as [number, number, number, number] },
    { t: 5, roll: 14, pitch: -8, yaw: 3, alt: 18.5, battV: 12.65, currA: 48, gps: 3, sats: 11, ekfVar: 0.25, m: [0.82, 0.62, 0.80, 0.78] as [number, number, number, number] },
  ];

  let clipCounter = 0;
  for (const s of samples) {
    const tUs = BigInt(Math.max(0, Math.round(s.t * 1e6)));

    // ATT
    const att = Buffer.alloc(17);
    att[0] = DATAFLASH_HEAD1;
    att[1] = DATAFLASH_HEAD2;
    att[2] = 131;
    att.writeBigUInt64LE(tUs, 3);
    att.writeInt16LE(Math.max(-32000, Math.min(32000, Math.round((s.roll ?? 0) * 100))), 11);
    att.writeInt16LE(Math.max(-32000, Math.min(32000, Math.round((s.pitch ?? 0) * 100))), 13);
    att.writeInt16LE(Math.max(-32000, Math.min(32000, Math.round((s.yaw ?? 0) * 100))), 15);
    chunks.push(att);

    // BAT
    const bat = Buffer.alloc(19);
    bat[0] = DATAFLASH_HEAD1;
    bat[1] = DATAFLASH_HEAD2;
    bat[2] = 132;
    bat.writeBigUInt64LE(tUs, 3);
    bat.writeFloatLE(s.battV ?? 15.2, 11);
    bat.writeFloatLE(s.currA ?? 18.5, 15);
    chunks.push(bat);

    // GPS
    const gps = Buffer.alloc(17);
    gps[0] = DATAFLASH_HEAD1;
    gps[1] = DATAFLASH_HEAD2;
    gps[2] = 133;
    gps.writeBigUInt64LE(tUs, 3);
    gps[11] = Math.max(0, Math.min(6, Math.round(s.gps ?? 3)));
    gps[12] = Math.max(0, Math.min(30, Math.round(s.sats ?? 12)));
    gps.writeFloatLE(s.alt ?? 18, 13);
    chunks.push(gps);

    // VIBE (correlate with high motor saturation / roll oscillation)
    const satVal = s.sat ?? 50;
    const vibBase = 5.5 + Math.max(0, satVal - 75) * 0.65 + Math.abs(s.roll ?? 0) * 0.25;
    if (vibBase > 32) clipCounter += 2;
    const vibe = Buffer.alloc(27);
    vibe[0] = DATAFLASH_HEAD1;
    vibe[1] = DATAFLASH_HEAD2;
    vibe[2] = 134;
    vibe.writeBigUInt64LE(tUs, 3);
    vibe.writeFloatLE(vibBase, 11);
    vibe.writeFloatLE(vibBase * 0.92, 15);
    vibe.writeFloatLE(vibBase * 1.1, 19);
    vibe.writeUInt32LE(clipCounter, 23);
    chunks.push(vibe);

    // XKF4
    const ekf = Buffer.alloc(19);
    ekf[0] = DATAFLASH_HEAD1;
    ekf[1] = DATAFLASH_HEAD2;
    ekf[2] = 135;
    ekf.writeBigUInt64LE(tUs, 3);
    ekf.writeFloatLE((s.ekfVar ?? 0.15) * 0.85, 11);
    ekf.writeFloatLE(s.ekfVar ?? 0.15, 15);
    chunks.push(ekf);

    // RCOU
    const motors = s.m ?? [0.46, 0.46, 0.46, 0.46];
    const rcou = Buffer.alloc(19);
    rcou[0] = DATAFLASH_HEAD1;
    rcou[1] = DATAFLASH_HEAD2;
    rcou[2] = 136;
    rcou.writeBigUInt64LE(tUs, 3);
    for (let k = 0; k < 4; k++) {
      const pwm = Math.round(1000 + Math.max(0, Math.min(1, motors[k] ?? 0.45)) * 1000);
      rcou.writeUInt16LE(pwm, 11 + k * 2);
    }
    chunks.push(rcou);
  }

  for (let i = 0; i < Math.min(8, events.length); i++) {
    const txt = String(events[i].message || events[i].code || '').trim();
    if (txt) writeMsg(BigInt((i + 1) * 1_000_000), txt);
  }

  return Buffer.concat(chunks);
}

// ============================================================================
// 2. PX4 ULOG v1 (.ulg) PARSER & AUTHENTIC ENCODER
// ============================================================================

interface UlogFieldDef {
  type: string;
  name: string;
  arrayLen: number;
}

function ulogBaseTypeSize(type: string): number {
  switch (type) {
    case 'int8_t':
    case 'uint8_t':
    case 'bool':
    case 'char':
      return 1;
    case 'int16_t':
    case 'uint16_t':
      return 2;
    case 'int32_t':
    case 'uint32_t':
    case 'float':
      return 4;
    case 'int64_t':
    case 'uint64_t':
    case 'double':
      return 8;
    default:
      return 0;
  }
}

function readUlogPrimitive(buf: Buffer, pos: number, type: string): number {
  const sz = ulogBaseTypeSize(type);
  if (sz <= 0 || pos + sz > buf.length) return 0;
  switch (type) {
    case 'int8_t':
      return buf.readInt8(pos);
    case 'uint8_t':
    case 'bool':
    case 'char':
      return buf.readUInt8(pos);
    case 'int16_t':
      return buf.readInt16LE(pos);
    case 'uint16_t':
      return buf.readUInt16LE(pos);
    case 'int32_t':
      return buf.readInt32LE(pos);
    case 'uint32_t':
      return buf.readUInt32LE(pos);
    case 'float':
      return buf.readFloatLE(pos);
    case 'double':
      return buf.readDoubleLE(pos);
    case 'int64_t':
      return Number(buf.readBigInt64LE(pos));
    case 'uint64_t':
      return Number(buf.readBigUInt64LE(pos));
    default:
      return 0;
  }
}

function parseUlogFormatDefinition(defStr: string): { topic: string; fields: UlogFieldDef[] } | null {
  const colonIdx = defStr.indexOf(':');
  if (colonIdx <= 0) return null;
  const topic = defStr.slice(0, colonIdx).trim();
  const body = defStr.slice(colonIdx + 1);
  const fields: UlogFieldDef[] = [];
  for (const part of body.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const m = /^([a-zA-Z0-9_]+)(?:\[(\d+)\])?\s+([a-zA-Z0-9_]+)$/.exec(trimmed);
    if (!m) continue;
    const arrayLen = m[2] ? Math.max(1, Math.min(32, parseInt(m[2], 10))) : 1;
    fields.push({ type: m[1], name: m[3], arrayLen });
  }
  return { topic, fields };
}

function parsePx4Ulog(buf: Buffer, filename?: string): FlightLogAnalysisReport {
  if (buf.length < 16 || !buf.subarray(0, 7).equals(ULOG_MAGIC)) {
    throw new Error(L('Invalid PX4 ULog (.ulg) file header.', 'Geçersiz PX4 ULog (.ulg) dosya başlığı.'));
  }

  const formats = new Map<string, UlogFieldDef[]>();
  const subscriptions = new Map<number, string>();
  const histogram: Record<string, number> = {};
  const criticalMessages: string[] = [];

  let firmwareInfo = 'PX4 Autopilot ULog v1';
  let totalRecords = 0;
  let firstTsUs: number | null = null;
  let lastTsUs: number | null = null;

  let minBatteryV: number | null = null;
  let peakCurrentA: number | null = null;
  let maxRollDeg = 0;
  let maxPitchDeg = 0;
  let maxVibrationMps2 = 0;
  let totalAccelClips = 0;
  let maxEkfPosVar = 0;
  let gpsOutageCount = 0;
  let maxMotorSpreadPct = 0;

  let curBattV = 15.2;
  let curRoll = 0;
  let curVib = 0;
  let curEkf = 0;
  const rawSparkline: FlightLogSparklinePoint[] = [];

  let offset = 16; // Skip 16-byte ULog file header
  while (offset + 3 <= buf.length && totalRecords < MAX_RECORDS) {
    const msgSize = buf.readUInt16LE(offset);
    const msgType = String.fromCharCode(buf[offset + 2]);
    const payloadStart = offset + 3;
    const nextOffset = payloadStart + msgSize;
    if (nextOffset > buf.length || nextOffset <= offset) break;

    const payload = buf.subarray(payloadStart, nextOffset);
    totalRecords++;

    if (msgType === 'F') {
      const def = parseUlogFormatDefinition(payload.toString('ascii'));
      if (def) formats.set(def.topic, def.fields);
      histogram.FORMAT = (histogram.FORMAT ?? 0) + 1;
    } else if (msgType === 'I' && payload.length >= 2) {
      const keyLen = payload[0];
      if (1 + keyLen <= payload.length) {
        const key = payload.subarray(1, 1 + keyLen).toString('ascii');
        const valBuf = payload.subarray(1 + keyLen);
        if (key.includes('sys_name') || key.includes('ver_sw')) {
          const valStr = valBuf.toString('ascii').replace(/\0+$/, '').trim();
          if (valStr) firmwareInfo = `PX4 ${valStr}`.slice(0, 64);
        }
      }
      histogram.INFO = (histogram.INFO ?? 0) + 1;
    } else if (msgType === 'A' && payload.length >= 4) {
      const msgId = payload.readUInt16LE(1);
      const topicName = payload.subarray(3).toString('ascii').replace(/\0+$/, '').trim();
      if (topicName) subscriptions.set(msgId, topicName);
      histogram.SUBSCRIPTION = (histogram.SUBSCRIPTION ?? 0) + 1;
    } else if (msgType === 'L' && payload.length >= 10) {
      const logLevel = payload[0];
      const text = payload.subarray(9).toString('utf-8').replace(/\0+$/, '').trim();
      histogram.LOG_STRING = (histogram.LOG_STRING ?? 0) + 1;
      if (text && logLevel <= 52 && criticalMessages.length < 12) {
        // ASCII '0'..'4' (emerg..warn)
        criticalMessages.push(text);
      }
    } else if (msgType === 'D' && payload.length >= 2) {
      const msgId = payload.readUInt16LE(0);
      const topic = subscriptions.get(msgId);
      const fields = topic ? formats.get(topic) : undefined;
      if (topic) {
        histogram[topic] = (histogram[topic] ?? 0) + 1;
      }
      if (topic && fields) {
        const values: Record<string, number | number[]> = {};
        let pos = 2;
        for (const f of fields) {
          const sz = ulogBaseTypeSize(f.type);
          if (sz <= 0 || pos + sz * f.arrayLen > payload.length) break;
          if (f.arrayLen === 1) {
            values[f.name] = readUlogPrimitive(payload, pos, f.type);
            pos += sz;
          } else {
            const arr: number[] = [];
            for (let k = 0; k < f.arrayLen; k++) {
              arr.push(readUlogPrimitive(payload, pos, f.type));
              pos += sz;
            }
            values[f.name] = arr;
          }
        }

        const ts = Number(values.timestamp);
        if (Number.isFinite(ts) && ts >= 0) {
          if (firstTsUs === null) firstTsUs = ts;
          lastTsUs = ts;
        }
        const tRelS =
          firstTsUs !== null && Number.isFinite(ts) ? Math.max(0, (ts - firstTsUs) / 1e6) : totalRecords * 0.05;

        if (topic === 'battery_status') {
          const v = Number(values.voltage_v ?? values.voltage_filtered_v ?? NaN);
          const a = Number(values.current_a ?? values.current_filtered_a ?? NaN);
          if (Number.isFinite(v) && v > 0.5 && v < 80) {
            minBatteryV = minBatteryV === null ? v : Math.min(minBatteryV, v);
            curBattV = v;
          }
          if (Number.isFinite(a) && a >= 0 && a < 400) {
            peakCurrentA = peakCurrentA === null ? a : Math.max(peakCurrentA, a);
          }
        } else if (topic === 'vehicle_attitude_euler' || topic === 'vehicle_attitude') {
          const rDeg =
            values.roll_deg !== undefined
              ? Number(values.roll_deg)
              : values.roll !== undefined
                ? (Number(values.roll) * 180) / Math.PI
                : 0;
          const pDeg =
            values.pitch_deg !== undefined
              ? Number(values.pitch_deg)
              : values.pitch !== undefined
                ? (Number(values.pitch) * 180) / Math.PI
                : 0;
          if (Number.isFinite(rDeg)) {
            maxRollDeg = Math.max(maxRollDeg, Math.abs(rDeg));
            curRoll = rDeg;
          }
          if (Number.isFinite(pDeg)) {
            maxPitchDeg = Math.max(maxPitchDeg, Math.abs(pDeg));
          }
          rawSparkline.push({
            t: Number(tRelS.toFixed(2)),
            battV: Number(curBattV.toFixed(2)),
            rollDeg: Number(curRoll.toFixed(2)),
            vibMps2: Number(curVib.toFixed(2)),
            ekfVar: Number(curEkf.toFixed(3)),
          });
        } else if (topic === 'sensor_gps' || topic === 'vehicle_gps_position') {
          const fix = Number(values.fix_type ?? 3);
          const sats = Number(values.satellites_used ?? 10);
          if ((Number.isFinite(fix) && fix < 3) || (Number.isFinite(sats) && sats < 5)) {
            gpsOutageCount++;
          }
        } else if (topic === 'estimator_status') {
          const posRatio = Number(values.pos_horiz_ratio ?? values.vel_test_ratio ?? 0);
          if (Number.isFinite(posRatio)) {
            maxEkfPosVar = Math.max(maxEkfPosVar, Math.abs(posRatio));
            curEkf = Math.abs(posRatio);
          }
        } else if (topic === 'vehicle_imu_status') {
          const vib = Number(values.accel_vibration_metric ?? 0);
          const clips = Number(values.accel_clipping ?? 0);
          if (Number.isFinite(vib)) {
            maxVibrationMps2 = Math.max(maxVibrationMps2, Math.abs(vib));
            curVib = Math.abs(vib);
          }
          if (Number.isFinite(clips) && clips > 0) {
            totalAccelClips = Math.max(totalAccelClips, Math.round(clips));
          }
        } else if (topic === 'actuator_outputs' && Array.isArray(values.output)) {
          const m = values.output.slice(0, 4).filter((x) => Number.isFinite(x) && x > 0);
          if (m.length >= 4) {
            const mn = Math.min(...m);
            const mx = Math.max(...m);
            const spreadPct = mx > 2 ? ((mx - mn) / 1000) * 100 : (mx - mn) * 100;
            maxMotorSpreadPct = Math.max(maxMotorSpreadPct, spreadPct);
          }
        }
      }
    }

    offset = nextOffset;
  }

  if (totalRecords === 0) {
    throw new Error(L('No decodable messages found in the PX4 ULog (.ulg) file.', 'PX4 ULog (.ulg) dosyasında çözümlenebilir mesaj bulunamadı.'));
  }

  const durationS =
    firstTsUs !== null && lastTsUs !== null && lastTsUs >= firstTsUs
      ? Number(((lastTsUs - firstTsUs) / 1e6).toFixed(2))
      : Number((totalRecords * 0.05).toFixed(2));

  return finalizeFlightLogDiagnosis({
    format: 'PX4_ULOG',
    formatLabel: 'PX4 ULog v1 (.ulg)',
    autopilotDetected: 'PX4',
    filename,
    totalBytes: buf.length,
    totalRecords,
    durationS,
    firmwareInfo,
    messageHistogram: histogram,
    minBatteryV,
    peakCurrentA,
    maxRollDeg,
    maxPitchDeg,
    maxVibrationMps2,
    totalAccelClips,
    maxEkfPosVar,
    gpsOutageCount,
    maxMotorSpreadPct,
    criticalMessages,
    rawSparkline,
  });
}

function encodeUlogRecord(msgType: string, payload: Buffer): Buffer {
  const hdr = Buffer.alloc(3);
  hdr.writeUInt16LE(payload.length, 0);
  hdr[2] = msgType.charCodeAt(0);
  return Buffer.concat([hdr, payload]);
}

/**
 * Generates a 100% spec-compliant PX4 ULog v1 (.ulg) binary file from SITL telemetry samples.
 */
export function buildSamplePx4Ulog(
  telemetry: TelemetryExportSample[],
  events: Array<{ message?: string; code?: string }> = [],
  sysName = 'PX4-FMUv6X-AeroVerify'
): Buffer {
  const chunks: Buffer[] = [];

  // 16-byte ULog file header: 7-byte magic + 1-byte version(1) + 8-byte uint64LE timestamp
  const header = Buffer.alloc(16);
  ULOG_MAGIC.copy(header, 0);
  header[7] = 1;
  header.writeBigUInt64LE(0n, 8);
  chunks.push(header);

  // Info message ('I'): char[N] sys_name
  const infoKey = Buffer.from(`char[${sysName.length}] sys_name`, 'ascii');
  const infoVal = Buffer.from(sysName, 'ascii');
  chunks.push(encodeUlogRecord('I', Buffer.concat([Buffer.from([infoKey.length]), infoKey, infoVal])));

  // Format definitions ('F')
  const formatDefs = [
    'battery_status:uint64_t timestamp;float voltage_v;float current_a;',
    'vehicle_attitude_euler:uint64_t timestamp;float roll_deg;float pitch_deg;float yaw_deg;',
    'sensor_gps:uint64_t timestamp;uint8_t fix_type;uint8_t satellites_used;',
    'estimator_status:uint64_t timestamp;float pos_horiz_ratio;',
    'vehicle_imu_status:uint64_t timestamp;float accel_vibration_metric;uint32_t accel_clipping;',
    'actuator_outputs:uint64_t timestamp;float[4] output;',
  ];
  for (const fd of formatDefs) {
    chunks.push(encodeUlogRecord('F', Buffer.from(fd, 'ascii')));
  }

  // Add Logged Messages ('A'): uint8 multi_id + uint16LE msg_id + topic_name
  const topics = [
    [1, 'battery_status'],
    [2, 'vehicle_attitude_euler'],
    [3, 'sensor_gps'],
    [4, 'estimator_status'],
    [5, 'vehicle_imu_status'],
    [6, 'actuator_outputs'],
  ] as const;
  for (const [id, topic] of topics) {
    const tBuf = Buffer.from(topic, 'ascii');
    const aBuf = Buffer.alloc(3 + tBuf.length);
    aBuf[0] = 0;
    aBuf.writeUInt16LE(id, 1);
    tBuf.copy(aBuf, 3);
    chunks.push(encodeUlogRecord('A', aBuf));
  }

  const samples = telemetry.length > 0 ? telemetry.slice(0, 400) : [
    { t: 0, roll: 0, pitch: 0, yaw: 0, battV: 15.6, currA: 18, gps: 3, sats: 12, ekfVar: 0.14, m: [0.46, 0.46, 0.46, 0.46] as [number, number, number, number] },
    { t: 6, roll: 18, pitch: -9, yaw: 4, battV: 12.7, currA: 45, gps: 0, sats: 0, ekfVar: 1.45, m: [0.84, 0.60, 0.82, 0.78] as [number, number, number, number] },
  ];

  let clips = 0;
  for (const s of samples) {
    const tUs = BigInt(Math.max(0, Math.round(s.t * 1e6)));

    // 1: battery_status (2 + 8 + 4 + 4 = 18)
    const b1 = Buffer.alloc(18);
    b1.writeUInt16LE(1, 0);
    b1.writeBigUInt64LE(tUs, 2);
    b1.writeFloatLE(s.battV ?? 15.2, 10);
    b1.writeFloatLE(s.currA ?? 18.0, 14);
    chunks.push(encodeUlogRecord('D', b1));

    // 2: vehicle_attitude_euler (2 + 8 + 12 = 22)
    const b2 = Buffer.alloc(22);
    b2.writeUInt16LE(2, 0);
    b2.writeBigUInt64LE(tUs, 2);
    b2.writeFloatLE(s.roll ?? 0, 10);
    b2.writeFloatLE(s.pitch ?? 0, 14);
    b2.writeFloatLE(s.yaw ?? 0, 18);
    chunks.push(encodeUlogRecord('D', b2));

    // 3: sensor_gps (2 + 8 + 2 = 12)
    const b3 = Buffer.alloc(12);
    b3.writeUInt16LE(3, 0);
    b3.writeBigUInt64LE(tUs, 2);
    b3[10] = Math.max(0, Math.min(6, Math.round(s.gps ?? 3)));
    b3[11] = Math.max(0, Math.min(30, Math.round(s.sats ?? 12)));
    chunks.push(encodeUlogRecord('D', b3));

    // 4: estimator_status (2 + 8 + 4 = 14)
    const b4 = Buffer.alloc(14);
    b4.writeUInt16LE(4, 0);
    b4.writeBigUInt64LE(tUs, 2);
    b4.writeFloatLE(s.ekfVar ?? 0.18, 10);
    chunks.push(encodeUlogRecord('D', b4));

    // 5: vehicle_imu_status (2 + 8 + 4 + 4 = 18)
    const vib = 6.0 + Math.max(0, (s.sat ?? 50) - 72) * 0.6 + Math.abs(s.roll ?? 0) * 0.22;
    if (vib > 30) clips += 1;
    const b5 = Buffer.alloc(18);
    b5.writeUInt16LE(5, 0);
    b5.writeBigUInt64LE(tUs, 2);
    b5.writeFloatLE(vib, 10);
    b5.writeUInt32LE(clips, 14);
    chunks.push(encodeUlogRecord('D', b5));

    // 6: actuator_outputs (2 + 8 + 16 = 26)
    const m = s.m ?? [0.46, 0.46, 0.46, 0.46];
    const b6 = Buffer.alloc(26);
    b6.writeUInt16LE(6, 0);
    b6.writeBigUInt64LE(tUs, 2);
    for (let k = 0; k < 4; k++) {
      b6.writeFloatLE(1000 + Math.max(0, Math.min(1, m[k] ?? 0.45)) * 1000, 10 + k * 4);
    }
    chunks.push(encodeUlogRecord('D', b6));
  }

  for (let i = 0; i < Math.min(8, events.length); i++) {
    const txt = String(events[i].message || events[i].code || '').trim();
    if (!txt) continue;
    const txtBuf = Buffer.from(txt.slice(0, 100), 'utf-8');
    const lBuf = Buffer.alloc(9 + txtBuf.length);
    lBuf[0] = 52; // '4' = WARN
    lBuf.writeBigUInt64LE(BigInt((i + 1) * 1_000_000), 1);
    txtBuf.copy(lBuf, 9);
    chunks.push(encodeUlogRecord('L', lBuf));
  }

  return Buffer.concat(chunks);
}

// ============================================================================
// 3. SHARED DIAGNOSIS & AUTO-DETECT ROUTER
// ============================================================================

function downsampleSparkline(points: FlightLogSparklinePoint[], maxPoints = 54): FlightLogSparklinePoint[] {
  if (points.length <= maxPoints) return points;
  const out: FlightLogSparklinePoint[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out.push(points[Math.round(i * step)]);
  }
  return out;
}

function finalizeFlightLogDiagnosis(input: {
  format: FlightLogFormat;
  formatLabel: string;
  autopilotDetected: 'ArduPilot' | 'PX4' | 'MAVLink GCS';
  filename?: string;
  totalBytes: number;
  totalRecords: number;
  durationS: number;
  firmwareInfo: string;
  messageHistogram: Record<string, number>;
  minBatteryV: number | null;
  peakCurrentA: number | null;
  maxRollDeg: number;
  maxPitchDeg: number;
  maxVibrationMps2: number;
  totalAccelClips: number;
  maxEkfPosVar: number;
  gpsOutageCount: number;
  maxMotorSpreadPct: number;
  criticalMessages: string[];
  rawSparkline: FlightLogSparklinePoint[];
}): FlightLogAnalysisReport {
  const detectedAnomalies: string[] = [];
  let recommendedScenarioId = 'nominal_hover';
  const replayScenarioPayload: Record<string, unknown> = { scenarioId: 'nominal_hover' };

  const hasFenceMsg = input.criticalMessages.some((m) => /fence|nfz|geofence|breach/i.test(m));
  const hasMotorSensorMsg = input.criticalMessages.some((m) => /motor|actuator|baro|compass|mag/i.test(m));

  if (input.maxVibrationMps2 > 28 || input.totalAccelClips > 0) {
    detectedAnomalies.push(
      L(`High frame vibration (${input.maxVibrationMps2.toFixed(1)} m/s²) and ${input.totalAccelClips} accelerometer clipping events detected.`, `Yüksek gövde titreşimi (${input.maxVibrationMps2.toFixed(1)} m/s²) ve ${input.totalAccelClips} adet ivmeölçer kırpması (clipping) saptandı.`)
    );
  }
  if (input.maxMotorSpreadPct > 18 || hasMotorSensorMsg) {
    detectedAnomalies.push(
      L(`Motor thrust imbalance (PWM spread ${input.maxMotorSpreadPct.toFixed(1)}%) or an actuator/sensor warning detected.`, `Motor itki dengesizliği (PWM yayılımı %${input.maxMotorSpreadPct.toFixed(1)}) veya aktüatör/sensör uyarısı tespit edildi.`)
    );
    recommendedScenarioId = 'actuator_sensor_fault';
    replayScenarioPayload.scenarioId = 'actuator_sensor_fault';
    replayScenarioPayload.motorFaultIdx = 1;
    replayScenarioPayload.motorEfficiency = 0.78;
  }
  if (hasFenceMsg) {
    detectedAnomalies.push(L('The flight log contains a geofence / no-fly zone (NFZ) violation warning.', 'Uçuş kaydında Geofence / Yasak Bölge (NFZ) ihlal uyarısı bulundu.'));
    recommendedScenarioId = 'mission_geofence_rtl';
    replayScenarioPayload.scenarioId = 'mission_geofence_rtl';
  } else if (input.gpsOutageCount > 0 || input.maxEkfPosVar > 1.0) {
    detectedAnomalies.push(
      L(`GPS signal loss (${input.gpsOutageCount} samples) and high EKF position variance (${input.maxEkfPosVar.toFixed(2)}) detected.`, `GPS sinyal kaybı (${input.gpsOutageCount} örnek) ve yüksek EKF konum varyansı (${input.maxEkfPosVar.toFixed(2)}) tespit edildi.`)
    );
    if (recommendedScenarioId === 'nominal_hover') {
      recommendedScenarioId = 'gps_denied_urban';
      replayScenarioPayload.scenarioId = 'gps_denied_urban';
      replayScenarioPayload.gpsDropoutStartS = 4.0;
      replayScenarioPayload.gpsDropoutDurationS = Math.min(16, Math.max(7, Math.round(input.gpsOutageCount * 0.4)));
    }
  }
  if (input.minBatteryV !== null && input.minBatteryV < 13.0) {
    detectedAnomalies.push(
      L(`Battery voltage collapse (${input.minBatteryV.toFixed(2)} V) and peak current (${(input.peakCurrentA ?? 0).toFixed(1)} A) observed.`, `Batarya voltaj çökmesi (${input.minBatteryV.toFixed(2)} V) ve tepe akım (${(input.peakCurrentA ?? 0).toFixed(1)} A) gözlemlendi.`)
    );
    if (recommendedScenarioId === 'nominal_hover') {
      recommendedScenarioId = 'wind_energy_crisis';
      replayScenarioPayload.scenarioId = 'wind_energy_crisis';
      replayScenarioPayload.windNorthMps = -9.5;
      replayScenarioPayload.initialSoc = 0.6;
    }
  }
  if (input.maxRollDeg > 20.0) {
    detectedAnomalies.push(L(`Excessive attitude overshoot / roll oscillation (${input.maxRollDeg.toFixed(1)}°) recorded.`, `Aşırı tutum aşımı / roll salınımı (${input.maxRollDeg.toFixed(1)}°) kaydedildi.`));
    if (recommendedScenarioId === 'nominal_hover') {
      recommendedScenarioId = 'pid_oscillation_step';
      replayScenarioPayload.scenarioId = 'pid_oscillation_step';
      replayScenarioPayload.stepRollDeg = Math.min(25, Math.round(input.maxRollDeg * 0.75));
    }
  }

  if (detectedAnomalies.length === 0) {
    detectedAnomalies.push(L('No critical hardware, energy or EKF anomaly detected; the flight log is within the nominal envelope.', 'Kritik donanım, enerji veya EKF anomalisi tespit edilmedi; uçuş kaydı nominal zarf içinde.'));
  }

  return {
    format: input.format,
    formatLabel: input.formatLabel,
    autopilotDetected: input.autopilotDetected,
    filename: input.filename,
    totalBytes: input.totalBytes,
    totalRecords: input.totalRecords,
    durationS: input.durationS,
    firmwareInfo: input.firmwareInfo,
    messageHistogram: input.messageHistogram,
    telemetrySummary: {
      minBatteryV: input.minBatteryV !== null ? Number(input.minBatteryV.toFixed(2)) : null,
      peakCurrentA: input.peakCurrentA !== null ? Number(input.peakCurrentA.toFixed(1)) : null,
      maxRollDeg: Number(input.maxRollDeg.toFixed(2)),
      maxPitchDeg: Number(input.maxPitchDeg.toFixed(2)),
      maxVibrationMps2: Number(input.maxVibrationMps2.toFixed(2)),
      totalAccelClips: input.totalAccelClips,
      maxEkfPosVar: Number(input.maxEkfPosVar.toFixed(3)),
      gpsOutageCount: input.gpsOutageCount,
      maxMotorSpreadPct: Number(input.maxMotorSpreadPct.toFixed(1)),
    },
    criticalMessages: input.criticalMessages,
    detectedAnomalies,
    recommendedScenarioId,
    replayScenarioPayload,
    sparklineSamples: downsampleSparkline(input.rawSparkline),
  };
}

/**
 * Auto-detects binary flight log format (.bin DataFlash, .ulg PX4 ULog, or .tlog MAVLink v2)
 * and runs complete telemetry extraction + anomaly-to-SITL replay synthesis.
 */
export function analyzeFlightLogBinary(buf: Buffer, filename?: string): FlightLogAnalysisReport {
  if (!buf || buf.length === 0) {
    throw new Error(L('An empty flight-log file was sent.', 'Boş uçuş kaydı dosyası gönderildi.'));
  }
  if (buf.length > MAX_FLIGHT_LOG_BYTES) {
    throw new Error(L(`The flight log is larger than the safety limit (${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB).`, `Uçuş kaydı boyutu güvenlik sınırını (${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB) aşıyor.`));
  }

  // 1. Check PX4 ULog magic ("ULog\x01\x12\x35")
  if (buf.length >= 16 && buf.subarray(0, 7).equals(ULOG_MAGIC)) {
    return parsePx4Ulog(buf, filename);
  }

  // 2. Check ArduPilot DataFlash header (0xA3 0x95 within first 256 bytes)
  const scanLimit = Math.min(buf.length - 2, 256);
  let hasDataFlash = false;
  for (let i = 0; i < scanLimit; i++) {
    if (buf[i] === DATAFLASH_HEAD1 && buf[i + 1] === DATAFLASH_HEAD2) {
      hasDataFlash = true;
      break;
    }
  }
  if (hasDataFlash) {
    return parseArdupilotDataFlash(buf, filename);
  }

  // 3. Fallback to MAVLink v2 .tlog analyzer
  const tlog = parseAndDiagnoseTlog(buf);
  return {
    format: 'MAVLINK_TLOG',
    formatLabel: 'MAVLink v2 Telemetry Log (.tlog)',
    autopilotDetected: 'MAVLink GCS',
    filename,
    totalBytes: tlog.totalBytes,
    totalRecords: tlog.totalFrames,
    durationS: tlog.durationS,
    firmwareInfo: `MAVLink v2 · CRC %${tlog.crcIntegrityPct.toFixed(1)}`,
    messageHistogram: tlog.messageHistogram,
    telemetrySummary: {
      minBatteryV: tlog.telemetrySummary.minBatteryV,
      peakCurrentA: tlog.telemetrySummary.peakCurrentA,
      maxRollDeg: tlog.telemetrySummary.maxRollDeg,
      maxPitchDeg: tlog.telemetrySummary.maxPitchDeg,
      maxVibrationMps2: 0,
      totalAccelClips: 0,
      maxEkfPosVar: tlog.telemetrySummary.maxEkfPosVar,
      gpsOutageCount: tlog.telemetrySummary.gpsOutageFrames,
      maxMotorSpreadPct: 0,
    },
    criticalMessages: tlog.criticalAlerts,
    detectedAnomalies: tlog.detectedAnomalies,
    recommendedScenarioId: tlog.recommendedScenarioId,
    replayScenarioPayload: tlog.replayScenarioPayload,
    sparklineSamples: [],
  };
}
