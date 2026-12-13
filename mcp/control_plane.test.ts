import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGithubActionsYaml, sanitizeProjectDir } from './ci_gate.ts';
import {
  handleMcpJsonRpc,
  inspectMavlinkHexFrame,
  getAeroVerifyHealth,
  MCP_TOOLS,
  getMcpErrorMessage,
  isJsonRpcNotification,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
} from './control_plane.ts';

test('MCP initialize, tools/list, and resources/read follow JSON-RPC 2.0 spec', async () => {
  const initRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(initRes.jsonrpc, '2.0');
  assert.equal(initRes.id, 1);
  assert.equal((initRes.result as { protocolVersion: string }).protocolVersion, '2024-11-05');

  const toolsRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tools = (toolsRes.result as { tools: Array<{ name: string }> }).tools;
  assert.equal(tools.length, 30);
  assert.equal(tools.length, MCP_TOOLS.length);
  assert.ok(tools.some((t) => t.name === 'run_closed_loop_verify'));
  assert.ok(tools.some((t) => t.name === 'inspect_mavlink_frame'));
  assert.ok(tools.some((t) => t.name === 'verify_mission_plan'));
  assert.ok(tools.some((t) => t.name === 'bridge_external_sitl'));
  assert.ok(tools.some((t) => t.name === 'analyze_flight_log_binary'));
  assert.ok(tools.some((t) => t.name === 'list_airframes'));
  assert.ok(tools.some((t) => t.name === 'run_ci_verification_gate'));
  assert.ok(tools.some((t) => t.name === 'run_autonomous_pipeline'));
  assert.ok(tools.some((t) => t.name === 'verify_swarm_coordination'));
  assert.ok(tools.some((t) => t.name === 'export_px4_params'));
  assert.ok(tools.some((t) => t.name === 'compare_flight_versions'));
  assert.ok(tools.some((t) => t.name === 'analyze_frequency_and_notch'));
  assert.ok(tools.some((t) => t.name === 'verify_terrain_obstacles'));
  assert.ok(tools.some((t) => t.name === 'record_release_snapshot'));
  assert.ok(tools.some((t) => t.name === 'query_regression_archive'));
  assert.ok(tools.some((t) => t.name === 'diff_archived_releases'));

  const healthRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'resources/read',
    params: { uri: 'aeroverify://system/health' },
  });
  const contents = (healthRes.result as { contents: Array<{ text: string }> }).contents;
  const parsed = JSON.parse(contents[0].text) as { ok: boolean };
  assert.equal(parsed.ok, true);
  assert.equal(getAeroVerifyHealth().ok, true);
});

test('MCP run_sitl_mission executes C++20 kernel and inspect_mavlink_frame verifies CRC', async () => {
  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'run_sitl_mission',
      arguments: { scenarioId: 'nominal_hover' },
    },
  });
  assert.equal(res.error, undefined);
  const sc = (res.result as { structuredContent: Record<string, unknown> }).structuredContent;
  const summary = sc.summary as { passed: boolean; verdict: string; score: number };
  assert.equal(summary.passed, true);
  assert.equal(summary.verdict, 'PASS');
  assert.equal(summary.score, 100);

  const frames = sc.mavlinkFrames as Array<{ hex: string; msgid: number }>;
  assert.ok(frames.length > 10);

  const checkValid = inspectMavlinkHexFrame(frames[0].hex);
  assert.equal(checkValid.valid, true);
  assert.equal(checkValid.crcValid, true);

  // Flip last byte to verify CRC corruption detection
  const lastByte = parseInt(frames[0].hex.slice(-2), 16) ^ 0xff;
  const corruptedHex = frames[0].hex.slice(0, -2) + lastByte.toString(16).padStart(2, '0');
  const checkBad = inspectMavlinkHexFrame(corruptedHex);
  assert.equal(checkBad.valid, true);
  assert.equal(checkBad.crcValid, false);
});

test('MCP run_closed_loop_verify drives Python agent + C++20 kernel to PASS on wind_energy_crisis', async () => {
  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 20,
    method: 'tools/call',
    params: {
      name: 'run_closed_loop_verify',
      arguments: { scenarioId: 'wind_energy_crisis', maxIterations: 5 },
    },
  });
  assert.equal(res.error, undefined);
  const sc = (res.result as { structuredContent: Record<string, unknown> }).structuredContent;
  assert.equal(sc.initialVerdict, 'FAIL');
  assert.equal(sc.converged, true);
  assert.equal(sc.finalVerdict, 'PASS');
  assert.equal(sc.finalScore, 100);
  assert.ok(String(sc.ardupilotParams).includes('BATT_FS_LOW_ACT,2'));
});

test('MCP tune_pid_gains and export_ardupilot_params return valid deltas and .param output', async () => {
  const tuneRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 30,
    method: 'tools/call',
    params: {
      name: 'tune_pid_gains',
      arguments: {
        scenarioId: 'gps_denied_urban',
        pid: { opticalFlowEnabled: true, gpsFailsafeAction: 'OPTICAL_FLOW_FALLBACK', maxTiltDeg: 18 },
      },
    },
  });
  const sc = (tuneRes.result as { structuredContent: Record<string, unknown> }).structuredContent;
  assert.equal((sc.tunedSummary as { passed: boolean }).passed, true);

  const exportRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 31,
    method: 'tools/call',
    params: {
      name: 'export_ardupilot_params',
      arguments: {
        scenarioId: 'gps_denied_urban',
        verdict: 'PASS',
        score: 100,
        iterations: 2,
        pid: sc.tunedPid,
      },
    },
  });
  const exported = (exportRes.result as { structuredContent: { content: string; filename: string } })
    .structuredContent;
  assert.equal(exported.filename, 'aeroverify_gps_denied_urban.param');
  assert.ok(exported.content.includes('FLOW_TYPE,1'));
});

