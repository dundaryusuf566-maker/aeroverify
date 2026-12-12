/**
 * AeroVerify MCP control plane — public facade.
 *
 * The implementation is split by concern; this module re-exports the original public API so existing
 * imports (server.ts, stdio_server.ts, ci_gate_cli.ts, tests) keep working unchanged:
 *   - mcp_protocol.ts: MCP / JSON-RPC 2.0 protocol constants, message types and helpers.
 *   - scenario_catalog.ts: Verification scenario catalogue and sanitising of untrusted scenario input for the C++ kernel.
 *   - tool_definitions.ts: MCP tool definitions (names, descriptions, JSON input schemas) advertised by tools/list.
 *   - audit_log.ts: In-memory audit log of recent MCP tool calls.
 *   - param_exporters.ts: MAVLink hex-frame inspection and ArduPilot .param / QGC WPL 110 exporters.
 *   - kernel_runner.ts: Runs the C++20 kernel and the Python closed-loop agent as sandboxed subprocesses; health report.
 *   - monte_carlo.ts: Monte Carlo stress testing (seeded domain randomisation, P05/P50/P95 envelopes).
 *   - tool_dispatch.ts: executeMcpTool: dispatches every MCP tool call to its implementation, plus the CI gate adapter.
 * handleMcpJsonRpc (below) routes JSON-RPC requests: initialize, tools/list, tools/call, resources/*.
 */
import { queryRegressionArchive } from './regression_archive.ts';
import {
  type JsonRpcRequest,
  type JsonRpcResponse,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_INFO,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
} from './mcp_protocol.ts';
import { SCENARIO_CATALOG } from './scenario_catalog.ts';
import { MCP_TOOLS } from './tool_definitions.ts';
import { recordAudit } from './audit_log.ts';
import { getAeroVerifyHealth } from './kernel_runner.ts';
import { executeMcpTool } from './tool_dispatch.ts';
import { L, localizeDeep } from './i18n.ts';

