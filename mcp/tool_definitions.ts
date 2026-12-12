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
    description: 'Lists the available MAVLink/SITL verification scenarios, fault profiles and safety-envelope criteria.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'run_sitl_mission',
    description: 'Runs a single flight simulation in the compiled C++20 400 Hz RK4 6-DoF SITL kernel and returns telemetry, events and CRC-checked MAVLink v2 packets.',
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
        pid: { type: 'object', description: 'Optional PID and failsafe parameter overrides' },
        durationS: { type: 'number', minimum: 4, maximum: 60 },
        seed: { type: 'integer', minimum: 1 },
      },
      required: ['scenarioId'],
    },
  },
  {
    name: 'inject_fault_scenario',
    description: 'Runs a C++20 SITL verification with an injected custom wind/gust, battery SoC/internal resistance, GPS outage or roll step fault.',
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
    description: 'Applies the given PID and failsafe parameters and computes the metric improvement over the baseline flight.',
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
    description: 'Decodes a hex-encoded raw MAVLink v2 binary frame and checks it with an independent CRC-16/MCRF4XX (X.25).',
    inputSchema: {
      type: 'object',
      properties: {
        hex: { type: 'string', description: 'Hex-encoded MAVLink v2 packet starting with 0xFD' },
      },
      required: ['hex'],
    },
  },
  {
    name: 'run_closed_loop_verify',
    description: 'Starts the Python 3.11 closed-loop verification agent: C++20 SITL -> MAVLink CRC check -> root cause & hypothesis -> parameter revision -> PASS convergence + ArduCopter .param output.',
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
        scenario: { type: 'object', description: 'Optional custom scenario/fault parameters' },
        maxIterations: { type: 'integer', minimum: 1, maximum: 6, default: 5 },
        targetScore: { type: 'integer', minimum: 70, maximum: 100, default: 90 },
      },
    },
  },
  {
    name: 'export_ardupilot_params',
    description: 'Converts the verified PID and failsafe settings into ArduCopter / Mission Planner compatible .param text.',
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
    description: 'Runs all 6 SITL verification scenarios (PID, wind/battery, GPS/EKF, motor/baro/compass, multi-waypoint/geofence, nominal) through closed-loop verification one after another and returns a regression benchmark matrix.',
    inputSchema: {
      type: 'object',
      properties: {
        maxIterations: { type: 'integer', minimum: 1, maximum: 6, default: 5 },
      },
    },
  },
  {
    name: 'verify_engineering_claims',
    description: 'Reviews a scenario\'s closed-loop verification result with a 3-expert GNC council (control, energy, navigation/CRC) and 5 physical evidence rules; returns a GO / CONDITIONAL_GO / NO_GO sign-off.',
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
    description: 'Runs N randomized C++20 SITL flights over wind, gust, payload, battery SoC/internal resistance and motor efficiency distributions and computes a statistical P50/P95 safety envelope and pass rate (%).',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: {
          type: 'string',
          enum: ['nominal_hover', 'pid_oscillation_step', 'wind_energy_crisis', 'gps_denied_urban', 'actuator_sensor_fault', 'mission_geofence_rtl', 'custom'],
        },
        runs: { type: 'integer', minimum: 4, maximum: 40, default: 16 },
        seed: { type: 'integer', minimum: 1, default: 100 },
        pid: { type: 'object', description: 'Optional verified PID/failsafe configuration' },
      },
    },
  },
  {
    name: 'send_mavlink_command',
    description: 'Encodes a two-way MAVLink v2 command (#23 PARAM_SET, #76 COMMAND_LONG or #73 MISSION_ITEM_INT) and receives the vehicle\'s real #22 PARAM_VALUE / #77 COMMAND_ACK / #47 MISSION_ACK reply.',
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
    description: 'Decodes a Base64 Mission Planner / QGroundControl .tlog binary file and reports CRC integrity, battery collapse, GPS outage and EKF variance, plus a log-to-SITL replay scenario.',
    inputSchema: {
      type: 'object',
      properties: {
        base64: { type: 'string', description: 'Base64 .tlog binary content (max 2 MB)' },
      },
      required: ['base64'],
    },
  },
  {
    name: 'stream_mavlink_udp',
    description: 'Broadcasts real binary 0xFD MAVLink v2 packets over a safe loopback-only (127.0.0.1 / localhost) UDP socket (default port 14550).',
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
    description: 'Runs C++20/Python closed-loop verification on a custom multi-waypoint route with a cylindrical geofence and circular no-fly zones (NFZ); outputs the verified route, ArduCopter .param and QGroundControl WPL 110 (.waypoints).',
    inputSchema: {
      type: 'object',
      properties: {
        waypoints: { type: 'array', description: 'Up to 12 {northM, eastM, altM, holdS} waypoints' },
        noFlyZones: { type: 'array', description: 'Up to 6 circular {centerNorthM, centerEastM, radiusM} no-fly zones' },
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
    description: 'Manages a live two-way MAVLink v2 session with external PX4 (UDP 14540/14580) or ArduPilot (UDP 14550 or Mission Planner SITL TCP 5762/5763) over local loopback (127.0.0.1) only (connect, status, send_command, disconnect).',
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
    description: 'Auto-detects ArduPilot DataFlash (.bin, 0xA3 0x95), PX4 ULog (.ulg, ULog\\x01\\x12\\x35) or MAVLink (.tlog) binary flight logs, diagnoses vibration, clipping, motor imbalance, battery, GPS and EKF anomalies, and produces a SITL replay scenario.',
    inputSchema: {
      type: 'object',
      properties: {
        base64: { type: 'string', description: 'Base64 .bin, .ulg or .tlog binary file content (max 4 MB)' },
        filename: { type: 'string', description: 'Optional original file name' },
      },
      required: ['base64'],
    },
  },
  {
    name: 'list_airframes',
    description: 'Lists the airframe/vehicle profiles supported by the C++20 400 Hz RK4 kernel (Quadcopter X4, Hexacopter H6, fixed-wing, QuadPlane VTOL) with their physical parameters and MAVLink MAV_TYPE ids.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'run_ci_verification_gate',
    description: 'Runs an automatic CI/CD verification gate (PASS/FAIL, exit code 0/1) over the selected airframes x SITL scenarios and outputs ready JUnit XML and a GitHub Actions workflow YAML.',
    inputSchema: {
      type: 'object',
      properties: {
        airframes: {
          type: 'array',
          description: 'Airframe ids to test (quadcopter_x, hexacopter_heavy, fixed_wing, vtol_quadplane)',
        },
        scenarios: {
          type: 'array',
          description: 'SITL scenario ids to test',
        },
        minPassScore: { type: 'integer', minimum: 50, maximum: 100, default: 85 },
        minPassRatePct: { type: 'integer', minimum: 50, maximum: 100, default: 100 },
        includeMonteCarlo: { type: 'boolean', default: false },
        monteCarloRuns: { type: 'integer', minimum: 6, maximum: 20, default: 8 },
        projectDir: {
          type: 'string',
          default: 'aeroverify',
          description: 'Project folder inside the repository for the generated GitHub Actions workflow ("." = repository root)',
        },
      },
    },
  },
  {
    name: 'run_autonomous_pipeline',
    description: 'Runs a multi-step autonomous engineering verification chain in one call: flight-log analysis (.bin/.ulg) -> closed-loop SITL -> Monte Carlo P05/P95 with the verified PID -> 3-expert GNC council -> CI/CD release gate + combined certificate (.md).',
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
          description: 'Optional custom step order (analyze_log, closed_loop_verify, monte_carlo_stress, gnc_council, ci_release_gate)',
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
    description: 'Runs a multi-vehicle C++20 SITL collision-avoidance and 3D separation check for 2-5 drones (baseline conflict detection -> hybrid 3D / altitude layering / lateral corridor separation, pairwise minimum 3D distance matrix and NFZ/MAVLink CRC checks).',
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
    description: 'Exports the verified PID, failsafe, EKF2 and geofence gains in QGroundControl-compatible 5-column PX4 .params (TSV) format (SYS_AUTOSTART, MC_*, MPC_*, VT_*, FW_*, BAT1_*, EKF2_*, GF_*).',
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
    description: 'Compares two airframes, scenarios or the baseline vs verified version with real C++20/Python closed-loop verification; outputs 9 physical KPI differences, ArduPilot .param + PX4 .params line diffs and a Markdown report.',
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
    description: 'Runs Bode open-loop phase/gain margin (PM°, GM dB, closed-loop bandwidth, Ms) and 400 Hz Radix-2 FFT gyro vibration spectrum analysis + harmonic notch filter (INS_HNTCH_* / IMU_GYRO_NF*) design.',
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
    description: 'Runs a 3D terrain DEM elevation map, AGL/MSL laser-altimeter terrain following and 3D building/tower/silo obstacle-avoidance check; outputs ArduPilot (TERRAIN_* / OA_*) and PX4 (MPC_ALT_MODE / CP_DIST) parameters.',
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
      'Saves a verified flight/version record to the permanent on-disk regression archive (regression_archive.json) and returns the current trend analysis.',
    inputSchema: {
      type: 'object',
      properties: {
        releaseTag: { type: 'string', description: 'Version tag (e.g. v1.6.1-rc1)' },
        gitSha: { type: 'string', description: 'Short commit SHA (optional)' },
        notes: { type: 'string', description: 'Engineering release note' },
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
      'Queries the version & regression archive; returns trend series over time, PASS rate and automatic regression alerts filtered by airframe/scenario.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: { type: 'string', description: 'Scenario filter or "all"' },
        airframeType: { type: 'string', description: 'Airframe filter or "all"' },
        verdict: { type: 'string', description: 'PASS | WARN | FAIL | all' },
        limit: { type: 'number', minimum: 1, maximum: 120 },
      },
    },
  },
  {
    name: 'diff_archived_releases',
    description:
      'Compares any two past versions in the archive (version A vs version B) across 10 telemetry metrics + ArduPilot/PX4 parameter line diffs.',
    inputSchema: {
      type: 'object',
      required: ['entryAId', 'entryBId'],
      properties: {
        entryAId: { type: 'string', description: 'Reference version id or tag (e.g. v1.4.0-rc1)' },
        entryBId: { type: 'string', description: 'Candidate version id or tag (e.g. v1.6.0)' },
      },
    },
  },
  {
    name: 'run_ardupilot_sitl_flight_test',
    description:
      'Runs an automatic flight test on REAL ArduPilot SITL (Mission Planner SIMULATION / sim_vehicle.py) over loopback MAVLink only, optionally with the AeroVerify closed-loop gains, and restores the parameters. ArduCopter: GUIDED → ARM → TAKEOFF → hover → position step → LAND (altitude/attitude/drift/step metrics). ArduPlane: TAKEOFF mode (or continues an aircraft already circling) → loiter → altitude step → 500 m reposition → RTL (loiter radius, airspeed, stall margin, roll tracking, bank limit, TECS step); the aircraft is left circling home.',
    inputSchema: {
      type: 'object',
      properties: {
        transport: { type: 'string', enum: ['tcp', 'udp'], default: 'tcp' },
        port: {
          type: 'integer',
          description: 'TCP: SITL MAVLink port (default 5762; Mission Planner uses 5760). UDP: listen port (e.g. 14550)',
        },
        vehicle: {
          type: 'string',
          enum: ['auto', 'copter', 'plane'],
          default: 'auto',
          description: 'auto: read the vehicle type from the HEARTBEAT (ArduCopter → hover test, ArduPlane → loiter test)',
        },
        takeoffAltM: { type: 'number', minimum: 2, maximum: 120, default: 10, description: 'Copter: 2–30 m (default 10). Plane: loiter altitude 30–120 m (default 50)' },
        hoverS: { type: 'number', minimum: 3, maximum: 60, default: 8 },
        stepNorthM: { type: 'number', minimum: 0, maximum: 20, default: 5, description: 'Copter: north position step, 0 = none' },
        loiterS: { type: 'number', minimum: 15, maximum: 90, default: 30, description: 'Plane: measured loiter time' },
        stepAltM: { type: 'number', minimum: 0, maximum: 40, default: 20, description: 'Plane: altitude step, 0 = none' },
        paramSource: {
          type: 'string',
          enum: ['none', 'closed_loop', 'custom'],
          default: 'none',
          description: 'closed_loop: loads the AeroVerify verified gains of the selected scenario (plane: as ratios of the firmware roll gains)',
        },
        scenarioId: { type: 'string', description: 'Scenario for paramSource=closed_loop (default pid_oscillation_step)' },
        params: { type: 'object', description: 'paramSource=custom: { "ATC_RAT_RLL_P": 0.15, ... } or ArduPlane { "RLL_RATE_P": 0.1 }' },
        paramText: { type: 'string', description: 'paramSource=custom: ArduPilot .param text (NAME,VALUE lines)' },
        restoreParams: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'run_sitl_fidelity_benchmark',
    description:
      'Simulator ↔ real firmware fidelity comparison: runs the selected scenarios both in the AeroVerify C++20 kernel and in REAL ArduPilot SITL with the same profile, compares the metrics with the same function and reports systematic model deviations. ArduCopter: wind, gusts, GPS loss, motor and barometer faults via SIM_* parameters, 7 metrics, ≈ 60–75 s per scenario. ArduPlane (detected automatically): loiter in calm air and in wind, a 60 m climb and a hold-out scenario at 18 m/s; loiter radius, bank, ground speed, throttle and climb metrics, ≈ 1–1.5 min per scenario.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarios: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              'nominal_hover',
              'wind_energy_crisis',
              'gps_denied_urban',
              'actuator_sensor_fault',
              'holdout_crosswind',
              'plane_loiter_calm',
              'plane_loiter_wind',
              'plane_climb',
              'holdout_plane_slow_wind',
            ],
          },
          description: 'Leave empty to run every scenario of the connected firmware',
        },
        port: { type: 'integer', description: 'ArduPilot SITL TCP port (default 5762)' },
      },
    },
  },
  {
    name: 'probe_arduplane_sitl',
    description:
      'Flies REAL ArduPlane SITL through a fixed calibration profile (takeoff → 500 m leg with climb → 45 s loiter → 500 m leg in a steady crosswind → 45 s loiter → RTL) and records cruise airspeed, climb rate, bank angle, loiter radius, wind crab and throttle. These are the reference numbers for the fixed-wing model. SITL and loopback only; ≈ 4–5 min of real-time flight; the aircraft is left circling home in RTL.',
    inputSchema: {
      type: 'object',
      properties: {
        port: { type: 'integer', description: 'ArduPlane SITL TCP port (default 5762)' },
        windMps: { type: 'number', description: 'Steady wind for the second leg, m/s (default 8, max 15)' },
        profile: {
          type: 'string',
          enum: ['takeoff_wind', 'performance'],
          description: 'takeoff_wind (default) or performance: loiter at 16/22/28 m/s, climb and descend 80 m (may start from an aircraft already circling)',
        },
      },
    },
  },
];
