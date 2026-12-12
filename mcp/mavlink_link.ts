/**
 * MavlinkLink — a small, dependency-free MAVLink v2 client for talking to a REAL
 * autopilot (ArduPilot SITL / PX4 SITL) over loopback TCP or UDP.
 *
 * Designed for ArduPilot SITL as launched by Mission Planner's SIMULATION tab or
 * `sim_vehicle.py`, which expose MAVLink on TCP 5760 (SERIAL0, usually taken by the
 * ground station), 5762 (SERIAL1) and 5763 (SERIAL2).
 *
 * Safety:
 *  - loopback only (127.0.0.1 / localhost), like every other AeroVerify network path
 *  - the client identifies as sysid 255 / compid 191 so that replies routed by the
 *    autopilot never collide with Mission Planner's own 255/190 identity
 */

import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import {
  CRC_EXTRA_TABLE,
  decodeMavlinkV2Buffer,
  encodeMavlinkV2Frame,
  type DecodedMavlinkFrame,
  type EncodedMavlinkFrame,
} from './mavlink_protocol.ts';
import { L } from './i18n.ts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
export const GCS_SYSID = 255;
export const GCS_COMPID = 191;

export const MAV_RESULT: Record<number, string> = {
  0: 'ACCEPTED',
  1: 'TEMPORARILY_REJECTED',
  2: 'DENIED',
  3: 'UNSUPPORTED',
  4: 'FAILED',
  5: 'IN_PROGRESS',
  6: 'CANCELLED',
};

/** ArduCopter custom_mode numbers (HEARTBEAT.custom_mode). */
export const ARDUCOPTER_MODES: Record<number, string> = {
  0: 'STABILIZE',
  1: 'ACRO',
  2: 'ALT_HOLD',
  3: 'AUTO',
  4: 'GUIDED',
  5: 'LOITER',
  6: 'RTL',
  7: 'CIRCLE',
  9: 'LAND',
  11: 'DRIFT',
  13: 'SPORT',
  14: 'FLIP',
  15: 'AUTOTUNE',
  16: 'POSHOLD',
  17: 'BRAKE',
  18: 'THROW',
  19: 'AVOID_ADSB',
  20: 'GUIDED_NOGPS',
  21: 'SMART_RTL',
  22: 'FLOWHOLD',
  23: 'FOLLOW',
  24: 'ZIGZAG',
  25: 'SYSTEMID',
  26: 'AUTOROTATE',
  27: 'AUTO_RTL',
  28: 'TURTLE',
};

export const ARDUCOPTER_MODE_IDS: Record<string, number> = Object.fromEntries(
  Object.entries(ARDUCOPTER_MODES).map(([id, name]) => [name, Number(id)])
);

/** ArduPlane custom_mode numbers (fixed-wing and QuadPlane). */
export const ARDUPLANE_MODES: Record<number, string> = {
  0: 'MANUAL',
  1: 'CIRCLE',
  2: 'STABILIZE',
  3: 'TRAINING',
  4: 'ACRO',
  5: 'FBWA',
  6: 'FBWB',
  7: 'CRUISE',
  8: 'AUTOTUNE',
  10: 'AUTO',
  11: 'RTL',
  12: 'LOITER',
  13: 'TAKEOFF',
  14: 'AVOID_ADSB',
  15: 'GUIDED',
  17: 'QSTABILIZE',
  18: 'QHOVER',
  19: 'QLOITER',
  20: 'QLAND',
  21: 'QRTL',
  22: 'QAUTOTUNE',
  23: 'QACRO',
  24: 'THERMAL',
  25: 'LOITER_ALT_QLAND',
};

export const ARDUPLANE_MODE_IDS: Record<string, number> = Object.fromEntries(
  Object.entries(ARDUPLANE_MODES).map(([id, name]) => [name, Number(id)])
);

/** MAV_TYPE values ArduPlane reports: fixed wing (1) and the VTOL family (19–25). */
const FIXED_WING_TYPES = new Set([1, 19, 20, 21, 22, 23, 24, 25]);

const MULTIROTOR_TYPES = new Set([2, 3, 4, 13, 14, 15]); // quad, coax, heli, hexa, octo, tri

