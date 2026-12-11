import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  AEROVERIFY_ROOT,
  PYTHON_AGENT_PATH,
  SITL_KERNEL_PATH,
  childProcessEnv,
  resolveKernelPath,
  resolvePython,
} from './runtime.ts';
import {
  filterTunableParams,
  isFlightTestRunning,
  parseArduPilotParamText,
  runArduPilotFlightTest,
  type FlightTestReport,
} from './ardupilot_flight_test.ts';
import { FIDELITY_SCENARIOS, runSitlFidelityBenchmark } from './sitl_fidelity.ts';
import {
  CRC_EXTRA_TABLE,
  MSG_NAME_TABLE,
  crc16Mcrf4xx,
  executeBidirectionalMavlinkCommand,
  parseAndDiagnoseTlog,
  streamMavlinkOverLoopbackUdp,
  buildTlogBuffer,
  MAX_TLOG_BYTES,
} from './mavlink_protocol.ts';
import {
  analyzeFlightLogBinary,
  buildSampleArdupilotBin,
  buildSamplePx4Ulog,
  MAX_FLIGHT_LOG_BYTES,
  type TelemetryExportSample,
} from './flight_log_analyzer.ts';
import {
  connectExternalSitlBridge,
  disconnectExternalSitlBridge,
  getExternalSitlBridgeStatus,
  sendExternalSitlCommand,
  type SitlBridgeProfile,
} from './sitl_udp_bridge.ts';
import {
  AIRFRAME_PROFILES,
  normalizeAirframeType,
  runCiVerificationGate,
  type AirframeProfile,
  type AirframeType,
  type CiGateRequestOptions,
  type CiVerificationGateReport,
} from './ci_gate.ts';
import {
  runAutonomousPipeline,
  sanitizePipelineRequest,
  type AutonomousPipelineReport,
  type AutonomousPipelineRequest,
  type PipelinePresetId,
  type PipelineStepKind,
  type PipelineStepResult,
} from './agent_pipeline.ts';
import {
  analyzeSwarmSeparation,
  runSwarmVerification,
  sanitizeSwarmRequest,
  type SwarmConflictEvent,
  type SwarmDeconflictionStrategy,
  type SwarmPairSeparation,
  type SwarmPhaseResult,
  type SwarmPresetId,
  type SwarmVerificationReport,
  type SwarmVerificationRequest,
  type SwarmVehicleTrack,
} from './swarm_verifier.ts';
import {
  compareFlightVersionSummaries,
  diffParamTexts,
  formatPx4Params,
  parseParamText,
  runCompareFlightVersions,
  type CompareVersionsRequest,
  type FlightVersionDiffReport,
  type FlightVersionSummary,
  type MetricDeltaRow,
  type ParamDiffRow,
  type Px4ExportInput,
} from './px4_diff.ts';
import {
  applyBiquadNotchTimeDomain,
  computeRealFftSpectrumDb,
  evalNotchBiquadComplex,
  runFrequencyAndNotchAnalysis,
  type BodePoint,
  type DetectedSpectralPeak,
  type FftBinPoint,
  type FrequencyAnalysisReport,
  type FrequencyAnalysisRequest,
  type NotchFilterConfig,
  type NotchMode,
  type StabilityMargins,
} from './frequency_analyzer.ts';
import {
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
import {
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
  buildTlogBuffer,
  parseAndDiagnoseTlog,
  executeBidirectionalMavlinkCommand,
  streamMavlinkOverLoopbackUdp,
  analyzeFlightLogBinary,
  buildSampleArdupilotBin,
  buildSamplePx4Ulog,
  connectExternalSitlBridge,
  disconnectExternalSitlBridge,
  getExternalSitlBridgeStatus,
  sendExternalSitlCommand,
  AIRFRAME_PROFILES,
  normalizeAirframeType,
  sanitizePipelineRequest,
  sanitizeSwarmRequest,
  analyzeSwarmSeparation,
  runSwarmVerification,
  formatPx4Params,
  parseParamText,
  diffParamTexts,
  compareFlightVersionSummaries,
  runCompareFlightVersions,
  type TelemetryExportSample,
  type SitlBridgeProfile,
  type AirframeType,
  type AirframeProfile,
  type CiGateRequestOptions,
  type CiVerificationGateReport,
  type AutonomousPipelineRequest,
  type AutonomousPipelineReport,
  type PipelinePresetId,
  type PipelineStepKind,
  type PipelineStepResult,
  type SwarmPresetId,
  type SwarmDeconflictionStrategy,
  type SwarmVehicleTrack,
  type SwarmPairSeparation,
  type SwarmConflictEvent,
  type SwarmPhaseResult,
  type SwarmVerificationReport,
  type SwarmVerificationRequest,
  type Px4ExportInput,
  type ParamDiffRow,
  type MetricDeltaRow,
  type FlightVersionSummary,
  type FlightVersionDiffReport,
  type CompareVersionsRequest,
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
};

export {
  AEROVERIFY_ROOT,
  SITL_KERNEL_PATH,
  PYTHON_AGENT_PATH,
  resolveKernelPath,
  resolvePython,
};

export const MCP_PROTOCOL_VERSION = '2024-11-05';
/** Protocol revisions this server can speak; the client's requested version is echoed when supported. */
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18'];

/** JSON-RPC 2.0: a request without an `id` member is a notification and must not be answered. */
export function isJsonRpcNotification(req: unknown): boolean {
  return Boolean(req && typeof req === 'object' && !Array.isArray(req) && !('id' in (req as object)));
}

/** Returns the human-readable error text from either a JSON-RPC error or an MCP `isError` tool result. */
export function getMcpErrorMessage(res: JsonRpcResponse): string | null {
  if (res.error) return res.error.message;
  const result = res.result as { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
  if (result?.isError) return result.content?.[0]?.text ?? 'MCP araç çağrısı başarısız oldu.';
  return null;
}
export const MCP_SERVER_INFO = {
  name: 'aeroverify-mcp-control-plane',
  version: '1.13.0',
};

const MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const ALLOWED_SCENARIOS = new Set([
  'nominal_hover',
  'pid_oscillation_step',
  'wind_energy_crisis',
  'gps_denied_urban',
  'actuator_sensor_fault',
  'mission_geofence_rtl',
  'custom',
]);

export interface ScenarioDescriptor {
  id: string;
  name: string;
  category: 'PID' | 'WIND_ENERGY' | 'GPS_EKF' | 'ACTUATOR_SENSOR' | 'MISSION_GEOFENCE' | 'NOMINAL';
  difficulty: 'Düşük' | 'Orta' | 'Kritik';
  summary: string;
  faultSummary: string;
  passCriteria: string[];
}

export const SCENARIO_CATALOG: ScenarioDescriptor[] = [
  {
    id: 'pid_oscillation_step',
    name: 'Agresif PID Salınım & Step Yanıtı Testi',
    category: 'PID',
    difficulty: 'Kritik',
    summary: '16° roll adım komutunda aşırı yüksek dış açı kazancı ve zayıf D sönümlemesi ile salınım testi.',
    faultSummary: 'rollP=11.5, rateP=0.11, rateI=0.42, rateD=0.0002 (yetersiz faz marjı)',
    passCriteria: ['Roll overshoot <= %16', 'Yerleşme süresi <= 2.0 s', 'Salınım indeksi <= 14', 'Motor doyumu <= %94'],
  },
  {
    id: 'wind_energy_crisis',
    name: 'Şiddetli Karşı Rüzgar & Batarya Voltaj Düşümü',
    category: 'WIND_ENERGY',
    difficulty: 'Kritik',
    summary: '58 km/sa tepe rüzgar hamlesinde %60 SoC ve 0.25 kg faydalı yükle karşı rüzgara tırmanış enerji krizi.',
    faultSummary: '-9.5 m/s sürekli karşı rüzgar + -6.5 m/s gust, 0.048Ω iç direnç, batteryFailsafeAction=NONE',
    passCriteria: ['Min batarya >= 12.8 V', 'Motor itki doyumu <= %92', 'İrtifa hatası <= 3.5 m', 'Brownout/çarpışma yok'],
  },
  {
    id: 'gps_denied_urban',
    name: 'Kentsel Kanyon GPS Kesintisi & EKF Sapması',
    category: 'GPS_EKF',
    difficulty: 'Kritik',
    summary: '11 saniyelik tam GPS kaybı (0 uydu) ve IMU ivmeölçer önyargısı altında koridor içi konum koruma testi.',
    faultSummary: 't=4s..15s arası GPS fix=0, IMU bias=0.18 m/s², opticalFlowEnabled=false, gpsFailsafeAction=NONE',
    passCriteria: ['Max EKF yatay sapma <= 3.8 m', 'EKF varyansı kontrollü', 'Çarpışma yok'],
  },
  {
    id: 'actuator_sensor_fault',
    name: 'Motor Güç Kaybı, Barometre Kayması & Pusula Paraziti',
    category: 'ACTUATOR_SENSOR',
    difficulty: 'Kritik',
    summary: 'Motor M2 %22 itki kaybı, +0.34 m/s barometre irtifa kayması, +28° manyetik pusula sapması ve rüzgar kesmesi.',
    faultSummary: 'M2 verim=%78 (t=2.5s), Baro drift=+0.34 m/s, Pusula bias=+28°, Rangefinder/GSF/Mixer=OFF',
    passCriteria: ['Motor doyumu <= %92', 'İrtifa hatası <= 3.0 m', 'Yaw hatası <= 14°', 'Çarpışma yok'],
  },
  {
    id: 'mission_geofence_rtl',
    name: 'Çoklu Waypoint Görevi, Geofence & Yasak Bölge Kaçınması',
    category: 'MISSION_GEOFENCE',
    difficulty: 'Kritik',
    summary: '4 noktalı tarama rotası, 46 m silindirik geofence, 26 m tavan ve rota üzerindeki dairesel Yasak Bölge (NFZ) etrafında kaçınma testi.',
    faultSummary: 'NFZ (28N, 14E, R=7.5m) doğrudan WP1->WP2 bacağını keser; geofenceAction=NONE',
    passCriteria: ['0 Geofence & NFZ ihlali', '4/4 Waypoint ulaşımı', 'Min NFZ mesafesi > 0 m', 'MAVLink MISSION_ITEM_INT/ACK %100 CRC'],
  },
  {
    id: 'nominal_hover',
    name: 'Nominal Uçuş & Referans Doğrulama',
    category: 'NOMINAL',
    difficulty: 'Düşük',
    summary: 'Hafif rüzgar ve aktif ECO_RTL + Optik Akış yedeklemeleri ile referans waypoint uçuş doğrulaması.',
    faultSummary: 'Arıza enjeksiyonu yok (Referans baz çizgi)',
    passCriteria: ['Tüm zarf kriterleri 100/100 PASS', 'MAVLink v2 CRC %100 geçerli'],
  },
];

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_scenarios',
    description: 'Mevcut MAVLink/SITL doğrulama senaryolarını, arıza profillerini ve güvenlik zarfı ölçütlerini listeler.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'run_sitl_mission',
    description: 'Derlenmiş C++20 400 Hz RK4 6-DoF SITL çekirdeğinde tek bir uçuş simülasyonu çalıştırır; telemetri, olaylar ve CRC doğrulamalı MAVLink v2 paketleri döndürür.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: {
          type: 'string',
          enum: [
            'nominal_hover',
            'pid_oscillation_step',
            'wind_energy_crisis',
            'gps_denied_urban',
            'actuator_sensor_fault',
            'mission_geofence_rtl',
            'custom',
          ],
        },
        pid: { type: 'object', description: 'İsteğe bağlı PID ve failsafe parametre geçersiz kılmaları' },
        durationS: { type: 'number', minimum: 4, maximum: 60 },
        seed: { type: 'integer', minimum: 1 },
      },
      required: ['scenarioId'],
    },
  },
  {
    name: 'inject_fault_scenario',
    description: 'Özel rüzgar/gust, batarya SoC/iç direnç, GPS kesintisi veya roll adım arızası enjekte ederek C++20 SITL doğrulaması çalıştırır.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: { type: 'string' },
        windNorthMps: { type: 'number', minimum: -25, maximum: 25 },
        gustNorthMps: { type: 'number', minimum: -20, maximum: 20 },
        gustStartS: { type: 'number' },
        gustDurationS: { type: 'number', minimum: 0, maximum: 30 },
        initialSoc: { type: 'number', minimum: 0.15, maximum: 1.0 },
        internalResistanceOhm: { type: 'number', minimum: 0.01, maximum: 0.2 },
        gpsDropoutStartS: { type: 'number' },
        gpsDropoutDurationS: { type: 'number', minimum: 0, maximum: 30 },
        imuAccelBiasMps2: { type: 'number', minimum: 0, maximum: 0.8 },
        stepRollDeg: { type: 'number', minimum: -35, maximum: 35 },
        pid: { type: 'object' },
      },
    },
  },
  {
    name: 'tune_pid_gains',
    description: 'Belirli PID ve failsafe parametrelerini uygulayarak taban (baseline) uçuşa göre metrik iyileşmesini hesaplar.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: { type: 'string' },
        pid: { type: 'object' },
      },
      required: ['scenarioId', 'pid'],
    },
  },
  {
    name: 'inspect_mavlink_frame',
    description: 'Hex kodlanmış ham MAVLink v2 ikili çerçevesini bağımsız CRC-16/MCRF4XX (X.25) ile çözer ve doğrular.',
    inputSchema: {
      type: 'object',
      properties: {
        hex: { type: 'string', description: '0xFD ile başlayan hex kodlu MAVLink v2 paketi' },
      },
      required: ['hex'],
    },
  },
  {
    name: 'run_closed_loop_verify',
    description: 'Python 3.11 Kapalı Döngü Doğrulama Ajanını başlatır: C++20 SITL -> MAVLink CRC denetimi -> kök neden & hipotez -> parametre revizyonu -> PASS yakınsaması + ArduCopter .param çıktısı.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: {
          type: 'string',
          enum: [
            'nominal_hover',
            'pid_oscillation_step',
            'wind_energy_crisis',
            'gps_denied_urban',
            'actuator_sensor_fault',
            'mission_geofence_rtl',
            'custom',
          ],
        },
        scenario: { type: 'object', description: 'İsteğe bağlı özel senaryo/arıza parametreleri' },
        maxIterations: { type: 'integer', minimum: 1, maximum: 6, default: 5 },
        targetScore: { type: 'integer', minimum: 70, maximum: 100, default: 90 },
      },
    },
  },
  {
    name: 'export_ardupilot_params',
    description: 'Doğrulanmış PID ve failsafe ayarlarını ArduCopter / Mission Planner uyumlu .param metnine dönüştürür.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: { type: 'string' },
        verdict: { type: 'string' },
        score: { type: 'number' },
        iterations: { type: 'integer' },
        pid: { type: 'object' },
      },
      required: ['pid'],
    },
  },
  {
    name: 'run_regression_suite',
    description: 'Tüm 6 SITL doğrulama senaryosunu (PID, Rüzgar/Batarya, GPS/EKF, Motor/Baro/Pusula, Çoklu Waypoint/Geofence, Nominal) ardışık olarak kapalı döngü doğrulamasından geçirir ve regresyon benchmark matrisi döndürür.',
    inputSchema: {
      type: 'object',
      properties: {
        maxIterations: { type: 'integer', minimum: 1, maximum: 6, default: 5 },
      },
    },
  },
  {
    name: 'verify_engineering_claims',
    description: 'Bir senaryo üzerinde kapalı döngü doğrulama sonucunu 3-Uzmanlı GNC Konseyi (Kontrol, Enerji, Navigasyon/CRC) ve 5 fiziksel kanıt kuralına göre denetler; GO / CONDITIONAL_GO / NO_GO onayı üretir.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: {
          type: 'string',
          enum: ['nominal_hover', 'pid_oscillation_step', 'wind_energy_crisis', 'gps_denied_urban', 'actuator_sensor_fault', 'mission_geofence_rtl', 'custom'],
        },
        maxIterations: { type: 'integer', minimum: 1, maximum: 6, default: 5 },
      },
    },
  },
  {
    name: 'run_monte_carlo_stress',
    description: 'Rüzgar, gust, faydalı yük, batarya SoC/iç direnç ve motor verimi dağılımları üzerinde N adet rastgele C++20 SITL uçuşu koşturup istatistiksel P50/P95 güvenlik zarfı ve geçme oranı (%) hesaplar.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: {
          type: 'string',
          enum: ['nominal_hover', 'pid_oscillation_step', 'wind_energy_crisis', 'gps_denied_urban', 'actuator_sensor_fault', 'mission_geofence_rtl', 'custom'],
        },
        runs: { type: 'integer', minimum: 4, maximum: 40, default: 16 },
        seed: { type: 'integer', minimum: 1, default: 100 },
        pid: { type: 'object', description: 'İsteğe bağlı doğrulanmış PID/failsafe yapılandırması' },
      },
    },
  },
  {
    name: 'send_mavlink_command',
    description: 'Çift yönlü MAVLink v2 komutu (#23 PARAM_SET, #76 COMMAND_LONG veya #73 MISSION_ITEM_INT) kodlayıp araçtan gerçek #22 PARAM_VALUE / #77 COMMAND_ACK / #47 MISSION_ACK yanıtı alır.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['PARAM_SET', 'COMMAND_LONG', 'MISSION_ITEM_INT'] },
        paramId: { type: 'string' },
        paramValue: { type: 'number' },
        commandName: { type: 'string' },
        param1: { type: 'number' },
        seq: { type: 'integer' },
        latDeg: { type: 'number' },
        lonDeg: { type: 'number' },
        altM: { type: 'number' },
      },
      required: ['action'],
    },
  },
  {
    name: 'analyze_tlog_binary',
    description: 'Base64 kodlu Mission Planner / QGroundControl .tlog ikili dosyasını çözer; CRC bütünlüğü, batarya çökmesi, GPS kesintisi, EKF varyansı ve Log-to-SITL Replay senaryosu üretir.',
    inputSchema: {
      type: 'object',
      properties: {
        base64: { type: 'string', description: 'Base64 kodlu .tlog ikili içeriği (maks 2 MB)' },
      },
      required: ['base64'],
    },
  },
  {
    name: 'stream_mavlink_udp',
    description: 'Güvenli yalnızca-loopback (127.0.0.1 / localhost) UDP soketi üzerinden gerçek ikili 0xFD MAVLink v2 paketlerini (varsayılan port 14550) yayınlar.',
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'string', default: '127.0.0.1' },
        port: { type: 'integer', minimum: 1024, maximum: 65535, default: 14550 },
        scenarioId: { type: 'string', default: 'nominal_hover' },
        verifyLoopback: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'verify_mission_plan',
    description: 'Özel çoklu Waypoint rotası, silindirik Geofence ve dairesel Yasak Bölgeler (NFZ) üzerinde C++20/Python kapalı döngü doğrulaması koşturur; doğrulanmış rota, ArduCopter .param ve QGroundControl WPL 110 (.waypoints) çıktısı üretir.',
    inputSchema: {
      type: 'object',
      properties: {
        waypoints: { type: 'array', description: 'En fazla 12 adet {northM, eastM, altM, holdS} hedef noktası' },
        noFlyZones: { type: 'array', description: 'En fazla 6 adet {centerNorthM, centerEastM, radiusM} dairesel yasak bölge' },
        geofenceRadiusM: { type: 'number', minimum: 10, maximum: 400, default: 46 },
        geofenceMaxAltM: { type: 'number', minimum: 8, maximum: 140, default: 26 },
        windNorthMps: { type: 'number', minimum: -20, maximum: 20 },
        windEastMps: { type: 'number', minimum: -20, maximum: 20 },
        initialSoc: { type: 'number', minimum: 0.2, maximum: 1.0 },
        durationS: { type: 'number', minimum: 12, maximum: 60 },
        maxIterations: { type: 'integer', minimum: 1, maximum: 6, default: 5 },
      },
    },
  },
  {
    name: 'bridge_external_sitl',
    description: 'Harici PX4 (UDP 14540/14580), ArduPilot (UDP 14550 veya Mission Planner SITL TCP 5762/5763) ile yalnızca yerel loopback (127.0.0.1) üzerinden canlı çift yönlü MAVLink v2 oturumu yönetir (connect, status, send_command, disconnect).',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['status', 'connect', 'send_command', 'disconnect'], default: 'status' },
        profile: { type: 'string', enum: ['px4', 'ardupilot', 'ardupilot_tcp', 'loopback_sim'], default: 'loopback_sim' },
        host: { type: 'string', default: '127.0.0.1' },
        listenPort: { type: 'integer' },
        targetPort: { type: 'integer' },
        emulateAutopilot: { type: 'string', enum: ['PX4', 'ARDUPILOT'] },
        commandAction: { type: 'string', enum: ['PARAM_SET', 'COMMAND_LONG', 'PARAM_REQUEST_LIST'] },
        paramId: { type: 'string' },
        paramValue: { type: 'number' },
        commandName: { type: 'string' },
      },
    },
  },
  {
    name: 'analyze_flight_log_binary',
    description: 'ArduPilot DataFlash (.bin, 0xA3 0x95), PX4 ULog (.ulg, ULog\\x01\\x12\\x35) veya MAVLink (.tlog) ikili uçuş kayıtlarını otomatik algılayıp titreşim, clipping, motor dengesizliği, batarya, GPS ve EKF anomalilerini teşhis ederek SITL yeniden canlandırma senaryosu üretir.',
    inputSchema: {
      type: 'object',
      properties: {
        base64: { type: 'string', description: 'Base64 kodlu .bin, .ulg veya .tlog ikili dosya içeriği (maks 4 MB)' },
        filename: { type: 'string', description: 'İsteğe bağlı orijinal dosya adı' },
      },
      required: ['base64'],
    },
  },
  {
    name: 'list_airframes',
    description: 'C++20 400 Hz RK4 çekirdeğinde desteklenen çoklu gövde / araç profillerini (Quadcopter X4, Hexacopter H6, Sabit Kanat, QuadPlane VTOL) fiziksel parametreleri ve MAVLink MAV_TYPE kimlikleriyle listeler.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'run_ci_verification_gate',
    description: 'Seçili hava aracı gövdeleri x SITL senaryoları üzerinde otomatik CI/CD doğrulama kapısı (PASS/FAIL, çıkış kodu 0/1) koşturur; hazır JUnit XML ve GitHub Actions iş akışı YAML çıktısı üretir.',
    inputSchema: {
      type: 'object',
      properties: {
        airframes: {
          type: 'array',
          description: 'Test edilecek gövde kimlikleri (quadcopter_x, hexacopter_heavy, fixed_wing, vtol_quadplane)',
        },
        scenarios: {
          type: 'array',
          description: 'Test edilecek SITL senaryo kimlikleri',
        },
        minPassScore: { type: 'integer', minimum: 50, maximum: 100, default: 85 },
        minPassRatePct: { type: 'integer', minimum: 50, maximum: 100, default: 100 },
        includeMonteCarlo: { type: 'boolean', default: false },
        monteCarloRuns: { type: 'integer', minimum: 6, maximum: 20, default: 8 },
        projectDir: {
          type: 'string',
          default: 'aeroverify',
          description: 'Üretilen GitHub Actions iş akışında projenin depo içi klasörü ("." = depo kökü)',
        },
      },
    },
  },
  {
    name: 'run_autonomous_pipeline',
    description: 'Tek çağrıda çok adımlı otonom mühendislik doğrulama zinciri yürütür: Uçuş kaydı analizi (.bin/.ulg) -> Kapalı Döngü SITL -> Doğrulanmış PID ile Monte Carlo P05/P95 -> 3-Uzmanlı GNC Konseyi -> CI/CD Sürüm Kapısı + Birleşik Sertifika (.md).',
    inputSchema: {
      type: 'object',
      properties: {
        preset: {
          type: 'string',
          enum: ['full_release_chain', 'log_to_release_chain', 'rapid_tune_chain'],
          default: 'full_release_chain',
        },
        steps: {
          type: 'array',
          description: 'İsteğe bağlı özel adım sırası (analyze_log, closed_loop_verify, monte_carlo_stress, gnc_council, ci_release_gate)',
        },
        airframeType: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
          default: 'quadcopter_x',
        },
        scenarioId: {
          type: 'string',
          enum: ['nominal_hover', 'pid_oscillation_step', 'wind_energy_crisis', 'gps_denied_urban', 'actuator_sensor_fault', 'mission_geofence_rtl'],
          default: 'wind_energy_crisis',
        },
        logFormat: { type: 'string', enum: ['bin', 'ulg'], default: 'bin' },
        monteCarloRuns: { type: 'integer', minimum: 6, maximum: 20, default: 10 },
        minPassScore: { type: 'integer', minimum: 50, maximum: 100, default: 85 },
      },
    },
  },
  {
    name: 'verify_swarm_coordination',
    description: '2-5 adet İHA için çoklu araç C++20 SITL çarpışma önleme ve 3B ayrıştırma doğrulaması yürütür (Taban çakışma tespiti -> Hibrit 3B / İrtifa Katmanlama / Yanal Koridor ayrıştırması, çiftler arası minimum 3B mesafe matrisi ve NFZ/MAVLink CRC denetimi).',
    inputSchema: {
      type: 'object',
      properties: {
        preset: {
          type: 'string',
          enum: ['crossing_corridor', 'v_formation_nfz', 'perimeter_swarm'],
          default: 'crossing_corridor',
        },
        strategy: {
          type: 'string',
          enum: ['hybrid_3d', 'altitude_layering', 'lateral_offset'],
          default: 'hybrid_3d',
        },
        vehicleCount: { type: 'integer', minimum: 2, maximum: 5, default: 3 },
        minSeparationM: { type: 'number', minimum: 4, maximum: 20, default: 8 },
        airframeType: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
          default: 'quadcopter_x',
        },
        windNorthMps: { type: 'number', minimum: -14, maximum: 14, default: -3.5 },
        seed: { type: 'integer', minimum: 1, maximum: 99999, default: 420 },
      },
    },
  },
  {
    name: 'export_px4_params',
    description: 'Doğrulanmış PID, failsafe, EKF2 ve Geofence kazançlarını QGroundControl uyumlu 5-sütunlu PX4 .params (TSV) formatında dışa aktarır (SYS_AUTOSTART, MC_*, MPC_*, VT_*, FW_*, BAT1_*, EKF2_*, GF_*).',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: { type: 'string', default: 'wind_energy_crisis' },
        airframeType: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
          default: 'quadcopter_x',
        },
        pid: { type: 'object' },
        verdict: { type: 'string', default: 'PASS' },
        score: { type: 'number', default: 100 },
        iterations: { type: 'integer', default: 2 },
        geofenceRadiusM: { type: 'number', default: 50 },
        geofenceMaxAltM: { type: 'number', default: 30 },
      },
    },
  },
  {
    name: 'compare_flight_versions',
    description: 'İki farklı hava aracı gövdesi, senaryo veya Taban vs Doğrulanmış sürümü gerçek C++20/Python kapalı döngü doğrulamayla karşılaştırır; 9 fiziksel KPI farkı, ArduPilot .param + PX4 .params satır farkları (Diff) ve Markdown rapor üretir.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: {
          type: 'string',
          enum: ['nominal_hover', 'pid_oscillation_step', 'wind_energy_crisis', 'gps_denied_urban', 'actuator_sensor_fault', 'mission_geofence_rtl'],
          default: 'wind_energy_crisis',
        },
        airframeA: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
          default: 'quadcopter_x',
        },
        airframeB: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
          default: 'vtol_quadplane',
        },
        modeA: { type: 'string', enum: ['baseline', 'verified'], default: 'verified' },
        modeB: { type: 'string', enum: ['baseline', 'verified'], default: 'verified' },
        labelA: { type: 'string' },
        labelB: { type: 'string' },
      },
    },
  },
  {
    name: 'analyze_frequency_and_notch',
    description: 'Bode açık çevrim faz/kazanç marjı (PM°, GM dB, kapalı çevrim bant genişliği, Ms) ve 400 Hz Radix-2 FFT jiroskop titreşim spektrumu + harmonik çentik filtre (INS_HNTCH_* / IMU_GYRO_NF*) tasarımı yürütür.',
    inputSchema: {
      type: 'object',
      properties: {
        airframeType: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
          default: 'quadcopter_x',
        },
        scenarioId: { type: 'string', default: 'pid_oscillation_step' },
        axis: { type: 'string', enum: ['roll', 'pitch'], default: 'roll' },
        notchMode: {
          type: 'string',
          enum: ['auto_harmonic', 'manual', 'disabled'],
          default: 'auto_harmonic',
        },
        notchCenterHz: { type: 'number', minimum: 20, maximum: 175 },
        notchBandwidthHz: { type: 'number', minimum: 4, maximum: 60 },
        notchHarmonics: { type: 'integer', minimum: 1, maximum: 3, default: 2 },
        notchAttenuationDb: { type: 'number', minimum: 10, maximum: 45, default: 32 },
        gyroLpfHz: { type: 'number', minimum: 16, maximum: 90 },
        hoverThrottlePct: { type: 'number', minimum: 25, maximum: 88, default: 52 },
        propImbalancePct: { type: 'number', minimum: 0, maximum: 100, default: 28 },
        pid: { type: 'object' },
      },
    },
  },
  {
    name: 'verify_terrain_obstacles',
    description: '3B Arazi DEM yükselti haritası, AGL/MSL lazer altimetre arazi takibi ve 3B bina/kule/silo engel kaçınma doğrulaması yürütür; ArduPilot (TERRAIN_* / OA_*) ve PX4 (MPC_ALT_MODE / CP_DIST) parametrelerini üretir.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: {
          type: 'string',
          enum: ['urban_canyon', 'mountain_ridge', 'coastal_industrial'],
          default: 'urban_canyon',
        },
        airframeType: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
          default: 'quadcopter_x',
        },
        targetAglM: { type: 'number', minimum: 8, maximum: 45, default: 18 },
        minSafeAglM: { type: 'number', minimum: 3, maximum: 25, default: 8 },
        safetyBufferM: { type: 'number', minimum: 3, maximum: 20, default: 7.5 },
        cruiseSpeedMs: { type: 'number', minimum: 5, maximum: 22, default: 9.5 },
      },
    },
  },
  {
    name: 'record_release_snapshot',
    description:
      'Doğrulanmış bir uçuş/sürüm kaydını kalıcı disk tabanlı regresyon arşivine (regression_archive.json) kaydeder ve güncel trend analizini döndürür.',
    inputSchema: {
      type: 'object',
      properties: {
        releaseTag: { type: 'string', description: 'Sürüm etiketi (örn. v1.6.1-rc1)' },
        gitSha: { type: 'string', description: 'Kısa commit SHA (opsiyonel)' },
        notes: { type: 'string', description: 'Mühendislik sürüm notu' },
        scenarioId: { type: 'string' },
        airframeType: {
          type: 'string',
          enum: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'],
        },
        verdict: { type: 'string', enum: ['PASS', 'WARN', 'FAIL'] },
        score: { type: 'number', minimum: 0, maximum: 100 },
        minBatteryV: { type: 'number' },
        endSocPct: { type: 'number' },
        maxMotorSaturationPct: { type: 'number' },
        rollOvershootPct: { type: 'number' },
        settlingTimeS: { type: 'number' },
        maxEkfDriftM: { type: 'number' },
        maxAltitudeErrorM: { type: 'number' },
        nfzBreaches: { type: 'number' },
        geofenceBreaches: { type: 'number' },
        ardupilotParams: { type: 'string' },
        px4Params: { type: 'string' },
      },
    },
  },
  {
    name: 'query_regression_archive',
    description:
      'Kalıcı sürüm & regresyon arşivini sorgular; gövde/senaryo filtresine göre kronolojik trend serileri, PASS oranı ve otomatik regresyon alarmını döndürür.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: { type: 'string', description: 'Senaryo filtresi veya "all"' },
        airframeType: { type: 'string', description: 'Hava aracı gövdesi filtresi veya "all"' },
        verdict: { type: 'string', description: 'PASS | WARN | FAIL | all' },
        limit: { type: 'number', minimum: 1, maximum: 120 },
      },
    },
  },
  {
    name: 'diff_archived_releases',
    description:
      'Arşivdeki herhangi iki geçmiş sürümü (Sürüm A vs Sürüm B) 10 telemetri metriği + ArduPilot/PX4 parametre satır farkı ile karşılaştırır.',
    inputSchema: {
      type: 'object',
      required: ['entryAId', 'entryBId'],
      properties: {
        entryAId: { type: 'string', description: 'Referans sürüm kimliği veya etiketi (örn. v1.4.0-rc1)' },
        entryBId: { type: 'string', description: 'Aday sürüm kimliği veya etiketi (örn. v1.6.0)' },
      },
    },
  },
  {
    name: 'run_ardupilot_sitl_flight_test',
    description:
      'GERÇEK ArduCopter SITL üzerinde (Mission Planner SIMULATION / sim_vehicle.py) yalnızca loopback MAVLink ile otomatik uçuş testi yapar: isteğe bağlı olarak AeroVerify kapalı döngü kazançlarını yükler, GUIDED → ARM → TAKEOFF → hover → konum basamağı → LAND uygular, irtifa/tutum/kayma/basamak metriklerini ölçer ve parametreleri geri yükler.',
    inputSchema: {
      type: 'object',
      properties: {
        transport: { type: 'string', enum: ['tcp', 'udp'], default: 'tcp' },
        port: {
          type: 'integer',
          description: 'TCP: SITL MAVLink portu (varsayılan 5762; Mission Planner 5760\'ı kullanır). UDP: dinleme portu (ör. 14550)',
        },
        takeoffAltM: { type: 'number', minimum: 2, maximum: 30, default: 10 },
        hoverS: { type: 'number', minimum: 3, maximum: 60, default: 8 },
        stepNorthM: { type: 'number', minimum: 0, maximum: 20, default: 5, description: '0 = basamak testi yok' },
        paramSource: {
          type: 'string',
          enum: ['none', 'closed_loop', 'custom'],
          default: 'none',
          description: 'closed_loop: seçilen senaryonun AeroVerify doğrulanmış kazançlarını yükler',
        },
        scenarioId: { type: 'string', description: 'paramSource=closed_loop için senaryo (varsayılan pid_oscillation_step)' },
        params: { type: 'object', description: 'paramSource=custom: { "ATC_RAT_RLL_P": 0.15, ... }' },
        paramText: { type: 'string', description: 'paramSource=custom: ArduPilot .param metni (NAME,VALUE satırları)' },
        restoreParams: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'run_sitl_fidelity_benchmark',
    description:
      'Simülatör ↔ gerçek firmware sadakat kıyaslaması: seçilen senaryoları hem AeroVerify iç C++20 çekirdeğinde hem GERÇEK ArduCopter SITL\'de (rüzgâr, hamle, GPS kaybı, motor ve barometre arızaları SIM_* parametreleriyle) aynı profille koşturur, 7 metriği aynı fonksiyonla karşılaştırır ve iç modelin sistematik sapmalarını raporlar. Her senaryo ≈ 60–75 s gerçek zamanlı uçuştur.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarios: {
          type: 'array',
          items: { type: 'string', enum: ['nominal_hover', 'wind_energy_crisis', 'gps_denied_urban', 'actuator_sensor_fault'] },
          description: 'Boş bırakılırsa 4 senaryonun tamamı (≈ 5 dk)',
        },
        port: { type: 'integer', description: 'ArduPilot SITL TCP portu (varsayılan 5762)' },
      },
    },
  },
];

