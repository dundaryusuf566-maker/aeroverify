/**
 * AeroVerify Live Bidirectional External PX4 / ArduPilot SITL UDP Socket Bridge
 *
 * Security hardening:
 *  - Strictly loopback-only (127.0.0.1 / localhost) for both socket bind and remote send
 *  - Port range validated (1024..65535, or 0 for ephemeral loopback self-test)
 *  - At most 1 active session; auto-cleans idle sockets after 10 minutes
 *  - Bounded ring buffers (max 80 frames, max 64 cached params)
 */

import dgram from 'node:dgram';
import { ARDUCOPTER_MODES, DEFAULT_MESSAGE_RATES_HZ, GCS_COMPID, GCS_SYSID, MavlinkLink } from './mavlink_link.ts';
import {
  decodeMavlinkV2Buffer,
  encodeMavlinkV2Frame,
  MAV_COMMANDS,
  MAVLINK_STX_V2,
  type DecodedMavlinkFrame,
  type EncodedMavlinkFrame,
} from './mavlink_protocol.ts';
import { L } from './i18n.ts';

/**
 * - px4 / ardupilot: UDP (14540↔14580 / 14550↔14555)
 * - ardupilot_tcp:   real ArduPilot SITL serial port over TCP (Mission Planner SIMULATION → 5762 / 5763)
 * - loopback_sim:    built-in virtual peer for demos and CI
 */
export type SitlBridgeProfile = 'px4' | 'ardupilot' | 'ardupilot_tcp' | 'loopback_sim';

export interface LiveSitlFrameEntry {
  direction: 'RX' | 'TX';
  timestampIso: string;
  msgid: number;
  msgName: string;
  seq: number;
  sysid: number;
  crcValid: boolean;
  hex: string;
  fields: Record<string, unknown>;
}

export interface LiveSitlTelemetrySnapshot {
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  batteryV: number | null;
  currentA: number | null;
  socPct: number | null;
  gpsFix: number;
  satellites: number;
  altM: number;
  ekfPosVar: number;
  flightMode: string;
}

export interface ExternalSitlBridgeStatus {
  connected: boolean;
  profile: SitlBridgeProfile | null;
  host: string;
  listenPort: number;
  targetPort: number;
  simulatedPeerActive: boolean;
  autopilotDetected: 'PX4' | 'ARDUPILOT' | 'UNKNOWN';
  vehicleSysId: number | null;
  vehicleCompId: number | null;
  startedAtIso: string | null;
  lastRxIso: string | null;
  packetsRx: number;
  packetsTx: number;
  crcErrors: number;
  messageCounts: Record<string, number>;
  liveTelemetry: LiveSitlTelemetrySnapshot;
  paramsCache: Record<string, number>;
  recentFrames: LiveSitlFrameEntry[];
}

export interface ExternalSitlCommandReply {
  sent: boolean;
  ackReceived: boolean;
  rttMs: number;
  statusText: string;
  txFrame: EncodedMavlinkFrame;
  rxFrame: LiveSitlFrameEntry | null;
}

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 min safety auto-close

interface PendingWaiter {
  expectedMsgId: number;
  matchParamId?: string;
  matchCommandId?: number;
  resolve: (entry: LiveSitlFrameEntry) => void;
}

interface ActiveBridgeSession {
  profile: SitlBridgeProfile;
  host: string;
  listenPort: number;
  targetPort: number;
  socket: dgram.Socket | null;
  link: MavlinkLink | null;
  peerSocket: dgram.Socket | null;
  peerTimer: NodeJS.Timeout | null;
  idleTimer: NodeJS.Timeout;
  txSeq: number;
  startedAtIso: string;
  lastRxIso: string | null;
  autopilotDetected: 'PX4' | 'ARDUPILOT' | 'UNKNOWN';
  vehicleSysId: number | null;
  vehicleCompId: number | null;
  packetsRx: number;
  packetsTx: number;
  crcErrors: number;
  messageCounts: Record<string, number>;
  liveTelemetry: LiveSitlTelemetrySnapshot;
  paramsCache: Record<string, number>;
  recentFrames: LiveSitlFrameEntry[];
  waiters: PendingWaiter[];
}

