import type {
  AeroClosedLoopReport,
  FaultOverrides,
} from './aeroVerify';
import { t, pct } from './i18n';

export interface AeroSlashCommand {
  command: string;
  label: string;
  description: string;
  template: string;
}

export const AERO_SLASH_COMMANDS: AeroSlashCommand[] = [
  {
    command: '/verify',
    label: 'Closed-loop verify',
    description: 'Runs the C++20 + Python closed-loop verification on the current or given scenario.',
    template: '/verify wind_energy_crisis',
  },
  {
    command: '/fault',
    label: 'Inject a custom fault',
    description: 'Starts a verification with wind (m/s), battery SoC (%) or a GPS outage (s).',
    template: '/fault wind=-13 soc=48 gps=10',
  },
  {
    command: '/pid',
    label: 'Try PID gains',
    description: 'Compares the given rollP / rateD gains with the baseline flight via MCP tune_pid_gains.',
    template: '/pid rollP=5.2 rateD=0.018',
  },
  {
    command: '/montecarlo',
    label: 'Monte Carlo stress & P95',
    description: 'Randomizes wind, battery, payload and motor efficiency to produce a statistical P05/P95 safety envelope.',
    template: '/montecarlo 16',
  },
  {
    command: '/mission',
    label: 'Multi-waypoint & geofence',
    description: 'Runs a 4-point survey route with a 46 m cylindrical geofence and a no-fly zone (NFZ) avoidance check.',
    template: '/mission geofence nfz',
  },
  {
    command: '/benchmark',
    label: '6-scenario regression matrix',
    description: 'Verifies all 6 SITL scenarios one after another and produces a comparative regression table.',
    template: '/benchmark',
  },
  {
    command: '/council',
    label: '3-expert GNC council',
    description: 'Reviews the current flight report with control, energy and navigation experts.',
    template: '/council',
  },
  {
    command: '/crc',
    label: 'MAVLink CRC check',
    description: 'Checks the last flight\'s real 0xFD MAVLink v2 packet with an independent X.25 CRC-16/MCRF4XX.',
    template: '/crc',
  },
  {
    command: '/chain',
    label: 'Multi-step autonomous chain',
    description: 'Runs the flight-log analysis → closed-loop SITL → Monte Carlo P95 → GNC council → CI/CD gate chain in one command.',
    template: '/chain log-to-release',
  },
  {
    command: '/swarm',
    label: 'Multi-drone swarm & collision avoidance',
    description: 'Runs a C++20 SITL 3D separation check (hybrid 3D / altitude layering / lateral corridor) for 2–5 drones.',
    template: '/swarm crossing',
  },
  {
    command: '/px4',
    label: 'Export PX4 .params',
    description: 'Produces the verified PID, failsafe, EKF2 and geofence parameters in QGroundControl\'s 5-column PX4 .params format.',
    template: '/px4',
  },
  {
    command: '/diff',
    label: 'Version / flight diff',
    description: 'Compares two airframes, or the baseline vs the verified flight, on the C++20 SITL and produces a KPI + ArduPilot/PX4 diff report.',
    template: '/diff quad vtol',
  },
  {
    command: '/bode',
    label: 'Bode margin & FFT notch filter',
    description: 'Designs INS_HNTCH / IMU_GYRO_NF from the open-loop phase/gain margin (PM/GM) and the 400 Hz FFT gyro vibration spectrum.',
    template: '/bode',
  },
  {
    command: '/terrain',
    label: '3D terrain & obstacle map (AGL/MSL)',
    description: 'Runs a 3D DEM elevation profile, laser-altimeter AGL terrain following and a 3D building/tower/silo obstacle-avoidance check.',
    template: '/terrain mountain',
  },
  {
    command: '/archive',
    label: 'Version & regression archive',
    description: 'Fetches the on-disk version history, trend charts and the regression diff between two past versions (A vs B).',
    template: '/archive diff v1.4.0-rc1 v1.6.0',
  },
  {
    command: '/memory',
    label: 'Save to flight memory',
    description: 'Saves the last verified parameter set to flight memory as a golden reference.',
    template: '/memory',
  },
];

export type PlannedToolKind =
  | 'run_autonomous_pipeline'
  | 'verify_swarm_coordination'
  | 'export_px4_params'
  | 'compare_flight_versions'
  | 'analyze_frequency_and_notch'
  | 'verify_terrain_obstacles'
  | 'query_regression_archive'
  | 'diff_archived_releases'
  | 'run_closed_loop_verify'
  | 'tune_pid_gains'
  | 'run_regression_suite'
  | 'run_monte_carlo_stress'
  | 'inspect_mavlink_frame'
  | 'verify_engineering_claims'
  | 'save_memory';

export interface PlannedAgentAction {
  kind: PlannedToolKind;
  toolName: string;
  rationale: string;
  scenarioId: string;
  args: Record<string, unknown>;
  extractedOverrides?: Partial<FaultOverrides>;
}

export interface AgentPlan {
  intentSummary: string;
  thinkingSteps: string[];
  actions: PlannedAgentAction[];
}

function detectScenarioFromText(text: string, fallback: string): string {
  const lower = text.toLowerCase();
  if (
    lower.startsWith('/mission') ||
    lower.includes('mission_geofence') ||
    /geofence|waypoint|yasak\s*bölge|yasak\s*bolge|\bnfz\b|rota|görev\s*plan|gorev\s*plan|misyon/.test(lower)
  ) {
    return 'mission_geofence_rtl';
  }
  if (
    lower.includes('actuator_sensor') ||
    /motor|aktüatör|aktuator|baro|pusula|compass|esc|pervane|actuator/.test(lower)
  ) {
    return 'actuator_sensor_fault';
  }
  if (lower.includes('pid_oscillation') || /\bpid\b|salınım|salinim|overshoot|step/.test(lower)) {
    return 'pid_oscillation_step';
  }
  if (lower.includes('wind_energy') || /rüzgar|ruzgar|wind|batarya|voltaj|sag|enerji|lipo/.test(lower)) {
    return 'wind_energy_crisis';
  }
  if (lower.includes('gps_denied') || /\bgps\b|kanyon|ekf|sapma|drift|optik/.test(lower)) {
    return 'gps_denied_urban';
  }
  if (lower.includes('nominal') || /hover|referans/.test(lower)) {
    return 'nominal_hover';
  }
  return fallback;
}