test('MCP run_regression_suite and verify_engineering_claims verify all 6 scenarios and issue GO signoff', async () => {
  const regRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 40,
    method: 'tools/call',
    params: { name: 'run_regression_suite', arguments: { maxIterations: 5 } },
  });
  assert.equal(regRes.error, undefined);
  const reg = (regRes.result as { structuredContent: { totalScenarios: number; passedCount: number; allPassed: boolean } })
    .structuredContent;
  assert.equal(reg.totalScenarios, 6);
  assert.equal(reg.passedCount, 6);
  assert.equal(reg.allPassed, true);

  const claimRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 41,
    method: 'tools/call',
    params: { name: 'verify_engineering_claims', arguments: { scenarioId: 'pid_oscillation_step' } },
  });
  assert.equal(claimRes.error, undefined);
  const claim = (claimRes.result as { structuredContent: { overallSignoff: string; claims: Array<{ status: string }> } })
    .structuredContent;
  assert.equal(claim.overallSignoff, 'GO');
  assert.equal(claim.claims.length, 5);
  assert.ok(claim.claims.every((c) => c.status === 'VERIFIED'));
});

test('MCP run_monte_carlo_stress computes P05/P50/P95 safety envelope across randomized C++20 seeds', async () => {
  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 50,
    method: 'tools/call',
    params: {
      name: 'run_monte_carlo_stress',
      arguments: { scenarioId: 'nominal_hover', runs: 8, seed: 42 },
    },
  });
  assert.equal(res.error, undefined);
  const mc = (res.result as {
    structuredContent: {
      totalRuns: number;
      passRatePct: number;
      envelope: { p05MinBatteryV: number; p95MotorSatPct: number };
      runs: unknown[];
    };
  }).structuredContent;
  assert.equal(mc.totalRuns, 8);
  assert.equal(mc.runs.length, 8);
  assert.ok(mc.passRatePct >= 75);
  assert.ok(mc.envelope.p05MinBatteryV > 12.0);
  assert.ok(mc.envelope.p95MotorSatPct > 0);
});

test('MCP send_mavlink_command executes bidirectional PARAM_SET, COMMAND_LONG, and MISSION_ITEM_INT with valid CRC', async () => {
  const psRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 60,
    method: 'tools/call',
    params: {
      name: 'send_mavlink_command',
      arguments: { action: 'PARAM_SET', paramId: 'ATC_RAT_RLL_D', paramValue: 0.018 },
    },
  });
  assert.equal(psRes.error, undefined);
  const ps = (psRes.result as {
    structuredContent: { accepted: boolean; txFrame: { hex: string; msgid: number }; rxFrame: { hex: string; msgid: number } };
  }).structuredContent;
  assert.equal(ps.accepted, true);
  assert.equal(ps.txFrame.msgid, 23);
  assert.equal(ps.rxFrame.msgid, 22);
  assert.equal(inspectMavlinkHexFrame(ps.txFrame.hex).crcValid, true);
  assert.equal(inspectMavlinkHexFrame(ps.rxFrame.hex).crcValid, true);

  const cmdRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 61,
    method: 'tools/call',
    params: {
      name: 'send_mavlink_command',
      arguments: { action: 'COMMAND_LONG', commandName: 'MAV_CMD_NAV_RETURN_TO_LAUNCH' },
    },
  });
  const cmd = (cmdRes.result as {
    structuredContent: { accepted: boolean; txFrame: { hex: string; msgid: number }; rxFrame: { hex: string; msgid: number } };
  }).structuredContent;
  assert.equal(cmd.accepted, true);
  assert.equal(cmd.txFrame.msgid, 76);
  assert.equal(cmd.rxFrame.msgid, 77);
  assert.equal(inspectMavlinkHexFrame(cmd.rxFrame.hex).crcValid, true);
});

test('MCP .tlog binary export -> analyze_tlog_binary round-trip diagnoses GPS outage and suggests SITL replay', async () => {
  const { buildTlogBuffer } = await import('./control_plane.ts');
  const sitl = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 70,
    method: 'tools/call',
    params: { name: 'run_sitl_mission', arguments: { scenarioId: 'gps_denied_urban' } },
  });
  const frames = (sitl.result as { structuredContent: { mavlinkFrames: Array<{ hex: string; timestampMs: number }> } })
    .structuredContent.mavlinkFrames;
  const tlogBuf = buildTlogBuffer(frames);
  assert.ok(tlogBuf.length > 200);

  const diagRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 71,
    method: 'tools/call',
    params: {
      name: 'analyze_tlog_binary',
      arguments: { base64: tlogBuf.toString('base64') },
    },
  });
  assert.equal(diagRes.error, undefined);
  const diag = (diagRes.result as {
    structuredContent: {
      totalFrames: number;
      crcIntegrityPct: number;
      recommendedScenarioId: string;
      telemetrySummary: { gpsOutageFrames: number };
    };
  }).structuredContent;
  assert.equal(diag.totalFrames, frames.length);
  assert.equal(diag.crcIntegrityPct, 100);
  assert.ok(diag.telemetrySummary.gpsOutageFrames > 0);
  assert.equal(diag.recommendedScenarioId, 'gps_denied_urban');
});