let activeSession: ActiveBridgeSession | null = null;

function defaultLiveTelemetry(): LiveSitlTelemetrySnapshot {
  return {
    rollDeg: 0,
    pitchDeg: 0,
    yawDeg: 0,
    batteryV: null,
    currentA: null,
    socPct: null,
    gpsFix: 0,
    satellites: 0,
    altM: 0,
    ekfPosVar: 0,
    flightMode: 'DISCONNECTED',
  };
}

function validateLoopbackHost(rawHost?: string): string {
  const h = String(rawHost ?? '127.0.0.1').trim().toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(h)) {
    throw new Error(L('Security policy: the external SITL UDP bridge only allows local loopback (127.0.0.1 / localhost).', 'Güvenlik politikası: Harici SITL UDP köprüsü yalnızca yerel loopback (127.0.0.1 / localhost) adresine izin verir.'));
  }
  return '127.0.0.1';
}

function validatePort(rawPort: unknown, allowZero = false): number {
  const p = Math.round(Number(rawPort));
  if (!Number.isFinite(p)) throw new Error(L('Invalid UDP port number.', 'Geçersiz UDP port numarası.'));
  if (allowZero && p === 0) return 0;
  if (p < 1024 || p > 65535) {
    throw new Error(L('The UDP port must be between 1024 and 65535.', 'UDP portu 1024 ile 65535 arasında olmalıdır.'));
  }
  return p;
}

function pushFrame(session: ActiveBridgeSession, entry: LiveSitlFrameEntry): void {
  session.recentFrames.unshift(entry);
  if (session.recentFrames.length > 80) {
    session.recentFrames.length = 80;
  }
}

function refreshIdleTimer(session: ActiveBridgeSession): void {
  clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => {
    if (activeSession === session) {
      disconnectExternalSitlBridge();
    }
  }, IDLE_TIMEOUT_MS);
  session.idleTimer.unref();
}

function handleIncomingDatagram(session: ActiveBridgeSession, msg: Buffer, rinfo: dgram.RemoteInfo): void {
  if (msg.length < 12 || msg[0] !== MAVLINK_STX_V2) return;
  const decoded = decodeMavlinkV2Buffer(msg);
  if (!decoded.valid) return;
  // Auto-learn external SITL reply port if targetPort wasn't pinned or peer replied from another loopback port
  if (rinfo.address === '127.0.0.1' && rinfo.port >= 1024 && session.profile !== 'loopback_sim') {
    session.targetPort = rinfo.port;
  }
  handleDecodedFrame(session, decoded, msg);
}