export interface McpAuditEntry {
  id: string;
  timestamp: string;
  method: string;
  toolName?: string;
  durationMs: number;
  ok: boolean;
  summary: string;
}

const recentAuditLog: McpAuditEntry[] = [];

function recordAudit(entry: McpAuditEntry): void {
  recentAuditLog.unshift(entry);
  if (recentAuditLog.length > 40) {
    recentAuditLog.length = 40;
  }
}

export function getRecentMcpAuditLog(): McpAuditEntry[] {
  return [...recentAuditLog];
}

// Re-export crc16Mcrf4xx from mavlink_protocol.ts for full 16-message bidirectional parity
export { crc16Mcrf4xx };

export function inspectMavlinkHexFrame(hexInput: string): Record<string, unknown> {
  const cleaned = String(hexInput ?? '').replace(/\s+/g, '').toUpperCase();
  if (!cleaned || cleaned.length > 600 || cleaned.length % 2 !== 0 || !/^[0-9A-F]+$/.test(cleaned)) {
    return { valid: false, crcValid: false, error: 'INVALID_HEX_FORMAT' };
  }
  const buf = Buffer.from(cleaned, 'hex');
  if (buf.length < 12 || buf[0] !== 0xfd) {
    return { valid: false, crcValid: false, error: 'INVALID_MAVLINK_V2_STX_OR_LENGTH' };
  }
  const payloadLen = buf[1];
  if (buf.length !== 10 + payloadLen + 2) {
    return { valid: false, crcValid: false, error: 'FRAME_LENGTH_MISMATCH' };
  }
  const incompatFlags = buf[2];
  const compatFlags = buf[3];
  const seq = buf[4];
  const sysid = buf[5];
  const compid = buf[6];
  const msgid = buf[7] | (buf[8] << 8) | (buf[9] << 16);
  const wireCrc = buf[10 + payloadLen] | (buf[11 + payloadLen] << 8);
  const crcExtra = CRC_EXTRA_TABLE[msgid] ?? 0;
  const computedCrc = crc16Mcrf4xx(buf.subarray(1, 10 + payloadLen), crcExtra);

  return {
    valid: true,
    protocol: 'MAVLink v2',
    stx: '0xFD',
    payloadLen,
    incompatFlags,
    compatFlags,
    seq,
    sysid,
    compid,
    msgid,
    msgName: MSG_NAME_TABLE[msgid] ?? `MSG_${msgid}`,
    crcExtra,
    wireCrcHex: `0x${wireCrc.toString(16).toUpperCase().padStart(4, '0')}`,
    computedCrcHex: `0x${computedCrc.toString(16).toUpperCase().padStart(4, '0')}`,
    crcValid: wireCrc === computedCrc,
    byteLength: buf.length,
  };
}