export const MAV_CMD = {
  NAV_TAKEOFF: 22,
  DO_REPOSITION: 192,
  DO_SET_MODE: 176,
  COMPONENT_ARM_DISARM: 400,
  SET_MESSAGE_INTERVAL: 511,
  REQUEST_MESSAGE: 512,
} as const;

/** Telemetry the flight test needs, with rates in Hz. */
export const DEFAULT_MESSAGE_RATES_HZ: Record<number, number> = {
  1: 2, // SYS_STATUS
  24: 2, // GPS_RAW_INT
  30: 20, // ATTITUDE
  33: 10, // GLOBAL_POSITION_INT
  36: 5, // SERVO_OUTPUT_RAW
  74: 5, // VFR_HUD
  193: 2, // EKF_STATUS_REPORT
};

const LOOPBACK = new Set(['127.0.0.1', 'localhost']);

export function assertLoopbackHost(raw: unknown): string {
  const host = String(raw ?? '127.0.0.1').trim().toLowerCase();
  if (!LOOPBACK.has(host)) {
    throw new Error(L('Security policy: autopilot connections are only allowed over local loopback (127.0.0.1 / localhost).', 'Güvenlik politikası: otopilot bağlantısına yalnızca yerel loopback (127.0.0.1 / localhost) üzerinden izin verilir.'));
  }
  return '127.0.0.1';
}

export function assertPort(raw: unknown, label = 'Port'): number {
  const p = Math.round(Number(raw));
  if (!Number.isFinite(p) || p < 1024 || p > 65535) {
    throw new Error(L(`${label} must be between 1024 and 65535.`, `${label} 1024 ile 65535 arasında olmalıdır.`));
  }
  return p;
}

// ---------------------------------------------------------------------------
// Stream parser (TCP delivers arbitrary chunks; UDP may batch several frames)
// ---------------------------------------------------------------------------
export interface ParserStats {
  frames: number;
  crcErrors: number;
  v1Frames: number;
  droppedBytes: number;
}

const MAX_PARSER_BUFFER = 64 * 1024;

export class MavlinkStreamParser {
  private buf: Buffer = Buffer.alloc(0);
  readonly stats: ParserStats = { frames: 0, crcErrors: 0, v1Frames: 0, droppedBytes: 0 };