function handleDecodedFrame(session: ActiveBridgeSession, decoded: DecodedMavlinkFrame, msg: Buffer): void {
  // Ignore other ground stations' heartbeats (e.g. Mission Planner on the same SITL)
  if (decoded.msgid === 0 && Number(decoded.decodedFields.autopilotId) === 8) return;
  refreshIdleTimer(session);
  session.packetsRx++;
  session.lastRxIso = new Date().toISOString();
  if (!decoded.crcValid) session.crcErrors++;

  session.vehicleSysId = decoded.sysid;
  session.vehicleCompId = decoded.compid;
  session.messageCounts[decoded.msgName] = (session.messageCounts[decoded.msgName] ?? 0) + 1;

  const f = decoded.decodedFields;
  if (decoded.msgid === 0) {
    // HEARTBEAT: payload[5] = autopilot (3 = ARDUPILOTMEGA, 12 = PX4)
    const autopilotId = decoded.payload.length >= 6 ? decoded.payload[5] : 0;
    if (autopilotId === 12) session.autopilotDetected = 'PX4';
    else if (autopilotId === 3) session.autopilotDetected = 'ARDUPILOT';
    const customMode = Number(f.customMode ?? 0);
    const armedTag = f.armed ? ' · ARMED' : '';
    session.liveTelemetry.flightMode =
      session.autopilotDetected === 'ARDUPILOT'
        ? `${ARDUCOPTER_MODES[customMode] ?? `MODE_${customMode}`}${armedTag}`
        : session.autopilotDetected === 'PX4'
          ? `PX4 custom ${customMode}${armedTag}`
          : 'LIVE_SITL';
    f.autopilot = session.autopilotDetected;
  } else if (decoded.msgid === 1) {
    if (typeof f.voltageV === 'number') session.liveTelemetry.batteryV = f.voltageV;
    if (typeof f.currentA === 'number') session.liveTelemetry.currentA = f.currentA;
    if (typeof f.socPct === 'number') session.liveTelemetry.socPct = f.socPct;
  } else if (decoded.msgid === 22 && typeof f.paramId === 'string' && typeof f.paramValue === 'number') {
    if (Object.keys(session.paramsCache).length < 64 || f.paramId in session.paramsCache) {
      session.paramsCache[f.paramId] = f.paramValue;
    }
  } else if (decoded.msgid === 24) {
    if (typeof f.fixType === 'number') session.liveTelemetry.gpsFix = f.fixType;
    if (typeof f.satellites === 'number') session.liveTelemetry.satellites = f.satellites;
    if (typeof f.altM === 'number' && !session.messageCounts.GLOBAL_POSITION_INT) session.liveTelemetry.altM = f.altM;
  } else if (decoded.msgid === 30) {
    if (typeof f.rollDeg === 'number') session.liveTelemetry.rollDeg = f.rollDeg;
    if (typeof f.pitchDeg === 'number') session.liveTelemetry.pitchDeg = f.pitchDeg;
    if (typeof f.yawDeg === 'number') session.liveTelemetry.yawDeg = f.yawDeg;
  } else if (decoded.msgid === 193) {
    if (typeof f.posVar === 'number') session.liveTelemetry.ekfPosVar = f.posVar;
  } else if (decoded.msgid === 33) {
    // GLOBAL_POSITION_INT: relative altitude is what operators expect to see
    if (typeof f.relAltM === 'number') session.liveTelemetry.altM = f.relAltM;
  }

  const entry: LiveSitlFrameEntry = {
    direction: 'RX',
    timestampIso: session.lastRxIso,
    msgid: decoded.msgid,
    msgName: decoded.msgName,
    seq: decoded.seq,
    sysid: decoded.sysid,
    crcValid: decoded.crcValid,
    hex: msg.toString('hex').toUpperCase(),
    fields: f,
  };
  pushFrame(session, entry);

  // Resolve matching pending command waiters
  for (let i = session.waiters.length - 1; i >= 0; i--) {
    const w = session.waiters[i];
    if (w.expectedMsgId !== decoded.msgid) continue;
    if (w.matchParamId && String(f.paramId ?? '') !== w.matchParamId) continue;
    if (w.matchCommandId !== undefined && Number(f.command ?? -1) !== w.matchCommandId) continue;
    session.waiters.splice(i, 1);
    w.resolve(entry);
  }
}

/**
 * Spawns a real loopback UDP MAVLink v2 virtual PX4/ArduPilot SITL peer
 * so operators and CI tests can exercise the exact live OS UDP socket pipeline without external binaries.
 */
