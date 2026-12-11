import type {
  AeroClosedLoopReport,
  FaultOverrides,
} from './aeroVerify';

export interface AeroSlashCommand {
  command: string;
  label: string;
  description: string;
  template: string;
}

export const AERO_SLASH_COMMANDS: AeroSlashCommand[] = [
  {
    command: '/verify',
    label: 'Kapalı Döngü Doğrula',
    description: 'Aktif veya belirtilen senaryoda C++20 + Python kapalı döngü doğrulamasını çalıştırır.',
    template: '/verify wind_energy_crisis',
  },
  {
    command: '/fault',
    label: 'Özel Arıza Enjekte Et',
    description: 'Rüzgar (m/s), batarya SoC (%) veya GPS kesintisi (s) ile doğrulama başlatır.',
    template: '/fault rüzgar=-13 soc=48 gps=10',
  },
  {
    command: '/pid',
    label: 'PID Kazancı Dene',
    description: 'Verilen rollP / rateD kazançlarını taban uçuşla MCP tune_pid_gains üzerinden karşılaştırır.',
    template: '/pid rollP=5.2 rateD=0.018',
  },
  {
    command: '/montecarlo',
    label: 'Monte Carlo Stres & P95',
    description: 'Rüzgar, batarya, yük ve motor verimini rastgeleleştirerek istatistiksel P05/P95 güvenlik zarfı üretir.',
    template: '/montecarlo 16',
  },
  {
    command: '/mission',
    label: 'Çoklu Waypoint & Geofence',
    description: '4 noktalı tarama rotası, 46m silindirik geofence ve Yasak Bölge (NFZ) kaçınma doğrulaması çalıştırır.',
    template: '/mission geofence nfz',
  },
  {
    command: '/benchmark',
    label: '6-Senaryo Regresyon Matrisi',
    description: 'Tüm 6 SITL senaryosunu art arda doğrular ve karşılaştırmalı regresyon tablosu üretir.',
    template: '/benchmark',
  },
  {
    command: '/council',
    label: '3-Uzmanlı GNC Konseyi',
    description: 'Kontrol, Enerji ve Navigasyon uzmanlarıyla mevcut uçuş raporunu değerlendirir.',
    template: '/council',
  },
  {
    command: '/crc',
    label: 'MAVLink CRC Denetimi',
    description: 'Son uçuşun gerçek 0xFD MAVLink v2 paketini bağımsız X.25 CRC-16/MCRF4XX ile doğrular.',
    template: '/crc',
  },
  {
    command: '/chain',
    label: 'Çok Adımlı Otonom Zincir',
    description: 'Uçuş kaydı analizi → Kapalı Döngü SITL → Monte Carlo P95 → GNC Konseyi → CI/CD Kapısı zincirini tek komutta yürütür.',
    template: '/chain log-to-release',
  },
  {
    command: '/swarm',
    label: 'Çoklu İHA Sürü & Çarpışma Önleme',
    description: '2-5 adet İHA için C++20 SITL 3B ayrıştırma (Hibrit 3B / İrtifa Katmanlama / Yanal Koridor) doğrulaması çalıştırır.',
    template: '/swarm crossing',
  },
  {
    command: '/px4',
    label: 'PX4 .params Dışa Aktar',
    description: 'Doğrulanmış PID, failsafe, EKF2 ve Geofence parametrelerini QGroundControl 5-sütunlu PX4 .params formatında üretir.',
    template: '/px4',
  },
  {
    command: '/diff',
    label: 'Sürüm / Uçuş Farkı (Diff)',
    description: 'İki gövdeyi veya Taban vs Doğrulanmış uçuşu C++20 SITL üzerinde karşılaştırıp KPI + ArduPilot/PX4 fark raporu üretir.',
    template: '/diff quad vtol',
  },
  {
    command: '/bode',
    label: 'Bode Marjı & FFT Çentik Filtre',
    description: 'Açık çevrim faz/kazanç marjı (PM/GM) ve 400 Hz FFT jiroskop titreşim spektrumu ile INS_HNTCH / IMU_GYRO_NF tasarlar.',
    template: '/bode',
  },
  {
    command: '/terrain',
    label: '3B Arazi & Engel Haritası (AGL/MSL)',
    description: '3B DEM yükselti profili, lazer altimetre AGL arazi takibi ve bina/kule/silo 3B engel kaçınma doğrulaması çalıştırır.',
    template: '/terrain mountain',
  },
  {
    command: '/archive',
    label: 'Kalıcı Sürüm & Regresyon Arşivi',
    description: 'Disk tabanlı sürüm geçmişini, trend grafiklerini ve iki geçmiş sürüm arası (A vs B) regresyon farkını getirir.',
    template: '/archive diff v1.4.0-rc1 v1.6.0',
  },
  {
    command: '/memory',
    label: 'Uçuş Hafızasına Kaydet',
    description: 'Doğrulanmış son parametre setini kalıcı uçuş hafızasına altın referans olarak kaydeder.',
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
      intentSummary: `${vehicleCount} İHA sürü çarpışma önleme doğrulaması (${preset} · ${strategy}, min ${minSeparationM}m)`,
      thinkingSteps: [
        `Sürü senaryosu seçildi: ${preset} (${vehicleCount} adet bağımsız C++20 400 Hz İHA, sysid 1..${vehicleCount}).`,
        `Önce eşzamanlı taban (ayrıştırmasız) uçuş çalıştırılarak gerçek 3B çarpışma ihlalleri ölçülecek.`,
        `Ardından ${strategy} stratejisiyle 3B ayrıştırma uygulanıp minimum ≥ ${minSeparationM}m mesafe ve %100 MAVLink CRC doğrulanacak.`,
      ],
      actions: [
        {
          kind: 'verify_swarm_coordination',
          toolName: 'verify_swarm_coordination',
          rationale: `${vehicleCount} araçlık sürü için C++20 SITL 3B ayrıştırma ve çiftler arası mesafe doğrulaması yürüt`,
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
      intentSummary: `Bode Faz/Kazanç Marjı & 400 Hz FFT Çentik Filtre Analizi (${airframeType} · ${axis.toUpperCase()})`,
      thinkingSteps: [
        `${airframeType} gövdesi için açık çevrim Bode frekans yanıtı (0.5–180 Hz) ve PM/GM kararlılık marjları hesaplanacak.`,
        `400 Hz jiroskop akışı üzerinde Radix-2 FFT uygulanarak baskın motor/pervane harmonikleri tespit edilecek.`,
        `Kademeli biquad çentik filtresi doğrulanıp ArduPilot (INS_HNTCH_*) ve PX4 (IMU_GYRO_NF*) parametreleri üretilecek.`,
      ],
      actions: [
        {
          kind: 'analyze_frequency_and_notch',
          toolName: 'analyze_frequency_and_notch',
          rationale: 'Bode faz/kazanç marjı ve 400 Hz FFT harmonik çentik filtre analizini yürüt',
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
      intentSummary: `3B Arazi DEM & Engel Kaçınma Doğrulaması (${preset} · ${airframeType})`,
      thinkingSteps: [
        `${preset} DEM yükselti haritası (MSL) ve 3B bina/kule/silo engelleri modellenecek.`,
        'Ham sabit barometrik MSL uçuşu ile LiDAR AGL arazi takibi + 3B engel kaçınma koridoru karşılaştırılacak.',
        '0 CFIT / 0 çarpışma koşulu doğrulanıp ArduPilot (TERRAIN_* / OA_*) ve PX4 (MPC_ALT_MODE / CP_DIST) parametreleri üretilecek.',
      ],
      actions: [
        {
          kind: 'verify_terrain_obstacles',
          toolName: 'verify_terrain_obstacles',
          rationale: '3B Arazi & Engel Haritası (AGL/MSL) doğrulamasını yürüt',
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
        intentSummary: `Geçmiş Sürüm Regresyon Diff: ${entryAId} → ${entryBId}`,
        thinkingSteps: [
          `Kalıcı disk arşivinden ${entryAId} ve ${entryBId} sürümleri çekilecek.`,
          '10 telemetri metriği + ArduPilot (.param) ve PX4 (.params) parametre farkları hesaplanacak.',
        ],
        actions: [
          {
            kind: 'diff_archived_releases',
            toolName: 'diff_archived_releases',
            rationale: `${entryAId} ve ${entryBId} sürümlerini arşiv üzerinden karşılaştır`,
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
      intentSummary: `Kalıcı Sürüm & Regresyon Arşivi Sorgulanıyor (${airframeFilter})`,
      thinkingSteps: [
        'Disk tabanlı sürüm arşivi (regression_archive.json) sorgulanacak.',
        'Kronolojik skor, roll aşımı, batarya ve EKF trend serileri ile otomatik regresyon alarmı değerlendirilecek.',
      ],
      actions: [
        {
          kind: 'query_regression_archive',
          toolName: 'query_regression_archive',
          rationale: 'Kalıcı sürüm arşivini ve regresyon trend özetini getir',
          scenarioId,
          args: { airframeType: airframeFilter },
        },
      ],
    };
  }

  // Detect PX4 .params export (/px4)
  if (lower.startsWith('/px4') || /px4\s*\.?params|px4\s*parametre|qgc\s*px4/.test(lower)) {
    return {
      intentSummary: `Doğrulanmış parametreler PX4 QGroundControl (.params TSV) formatına aktarılıyor`,
      thinkingSteps: [
        `Aktif senaryo (${scenarioId}) ve gövde profili için PX4 SYS_AUTOSTART, MC_*, MPC_*, BAT1_*, EKF2_* ve GF_* eşlemeleri oluşturulacak.`,
      ],
      actions: [
        {
          kind: 'export_px4_params',
          toolName: 'export_px4_params',
          rationale: 'Doğrulanmış PID ve failsafe kazançlarını QGroundControl 5-sütunlu PX4 .params formatına dönüştür',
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
      intentSummary: `C++20 SITL A/B Sürüm Farkı Karşılaştırması (${airframeA} vs ${airframeB}, ${scenarioId})`,
      thinkingSteps: [
        `Baz (Sürüm A: ${airframeA}, ${modeA}) ve Aday (Sürüm B: ${airframeB}, ${modeB}) ${scenarioId} senaryosunda doğrulanacak.`,
        '9 fiziksel KPI farkı, ArduPilot .param ve PX4 .params satır farkları (Diff) hesaplanacak.',
      ],
      actions: [
        {
          kind: 'compare_flight_versions',
          toolName: 'compare_flight_versions',
          rationale: `${airframeA} ile ${airframeB} sürümlerini C++20 SITL üzerinde A/B karşılaştır`,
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
            `1. İkili uçuş kaydı (${logFormat.toUpperCase()}) ayrıştırılıp kök anomali teşhis edilecek.`,
            `2. Teşhis edilen senaryo (${scenarioId}) C++20 + Python kapalı döngü doğrulayıcısına aktarılacak.`,
            `3. Doğrulanmış PID kazançlarıyla ${monteCarloRuns} koşuluk Monte Carlo P05/P95 zarfı çıkarılacak.`,
            '4. 3-Uzmanlı GNC Konseyi ve 5 fiziksel kanıt kuralı denetlenecek.',
            '5. Otomatik CI/CD Sürüm Kapısı (Exit Code + JUnit XML + .md Sertifika) tamamlanacak.',
          ]
        : preset === 'rapid_tune_chain'
          ? [
              `1. ${scenarioId} senaryosunda kapalı döngü SITL doğrulaması çalıştırılacak.`,
              `2. Doğrulanmış kazançlarla ${monteCarloRuns} koşuluk Monte Carlo P05/P95 testi yürütülecek.`,
              '3. 3-Uzmanlı GNC Konseyi onayı ve sertifika oluşturulacak.',
            ]
          : [
              `1. ${scenarioId} senaryosunda kapalı döngü SITL doğrulaması çalıştırılacak.`,
              `2. Doğrulanmış PID ile ${monteCarloRuns} koşuluk Monte Carlo P05/P95 zarfı hesaplanacak.`,
              '3. 3-Uzmanlı GNC Konseyi & fiziksel kanıt denetimi yapılacak.',
              '4. Otomatik CI/CD Sürüm Kapısı ve birleşik doğrulama sertifikası (.md) üretilecek.',
            ];

    return {
      intentSummary: `Çok adımlı otonom ajan zinciri başlatılıyor (${preset}, ${stepLabels.length} adım)`,
      thinkingSteps: stepLabels,
      actions: [
        {
          kind: 'run_autonomous_pipeline',
          toolName: 'run_autonomous_pipeline',
          rationale: `${stepLabels.length} adımlı MCP doğrulama zincirini otomatik veri aktarımıyla yürüt`,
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
      intentSummary: `${scenarioId} için ${runs} koşuluk Monte Carlo Stres & Domain Randomization analizi başlatılıyor`,
      thinkingSteps: [
        `Senaryo seçildi: ${scenarioId} (${runs} rastgeleleştirilmiş C++20 SITL koşusu).`,
        'Rüzgar, batarya SoC, faydalı yük ve motor verimi dağılımları taranarak P05/P50/P95 istatistiksel güvenlik zarfı hesaplanacak.',
      ],
      actions: [
        {
          kind: 'run_monte_carlo_stress',
          toolName: 'run_monte_carlo_stress',
          rationale: `${runs} paralel SITL koşusuyla P05/P95 istatistiksel güvenlik zarfını çıkar`,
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
      intentSummary: '6-Senaryo Otomatik Regresyon Benchmark Matrisi yürütülüyor',
      thinkingSteps: [
        'İstek tüm SITL doğrulama senaryolarının toplu regresyon testi olarak sınıflandırıldı.',
        'MCP `run_regression_suite` aracı ile 6 senaryo (PID, Rüzgar/Batarya, GPS/EKF, Aktüatör/Sensör, Çoklu Waypoint/Geofence, Nominal) ardışık çalıştırılacak.',
      ],
      actions: [
        {
          kind: 'run_regression_suite',
          toolName: 'run_regression_suite',
          rationale: 'Tüm 6 senaryoyu C++20 + Python kapalı döngü doğrulamasından geçir',
          scenarioId,
          args: { maxIterations: currentOverrides.maxIterations },
        },
      ],
    };
  }

  if (lower.startsWith('/memory') || /hafızaya kaydet|hafizaya kaydet|altın referans|pinle/.test(lower)) {
    return {
      intentSummary: 'Doğrulanmış uçuş sonucu kalıcı uçuş hafızasına kaydediliyor',
      thinkingSteps: [
        'Mevcut doğrulanmış raporun metrikleri ve nihai ArduCopter parametreleri özetlenecek.',
        'Kalıcı uçuş hafızası deposuna (localStorage) altın referans olarak eklenecek.',
      ],
      actions: [
        {
          kind: 'save_memory',
          toolName: 'flight_memory_save',
          rationale: 'Mevcut doğrulama raporunu kalıcı uçuş hafızasına kaydet',
          scenarioId,
          args: { scenario: scenarioId },
        },
      ],
    };
  }

  if (lower.startsWith('/crc') || /mavlink.*crc|crc.*test|paket.*doğrula|hex.*doğrula/.test(lower)) {
    return {
      intentSummary: 'MAVLink v2 X.25 CRC-16/MCRF4XX bağımsız çerçeve denetimi',
      thinkingSteps: [
        'Son SITL koşusundan alınan ham 0xFD ikili hex çerçevesi seçilecek.',
        'MCP `inspect_mavlink_frame` aracı ile TypeScript CRC-16/MCRF4XX doğrulaması çalıştırılacak.',
      ],
      actions: [
        {
          kind: 'inspect_mavlink_frame',
          toolName: 'inspect_mavlink_frame',
          rationale: 'Ham MAVLink v2 hex paketini bağımsız X.25 CRC ile doğrula',
          scenarioId,
          args: {},
        },
      ],
    };
  }

  if (lower.startsWith('/council') || /konsey|uzman.*incele|kanıt|kanit|sertifika|go\/no-go/.test(lower)) {
    return {
      intentSummary: '3-Uzmanlı GNC Konseyi & Fiziksel Kanıt Doğrulaması',
      thinkingSteps: [
        'Kontrol Teorisi, Enerji & İtki ve Navigasyon & MAVLink CRC uzmanları mevcut raporu inceleyecek.',
        'MCP `verify_engineering_claims` aracı ile fiziksel eşiklere karşı kanıt tablosu oluşturulacak.',
      ],
      actions: [
        {
          kind: 'verify_engineering_claims',
          toolName: 'verify_engineering_claims',
          rationale: '3-uzmanlı GNC konsey değerlendirmesi ve fiziksel kanıt doğrulaması çalıştır',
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
      intentSummary: `Aday PID kazançları MCP tune_pid_gains ile taban uçuşa karşı test ediliyor`,
      thinkingSteps: [
        `Hedef senaryo: ${String(pidArgs.scenario)}.`,
        'Aday PID kazançları C++20 400 Hz SITL çekirdeğinde taban uçuşla yan yana karşılaştırılacak.',
      ],
      actions: [
        {
          kind: 'tune_pid_gains',
          toolName: 'tune_pid_gains',
          rationale: 'Belirtilen PID kazançlarını taban koşuya karşı test et ve delta hesapla',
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
      ? `${scenarioId} üzerinde özel arıza parametreleriyle kapalı döngü doğrulama başlatılıyor`
      : `${scenarioId} senaryosunda kapalı döngü doğrulama ve GNC konsey değerlendirmesi başlatılıyor`,
    thinkingSteps: [
      `Senaryo seçildi: ${scenarioId}.`,
      hasCustomFault
        ? `Çıkarılan fiziksel enjeksiyonlar: ${JSON.stringify(extractedOverrides)}.`
        : 'Mevcut arıza profili korunarak Python 3.11 + C++20 kapalı döngü doğrulayıcısı çağrılacak.',
      'Doğrulama sonrası 3-Uzmanlı GNC Konseyi ve fiziksel kanıt doğrulayıcı otomatik güncellenecek.',
    ],
    actions: [
      {
        kind: 'run_closed_loop_verify',
        toolName: 'run_closed_loop_verify',
        rationale: 'C++20 SITL + Python 3.11 kapalı döngü ajanını çalıştır ve güvenlik zarfına yakınsa',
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
      claim: 'Nihai uçuş tüm güvenlik zarfı ve geofence sınırları içinde tamamlandı (çarpışma, brownout ve NFZ ihlali yok).',
      status: !m.crashed && !m.brownout && !m.geofenceBreached && !m.noFlyZoneBreached && report.finalVerdict === 'PASS'
        ? 'VERIFIED'
        : !m.crashed && !m.brownout
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: `Sonuç ${report.finalVerdict} (${report.finalScore}/100), crashed=${String(m.crashed)}, fenceBreach=${String(Boolean(m.geofenceBreached || m.noFlyZoneBreached))}`,
      threshold: 'PASS, 100/100, 0 ihlal',
    },
    {
      id: 'claim-attitude-stability',
      claim: 'Roll/Pitch tutum tepkisi sönümlü ve salınım indeksi güvenli sınırın altında.',
      status: m.rollOvershootPct <= 18 && m.oscillationIndex <= 2.6
        ? 'VERIFIED'
        : m.rollOvershootPct <= 28
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: `Roll aşımı %${m.rollOvershootPct.toFixed(1)} (taban %${base.rollOvershootPct.toFixed(1)}), salınım ${m.oscillationIndex.toFixed(2)}`,
      threshold: 'Aşım ≤ %18, Salınım ≤ 2.6',
    },
    {
      id: 'claim-energy-headroom',
      claim: 'LiPo batarya gerilimi kritik 12.80V tabanının üstünde ve motor doyumu kontrol altında.',
      status: m.minBatteryV >= 12.8 && m.maxMotorSaturationPct <= 92
        ? 'VERIFIED'
        : m.minBatteryV >= 12.4
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: `Min voltaj ${m.minBatteryV.toFixed(2)}V (taban ${base.minBatteryV.toFixed(2)}V), maks motor doyumu %${m.maxMotorSaturationPct.toFixed(1)}`,
      threshold: 'Min ≥ 12.80V, Doyum ≤ %92',
    },
    {
      id: 'claim-ekf-corridor',
      claim: 'EKF2 yatay konum sapması GPS kesintisi dahil 3.80m güvenlik koridoru içinde kaldı.',
      status: m.maxEkfDriftM <= 3.8
        ? 'VERIFIED'
        : m.maxEkfDriftM <= 5.5
          ? 'PARTIAL'
          : 'REFUTED',
      evidence: `Maks EKF sapması ${m.maxEkfDriftM.toFixed(2)}m (taban ${base.maxEkfDriftM.toFixed(2)}m), maks EKF var ${m.maxEkfPosVariance.toFixed(2)}`,
      threshold: 'EKF sapması ≤ 3.80m',
    },
    {
      id: 'claim-mavlink-crc',
      claim: 'Üretilen tüm MAVLink v2 (0xFD) ikili çerçeveleri bağımsız X.25 CRC-16/MCRF4XX testini geçti.',
      status: crcOk ? 'VERIFIED' : 'REFUTED',
      evidence: `${report.mavlinkAudit.crcVerifiedCount}/${report.mavlinkAudit.totalSampledFrames} geçerli paket (CRC %${report.mavlinkAudit.integrityPct.toFixed(1)})`,
      threshold: '0 bozuk paket, %100 CRC',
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
      role: 'Kontrol Teorisi Uzmanı',
      domain: 'Kaskad PID & Faz Marjı',
      verdict: ctrlVerdict,
      score: ctrlScore,
      summary:
        ctrlVerdict === 'GO'
          ? `Roll aşımı %${base.rollOvershootPct.toFixed(1)} → %${m.rollOvershootPct.toFixed(1)} düzeyine indirildi; salınım indeksi (${m.oscillationIndex.toFixed(2)}) kritik sönüm zarfında.`
          : `Tutum tepkisinde %${m.rollOvershootPct.toFixed(1)} aşım veya ${m.oscillationIndex.toFixed(2)} salınım tespit edildi; rateD artırımı önerilir.`,
    },
    {
      role: 'Enerji & İtki Mühendisi',
      domain: 'LiPo Sag & Motor Satürasyonu',
      verdict: energyVerdict,
      score: energyScore,
      summary:
        energyVerdict === 'GO'
          ? `Min batarya ${base.minBatteryV.toFixed(2)}V → ${m.minBatteryV.toFixed(2)}V seviyesine yükseldi; motor doyumu %${m.maxMotorSaturationPct.toFixed(1)} ile güvenli itki marjında.`
          : `Batarya ${m.minBatteryV.toFixed(2)}V tabanına veya %${m.maxMotorSaturationPct.toFixed(1)} itki doyumuna yaklaştı; seyir hızı düşürülmeli.`,
    },
    {
      role: 'Navigasyon & Güvenlik Denetçisi',
      domain: 'EKF2 Koridor & MAVLink v2 CRC',
      verdict: navVerdict,
      score: navScore,
      summary:
        navVerdict === 'GO'
          ? `EKF yatay sapma ${base.maxEkfDriftM.toFixed(2)}m → ${m.maxEkfDriftM.toFixed(2)}m ile 3.8m koridoru içinde; ${report.mavlinkAudit.totalSampledFrames} MAVLink paketinde %${report.mavlinkAudit.integrityPct.toFixed(0)} CRC bütünlüğü.`
          : `EKF sapması ${m.maxEkfDriftM.toFixed(2)}m veya CRC hatası saptandı; optik akış yedeklemesi doğrulanmalı.`,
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
      : 'Parametre değişikliği gerekmedi (nominal zarf)';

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
    `# AeroVerify Uçuşa Elverişlilik Doğrulama Sertifikası`,
    ``,
    `- **Senaryo:** ${report.scenarioName} (\`${report.scenarioId}\`)`,
    `- **GNC Konsey Onayı:** **${council.overallSignoff}** (${council.consensusScore}/100)`,
    `- **Kapalı Döngü Sonucu:** ${report.initialVerdict} (${report.initialScore}/100) → **${report.finalVerdict} (${report.finalScore}/100)** (${report.totalIterations} iterasyon)`,
    `- **MAVLink v2 CRC-16/MCRF4XX Bütünlüğü:** %${report.mavlinkAudit.integrityPct.toFixed(1)} (${report.mavlinkAudit.crcVerifiedCount}/${report.mavlinkAudit.totalSampledFrames} çerçeve)`,
    ``,
    `## 1. 3-Uzmanlı GNC Konsey Değerlendirmesi`,
    ``,
    `| Uzman | Alan | Karar | Skor | Özet |`,
    `| :--- | :--- | :---: | :---: | :--- |`,
    ...council.experts.map(
      (e) => `| ${e.role} | ${e.domain} | **${e.verdict}** | ${e.score}/100 | ${e.summary} |`
    ),
    ``,
    `## 2. Fiziksel İddia & Telemetri Kanıt Doğrulayıcı`,
    ``,
    `| Durum | Mühendislik İddiası | Gözlenen Kanıt | Eşik |`,
    `| :---: | :--- | :--- | :--- |`,
    ...claims.map(
      (c) => `| ${c.status} | ${c.claim} | ${c.evidence} | ${c.threshold} |`
    ),
    ``,
  ];

  if (benchmarkRows.length > 0) {
    lines.push(
      `## 3. 6-Senaryo Regresyon Benchmark Matrisi`,
      ``,
      `| Senaryo | Başlangıç | Final | İter | Min V | Aşım | EKF Sapma | CRC |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
      ...benchmarkRows.map(
        (r) =>
          `| \`${r.scenarioId}\` | ${r.initialVerdict} (${r.initialScore}) | **${r.finalVerdict} (${r.finalScore})** | ${r.iterations} | ${r.minBatteryV.toFixed(2)}V | %${r.rollOvershootPct.toFixed(1)} | ${r.maxEkfDriftM.toFixed(2)}m | %${r.crcIntegrityPct.toFixed(0)} |`
      ),
      ``
    );
  }

  lines.push(
    `## ArduCopter Doğrulanmış Parametreler (\`.param\`)`,
    ``,
    '```text',
    report.ardupilotParams.trim(),
    '```',
    ``
  );

  return lines.join('\n');
}