export function formatArdupilotParamsTs(args: {
  pid: Record<string, unknown>;
  scenarioId?: string;
  airframeType?: string;
  verdict?: string;
  score?: number;
  iterations?: number;
}): string {
  const pid = args.pid || {};
  const af = normalizeAirframeType(args.airframeType);
  const num = (k: string, fb: number) => {
    const v = Number(pid[k]);
    return Number.isFinite(v) ? v : fb;
  };
  const battActMap: Record<string, number> = { NONE: 0, LAND: 1, RTL: 2, ECO_RTL: 2 };
  const gpsActMap: Record<string, number> = {
    NONE: 0,
    ALT_HOLD_BRAKE: 2,
    OPTICAL_FLOW_FALLBACK: 1,
    LAND: 1,
  };
  const battAct = battActMap[String(pid.batteryFailsafeAction ?? 'NONE').toUpperCase()] ?? 0;
  const gpsAct = gpsActMap[String(pid.gpsFailsafeAction ?? 'NONE').toUpperCase()] ?? 1;
  const optflow = Boolean(pid.opticalFlowEnabled);
  const rangefinder = Boolean(pid.rangefinderEnabled);
  const gsfYaw = String(pid.compassFailsafeAction ?? 'NONE').toUpperCase() === 'GSF_YAW_RESET';
  const motorComp = Boolean(pid.motorCompensationEnabled);

  const frameLines: string[] = [];
  if (af === 'hexacopter_heavy') {
    frameLines.push('FRAME_CLASS,2', 'FRAME_TYPE,1', 'MOT_THST_EXPO,0.68');
  } else if (af === 'fixed_wing') {
    frameLines.push('AIRSPEED_CRUISE,14.5', 'AIRSPEED_MIN,9.0', 'LIM_ROLL_CD,3800', 'TECS_CLMB_MAX,5.0');
  } else if (af === 'vtol_quadplane') {
    frameLines.push('Q_ENABLE,1', 'Q_FRAME_CLASS,1', 'Q_FRAME_TYPE,1', 'Q_TRANSITION_MS,5000', 'AIRSPEED_CRUISE,13.5');
  } else {
    frameLines.push('FRAME_CLASS,1', 'FRAME_TYPE,1');
  }

  return [
    '# AeroVerify Closed-Loop Verified ArduPilot Parameters',
    `# Airframe: ${af} | Scenario: ${args.scenarioId ?? 'custom'} | Verdict: ${args.verdict ?? 'VERIFIED'} | Score: ${args.score ?? 100}/100 | Iterations: ${args.iterations ?? 1}`,
    '# Generated via AeroVerify MCP Control Plane',
    ...frameLines,
    `ATC_ANG_RLL_P,${num('rollP', 5.2).toFixed(4)}`,
    `ATC_ANG_PIT_P,${num('pitchP', 5.2).toFixed(4)}`,
    `ATC_ANG_YAW_P,${num('yawP', 2.8).toFixed(4)}`,
    `ATC_RAT_RLL_P,${num('rateP', 0.21).toFixed(4)}`,
    `ATC_RAT_RLL_I,${num('rateI', 0.08).toFixed(4)}`,
    `ATC_RAT_RLL_D,${num('rateD', 0.012).toFixed(5)}`,
    `ATC_RAT_PIT_P,${num('rateP', 0.21).toFixed(4)}`,
    `ATC_RAT_PIT_I,${num('rateI', 0.08).toFixed(4)}`,
    `ATC_RAT_PIT_D,${num('rateD', 0.012).toFixed(5)}`,
    `PSC_POSZ_P,${num('altP', 1.6).toFixed(4)}`,
    `PSC_VELZ_P,${num('velZP', 2.8).toFixed(4)}`,
    `PSC_VELZ_I,${num('velZI', 0.45).toFixed(4)}`,
    `PSC_POSXY_P,${num('posP', 0.95).toFixed(4)}`,
    `PSC_VELXY_P,${num('velXyP', 2.4).toFixed(4)}`,
    `ANGLE_MAX,${Math.round(num('maxTiltDeg', 24.0) * 100)}`,
    `WPNAV_SPEED,${Math.round(num('maxHorizSpeedMps', 6.5) * 100)}`,
    `BATT_LOW_VOLT,${num('batteryFailsafeV', 13.4).toFixed(2)}`,
    `BATT_FS_LOW_ACT,${battAct}`,
    `FS_EKF_ACTION,${gpsAct}`,
    `FLOW_TYPE,${optflow ? 1 : 0}`,
    `EK3_SRC2_VELXY,${optflow ? 5 : 0}`,
    `EK3_VEL_I_GATE,${Math.round(num('ekfInnovationGate', 3.5) * 100)}`,
    `RNGFND1_TYPE,${rangefinder ? 1 : 0}`,
    `EK3_SRC1_POSZ,${rangefinder ? 2 : 1}`,
    `EK3_YAW_USE_GSF,${gsfYaw ? 1 : 0}`,
    `MOT_THST_HOVER,${motorComp ? '0.48' : '0.42'}`,
    `FENCE_ENABLE,${['CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(String(pid.geofenceAction ?? 'NONE').toUpperCase()) ? 1 : 0}`,
    `FENCE_TYPE,${['CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(String(pid.geofenceAction ?? 'NONE').toUpperCase()) ? 7 : 0}`,
    `FENCE_ACTION,${['CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(String(pid.geofenceAction ?? 'NONE').toUpperCase()) ? 1 : 0}`,
    `OA_TYPE,${String(pid.geofenceAction ?? 'NONE').toUpperCase() === 'AVOID_AND_CLAMP' ? 1 : 0}`,
  ].join('\n') + '\n';
}