async function attachLoopbackSitlPeer(
  targetClientPort: number,
  emulateAutopilot: 'PX4' | 'ARDUPILOT'
): Promise<{ peerSocket: dgram.Socket; peerPort: number; peerTimer: NodeJS.Timeout }> {
  const peerSocket = dgram.createSocket('udp4');
  const peerParams: Record<string, number> = {
    MC_ROLL_P: 6.5,
    MC_PITCH_P: 6.5,
    ATC_RAT_RLL_D: 0.015,
    BATT_LOW_VOLT: 13.5,
    FENCE_ENABLE: 1,
    FENCE_RADIUS: 46,
  };
  let peerSeq = 1;
  let tick = 0;

  const peerPort = await new Promise<number>((resolve, reject) => {
    peerSocket.once('error', reject);
    peerSocket.bind(0, '127.0.0.1', () => {
      resolve(peerSocket.address().port);
    });
  });

  const sendToClient = (frame: EncodedMavlinkFrame) => {
    const raw = Buffer.from(frame.hex, 'hex');
    peerSocket.send(raw, targetClientPort, '127.0.0.1');
  };

  peerSocket.on('message', (msg) => {
    const decoded = decodeMavlinkV2Buffer(msg);
    if (!decoded.valid || !decoded.crcValid) return;

    if (decoded.msgid === 23) {
      // PARAM_SET -> update & reply PARAM_VALUE (#22)
      const paramId = String(decoded.decodedFields.paramId ?? 'MC_ROLL_P').slice(0, 16);
      const paramValue = Number(decoded.decodedFields.paramValue ?? 0);
      peerParams[paramId] = paramValue;
      const keys = Object.keys(peerParams);
      const pVal = Buffer.alloc(25);
      pVal.writeFloatLE(paramValue, 0);
      pVal.writeUInt16LE(keys.length, 4);
      pVal.writeUInt16LE(Math.max(0, keys.indexOf(paramId)), 6);
      pVal.write(paramId, 8, 16, 'ascii');
      pVal[24] = 9;
      sendToClient(
        encodeMavlinkV2Frame({
          seq: peerSeq++,
          sysid: 1,
          compid: 1,
          msgid: 22,
          payload: pVal,
          fields: { paramId, paramValue },
        })
      );
    } else if (decoded.msgid === 21) {
      // PARAM_REQUEST_LIST -> stream cached params as PARAM_VALUE (#22)
      const entries = Object.entries(peerParams);
      entries.forEach(([pid, val], idx) => {
        const pVal = Buffer.alloc(25);
        pVal.writeFloatLE(val, 0);
        pVal.writeUInt16LE(entries.length, 4);
        pVal.writeUInt16LE(idx, 6);
        pVal.write(pid, 8, 16, 'ascii');
        pVal[24] = 9;
        sendToClient(
          encodeMavlinkV2Frame({
            seq: peerSeq++,
            sysid: 1,
            compid: 1,
            msgid: 22,
            payload: pVal,
            fields: { paramId: pid, paramValue: val },
          })
        );
      });
    } else if (decoded.msgid === 76) {
      // COMMAND_LONG -> reply COMMAND_ACK (#77)
      const cmdId = Number(decoded.decodedFields.command ?? 20);
      const ack = Buffer.alloc(3);
      ack.writeUInt16LE(cmdId, 0);
      ack[2] = 0; // MAV_RESULT_ACCEPTED
      sendToClient(
        encodeMavlinkV2Frame({
          seq: peerSeq++,
          sysid: 1,
          compid: 1,
          msgid: 77,
          payload: ack,
          fields: { command: cmdId, result: 0 },
        })
      );
    }
  });

  const emitTelemetryBurst = () => {
    tick++;
    const phase = tick * 0.35;

    // 1. HEARTBEAT (#0)
    const hb = Buffer.alloc(9);
    hb.writeUInt32LE(0, 0);
    hb[4] = 2; // MAV_TYPE_QUADROTOR
    hb[5] = emulateAutopilot === 'PX4' ? 12 : 3; // MAV_AUTOPILOT_PX4 or ARDUPILOTMEGA
    hb[6] = 0x81; // base_mode
    hb[7] = 4; // MAV_STATE_ACTIVE
    hb[8] = 3; // mavlink_version
    sendToClient(encodeMavlinkV2Frame({ seq: peerSeq++, sysid: 1, compid: 1, msgid: 0, payload: hb }));

    // 2. ATTITUDE (#30)
    const att = Buffer.alloc(28);
    att.writeUInt32LE(tick * 250, 0);
    att.writeFloatLE((Math.sin(phase) * 4.2 * Math.PI) / 180, 4);
    att.writeFloatLE((Math.cos(phase * 0.8) * 3.1 * Math.PI) / 180, 8);
    att.writeFloatLE(((tick * 2) % 360) * (Math.PI / 180), 12);
    sendToClient(encodeMavlinkV2Frame({ seq: peerSeq++, sysid: 1, compid: 1, msgid: 30, payload: att }));

    // 3. SYS_STATUS (#1)
    const sys = Buffer.alloc(31);
    const battMv = Math.round((15.35 - Math.min(0.4, tick * 0.004)) * 1000);
    sys.writeUInt16LE(battMv, 14);
    sys.writeInt16LE(Math.round((19.5 + Math.sin(phase) * 2.1) * 100), 16);
    sys.writeInt8(Math.max(45, 86 - Math.floor(tick / 12)), 30);
    sendToClient(encodeMavlinkV2Frame({ seq: peerSeq++, sysid: 1, compid: 1, msgid: 1, payload: sys }));

    // 4. GPS_RAW_INT (#24)
    const gps = Buffer.alloc(30);
    gps.writeInt32LE(Math.round((20.0 + Math.sin(phase * 0.5) * 0.4) * 1000), 16);
    gps[28] = 3; // 3D fix
    gps[29] = 14; // 14 sats
    sendToClient(encodeMavlinkV2Frame({ seq: peerSeq++, sysid: 1, compid: 1, msgid: 24, payload: gps }));

    // 5. EKF_STATUS_REPORT (#193)
    const ekf = Buffer.alloc(22);
    ekf.writeFloatLE(0.11, 0);
    ekf.writeFloatLE(Number((0.14 + Math.abs(Math.sin(phase)) * 0.06).toFixed(3)), 4);
    ekf.writeUInt16LE(0x01ff, 20);
    sendToClient(encodeMavlinkV2Frame({ seq: peerSeq++, sysid: 1, compid: 1, msgid: 193, payload: ekf }));
  };

  // Emit immediately so first status poll sees live data right away, then every 300 ms
  emitTelemetryBurst();
  const peerTimer = setInterval(emitTelemetryBurst, 300);
  peerTimer.unref();

  return { peerSocket, peerPort, peerTimer };
}