function extractNumericParam(text: string, patterns: RegExp[]): number | null {
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m && m[1] !== undefined) {
      const val = Number(m[1].replace(',', '.'));
      if (Number.isFinite(val)) return val;
    }
  }
  return null;
}

export function parseAgentIntent(
  rawPrompt: string,
  currentScenarioId: string,
  currentOverrides: FaultOverrides
): AgentPlan {
  const prompt = rawPrompt.trim();
  const lower = prompt.toLowerCase();
  const scenarioId = detectScenarioFromText(prompt, currentScenarioId);

  // Detect multi-UAV swarm collision avoidance & 3D coordination verification (/swarm or Turkish swarm intent)
  if (
    lower.startsWith('/swarm') ||
    /\bswarm\b|sürü(?!m)|suru(?!m)|çoklu\s*araç|coklu\s*arac|çoklu\s*iha|coklu\s*iha|çarpışma\s*önleme|carpisma\s*onleme|formasyon|ayrıştırma|ayristirma/.test(
      lower
    )
  ) {
    const preset: 'crossing_corridor' | 'v_formation_nfz' | 'perimeter_swarm' =
      /v[\s-]*formasyon|v_formation|\bnfz\b/.test(lower)
        ? 'v_formation_nfz'
        : /çevre|cevre|perimeter|devriye|5\s*iha|5\s*araç|5\s*arac/.test(lower)
          ? 'perimeter_swarm'
          : 'crossing_corridor';
    const strategy: 'hybrid_3d' | 'altitude_layering' | 'lateral_offset' =
      /irtifa|altitude|katman|dikey/.test(lower)
        ? 'altitude_layering'
        : /yanal|lateral|koridor\s*sapma/.test(lower)
          ? 'lateral_offset'
          : 'hybrid_3d';
    const rawCount = extractNumericParam(prompt, [
      /(\d)\s*(?:iha|araç|arac|uav|drone)/i,
      /count\s*[=:]\s*(\d)/i,
    ]);
    const defaultCount = preset === 'perimeter_swarm' ? 5 : preset === 'v_formation_nfz' ? 4 : 3;
    const vehicleCount = Math.max(2, Math.min(5, Math.round(rawCount ?? defaultCount)));
    const rawSep = extractNumericParam(prompt, [
      /(\d+(?:[.,]\d+)?)\s*m\b/i,
      /sep\s*[=:]\s*(\d+(?:[.,]\d+)?)/i,
    ]);
    const minSeparationM = Math.max(4, Math.min(20, Number((rawSep ?? 8).toFixed(1))));

    return {
      intentSummary: t('{0}-drone swarm collision-avoidance check ({1} · {2}, min {3} m)', { 0: vehicleCount, 1: preset, 2: strategy, 3: minSeparationM }),
      thinkingSteps: [
        t('Swarm scenario selected: {0} ({1} independent C++20 400 Hz drones, sysid 1..{2}).', { 0: preset, 1: vehicleCount, 2: vehicleCount }),
        t('First a simultaneous baseline flight (no separation) measures the real 3D collision violations.'),
        t('Then {0} 3D separation is applied and a minimum distance of ≥ {1} m and 100% MAVLink CRC are verified.', { 0: strategy, 1: minSeparationM }),
      ],
      actions: [
        {
          kind: 'verify_swarm_coordination',
          toolName: 'verify_swarm_coordination',
          rationale: t('Run the C++20 SITL 3D separation and pairwise distance check for a {0}-vehicle swarm', { 0: vehicleCount }),
          scenarioId: 'mission_geofence_rtl',
          args: {
            preset,
            strategy,
            vehicleCount,
            minSeparationM,
          },
        },
      ],
    };
  }

  // Detect Bode stability margins & 400 Hz FFT Harmonic Notch Filter analysis (/bode, /notch, or Turkish prompts)
  if (
    lower.startsWith('/bode') ||
    lower.startsWith('/notch') ||
    lower.startsWith('/fft') ||
    /\bbode\b|\bfft\b|\bnotch\b|çentik|centik|faz\s*marj|kazanç\s*marj|kazanc\s*marj|frekans\s*yanıt|frekans\s*yanit|titreşim\s*spektrum|titresim\s*spektrum|harmonik\s*filtre|ins_hntch|imu_gyro_nf/.test(
      lower
    )
  ) {
    const airframeType =
      /\bhexa\b|h6|hexacopter/.test(lower)
        ? 'hexacopter_heavy'
        : /sabit\s*kanat|fixed[\s_-]*wing|\bfw\b/.test(lower)
          ? 'fixed_wing'
          : /vtol|quadplane/.test(lower)
            ? 'vtol_quadplane'
            : currentOverrides.airframeType ?? 'quadcopter_x';
    const notchMode: 'auto_harmonic' | 'manual' | 'disabled' =
      /filtresiz|kapalı|kapali|disabled|off/.test(lower)
        ? 'disabled'
        : /manuel|manual/.test(lower) || /\d+\s*hz\b/i.test(prompt)
          ? 'manual'
          : 'auto_harmonic';
    const centerHz = extractNumericParam(prompt, [
      /(\d+(?:[.,]\d+)?)\s*hz\b/i,
      /freq\s*[=:]\s*(\d+(?:[.,]\d+)?)/i,
    ]);
    const harmonics = extractNumericParam(prompt, [
      /(\d)\s*(?:x|×)?\s*harmonik/i,
      /harmonics?\s*[=:]\s*(\d)/i,
    ]);
    const axis: 'roll' | 'pitch' = /\bpitch\b|yunuslama/.test(lower) ? 'pitch' : 'roll';

    const args: Record<string, unknown> = {
      airframeType,
      scenarioId,
      axis,
      notchMode,
      notchHarmonics: harmonics ? Math.max(1, Math.min(3, Math.round(harmonics))) : 2,
    };
    if (centerHz !== null) {
      args.notchCenterHz = Math.max(20, Math.min(175, centerHz));
    }

    return {
      intentSummary: t('Bode phase/gain margin & 400 Hz FFT notch filter analysis ({0} · {1})', { 0: airframeType, 1: axis.toUpperCase() }),
      thinkingSteps: [
        t('The open-loop Bode frequency response (0.5–180 Hz) and PM/GM stability margins will be computed for the {0} airframe.', { 0: airframeType }),
        t('A Radix-2 FFT on the 400 Hz gyro stream will find the dominant motor/propeller harmonics.'),
        t('The cascaded biquad notch filter will be verified and ArduPilot (INS_HNTCH_*) and PX4 (IMU_GYRO_NF*) parameters generated.'),
      ],
      actions: [
        {
          kind: 'analyze_frequency_and_notch',
          toolName: 'analyze_frequency_and_notch',
          rationale: t('Run the Bode phase/gain margin and 400 Hz FFT harmonic notch filter analysis'),
          scenarioId,
          args,
        },
      ],
    };
  }

  // Detect 3D Terrain DEM & Obstacle Avoidance (AGL/MSL) verification (/terrain, /arazi, /agl, or Turkish prompts)
  if (
    lower.startsWith('/terrain') ||
    lower.startsWith('/arazi') ||
    lower.startsWith('/agl') ||
    /\bterrain\b|\bagl\b|\bmsl\b|\bcfit\b|arazi\s*takib|arazi\s*harita|engel\s*harita|bina\s*engel|tepe\s*engel|dağ\s*sırt|dag\s*sirt|gökdelen|gokdelen|yükselti\s*profil|yukselti\s*profil/.test(
      lower
    )
  ) {
    const preset: 'urban_canyon' | 'mountain_ridge' | 'coastal_industrial' =
      /mountain|dağ|dag|sırt|sirt|vadi|tepe|ridge/.test(lower)
        ? 'mountain_ridge'
        : /coastal|kıyı|kiyi|liman|vinç|vinc|silo|industrial|endüstri|endustri/.test(lower)
          ? 'coastal_industrial'
          : 'urban_canyon';

    const airframeType =
      /\bhexa\b|h6|hexacopter/.test(lower)
        ? 'hexacopter_heavy'
        : /sabit\s*kanat|fixed[\s_-]*wing|\bfw\b/.test(lower)
          ? 'fixed_wing'
          : /vtol|quadplane/.test(lower)
            ? 'vtol_quadplane'
            : currentOverrides.airframeType ?? 'quadcopter_x';

    const targetAglM = extractNumericParam(prompt, [
      /agl\s*[=:]?\s*(\d+(?:[.,]\d+)?)/i,
      /(\d+(?:[.,]\d+)?)\s*m\s*agl/i,
    ]);
    const safetyBufferM = extractNumericParam(prompt, [
      /(?:tampon|buffer|mesafe)\s*[=:]?\s*(\d+(?:[.,]\d+)?)/i,
    ]);

    const args: Record<string, unknown> = {
      preset,
      airframeType,
      targetAglM: targetAglM ? Math.max(8, Math.min(45, targetAglM)) : 18,
      minSafeAglM: 8,
      safetyBufferM: safetyBufferM ? Math.max(3, Math.min(20, safetyBufferM)) : 7.5,
    };

    return {
      intentSummary: t('3D terrain DEM & obstacle-avoidance check ({0} · {1})', { 0: preset, 1: airframeType }),
      thinkingSteps: [
        t('The {0} DEM elevation map (MSL) and 3D building/tower/silo obstacles will be modelled.', { 0: preset }),
        t('A raw fixed barometric MSL flight will be compared with LiDAR AGL terrain following + a 3D obstacle-avoidance corridor.'),
        t('The 0 CFIT / 0 collision condition will be verified and ArduPilot (TERRAIN_* / OA_*) and PX4 (MPC_ALT_MODE / CP_DIST) parameters generated.'),
      ],
      actions: [
        {
          kind: 'verify_terrain_obstacles',
          toolName: 'verify_terrain_obstacles',
          rationale: t('Run the 3D terrain & obstacle map (AGL/MSL) check'),
          scenarioId,
          args,
        },
      ],
    };
  }

  // Detect Persistent Release & Regression Archive queries or Historical Release Diff (/archive, /arsiv, /trend)
  if (
    lower.startsWith('/archive') ||
    lower.startsWith('/arsiv') ||
    lower.startsWith('/arşiv') ||
    lower.startsWith('/trend') ||
    /sürüm\s*arşiv|surum\s*arsiv|regresyon\s*arşiv|regresyon\s*arsiv|geçmiş\s*sürüm|gecmis\s*surum|trend\s*grafik/.test(lower)
  ) {
    const versionTags = prompt.match(/\bv\d+\.\d+(?:\.\d+)?(?:-[a-z0-9]+)?\b/gi);
    if (versionTags && versionTags.length >= 2) {
      const entryAId = versionTags[0];
      const entryBId = versionTags[1];
      return {
        intentSummary: t('Past-version regression diff: {0} → {1}', { 0: entryAId, 1: entryBId }),
        thinkingSteps: [
          t('Versions {0} and {1} will be pulled from the on-disk archive.', { 0: entryAId, 1: entryBId }),
          t('10 telemetry metrics + ArduPilot (.param) and PX4 (.params) parameter differences will be computed.'),
        ],
        actions: [
          {
            kind: 'diff_archived_releases',
            toolName: 'diff_archived_releases',
            rationale: t('Compare versions {0} and {1} from the archive', { 0: entryAId, 1: entryBId }),
            scenarioId,
            args: { entryAId, entryBId },
          },
        ],
      };
    }

    const airframeFilter =
      /\bhexa\b|h6/.test(lower)
        ? 'hexacopter_heavy'
        : /sabit\s*kanat|fixed[\s_-]*wing/.test(lower)
          ? 'fixed_wing'
          : /vtol|quadplane/.test(lower)
            ? 'vtol_quadplane'
            : /\bquad\b|x4/.test(lower)
              ? 'quadcopter_x'
              : 'all';

    return {
      intentSummary: t('Querying the version & regression archive ({0})', { 0: airframeFilter }),
      thinkingSteps: [
        t('The on-disk version archive (regression_archive.json) will be queried.'),
        t('Score, roll overshoot, battery and EKF trend series over time will be checked for automatic regression alerts.'),
      ],
      actions: [
        {
          kind: 'query_regression_archive',
          toolName: 'query_regression_archive',
          rationale: t('Fetch the version archive and the regression trend summary'),
          scenarioId,
          args: { airframeType: airframeFilter },
        },
      ],
    };
  }

  // Detect PX4 .params export (/px4)
  if (lower.startsWith('/px4') || /px4\s*\.?params|px4\s*parametre|qgc\s*px4/.test(lower)) {
    return {
      intentSummary: t('Exporting the verified parameters to PX4 QGroundControl format (.params TSV)'),
      thinkingSteps: [
        t('PX4 SYS_AUTOSTART, MC_*, MPC_*, BAT1_*, EKF2_* and GF_* mappings will be built for the current scenario ({0}) and airframe profile.', { 0: scenarioId }),
      ],
      actions: [
        {
          kind: 'export_px4_params',
          toolName: 'export_px4_params',
          rationale: t('Convert the verified PID and failsafe gains to QGroundControl\'s 5-column PX4 .params format'),
          scenarioId,
          args: { scenarioId },
        },
      ],
    };
  }

  // Detect Flight / Release Version Diff Comparator (/diff or Turkish comparison prompts)
  if (
    lower.startsWith('/diff') ||
    lower.startsWith('/compare') ||
    /sürüm\s*fark|surum\s*fark|uçuş\s*fark|ucus\s*fark|karşılaştır|karsilastir|\ba\/b\b/.test(lower)
  ) {
    const airframesFound: string[] = [];
    if (/\bquad\b|x4|quadcopter/.test(lower)) airframesFound.push('quadcopter_x');
    if (/\bhexa\b|h6|hexacopter/.test(lower)) airframesFound.push('hexacopter_heavy');
    if (/sabit\s*kanat|fixed[\s_-]*wing|\bfw\b/.test(lower)) airframesFound.push('fixed_wing');
    if (/vtol|quadplane/.test(lower)) airframesFound.push('vtol_quadplane');

    const airframeA = airframesFound[0] ?? 'quadcopter_x';
    const airframeB = airframesFound[1] ?? (airframeA === 'vtol_quadplane' ? 'quadcopter_x' : 'vtol_quadplane');
    const modeA: 'baseline' | 'verified' = /taban|baseline/.test(lower) ? 'baseline' : 'verified';
    const modeB: 'baseline' | 'verified' = 'verified';

    return {
      intentSummary: t('C++20 SITL A/B version diff ({0} vs {1}, {2})', { 0: airframeA, 1: airframeB, 2: scenarioId }),
      thinkingSteps: [
        t('Base (version A: {0}, {1}) and candidate (version B: {2}, {3}) will be verified in the {4} scenario.', { 0: airframeA, 1: modeA, 2: airframeB, 3: modeB, 4: scenarioId }),
        t('9 physical KPI differences and ArduPilot .param / PX4 .params line diffs will be computed.'),
      ],
      actions: [
        {
          kind: 'compare_flight_versions',
          toolName: 'compare_flight_versions',
          rationale: t('A/B-compare {0} and {1} on the C++20 SITL', { 0: airframeA, 1: airframeB }),
          scenarioId,
          args: {
            scenarioId,
            airframeA,
            airframeB,
            modeA,
            modeB,
          },
        },
      ],
    };
  }

  // Detect multi-step autonomous workflow chaining (/chain, /pipeline, or compound Turkish intent)
  const hasLogMention = /\.bin|\.ulg|uçuş\s*kayd|ucus\s*kayd|dataflash|ulog|log-to-release|log\s*analiz/.test(lower);
  const hasMcMention = /monte\s*carlo|p95|p05|stres/.test(lower);
  const hasCiMention = /ci\/cd|ci\s*kap|sürüm\s*kap|surum\s*kap|junit|sertifika\s*zincir/.test(lower);
  const hasVerifyMention = /doğrula|dogrula|iyileştir|iyilestir|sitl/.test(lower);
  const multiStepCueCount =
    (hasLogMention ? 1 : 0) +
    (hasVerifyMention ? 1 : 0) +
    (hasMcMention ? 1 : 0) +
    (hasCiMention ? 1 : 0);

  if (
    lower.startsWith('/chain') ||
    lower.startsWith('/pipeline') ||
    /zincir|pipeline|uçtan\s*uca|uctan\s*uca|tam\s*sertifikasyon/.test(lower) ||
    multiStepCueCount >= 3 ||
    (hasLogMention && (hasMcMention || hasCiMention))
  ) {
    const preset: 'log_to_release_chain' | 'rapid_tune_chain' | 'full_release_chain' =
      hasLogMention
        ? 'log_to_release_chain'
        : /hızlı|hizli|rapid/.test(lower) && !hasCiMention
          ? 'rapid_tune_chain'
          : 'full_release_chain';
    const logFormat: 'bin' | 'ulg' = /ulg|px4/.test(lower) ? 'ulg' : 'bin';
    const rawRuns = extractNumericParam(prompt, [
      /(\d+)\s*(?:koşu|kosu|run)/i,
      /runs\s*[=:]\s*(\d+)/i,
      ...(lower.startsWith('/chain') || lower.startsWith('/pipeline') ? [/(?:^|\s)(\d{1,2})(?:\s|$)/] : []),
    ]);
    const monteCarloRuns = Math.max(6, Math.min(20, Math.round(rawRuns ?? 8)));
    const stepLabels =
      preset === 'log_to_release_chain'
        ? [
            t('1. The binary flight log ({0}) will be parsed and the root anomaly diagnosed.', { 0: logFormat.toUpperCase() }),
            t('2. The diagnosed scenario ({0}) will be handed to the C++20 + Python closed-loop verifier.', { 0: scenarioId }),
            t('3. A {0}-run Monte Carlo P05/P95 envelope will be computed with the verified PID gains.', { 0: monteCarloRuns }),
            t('4. The 3-expert GNC council and 5 physical evidence rules will be checked.'),
            t('5. The automatic CI/CD release gate (exit code + JUnit XML + .md certificate) will be completed.'),
          ]
        : preset === 'rapid_tune_chain'
          ? [
              t('1. A closed-loop SITL verification will run in the {0} scenario.', { 0: scenarioId }),
              t('2. A {0}-run Monte Carlo P05/P95 test will run with the verified gains.', { 0: monteCarloRuns }),
              t('3. The 3-expert GNC council sign-off and certificate will be generated.'),
            ]
          : [
              t('1. A closed-loop SITL verification will run in the {0} scenario.', { 0: scenarioId }),
              t('2. A {0}-run Monte Carlo P05/P95 envelope will be computed with the verified PID.', { 0: monteCarloRuns }),
              t('3. The 3-expert GNC council & physical evidence check will run.'),
              t('4. The automatic CI/CD release gate and a combined verification certificate (.md) will be generated.'),
            ];

    return {
      intentSummary: t('Starting the multi-step autonomous agent chain ({0}, {1} steps)', { 0: preset, 1: stepLabels.length }),
      thinkingSteps: stepLabels,
      actions: [
        {
          kind: 'run_autonomous_pipeline',
          toolName: 'run_autonomous_pipeline',
          rationale: t('Run the {0}-step MCP verification chain with automatic data hand-off', { 0: stepLabels.length }),
          scenarioId,
          args: {
            preset,
            scenarioId,
            logFormat,
            monteCarloRuns,
            maxIterations: currentOverrides.maxIterations,
          },
        },
      ],
    };
  }

  if (
    lower.startsWith('/montecarlo') ||
    /monte\s*carlo|stres\s*test|domain\s*random|p95|p05|dağılım|dagilim/.test(lower)
  ) {
    const rawRuns = extractNumericParam(prompt, [
      /\/montecarlo\s+(\d+)/i,
      /(\d+)\s*(?:koşu|kosu|run|deneme|iterasyon)/i,
      /runs\s*[=:]\s*(\d+)/i,
    ]);
    const runs = Math.max(6, Math.min(40, Math.round(rawRuns ?? 16)));
    return {
      intentSummary: t('Starting a {1}-run Monte Carlo stress & domain randomization analysis for {0}', { 0: scenarioId, 1: runs }),
      thinkingSteps: [
        t('Scenario selected: {0} ({1} randomized C++20 SITL runs).', { 0: scenarioId, 1: runs }),
        t('Wind, battery SoC, payload and motor efficiency distributions will be swept to compute a P05/P50/P95 statistical safety envelope.'),
      ],
      actions: [
        {
          kind: 'run_monte_carlo_stress',
          toolName: 'run_monte_carlo_stress',
          rationale: t('Build the P05/P95 statistical safety envelope with {0} parallel SITL runs', { 0: runs }),
          scenarioId,
          args: { scenarioId, runs },
        },
      ],
    };
  }

  if (
    lower.startsWith('/benchmark') ||
    /regresyon|tüm senaryo|tum senaryo|benchmark|4 senaryo|5 senaryo|6 senaryo|hepsini test|hepsini doğrula/.test(lower)
  ) {
    return {
      intentSummary: t('Running the automatic 6-scenario regression benchmark matrix'),
      thinkingSteps: [
        t('The request was classified as a batch regression test of all SITL verification scenarios.'),
        t('The MCP `run_regression_suite` tool will run the 6 scenarios (PID, wind/battery, GPS/EKF, actuator/sensor, multi-waypoint/geofence, nominal) one after another.'),
      ],
      actions: [
        {
          kind: 'run_regression_suite',
          toolName: 'run_regression_suite',
          rationale: t('Run all 6 scenarios through the C++20 + Python closed-loop verification'),
          scenarioId,
          args: { maxIterations: currentOverrides.maxIterations },
        },
      ],
    };
  }

  if (lower.startsWith('/memory') || /hafızaya kaydet|hafizaya kaydet|altın referans|pinle/.test(lower)) {
    return {
      intentSummary: t('Saving the verified flight result to flight memory'),
      thinkingSteps: [
        t('The current verified report\'s metrics and final ArduCopter parameters will be summarized.'),
        t('It will be added to flight memory (localStorage) as a golden reference.'),
      ],
      actions: [
        {
          kind: 'save_memory',
          toolName: 'flight_memory_save',
          rationale: t('Save the current verification report to flight memory'),
          scenarioId,
          args: { scenario: scenarioId },
        },
      ],
    };
  }

  if (lower.startsWith('/crc') || /mavlink.*crc|crc.*test|paket.*doğrula|hex.*doğrula/.test(lower)) {
    return {
      intentSummary: t('Independent MAVLink v2 X.25 CRC-16/MCRF4XX frame check'),
      thinkingSteps: [
        t('The raw 0xFD binary hex frame from the last SITL run will be selected.'),
        t('The MCP `inspect_mavlink_frame` tool will run a TypeScript CRC-16/MCRF4XX check.'),
      ],
      actions: [
        {
          kind: 'inspect_mavlink_frame',
          toolName: 'inspect_mavlink_frame',
          rationale: t('Check the raw MAVLink v2 hex packet with an independent X.25 CRC'),
          scenarioId,
          args: {},
        },
      ],
    };
  }

  if (lower.startsWith('/council') || /konsey|uzman.*incele|kanıt|kanit|sertifika|go\/no-go/.test(lower)) {
    return {
      intentSummary: t('3-expert GNC council & physical evidence check'),
      thinkingSteps: [
        t('Control theory, energy & propulsion, and navigation & MAVLink CRC experts will review the current report.'),
        t('The MCP `verify_engineering_claims` tool will build an evidence table against physical thresholds.'),
      ],
      actions: [
        {
          kind: 'verify_engineering_claims',
          toolName: 'verify_engineering_claims',
          rationale: t('Run the 3-expert GNC council review and the physical evidence check'),
          scenarioId,
          args: { scenario: scenarioId },
        },
      ],
    };
  }

  const rollP = extractNumericParam(prompt, [/rollp\s*[=:]\s*([0-9]+(?:[.,][0-9]+)?)/i]);
  const rateP = extractNumericParam(prompt, [/ratep\s*[=:]\s*([0-9]+(?:[.,][0-9]+)?)/i]);
  const rateI = extractNumericParam(prompt, [/ratei\s*[=:]\s*([0-9]+(?:[.,][0-9]+)?)/i]);
  const rateD = extractNumericParam(prompt, [/rated\s*[=:]\s*([0-9]+(?:[.,][0-9]+)?)/i]);

  if (lower.startsWith('/pid') || rollP !== null || rateP !== null || rateI !== null || rateD !== null) {
    const pidArgs: Record<string, unknown> = {
      scenario: scenarioId === currentScenarioId && !lower.includes('wind') ? 'pid_oscillation_step' : scenarioId,
    };
    if (rollP !== null) {
      pidArgs.rollP = rollP;
      pidArgs.pitchP = rollP;
    }
    if (rateP !== null) pidArgs.rateP = rateP;
    if (rateI !== null) pidArgs.rateI = rateI;
    if (rateD !== null) pidArgs.rateD = rateD;
    if (rollP === null && rateP === null && rateI === null && rateD === null) {
      pidArgs.rollP = 5.2;
      pidArgs.pitchP = 5.2;
      pidArgs.rateD = 0.018;
    }
    return {
      intentSummary: t('Testing candidate PID gains against the baseline flight with MCP tune_pid_gains'),
      thinkingSteps: [
        t('Target scenario: {0}.', { 0: String(pidArgs.scenario) }),
        t('The candidate PID gains will be compared side by side with the baseline flight in the C++20 400 Hz SITL kernel.'),
      ],
      actions: [
        {
          kind: 'tune_pid_gains',
          toolName: 'tune_pid_gains',
          rationale: t('Test the given PID gains against the baseline run and compute the delta'),
          scenarioId: String(pidArgs.scenario),
          args: pidArgs,
        },
      ],
    };
  }

  const windVal = extractNumericParam(prompt, [
    /(?:rüzgar|ruzgar|wind)\s*[=:]?\s*(-?[0-9]+(?:[.,][0-9]+)?)/i,
    /(-?[0-9]+(?:[.,][0-9]+)?)\s*m\/s\s*(?:karşı\s*)?(?:rüzgar|ruzgar|wind)/i,
  ]);
  const gustVal = extractNumericParam(prompt, [
    /(?:gust|hamle)\s*[=:]?\s*(-?[0-9]+(?:[.,][0-9]+)?)/i,
  ]);
  const socVal = extractNumericParam(prompt, [
    /(?:soc|batarya)\s*[=:]?\s*%?([0-9]+(?:[.,][0-9]+)?)/i,
    /%([0-9]+(?:[.,][0-9]+)?)\s*(?:soc|batarya)/i,
  ]);
  const gpsVal = extractNumericParam(prompt, [
    /gps\s*[=:]?\s*([0-9]+(?:[.,][0-9]+)?)/i,
    /([0-9]+(?:[.,][0-9]+)?)\s*(?:s|sn|saniye)\s*gps/i,
  ]);
  const stepVal = extractNumericParam(prompt, [
    /(?:step|roll)\s*[=:]?\s*([0-9]+(?:[.,][0-9]+)?)\s*°?/i,
  ]);

  const extractedOverrides: Partial<FaultOverrides> = {};
  if (windVal !== null) {
    // Headwind in AeroVerify is negative North; if user types positive "14 m/s karşı rüzgar", convert to -14
    extractedOverrides.windNorthMps =
      windVal > 0 && /karşı|karsi|headwind|rüzgar|ruzgar/.test(lower) ? -windVal : windVal;
  }
  if (gustVal !== null) {
    extractedOverrides.gustNorthMps = gustVal > 0 ? -gustVal : gustVal;
  }
  if (socVal !== null) {
    extractedOverrides.initialSocPct = Math.max(25, Math.min(100, socVal));
  }
  if (gpsVal !== null) {
    extractedOverrides.gpsDropoutDurationS = Math.max(0, Math.min(20, gpsVal));
  }
  if (stepVal !== null) {
    extractedOverrides.stepRollDeg = Math.max(0, Math.min(25, stepVal));
  }

  const merged: FaultOverrides = {
    ...currentOverrides,
    ...extractedOverrides,
  };

  const verifyArgs: Record<string, unknown> = {
    scenario: scenarioId,
    maxIterations: merged.maxIterations,
    windNorthMps: merged.windNorthMps,
    gustNorthMps: merged.gustNorthMps,
    initialSocPct: merged.initialSocPct,
    gpsDropoutDurationS: merged.gpsDropoutDurationS,
    stepRollDeg: merged.stepRollDeg,
  };

  const hasCustomFault = Object.keys(extractedOverrides).length > 0;
  return {
    intentSummary: hasCustomFault
      ? t('Starting closed-loop verification on {0} with custom fault parameters', { 0: scenarioId })
      : t('Starting closed-loop verification and the GNC council review in the {0} scenario', { 0: scenarioId }),
    thinkingSteps: [
      t('Scenario selected: {0}.', { 0: scenarioId }),
      hasCustomFault
        ? t('Extracted physical injections: {0}.', { 0: JSON.stringify(extractedOverrides) })
        : t('The Python 3.11 + C++20 closed-loop verifier will be called, keeping the current fault profile.'),
      t('After verification, the 3-expert GNC council and the physical evidence check update automatically.'),
    ],
    actions: [
      {
        kind: 'run_closed_loop_verify',
        toolName: 'run_closed_loop_verify',
        rationale: t('Run the C++20 SITL + Python 3.11 closed-loop agent and converge into the safety envelope'),
        scenarioId,
        args: verifyArgs,
        extractedOverrides: hasCustomFault ? extractedOverrides : undefined,
      },
    ],
  };
}