export interface MissionWaypointInput {
  northM: number;
  eastM: number;
  altM: number;
  holdS?: number;
}

export function formatQgcWaypointsWpl110(
  waypoints: MissionWaypointInput[],
  homeLatDeg = 41.0082,
  homeLonDeg = 28.9784,
  homeAltM = 18.0
): string {
  const safeWps = (Array.isArray(waypoints) ? waypoints : []).slice(0, 12);
  const metersPerDegLat = 111111.0;
  const metersPerDegLon = 111111.0 * Math.cos((homeLatDeg * Math.PI) / 180.0);

  const lines: string[] = [
    'QGC WPL 110',
    `0\t1\t0\t16\t0.000000\t0.000000\t0.000000\t0.000000\t${homeLatDeg.toFixed(7)}\t${homeLonDeg.toFixed(7)}\t${homeAltM.toFixed(2)}\t1`,
  ];

  safeWps.forEach((wp, idx) => {
    const n = Number.isFinite(wp.northM) ? Math.max(-400, Math.min(400, wp.northM)) : 0;
    const e = Number.isFinite(wp.eastM) ? Math.max(-400, Math.min(400, wp.eastM)) : 0;
    const alt = Number.isFinite(wp.altM) ? Math.max(4, Math.min(140, wp.altM)) : 20;
    const hold = Number.isFinite(wp.holdS ?? 0) ? Math.max(0, Math.min(10, wp.holdS ?? 0)) : 0;
    const lat = homeLatDeg + n / metersPerDegLat;
    const lon = homeLonDeg + e / metersPerDegLon;
    lines.push(
      `${idx + 1}\t0\t3\t16\t${hold.toFixed(2)}\t2.50\t0.00\t0.00\t${lat.toFixed(7)}\t${lon.toFixed(7)}\t${alt.toFixed(2)}\t1`
    );
  });

  // Append MAV_CMD_NAV_RETURN_TO_LAUNCH (20)
  lines.push(
    `${safeWps.length + 1}\t0\t3\t20\t0.00\t0.00\t0.00\t0.00\t0.0000000\t0.0000000\t0.00\t1`
  );
  return lines.join('\n') + '\n';
}