export async function connectExternalSitlBridge(options: {
  profile?: SitlBridgeProfile;
  host?: string;
  listenPort?: number;
  targetPort?: number;
  emulateAutopilot?: 'PX4' | 'ARDUPILOT';
}): Promise<ExternalSitlBridgeStatus> {
  // Cleanly close any existing session first
  disconnectExternalSitlBridge();

  const host = validateLoopbackHost(options.host);
  const profile: SitlBridgeProfile =
    options.profile === 'px4' ||
    options.profile === 'ardupilot' ||
    options.profile === 'ardupilot_tcp' ||
    options.profile === 'loopback_sim'
      ? options.profile
      : 'px4';

  if (profile === 'ardupilot_tcp') {
    return connectArduPilotTcp(host, options.targetPort !== undefined ? validatePort(options.targetPort) : 5762);
  }

  const defaultListen = profile === 'px4' ? 14540 : profile === 'ardupilot' ? 14550 : 0;
  const defaultTarget = profile === 'px4' ? 14580 : profile === 'ardupilot' ? 14555 : 0;

  const listenPortReq =
    options.listenPort !== undefined ? validatePort(options.listenPort, profile === 'loopback_sim') : defaultListen;
  const targetPortReq =
    options.targetPort !== undefined ? validatePort(options.targetPort, profile === 'loopback_sim') : defaultTarget;

  const socket = dgram.createSocket('udp4');
  let boundPort = listenPortReq;

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(listenPortReq, host, () => {
        boundPort = socket.address().port;
        resolve();
      });
    });
  } catch (err) {
    socket.close();
    throw new Error(
      L(`Could not bind UDP port ${listenPortReq}: ${err instanceof Error ? err.message : L('The port may be in use.', 'Port kullanımda olabilir.')}`, `UDP port ${listenPortReq} bağlanamadı: ${err instanceof Error ? err.message : L('The port may be in use.', 'Port kullanımda olabilir.')}`)
    );
  }

  let peerSocket: dgram.Socket | null = null;
  let peerTimer: NodeJS.Timeout | null = null;
  let finalTargetPort = targetPortReq;

  if (profile === 'loopback_sim') {
    const peer = await attachLoopbackSitlPeer(boundPort, options.emulateAutopilot ?? 'PX4');
    peerSocket = peer.peerSocket;
    peerTimer = peer.peerTimer;
    finalTargetPort = peer.peerPort;
  }

  const session: ActiveBridgeSession = {
    profile,
    host,
    listenPort: boundPort,
    targetPort: finalTargetPort,
    socket,
    link: null,
    peerSocket,
    peerTimer,
    idleTimer: setTimeout(() => {
      if (activeSession === session) disconnectExternalSitlBridge();
    }, IDLE_TIMEOUT_MS),
    txSeq: 1,
    startedAtIso: new Date().toISOString(),
    lastRxIso: null,
    autopilotDetected: 'UNKNOWN',
    vehicleSysId: null,
    vehicleCompId: null,
    packetsRx: 0,
    packetsTx: 0,
    crcErrors: 0,
    messageCounts: {},
    liveTelemetry: {
      ...defaultLiveTelemetry(),
      flightMode: profile === 'px4' ? 'WAITING_PX4_UDP' : profile === 'ardupilot' ? 'WAITING_ARDUPILOT_UDP' : 'CONNECTING',
    },
    paramsCache: {},
    recentFrames: [],
    waiters: [],
  };
  session.idleTimer.unref();

  socket.on('message', (msg, rinfo) => handleIncomingDatagram(session, msg, rinfo));
  socket.on('error', () => {
    // Non-fatal socket error guard; status reflects active state
  });

  activeSession = session;

  // Give loopback peer 80ms to deliver initial HEARTBEAT + ATTITUDE burst
  if (profile === 'loopback_sim') {
    await new Promise((r) => setTimeout(r, 80));
  }

  return getExternalSitlBridgeStatus();
}