  push(chunk: Buffer): DecodedMavlinkFrame[] {
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    const out: DecodedMavlinkFrame[] = [];
    let i = 0;
    const b = this.buf;
    while (i < b.length) {
      const stx = b[i];
      if (stx === 0xfd) {
        if (b.length - i < 12) break;
        const len = b[i + 1];
        const total = 12 + len + ((b[i + 2] & 0x01) !== 0 ? 13 : 0);
        if (b.length - i < total) break;
        const raw = Buffer.from(b.subarray(i, i + total));
        const decoded = decodeMavlinkV2Buffer(raw);
        decoded.raw = raw;
        if (!decoded.valid || (CRC_EXTRA_TABLE[decoded.msgid] !== undefined && !decoded.crcValid)) {
          // Not a real frame start (or corrupted): resynchronise on the next byte
          this.stats.crcErrors += decoded.valid ? 1 : 0;
          this.stats.droppedBytes++;
          i++;
          continue;
        }
        this.stats.frames++;
        out.push(decoded);
        i += total;
      } else if (stx === 0xfe) {
        // MAVLink v1 frame – not used by AeroVerify, skipped cleanly
        if (b.length - i < 8) break;
        const total = 8 + b[i + 1];
        if (b.length - i < total) break;
        this.stats.v1Frames++;
        i += total;
      } else {
        this.stats.droppedBytes++;
        i++;
      }
    }
    this.buf = i >= b.length ? Buffer.alloc(0) : Buffer.from(b.subarray(i));
    if (this.buf.length > MAX_PARSER_BUFFER) {
      this.stats.droppedBytes += this.buf.length;
      this.buf = Buffer.alloc(0);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Vehicle state
// ---------------------------------------------------------------------------
export interface VehicleState {
  sysid: number | null;
  compid: number | null;
  autopilot: 'ARDUPILOT' | 'PX4' | 'UNKNOWN';
  mavType: number | null;
  isMultirotor: boolean;
  /** ArduPlane vehicle (fixed wing or QuadPlane). */
  isFixedWing: boolean;
  armed: boolean;
  customMode: number | null;
  modeName: string;
  systemStatus: number | null;
  lastHeartbeatMs: number | null;
}

export interface TelemetrySample {
  tMs: number;
  rollDeg?: number;
  pitchDeg?: number;
  yawDeg?: number;
  relAltM?: number;
  latDeg?: number;
  lonDeg?: number;
  vxMps?: number;
  vyMps?: number;
  vzMps?: number;
  batteryV?: number;
  currentA?: number;
  throttlePct?: number;
  airspeedMps?: number;
  groundspeedMps?: number;
  climbMps?: number;
  /** NAV_CONTROLLER_OUTPUT (#62): bank/pitch the navigation controller demands. */
  navRollDeg?: number;
  navPitchDeg?: number;
  servoPwm?: number[];
  gpsFix?: number;
  satellites?: number;
  ekfPosVar?: number;
  /** Simulator ground truth (SIM_STATE #108, SITL only) — independent of the EKF estimate. */
  truth?: { latDeg: number; lonDeg: number; altMslM: number; vnMps: number; veMps: number; rollDeg: number; pitchDeg: number };
}

export interface StatusTextEntry {
  tMs: number;
  severity: number;
  text: string;
}

export interface LinkOptions {
  transport: 'tcp' | 'udp';
  host?: string;
  /** TCP: autopilot port to connect to (default 5762). UDP: local port to listen on (default 14550). */
  port?: number;
  connectTimeoutMs?: number;
}

type Predicate = (frame: DecodedMavlinkFrame) => boolean;

interface Waiter {
  predicate: Predicate;
  resolve: (frame: DecodedMavlinkFrame | null) => void;
  timer: NodeJS.Timeout;
}

// ---------------------------------------------------------------------------
// MavlinkLink
// ---------------------------------------------------------------------------
export class MavlinkLink extends EventEmitter {
  readonly transport: 'tcp' | 'udp';
  readonly host: string;
  readonly port: number;
  readonly parser = new MavlinkStreamParser();
  readonly vehicle: VehicleState = {
    sysid: null,
    compid: null,
    autopilot: 'UNKNOWN',
    mavType: null,
    isMultirotor: false,
    isFixedWing: false,
    armed: false,
    customMode: null,
    modeName: 'UNKNOWN',
    systemStatus: null,
    lastHeartbeatMs: null,
  };
  readonly latest: TelemetrySample = { tMs: 0 };
  readonly statusTexts: StatusTextEntry[] = [];
  readonly params: Record<string, number> = {};
  packetsRx = 0;
  packetsTx = 0;

  private tcp: net.Socket | null = null;
  private udp: dgram.Socket | null = null;
  private udpPeer: { address: string; port: number } | null = null;
  private seq = 0;
  private waiters: Waiter[] = [];
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private closed = false;
  private readonly t0 = Date.now();

  private constructor(transport: 'tcp' | 'udp', host: string, port: number) {
    super();
    this.transport = transport;
    this.host = host;
    this.port = port;
  }

  /** Milliseconds since this link was opened (monotonic enough for test metrics). */
  now(): number {
    return Date.now() - this.t0;
  }

  static async open(options: LinkOptions): Promise<MavlinkLink> {
    const host = assertLoopbackHost(options.host);
    const transport = options.transport === 'udp' ? 'udp' : 'tcp';
    const port = assertPort(options.port ?? (transport === 'tcp' ? 5762 : 14550), transport === 'tcp' ? L('TCP port', 'TCP portu') : L('UDP port', 'UDP portu'));
    const link = new MavlinkLink(transport, host, port);
    const timeoutMs = Math.max(500, Math.min(15_000, options.connectTimeoutMs ?? 4000));

    if (transport === 'tcp') {
      await new Promise<void>((resolve, reject) => {
        const sock = net.connect({ host, port });
        const timer = setTimeout(() => {
          sock.destroy();
          reject(
            new Error(
              L(`Could not open a TCP connection to ${host}:${port} within ${timeoutMs} ms. Is ArduPilot SITL running? (Mission Planner → SIMULATION, extra MAVLink ports: 5762 / 5763)`, `${host}:${port} TCP bağlantısı ${timeoutMs} ms içinde kurulamadı. ArduPilot SITL çalışıyor mu? (Mission Planner → SIMULATION, ek MAVLink portları: 5762 / 5763)`)
            )
          );
        }, timeoutMs);
        sock.once('connect', () => {
          clearTimeout(timer);
          sock.setNoDelay(true);
          resolve();
        });
        sock.once('error', (err: NodeJS.ErrnoException) => {
          clearTimeout(timer);
          reject(
            new Error(
              err.code === 'ECONNREFUSED'
                ? L(`${host}:${port} refused the connection. SITL may not be running, or another client is using this port (each SITL TCP port accepts one client).`, `${host}:${port} bağlantıyı reddetti. SITL çalışmıyor olabilir ya da bu port başka bir istemci tarafından kullanılıyor (her SITL TCP portu tek istemci kabul eder).`)
                : L(`TCP connection error: ${err.message}`, `TCP bağlantı hatası: ${err.message}`)
            )
          );
        });
        link.tcp = sock;
      });
      link.tcp!.on('data', (chunk: Buffer) => link.ingest(chunk));
      link.tcp!.on('error', () => {
        /* surfaced via 'close' */
      });
      link.tcp!.on('close', () => link.handleClosed());
    } else {
      const sock = dgram.createSocket('udp4');
      await new Promise<void>((resolve, reject) => {
        sock.once('error', (err) => reject(new Error(L(`Could not open UDP port ${port}: ${err.message}`, `UDP ${port} portu açılamadı: ${err.message}`))));
        sock.bind(port, host, () => resolve());
      });
      sock.on('message', (msg, rinfo) => {
        if (rinfo.address !== '127.0.0.1') return; // loopback only
        link.udpPeer = { address: rinfo.address, port: rinfo.port };
        link.ingest(msg);
      });
      sock.on('error', () => {
        /* non-fatal */
      });
      link.udp = sock;
    }
    return link;
  }

  private ingest(chunk: Buffer): void {
    for (const frame of this.parser.push(chunk)) {
      this.packetsRx++;
      this.updateState(frame);
      this.emit('frame', frame);
      for (let i = this.waiters.length - 1; i >= 0; i--) {
        const w = this.waiters[i];
        let matched = false;
        try {
          matched = w.predicate(frame);
        } catch {
          matched = false;
        }
        if (matched) {
          this.waiters.splice(i, 1);
          clearTimeout(w.timer);
          w.resolve(frame);
        }
      }
    }
  }

  private updateState(frame: DecodedMavlinkFrame): void {
    const f = frame.decodedFields as Record<string, unknown>;
    const t = this.now();
    // Only track the autopilot component (ignore other GCS / gimbals / companions)
    if (frame.msgid === 0) {
      const autopilotId = Number(f.autopilotId);
      if (autopilotId === 8) return; // MAV_AUTOPILOT_INVALID → another GCS heartbeat
      if (this.vehicle.sysid !== null && frame.sysid !== this.vehicle.sysid) return;
      this.vehicle.sysid = frame.sysid;
      this.vehicle.compid = frame.compid;
      this.vehicle.autopilot = autopilotId === 3 ? 'ARDUPILOT' : autopilotId === 12 ? 'PX4' : 'UNKNOWN';
      this.vehicle.mavType = Number(f.mavType);
      this.vehicle.isMultirotor = MULTIROTOR_TYPES.has(Number(f.mavType));
      this.vehicle.isFixedWing = FIXED_WING_TYPES.has(Number(f.mavType));
      this.vehicle.armed = Boolean(f.armed);
      this.vehicle.customMode = Number(f.customMode);
      this.vehicle.modeName =
        this.vehicle.autopilot !== 'ARDUPILOT'
          ? `MODE_${f.customMode}`
          : ((this.vehicle.isFixedWing ? ARDUPLANE_MODES : this.vehicle.isMultirotor ? ARDUCOPTER_MODES : {})[
              Number(f.customMode)
            ] ?? `MODE_${f.customMode}`);
      this.vehicle.systemStatus = Number(f.systemStatus);
      this.vehicle.lastHeartbeatMs = t;
      return;
    }
    if (this.vehicle.sysid !== null && frame.sysid !== this.vehicle.sysid) return;
    this.latest.tMs = t;
    switch (frame.msgid) {
      case 1:
        this.latest.batteryV = Number(f.voltageV);
        this.latest.currentA = Number(f.currentA);
        break;
      case 22:
        if (typeof f.paramId === 'string' && typeof f.paramValue === 'number') this.params[f.paramId] = f.paramValue;
        break;
      case 24:
        this.latest.gpsFix = Number(f.fixType);
        this.latest.satellites = Number(f.satellites);
        break;
      case 30:
        this.latest.rollDeg = Number(f.rollDeg);
        this.latest.pitchDeg = Number(f.pitchDeg);
        this.latest.yawDeg = Number(f.yawDeg);
        break;
      case 33:
        this.latest.relAltM = Number(f.relAltM);
        this.latest.latDeg = Number(f.latDeg);
        this.latest.lonDeg = Number(f.lonDeg);
        this.latest.vxMps = Number(f.vxMps);
        this.latest.vyMps = Number(f.vyMps);
        this.latest.vzMps = Number(f.vzMps);
        break;
      case 36:
        this.latest.servoPwm = f.servoPwm as number[];
        break;
      case 62:
        this.latest.navRollDeg = Number(f.navRollDeg);
        this.latest.navPitchDeg = Number(f.navPitchDeg);
        break;
      case 74:
        this.latest.throttlePct = Number(f.throttlePct);
        this.latest.airspeedMps = Number(f.airspeedMps);
        this.latest.groundspeedMps = Number(f.groundspeedMps);
        this.latest.climbMps = Number(f.climbMps);
        break;
      case 108:
        this.latest.truth = {
          latDeg: Number(f.latDeg),
          lonDeg: Number(f.lonDeg),
          altMslM: Number(f.altMslM),
          vnMps: Number(f.vnMps),
          veMps: Number(f.veMps),
          rollDeg: Number(f.rollDeg),
          pitchDeg: Number(f.pitchDeg),
        };
        break;
      case 193:
        this.latest.ekfPosVar = Number(f.posVar);
        break;
      case 253:
        this.statusTexts.push({ tMs: t, severity: Number(f.severity), text: String(f.text ?? '') });
        if (this.statusTexts.length > 200) this.statusTexts.splice(0, this.statusTexts.length - 200);
        break;
      default:
        break;
    }
  }

  private handleClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopHeartbeat();
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer);
      w.resolve(null);
    }
    this.emit('close');
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  // ---------------------------------------------------------------- sending
  send(msgid: number, payload: Buffer, fields: Record<string, unknown> = {}): EncodedMavlinkFrame {
    if (this.closed) throw new Error(L('The MAVLink connection is closed.', 'MAVLink bağlantısı kapalı.'));
    const frame = encodeMavlinkV2Frame({
      seq: this.seq,
      sysid: GCS_SYSID,
      compid: GCS_COMPID,
      msgid,
      payload,
      fields,
    });
    this.seq = (this.seq + 1) & 0xff;
    const raw = Buffer.from(frame.hex, 'hex');
    if (this.tcp) {
      this.tcp.write(raw);
    } else if (this.udp) {
      // UDP: reply to whoever streams to us (ArduPilot --out / PX4), loopback only
      const peer = this.udpPeer;
      if (!peer) throw new Error(L('No UDP peer yet: waiting for the first packet from the autopilot.', 'UDP eşi henüz algılanmadı: otopilottan ilk paket bekleniyor.'));
      this.udp.send(raw, peer.port, peer.address);
    }
    this.packetsTx++;
    return frame;
  }

  waitFor(predicate: Predicate, timeoutMs: number): Promise<DecodedMavlinkFrame | null> {
    if (this.closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const waiter: Waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) this.waiters.splice(idx, 1);
          resolve(null);
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  /** Resolves once a HEARTBEAT from an autopilot has been seen. */
  async waitForHeartbeat(timeoutMs = 8000): Promise<VehicleState> {
    if (this.vehicle.lastHeartbeatMs !== null) return { ...this.vehicle };
    const hb = await this.waitFor((f) => f.msgid === 0 && Number(f.decodedFields.autopilotId) !== 8, timeoutMs);
    if (!hb) {
      throw new Error(
        L(`No autopilot HEARTBEAT within ${timeoutMs / 1000} s. Is the port right and is SITL running? (${this.transport.toUpperCase()} ${this.host}:${this.port})`, `${timeoutMs / 1000} s içinde otopilot HEARTBEAT mesajı gelmedi. Port doğru mu, SITL çalışıyor mu? (${this.transport.toUpperCase()} ${this.host}:${this.port})`)
      );
    }
    return { ...this.vehicle };
  }

  startHeartbeat(): void {
    if (this.heartbeatTimer) return;
    const beat = () => {
      if (this.closed) return;
      const p = Buffer.alloc(9);
      p.writeUInt32LE(0, 0);
      p[4] = 6; // MAV_TYPE_GCS
      p[5] = 8; // MAV_AUTOPILOT_INVALID
      p[6] = 0;
      p[7] = 4; // MAV_STATE_ACTIVE
      p[8] = 3;
      try {
        this.send(0, p);
      } catch {
        /* link closing */
      }
    };
    beat();
    this.heartbeatTimer = setInterval(beat, 1000);
    this.heartbeatTimer.unref();
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private target(): { sys: number; comp: number } {
    return { sys: this.vehicle.sysid ?? 1, comp: this.vehicle.compid ?? 1 };
  }

  /** COMMAND_LONG (#76) → waits for the matching COMMAND_ACK (#77). */
  async command(
    commandId: number,
    params: number[] = [],
    timeoutMs = 2500
  ): Promise<{ result: number; resultName: string; acked: boolean }> {
    const { sys, comp } = this.target();
    const p = Buffer.alloc(33);
    for (let i = 0; i < 7; i++) p.writeFloatLE(Number.isFinite(params[i]) ? params[i] : 0, i * 4);
    p.writeUInt16LE(commandId, 28);
    p[30] = sys;
    p[31] = comp;
    p[32] = 0;
    const ackPromise = this.waitFor((f) => f.msgid === 77 && Number(f.decodedFields.command) === commandId, timeoutMs);
    this.send(76, p, { command: commandId, params });
    const ack = await ackPromise;
    if (!ack) return { result: -1, resultName: 'NO_ACK', acked: false };
    const result = Number(ack.decodedFields.result);
    return { result, resultName: MAV_RESULT[result] ?? `RESULT_${result}`, acked: true };
  }

  /**
   * COMMAND_INT (#75) → COMMAND_ACK. Used for commands with a global position (e.g. DO_REPOSITION):
   * x/y are latitude/longitude in degrees, z is altitude in metres in the given MAV_FRAME.
   */
  async commandInt(
    commandId: number,
    params: number[],
    latDeg: number,
    lonDeg: number,
    altM: number,
    frame = 6, // MAV_FRAME_GLOBAL_RELATIVE_ALT_INT
    timeoutMs = 2500
  ): Promise<{ result: number; resultName: string; acked: boolean }> {
    const { sys, comp } = this.target();
    const p = Buffer.alloc(35);
    for (let i = 0; i < 4; i++) p.writeFloatLE(Number.isFinite(params[i]) ? params[i] : 0, i * 4);
    p.writeInt32LE(Math.round(latDeg * 1e7), 16);
    p.writeInt32LE(Math.round(lonDeg * 1e7), 20);
    p.writeFloatLE(altM, 24);
    p.writeUInt16LE(commandId, 28);
    p[30] = sys;
    p[31] = comp;
    p[32] = frame;
    p[33] = 0;
    p[34] = 0;
    const ackPromise = this.waitFor((f) => f.msgid === 77 && Number(f.decodedFields.command) === commandId, timeoutMs);
    this.send(75, p, { command: commandId, params, latDeg, lonDeg, altM });
    const ack = await ackPromise;
    if (!ack) return { result: -1, resultName: 'NO_ACK', acked: false };
    const result = Number(ack.decodedFields.result);
    return { result, resultName: MAV_RESULT[result] ?? `RESULT_${result}`, acked: true };
  }

  async setMessageRates(ratesHz: Record<number, number> = DEFAULT_MESSAGE_RATES_HZ): Promise<number> {
    let accepted = 0;
    for (const [msgid, hz] of Object.entries(ratesHz)) {
      const intervalUs = hz > 0 ? Math.round(1e6 / hz) : -1;
      const r = await this.command(MAV_CMD.SET_MESSAGE_INTERVAL, [Number(msgid), intervalUs], 1500);
      if (r.result === 0) accepted++;
    }
    return accepted;
  }

  /**
   * PARAM_REQUEST_READ (#20) → PARAM_VALUE (#22). Returns null if the parameter does not exist
   * (ArduPilot silently ignores unknown names, so absence is detected by a short timeout).
   */
  async getParam(paramId: string, timeoutMs = 700): Promise<number | null> {
    const id = normaliseParamId(paramId);
    const { sys, comp } = this.target();
    const p = Buffer.alloc(20);
    p.writeInt16LE(-1, 0);
    p[2] = sys;
    p[3] = comp;
    p.write(id, 4, 16, 'ascii');
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = this.waitFor((f) => f.msgid === 22 && f.decodedFields.paramId === id, timeoutMs);
      this.send(20, p, { paramId: id });
      const frame = await reply;
      if (frame) return Number(frame.decodedFields.paramValue);
    }
    return null;
  }

  /** PARAM_SET (#23) → confirmed by the echoed PARAM_VALUE (#22). */
  async setParam(paramId: string, value: number, timeoutMs = 2000): Promise<number> {
    const id = normaliseParamId(paramId);
    if (!Number.isFinite(value)) throw new Error(L(`Invalid value for ${id}.`, `${id} için geçersiz değer.`));
    const { sys, comp } = this.target();
    const p = Buffer.alloc(23);
    p.writeFloatLE(value, 0);
    p[4] = sys;
    p[5] = comp;
    p.write(id, 6, 16, 'ascii');
    p[22] = 9; // MAV_PARAM_TYPE_REAL32 (ArduPilot converts to the parameter's native type)
    for (let attempt = 0; attempt < 3; attempt++) {
      const reply = this.waitFor((f) => f.msgid === 22 && f.decodedFields.paramId === id, timeoutMs);
      this.send(23, p, { paramId: id, paramValue: value });
      const frame = await reply;
      if (frame) {
        const echoed = Number(frame.decodedFields.paramValue);
        if (Math.abs(echoed - value) <= Math.max(1e-4, Math.abs(value) * 1e-4)) return echoed;
        throw new Error(L(`Could not write ${id} = ${value} (the autopilot reported ${echoed}; the value may be out of range).`, `${id} = ${value} yazılamadı (otopilot ${echoed} bildirdi; değer aralık dışında olabilir).`));
      }
    }
    throw new Error(L(`No PARAM_VALUE acknowledgement for ${id} (the parameter may not exist).`, `${id} parametresi için PARAM_VALUE onayı gelmedi (parametre mevcut olmayabilir).`));
  }

  async setMode(modeName: string, timeoutMs = 4000): Promise<void> {
    const table = this.vehicle.isFixedWing ? ARDUPLANE_MODE_IDS : ARDUCOPTER_MODE_IDS;
    const mode = table[modeName.toUpperCase()];
    if (mode === undefined) throw new Error(L(`Unknown flight mode for this vehicle: ${modeName}`, `Bu araç için bilinmeyen uçuş modu: ${modeName}`));
    const ack = await this.command(MAV_CMD.DO_SET_MODE, [1, mode]);
    if (ack.acked && ack.result !== 0) throw new Error(L(`Switch to ${modeName} mode was rejected (${ack.resultName}).`, `${modeName} moduna geçiş reddedildi (${ack.resultName}).`));
    const ok = await this.waitFor((f) => f.msgid === 0 && Number(f.decodedFields.customMode) === mode && f.sysid === this.vehicle.sysid, timeoutMs);
    if (!ok && this.vehicle.customMode !== mode) throw new Error(L(`Could not switch to ${modeName} mode within ${timeoutMs} ms.`, `${modeName} moduna ${timeoutMs} ms içinde geçilemedi.`));
  }

  close(): void {
    this.stopHeartbeat();
    try {
      this.tcp?.destroy();
    } catch {
      /* ignore */
    }
    try {
      this.udp?.close();
    } catch {
      /* ignore */
    }
    this.handleClosed();
  }
}

export function normaliseParamId(raw: string): string {
  const id = String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '')
    .slice(0, 16);
  if (!id) throw new Error(L('Invalid parameter name.', 'Geçersiz parametre adı.'));
  return id;
}
