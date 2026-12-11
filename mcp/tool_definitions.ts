/**
 * MCP tool definitions (names, descriptions, JSON input schemas) advertised by tools/list.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */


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