test('MCP stream_mavlink_udp verifies loopback TX/RX and blocks non-loopback hosts', async () => {
  const okRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 80,
    method: 'tools/call',
    params: {
      name: 'stream_mavlink_udp',
      arguments: { host: '127.0.0.1', port: 14550, scenarioId: 'nominal_hover', verifyLoopback: true },
    },
  });
  assert.equal(okRes.error, undefined);
  const udp = (okRes.result as {
    structuredContent: { packetsSent: number; loopbackVerified: boolean; loopbackReceivedPackets: number };
  }).structuredContent;
  assert.ok(udp.packetsSent > 10);
  assert.equal(udp.loopbackVerified, true);
  assert.equal(udp.loopbackReceivedPackets, udp.packetsSent);

  // Non-loopback IP must be rejected by SSRF guard
  const blockedRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 81,
    method: 'tools/call',
    params: {
      name: 'stream_mavlink_udp',
      arguments: { host: '8.8.8.8', port: 14550, scenarioId: 'nominal_hover' },
    },
  });
  // MCP spec: tool failures come back as an `isError` result, not a JSON-RPC error
  assert.equal(blockedRes.error, undefined);
  assert.equal((blockedRes.result as { isError?: boolean }).isError, true);
  assert.match(getMcpErrorMessage(blockedRes) ?? '', /loopback/);
});

test('MCP verify_mission_plan verifies custom waypoints + No-Fly Zone avoidance and emits QGC WPL 110', async () => {
  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 90,
    method: 'tools/call',
    params: {
      name: 'verify_mission_plan',
      arguments: {
        geofenceRadiusM: 48,
        geofenceMaxAltM: 28,
        waypoints: [
          { northM: 24, eastM: 0, altM: 20, holdS: 0.1 },
          { northM: 24, eastM: 24, altM: 22, holdS: 0.1 },
          { northM: 0, eastM: 0, altM: 18, holdS: 0.0 },
        ],
        noFlyZones: [{ centerNorthM: 24, centerEastM: 12, radiusM: 6.5 }],
      },
    },
  });
  assert.equal(res.error, undefined);
  const sc = (res.result as {
    structuredContent: {
      converged: boolean;
      finalVerdict: string;
      finalScore: number;
      qgcWaypoints: string;
      bestRun: {
        metrics: {
          waypointsTotal: number;
          waypointsReached: number;
          geofenceBreached: boolean;
          noFlyZoneBreached: boolean;
          minNoFlyClearanceM: number;
        };
      };
    };
  }).structuredContent;
  assert.equal(sc.converged, true);
  assert.equal(sc.finalVerdict, 'PASS');
  assert.equal(sc.finalScore, 100);
  assert.equal(sc.bestRun.metrics.waypointsTotal, 3);
  assert.equal(sc.bestRun.metrics.waypointsReached, 3);
  assert.equal(sc.bestRun.metrics.geofenceBreached, false);
  assert.equal(sc.bestRun.metrics.noFlyZoneBreached, false);
  assert.ok(sc.bestRun.metrics.minNoFlyClearanceM > 0);
  assert.ok(sc.qgcWaypoints.startsWith('QGC WPL 110\n'));
  assert.ok(sc.qgcWaypoints.includes('\t16\t'));
  assert.ok(sc.qgcWaypoints.includes('\t20\t'));
});

test('MCP analyze_flight_log_binary decodes authentic ArduPilot DataFlash (.bin) and PX4 ULog (.ulg) with anomaly diagnosis', async () => {
  const { buildSampleArdupilotBin, buildSamplePx4Ulog } = await import('./control_plane.ts');

  // 1. ArduPilot DataFlash .bin with motor imbalance + battery sag + high vibe
  const binBuf = buildSampleArdupilotBin(
    [
      { t: 0, roll: 2, pitch: -1, yaw: 0, alt: 18, battV: 15.6, currA: 18, gps: 3, sats: 12, ekfVar: 0.12, sat: 50, m: [0.46, 0.46, 0.46, 0.46] },
      { t: 4, roll: 14, pitch: -6, yaw: 12, alt: 18, battV: 12.6, currA: 49, gps: 3, sats: 12, ekfVar: 0.28, sat: 94, m: [0.85, 0.58, 0.84, 0.81] },
    ],
    [{ message: 'Motor M2 thrust loss detected' }]
  );
  assert.equal(binBuf[0], 0xa3);
  assert.equal(binBuf[1], 0x95);

  const binRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 92,
    method: 'tools/call',
    params: {
      name: 'analyze_flight_log_binary',
      arguments: { base64: binBuf.toString('base64'), filename: 'flight_01.bin' },
    },
  });
  assert.equal(binRes.error, undefined);
  const binReport = (binRes.result as {
    structuredContent: {
      format: string;
      autopilotDetected: string;
      totalRecords: number;
      recommendedScenarioId: string;
      telemetrySummary: { minBatteryV: number; maxMotorSpreadPct: number; maxVibrationMps2: number };
      sparklineSamples: unknown[];
    };
  }).structuredContent;
  assert.equal(binReport.format, 'ARDUPILOT_DATAFLASH');
  assert.equal(binReport.autopilotDetected, 'ArduPilot');
  assert.ok(binReport.totalRecords >= 10);
  assert.ok(binReport.telemetrySummary.minBatteryV < 12.8);
  assert.ok(binReport.telemetrySummary.maxMotorSpreadPct > 20);
  assert.equal(binReport.recommendedScenarioId, 'actuator_sensor_fault');
  assert.ok(binReport.sparklineSamples.length >= 2);

  // 2. PX4 ULog .ulg with GPS dropout + EKF variance spike
  const ulgBuf = buildSamplePx4Ulog(
    [
      { t: 0, roll: 1, pitch: 0, yaw: 0, battV: 15.8, currA: 17, gps: 3, sats: 13, ekfVar: 0.14, sat: 46, m: [0.46, 0.46, 0.46, 0.46] },
      { t: 5, roll: 6, pitch: -3, yaw: 2, battV: 15.1, currA: 21, gps: 0, sats: 0, ekfVar: 1.55, sat: 54, m: [0.50, 0.50, 0.50, 0.50] },
    ],
    [{ message: 'EKF2 GPS lost — dead reckoning' }]
  );
  assert.equal(ulgBuf.subarray(0, 4).toString('ascii'), 'ULog');

  const ulgRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 93,
    method: 'tools/call',
    params: {
      name: 'analyze_flight_log_binary',
      arguments: { base64: ulgBuf.toString('base64'), filename: 'px4_urban.ulg' },
    },
  });
  assert.equal(ulgRes.error, undefined);
  const ulgReport = (ulgRes.result as {
    structuredContent: {
      format: string;
      autopilotDetected: string;
      recommendedScenarioId: string;
      telemetrySummary: { gpsOutageCount: number; maxEkfPosVar: number };
    };
  }).structuredContent;
  assert.equal(ulgReport.format, 'PX4_ULOG');
  assert.equal(ulgReport.autopilotDetected, 'PX4');
  assert.ok(ulgReport.telemetrySummary.gpsOutageCount >= 1);
  assert.ok(ulgReport.telemetrySummary.maxEkfPosVar > 1.2);
  assert.equal(ulgReport.recommendedScenarioId, 'gps_denied_urban');
});