function runSubprocessJson(
  executable: string,
  args: string[],
  stdinJson: string,
  timeoutMs = 15000
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: AEROVERIFY_ROOT,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childProcessEnv(),
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`Subprocess timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_STDOUT_BYTES) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          child.kill('SIGKILL');
          reject(new Error('Subprocess stdout exceeded safety limit'));
        }
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const out = Buffer.concat(stdoutChunks).toString('utf-8').trim();
      const errOut = Buffer.concat(stderrChunks).toString('utf-8').trim();
      if (code !== 0) {
        // Keep only the tail of stderr (Python tracebacks end with the actual error line)
        const tail = errOut.split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
        reject(new Error(tail || `${path.basename(executable)} exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(out) as Record<string, unknown>);
      } catch {
        reject(new Error(`Failed to parse JSON output from ${path.basename(executable)}`));
      }
    });

    // A child that crashes before reading stdin raises EPIPE on the write side;
    // without this listener Node would treat it as an uncaught error and kill the server.
    child.stdin.on('error', () => {
      /* surfaced through the 'close' / 'error' handlers */
    });
    child.stdin.end(stdinJson);
  });
}

function sanitizeScenarioInput(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const sid = typeof raw.scenarioId === 'string' && ALLOWED_SCENARIOS.has(raw.scenarioId)
    ? raw.scenarioId
    : 'wind_energy_crisis';
  out.scenarioId = sid;
  if (typeof raw.airframeType === 'string' && raw.airframeType.trim()) {
    out.airframeType = normalizeAirframeType(raw.airframeType);
  }

  const numericKeys = [
    'durationS',
    'telemetryHz',
    'seed',
    'startNorthM',
    'startEastM',
    'startAltM',
    'targetNorthM',
    'targetEastM',
    'targetAltM',
    'stepRollDeg',
    'stepStartS',
    'stepDurationS',
    'windNorthMps',
    'windEastMps',
    'windDownMps',
    'turbulenceIntensity',
    'gustStartS',
    'gustDurationS',
    'gustNorthMps',
    'gustEastMps',
    'gustDownMps',
    'batteryCells',
    'batteryCapacityMah',
    'initialSoc',
    'internalResistanceOhm',
    'payloadMassKg',
    'gpsDropoutStartS',
    'gpsDropoutDurationS',
    'imuAccelBiasMps2',
    'imuGyroBiasRps',
    'motorFaultIdx',
    'motorEfficiency',
    'motorFaultStartS',
    'baroDriftMps',
    'baroFaultStartS',
    'compassBiasDeg',
    'windShearMpsPer10m',
    'geofenceRadiusM',
    'geofenceMaxAltM',
  ];

  for (const key of numericKeys) {
    if (key in raw && typeof raw[key] === 'number' && Number.isFinite(raw[key])) {
      out[key] = raw[key];
    }
  }

  if (Array.isArray(raw.waypoints)) {
    const cleanWps = raw.waypoints
      .slice(0, 12)
      .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
      .map((w) => ({
        northM: Number.isFinite(Number(w.northM)) ? Math.max(-400, Math.min(400, Number(w.northM))) : 0,
        eastM: Number.isFinite(Number(w.eastM)) ? Math.max(-400, Math.min(400, Number(w.eastM))) : 0,
        altM: Number.isFinite(Number(w.altM)) ? Math.max(4, Math.min(140, Number(w.altM))) : 20,
        holdS: Number.isFinite(Number(w.holdS ?? 0)) ? Math.max(0, Math.min(10, Number(w.holdS ?? 0))) : 0,
      }));
    if (cleanWps.length > 0) out.waypoints = cleanWps;
  }

  if (Array.isArray(raw.noFlyZones)) {
    const cleanNfz = raw.noFlyZones
      .slice(0, 6)
      .filter((z): z is Record<string, unknown> => Boolean(z && typeof z === 'object'))
      .map((z) => ({
        centerNorthM: Number.isFinite(Number(z.centerNorthM)) ? Math.max(-400, Math.min(400, Number(z.centerNorthM))) : 0,
        centerEastM: Number.isFinite(Number(z.centerEastM)) ? Math.max(-400, Math.min(400, Number(z.centerEastM))) : 0,
        radiusM: Number.isFinite(Number(z.radiusM)) ? Math.max(2, Math.min(80, Number(z.radiusM))) : 8,
      }));
    out.noFlyZones = cleanNfz;
  }

  if (raw.pid && typeof raw.pid === 'object' && !Array.isArray(raw.pid)) {
    const rawPid = { ...(raw.pid as Record<string, unknown>) };
    if (typeof rawPid.geofenceAction === 'string') {
      const act = rawPid.geofenceAction.toUpperCase();
      rawPid.geofenceAction = ['NONE', 'CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(act) ? act : 'NONE';
    }
    out.pid = rawPid;
  }

  return out;
}

export function getAeroVerifyHealth(): Record<string, unknown> {
  const kernelPath = resolveKernelPath();
  const python = resolvePython();
  const agentScriptReady = fs.existsSync(PYTHON_AGENT_PATH);
  const agentReady = agentScriptReady && python !== null;
  const hints: string[] = [];
  if (!kernelPath) hints.push('C++20 çekirdeği derlenmemiş: `npm run build:core` çalıştırın.');
  if (!python) hints.push('Python 3.10+ bulunamadı: Python kurun veya AEROVERIFY_PYTHON ortam değişkenini ayarlayın.');
  return {
    ok: kernelPath !== null && agentReady,
    server: MCP_SERVER_INFO,
    protocolVersion: MCP_PROTOCOL_VERSION,
    platform: process.platform,
    stack: {
      cpp20Kernel: {
        ready: kernelPath !== null,
        engine: '400Hz RK4 6-DoF + MAVLink v2',
        binary: path.basename(kernelPath ?? SITL_KERNEL_PATH),
      },
      pythonAgent: {
        ready: agentReady,
        engine: 'Python Closed-Loop Solver',
        interpreter: python ? `${python.executable}${python.prefixArgs.length ? ` ${python.prefixArgs.join(' ')}` : ''} (${python.version})` : null,
      },
      mcpControlPlane: { ready: true, toolsCount: MCP_TOOLS.length, transport: 'JSON-RPC 2.0 (HTTP + stdio)' },
    },
    hints,
    scenariosCount: SCENARIO_CATALOG.length,
    recentCallsCount: recentAuditLog.length,
  };
}

function ensureKernelExecutable(): string {
  const kernelPath = resolveKernelPath();
  if (!kernelPath) {
    throw new Error(
      `C++20 SITL çekirdeği derlenmemiş (${path.relative(AEROVERIFY_ROOT, SITL_KERNEL_PATH)}). Önce \`npm run build:core\` çalıştırın.`
    );
  }
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(kernelPath, fs.constants.X_OK);
    } catch {
      fs.chmodSync(kernelPath, 0o755);
    }
  }
  return kernelPath;
}

