/**
 * Tests for the real-autopilot MAVLink link and the ArduCopter flight-test helpers.
 *
 * Wire fixtures were generated with pymavlink (the MAVLink reference implementation),
 * so these tests check AeroVerify against an independent codec, not against itself.
 * A fake ArduPilot TCP peer exercises the full request/ack logic without SITL.
 * Set AEROVERIFY_SITL_TCP_PORT=5762 to additionally fly a real ArduCopter SITL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { decodeMavlinkV2Buffer, encodeMavlinkV2Frame } from './mavlink_protocol.ts';
import { ARDUCOPTER_MODES, MavlinkLink, MavlinkStreamParser, assertLoopbackHost } from './mavlink_link.ts';
import {
  alternateParams,
  filterTunableParams,
  parseArduPilotParamText,
  runArduPilotFlightTest,
} from './ardupilot_flight_test.ts';

const PYMAVLINK_FIXTURES = {
  heartbeat_armed_guided: 'FD090000000101000000040000000203890403DBB3',
  global_position: 'FD1C000000010121000040E201009EFEEBEACCCEE85850100900102700009600ECFFFBFFE48962B9',
  param_value: 'FD190000000101160000713D0A3E9D05FFFF4154435F5241545F524C4C5F5000000009A7B4',
  command_ack: 'FD0200000001014D00009001A058',
  statustext: 'FD1C0000000101FD00000641726D3A204E65656420506F736974696F6E20457374696D617465D862',
  servo: 'FD0C0000000101240000E8030000DC05E605D205DC05FF43',
  mission_item_int: 'FD25000000FFBF490000000000000000000000000000000000008866711890C845110000A041010010000101030101DD2B',
  v1_heartbeat: 'FE0900010100000000000203000403D014',
  sim_state: 'FD5C00000001016C00000000803F000000000000000000000000CDCCCC3DCDCC4CBE9A99993E0000000000000000CDCC1CC10000000000000000000000000BA0A8CD9ED1B14E0020164400000000000000000000C03F000020C00000803E9EFEEBEACCCEE858A321',
};
const hex = (h: string) => Buffer.from(h, 'hex');

test('decoder matches pymavlink: CRC, payload truncation and field values', () => {
  const hb = decodeMavlinkV2Buffer(hex(PYMAVLINK_FIXTURES.heartbeat_armed_guided));
  assert.equal(hb.crcValid, true);
  assert.equal(hb.decodedFields.armed, true);
  assert.equal(ARDUCOPTER_MODES[hb.decodedFields.customMode as number], 'GUIDED');
  assert.equal(hb.decodedFields.autopilotId, 3);

  const gp = decodeMavlinkV2Buffer(hex(PYMAVLINK_FIXTURES.global_position));
  assert.equal(gp.crcValid, true);
  assert.equal(gp.decodedFields.relAltM, 10);
  assert.ok(Math.abs((gp.decodedFields.latDeg as number) + 35.363261) < 1e-7);
  assert.equal(gp.decodedFields.vxMps, 1.5);
  assert.equal(gp.decodedFields.headingDeg, 353);

  const pv = decodeMavlinkV2Buffer(hex(PYMAVLINK_FIXTURES.param_value));
  assert.equal(pv.crcValid, true);
  assert.equal(pv.decodedFields.paramId, 'ATC_RAT_RLL_P');
  assert.equal(pv.decodedFields.paramValue, 0.135);

  // MAVLink 2 trims trailing zero bytes: COMMAND_ACK arrives with only 2 payload bytes
  const ack = decodeMavlinkV2Buffer(hex(PYMAVLINK_FIXTURES.command_ack));
  assert.equal(ack.payloadLen, 2);
  assert.equal(ack.crcValid, true);
  assert.deepEqual([ack.decodedFields.command, ack.decodedFields.result], [400, 0]);

  const servo = decodeMavlinkV2Buffer(hex(PYMAVLINK_FIXTURES.servo));
  assert.deepEqual((servo.decodedFields.servoPwm as number[]).slice(0, 4), [1500, 1510, 1490, 1500]);

  // SIM_STATE: SITL ground truth; ArduPilot scales the float lat/lon by 1e7, the int fields are authoritative
  const truth = decodeMavlinkV2Buffer(hex(PYMAVLINK_FIXTURES.sim_state));
  assert.equal(truth.crcValid, true);
  assert.ok(Math.abs((truth.decodedFields.latDeg as number) + 35.363261) < 1e-7);
  assert.equal(truth.decodedFields.altMslM, 600.5);
  assert.deepEqual([truth.decodedFields.vnMps, truth.decodedFields.veMps], [1.5, -2.5]);
  assert.ok(Math.abs((truth.decodedFields.pitchDeg as number) + 11.46) < 0.01);

  const st = decodeMavlinkV2Buffer(hex(PYMAVLINK_FIXTURES.statustext));
  assert.equal(st.decodedFields.text, 'Arm: Need Position Estimate');
});

test('MISSION_ITEM_INT uses the official message id #73 and CRC_EXTRA 38 (byte-identical to pymavlink)', () => {
  const ref = hex(PYMAVLINK_FIXTURES.mission_item_int);
  const decoded = decodeMavlinkV2Buffer(ref);
  assert.equal(decoded.msgid, 73);
  assert.equal(decoded.msgName, 'MISSION_ITEM_INT');
  assert.equal(decoded.crcValid, true);
  const ours = encodeMavlinkV2Frame({ seq: 0, sysid: 255, compid: 191, msgid: 73, payload: decoded.payload });
  assert.equal(ours.hex.toUpperCase(), PYMAVLINK_FIXTURES.mission_item_int);
});

test('stream parser handles split chunks, garbage, v1 frames and CRC corruption', () => {
  const parser = new MavlinkStreamParser();
  const stream = Buffer.concat([
    Buffer.from([0x00, 0x13, 0x37]), // garbage
    hex(PYMAVLINK_FIXTURES.heartbeat_armed_guided),
    hex(PYMAVLINK_FIXTURES.v1_heartbeat), // MAVLink v1: skipped
    hex(PYMAVLINK_FIXTURES.global_position),
    hex(PYMAVLINK_FIXTURES.command_ack),
  ]);
  const corrupted = Buffer.from(hex(PYMAVLINK_FIXTURES.param_value));
  corrupted[15] ^= 0xff; // flip a payload byte → CRC mismatch

  const frames = [];
  for (let i = 0; i < stream.length; i += 5) frames.push(...parser.push(stream.subarray(i, i + 5)));
  frames.push(...parser.push(corrupted));
  frames.push(...parser.push(hex(PYMAVLINK_FIXTURES.statustext)));

  assert.deepEqual(
    frames.map((f) => f.msgName),
    ['HEARTBEAT', 'GLOBAL_POSITION_INT', 'COMMAND_ACK', 'STATUSTEXT']
  );
  assert.equal(parser.stats.v1Frames, 1);
  assert.ok(parser.stats.crcErrors >= 1);
  assert.ok(frames.every((f) => f.raw && f.raw.length >= 12));
});

test('param helpers: whitelist, .param parsing and ArduPilot 4.7+ renames with unit scaling', () => {
  const parsed = parseArduPilotParamText('# comment\nATC_RAT_RLL_P,0.15\nANGLE_MAX 2800\nFRAME_CLASS,1\nbad line\nPSC_POSZ_P,1.6\n');
  assert.deepEqual(parsed, { ATC_RAT_RLL_P: 0.15, ANGLE_MAX: 2800, FRAME_CLASS: 1, PSC_POSZ_P: 1.6 });
  const { accepted, rejected } = filterTunableParams({ ...parsed, ARMING_CHECK: 0, ATC_RAT_PIT_D: Number.NaN });
  assert.deepEqual(Object.keys(accepted).sort(), ['ANGLE_MAX', 'ATC_RAT_RLL_P', 'PSC_POSZ_P']);
  assert.ok(rejected.includes('FRAME_CLASS') && rejected.includes('ARMING_CHECK') && rejected.includes('ATC_RAT_PIT_D'));

  assert.deepEqual(alternateParams('PSC_POSZ_P'), [{ to: 'PSC_D_POS_P', scale: 1 }]);
  assert.deepEqual(alternateParams('PSC_D_POS_P'), [{ to: 'PSC_POSZ_P', scale: 1 }]);
  assert.deepEqual(alternateParams('ANGLE_MAX'), [{ to: 'ATC_ANGLE_MAX', scale: 0.01 }]);
  assert.equal(alternateParams('WPNAV_SPEED')[0].to, 'WP_SPD');
  assert.equal(alternateParams('ATC_ANGLE_MAX')[0].scale, 100);
  assert.deepEqual(alternateParams('ATC_RAT_RLL_P'), []);
});

test('MavlinkLink refuses non-loopback hosts', () => {
  assert.throws(() => assertLoopbackHost('192.168.1.10'), /loopback/);
  assert.equal(assertLoopbackHost('localhost'), '127.0.0.1');
});

// ---------------------------------------------------------------------------
// Fake ArduCopter over TCP: heartbeat + PARAM_* + COMMAND_LONG handling
// ---------------------------------------------------------------------------
function startFakeArduCopter(opts: { armed?: boolean; mavType?: number; realHardware?: boolean } = {}) {
  const params: Record<string, number> = { ATC_RAT_RLL_P: 0.135, PSC_D_POS_P: 1, ATC_ANGLE_MAX: 30 };
  if (!opts.realHardware) params.SIM_SPEEDUP = 1; // every SITL build exposes SIM_* parameters
  let customMode = 0;
  let seq = 0;
  const server = net.createServer((sock) => {
    const parser = new MavlinkStreamParser();
    const send = (msgid: number, payload: Buffer) => {
      const f = encodeMavlinkV2Frame({ seq: seq++ & 0xff, sysid: 1, compid: 1, msgid, payload });
      if (!sock.destroyed) sock.write(Buffer.from(f.hex, 'hex'));
    };
    const heartbeat = () => {
      const p = Buffer.alloc(9);
      p.writeUInt32LE(customMode, 0);
      p[4] = opts.mavType ?? 2;
      p[5] = 3;
      p[6] = opts.armed ? 0x81 : 0x01;
      p[7] = 3;
      p[8] = 3;
      send(0, p);
    };
    const paramValue = (id: string) => {
      const p = Buffer.alloc(25);
      p.writeFloatLE(params[id], 0);
      p.writeUInt16LE(Object.keys(params).length, 4);
      p.writeUInt16LE(65535, 6);
      p.write(id, 8, 16, 'ascii');
      p[24] = 9;
      send(22, p);
    };
    heartbeat();
    const timer = setInterval(heartbeat, 100);
    sock.on('close', () => clearInterval(timer));
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      for (const f of parser.push(chunk)) {
        if (f.msgid === 20) {
          const id = f.payload.subarray(4, 20).toString('ascii').replace(/\0+$/, '');
          if (id in params) paramValue(id);
        } else if (f.msgid === 23) {
          const id = String(f.decodedFields.paramId);
          if (id in params) {
            params[id] = Number(f.decodedFields.paramValue);
            paramValue(id);
          }
        } else if (f.msgid === 76) {
          const cmd = Number(f.decodedFields.command);
          if (cmd === 176) customMode = Math.round(f.payload.readFloatLE(4));
          const ack = Buffer.alloc(3);
          ack.writeUInt16LE(cmd, 0);
          ack[2] = cmd === 400 ? 4 : 0; // refuse to arm: keeps the fake vehicle on the ground
          send(77, ack);
        }
      }
    });
  });
  return new Promise<{ port: number; params: Record<string, number>; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: (server.address() as AddressInfo).port,
        params,
        close: () => new Promise<void>((r) => server.close(() => r())),
      })
    );
  });
}

test('MavlinkLink over TCP: heartbeat, param read/write round-trip, mode change and command ACKs', async () => {
  const fake = await startFakeArduCopter();
  const link = await MavlinkLink.open({ transport: 'tcp', port: fake.port });
  try {
    const v = await link.waitForHeartbeat(3000);
    assert.equal(v.autopilot, 'ARDUPILOT');
    assert.equal(v.isMultirotor, true);
    assert.equal(v.modeName, 'STABILIZE');
    assert.equal(await link.getParam('ATC_RAT_RLL_P'), 0.135);
    assert.equal(await link.getParam('NOT_A_PARAM', 150), null);
    assert.ok(Math.abs((await link.setParam('ATC_RAT_RLL_P', 0.15)) - 0.15) < 1e-6);
    assert.ok(Math.abs(fake.params.ATC_RAT_RLL_P - 0.15) < 1e-6);
    await link.setMode('GUIDED');
    assert.equal(link.vehicle.modeName, 'GUIDED');
    const arm = await link.command(400, [1]);
    assert.equal(arm.resultName, 'FAILED');
  } finally {
    link.close();
    await fake.close();
  }
});

test('flight test refuses to touch a vehicle that is already armed and never applies params', async () => {
  const fake = await startFakeArduCopter({ armed: true });
  try {
    const report = await runArduPilotFlightTest({ port: fake.port, params: { ATC_RAT_RLL_P: 0.5 } });
    assert.equal(report.verdict, 'ABORTED');
    assert.match(report.abortReason ?? '', /ARM/);
    assert.equal(fake.params.ATC_RAT_RLL_P, 0.135, 'gains of an armed vehicle must not change');
  } finally {
    await fake.close();
  }
});

test('safety interlock: automated flight is refused on a non-simulator (real) flight controller', async () => {
  const realFc = await startFakeArduCopter({ realHardware: true });
  try {
    const report = await runArduPilotFlightTest({ port: realFc.port, params: { ATC_RAT_RLL_P: 0.5 } });
    assert.equal(report.verdict, 'ABORTED');
    assert.match(report.abortReason ?? '', /simülatör değil/);
    assert.equal(realFc.params.ATC_RAT_RLL_P, 0.135, 'no parameter may be written to real hardware');
  } finally {
    await realFc.close();
  }
});

test('flight test aborts on non-multirotor vehicles and on a closed port with actionable messages', async () => {
  const plane = await startFakeArduCopter({ mavType: 1 });
  try {
    const report = await runArduPilotFlightTest({ port: plane.port });
    assert.equal(report.verdict, 'ABORTED');
    assert.match(report.abortReason ?? '', /ArduCopter/);
  } finally {
    await plane.close();
  }
  const unused = net.createServer();
  await new Promise<void>((r) => unused.listen(0, '127.0.0.1', () => r()));
  const freePort = (unused.address() as AddressInfo).port;
  await new Promise<void>((r) => unused.close(() => r()));
  const closed = await runArduPilotFlightTest({ port: freePort });
  assert.equal(closed.verdict, 'ABORTED');
  assert.match(closed.abortReason ?? '', /SITL|reddetti/);
});

test('flight test applies renamed gains with unit scaling, then restores them (fake firmware refuses ARM)', async () => {
  const fake = await startFakeArduCopter();
  try {
    const report = await runArduPilotFlightTest({
      port: fake.port,
      armTimeoutS: 5,
      params: { PSC_POSZ_P: 1.6, ANGLE_MAX: 2500, ATC_RAT_RLL_P: 0.2 },
    });
    const byName = Object.fromEntries(report.params.map((p) => [p.param, p]));
    assert.equal(byName.PSC_D_POS_P.status, 'APPLIED');
    assert.equal(byName.ATC_ANGLE_MAX.applied, 25, 'ANGLE_MAX 2500 cdeg → ATC_ANGLE_MAX 25 deg');
    assert.equal(report.verdict, 'ABORTED');
    assert.equal(report.paramsRestored, true);
    assert.equal(fake.params.ATC_ANGLE_MAX, 30);
    assert.equal(fake.params.PSC_D_POS_P, 1);
    assert.ok(Math.abs(fake.params.ATC_RAT_RLL_P - 0.135) < 1e-6);
  } finally {
    await fake.close();
  }
});

const SITL_PORT = Number(process.env.AEROVERIFY_SITL_TCP_PORT || 0);
test(
  'REAL ArduCopter SITL: takeoff, hover, position step and landing pass all checks',
  { skip: SITL_PORT ? false : 'AEROVERIFY_SITL_TCP_PORT ayarlı değil (gerçek SITL testi atlandı)', timeout: 240_000 },
  async () => {
    const report = await runArduPilotFlightTest({ port: SITL_PORT, takeoffAltM: 8, hoverS: 4, stepNorthM: 4 });
    assert.equal(report.autopilot, 'ARDUPILOT');
    assert.notEqual(report.verdict, 'ABORTED', report.abortReason);
    assert.equal(report.metrics?.landedAndDisarmed, true);
    assert.ok((report.metrics?.hoverAltRmsErrM ?? 9) < 0.5);
  }
);