export interface TelemetryClaimCheck {
  id: string;
  claim: string;
  status: 'VERIFIED' | 'PARTIAL' | 'REFUTED';
  evidence: string;
  threshold: string;
}

export function verifyTelemetryClaims(report: AeroClosedLoopReport): TelemetryClaimCheck[] {
  const m = report.bestRun.metrics;
  const base = report.baselineMetrics;
  const crcOk =
    report.mavlinkAudit.integrityPct >= 99.9 && report.mavlinkAudit.corruptedCount === 0;

  return [
    {
      id: 'claim-safety-envelope',
      claim: t('The final flight stayed within the whole safety envelope and geofence limits (no crash, brownout or NFZ violation).'),
      status: !m.crashed && !m.brownout && !m.geofenceBreached && !m.noFlyZoneBreached && report.finalVerdict === 'PASS'
        ? 'VERIFIED'
        : !m.crashed && !m.brownout
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: t('Result {0} ({1}/100), crashed={2}, fenceBreach={3}', { 0: report.finalVerdict, 1: report.finalScore, 2: String(m.crashed), 3: String(Boolean(m.geofenceBreached || m.noFlyZoneBreached)) }),
      threshold: t('PASS, 100/100, 0 violations'),
    },
    {
      id: 'claim-attitude-stability',
      claim: t('Roll/pitch attitude response is damped and the oscillation index is below the safe limit.'),
      status: m.rollOvershootPct <= 18 && m.oscillationIndex <= 2.6
        ? 'VERIFIED'
        : m.rollOvershootPct <= 28
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: t('Roll overshoot {0}% (baseline {1}%), oscillation {2}', { 0: m.rollOvershootPct.toFixed(1), 1: base.rollOvershootPct.toFixed(1), 2: m.oscillationIndex.toFixed(2) }),
      threshold: t('Overshoot ≤ 18%, oscillation ≤ 2.6'),
    },
    {
      id: 'claim-energy-headroom',
      claim: t('LiPo battery voltage stays above the critical 12.80 V floor and motor saturation is under control.'),
      status: m.minBatteryV >= 12.8 && m.maxMotorSaturationPct <= 92
        ? 'VERIFIED'
        : m.minBatteryV >= 12.4
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: t('Min voltage {0} V (baseline {1} V), max motor saturation {2}%', { 0: m.minBatteryV.toFixed(2), 1: base.minBatteryV.toFixed(2), 2: m.maxMotorSaturationPct.toFixed(1) }),
      threshold: t('Min ≥ 12.80 V, saturation ≤ 92%'),
    },
    {
      id: 'claim-ekf-corridor',
      claim: t('EKF2 horizontal position drift stayed within the 3.80 m safety corridor, GPS outage included.'),
      status: m.maxEkfDriftM <= 3.8
        ? 'VERIFIED'
        : m.maxEkfDriftM <= 5.5
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: t('Max EKF drift {0} m (baseline {1} m), max EKF var {2}', { 0: m.maxEkfDriftM.toFixed(2), 1: base.maxEkfDriftM.toFixed(2), 2: m.maxEkfPosVariance.toFixed(2) }),
      threshold: t('EKF drift ≤ 3.80 m'),
    },
    {
      id: 'claim-mavlink-crc',
      claim: t('Every MAVLink v2 (0xFD) binary frame produced passed the independent X.25 CRC-16/MCRF4XX test.'),
      status: crcOk ? 'VERIFIED' : 'REFUTED',
      evidence: t('{0}/{1} valid packets (CRC {2}%)', { 0: report.mavlinkAudit.crcVerifiedCount, 1: report.mavlinkAudit.totalSampledFrames, 2: report.mavlinkAudit.integrityPct.toFixed(1) }),
      threshold: t('0 corrupt packets, 100% CRC'),
    },
  ];
}

