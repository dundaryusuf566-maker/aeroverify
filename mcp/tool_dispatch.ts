/**
 * executeMcpTool: dispatches every MCP tool call to its implementation, plus the CI gate adapter.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */
import {
  filterTunableParams,
  type FlightTestReport,
  isFlightTestRunning,
  parseArduPilotParamText,
  runArduPilotFlightTest,
} from './ardupilot_flight_test.ts';
import { FIDELITY_SCENARIOS, runSitlFidelityBenchmark } from './sitl_fidelity.ts';
import { PLANE_FIDELITY_SCENARIOS } from './plane_fidelity.ts';
import { detectArduPilotVehicleClass, planeGainRatiosFromPid, runArduPlaneFlightTest } from './plane_flight_test.ts';
import {
  executeBidirectionalMavlinkCommand,
  MAX_TLOG_BYTES,
  parseAndDiagnoseTlog,
  streamMavlinkOverLoopbackUdp,
} from './mavlink_protocol.ts';
import { analyzeFlightLogBinary, MAX_FLIGHT_LOG_BYTES } from './flight_log_analyzer.ts';
import {
  connectExternalSitlBridge,
  disconnectExternalSitlBridge,
  getExternalSitlBridgeStatus,
  sendExternalSitlCommand,
  type SitlBridgeProfile,
} from './sitl_udp_bridge.ts';
import {
  AIRFRAME_PROFILES,
  type CiGateRequestOptions,
  type CiVerificationGateReport,
  normalizeAirframeType,
  runCiVerificationGate,
} from './ci_gate.ts';
import { type AutonomousPipelineRequest, runAutonomousPipeline } from './agent_pipeline.ts';
import { runSwarmVerification, type SwarmVerificationRequest } from './swarm_verifier.ts';
import { type CompareVersionsRequest, formatPx4Params, runCompareFlightVersions } from './px4_diff.ts';
import { type FrequencyAnalysisRequest, runFrequencyAndNotchAnalysis } from './frequency_analyzer.ts';
import { runTerrainObstacleVerification, type TerrainVerificationRequest } from './terrain_obstacle.ts';
import {
  type ArchiveQueryFilter,
  diffArchivedReleases,
  queryRegressionArchive,
  recordReleaseSnapshot,
  type RecordReleaseSnapshotInput,
} from './regression_archive.ts';
import { SCENARIO_CATALOG } from './scenario_catalog.ts';
import {
  type MissionWaypointInput,
  formatArdupilotParamsTs,
  formatQgcWaypointsWpl110,
  inspectMavlinkHexFrame,
} from './param_exporters.ts';
import { runClosedLoopVerification, runSingleSitlMission } from './kernel_runner.ts';
import { runMonteCarloStress } from './monte_carlo.ts';
import { runArduPlaneSitlProbe } from './plane_sitl_probe.ts';
import { L } from './i18n.ts';

export async function executeCiVerificationGate(
  options?: CiGateRequestOptions
): Promise<CiVerificationGateReport> {
  return runCiVerificationGate(options, {
    runVerify: async (scenarioConfig, maxIterations = 5, targetScore = 90) =>
      runClosedLoopVerification({
        scenario: scenarioConfig,
        maxIterations,
        targetScore,
      }),
    runMonteCarlo: async (mcOpts) => {
      const verified = await runClosedLoopVerification({
        scenario: { scenarioId: mcOpts.scenarioId, airframeType: mcOpts.airframeType },
        maxIterations: 5,
        targetScore: 90,
      });
      const verifiedPid =
        (verified.bestRun as Record<string, unknown> | undefined)?.pid ?? {};
      const mcRes = await runMonteCarloStress({
        scenarioId: mcOpts.scenarioId,
        airframeType: mcOpts.airframeType,
        runs: mcOpts.runs,
        pid: mcOpts.useVerifiedConfig ? verifiedPid : undefined,
      });
      const env = (mcRes.envelope ?? {}) as Record<string, number>;
      return {
        runs: Number(mcRes.totalRuns ?? mcOpts.runs),
        summary: {
          passRatePct: Number(mcRes.passRatePct ?? 0),
        },
        percentiles: {
          minBatteryV: { p05: Number(env.p05MinBatteryV ?? 0) },
          maxMotorSaturationPct: { p95: Number(env.p95MotorSatPct ?? 100) },
        },
      };
    },
  });
}