// Re-exported building blocks from the specialised modules
export {
  buildTlogBuffer,
  parseAndDiagnoseTlog,
  executeBidirectionalMavlinkCommand,
  streamMavlinkOverLoopbackUdp,
} from './mavlink_protocol.ts';
export {
  analyzeFlightLogBinary,
  buildSampleArdupilotBin,
  buildSamplePx4Ulog,
  type TelemetryExportSample,
} from './flight_log_analyzer.ts';
export {
  connectExternalSitlBridge,
  disconnectExternalSitlBridge,
  getExternalSitlBridgeStatus,
  sendExternalSitlCommand,
  type SitlBridgeProfile,
} from './sitl_udp_bridge.ts';
export {
  AIRFRAME_PROFILES,
  normalizeAirframeType,
  type AirframeType,
  type AirframeProfile,
  type CiGateRequestOptions,
  type CiVerificationGateReport,
} from './ci_gate.ts';
export {
  sanitizePipelineRequest,
  type AutonomousPipelineRequest,
  type AutonomousPipelineReport,
  type PipelinePresetId,
  type PipelineStepKind,
  type PipelineStepResult,
} from './agent_pipeline.ts';
export {
  sanitizeSwarmRequest,
  analyzeSwarmSeparation,
  runSwarmVerification,
  type SwarmPresetId,
  type SwarmDeconflictionStrategy,
  type SwarmVehicleTrack,
  type SwarmPairSeparation,
  type SwarmConflictEvent,
  type SwarmPhaseResult,
  type SwarmVerificationReport,
  type SwarmVerificationRequest,
} from './swarm_verifier.ts';
export {
  formatPx4Params,
  parseParamText,
  diffParamTexts,
  compareFlightVersionSummaries,
  runCompareFlightVersions,
  type Px4ExportInput,
  type ParamDiffRow,
  type MetricDeltaRow,
  type FlightVersionSummary,
  type FlightVersionDiffReport,
  type CompareVersionsRequest,
} from './px4_diff.ts';
export {
  applyBiquadNotchTimeDomain,
  computeRealFftSpectrumDb,
  evalNotchBiquadComplex,
  runFrequencyAndNotchAnalysis,
  type NotchMode,
  type FrequencyAnalysisRequest,
  type BodePoint,
  type FftBinPoint,
  type DetectedSpectralPeak,
  type StabilityMargins,
  type NotchFilterConfig,
  type FrequencyAnalysisReport,
} from './frequency_analyzer.ts';
export {
  buildPresetObstacles,
  computeObstacleClearanceM,
  evaluateTerrainElevationMsl,
  normalizeTerrainPreset,
  runTerrainObstacleVerification,
  sampleTerrainGrid,
  type ObstacleKind,
  type TerrainConflictEvent,
  type TerrainFlightSample,
  type TerrainGridData,
  type TerrainHazardLevel,
  type TerrainObstacle,
  type TerrainPhaseMetrics,
  type TerrainPhaseResult,
  type TerrainPresetId,
  type TerrainVerificationReport,
  type TerrainVerificationRequest,
  type TerrainWaypoint,
} from './terrain_obstacle.ts';
export {
  deleteArchivedRelease,
  diffArchivedReleases,
  evaluateRegressionAlert,
  loadArchiveStore,
  queryRegressionArchive,
  recordReleaseSnapshot,
  type ArchiveQueryFilter,
  type ArchiveQueryResult,
  type ArchiveRegressionAlert,
  type ArchiveTrendPoint,
  type ArchiveVerdict,
  type ArchivedReleaseDiffReport,
  type ArchivedReleaseEntry,
  type RecordReleaseSnapshotInput,
} from './regression_archive.ts';
export {
  AEROVERIFY_ROOT,
  SITL_KERNEL_PATH,
  PYTHON_AGENT_PATH,
  resolveKernelPath,
  resolvePython,
} from './runtime.ts';