test('MCP bridge_external_sitl runs live bidirectional loopback UDP session with PX4 peer and blocks external hosts', async () => {
  try {
    // Connect loopback simulated PX4 UDP peer
    const connRes = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 94,
      method: 'tools/call',
      params: {
        name: 'bridge_external_sitl',
        arguments: { operation: 'connect', profile: 'loopback_sim', emulateAutopilot: 'PX4' },
      },
    });
    assert.equal(connRes.error, undefined);
    const st = (connRes.result as {
      structuredContent: {
        connected: boolean;
        autopilotDetected: string;
        packetsRx: number;
        liveTelemetry: { batteryV: number | null; satellites: number };
      };
    }).structuredContent;
    assert.equal(st.connected, true);
    assert.equal(st.autopilotDetected, 'PX4');
    assert.ok(st.packetsRx >= 4);
    assert.ok((st.liveTelemetry.batteryV ?? 0) > 14.0);
    assert.equal(st.liveTelemetry.satellites, 14);

    // Send live PARAM_SET over OS UDP socket and receive real PARAM_VALUE reply
    const paramRes = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 95,
      method: 'tools/call',
      params: {
        name: 'bridge_external_sitl',
        arguments: { operation: 'send_command', commandAction: 'PARAM_SET', paramId: 'MC_ROLL_P', paramValue: 5.4 },
      },
    });
    assert.equal(paramRes.error, undefined);
    const paramReply = (paramRes.result as {
      structuredContent: { sent: boolean; ackReceived: boolean; rxFrame: { msgid: number; fields: { paramId: string; paramValue: number } } };
    }).structuredContent;
    assert.equal(paramReply.sent, true);
    assert.equal(paramReply.ackReceived, true);
    assert.equal(paramReply.rxFrame.msgid, 22);
    assert.equal(paramReply.rxFrame.fields.paramId, 'MC_ROLL_P');

    // Send live COMMAND_LONG (RTL) over UDP socket and receive real COMMAND_ACK
    const cmdRes = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 96,
      method: 'tools/call',
      params: {
        name: 'bridge_external_sitl',
        arguments: { operation: 'send_command', commandAction: 'COMMAND_LONG', commandName: 'MAV_CMD_NAV_RETURN_TO_LAUNCH' },
      },
    });
    assert.equal(cmdRes.error, undefined);
    const cmdReply = (cmdRes.result as {
      structuredContent: { ackReceived: boolean; rxFrame: { msgid: number } };
    }).structuredContent;
    assert.equal(cmdReply.ackReceived, true);
    assert.equal(cmdReply.rxFrame.msgid, 77);

    // Verify external non-loopback host is strictly blocked
    const blocked = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 97,
      method: 'tools/call',
      params: {
        name: 'bridge_external_sitl',
        arguments: { operation: 'connect', profile: 'px4', host: '192.168.1.50' },
      },
    });
    assert.equal((blocked.result as { isError?: boolean }).isError, true);
    assert.match(getMcpErrorMessage(blocked) ?? '', /loopback/);
  } finally {
    await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 98,
      method: 'tools/call',
      params: { name: 'bridge_external_sitl', arguments: { operation: 'disconnect' } },
    });
  }
});

test('MCP list_airframes exposes 4 authentic vehicle profiles with MAVLink MAV_TYPEs', async () => {
  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 100,
    method: 'tools/call',
    params: { name: 'list_airframes', arguments: {} },
  });
  assert.equal(res.error, undefined);
  const sc = (res.result as { structuredContent: { airframes: Array<{ id: string; mavType: number }> } }).structuredContent;
  assert.equal(sc.airframes.length, 4);
  const byId = new Map(sc.airframes.map((a) => [a.id, a.mavType]));
  assert.equal(byId.get('quadcopter_x'), 2);
  assert.equal(byId.get('hexacopter_heavy'), 13);
  assert.equal(byId.get('fixed_wing'), 1);
  assert.equal(byId.get('vtol_quadplane'), 22);
});