export interface GncExpertOpinion {
  role: string;
  domain: string;
  verdict: 'GO' | 'WARN' | 'NO_GO';
  score: number;
  summary: string;
}

export interface GncCouncilReview {
  overallSignoff: 'GO' | 'CONDITIONAL_GO' | 'NO_GO';
  consensusScore: number;
  experts: GncExpertOpinion[];
}

export function evaluateGncCouncil(report: AeroClosedLoopReport): GncCouncilReview {
  const m = report.bestRun.metrics;
  const base = report.baselineMetrics;

  const ctrlScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        100 -
          Math.max(0, m.rollOvershootPct - 15) * 1.4 -
          Math.max(0, m.oscillationIndex - 2.4) * 18 -
          (m.crashed ? 60 : 0)
      )
    )
  );
  const ctrlVerdict: 'GO' | 'WARN' | 'NO_GO' =
    ctrlScore >= 85 ? 'GO' : ctrlScore >= 65 ? 'WARN' : 'NO_GO';

  const energyScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        100 -
          Math.max(0, 12.8 - m.minBatteryV) * 55 -
          Math.max(0, m.maxMotorSaturationPct - 88) * 3.5 -
          (m.brownout ? 65 : 0)
      )
    )
  );
  const energyVerdict: 'GO' | 'WARN' | 'NO_GO' =
    energyScore >= 85 ? 'GO' : energyScore >= 65 ? 'WARN' : 'NO_GO';

  const navScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        100 -
          Math.max(0, m.maxEkfDriftM - 3.8) * 12 -
          (m.geofenceBreached || m.noFlyZoneBreached ? 35 : 0) -
          (report.mavlinkAudit.corruptedCount > 0 ? 40 : 0)
      )
    )
  );
  const navVerdict: 'GO' | 'WARN' | 'NO_GO' =
    navScore >= 85 ? 'GO' : navScore >= 65 ? 'WARN' : 'NO_GO';

  const experts: GncExpertOpinion[] = [
    {
      role: t('Control theory expert'),
      domain: t('Cascaded PID & phase margin'),
      verdict: ctrlVerdict,
      score: ctrlScore,
      summary:
        ctrlVerdict === 'GO'
          ? t('Roll overshoot reduced from {0}% to {1}%; the oscillation index ({2}) is within the critical-damping envelope.', { 0: base.rollOvershootPct.toFixed(1), 1: m.rollOvershootPct.toFixed(1), 2: m.oscillationIndex.toFixed(2) })
          : t('Attitude response shows {0}% overshoot or {1} oscillation; increase rateD.', { 0: m.rollOvershootPct.toFixed(1), 1: m.oscillationIndex.toFixed(2) }),
    },
    {
      role: t('Energy & propulsion engineer'),
      domain: t('LiPo sag & motor saturation'),
      verdict: energyVerdict,
      score: energyScore,
      summary:
        energyVerdict === 'GO'
          ? t('Min battery rose from {0} V to {1} V; motor saturation of {2}% leaves a safe thrust margin.', { 0: base.minBatteryV.toFixed(2), 1: m.minBatteryV.toFixed(2), 2: m.maxMotorSaturationPct.toFixed(1) })
          : t('Battery came close to the {0} V floor or {1}% thrust saturation; reduce cruise speed.', { 0: m.minBatteryV.toFixed(2), 1: m.maxMotorSaturationPct.toFixed(1) }),
    },
    {
      role: t('Navigation & safety auditor'),
      domain: t('EKF2 corridor & MAVLink v2 CRC'),
      verdict: navVerdict,
      score: navScore,
      summary:
        navVerdict === 'GO'
          ? t('EKF horizontal drift {0} m → {1} m stays inside the 3.8 m corridor; {3}% CRC integrity across {2} MAVLink packets.', { 0: base.maxEkfDriftM.toFixed(2), 1: m.maxEkfDriftM.toFixed(2), 2: report.mavlinkAudit.totalSampledFrames, 3: report.mavlinkAudit.integrityPct.toFixed(0) })
          : t('EKF drift of {0} m or a CRC error detected; verify the optical-flow fallback.', { 0: m.maxEkfDriftM.toFixed(2) }),
    },
  ];

  const consensusScore = Math.round((ctrlScore + energyScore + navScore) / 3);
  const hasNoGo = experts.some((e) => e.verdict === 'NO_GO');
  const hasWarn = experts.some((e) => e.verdict === 'WARN');
  const overallSignoff: 'GO' | 'CONDITIONAL_GO' | 'NO_GO' = hasNoGo
    ? 'NO_GO'
    : hasWarn || report.finalVerdict !== 'PASS'
      ? 'CONDITIONAL_GO'
      : 'GO';

  return {
    overallSignoff,
    consensusScore,
    experts,
  };
}