export async function runSingleSitlMission(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const kernelPath = ensureKernelExecutable();
  const clean = sanitizeScenarioInput(input);
  return runSubprocessJson(kernelPath, ['--stdin'], JSON.stringify(clean), 15000);
}

export async function runClosedLoopVerification(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const kernelPath = ensureKernelExecutable();
  if (!fs.existsSync(PYTHON_AGENT_PATH)) {
    throw new Error('Python kapalı döngü ajanı bulunamadı.');
  }
  const python = resolvePython();
  if (!python) {
    throw new Error(
      'Python 3.10+ yorumlayıcısı bulunamadı. Python kurun veya AEROVERIFY_PYTHON ortam değişkenini (ör. C:\\Python312\\python.exe) ayarlayın.'
    );
  }
  const rawScenario: Record<string, unknown> =
    input.scenario && typeof input.scenario === 'object' && !Array.isArray(input.scenario)
      ? {
          ...(typeof input.airframeType === 'string' ? { airframeType: input.airframeType } : {}),
          ...(input.scenario as Record<string, unknown>),
        }
      : typeof input.scenario === 'string' && !input.scenarioId
        ? { ...input, scenarioId: input.scenario }
        : input;
  const scenario = sanitizeScenarioInput(rawScenario);
  const maxIterations = Math.max(1, Math.min(6, Number(input.maxIterations ?? 5) || 5));
  const targetScore = Math.max(70, Math.min(100, Number(input.targetScore ?? 90) || 90));

  return runSubprocessJson(
    python.executable,
    [...python.prefixArgs, PYTHON_AGENT_PATH, '--stdin', '--kernel', kernelPath],
    JSON.stringify({ scenario, maxIterations, targetScore }),
    20000
  );
}