test('MCP run_ci_verification_gate runs multi-airframe certification matrix and emits JUnit XML & GitHub Actions YAML', async () => {
  const { escapeXml, evaluateCiGateRules } = await import('./ci_gate.ts');
  assert.equal(escapeXml('<tag attr="a&b">'), '&lt;tag attr=&quot;a&amp;b&quot;&gt;');

  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 101,
    method: 'tools/call',
    params: {
      name: 'run_ci_verification_gate',
      arguments: {
        airframes: ['hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
        scenarios: ['wind_energy_crisis', 'mission_geofence_rtl'],
        minPassScore: 85,
        minPassRatePct: 100,
      },
    },
  });
  assert.equal(res.error, undefined);
  const gate = (res.result as {
    structuredContent: {
      gateStatus: string;
      exitCode: number;
      releaseBadge: string;
      summary: { totalCells: number; passedCells: number; crcIntegrityPct: number; totalGeofenceBreaches: number };
      matrix: Array<{ airframeType: string; scenarioId: string; passedGate: boolean }>;
      junitXml: string;
      githubActionsYaml: string;
    };
  }).structuredContent;

  assert.equal(gate.gateStatus, 'PASS');
  assert.equal(gate.exitCode, 0);
  assert.equal(gate.releaseBadge, 'RELEASE_READY');
  assert.equal(gate.summary.totalCells, 6);
  assert.equal(gate.summary.passedCells, 6);
  assert.equal(gate.summary.totalGeofenceBreaches, 0);
  assert.ok(gate.summary.crcIntegrityPct >= 99.9);
  assert.ok(gate.junitXml.includes('<testsuites name="AeroVerify SITL CI/CD Gate" tests="6" failures="0"'));
  assert.ok(gate.junitXml.includes('aeroverify.sitl.vtol_quadplane'));
  assert.ok(gate.githubActionsYaml.includes('working-directory: aeroverify'));
  assert.ok(gate.githubActionsYaml.includes('npm run ci:gate --'));
  assert.ok(gate.githubActionsYaml.includes('path: aeroverify/aeroverify-junit.xml'));

  // Verify rule evaluator cleanly flags failing gate when a cell fails score threshold
  const failingRules = evaluateCiGateRules(
    [
      {
        airframeType: 'quadcopter_x',
        airframeLabel: 'Quadcopter X4',
        mavType: 2,
        scenarioId: 'wind_energy_crisis',
        scenarioName: 'Wind',
        converged: false,
        initialVerdict: 'FAIL',
        finalVerdict: 'FAIL',
        finalScore: 52,
        totalIterations: 5,
        crcIntegrityPct: 100,
        geofenceBreached: false,
        noFlyZoneBreached: false,
        minBatteryV: 12.1,
        maxMotorSaturationPct: 98,
        computeTimeMs: 40,
        passedGate: false,
      },
    ],
    {
      minPassScore: 85,
      minPassRatePct: 100,
      requireZeroCrcErrors: true,
      requireZeroGeofenceBreaches: true,
      includeMonteCarlo: false,
      monteCarloRuns: 8,
    }
  );
  assert.equal(failingRules.every((r) => r.passed), false);
});

test('MCP export_ardupilot_params emits airframe-specific parameters for Hexa H6 and VTOL QuadPlane', async () => {
  const vtolRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 102,
    method: 'tools/call',
    params: {
      name: 'export_ardupilot_params',
      arguments: { scenarioId: 'nominal_hover', airframeType: 'vtol_quadplane', pid: { rollP: 5.0 } },
    },
  });
  assert.equal(vtolRes.error, undefined);
  const vtolContent = String((vtolRes.result as { structuredContent: { content: string } }).structuredContent.content);
  assert.ok(vtolContent.includes('Q_ENABLE,1'));
  assert.ok(vtolContent.includes('Q_TRANSITION_MS,5000'));

  const hexaRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 103,
    method: 'tools/call',
    params: {
      name: 'export_ardupilot_params',
      arguments: { scenarioId: 'nominal_hover', airframeType: 'hexacopter_heavy', pid: { rollP: 5.0 } },
    },
  });
  assert.equal(hexaRes.error, undefined);
  const hexaContent = String((hexaRes.result as { structuredContent: { content: string } }).structuredContent.content);
  assert.ok(hexaContent.includes('FRAME_CLASS,2'));
});

test('MCP run_autonomous_pipeline executes 5-step log-to-release chain with structured handoffs and certificate', async () => {
  const { sanitizePipelineRequest } = await import('./agent_pipeline.ts');
  const sanitized = sanitizePipelineRequest({
    preset: 'log_to_release_chain',
    airframeType: 'vtol_quadplane',
    monteCarloRuns: 999,
    minPassScore: 10,
  });
  assert.equal(sanitized.monteCarloRuns, 20);
  assert.equal(sanitized.minPassScore, 50);
  assert.equal(sanitized.steps.length, 5);

  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 104,
    method: 'tools/call',
    params: {
      name: 'run_autonomous_pipeline',
      arguments: {
        preset: 'log_to_release_chain',
        airframeType: 'vtol_quadplane',
        scenarioId: 'wind_energy_crisis',
        logFormat: 'bin',
        monteCarloRuns: 6,
        minPassScore: 80,
      },
    },
  });
  assert.equal(res.error, undefined);
  const pipe = (res.result as {
    structuredContent: {
      overallStatus: string;
      releaseSignoff: string;
      totalSteps: number;
      passedSteps: number;
      airframeType: string;
      steps: Array<{ kind: string; status: string; toolName: string; handoffNote: string }>;
      artifacts: {
        hasLogAnalysis: boolean;
        hasVerifiedReport: boolean;
        hasMonteCarlo: boolean;
        hasCiGate: boolean;
        ardupilotParams: string;
        certificateMarkdown: string;
        junitXml?: string;
      };
    };
  }).structuredContent;

  assert.equal(pipe.totalSteps, 5);
  assert.equal(pipe.airframeType, 'vtol_quadplane');
  assert.equal(pipe.steps[0].kind, 'analyze_log');
  assert.equal(pipe.steps[1].kind, 'closed_loop_verify');
  assert.equal(pipe.steps[2].kind, 'monte_carlo_stress');
  assert.equal(pipe.steps[3].kind, 'gnc_council');
  assert.equal(pipe.steps[4].kind, 'ci_release_gate');
  assert.equal(pipe.artifacts.hasLogAnalysis, true);
  assert.equal(pipe.artifacts.hasVerifiedReport, true);
  assert.equal(pipe.artifacts.hasMonteCarlo, true);
  assert.equal(pipe.artifacts.hasCiGate, true);
  assert.ok(pipe.artifacts.ardupilotParams.includes('Q_ENABLE,1'));
  assert.ok(pipe.artifacts.certificateMarkdown.includes('AeroVerify autonomous multi-step verification certificate'));
  assert.ok((pipe.artifacts.junitXml ?? '').includes('<testsuites'));
  assert.equal(pipe.overallStatus, 'PASS');
  assert.equal(pipe.releaseSignoff, 'RELEASE_READY');
});