function newSessionShell(profile: SitlBridgeProfile, host: string, listenPort: number, targetPort: number): ActiveBridgeSession {
  const session: ActiveBridgeSession = {
    profile,
    host,
    listenPort,
    targetPort,
    socket: null,
    link: null,
    peerSocket: null,
    peerTimer: null,
    idleTimer: setTimeout(() => {
      if (activeSession === session) disconnectExternalSitlBridge();
    }, IDLE_TIMEOUT_MS),
    txSeq: 1,
    startedAtIso: new Date().toISOString(),
    lastRxIso: null,
    autopilotDetected: 'UNKNOWN',
    vehicleSysId: null,
    vehicleCompId: null,
    packetsRx: 0,
    packetsTx: 0,
    crcErrors: 0,
    messageCounts: {},
    liveTelemetry: { ...defaultLiveTelemetry(), flightMode: 'WAITING_ARDUPILOT_TCP' },
    paramsCache: {},
    recentFrames: [],
    waiters: [],
  };
  session.idleTimer.unref();
  return session;
}

/**
 * Connects to a real ArduPilot SITL serial port over TCP (Mission Planner SIMULATION opens
 * 5760 for itself plus 5762 / 5763 for additional clients), announces itself with a GCS
 * heartbeat and requests the telemetry streams the operator console shows.
 */
async function connectArduPilotTcp(host: string, port: number): Promise<ExternalSitlBridgeStatus> {
  const link = await MavlinkLink.open({ transport: 'tcp', host, port });
  const session = newSessionShell('ardupilot_tcp', host, 0, port);
  session.link = link;
  link.on('frame', (frame: DecodedMavlinkFrame) => {
    if (activeSession === session) handleDecodedFrame(session, frame, frame.raw ?? Buffer.alloc(0));
  });
  link.on('close', () => {
    if (activeSession === session) {
      session.liveTelemetry.flightMode = 'LINK_LOST';
    }
  });
  activeSession = session;
  try {
    await link.waitForHeartbeat(6000);
    link.startHeartbeat();
    await link.setMessageRates(DEFAULT_MESSAGE_RATES_HZ);
  } catch (err) {
    disconnectExternalSitlBridge();
    throw err;
  }
  return getExternalSitlBridgeStatus();
}

