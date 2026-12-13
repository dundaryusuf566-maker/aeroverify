# AeroVerify — Closed-Loop Multi-Physics MAVLink/SITL Verification Agent & MCP Control Plane

**Live demo:** https://aeroverify.onrender.com (free instance: the first visit after 15 idle minutes takes about a minute to wake up) · **Team KalX:** Yusuf Dündar, Serkan Dündar

**AeroVerify** is a hybrid-language (**C++20 + Python 3.10+ + TypeScript + React/Three.js**) autonomous flight-software verification platform and **Model Context Protocol (MCP)** control plane for UAVs.

Instead of generating unverified text, AeroVerify executes real closed-loop verification inside a compiled **400 Hz 6-DoF RK4 multi-physics SITL kernel**, synthesizes and validates genuine **bidirectional MAVLink v2** binary packets (`0xFD`, X.25 CRC-16/MCRF4XX), diagnoses physical failure modes, converges PID/failsafe parameters across four airframes (**Quadcopter X4**, **Hexacopter H6 Heavy**, **Fixed-Wing**, **VTOL QuadPlane**), and exports SITL-verified **ArduPilot `.param`**, **QGroundControl PX4 `.params` (TSV)**, **QGC `WPL 110` (`.waypoints`)**, **`.tlog`**, **JUnit XML**, and **GitHub Actions CI/CD** artifacts.

## Install in one step

| You want to… | Do this |
| :--- | :--- |
| **Use it** (nothing installed) | Download `AeroVerify-<version>-windows-x64.zip` from **Releases**, extract, double-click **`AeroVerify.cmd`**. Node.js, Python, the kernel and the UI are inside. |
| **Develop it** (Windows) | `git clone` → double-click **`AeroVerify.cmd`**. Missing Node.js / Python / C++ compiler are offered via `winget`, then it builds, starts and opens the browser. |
| **Develop it** (Linux / macOS) | `git clone` → `sh aeroverify.sh` |

Step-by-step guide, troubleshooting and how to build the portable package: **[INSTALL.md](INSTALL.md)** (Turkish: [KURULUM.md](KURULUM.md)).

The console, the server messages, the kernel's verdict reasons and the agent's diagnoses are available in **English** (default) and **Turkish**; switch with **EN / TR** in the console.

---

## Highlights & Capabilities

| Layer | Technology | Core Capabilities | Verified Tests |
| :--- | :--- | :--- | :---: |
| **Multi-Physics SITL & MAVLink v2 Kernel** | **C++20** (`g++ -O3`) | 400 Hz RK4 6-DoF dynamics, 4 airframes (`MAV_TYPE 2/13/1/22`), cascaded PID + AirMode, Dryden wind/gust/shear, LiPo sag, GPS/EKF2-Lite, motor/baro/compass faults, multi-waypoint + cylindrical geofence/NFZ avoidance, 16-message MAVLink v2 binary codec | **50 / 50** |
| **Closed-Loop Verification Agent** | **Python 3.10+** | 6 deterministic failure scenarios, root-cause diagnosis, iterative PID/failsafe convergence, independent Python MAVLink CRC-16/MCRF4XX verification, airframe-specific ArduPilot `.param` generation | **11 / 11** |
| **MCP Control Plane & Bridges** | **TypeScript / Node.js** | **30 MCP tools + 3 MCP resources** (JSON-RPC 2.0, MCP `2024-11-05`…`2025-06-18` negotiated, HTTP & `stdio`), persistent disk-backed regression archive & historical diff, 3D terrain DEM/AGL/obstacle verifier, open-loop Bode + 400 Hz Radix-2 FFT harmonic notch designer, 2–5 UAV swarm deconfliction, 5-step autonomous pipeline, CI/CD release gate (`0`/`1` exit code + JUnit XML), **real ArduCopter SITL flight test & sim-to-firmware fidelity benchmark (Mission Planner, TCP)**, PX4/ArduPilot loopback UDP/TCP bridge, `.bin`/`.ulg`/`.tlog` binary log analyzer, parallel Monte Carlo P05/P50/P95 | **57 / 57** |
| **Operator Console & 3D Visualization** | **React 19 + Three.js + SVG** | English/Turkish console with light & dark themes, a 3-step setup panel and narrow-screen layout; 7-tab engineering console, 3-mode WebGL 3D Replay (Single-UAV, Multi-UAV Swarm, 3D Terrain DEM & Obstacles with live LiDAR AGL beam), interactive 2D NED Mission/NFZ planner, Bode & FFT charts, Release Trend & Historical Diff viewer, AI agent workbench with slash commands; one-step launcher & portable package | **33 / 33** |

> **Total Automated Test Coverage:** **163 / 163 passing tests** across C++20 (`55`), Python (`11`), MCP/HTTP/MAVLink control plane (`64`) and UI math + agent tooling + language support + launcher (`33`), plus 2 opt-in tests against a **real ArduCopter SITL** (`AEROVERIFY_SITL_TCP_PORT=5762`). MAVLink wire fixtures are cross-checked against **pymavlink**. CI runs the full suite on **Linux and Windows** (`.github/workflows/ci.yml`).

---

## Dual-Mode Execution

AeroVerify runs in two fully synchronized modes:

1. **Standalone Hybrid Web & MCP Application (`aeroverify/`):** Self-contained directory with its own `package.json`, Express + Vite server (default port `3001`), standalone React UI, `stdio` MCP server, and CI/CD CLI.
2. **Integrated Operator Console:** Mounted directly inside the host workspace UI and server (`/api/aeroverify/*`), with one-click project export.