test('MCP verify_swarm_coordination resolves 3-UAV crossing conflict via C++20 SITL 3D deconfliction', async () => {
  const { sanitizeSwarmRequest } = await import('./swarm_verifier.ts');
  const clean = sanitizeSwarmRequest({
    preset: 'invalid_preset',
    strategy: 'hybrid_3d',
    vehicleCount: 99,
    minSeparationM: 2,
  });
  assert.equal(clean.preset, 'crossing_corridor');
  assert.equal(clean.vehicleCount, 5);
  assert.equal(clean.minSeparationM, 4);

  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 105,
    method: 'tools/call',
    params: {
      name: 'verify_swarm_coordination',
      arguments: {
        preset: 'crossing_corridor',
        strategy: 'hybrid_3d',
        vehicleCount: 3,
        minSeparationM: 8,
        airframeType: 'quadcopter_x',
      },
    },
  });
  assert.equal(res.error, undefined);
  const swarm = (res.result as {
    structuredContent: {
      verdict: string;
      score: number;
      vehicleCount: number;
      minSeparationM: number;
      baseline: {
        breachCount: number;
        minSeparation3DM: number;
        vehicles: Array<{ sysid: number; crcIntegrityPct: number }>;
      };
      deconflicted: {
        verdict: string;
        breachCount: number;
        minSeparation3DM: number;
        totalNfzBreaches: number;
        totalGeofenceBreaches: number;
        fleetCrcIntegrityPct: number;
        vehicles: Array<{ sysid: number; crcIntegrityPct: number; samples: Array<{ t: number }> }>;
        pairs: Array<{ passed: boolean; minSeparation3DM: number }>;
      };
    };
  }).structuredContent;

  assert.equal(swarm.vehicleCount, 3);
  assert.equal(swarm.minSeparationM, 8);
  assert.ok(swarm.baseline.breachCount > 0, `expected baseline breaches > 0, got ${swarm.baseline.breachCount}`);
  assert.ok(swarm.baseline.minSeparation3DM < 8, `expected baseline min sep < 8m, got ${swarm.baseline.minSeparation3DM}`);
  assert.equal(swarm.verdict, 'PASS');
  assert.equal(swarm.deconflicted.verdict, 'PASS');
  assert.equal(swarm.deconflicted.breachCount, 0);
  assert.equal(swarm.deconflicted.totalNfzBreaches, 0);
  assert.equal(swarm.deconflicted.totalGeofenceBreaches, 0);
  assert.ok(swarm.deconflicted.minSeparation3DM >= 8, `expected deconflicted min sep >= 8m, got ${swarm.deconflicted.minSeparation3DM}`);
  assert.equal(swarm.deconflicted.fleetCrcIntegrityPct, 100);
  assert.deepEqual(
    swarm.deconflicted.vehicles.map((v) => v.sysid),
    [1, 2, 3]
  );
  assert.equal(swarm.deconflicted.pairs.length, 3);
  assert.ok(swarm.deconflicted.pairs.every((p) => p.passed));
});

test('MCP export_px4_params emits QGC 5-column TSV and compare_flight_versions computes real C++20 A/B diffs', async () => {
  const px4Res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 106,
    method: 'tools/call',
    params: {
      name: 'export_px4_params',
      arguments: {
        scenarioId: 'wind_energy_crisis',
        airframeType: 'vtol_quadplane',
        pid: { rollP: 4.6, batteryFailsafeAction: 'ECO_RTL', geofenceAction: 'AVOID_AND_CLAMP' },
      },
    },
  });
  assert.equal(px4Res.error, undefined);
  const px4Data = (px4Res.result as { structuredContent: { filename: string; content: string } }).structuredContent;
  assert.ok(px4Data.filename.endsWith('.params'));
  assert.ok(px4Data.content.includes('1\t1\tSYS_AUTOSTART\t13000\t6'));
  assert.ok(px4Data.content.includes('1\t1\tVT_TYPE\t2\t6'));
  assert.ok(px4Data.content.includes('1\t1\tMC_ROLL_P\t4.6000\t9'));
  assert.ok(px4Data.content.includes('1\t1\tCOM_LOW_BAT_ACT\t2\t6'));

  const diffRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 107,
    method: 'tools/call',
    params: {
      name: 'compare_flight_versions',
      arguments: {
        scenarioId: 'wind_energy_crisis',
        airframeA: 'quadcopter_x',
        airframeB: 'vtol_quadplane',
        modeA: 'baseline',
        modeB: 'verified',
      },
    },
  });
  assert.equal(diffRes.error, undefined);
  const diff = (diffRes.result as {
    structuredContent: {
      overallStatus: string;
      changedArdupilotCount: number;
      changedPx4Count: number;
      metricDeltas: Array<{ key: string; status: string }>;
      markdownReport: string;
    };
  }).structuredContent;

  assert.equal(diff.overallStatus, 'IMPROVED');
  assert.ok(diff.changedArdupilotCount >= 3);
  assert.ok(diff.changedPx4Count >= 4);
  assert.equal(diff.metricDeltas.length, 9);
  assert.ok(diff.markdownReport.includes('AeroVerify version / flight diff report'));
});