export {
  MCP_PROTOCOL_VERSION,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  isJsonRpcNotification,
  getMcpErrorMessage,
  MCP_SERVER_INFO,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from './mcp_protocol.ts';
export {
  type ScenarioDescriptor,
  SCENARIO_CATALOG,
} from './scenario_catalog.ts';
export {
  type McpToolDefinition,
  MCP_TOOLS,
} from './tool_definitions.ts';
export {
  type McpAuditEntry,
  getRecentMcpAuditLog,
} from './audit_log.ts';
export {
  inspectMavlinkHexFrame,
  formatArdupilotParamsTs,
  type MissionWaypointInput,
  formatQgcWaypointsWpl110,
} from './param_exporters.ts';
export {
  getAeroVerifyHealth,
  runSingleSitlMission,
  runClosedLoopVerification,
} from './kernel_runner.ts';
export {
  type MonteCarloRunSample,
  runMonteCarloStress,
} from './monte_carlo.ts';
export {
  executeCiVerificationGate,
  executeMcpTool,
} from './tool_dispatch.ts';
export { crc16Mcrf4xx } from './mavlink_protocol.ts';

export async function handleMcpJsonRpc(req: JsonRpcRequest): Promise<JsonRpcResponse> {
  // Fixed texts (tool descriptions, catalog names) follow the request language.
  return localizeDeep(await handleMcpJsonRpcInner(req));
}

async function handleMcpJsonRpcInner(req: JsonRpcRequest): Promise<JsonRpcResponse> {
  const started = Date.now();
  const id = req.id ?? null;
  const method = typeof req.method === 'string' ? req.method : '';

  if (req.jsonrpc && req.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC version (expected 2.0)' },
    };
  }

  try {
    if (method === 'initialize') {
      const requestedVersion = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '';
      const result = {
        protocolVersion: SUPPORTED_MCP_PROTOCOL_VERSIONS.includes(requestedVersion) ? requestedVersion : MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: MCP_SERVER_INFO,
      };
      recordAudit({
        id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        method,
        durationMs: Date.now() - started,
        ok: true,
        summary: L('MCP session started', 'MCP oturumu başlatıldı'),
      });
      return { jsonrpc: '2.0', id, result };
    }

    if (method === 'notifications/initialized' || method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      recordAudit({
        id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        method,
        durationMs: Date.now() - started,
        ok: true,
        summary: L(`Listed ${MCP_TOOLS.length} MCP tools`, `${MCP_TOOLS.length} MCP aracı listelendi`),
      });
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: 'aeroverify://scenarios/catalog',
              name: L('SITL scenario catalog', 'SITL Senaryo Kataloğu'),
              mimeType: 'application/json',
              description: L('PID, wind/battery and GPS/EKF verification scenario definitions', 'PID, Rüzgar/Batarya ve GPS/EKF doğrulama senaryo tanımları'),
            },
            {
              uri: 'aeroverify://system/health',
              name: L('Hybrid verification system health', 'Hibrit Doğrulama Sistem Sağlığı'),
              mimeType: 'application/json',
              description: L('Status of the C++20 kernel, the Python 3.11 agent and the MCP control plane', 'C++20 çekirdek, Python 3.11 ajan ve MCP kontrol düzlemi durumu'),
            },
            {
              uri: 'aeroverify://archive/releases',
              name: L('Version & regression archive', 'Kalıcı Sürüm & Regresyon Arşivi'),
              mimeType: 'application/json',
              description: L('On-disk version history, trend metrics and regression alert summary', 'Disk tabanlı sürüm geçmişi, trend metrikleri ve regresyon alarm özeti'),
            },
          ],
        },
      };
    }

    if (method === 'resources/read') {
      const uri = String(req.params?.uri ?? '');
      if (uri === 'aeroverify://scenarios/catalog') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(localizeDeep(SCENARIO_CATALOG), null, 2),
              },
            ],
          },
        };
      }
      if (uri === 'aeroverify://system/health') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(getAeroVerifyHealth(), null, 2),
              },
            ],
          },
        };
      }
      if (uri === 'aeroverify://archive/releases') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(localizeDeep(queryRegressionArchive({})), null, 2),
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32002, message: `Resource not found: ${uri}` },
      };
    }

    if (method === 'tools/call') {
      const toolName = String(req.params?.name ?? '');
      const toolArgs =
        req.params?.arguments && typeof req.params.arguments === 'object'
          ? (req.params.arguments as Record<string, unknown>)
          : {};

      if (!MCP_TOOLS.some((tool) => tool.name === toolName)) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName || '(empty)'}` },
        };
      }

      let structured: Record<string, unknown>;
      try {
        structured = localizeDeep(await executeMcpTool(toolName, toolArgs));
      } catch (toolErr) {
        // MCP spec: tool execution failures are reported inside the result with
        // `isError: true` so that the calling model can see and react to them.
        const message = toolErr instanceof Error ? toolErr.message : L('The MCP tool call failed.', 'MCP araç çağrısı başarısız oldu.');
        recordAudit({
          id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          method,
          toolName,
          durationMs: Date.now() - started,
          ok: false,
          summary: message,
        });
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: message }],
            isError: true,
          },
        };
      }
      const durationMs = Date.now() - started;

      recordAudit({
        id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        method,
        toolName,
        durationMs,
        ok: true,
        summary: `${toolName} (${durationMs} ms)`,
      });

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(structured) }],
          structuredContent: structured,
          isError: false,
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : L('The MCP tool call failed.', 'MCP araç çağrısı başarısız oldu.');
    recordAudit({
      id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      method,
      toolName: typeof req.params?.name === 'string' ? req.params.name : undefined,
      durationMs: Date.now() - started,
      ok: false,
      summary: message,
    });
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message },
    };
  }
}