> Supported platforms: **Linux, macOS and Windows 10/11** (see [Windows setup](#windows-setup)).

---

## System Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│            Operator Console & Autonomous Workbench (React + Three.js)      │
│  • 4 Airframes (Quad X4 / Hexa H6 / Fixed-Wing / VTOL QuadPlane)           │
│  • Telemetry & Artificial Horizon HUD • 2D NED Track • Fault Injection     │
│  • 3-Mode WebGL 3D Player: Single-UAV • Multi-UAV Swarm • 3D Terrain/DEM   │
│  • Interactive 2D Mission & Geofence/NFZ Planner + QGC WPL 110 Export      │
│  • Bode & 400 Hz FFT Notch • Release Archive/Trend/Diff • CI/CD Gate       │
│  • Live PX4/ArduPilot UDP Bridge & .bin / .ulg / .tlog Binary Log Analyzer │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ HTTP / JSON-RPC 2.0
┌─────────────────────────────────────▼──────────────────────────────────────┐
│      MCP Control Plane & MAVLink Bridge — TypeScript (30 Tools, 3 Res)     │
│  • Persistent Release & Regression Archive (`regression_archive.json`)     │
│  • 3D Terrain DEM, AGL/MSL LiDAR Tracking & Building/Tower Obstacle Check  │
│  • Bode Phase/Gain Margin + 400 Hz Radix-2 FFT Cascaded Biquad Notch       │
│  • QGC PX4 `.params` TSV Exporter & A/B Flight/Release Diff                │
│  • 2–5 UAV Swarm 3D Deconfliction • 5-Step Autonomous Verification Chain   │
│  • Multi-Airframe CI/CD Gate (Exit Code 0/1, JUnit XML, GitHub Actions)    │
│  • Loopback-Only (`127.0.0.1`) PX4/ArduPilot UDP Bridge & Log Analyzer     │
│  • Parallel Monte Carlo Stress Engine (Mulberry32 PRNG, P05/P50/P95)       │
│  • Standalone `stdio` MCP Server (`mcp/stdio_server.ts`)                   │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ stdin / stdout JSON (shell=false)
┌─────────────────────────────────────▼──────────────────────────────────────┐
│           Closed-Loop Verification Agent — Python 3.11 (`agent/`)          │
│  1. Execute C++20 SITL         2. Independent 16-Msg MAVLink CRC Audit     │
│  3. Root-Cause Hypothesis      4. PID / ECO_RTL / OptFlow / AVOID_CLAMP    │
│  5. Converge Until PASS        6. Airframe-Specific ArduPilot `.param`     │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ Native Binary (2–9 ms/flight)
┌─────────────────────────────────────▼──────────────────────────────────────┐
│        High-Frequency Simulation Kernel — C++20 400 Hz RK4 (`core/`)       │
│  4-Airframe 6-DoF Physics (Wing Lift Unloading • 6-Rotor Redundancy)       │
│  Cascaded PID + AirMode • Dryden Wind/Gust/Shear • LiPo Voltage Sag        │
│  Multi-Waypoint Sequencing • Cylindrical Geofence & Tangential NFZ Avoid   │
│  GPS/EKF2-Lite Dead-Reckoning • Motor, Baro & Compass EMI Fault Physics    │
│  16-Message Bidirectional MAVLink v2 Codec (`0xFD`, X.25 CRC-16/MCRF4XX)   │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## Directory Structure

```text
aeroverify/
├── README.md                        # Project documentation (this file)
├── package.json                     # Standalone scripts & dependencies
├── server.ts                        # Standalone Express + Vite server (port 3001)
├── index.html                       # Standalone SPA entry
├── vite.config.ts                   # Vite + Tailwind CSS v4 configuration
├── tsconfig.json                    # Standalone TypeScript config
├── .env.example                     # Optional host/token/runtime/Gemini settings (all optional)
├── .github/workflows/ci.yml         # Linux + Windows CI: typecheck, 163 tests, build, CI gate
├── AeroVerify.cmd                   # Windows: double-click to set up (winget) + start + open the browser
├── aeroverify.sh                    # Linux / macOS equivalent
├── INSTALL.md                       # Installation & troubleshooting guide
├── KURULUM.md                       # Same guide in Turkish
├── .github/workflows/release.yml    # Tag v* → portable Windows/Linux packages on GitHub Releases
├── scripts/
│   ├── aeroverify.mjs               # Launcher: setup / start / doctor / shortcut (Node built-ins only)
│   ├── package.mjs                  # Portable package: esbuild server bundle + Node + embeddable Python + smoke test
│   ├── build-core.mjs               # Cross-platform C++20 kernel build (no make needed; Windows-safe)
│   └── test-agent.ts                # Cross-platform Python test runner (python3 / python / py -3)
├── core/                            # C++20 400 Hz SITL & MAVLink v2 kernel
│   ├── Makefile                     # POSIX alternative to scripts/build-core.mjs
│   ├── physics_engine.hpp           # Public entry point (presetScenario / runSimulation / serializeReportJson)
│   ├── sim/                         # Kernel split by concern — map in core/sim/README.md
│   │   ├── types.hpp · math.hpp · airframe.hpp · scenarios.hpp · config_json.hpp · report_json.hpp
│   │   ├── simulation.hpp           # Simulation class: run state + 8 ordered stages
│   │   ├── simulation_run.hpp       # Construction, step loop, metric finalisation
│   │   ├── sim_environment.hpp      # 1 wind/turbulence/gusts + injected faults
│   │   ├── sim_power_failsafe.hpp   # 2 GPS, battery, battery/GPS/EKF failsafes
│   │   ├── sim_estimator.hpp        # 3 EKF2-lite error-state estimator
│   │   ├── sim_flight_mode.hpp      # 4 flight mode, waypoints, geofence/NFZ shaping
│   │   ├── sim_control.hpp          # 5 guidance, altitude, attitude/rate PID, mixer
│   │   ├── sim_dynamics.hpp         # 6 RK4 6-DoF integration + airspace audit
│   │   ├── sim_telemetry.hpp        # 7 telemetry + MAVLink v2 stream
│   │   ├── sim_termination.hpp      # 8 touchdown / crash
│   │   └── evaluation.hpp           # Safety-envelope score & PASS/WARN/FAIL verdict
│   ├── mavlink_v2.hpp               # 16-message 0xFD wire codec + X.25 CRC-16/MCRF4XX
│   ├── json_lite.hpp                # Depth-bounded, NaN/Inf-safe JSON engine
│   ├── main.cpp                     # Native CLI runner (--stdin / --scenario / --list-scenarios)
│   └── test_kernel.cpp              # 50 deterministic C++20 unit tests (incl. hostile JSON input)
├── agent/                           # Python 3.11 closed-loop verification agent
│   ├── closed_loop_agent.py         # 6-scenario x 4-airframe diagnosis & convergence loop
│   ├── mavlink_inspector.py         # Independent 16-message Python CRC-16/MCRF4XX auditor
│   ├── ardupilot_export.py          # Airframe-specific ArduPilot `.param` exporter
│   └── test_agent.py                # 10 end-to-end Python + C++20 integration tests
├── mcp/                             # TypeScript MCP control plane & domain engines
│   ├── control_plane.ts             # Public facade + JSON-RPC 2.0 / MCP router (30 tools, 3 resources)
│   ├── mcp_protocol.ts              # Protocol versions, JSON-RPC types & helpers
│   ├── tool_definitions.ts          # The 30 MCP tool schemas (tools/list)
│   ├── tool_dispatch.ts             # executeMcpTool: tool name → implementation
│   ├── kernel_runner.ts             # Sandboxed C++ kernel / Python agent subprocesses, health report
│   ├── scenario_catalog.ts          # Scenario catalogue + untrusted-input sanitising
│   ├── monte_carlo.ts               # Seeded Monte Carlo stress (P05/P50/P95)
│   ├── param_exporters.ts           # MAVLink hex inspector, ArduPilot .param & QGC WPL 110 exporters
│   ├── audit_log.ts                 # Recent MCP call audit log
│   ├── mavlink_link.ts              # Real-autopilot MAVLink v2 client (TCP/UDP stream parser, params, commands, modes)
│   ├── ardupilot_flight_test.ts     # Automated ArduCopter SITL flight test + 4.7+ param renames/unit scaling
│   ├── plane_flight_test.ts         # Automated ArduPlane SITL flight test (loiter, TECS step, turn, RTL)
│   ├── plane_gains.ts               # AeroVerify → ArduPlane roll-gain ratios (RLL2SRV_TCONST, RLL_RATE_P)
│   ├── plane_fidelity.ts            # Fixed-wing kernel ↔ real ArduPlane fidelity scenarios & metrics
│   ├── plane_sitl_probe.ts          # ArduPlane SITL measurement flights used to calibrate the fixed-wing model
│   ├── sitl_fidelity.ts             # Internal kernel ↔ real ArduCopter / ArduPlane fidelity benchmark
│   ├── sitl_lock.ts                 # One real-SITL job at a time
│   ├── runtime.ts                   # Kernel (.exe) & Python interpreter resolution, UTF-8 child env
│   ├── stdio_server.ts              # Claude Desktop / Cursor / Gemini CLI stdio MCP server
│   ├── mavlink_protocol.ts          # Bidirectional MAVLink v2, `.tlog` codec, loopback UDP
│   ├── flight_log_analyzer.ts       # ArduPilot DataFlash `.bin` & PX4 ULog v1 `.ulg` parser
│   ├── sitl_udp_bridge.ts           # Live bidirectional PX4/ArduPilot loopback UDP bridge
│   ├── ci_gate.ts                   # Multi-airframe CI/CD gate, JUnit XML & GitHub Actions YAML
│   ├── ci_gate_cli.ts               # POSIX exit-code (0/1) CLI runner (`npm run ci:gate`)
│   ├── agent_pipeline.ts            # 5-step autonomous verification chain + Markdown certificate
│   ├── swarm_verifier.ts            # 2–5 UAV 3D collision-avoidance & separation matrix
│   ├── px4_diff.ts                  # QGC PX4 `.params` TSV generator & A/B version diff
│   ├── frequency_analyzer.ts        # Open-loop Bode PM/GM + 400 Hz Radix-2 FFT biquad notch
│   ├── terrain_obstacle.ts          # 3D Terrain DEM, AGL/MSL LiDAR & 3D obstacle avoidance
│   ├── regression_archive.ts        # Atomic disk-backed release archive, trends & diffs
│   ├── http_server.test.ts          # HTTP API: guards, 404s, job queue, MCP notifications
│   ├── mavlink_link.test.ts         # pymavlink wire fixtures, fake ArduCopter peer, optional real SITL flight
│   ├── sitl_fidelity.test.ts        # Fidelity metrics/tolerances, calibration regression + optional real SITL benchmark
│   ├── fidelity_reference.json      # Real ArduCopter 4.8 SITL measurements (calibration regression reference)
│   └── *.test.ts                    # 55 MCP, HTTP, MAVLink & domain engine unit/integration tests
├── data/
│   └── regression_archive.json      # Auto-seeded atomic release regression store (<= 120 entries)
└── ui/                              # Standalone React + Three.js operator console
    ├── AeroVerifyView.tsx           # 7-tab main operator console
    ├── AeroAgentWorkbench.tsx       # Autonomous MCP agent & multi-tool workbench
    ├── FlightReplay3DPanel.tsx      # Single-UAV 3D flight & airspace player
    ├── SwarmReplay3DPanel.tsx       # Multi-UAV 3D swarm separation player
    ├── TerrainReplay3DPanel.tsx     # 3D hypsometric DEM, buildings/towers & LiDAR beam player
    ├── TerrainObstaclePanel.tsx     # AGL/MSL elevation profile SVG & TERRAIN_*/MPC_ALT_MODE export
    ├── FrequencyAnalysisPanel.tsx   # Bode & 400 Hz FFT spectrum SVG + INS_HNTCH / IMU_GYRO_NF export
    ├── RegressionArchivePanel.tsx   # Persistent release archive, 5-metric trend SVG & historical diff
    ├── FlightParamsAndDiffPanel.tsx # ArduPilot `.param`, PX4 `.params` TSV & A/B version diff
    ├── MissionPlannerPanel.tsx      # 2D NED waypoint + geofence/NFZ planner & WPL 110 export
    ├── ExternalSitlAndLogsPanel.tsx # Live PX4/ArduPilot UDP bridge & `.bin`/`.ulg`/`.tlog` analyzer
    ├── AgentPipelinePanel.tsx       # Autonomous pipeline runner & unified Markdown certificate
    ├── SwarmCoordinationPanel.tsx   # Swarm 2D/3D tactical map & pairwise separation matrix
    ├── CiGatePanel.tsx              # CI/CD release gate matrix & JUnit/Workflow downloads
    ├── Lazy3DPanels.tsx             # Code-split three.js panels (loaded only when a 3D view opens)
    ├── ArduPilotFlightTestPanel.tsx # Real ArduCopter / ArduPlane SITL flight test runner, checks, charts & report
    ├── SitlFidelityPanel.tsx        # Sim ↔ firmware fidelity: per-metric table, track overlay, findings
    ├── apiToken.ts                  # Optional Bearer token for non-localhost deployments
    ├── ui_math.test.ts              # 20 UI math & agent-tooling tests fed by real kernel reports
    └── *.ts                         # Pure math, 3D geometry, trend, PX4/diff & agent utilities
```

---

## Supported Airframes (`airframeType`)

| Airframe ID | `MAV_TYPE` | Configuration | Key Physics Model Characteristics |
| :--- | :---: | :--- | :--- |
| `quadcopter_x` | `2` | 4 rotors · `1.80 kg` · `41.6 N` max thrust | Reference X4 frame, inertia-normalized cascaded PID & AirMode desaturation |
| `hexacopter_heavy` | `13` | 6 rotors · `3.20 kg` · `78.4 N` max thrust | Heavy payload frame with 40% single-motor fault redundancy |
| `fixed_wing` | `1` | Pusher wing · `2.00 kg` | Coordinated-turn point-mass model (L1 navigation + TECS) **calibrated against real ArduPlane SITL**: loiter radius, bank and throttle at 16/22/28 m/s, climb/sink limits and crosswind loiter (see `calibration/arduplane_sitl_reference.json`). A plane never hovers: scenarios are scaled ×10 in distance and ×2.5 in time and the target is circled |
| `vtol_quadplane` | `22` | 4 lift + 1 cruise · `3.05 kg` | Hybrid transition aerodynamics (up to 44% wing-lift unloading above `5.5 m/s`, `Q_ENABLE=1`) |

---

## Closed-Loop Verification Scenarios

| Scenario ID | Baseline Failure Mode | Autonomous Agent Diagnosis & Fix | Iterations | Result | MAVLink CRC |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `pid_oscillation_step` | **FAIL (0)** — `201.6%` roll overshoot, `4.50 s` settling, loss of control after the step | Lower outer `rollP/pitchP`, increase `rateP/rateD` damping, trim `rateI` | 3 | **PASS (100)** | 100% |
| `wind_energy_crisis` | **FAIL (48)** — `12.65 V` sag, no headway into a 16 m/s gust (`79 m` of `86 m` left) | Constrain cruise speed & lean angle, enable `ECO_RTL` at `>= 13.55 V` | 2 | **PASS (100)** | 100% |
| `gps_denied_urban` | **WARN (72)** — `14.3 m` EKF drift, then EKF failsafe → LAND (as real ArduCopter does) | Enable `opticalFlowEnabled` & `OPTICAL_FLOW_FALLBACK`, tighten EKF innovation gate | 2 | **PASS (100)** | 100% |
| `actuator_sensor_fault` | **FAIL (44)** — M2 `78%` thrust, `5.9 m` baro-drift altitude error, `28°` compass EMI | Activate adaptive mixer compensation, laser rangefinder (`RNGFND1`), and `GSF_YAW_RESET` | 2 | **PASS (100)** | 100% |
| `mission_geofence_rtl` | **FAIL (68)** — Direct waypoint leg breaches NFZ by `6.7 m` (airspace breach = hard FAIL) | Enable `AVOID_AND_CLAMP` (`FENCE_ENABLE=1`, `OA_TYPE=2`) tangential repulsion & gentle turn rate | 2 | **PASS (100)** | 100% |
| `nominal_hover` | **PASS (100)** — Within all safety envelopes | Verified without unnecessary parameter churn | 1 | **PASS (100)** | 100% |

---

## MCP Control Plane (`30 Tools`, `3 Resources`)

### Registered MCP Tools (`tools/list` / `tools/call`)
1. `list_scenarios` — Lists all 6 SITL scenarios and pass criteria.
2. `run_sitl_mission` — Executes a single 400 Hz C++20 SITL run for any airframe.
3. `inject_fault_scenario` — Injects wind/gust/shear, battery sag, GPS dropout, roll step, motor loss, baro drift, or compass EMI.
4. `tune_pid_gains` — Compares candidate PID/failsafe gains against baseline telemetry deltas.
5. `inspect_mavlink_frame` — Independently parses raw hex MAVLink v2 frames (`0xFD`) and verifies `CRC-16/MCRF4XX`.
6. `run_closed_loop_verify` — Runs the Python 3.11 + C++20 closed-loop verification agent and produces airframe-specific `.param` output.
7. `export_ardupilot_params` — Exports verified parameters in ArduPilot `.param` format (`FRAME_CLASS`, `AIRSPEED_*`, `Q_ENABLE`, `FENCE_*`, `OA_TYPE`, `RNGFND1_TYPE`, `EK3_YAW_USE_GSF`).
8. `run_regression_suite` — Runs all 6 SITL scenarios sequentially for a chosen airframe.
9. `verify_engineering_claims` — Audits a closed-loop report through a 3-specialist GNC Council and 6 physical evidence rules (`GO` / `CONDITIONAL_GO` / `NO_GO`).
10. `run_monte_carlo_stress` — Runs 6–40 randomized C++20 flights (Mulberry32 PRNG, 4-way parallel waves) to compute P05/P50/P95 safety envelopes and worst-case seeds.
11. `send_mavlink_command` — Generates bidirectional `PARAM_SET (#23 → #22)`, `COMMAND_LONG (#76 → #77)`, or `MISSION_ITEM_INT (#73 → #47)` wire packets with verified CRC responses.
12. `analyze_tlog_binary` — Parses Mission Planner / QGC `.tlog` binaries (`<= 2 MB`), audits CRC integrity, and recommends Log-to-SITL replay parameters.
13. `stream_mavlink_udp` — Streams genuine `0xFD` MAVLink v2 packets strictly over loopback (`127.0.0.1` / `localhost`, default port `14550`).
14. `verify_mission_plan` — Verifies custom multi-waypoint routes (`<= 12 WP`), cylindrical geofences, and circular NFZs (`<= 6`), returning a ready-to-fly **QGC `WPL 110`** mission file.
15. `bridge_external_sitl` — Connects bidirectionally to PX4 (`14540↔14580`), ArduPilot (`14550↔14555`), or a built-in loopback UDP virtual SITL peer (`connect`, `status`, `command`, `disconnect`).
16. `analyze_flight_log_binary` — Parses **ArduPilot DataFlash `.bin`** (`0xA3 0x95` dynamic `FMT`), **PX4 ULog v1 `.ulg`** (`ULog\x01\x12\x35`), or `.tlog` logs (`<= 4 MB`) for battery, attitude, GPS/EKF, vibration clipping, and motor PWM imbalance.
17. `list_airframes` — Lists all 4 multi-physics airframes with mass/thrust envelopes and `MAV_TYPE` metadata.
18. `run_ci_verification_gate` — Runs an **Airframe × Scenario** certification matrix + optional Monte Carlo P05/P95 gate, returning POSIX exit code `0`/`1`, **JUnit XML**, and **GitHub Actions YAML**.
19. `run_autonomous_pipeline` — Executes multi-step verification chains (`log_to_release_chain`, `full_release_chain`, `rapid_tune_chain`) with structured handoffs and unified Markdown certificate output.
20. `verify_swarm_coordination` — Runs 2–5 independent UAVs (`sysid 1..N`) through C++20 SITL deconfliction (`hybrid_3d`, `altitude_layering`, `lateral_offset`) with pairwise 3D separation matrices.
21. `export_px4_params` — Converts verified gains into **QGroundControl PX4 `.params` (5-column TSV)** (`SYS_AUTOSTART`, `MAV_TYPE`, `CA_ROTOR_COUNT`, `VT_TYPE`, `FW_AIRSPD_TRIM`, `MC_*`, `MPC_*`, `BAT1_*`, `EKF2_*`, `GF_*`, `CP_DIST`).
22. `compare_flight_versions` — Runs an A/B C++20/Python comparison between two versions or airframes, producing 9 physical KPI deltas, ArduPilot/PX4 parameter diffs, and a Markdown report.
23. `analyze_frequency_and_notch` — Computes open-loop **Bode Phase Margin (PM°)**, **Gain Margin (GM dB)**, closed-loop bandwidth (`f_-3dB`), sensitivity peak (`Ms`), and **400 Hz Radix-2 FFT** cascaded biquad harmonic notch filters (`INS_HNTCH_*` & `IMU_GYRO_NF*`).
24. `verify_terrain_obstacles` — Verifies constant-MSL vs. LiDAR **AGL terrain-following + 3D building/tower/silo obstacle avoidance** across 3 DEM presets (`urban_canyon`, `mountain_ridge`, `coastal_industrial`), exporting `TERRAIN_*`, `OA_*`, `RNGFND1_*`, `MPC_ALT_MODE`, and `CP_DIST`.
25. `record_release_snapshot` — Atomically persists a verified release snapshot (metrics + ArduPilot `.param` + PX4 `.params`) to `aeroverify/data/regression_archive.json`.
26. `query_regression_archive` — Queries the persistent release store by airframe/scenario/verdict, returning chronological trend series, pass rate, OLS score slope, and automatic **Regression Alerts** (`NONE` / `WARN` / `CRITICAL`).
27. `diff_archived_releases` — Compares any two historical releases (`A → B`) across 10 telemetry KPIs, ArduPilot/PX4 parameter diffs, and downloadable Markdown reports.
28. `run_ardupilot_sitl_flight_test` — Flies a **real ArduCopter or ArduPlane SITL** (Mission Planner SIMULATION or `sim_vehicle.py`, detected from the HEARTBEAT) over loopback MAVLink: optionally uploads AeroVerify-verified gains and restores the original parameters. ArduCopter: GUIDED → ARM → TAKEOFF → hover → position step → LAND. ArduPlane: TAKEOFF mode (or continues an aircraft already circling) → loiter → altitude step → 500 m reposition → RTL.
29. `run_sitl_fidelity_benchmark` — Runs the same scenario in the internal C++20 kernel **and** in real ArduPilot SITL, compares the metrics with identical code and reports systematic model deviations. ArduCopter: wind, gusts, GPS loss, motor and baro faults injected through ArduPilot's own `SIM_*` parameters (7 metrics). ArduPlane: loiter in calm air and wind, a 60 m climb and a hold-out scenario (loiter radius, bank, ground speed, throttle, climb).

### Registered MCP Resources (`resources/list` / `resources/read`)
- `aeroverify://scenarios/catalog` — 6-scenario verification catalog JSON.
- `aeroverify://system/health` — Live C++20 kernel, Python agent (resolved interpreter), 30-tool MCP health status and setup hints.
- `aeroverify://archive/releases` — Disk-backed release ledger, trend metrics, and regression alert summary.

### Using AeroVerify as a `stdio` MCP Server (Claude Desktop / Cursor / Gemini CLI)

```json
{
  "mcpServers": {
    "aeroverify": {
      "command": "npx",
      "args": ["--yes", "tsx", "/absolute/path/to/aeroverify/mcp/stdio_server.ts"]
    }
  }
}
```

On Windows use an escaped path, e.g. `"C:\\Users\\<you>\\aeroverify\\mcp\\stdio_server.ts"`. Run `npm run build:core` once beforehand.

Protocol notes: the server negotiates MCP `2024-11-05`, `2025-03-26` and `2025-06-18`; tool execution failures are returned as `result.isError = true` (so the model can read and react to them), unknown tools as JSON-RPC `-32602`, and notifications are never answered. stdout carries only JSON-RPC; diagnostics go to stderr.

---

## HTTP API Endpoints (`server.ts`)

| Endpoint | Method | Purpose |
| :--- | :---: | :--- |
| `/api/aeroverify/health` | `GET` | Lightweight liveness probe (also exempt from the API token) |
| `/api/aeroverify/status` | `GET` | Hybrid stack health, resolved runtimes, setup hints, 30 MCP tools, job queue and recent audit log |
| `/api/aeroverify/scenarios` | `GET` | 6 SITL scenario definitions |
| `/api/aeroverify/airframes` | `GET` | 4 supported airframe specifications |
| `/api/aeroverify/mcp` | `POST` | Live JSON-RPC 2.0 MCP control plane (notifications → `202`) |
| `/api/aeroverify/run` | `POST` | Single 400 Hz C++20 SITL run |
| `/api/aeroverify/verify` | `POST` | Full Python + C++20 closed-loop verification |
| `/api/aeroverify/mission/verify` | `POST` | Multi-waypoint + geofence/NFZ closed-loop check & WPL 110 |
| `/api/aeroverify/mission/export-wpl` | `POST` | Download QGC `WPL 110` `.waypoints` |
| `/api/aeroverify/montecarlo` | `POST` | Parallel Monte Carlo P05/P50/P95 stress analysis |
| `/api/aeroverify/ci-gate/run` | `POST` | Multi-airframe CI/CD verification gate (JUnit XML + GHA YAML) |
| `/api/aeroverify/pipeline/run` | `POST` | 5-step autonomous verification pipeline |
| `/api/aeroverify/swarm/verify` | `POST` | 2–5 UAV swarm collision avoidance & separation matrix |
| `/api/aeroverify/terrain/verify` | `POST` | 3D terrain DEM, AGL/MSL LiDAR & 3D obstacle verification |
| `/api/aeroverify/frequency/analyze` | `POST` | Open-loop Bode PM/GM + 400 Hz FFT harmonic notch design |
| `/api/aeroverify/params/px4` | `POST` | QGC PX4 `.params` (5-column TSV) export |
| `/api/aeroverify/compare` | `POST` | Live A/B version or airframe diff |
| `/api/aeroverify/archive/list` | `GET` | Query persistent release archive, trends & regression alert |
| `/api/aeroverify/archive/record` | `POST` | Persist a new release snapshot atomically |
| `/api/aeroverify/archive/diff` | `POST` | Historical `A → B` KPI & parameter diff |
| `/api/aeroverify/archive/:id` | `DELETE` | Delete a non-seed archive entry (seed references are protected server-side) |
| `/api/aeroverify/sitl-bridge/*` | `GET`/`POST` | Live loopback PX4/ArduPilot UDP bridge (`status`, `connect`, `command`, `disconnect`) |
| `/api/aeroverify/logs/analyze` & `/sample` | `POST` | ArduPilot `.bin`, PX4 `.ulg`, `.tlog` binary parser & sample generator |
| `/api/aeroverify/tlog/export` & `/analyze` | `POST` | 8-byte timestamped `.tlog` export & Log-to-SITL diagnostics |
| `/api/aeroverify/mavlink/command` | `POST` | Bidirectional `PARAM_SET` / `COMMAND_LONG` / `MISSION_ITEM_INT` |
| `/api/aeroverify/udp/stream` | `POST` | Loopback-restricted (`127.0.0.1`) MAVLink v2 UDP publisher |
| `/api/aeroverify/ardupilot/flight-test` | `POST` | Real ArduCopter (≈ 1–2 min) or ArduPlane (≈ 2–3 min) SITL flight test, queued as a heavy job |
| `/api/aeroverify/ardupilot/fidelity` | `POST` | Internal kernel ↔ real ArduCopter / ArduPlane fidelity benchmark (≈ 1–1.5 min per scenario) |
| `/api/aeroverify/brief` & `/agent-turn` | `POST` | Optional server-side Gemini airworthiness summary & grounded agent synthesis |

---

## Quick Start & Testing

The launcher (`AeroVerify.cmd` / `sh aeroverify.sh` / `npm run launch`) does all of the below for you; the manual steps are here for reference.

### Prerequisites
- **Node.js 20.6+** and **npm**
- **A C++20 compiler**: `g++` 10+ or `clang++` 12+ (`make` is *not* required)
- **Python 3.10+** (standard library only — zero pip dependencies required)

### Run Standalone

```bash
npm install
npm run build:core   # Compiles the C++20 400 Hz SITL kernel (-O3), cross-platform
npm test             # C++20 (55) + Python (11) + MCP/HTTP/MAVLink (64) + UI/launcher (33) = 163 tests
npm run dev          # Operator console on http://localhost:3001
```

Open `http://localhost:3001`. The header status chip turns green when the kernel and Python agent are detected; if not, `/api/aeroverify/status` → `hints` tells you exactly what is missing.

### npm Scripts

| Script | What it does |
| :--- | :--- |
| `npm run build:core` | Builds `core/bin/sitl_kernel[.exe]` + test binary (incremental; `--force` / `npm run clean:core`) |
| `npm run test:core` | Builds and runs the 50 C++20 kernel tests |
| `npm run test:agent` | Runs the 11 Python agent tests with the auto-detected interpreter |
| `npm run test:mcp` | 64 MCP / HTTP / MAVLink / fidelity / archive / terrain / frequency tests (+ 2 real SITL tests on ports N and N+1 when `AEROVERIFY_SITL_TCP_PORT` is set) |
| `npm run test:ui` | 20 UI math & agent-tooling tests using real kernel reports + 5 language tests + 8 launcher tests |
| `npm test` (`test:all`) | Everything above, in order |
| `npm run typecheck` | `tsc` strict type-check of UI, MCP, scripts and server |
| `npm run check` | typecheck + all tests + production build (what CI runs) |
| `npm run ci:gate -- --help` | Multi-airframe release gate (exit `0`/`1`, JUnit XML, optional workflow YAML) |
| `npm run mcp:stdio` | stdio MCP server for Claude Desktop / Cursor / Gemini CLI |
| `npm run build` / `npm start` | Production bundle (three.js code-split) / serve it |
| `npm run launch` / `npm run setup` / `npm run doctor` | One-step launcher: set up what is missing, start, open the browser / only set up / only report |
| `npm run package -- --smoke` | Portable, install-free package for this OS in `release/` (bundled Node + embeddable Python on Windows), smoke-tested from its own folder |

### Windows Setup

Double-click `AeroVerify.cmd`: it offers to install whatever is missing with `winget` (`OpenJS.NodeJS.LTS`, `Python.Python.3.12`, `BrechtSanders.WinLibs.POSIX.UCRT` — no MSYS2 needed), then runs `npm ci`, builds the kernel and the UI only when their sources changed, offers a desktop shortcut and opens the browser. Manual route: install Node.js 20.6+, Python 3.10+ (tick *“Add python.exe to PATH”*) and a C++20 compiler (WinLibs or MSYS2 `mingw-w64-ucrt-x86_64-gcc`), then `npm install`, `npm run build:core`, `npm test`, `npm run dev`.

The build script produces `sitl_kernel.exe` (statically linked, so it runs outside the MSYS2 shell), the server and the Python agent detect it automatically, the interpreter is resolved as `python` → `py -3` → `python3`, and all Python↔Node pipes are forced to UTF-8 so Turkish text is never garbled by the console code page. Override detection with `AEROVERIFY_PYTHON` / `AEROVERIFY_KERNEL` when needed.

### CI/CD Gate & GitHub Actions

```bash
# Gate a release and write a JUnit report
npm run ci:gate -- --airframes quadcopter_x,hexacopter_heavy,fixed_wing,vtol_quadplane \
                   --scenarios nominal_hover,pid_oscillation_step --junit reports/junit.xml

# Generate a ready-to-commit workflow ("." = AeroVerify is the repo root)
npm run ci:gate -- --workflow .github/workflows/aeroverify-gate.yml --project-dir .
```

### Verify the stdio MCP Server

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n' \
  | npx tsx mcp/stdio_server.ts
```

---

## Online demo (Docker)

The repository's `Dockerfile` builds one container with the C++20 kernel, the Python agent, the MCP server and the web app (Hugging Face Spaces, Render, Railway and Fly.io run it as is, on port `$PORT`, 7860 by default). It sets `AEROVERIFY_PUBLIC_DEMO=1`, which keeps everything that runs on the server (simulation, tuning agent, analysis, 3D replay, exports, the MCP endpoint) and switches off what needs your own computer or changes shared state: the ArduPilot SITL flight test, the fidelity benchmark and probe, the UDP/MAVLink bridges and archive writes. The web app shows a one-line banner saying so.

```bash
docker build -t aeroverify .
docker run -p 7860:7860 aeroverify     # http://localhost:7860
```

## Real ArduPilot Verification (Firmware-in-the-Loop)

AeroVerify's internal C++20 kernel is fast, but the final word belongs to the real flight-control firmware. AeroVerify can therefore fly **genuine ArduCopter** (no hardware needed, no flight controller board) and judge the same gains there:

1. Install **Mission Planner** (`https://firmware.ardupilot.org/Tools/MissionPlanner/MissionPlanner-latest.msi`), open **SIMULATION → Multirotor**. Mission Planner occupies TCP `5760`; ArduPilot SITL additionally serves MAVLink on **TCP `5762`** (SERIAL1) and **`5763`** (SERIAL2).
2. In AeroVerify open **MAVLink v2 → Gerçek ArduCopter SITL Uçuş Testi**, choose which gains to upload (AeroVerify closed-loop result, firmware defaults, or a custom `.param` text) and start. You can watch the vehicle fly live on Mission Planner's map.
3. AeroVerify uploads the gains, flies GUIDED → ARM → TAKEOFF → hover → N-metre position step → LAND, scores 8 physical checks (altitude overshoot/RMS, attitude RMS, drift, max tilt, step overshoot/settling, safe landing) and **restores the original parameters**.

The same flow is available as MCP tool `run_ardupilot_sitl_flight_test`, as `POST /api/aeroverify/ardupilot/flight-test`, and the live bridge profile **`ardupilot_tcp`** streams real telemetry (mode, arm state, GPS, battery, attitude) into the console.

### Sim-to-firmware fidelity (how close is the internal model to real ArduPilot?)

**MAVLink v2 → Simülatör ↔ Gerçek Firmware Sadakati** runs each scenario in both worlds with the same start altitude, target, wind, speed/tilt limits and fault timing, then compares 7 metrics computed by the same code (arrival time, final distance, max/RMS tilt, altitude deviation, ground speed, motor command). Position and attitude on the firmware side come from the simulator's ground truth (`SIM_STATE`), not from the EKF estimate, so GPS loss and baro drift are measured physically on both sides. Effects SITL cannot reproduce (compass bias, wind shear, IMU bias, battery sag, payload) are switched off on the internal side too, so both worlds fly identical inputs.

Measured on ArduCopter 4.8.0-dev SITL (default quad), before and after the 1.13.0 kernel calibration:

| Scenario | 1.12.0 | 1.13.0 | What changed |
| :--- | :---: | :---: | :--- |
| `nominal_hover` | 71 % | **100 %** | total lean-angle limit + ArduPilot-style jerk-limited trajectory: 24° vs 22° (was 34°) |
| `wind_energy_crisis` | 43 % | **100 %** | SITL-calibrated drag; both now lose ground in the 16 m/s gust (101 vs 105 m from target) |
| `gps_denied_urban` | 29 % | **100 %** | EKF failsafe → LAND after 8.4 s of dead-reckoning, level drift with the wind, 4 s pause, 1.5/0.5 m/s descent |
| `actuator_sensor_fault` | 57 % | **100 %** | yaw-rate integrator holds heading with a weak motor; baro drift measured on ground truth (5.9 vs 4.8 m) |
| `holdout_crosswind` *(not used for calibration)* | — | **100 %** | 58 m crosswind leg + 5 m climb |
| **Overall** | **50 % (LOW)** | **100 % (HIGH)** | 35 / 35 metrics within tolerance |

Remaining, still within tolerance: the internal model over-predicts peak tilt by ~2–4° (attitude overshoot) and motor command by up to ~12 points. The 1.12.0 run also had a benchmark bug: SITL's default `SIM_WIND_T=0` scales wind by √(alt/60 m), silently halving the scenario wind at 15–22 m; the benchmark now sets the altitude-independent profile. `mcp/fidelity_reference.json` stores the real measurements and a CI test fails if a physics change pushes agreement below 85 %.

Safety rules: loopback only; **SITL-only interlock** (the vehicle must expose `SIM_*` parameters, so a real flight controller forwarded to localhost is refused); the test refuses to start if the vehicle is already armed; only tuning parameters (`ATC_*`, `PSC_*`, `WPNAV_*`/`WP_SPD*`, `ANGLE_MAX`, …) may be changed; an error after arming always commands `LAND`; the fidelity benchmark restores every `SIM_*`/tuning parameter, always re-enables GPS and reverses the accumulated barometer drift.

### Fixed-wing: real ArduPlane flight test and fidelity

With **SIMULATION → Plane** in Mission Planner, the same two tools detect ArduPlane from the HEARTBEAT and switch to fixed-wing procedures (a plane cannot hover, so nothing lands on the spot):

- **Flight test:** TAKEOFF mode (or the aircraft already circling) → loiter → altitude step → 500 m reposition → RTL. 10 checks: loiter radius against AeroVerify's prediction, altitude RMS, cruise airspeed hold, stall margin, steady roll tracking (actual − demanded bank from `NAV_CONTROLLER_OUTPUT`, only where the demand has been steady for 2 s), bank step / reversal time, bank limit, altitude-step rise and overshoot, safe return. The aircraft is left circling home and the gains are restored in the air.
- **Gains:** only the two effects the fixed-wing model verifies are carried over: roll bandwidth → `RLL2SRV_TCONST` and damping → `RLL_RATE_P`, applied as **ratios of the connected firmware's own values** (ArduPlane SITL's plane model ships `RLL2SRV_TCONST` 0.25 / `RLL_RATE_P` 0.3, unlike a real airframe).
- **Fidelity:** loiter in calm air, loiter in an 8 m/s crosswind, a 60 m climb and a hold-out scenario at 18 m/s in a 6 m/s southerly wind that was not used for calibration. SITL flies equivalent airspeed; the kernel gets the same true airspeed via ISA density at the aircraft's real altitude above sea level. Means are taken over whole laps only.

Measured on ArduPlane SITL (default plane, Mission Planner), AeroVerify 1.18.0:

| Scenario | Agreement | Kernel vs. ArduPlane |
| :--- | :---: | :--- |
| `plane_loiter_calm` | **100 %** | radius 96.2 vs 95.9 m · bank 36.3 vs 36.3° · throttle 45.1 vs 45.0 % |
| `plane_loiter_wind` | **100 %** | radius 96.7 vs 97.4 m · bank 17.0–53.5 vs 16.5–54.3° · ground speed 14.7–30.7 vs 14.6–31.4 m/s |
| `plane_climb` | **100 %** | climb 4.62 vs 4.60 m/s · 90 % in 13.4 vs 14.9 s · throttle 59.5 vs 59.3 % |
| `holdout_plane_slow_wind` *(not used for calibration)* | **100 %** | radius 93.0 vs 93.5 m · bank 24.2 vs 23.9° · throttle 30.3 vs 30.4 % |
| **Overall** | **100 % (HIGH)** | 31 / 31 metrics within tolerance |

The flight test passed **100/100** on the same aircraft both with the AeroVerify-tuned gains (`RLL2SRV_TCONST` 0.25 → 0.233, `RLL_RATE_P` 0.30 → 0.317) and with the firmware defaults: loiter radius 95.7 m (predicted 96.2), altitude RMS 0.20 m, steady roll tracking 0.36° vs 0.41° RMS, lowest airspeed 18.6 m/s (stall 10), bank reversal 0.9 s.

**ArduPilot 4.7+ parameter renames are handled automatically**, including unit changes: `PSC_POSZ_P → PSC_D_POS_P`, `PSC_VELXY_P → PSC_NE_VEL_P`, `ANGLE_MAX` (cdeg) → `ATC_ANGLE_MAX` (deg), `WPNAV_SPEED` (cm/s) → `WP_SPD` (m/s), and the reverse for older firmware.

---

## Security & Operational Guardrails

- **Loopback by default:** the HTTP server binds to `127.0.0.1`. To serve a team, set `AEROVERIFY_HOST=0.0.0.0` **together with** `AEROVERIFY_API_TOKEN` (Bearer auth on every API call; open the console once as `http://host:3001/?token=…`) and `AEROVERIFY_ALLOWED_HOSTS`. The server warns loudly if it is exposed without a token.
- **Browser-side attack protection:** `Host` header allow-listing blocks DNS-rebinding, and cross-origin write requests are rejected, so a malicious web page cannot drive `http://localhost:3001` from your browser.
- **Bounded compute:** heavy jobs (Monte Carlo, CI matrix, swarm, compare, closed-loop) run through a FIFO queue (`AEROVERIFY_MAX_CONCURRENT_JOBS`, default 3); overload returns `429` instead of forking hundreds of kernels. Every child process has a timeout and an 8 MB stdout cap.
- **No shell injection (`shell: false`):** all C++20 and Python child processes are invoked via structured argument arrays and stdin JSON; the kernel additionally clamps every numeric input to physical bounds.
- **Loopback-only MAVLink networking:** UDP streaming, the external SITL bridge (UDP & TCP) and the ArduPilot flight test strictly enforce `127.0.0.1` / `localhost` targets and reject external IP addresses. AeroVerify identifies as `sysid 255 / compid 191` so it never collides with Mission Planner (`255/190`).
- **Durable archive:** atomic temp-file + rename writes (with Windows lock retries); a corrupt archive is moved aside as `regression_archive.json.corrupt-<timestamp>.json` instead of being overwritten, malformed entries are skipped, and seed reference releases cannot be deleted.
- **Bounded binary I/O:** `.tlog` ≤ 2 MB, `.bin`/`.ulg` ≤ 4 MB; the parsers were fuzzed with 20 000+ mutated/random inputs without a single crash.
- **Server-side API keys only:** `GEMINI_API_KEY` (and optional `GEMINI_MODEL`) live in server environment variables and are never exposed to the browser.
- **Standard hardening headers:** `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, no `X-Powered-By`; unknown `/api` routes return JSON `404` rather than the SPA.

---

## Production Readiness Notes

AeroVerify is ready today for **R&D, GNC algorithm/PID tuning, automated CI/CD regression gating, and educational/prototyping workflows**. Before using it for live fleet airworthiness sign-off, teams typically connect three production bridges:
1. Attaching the UDP/MAVLink layer to real `arducopter` / `px4_sitl` / hardware-in-the-loop (HIL) firmware binaries alongside the fast internal C++20 kernel.
2. Ingesting real SRTM/GeoTIFF elevation tiles in addition to the built-in 3D DEM presets.
3. Backing the release regression archive with a multi-user relational database and role-based access control for large flight-test teams.