export interface RegressionBenchmarkRow {
  scenarioId: string;
  scenarioName: string;
  initialVerdict: string;
  initialScore: number;
  finalVerdict: string;
  finalScore: number;
  iterations: number;
  converged: boolean;
  crcIntegrityPct: number;
  minBatteryV: number;
  rollOvershootPct: number;
  maxEkfDriftM: number;
  durationMs: number;
}

export interface FlightMemoryEntry {
  id: string;
  savedAt: string;
  scenarioId: string;
  scenarioName: string;
  initialVerdict: string;
  initialScore: number;
  finalVerdict: string;
  finalScore: number;
  iterations: number;
  lesson: string;
  keyDiffs: string;
  paramsPreview: string;
}

const FLIGHT_MEMORY_STORAGE_KEY = 'aeroverify.flightMemories.v1';

export function loadFlightMemories(): FlightMemoryEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(FLIGHT_MEMORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FlightMemoryEntry[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveFlightMemories(entries: FlightMemoryEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FLIGHT_MEMORY_STORAGE_KEY, JSON.stringify(entries.slice(0, 20)));
  } catch {
    // Ignore storage quota issues safely
  }
}

export function createMemoryFromReport(report: AeroClosedLoopReport): FlightMemoryEntry {
  const diffEntries = Array.isArray(report.overallParamDiffs) ? report.overallParamDiffs : [];
  const keyDiffs =
    diffEntries.length > 0
      ? diffEntries
          .slice(0, 4)
          .map((d) => `${d.param}: ${String(d.before)} → ${String(d.after)}`)
          .join(' · ')
      : t('No parameter changes needed (nominal envelope)');

  const lastIter = report.iterations[report.iterations.length - 1];
  const lesson =
    lastIter?.hypothesis ||
    `${report.scenarioName}: ${report.initialVerdict}(${report.initialScore}) → ${report.finalVerdict}(${report.finalScore})`;

  return {
    id: `mem-${report.scenarioId}-${Date.now()}`,
    savedAt: new Date().toISOString(),
    scenarioId: report.scenarioId,
    scenarioName: report.scenarioName,
    initialVerdict: report.initialVerdict,
    initialScore: report.initialScore,
    finalVerdict: report.finalVerdict,
    finalScore: report.finalScore,
    iterations: report.totalIterations,
    lesson,
    keyDiffs,
    paramsPreview: (report.ardupilotParams || '').split('\n').slice(0, 8).join('\n'),
  };
}