test('MCP analyze_frequency_and_notch computes Bode stability margins, 400 Hz FFT, and INS_HNTCH / IMU_GYRO_NF params', async () => {
  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 108,
    method: 'tools/call',
    params: {
      name: 'analyze_frequency_and_notch',
      arguments: {
        airframeType: 'quadcopter_x',
        notchMode: 'auto_harmonic',
        notchHarmonics: 2,
        propImbalancePct: 35,
      },
    },
  });
  assert.equal(res.error, undefined);
  const sc = (res.result as {
    structuredContent: {
      verdict: string;
      filteredMargins: { phaseMarginDeg: number; gainMarginDb: number };
      primaryPeakAttenuationDb: number;
      bodePoints: unknown[];
      fftBins: unknown[];
      ardupilotNotchParams: string;
      px4NotchParams: string;
    };
  }).structuredContent;

  assert.equal(sc.verdict, 'PASS');
  assert.ok(sc.filteredMargins.phaseMarginDeg >= 45);
  assert.ok(sc.filteredMargins.gainMarginDb >= 6);
  assert.ok(sc.primaryPeakAttenuationDb >= 18);
  assert.equal(sc.bodePoints.length, 72);
  assert.ok(sc.fftBins.length >= 100);
  assert.ok(sc.ardupilotNotchParams.includes('INS_HNTCH_ENABLE,1'));
  assert.ok(sc.px4NotchParams.includes('IMU_GYRO_NF0_FRQ\t'));
});

test('MCP verify_terrain_obstacles evaluates 3D DEM AGL/MSL clearance and emits ArduPilot + PX4 terrain params', async () => {
  const res = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 109,
    method: 'tools/call',
    params: {
      name: 'verify_terrain_obstacles',
      arguments: {
        preset: 'urban_canyon',
        airframeType: 'quadcopter_x',
        targetAglM: 18,
        minSafeAglM: 8,
        safetyBufferM: 7.5,
      },
    },
  });
  assert.equal(res.error, undefined);
  const sc = (res.result as {
    structuredContent: {
      verdict: string;
      score: number;
      obstacles: unknown[];
      grid: { gridN: number; elevationsMsl: number[] };
      verified: { metrics: { minAglM: number; minObstacleClearanceM: number; cfitBreachCount: number; obstacleBreachCount: number } };
      ardupilotTerrainParams: string;
      px4TerrainParams: string;
    };
  }).structuredContent;

  assert.equal(sc.verdict, 'PASS');
  assert.equal(sc.score, 100);
  assert.ok(sc.obstacles.length >= 5);
  assert.equal(sc.grid.elevationsMsl.length, sc.grid.gridN * sc.grid.gridN);
  assert.equal(sc.verified.metrics.cfitBreachCount, 0);
  assert.equal(sc.verified.metrics.obstacleBreachCount, 0);
  assert.ok(sc.verified.metrics.minAglM >= 8);
  assert.ok(sc.verified.metrics.minObstacleClearanceM >= 7.5);
  assert.ok(sc.ardupilotTerrainParams.includes('TERRAIN_ENABLE,1'));
  assert.ok(sc.px4TerrainParams.includes('MPC_ALT_MODE\t2'));
});

test('MCP query_regression_archive, diff_archived_releases, and archive resource work end-to-end', async () => {
  const queryRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 110,
    method: 'tools/call',
    params: { name: 'query_regression_archive', arguments: {} },
  });
  assert.equal(queryRes.error, undefined);
  const archive = (queryRes.result as {
    structuredContent: {
      totalInStore: number;
      series: Array<{ releaseTag: string; score: number }>;
      entries: Array<{ id: string; releaseTag: string }>;
    };
  }).structuredContent;
  assert.ok(archive.totalInStore >= 6);
  assert.ok(archive.series.length >= 6);

  const diffRes = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 111,
    method: 'tools/call',
    params: {
      name: 'diff_archived_releases',
      arguments: { entryAId: 'v1.4.0-rc1', entryBId: 'v1.6.0' },
    },
  });
  assert.equal(diffRes.error, undefined);
  const diff = (diffRes.result as {
    structuredContent: {
      overallStatus: string;
      releaseTagA: string;
      releaseTagB: string;
      changedArdupilotCount: number;
      changedPx4Count: number;
    };
  }).structuredContent;
  assert.equal(diff.overallStatus, 'IMPROVED');
  assert.equal(diff.releaseTagA, 'v1.4.0-rc1');
  assert.equal(diff.releaseTagB, 'v1.6.0');
  assert.ok(diff.changedArdupilotCount > 0);
  assert.ok(diff.changedPx4Count > 0);

  const resRead = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 112,
    method: 'resources/read',
    params: { uri: 'aeroverify://archive/releases' },
  });
  assert.equal(resRead.error, undefined);
  const contents = (resRead.result as { contents: Array<{ text: string }> }).contents;
  const parsed = JSON.parse(contents[0].text) as { totalInStore: number };
  assert.ok(parsed.totalInStore >= 6);
});

test('MCP returns JSON-RPC -32601 on unknown method', async () => {
  const res = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 99, method: 'unknown/method' });
  assert.equal(res.error?.code, -32601);
});

test('MCP protocol: unknown tool returns -32602, tool failure returns isError result, notifications detected', async () => {
  const unknown = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'u1',
    method: 'tools/call',
    params: { name: 'definitely_not_a_tool', arguments: {} },
  });
  assert.equal(unknown.error?.code, -32602);

  const failing = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'u2',
    method: 'tools/call',
    params: { name: 'diff_archived_releases', arguments: {} },
  });
  assert.equal(failing.error, undefined);
  assert.equal((failing.result as { isError?: boolean }).isError, true);
  assert.match(getMcpErrorMessage(failing) ?? '', /entryAId/);

  assert.equal(isJsonRpcNotification({ jsonrpc: '2.0', method: 'notifications/initialized' }), true);
  assert.equal(isJsonRpcNotification({ jsonrpc: '2.0', id: 0, method: 'ping' }), false);
  assert.equal(isJsonRpcNotification({ jsonrpc: '2.0', id: null, method: 'ping' }), false);

  const notFound = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'u3', method: 'no/such/method' });
  assert.equal(notFound.error?.code, -32601);

  const badVersion = await handleMcpJsonRpc({ jsonrpc: '1.0', id: 'u4', method: 'ping' });
  assert.equal(badVersion.error?.code, -32600);
});