export function disconnectExternalSitlBridge(): ExternalSitlBridgeStatus {
  if (activeSession) {
    const s = activeSession;
    activeSession = null;
    clearTimeout(s.idleTimer);
    if (s.peerTimer) clearInterval(s.peerTimer);
    try {
      s.socket?.close();
    } catch {
      // ignore already-closed socket
    }
    s.link?.close();
    if (s.peerSocket) {
      try {
        s.peerSocket.close();
      } catch {
        // ignore
      }
    }
  }
  return getExternalSitlBridgeStatus();
}

export function getExternalSitlBridgeStatus(): ExternalSitlBridgeStatus {
  if (!activeSession) {
    return {
      connected: false,
      profile: null,
      host: '127.0.0.1',
      listenPort: 14540,
      targetPort: 14580,
      simulatedPeerActive: false,
      autopilotDetected: 'UNKNOWN',
      vehicleSysId: null,
      vehicleCompId: null,
      startedAtIso: null,
      lastRxIso: null,
      packetsRx: 0,
      packetsTx: 0,
      crcErrors: 0,
      messageCounts: {},
      liveTelemetry: defaultLiveTelemetry(),
      paramsCache: {},
      recentFrames: [],
    };
  }
  const s = activeSession;
  return {
    connected: true,
    profile: s.profile,
    host: s.host,
    listenPort: s.listenPort,
    targetPort: s.targetPort,
    simulatedPeerActive: Boolean(s.peerSocket),
    autopilotDetected: s.autopilotDetected,
    vehicleSysId: s.vehicleSysId,
    vehicleCompId: s.vehicleCompId,
    startedAtIso: s.startedAtIso,
    lastRxIso: s.lastRxIso,
    packetsRx: s.packetsRx,
    packetsTx: s.packetsTx,
    crcErrors: s.crcErrors,
    messageCounts: { ...s.messageCounts },
    liveTelemetry: { ...s.liveTelemetry },
    paramsCache: { ...s.paramsCache },
    recentFrames: s.recentFrames.slice(0, 24),
  };
}