/**
 * Tools switched off in the public online demo (AEROVERIFY_PUBLIC_DEMO=1): they open network sockets, drive an
 * ArduPilot SITL on the host computer, or change shared state (the release archive). Everything else, the C++
 * kernel, the agent, analysis and exports, runs as usual.
 */
const PUBLIC_DEMO_BLOCKED = new Set([
  'bridge_external_sitl',
  'stream_mavlink_udp',
  'send_mavlink_command',
  'run_ardupilot_sitl_flight_test',
  'run_sitl_fidelity_benchmark',
  'probe_arduplane_sitl',
  'record_release_snapshot',
]);

export const isPublicDemo = () => process.env.AEROVERIFY_PUBLIC_DEMO === '1';

export async function executeMcpTool(
  toolName: string,
  args: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  if (isPublicDemo() && PUBLIC_DEMO_BLOCKED.has(toolName) && !(toolName === 'bridge_external_sitl' && String(args.operation ?? 'status') === 'status')) {
    throw new Error(
      L(
        `${toolName} is switched off in the online demo: it needs ArduPilot SITL or network access on your own computer. Install AeroVerify locally (see INSTALL.md) to use it.`,
        `${toolName} çevrimiçi demoda kapalı: kendi bilgisayarınızda ArduPilot SITL veya ağ erişimi gerektirir. Kullanmak için AeroVerify'ı yerel olarak kurun (KURULUM.md).`
      )
    );
  }
  switch (toolName) {
    case 'list_scenarios':
      return { scenarios: SCENARIO_CATALOG };

    case 'run_sitl_mission':
      return runSingleSitlMission(args);

    case 'inject_fault_scenario':
      return runSingleSitlMission(args);

    case 'tune_pid_gains': {
      const scenarioId =
        typeof args.scenarioId === 'string'
          ? args.scenarioId
          : typeof args.scenario === 'string'
            ? args.scenario
            : 'pid_oscillation_step';
      const flatPid: Record<string, unknown> = {};
      for (const k of ['rollP', 'pitchP', 'rateP', 'rateI', 'rateD', 'maxTiltDeg', 'maxCruiseSpeedMps', 'opticalFlowEnabled', 'batteryFailsafeAction', 'gpsFailsafeAction']) {
        if (args[k] !== undefined) flatPid[k] = args[k];
      }
      const pidPayload =
        args.pid && typeof args.pid === 'object'
          ? { ...flatPid, ...(args.pid as Record<string, unknown>) }
          : flatPid;
      const airframeType = typeof args.airframeType === 'string' ? normalizeAirframeType(args.airframeType) : undefined;
      const baseline = await runSingleSitlMission(airframeType ? { scenarioId, airframeType } : { scenarioId });
      const tuned = await runSingleSitlMission({
        scenarioId,
        ...(airframeType ? { airframeType } : {}),
        pid: pidPayload,
      });
      return {
        scenarioId,
        ...(airframeType ? { airframeType } : {}),
        baselineSummary: baseline.summary,
        tunedSummary: tuned.summary,
        baselineMetrics: baseline.metrics,
        tunedMetrics: tuned.metrics,
        tunedPid: tuned.pid,
      };
    }

    case 'inspect_mavlink_frame':
      return inspectMavlinkHexFrame(String(args.hex ?? ''));

    case 'run_closed_loop_verify':
      return runClosedLoopVerification(args);

    case 'export_ardupilot_params': {
      const airframeType = typeof args.airframeType === 'string' ? normalizeAirframeType(args.airframeType) : undefined;
      const paramsText = formatArdupilotParamsTs({
        pid: (args.pid as Record<string, unknown>) ?? {},
        scenarioId: typeof args.scenarioId === 'string' ? args.scenarioId : 'custom',
        airframeType,
        verdict: typeof args.verdict === 'string' ? args.verdict : 'VERIFIED',
        score: typeof args.score === 'number' ? args.score : 100,
        iterations: typeof args.iterations === 'number' ? args.iterations : 1,
      });
      return {
        format: 'ArduPilot .param',
        airframeType: airframeType ?? 'quadcopter_x',
        filename:
          airframeType && airframeType !== 'quadcopter_x'
            ? `aeroverify_${airframeType}_${String(args.scenarioId ?? 'custom').replace(/[^a-z0-9_-]/gi, '_')}.param`
            : `aeroverify_${String(args.scenarioId ?? 'custom').replace(/[^a-z0-9_-]/gi, '_')}.param`,
        content: paramsText,
      };
    }

    case 'run_regression_suite': {
      const maxIterations = Math.max(1, Math.min(6, Number(args.maxIterations ?? 5) || 5));
      const airframeType = typeof args.airframeType === 'string' ? normalizeAirframeType(args.airframeType) : undefined;
      const suiteStarted = Date.now();
      const rows: Array<Record<string, unknown>> = [];
      for (const sc of SCENARIO_CATALOG) {
        const t0 = Date.now();
        const rep = await runClosedLoopVerification({
          scenario: airframeType ? { scenarioId: sc.id, airframeType } : { scenarioId: sc.id },
          maxIterations,
        });
        const bestRun = (rep.bestRun ?? {}) as Record<string, unknown>;
        const metrics = (bestRun.metrics ?? {}) as Record<string, unknown>;
        const mavAudit = (rep.mavlinkAudit ?? {}) as Record<string, unknown>;
        rows.push({
          scenarioId: sc.id,
          scenarioName: sc.name,
          initialVerdict: String(rep.initialVerdict ?? 'FAIL'),
          initialScore: Number(rep.initialScore ?? 0),
          finalVerdict: String(rep.finalVerdict ?? 'FAIL'),
          finalScore: Number(rep.finalScore ?? 0),
          iterations: Number(rep.totalIterations ?? 1),
          converged: Boolean(rep.converged),
          crcIntegrityPct: Number(mavAudit.integrityPct ?? 100),
          minBatteryV: Number(metrics.minBatteryV ?? 0),
          rollOvershootPct: Number(metrics.rollOvershootPct ?? 0),
          maxEkfDriftM: Number(metrics.maxEkfDriftM ?? 0),
          durationMs: Date.now() - t0,
        });
      }
      const passedCount = rows.filter((r) => r.finalVerdict === 'PASS').length;
      return {
        totalScenarios: rows.length,
        passedCount,
        allPassed: passedCount === rows.length,
        totalDurationMs: Date.now() - suiteStarted,
        rows,
      };
    }

    case 'verify_engineering_claims': {
      const scenarioId =
        typeof args.scenarioId === 'string'
          ? args.scenarioId
          : typeof args.scenario === 'string'
            ? args.scenario
            : 'wind_energy_crisis';
      const maxIterations = Math.max(1, Math.min(6, Number(args.maxIterations ?? 5) || 5));
      const airframeType = typeof args.airframeType === 'string' ? normalizeAirframeType(args.airframeType) : undefined;
      const rep = await runClosedLoopVerification({
        scenarioId,
        ...(airframeType ? { airframeType } : {}),
        maxIterations,
      });
      const bestRun = (rep.bestRun ?? {}) as Record<string, unknown>;
      const m = (bestRun.metrics ?? {}) as Record<string, number | boolean>;
      const mav = (rep.mavlinkAudit ?? {}) as Record<string, number>;
      const finalVerdict = String(rep.finalVerdict ?? 'FAIL');
      const finalScore = Number(rep.finalScore ?? 0);
      const minV = Number(m.minBatteryV ?? 0);
      const sat = Number(m.maxMotorSaturationPct ?? 0);
      const overshoot = Number(m.rollOvershootPct ?? 0);
      const osc = Number(m.oscillationIndex ?? 0);
      const drift = Number(m.maxEkfDriftM ?? 0);
      const invalidFrames = Number(mav.corruptedCount ?? mav.invalidFrames ?? 0);
      const integrityPct = Number(mav.integrityPct ?? 100);

      const claims = [
        {
          id: 'safety_envelope',
          status:
            finalVerdict === 'PASS' && !m.crashed && !m.brownout && !m.geofenceBreached && !m.noFlyZoneBreached
              ? 'VERIFIED'
              : 'REFUTED',
          evidence: `verdict=${finalVerdict}, score=${finalScore}/100, fenceBreach=${Boolean(m.geofenceBreached || m.noFlyZoneBreached)}`,
        },
        {
          id: 'attitude_damping',
          status: overshoot <= 18 && osc <= 2.6 ? 'VERIFIED' : 'PARTIAL',
          evidence: `overshoot=${overshoot.toFixed(1)}%, osc=${osc.toFixed(2)}`,
        },
        {
          id: 'energy_margin',
          status: minV >= 12.8 && sat <= 92 ? 'VERIFIED' : 'REFUTED',
          evidence: `minV=${minV.toFixed(2)}V, maxSat=${sat.toFixed(1)}%`,
        },
        {
          id: 'ekf_corridor',
          status: drift <= 3.8 ? 'VERIFIED' : 'REFUTED',
          evidence: `maxEkfDrift=${drift.toFixed(2)}m`,
        },
        {
          id: 'mavlink_crc',
          status: invalidFrames === 0 && integrityPct >= 99.9 ? 'VERIFIED' : 'REFUTED',
          evidence: `crc=${integrityPct.toFixed(1)}%, invalid=${invalidFrames}`,
        },
      ];

      const allVerified = claims.every((c) => c.status === 'VERIFIED');
      const anyRefuted = claims.some((c) => c.status === 'REFUTED');
      return {
        scenarioId,
        finalVerdict,
        finalScore,
        overallSignoff: anyRefuted ? 'NO_GO' : allVerified ? 'GO' : 'CONDITIONAL_GO',
        claims,
      };
    }

    case 'run_monte_carlo_stress':
      return runMonteCarloStress(args);

    case 'send_mavlink_command':
      return executeBidirectionalMavlinkCommand(args) as unknown as Record<string, unknown>;

    case 'analyze_tlog_binary': {
      const b64 = String(args.base64 ?? '').trim();
      if (!b64) throw new Error(L('The base64 field is required.', 'base64 alanı gerekli.'));
      const rawBuf = Buffer.from(b64, 'base64');
      if (rawBuf.length > MAX_TLOG_BYTES) {
        throw new Error(L('The file is larger than the 2 MB limit.', 'Dosya boyutu 2 MB sınırını aşıyor.'));
      }
      return parseAndDiagnoseTlog(rawBuf) as unknown as Record<string, unknown>;
    }

    case 'stream_mavlink_udp': {
      let frames = Array.isArray(args.frames) ? (args.frames as Array<{ hex: string }>) : [];
      if (frames.length === 0) {
        const mission = await runSingleSitlMission({
          scenarioId: typeof args.scenarioId === 'string' ? args.scenarioId : 'nominal_hover',
          durationS: 8,
        });
        frames = Array.isArray(mission.mavlinkFrames) ? (mission.mavlinkFrames as Array<{ hex: string }>) : [];
      }
      const res = await streamMavlinkOverLoopbackUdp({
        host: typeof args.host === 'string' ? args.host : '127.0.0.1',
        port: typeof args.port === 'number' ? args.port : 14550,
        frames,
        verifyWithLoopbackListener: Boolean(args.verifyLoopback || args.verifyWithLoopbackListener),
      });
      return res as unknown as Record<string, unknown>;
    }

    case 'verify_mission_plan': {
      const scenarioInput: Record<string, unknown> = {
        ...args,
        scenarioId: 'mission_geofence_rtl',
      };
      if (!scenarioInput.durationS && Array.isArray(args.waypoints)) {
        // Scale horizon sensibly with number of waypoints
        scenarioInput.durationS = Math.max(26, Math.min(54, args.waypoints.length * 8 + 8));
      }
      const report = await runClosedLoopVerification({
        scenario: scenarioInput,
        maxIterations: Number(args.maxIterations ?? 5) || 5,
        targetScore: Number(args.targetScore ?? 95) || 95,
      });
      const missionSnap = (report.mission ?? (report.bestRun as Record<string, unknown> | undefined)?.mission ?? {}) as {
        waypoints?: MissionWaypointInput[];
      };
      const wps = Array.isArray(missionSnap.waypoints) ? missionSnap.waypoints : [];
      return {
        ...report,
        qgcWaypoints: formatQgcWaypointsWpl110(wps),
        wplFilename: 'aeroverify_mission_verified.waypoints',
      };
    }

    case 'bridge_external_sitl': {
      const op = String(args.operation ?? 'status').toLowerCase();
      if (op === 'connect') {
        const st = await connectExternalSitlBridge({
          profile: (typeof args.profile === 'string' ? args.profile : 'loopback_sim') as SitlBridgeProfile,
          host: typeof args.host === 'string' ? args.host : '127.0.0.1',
          listenPort: typeof args.listenPort === 'number' ? args.listenPort : undefined,
          targetPort: typeof args.targetPort === 'number' ? args.targetPort : undefined,
          emulateAutopilot: args.emulateAutopilot === 'ARDUPILOT' ? 'ARDUPILOT' : 'PX4',
        });
        return st as unknown as Record<string, unknown>;
      }
      if (op === 'disconnect') {
        return disconnectExternalSitlBridge() as unknown as Record<string, unknown>;
      }
      if (op === 'send_command') {
        const reply = await sendExternalSitlCommand({
          action: (typeof args.commandAction === 'string'
            ? args.commandAction
            : typeof args.action === 'string'
              ? args.action
              : 'PARAM_SET') as 'PARAM_SET' | 'COMMAND_LONG' | 'PARAM_REQUEST_LIST',
          paramId: typeof args.paramId === 'string' ? args.paramId : undefined,
          paramValue: typeof args.paramValue === 'number' ? args.paramValue : undefined,
          commandName: typeof args.commandName === 'string' ? args.commandName : undefined,
          param1: typeof args.param1 === 'number' ? args.param1 : undefined,
        });
        return reply as unknown as Record<string, unknown>;
      }
      return getExternalSitlBridgeStatus() as unknown as Record<string, unknown>;
    }

    case 'analyze_flight_log_binary': {
      const b64 = String(args.base64 ?? '').trim();
      if (!b64) throw new Error(L('The base64 field is required.', 'base64 alanı gerekli.'));
      const rawBuf = Buffer.from(b64, 'base64');
      if (rawBuf.length > MAX_FLIGHT_LOG_BYTES) {
        throw new Error(L('The file is larger than the 4 MB safety limit.', 'Dosya boyutu 4 MB güvenlik sınırını aşıyor.'));
      }
      const filename = typeof args.filename === 'string' ? args.filename.slice(0, 120) : undefined;
      return analyzeFlightLogBinary(rawBuf, filename) as unknown as Record<string, unknown>;
    }

    case 'list_airframes':
      return { airframes: AIRFRAME_PROFILES };

    case 'run_ci_verification_gate': {
      const gateReport = await executeCiVerificationGate(args as CiGateRequestOptions);
      return gateReport as unknown as Record<string, unknown>;
    }

    case 'run_autonomous_pipeline': {
      const pipelineReport = await runAutonomousPipeline(
        args as AutonomousPipelineRequest,
        {
          runSingleSitlMission,
          runClosedLoopVerify: runClosedLoopVerification,
          runMonteCarloStress,
          verifyEngineeringClaims: (claimArgs) =>
            executeMcpTool('verify_engineering_claims', claimArgs),
          runCiGate: executeCiVerificationGate,
        }
      );
      return pipelineReport as unknown as Record<string, unknown>;
    }

    case 'verify_swarm_coordination': {
      const swarmReport = await runSwarmVerification(
        args as SwarmVerificationRequest,
        { runSingleSitlMission }
      );
      return swarmReport as unknown as Record<string, unknown>;
    }

    case 'export_px4_params': {
      const airframeType = normalizeAirframeType(args.airframeType);
      const scenarioId = typeof args.scenarioId === 'string' && args.scenarioId.trim() ? args.scenarioId.trim() : 'custom';
      const content = formatPx4Params({
        pid: (args.pid as Record<string, unknown>) ?? {},
        scenarioId,
        airframeType,
        verdict: typeof args.verdict === 'string' ? args.verdict : 'VERIFIED',
        score: typeof args.score === 'number' ? args.score : 100,
        iterations: typeof args.iterations === 'number' ? args.iterations : 1,
        geofenceRadiusM: typeof args.geofenceRadiusM === 'number' ? args.geofenceRadiusM : 50,
        geofenceMaxAltM: typeof args.geofenceMaxAltM === 'number' ? args.geofenceMaxAltM : 30,
      });
      return {
        format: 'PX4 QGC .params (TSV)',
        airframeType,
        filename: `aeroverify_px4_${airframeType}_${scenarioId.replace(/[^a-z0-9_-]/gi, '_')}.params`,
        content,
      };
    }

    case 'compare_flight_versions': {
      const diffReport = await runCompareFlightVersions(
        args as CompareVersionsRequest,
        {
          runClosedLoopVerify: runClosedLoopVerification,
          formatArdupilotParams: formatArdupilotParamsTs,
        }
      );
      return diffReport as unknown as Record<string, unknown>;
    }

    case 'analyze_frequency_and_notch': {
      const freqReport = runFrequencyAndNotchAnalysis(args as FrequencyAnalysisRequest);
      return freqReport as unknown as Record<string, unknown>;
    }

    case 'verify_terrain_obstacles': {
      const terrainReport = runTerrainObstacleVerification(args as TerrainVerificationRequest);
      return terrainReport as unknown as Record<string, unknown>;
    }

    case 'record_release_snapshot': {
      const recorded = recordReleaseSnapshot(args as RecordReleaseSnapshotInput);
      return recorded as unknown as Record<string, unknown>;
    }

    case 'query_regression_archive': {
      const queried = queryRegressionArchive(args as ArchiveQueryFilter);
      return queried as unknown as Record<string, unknown>;
    }

    case 'diff_archived_releases': {
      const entryAId = String(args.entryAId ?? '').trim();
      const entryBId = String(args.entryBId ?? '').trim();
      if (!entryAId || !entryBId) {
        throw new Error(L('diff_archived_releases needs entryAId and entryBId.', 'diff_archived_releases için entryAId ve entryBId zorunludur.'));
      }
      const diff = diffArchivedReleases(entryAId, entryBId);
      return diff as unknown as Record<string, unknown>;
    }

    case 'run_ardupilot_sitl_flight_test': {
      if (isFlightTestRunning()) throw new Error(L('An ArduPilot flight test is already running.', 'Zaten çalışan bir ArduPilot uçuş testi var.'));
      const transport = args.transport === 'udp' ? 'udp' : 'tcp';
      const host = typeof args.host === 'string' ? args.host : '127.0.0.1';
      // A SITL TCP serial port accepts one client: free it if the live bridge is holding it
      const ftPort = typeof args.port === 'number' ? args.port : 5762;
      const bridge = getExternalSitlBridgeStatus();
      if (bridge.connected && bridge.profile === 'ardupilot_tcp' && bridge.targetPort === ftPort) {
        disconnectExternalSitlBridge();
      }
      // ArduCopter (hover test) or ArduPlane (loiter test): asked for, or read from the vehicle's HEARTBEAT
      let vehicleClass: 'copter' | 'plane' = args.vehicle === 'plane' ? 'plane' : 'copter';
      if (args.vehicle !== 'plane' && args.vehicle !== 'copter') {
        const detected = await detectArduPilotVehicleClass({ transport, host, port: typeof args.port === 'number' ? args.port : undefined });
        vehicleClass = detected === 'plane' ? 'plane' : 'copter';
        await new Promise((r) => setTimeout(r, 300));
      }
      const source = String(args.paramSource ?? 'none');
      let params: Record<string, number> = {};
      let gainRatios: Record<string, number> = {};
      let paramOrigin = L('Firmware default gains (no parameter changes)', 'Varsayılan firmware kazançları (parametre değişikliği yok)');
      if (source === 'closed_loop') {
        const scenarioId = typeof args.scenarioId === 'string' ? args.scenarioId : 'pid_oscillation_step';
        const airframeType = vehicleClass === 'plane' ? 'fixed_wing' : 'quadcopter_x';
        const verify = await runClosedLoopVerification({ scenario: { scenarioId, airframeType } });
        if (vehicleClass === 'plane') {
          const best = (verify.bestRun ?? {}) as Record<string, unknown>;
          gainRatios = planeGainRatiosFromPid((best.pid ?? {}) as Record<string, unknown>);
        } else {
          params = filterTunableParams(parseArduPilotParamText(String(verify.ardupilotParams ?? ''))).accepted;
        }
        paramOrigin = L(
          `AeroVerify closed-loop gains (${airframeType}, ${scenarioId}: ${verify.initialVerdict} → ${verify.finalVerdict})`,
          `AeroVerify kapalı döngü kazançları (${airframeType}, ${scenarioId}: ${verify.initialVerdict} → ${verify.finalVerdict})`
        );
      } else if (source === 'custom') {
        const fromText = typeof args.paramText === 'string' ? parseArduPilotParamText(args.paramText.slice(0, 20_000)) : {};
        const fromObj = args.params && typeof args.params === 'object' && !Array.isArray(args.params) ? (args.params as Record<string, number>) : {};
        params = { ...fromText, ...fromObj };
        paramOrigin = L('Custom parameter set', 'Özel parametre seti');
      }
      const num = (k: string) => (typeof args[k] === 'number' ? (args[k] as number) : undefined);
      const report: FlightTestReport =
        vehicleClass === 'plane'
          ? await runArduPlaneFlightTest({
              transport,
              host,
              port: num('port'),
              takeoffAltM: num('takeoffAltM'),
              loiterS: num('loiterS') ?? num('hoverS'),
              stepAltM: num('stepAltM'),
              params,
              gainRatios,
              restoreParams: args.restoreParams !== false,
            })
          : await runArduPilotFlightTest({
              transport,
              host,
              port: num('port'),
              takeoffAltM: num('takeoffAltM'),
              hoverS: num('hoverS'),
              stepNorthM: num('stepNorthM'),
              params,
              restoreParams: args.restoreParams !== false,
            });
      return { ...report, paramOrigin } as unknown as Record<string, unknown>;
    }

    case 'run_sitl_fidelity_benchmark': {
      const scenarios = Array.isArray(args.scenarios)
        ? (args.scenarios as unknown[]).map(String).filter((id) => id in FIDELITY_SCENARIOS || id in PLANE_FIDELITY_SCENARIOS).slice(0, 5)
        : undefined;
      const port = typeof args.port === 'number' ? args.port : 5762;
      const bridge = getExternalSitlBridgeStatus();
      if (bridge.connected && bridge.profile === 'ardupilot_tcp' && bridge.targetPort === port) {
        disconnectExternalSitlBridge();
      }
      const report = await runSitlFidelityBenchmark({
        scenarios,
        port,
        host: typeof args.host === 'string' ? args.host : '127.0.0.1',
        kernelRunner: runSingleSitlMission,
      });
      return report as unknown as Record<string, unknown>;
    }

    case 'probe_arduplane_sitl': {
      const port = typeof args.port === 'number' ? args.port : 5762;
      const bridge = getExternalSitlBridgeStatus();
      if (bridge.connected && bridge.profile === 'ardupilot_tcp' && bridge.targetPort === port) {
        disconnectExternalSitlBridge();
      }
      const report = await runArduPlaneSitlProbe({
        port,
        host: typeof args.host === 'string' ? args.host : '127.0.0.1',
        windMps: typeof args.windMps === 'number' ? args.windMps : undefined,
        profile: args.profile === 'performance' ? 'performance' : 'takeoff_wind',
      });
      return report as unknown as Record<string, unknown>;
    }

    default:
      throw new Error(L(`Unknown MCP tool: ${toolName}`, `Bilinmeyen MCP aracı: ${toolName}`));
  }
}