test('MCP initialize negotiates a supported protocol version and falls back for unknown ones', async () => {
  for (const version of SUPPORTED_MCP_PROTOCOL_VERSIONS) {
    const res = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: `init-${version}`,
      method: 'initialize',
      params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 'test', version: '0' } },
    });
    assert.equal((res.result as { protocolVersion: string }).protocolVersion, version);
  }
  const legacy = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'init-old',
    method: 'initialize',
    params: { protocolVersion: '1999-01-01' },
  });
  assert.equal((legacy.result as { protocolVersion: string }).protocolVersion, '2024-11-05');
});

test('getAeroVerifyHealth reports resolved kernel binary, python interpreter and actionable hints', () => {
  const health = getAeroVerifyHealth() as {
    ok: boolean;
    hints: string[];
    stack: { cpp20Kernel: { ready: boolean; binary: string }; pythonAgent: { ready: boolean; interpreter: string | null } };
  };
  assert.equal(typeof health.ok, 'boolean');
  assert.ok(Array.isArray(health.hints));
  assert.match(health.stack.cpp20Kernel.binary, /^sitl_kernel(\.exe)?$/);
  if (health.ok) {
    assert.equal(health.hints.length, 0);
    assert.ok(health.stack.pythonAgent.interpreter);
  } else {
    assert.ok(health.hints.length > 0);
  }
});

test('CI gate workflow generator honours a sanitized projectDir (repo-root and sub-folder layouts)', () => {
  assert.equal(sanitizeProjectDir(undefined), 'aeroverify');
  assert.equal(sanitizeProjectDir('.'), '.');
  assert.equal(sanitizeProjectDir('./'), '.');
  assert.equal(sanitizeProjectDir('tools/aeroverify/'), 'tools/aeroverify');
  assert.equal(sanitizeProjectDir('../../etc'), 'aeroverify');
  assert.equal(sanitizeProjectDir('a; rm -rf /'), 'aeroverify');
  const thresholds = {
    minPassScore: 85,
    minPassRatePct: 100,
    requireZeroCrcErrors: true,
    requireZeroGeofenceBreaches: true,
    includeMonteCarlo: true,
    monteCarloRuns: 8,
  };
  const rootYaml = buildGithubActionsYaml(['quadcopter_x'], ['nominal_hover'], thresholds, '.');
  assert.ok(rootYaml.includes('working-directory: .'));
  assert.ok(rootYaml.includes('path: aeroverify-junit.xml'));
  assert.ok(rootYaml.includes('cache-dependency-path: package-lock.json'));
  assert.ok(rootYaml.includes('--monte-carlo 8'));
  assert.ok(!rootYaml.includes('\t'), 'YAML must not contain tabs');
});

test('language: English by default, Turkish on request (kernel, agent, catalog and tool descriptions)', async () => {
  const { withLang } = await import('./i18n.ts');
  const call = (name: string, args: Record<string, unknown>) =>
    handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

  const en = (await call('run_sitl_mission', { scenarioId: 'wind_energy_crisis' })) as any;
  const enSummary = en.result.structuredContent.summary;
  assert.match(enSummary.failureReasons.join(' '), /Battery voltage fell below the safe floor/);
  assert.equal(en.result.structuredContent.scenarioName, 'Strong Headwind & Battery Voltage Sag');

  const tr = (await withLang('tr', () => call('run_sitl_mission', { scenarioId: 'wind_energy_crisis' }))) as any;
  assert.match(tr.result.structuredContent.summary.failureReasons.join(' '), /Batarya voltajı güvenli tabanın/);
  assert.equal(tr.result.structuredContent.scenarioName, 'Şiddetli Karşı Rüzgar & Batarya Voltaj Düşümü');
  // Same physics in both languages
  assert.deepEqual(tr.result.structuredContent.metrics.minBatteryV, en.result.structuredContent.metrics.minBatteryV);

  const agentTr = (await withLang('tr', () =>
    call('run_closed_loop_verify', { scenario: { scenarioId: 'wind_energy_crisis' }, maxIterations: 2 }),
  )) as any;
  assert.match(String(agentTr.result.structuredContent.iterations[0].hypothesis), /Karşı rüzgar altında/);

  const listEn = (await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })) as any;
  const listTr = (await withLang('tr', () => handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))) as any;
  const descEn = listEn.result.tools.find((t: any) => t.name === 'list_scenarios').description;
  const descTr = listTr.result.tools.find((t: any) => t.name === 'list_scenarios').description;
  assert.match(descEn, /^Lists the available/);
  assert.match(descTr, /listeler\.$/);
});

test('Public online demo switches off SITL, network and archive-changing tools only', async () => {
  const { executeMcpTool } = await import('./tool_dispatch.ts');
  const before = process.env.AEROVERIFY_PUBLIC_DEMO;
  process.env.AEROVERIFY_PUBLIC_DEMO = '1';
  try {
    for (const name of ['run_ardupilot_sitl_flight_test', 'run_sitl_fidelity_benchmark', 'stream_mavlink_udp', 'send_mavlink_command', 'record_release_snapshot']) {
      await assert.rejects(executeMcpTool(name, {}), /online demo/, name);
    }
    await assert.rejects(executeMcpTool('bridge_external_sitl', { operation: 'connect' }), /online demo/);
    const status = await executeMcpTool('bridge_external_sitl', { operation: 'status' });
    assert.ok(status && typeof status === 'object');
    const scenarios = await executeMcpTool('list_scenarios', {});
    assert.ok(scenarios);
  } finally {
    if (before === undefined) delete process.env.AEROVERIFY_PUBLIC_DEMO;
    else process.env.AEROVERIFY_PUBLIC_DEMO = before;
  }
});