export function buildVerificationCertificateMarkdown(
  report: AeroClosedLoopReport,
  council: GncCouncilReview,
  claims: TelemetryClaimCheck[],
  benchmarkRows: RegressionBenchmarkRow[] = []
): string {
  const lines: string[] = [
    t('# AeroVerify airworthiness verification certificate'),
    ``,
    t('- **Scenario:** {0} (`{1}`)', { 0: report.scenarioName, 1: report.scenarioId }),
    t('- **GNC council sign-off:** **{0}** ({1}/100)', { 0: council.overallSignoff, 1: council.consensusScore }),
    t('- **Closed-loop result:** {0} ({1}/100) → **{2} ({3}/100)** ({4} iterations)', { 0: report.initialVerdict, 1: report.initialScore, 2: report.finalVerdict, 3: report.finalScore, 4: report.totalIterations }),
    t('- **MAVLink v2 CRC-16/MCRF4XX integrity:** {0}% ({1}/{2} frames)', { 0: report.mavlinkAudit.integrityPct.toFixed(1), 1: report.mavlinkAudit.crcVerifiedCount, 2: report.mavlinkAudit.totalSampledFrames }),
    ``,
    t('## 1. 3-expert GNC council review'),
    ``,
    t('| Expert | Area | Verdict | Score | Summary |'),
    `| :--- | :--- | :---: | :---: | :--- |`,
    ...council.experts.map(
      (e) => `| ${e.role} | ${e.domain} | **${e.verdict}** | ${e.score}/100 | ${e.summary} |`
    ),
    ``,
    t('## 2. Physical claim & telemetry evidence check'),
    ``,
    t('| Status | Engineering claim | Observed evidence | Threshold |'),
    `| :---: | :--- | :--- | :--- |`,
    ...claims.map(
      (c) => `| ${c.status} | ${c.claim} | ${c.evidence} | ${c.threshold} |`
    ),
    ``,
  ];

  if (benchmarkRows.length > 0) {
    lines.push(
      t('## 3. 6-scenario regression benchmark matrix'),
      ``,
      t('| Scenario | Start | Final | Iter | Min V | Overshoot | EKF drift | CRC |'),
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
      ...benchmarkRows.map(
        (r) =>
          `| \`${r.scenarioId}\` | ${r.initialVerdict} (${r.initialScore}) | **${r.finalVerdict} (${r.finalScore})** | ${r.iterations} | ${r.minBatteryV.toFixed(2)}V | ${pct(r.rollOvershootPct.toFixed(1))} | ${r.maxEkfDriftM.toFixed(2)}m | ${pct(r.crcIntegrityPct.toFixed(0))} |`
      ),
      ``
    );
  }

  lines.push(
    t('## ArduCopter verified parameters (`.param`)'),
    ``,
    '```text',
    report.ardupilotParams.trim(),
    '```',
    ``
  );

  return lines.join('\n');
}