// Deterministic Mulberry32 PRNG for reproducible Monte Carlo domain randomization
function createPrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

export interface MonteCarloRunSample {
  runIndex: number;
  seed: number;
  passed: boolean;
  verdict: string;
  score: number;
  windNorthMps: number;
  initialSoc: number;
  payloadMassKg: number;
  motorEfficiency: number;
  minBatteryV: number;
  maxMotorSaturationPct: number;
  maxEkfDriftM: number;
  rollOvershootPct: number;
  maxAltitudeErrorM: number;
  maxYawErrorDeg: number;
  crashed: boolean;
}

export async function runMonteCarloStress(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  ensureKernelExecutable();
  const baseScenario = sanitizeScenarioInput(
    input.scenario && typeof input.scenario === 'object' && !Array.isArray(input.scenario)
      ? {
          ...(typeof input.airframeType === 'string' ? { airframeType: input.airframeType } : {}),
          ...(input.scenario as Record<string, unknown>),
        }
      : input
  );
  const runs = Math.max(4, Math.min(40, Math.round(Number(input.runs ?? 16) || 16)));
  const baseSeed = Math.max(1, Math.round(Number(input.seed ?? 100) || 100));
  const rng = createPrng(baseSeed);
  const started = Date.now();

  const sid = String(baseScenario.scenarioId ?? 'wind_energy_crisis');
  const baseWind = typeof baseScenario.windNorthMps === 'number'
    ? baseScenario.windNorthMps
    : sid === 'wind_energy_crisis' ? -9.5 : sid === 'actuator_sensor_fault' ? -4.5 : sid === 'gps_denied_urban' ? -4.0 : -3.0;
  const baseSoc = typeof baseScenario.initialSoc === 'number'
    ? baseScenario.initialSoc
    : sid === 'wind_energy_crisis' ? 0.60 : 0.82;
  const basePayload = typeof baseScenario.payloadMassKg === 'number'
    ? baseScenario.payloadMassKg
    : sid === 'wind_energy_crisis' ? 0.25 : 0.05;
  const baseMotorEff = typeof baseScenario.motorEfficiency === 'number'
    ? baseScenario.motorEfficiency
    : sid === 'actuator_sensor_fault' ? 0.78 : 1.0;

  // Build randomized mission batch
  const tasks: Array<{ runIndex: number; seed: number; payload: Record<string, unknown>; params: { windNorthMps: number; initialSoc: number; payloadMassKg: number; motorEfficiency: number } }> = [];
  for (let i = 0; i < runs; i++) {
    const runSeed = baseSeed + i * 17;
    const windJitter = (rng() - 0.5) * 4.4;
    const eastJitter = (rng() - 0.5) * 3.0;
    const socJitter = (rng() - 0.5) * 0.14;
    const payloadJitter = rng() * 0.18;
    const effJitter = sid === 'actuator_sensor_fault' ? (rng() - 0.5) * 0.08 : -rng() * 0.04;

    const windNorthMps = Number(Math.max(-20, Math.min(20, baseWind + windJitter)).toFixed(2));
    const initialSoc = Number(Math.max(0.32, Math.min(0.98, baseSoc + socJitter)).toFixed(3));
    const payloadMassKg = Number(Math.max(0, Math.min(1.2, basePayload + payloadJitter)).toFixed(3));
    const motorEfficiency = Number(Math.max(0.68, Math.min(1.0, baseMotorEff + effJitter)).toFixed(3));

    const payload: Record<string, unknown> = {
      ...baseScenario,
      seed: runSeed,
      telemetryHz: 4, // compact sampling for high-throughput batching
      windNorthMps,
      windEastMps: Number(((typeof baseScenario.windEastMps === 'number' ? baseScenario.windEastMps : 1.5) + eastJitter).toFixed(2)),
      initialSoc,
      payloadMassKg,
      motorEfficiency,
    };
    if (sid === 'actuator_sensor_fault' && payload.motorFaultIdx === undefined) {
      payload.motorFaultIdx = 1;
      payload.motorFaultStartS = 2.5;
    }
    tasks.push({
      runIndex: i + 1,
      seed: runSeed,
      payload,
      params: { windNorthMps, initialSoc, payloadMassKg, motorEfficiency },
    });
  }

  // Execute C++20 SITL kernel in bounded parallel waves of 4
  const samples: MonteCarloRunSample[] = [];
  for (let i = 0; i < tasks.length; i += 4) {
    const batch = tasks.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async (t) => {
        const rep = await runSingleSitlMission(t.payload);
        const sum = (rep.summary ?? {}) as Record<string, unknown>;
        const m = (rep.metrics ?? {}) as Record<string, unknown>;
        return {
          runIndex: t.runIndex,
          seed: t.seed,
          passed: Boolean(sum.passed),
          verdict: String(sum.verdict ?? 'FAIL'),
          score: Number(sum.score ?? 0),
          windNorthMps: t.params.windNorthMps,
          initialSoc: t.params.initialSoc,
          payloadMassKg: t.params.payloadMassKg,
          motorEfficiency: t.params.motorEfficiency,
          minBatteryV: Number(m.minBatteryV ?? 0),
          maxMotorSaturationPct: Number(m.maxMotorSaturationPct ?? 0),
          maxEkfDriftM: Number(m.maxEkfDriftM ?? 0),
          rollOvershootPct: Number(m.rollOvershootPct ?? 0),
          maxAltitudeErrorM: Number(m.maxAltitudeErrorM ?? 0),
          maxYawErrorDeg: Number(m.maxYawErrorDeg ?? 0),
          crashed: Boolean(m.crashed),
        } satisfies MonteCarloRunSample;
      })
    );
    samples.push(...results);
  }

  const passedRuns = samples.filter((s) => s.passed).length;
  const crashedRuns = samples.filter((s) => s.crashed).length;
  const passRatePct = Number(((passedRuns / samples.length) * 100).toFixed(1));
  const avgScore = Number((samples.reduce((acc, s) => acc + s.score, 0) / samples.length).toFixed(1));

  // For battery voltage lower is worse, so P05 (worst 5% tail) & P50
  const sortedBatt = [...samples.map((s) => s.minBatteryV)].sort((a, b) => a - b);
  const sortedSat = [...samples.map((s) => s.maxMotorSaturationPct)].sort((a, b) => a - b);
  const sortedDrift = [...samples.map((s) => s.maxEkfDriftM)].sort((a, b) => a - b);
  const sortedOvershoot = [...samples.map((s) => s.rollOvershootPct)].sort((a, b) => a - b);
  const sortedYaw = [...samples.map((s) => s.maxYawErrorDeg)].sort((a, b) => a - b);
  const sortedAlt = [...samples.map((s) => s.maxAltitudeErrorM)].sort((a, b) => a - b);

  const worstRun = [...samples].sort((a, b) => a.score - b.score || a.minBatteryV - b.minBatteryV)[0];

  return {
    engine: 'aeroverify-monte-carlo-cpp20',
    scenarioId: sid,
    totalRuns: samples.length,
    passedRuns,
    failedRuns: samples.length - passedRuns,
    crashedRuns,
    passRatePct,
    avgScore,
    durationMs: Date.now() - started,
    envelope: {
      p05MinBatteryV: percentile(sortedBatt, 5),
      p50MinBatteryV: percentile(sortedBatt, 50),
      p95MotorSatPct: percentile(sortedSat, 95),
      p95EkfDriftM: percentile(sortedDrift, 95),
      p95RollOvershootPct: percentile(sortedOvershoot, 95),
      p95AltErrorM: percentile(sortedAlt, 95),
      p95YawErrorDeg: percentile(sortedYaw, 95),
    },
    worstRun,
    runs: samples,
  };
}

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

