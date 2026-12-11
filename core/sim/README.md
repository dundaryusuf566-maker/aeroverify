# C++20 SITL kernel — file map

`core/physics_engine.hpp` is the public entry point (`presetScenario`, `parseConfigFromJson`,
`runSimulation`, `serializeReportJson`). The kernel itself lives here, one concern per file.

| File | Contents |
| :--- | :--- |
| `math.hpp` | Constants, `clampVal`, `wrapPi`, deterministic `Rng`, LiPo open-circuit curve |
| `types.hpp` | `PidConfig`, `ScenarioConfig`, `State6Dof`, telemetry, events, metrics, `SimulationReport` |
| `airframe.hpp` | Airframe catalogue (quad drag calibrated against ArduPilot SITL) |
| `scenarios.hpp` | Preset verification scenarios |
| `config_json.hpp` | JSON input parsing; every untrusted value is clamped |
| `simulation.hpp` | `Simulation` class: run state and stage interface |
| `simulation_run.hpp` | Construction (trim, battery, mission upload), the step loop, metric finalisation |
| `sim_environment.hpp` | Stage 1 — wind, turbulence, gusts, shear, injected motor/baro/compass faults |
| `sim_power_failsafe.hpp` | Stage 2 — GPS status, battery model, battery/GPS/EKF failsafe triggers |
| `sim_estimator.hpp` | Stage 3 — EKF2-lite error-state estimator |
| `sim_flight_mode.hpp` | Stage 4 — flight mode, waypoints, geofence/NFZ target shaping, heading estimate |
| `sim_control.hpp` | Stage 5 — position/velocity guidance, altitude, attitude, rate PID, motor mixer |
| `sim_dynamics.hpp` | Stage 6 — per-step metrics, RK4 6-DoF integration, ground-truth airspace audit |
| `sim_telemetry.hpp` | Stage 7 — telemetry samples and the MAVLink v2 stream |
| `sim_termination.hpp` | Stage 8 — failsafe touchdown and crash detection |
| `evaluation.hpp` | Safety-envelope scoring and PASS / WARN / FAIL verdict |
| `report_json.hpp` | Report → JSON |

Stages run in the order above every 2.5 ms step (`Simulation::run`). Quantities one stage produces for
the next (wind, GPS state, flight mode, attitude commands, motor commands…) are members listed under
"per-step quantities" in `simulation.hpp`.

**Changing physics?** Run `npm run test:core` and `npx tsx --test mcp/sitl_fidelity.test.ts`: the
latter checks the model against real ArduCopter SITL measurements stored in `mcp/fidelity_reference.json`.