export async function sendExternalSitlCommand(input: {
  action?: 'PARAM_SET' | 'COMMAND_LONG' | 'PARAM_REQUEST_LIST';
  paramId?: string;
  paramValue?: number;
  commandName?: string;
  param1?: number;
  timeoutMs?: number;
}): Promise<ExternalSitlCommandReply> {
  if (!activeSession) {
    throw new Error(L('No active external SITL session. Connect the bridge first.', 'Aktif harici SITL oturumu yok. Önce köprüyü bağlayın.'));
  }
  const session = activeSession;
  refreshIdleTimer(session);

  const action = String(input.action ?? 'PARAM_SET').toUpperCase();
  const targetSys = session.vehicleSysId ?? 1;
  const targetComp = session.vehicleCompId ?? 1;
  const timeoutMs = Math.max(200, Math.min(2000, Math.round(Number(input.timeoutMs ?? 800) || 800)));

  let txFrame: EncodedMavlinkFrame;
  let expectedMsgId = 22;
  let matchParamId: string | undefined;
  let matchCommandId: number | undefined;

  if (action === 'COMMAND_LONG') {
    const cmdName = String(input.commandName ?? 'MAV_CMD_NAV_RETURN_TO_LAUNCH').toUpperCase();
    const cmdDef = MAV_COMMANDS[cmdName] ?? MAV_COMMANDS.MAV_CMD_NAV_RETURN_TO_LAUNCH;
    const p1 = Number.isFinite(Number(input.param1)) ? Number(input.param1) : 0;
    const payload = Buffer.alloc(33);
    payload.writeFloatLE(p1, 0);
    payload.writeUInt16LE(cmdDef.id, 28);
    payload[30] = targetSys;
    payload[31] = targetComp;
    payload[32] = 0;

    txFrame = encodeMavlinkV2Frame({
      seq: session.txSeq++,
      sysid: GCS_SYSID,
      compid: GCS_COMPID,
      msgid: 76,
      payload,
      fields: { commandName: cmdName, commandId: cmdDef.id, param1: p1 },
    });
    expectedMsgId = 77; // COMMAND_ACK
    matchCommandId = cmdDef.id;
  } else if (action === 'PARAM_REQUEST_LIST') {
    const payload = Buffer.alloc(2);
    payload[0] = targetSys;
    payload[1] = targetComp;
    txFrame = encodeMavlinkV2Frame({
      seq: session.txSeq++,
      sysid: GCS_SYSID,
      compid: GCS_COMPID,
      msgid: 21,
      payload,
      fields: { targetSystem: targetSys, targetComponent: targetComp },
    });
    expectedMsgId = 22; // PARAM_VALUE
  } else {
    const rawPid = String(input.paramId ?? 'MC_ROLL_P')
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '')
      .slice(0, 16);
    const paramId = rawPid || 'MC_ROLL_P';
    const paramValue = Number.isFinite(Number(input.paramValue)) ? Number(input.paramValue) : 6.0;
    const payload = Buffer.alloc(23);
    payload.writeFloatLE(paramValue, 0);
    payload[4] = targetSys;
    payload[5] = targetComp;
    payload.write(paramId, 6, 16, 'ascii');
    payload[22] = 9; // REAL32

    txFrame = encodeMavlinkV2Frame({
      seq: session.txSeq++,
      sysid: GCS_SYSID,
      compid: GCS_COMPID,
      msgid: 23,
      payload,
      fields: { paramId, paramValue },
    });
    expectedMsgId = 22; // PARAM_VALUE
    matchParamId = paramId;
  }

  const started = Date.now();
  const waitPromise = new Promise<LiveSitlFrameEntry | null>((resolve) => {
    const waiter: PendingWaiter = {
      expectedMsgId,
      matchParamId,
      matchCommandId,
      resolve: (entry) => {
        clearTimeout(t);
        resolve(entry);
      },
    };
    const t = setTimeout(() => {
      const idx = session.waiters.indexOf(waiter);
      if (idx >= 0) session.waiters.splice(idx, 1);
      resolve(null);
    }, timeoutMs);
    session.waiters.push(waiter);
  });

  const rawBuf = Buffer.from(txFrame.hex, 'hex');
  if (session.link) {
    // TCP link re-encodes with its own sequence counter; payload & ids are identical
    txFrame = session.link.send(txFrame.msgid, Buffer.from(txFrame.hex, 'hex').subarray(10, 10 + parseInt(txFrame.hex.slice(2, 4), 16)), txFrame.fields);
  } else if (session.socket) {
    const udp = session.socket;
    await new Promise<void>((resolve, reject) => {
      udp.send(rawBuf, session.targetPort, session.host, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  session.packetsTx++;
  pushFrame(session, {
    direction: 'TX',
    timestampIso: new Date().toISOString(),
    msgid: txFrame.msgid,
    msgName: txFrame.msgName,
    seq: txFrame.seq,
    sysid: txFrame.sysid,
    crcValid: true,
    hex: txFrame.hex,
    fields: txFrame.fields,
  });

  const rxFrame = await waitPromise;
  const rttMs = Date.now() - started;

  return {
    sent: true,
    ackReceived: Boolean(rxFrame),
    rttMs,
    statusText: rxFrame
      ? L(`${txFrame.msgName} → ${rxFrame.msgName} verified over the live MAVLink link (${rttMs} ms).`, `${txFrame.msgName} → ${rxFrame.msgName} canlı MAVLink bağlantısı üzerinden doğrulandı (${rttMs} ms).`)
      : L(`Sent ${txFrame.msgName} (${session.host}:${session.targetPort}); no reply from the remote SITL within ${timeoutMs} ms.`, `${txFrame.msgName} (${session.host}:${session.targetPort}) gönderildi; ${timeoutMs} ms içinde uzak SITL yanıtı gelmedi.`),
    txFrame,
    rxFrame,
  };
}