export async function executeMcpTool(
  toolName: string,
  args: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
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
      if (!b64) throw new Error('base64 alanı gerekli.');
      const rawBuf = Buffer.from(b64, 'base64');
      if (rawBuf.length > MAX_TLOG_BYTES) {
        throw new Error('Dosya boyutu 2 MB sınırını aşıyor.');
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
      if (!b64) throw new Error('base64 alanı gerekli.');
      const rawBuf = Buffer.from(b64, 'base64');
      if (rawBuf.length > MAX_FLIGHT_LOG_BYTES) {
        throw new Error('Dosya boyutu 4 MB güvenlik sınırını aşıyor.');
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
        throw new Error('diff_archived_releases için entryAId ve entryBId zorunludur.');
      }
      const diff = diffArchivedReleases(entryAId, entryBId);
      return diff as unknown as Record<string, unknown>;
    }

    case 'run_ardupilot_sitl_flight_test': {
      if (isFlightTestRunning()) throw new Error('Zaten çalışan bir ArduPilot uçuş testi var.');
      const source = String(args.paramSource ?? 'none');
      let params: Record<string, number> = {};
      let paramOrigin = 'Varsayılan firmware kazançları (parametre değişikliği yok)';
      if (source === 'closed_loop') {
        const scenarioId = typeof args.scenarioId === 'string' ? args.scenarioId : 'pid_oscillation_step';
        const verify = await runClosedLoopVerification({ scenario: { scenarioId, airframeType: 'quadcopter_x' } });
        params = filterTunableParams(parseArduPilotParamText(String(verify.ardupilotParams ?? ''))).accepted;
        paramOrigin = `AeroVerify kapalı döngü (${scenarioId}: ${verify.initialVerdict} → ${verify.finalVerdict}) kazançları`;
      } else if (source === 'custom') {
        const fromText = typeof args.paramText === 'string' ? parseArduPilotParamText(args.paramText.slice(0, 20_000)) : {};
        const fromObj = args.params && typeof args.params === 'object' && !Array.isArray(args.params) ? (args.params as Record<string, number>) : {};
        params = { ...fromText, ...fromObj };
        paramOrigin = 'Özel parametre seti';
      }
      // A SITL TCP serial port accepts one client: free it if the live bridge is holding it
      const ftPort = typeof args.port === 'number' ? args.port : 5762;
      const bridge = getExternalSitlBridgeStatus();
      if (bridge.connected && bridge.profile === 'ardupilot_tcp' && bridge.targetPort === ftPort) {
        disconnectExternalSitlBridge();
      }
      const report: FlightTestReport = await runArduPilotFlightTest({
        transport: args.transport === 'udp' ? 'udp' : 'tcp',
        host: typeof args.host === 'string' ? args.host : '127.0.0.1',
        port: typeof args.port === 'number' ? args.port : undefined,
        takeoffAltM: typeof args.takeoffAltM === 'number' ? args.takeoffAltM : undefined,
        hoverS: typeof args.hoverS === 'number' ? args.hoverS : undefined,
        stepNorthM: typeof args.stepNorthM === 'number' ? args.stepNorthM : undefined,
        params,
        restoreParams: args.restoreParams !== false,
      });
      return { ...report, paramOrigin } as unknown as Record<string, unknown>;
    }

    case 'run_sitl_fidelity_benchmark': {
      const scenarios = Array.isArray(args.scenarios)
        ? (args.scenarios as unknown[]).map(String).filter((id) => id in FIDELITY_SCENARIOS).slice(0, 4)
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

    default:
      throw new Error(`Bilinmeyen MCP aracı: ${toolName}`);
  }
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export async function handleMcpJsonRpc(req: JsonRpcRequest): Promise<JsonRpcResponse> {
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
        summary: 'MCP oturumu başlatıldı',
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
        summary: `${MCP_TOOLS.length} MCP aracı listelendi`,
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
              name: 'SITL Senaryo Kataloğu',
              mimeType: 'application/json',
              description: 'PID, Rüzgar/Batarya ve GPS/EKF doğrulama senaryo tanımları',
            },
            {
              uri: 'aeroverify://system/health',
              name: 'Hibrit Doğrulama Sistem Sağlığı',
              mimeType: 'application/json',
              description: 'C++20 çekirdek, Python 3.11 ajan ve MCP kontrol düzlemi durumu',
            },
            {
              uri: 'aeroverify://archive/releases',
              name: 'Kalıcı Sürüm & Regresyon Arşivi',
              mimeType: 'application/json',
              description: 'Disk tabanlı sürüm geçmişi, trend metrikleri ve regresyon alarm özeti',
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
                text: JSON.stringify(SCENARIO_CATALOG, null, 2),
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
                text: JSON.stringify(queryRegressionArchive({}), null, 2),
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
        structured = await executeMcpTool(toolName, toolArgs);
      } catch (toolErr) {
        // MCP spec: tool execution failures are reported inside the result with
        // `isError: true` so that the calling model can see and react to them.
        const message = toolErr instanceof Error ? toolErr.message : 'MCP araç çağrısı başarısız oldu.';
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
    const message = err instanceof Error ? err.message : 'MCP araç çağrısı başarısız oldu.';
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
