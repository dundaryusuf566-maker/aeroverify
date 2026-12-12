"""AeroVerify Closed-Loop Multi-Physics Verification Agent (Python 3.11).

Executes the compiled C++20 6-DoF SITL kernel, independently audits MAVLink v2
binary telemetry frames, performs physics-guided root-cause diagnosis, forms
explicit engineering hypotheses, revises PID/energy/EKF failsafe parameters,
and loops until the safety envelope converges to PASS.
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from .ardupilot_export import generate_ardupilot_params
    from .mavlink_inspector import audit_mavlink_stream
except ImportError:
    # Run as a script: make the sibling modules importable even under an isolated interpreter
    # (the portable package ships Python's embeddable distribution, whose ._pth file does not add
    # the script directory to sys.path).
    _AGENT_DIR = str(Path(__file__).resolve().parent)
    if _AGENT_DIR not in sys.path:
        sys.path.insert(0, _AGENT_DIR)
    from ardupilot_export import generate_ardupilot_params
    from mavlink_inspector import audit_mavlink_stream


KERNEL_BIN_DIR = Path(__file__).resolve().parent.parent / "core" / "bin"


def _resolve_default_kernel() -> Path:
    """Return the native kernel path for this platform.

    Windows toolchains emit ``sitl_kernel.exe``; POSIX emits ``sitl_kernel``.
    ``AEROVERIFY_KERNEL`` overrides both (useful for custom/out-of-tree builds).
    """
    override = os.environ.get("AEROVERIFY_KERNEL", "").strip()
    if override:
        return Path(override)
    names = ["sitl_kernel.exe", "sitl_kernel"] if os.name == "nt" else ["sitl_kernel", "sitl_kernel.exe"]
    for name in names:
        candidate = KERNEL_BIN_DIR / name
        if candidate.is_file():
            return candidate
    return KERNEL_BIN_DIR / names[0]


DEFAULT_KERNEL_PATH = _resolve_default_kernel()

PARAM_BOUNDS: Dict[str, Tuple[float, float]] = {
    "rollP": (2.0, 12.0),
    "pitchP": (2.0, 12.0),
    "yawP": (1.0, 6.0),
    "rateP": (0.08, 0.85),
    "rateI": (0.01, 0.45),
    "rateD": (0.002, 0.045),
    "altP": (0.6, 3.5),
    "velZP": (1.2, 6.0),
    "velZI": (0.05, 1.4),
    "posP": (0.35, 2.2),
    "velXyP": (0.8, 4.5),
    "maxTiltDeg": (10.0, 42.0),
    "maxHorizSpeedMps": (2.0, 14.0),
    "batteryFailsafeV": (11.5, 15.2),
    "energyEcoTiltDeg": (10.0, 26.0),
    "ekfInnovationGate": (1.5, 6.0),
}


def clamp_param(name: str, val: float) -> float:
    lo, hi = PARAM_BOUNDS.get(name, (-1e9, 1e9))
    return round(max(lo, min(hi, float(val))), 5)


def sanitize_pid_patch(base_pid: Dict[str, Any], patch: Dict[str, Any]) -> Dict[str, Any]:
    """Merge a candidate patch onto base_pid while enforcing strict aerospace bounds."""
    out = copy.deepcopy(base_pid)
    for k, v in patch.items():
        if k in PARAM_BOUNDS:
            try:
                out[k] = clamp_param(k, float(v))
            except (TypeError, ValueError):
                continue
        elif k == "batteryFailsafeAction" and str(v) in {"NONE", "RTL", "ECO_RTL", "LAND"}:
            out[k] = str(v)
        elif k == "gpsFailsafeAction" and str(v) in {"NONE", "ALT_HOLD_BRAKE", "OPTICAL_FLOW_FALLBACK", "LAND"}:
            out[k] = str(v)
        elif k == "opticalFlowEnabled":
            out[k] = bool(v)
        elif k == "rangefinderEnabled":
            out[k] = bool(v)
        elif k == "motorCompensationEnabled":
            out[k] = bool(v)
        elif k == "compassFailsafeAction" and str(v) in {"NONE", "GSF_YAW_RESET"}:
            out[k] = str(v)
        elif k == "geofenceAction" and str(v) in {"NONE", "CLAMP_RTL", "AVOID_AND_CLAMP"}:
            out[k] = str(v)
    return out


def compute_param_diffs(before: Dict[str, Any], after: Dict[str, Any]) -> List[Dict[str, Any]]:
    diffs: List[Dict[str, Any]] = []
    keys = sorted(set(before.keys()) | set(after.keys()))
    for k in keys:
        bv = before.get(k)
        av = after.get(k)
        if bv != av:
            diffs.append({"param": k, "before": bv, "after": av})
    return diffs


def run_sitl_kernel(
    payload: Dict[str, Any],
    kernel_path: Path = DEFAULT_KERNEL_PATH,
    timeout_s: float = 15.0,
) -> Dict[str, Any]:
    """Invoke the native C++20 SITL kernel via stdin JSON (no shell)."""
    if not kernel_path.exists():
        raise FileNotFoundError(
            f"C++20 SITL kernel binary not found at {kernel_path}. Run `npm run build:core` first."
        )
    if os.name != "nt" and not os.access(kernel_path, os.X_OK):
        kernel_path.chmod(0o755)

    try:
        proc = subprocess.run(
            [str(kernel_path), "--stdin"],
            input=json.dumps(payload),
            text=True,
            encoding="utf-8",  # never rely on the Windows ANSI code page (cp1254 etc.)
            capture_output=True,
            timeout=timeout_s,
            check=True,
        )
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or "").strip().splitlines()[-1:] or [f"exit code {exc.returncode}"]
        raise RuntimeError(f"C++20 SITL kernel failed: {detail[0]}") from exc
    return json.loads(proc.stdout)


def _t(lang: str, en: str, tr: str) -> str:
    """Pick the English or Turkish text for a human-readable message."""
    return tr if lang == "tr" else en


def diagnose_and_propose_revision(
    run_report: Dict[str, Any],
    iteration: int,
    lang: str = "en",
) -> Dict[str, Any]:
    """Analyze telemetry, metrics, and root causes to synthesize the next closed-loop revision.

    Returns a structured engineering hypothesis, root-cause diagnosis, and
    bounded parameter patch to apply before the next SITL iteration.
    """
    summary = run_report.get("summary", {})
    metrics = run_report.get("metrics", {})
    pid = copy.deepcopy(run_report.get("pid", {}))
    root_causes: List[str] = list(summary.get("rootCauses", []))
    failure_reasons: List[str] = list(summary.get("failureReasons", []))

    patch: Dict[str, Any] = {}
    rationale_parts: List[str] = []
    actions: List[str] = []

    overshoot = float(metrics.get("rollOvershootPct", 0.0))
    settling = float(metrics.get("settlingTimeS", 0.0))
    osc_idx = float(metrics.get("oscillationIndex", 0.0))
    min_batt_v = float(metrics.get("minBatteryV", 15.0))
    max_sat = float(metrics.get("maxMotorSaturationPct", 0.0))
    max_drift = float(metrics.get("maxEkfDriftM", 0.0))
    max_alt_err = float(metrics.get("maxAltitudeErrorM", 0.0))
    crashed = bool(metrics.get("crashed", False))

    # 1) Attitude / Rate PID instability, overshoot, or ringing
    pid_issue = any(
        c in root_causes
        for c in ("PID_OVER_AGGRESSIVE_P", "PID_UNDERDAMPED_SETTLING", "PID_HIGH_FREQ_OSCILLATION")
    )
    if pid_issue:
        cur_roll_p = float(pid.get("rollP", 5.2))
        cur_rate_p = float(pid.get("rateP", 0.21))
        cur_rate_i = float(pid.get("rateI", 0.08))
        cur_rate_d = float(pid.get("rateD", 0.012))

        if iteration == 1 and (overshoot > 45.0 or cur_roll_p > 7.5):
            # First corrective pass: bring outer loop out of saturation & boost inner damping
            new_roll_p = max(4.6, cur_roll_p * 0.52)
            new_rate_p = min(0.32, max(cur_rate_p * 2.1, 0.24))
            new_rate_i = max(0.03, cur_rate_i * 0.22)
            new_rate_d = min(0.022, max(cur_rate_d * 18.0, 0.014))
        else:
            # Fine convergence pass: tighten phase margin & trim residual overshoot
            new_roll_p = max(3.8, cur_roll_p * 0.85)
            new_rate_p = min(0.38, max(cur_rate_p * 1.28, 0.28))
            new_rate_i = max(0.02, cur_rate_i * 0.55)
            new_rate_d = min(0.028, cur_rate_d + 0.004)

        patch["rollP"] = clamp_param("rollP", new_roll_p)
        patch["pitchP"] = clamp_param("pitchP", new_roll_p)
        patch["rateP"] = clamp_param("rateP", new_rate_p)
        patch["rateI"] = clamp_param("rateI", new_rate_i)
        patch["rateD"] = clamp_param("rateD", new_rate_d)

        rationale_parts.append(
            _t(
                lang,
                f"Roll step overshoot {overshoot:.1f}%, settling {settling:.2f} s and oscillation index {osc_idx:.1f}; "
                f"the outer angle gain ({cur_roll_p:.2f}) is too aggressive for the inner rate damping and the integral builds up.",
                f"Roll adım aşımı %{overshoot:.1f}, yerleşme {settling:.2f}s ve salınım indeksi {osc_idx:.1f}; "
                f"dış açı kazancı ({cur_roll_p:.2f}) iç hız sönümlemesine göre aşırı agresif ve integral birikimi yüksek.",
            )
        )
        actions.append(
            _t(
                lang,
                "Lower the outer angle gain (rollP/pitchP), raise the inner rate damping (rateP/rateD) and trim rateI.",
                "Dış açı kazancı (rollP/pitchP) düşürülüp iç hız sönümlemesi (rateP/rateD) artırılacak ve rateI sadeleştirilecek.",
            )
        )

    # 2) Severe headwind battery sag & motor thrust saturation
    energy_issue = any(
        c in root_causes for c in ("BATTERY_VOLTAGE_SAG", "MOTOR_THRUST_SATURATION")
    ) and not (pid_issue and min_batt_v >= 13.0)
    if energy_issue:
        cur_speed = float(pid.get("maxHorizSpeedMps", 8.0))
        cur_tilt = float(pid.get("maxTiltDeg", 30.0))
        cur_eco_tilt = float(pid.get("energyEcoTiltDeg", 18.0))
        cur_fs_v = float(pid.get("batteryFailsafeV", 12.0))
        cur_fs_act = str(pid.get("batteryFailsafeAction", "NONE"))

        if iteration == 1 and cur_fs_act == "NONE":
            # Step 1: reduce aerodynamic drag demand & enable ECO_RTL failsafe
            new_speed = min(cur_speed * 0.50, 5.5)
            new_tilt = min(cur_tilt * 0.62, 22.0)
            new_eco_tilt = min(cur_eco_tilt, 17.0)
            new_fs_v = max(cur_fs_v, 13.55)
            patch["batteryFailsafeAction"] = "ECO_RTL"
        else:
            # Step 2+: tighter eco-cruise speed, lower tilt, earlier failsafe knee
            new_speed = max(3.2, min(cur_speed * 0.78, 4.2))
            new_tilt = max(14.0, min(cur_tilt * 0.88, 19.5))
            new_eco_tilt = max(13.0, min(cur_eco_tilt * 0.90, 15.5))
            new_fs_v = min(14.1, max(cur_fs_v + 0.25, 13.75))
            patch["batteryFailsafeAction"] = "ECO_RTL"

        patch["maxHorizSpeedMps"] = clamp_param("maxHorizSpeedMps", new_speed)
        patch["maxTiltDeg"] = clamp_param("maxTiltDeg", new_tilt)
        patch["energyEcoTiltDeg"] = clamp_param("energyEcoTiltDeg", new_eco_tilt)
        patch["batteryFailsafeV"] = clamp_param("batteryFailsafeV", new_fs_v)

        rationale_parts.append(
            _t(
                lang,
                f"In the headwind the battery sagged to {min_batt_v:.2f} V and motor thrust saturation reached {max_sat:.1f}%; "
                f"the high lean angle ({cur_tilt:.0f}°) and cruise speed ({cur_speed:.1f} m/s) drive up the quadratic drag current.",
                f"Karşı rüzgar altında batarya voltajı {min_batt_v:.2f}V’a geriledi ve motor itki doyumu %{max_sat:.1f} oldu; "
                f"yüksek yatış açısı ({cur_tilt:.0f}°) ve seyir hızı ({cur_speed:.1f} m/s) kuadratik sürüklenme akımını tırmandırıyor.",
            )
        )
        actions.append(
            _t(
                lang,
                f"Limit cruise speed to {patch['maxHorizSpeedMps']:.1f} m/s and lean to {patch['maxTiltDeg']:.0f}°, "
                f"and trigger ECO_RTL at {patch['batteryFailsafeV']:.2f} V.",
                f"Seyir hızı {patch['maxHorizSpeedMps']:.1f} m/s ve maksimum yatış {patch['maxTiltDeg']:.0f}° ile sınırlandırılıp "
                f"{patch['batteryFailsafeV']:.2f}V eşiğinde ECO_RTL devreye alınacak.",
            )
        )

    # 3) GPS-denied EKF dead-reckoning drift
    if "GPS_DENIED_EKF_DRIFT" in root_causes:
        cur_flow = bool(pid.get("opticalFlowEnabled", False))
        cur_gps_act = str(pid.get("gpsFailsafeAction", "NONE"))
        cur_gate = float(pid.get("ekfInnovationGate", 3.5))
        cur_speed = float(pid.get("maxHorizSpeedMps", 6.5))
        cur_tilt = float(pid.get("maxTiltDeg", 24.0))

        if not cur_flow or cur_gps_act == "NONE":
            patch["opticalFlowEnabled"] = True
            patch["gpsFailsafeAction"] = "OPTICAL_FLOW_FALLBACK"
            patch["ekfInnovationGate"] = clamp_param("ekfInnovationGate", min(cur_gate, 2.5))
            patch["maxHorizSpeedMps"] = clamp_param("maxHorizSpeedMps", min(cur_speed, 4.0))
            patch["maxTiltDeg"] = clamp_param("maxTiltDeg", min(cur_tilt, 19.0))
        else:
            patch["opticalFlowEnabled"] = True
            patch["gpsFailsafeAction"] = "OPTICAL_FLOW_FALLBACK"
            patch["ekfInnovationGate"] = clamp_param("ekfInnovationGate", max(1.8, cur_gate - 0.4))
            patch["maxHorizSpeedMps"] = clamp_param("maxHorizSpeedMps", max(2.8, cur_speed * 0.82))
            patch["maxTiltDeg"] = clamp_param("maxTiltDeg", max(14.0, cur_tilt * 0.88))

        rationale_parts.append(
            _t(
                lang,
                f"During the GPS outage pure inertial dead reckoning let the EKF drift {max_drift:.2f} m horizontally; "
                f"there is no optical-flow velocity aiding or GPS-loss fallback policy.",
                f"GPS kesintisinde saf ataletsel ölü hesaplama EKF yatay sapmasını {max_drift:.2f}m’ye çıkardı; "
                f"optik akış hız desteği ve GPS kaybı yedekleme politikası eksik.",
            )
        )
        actions.append(
            _t(
                lang,
                "Enable optical-flow velocity fusion and the OPTICAL_FLOW_FALLBACK failsafe, and tighten the EKF innovation gate.",
                "Optik akış (Optical Flow) hız füzyonu ve OPTICAL_FLOW_FALLBACK failsafe etkinleştirilecek, EKF yenilik kapısı daraltılacak.",
            )
        )

    # 4) Hardware & sensor faults: motor/ESC degradation, barometer drift, compass interference
    if "ACTUATOR_DEGRADATION" in root_causes:
        patch["motorCompensationEnabled"] = True
        patch["maxTiltDeg"] = clamp_param("maxTiltDeg", min(float(pid.get("maxTiltDeg", 24.0)), 16.0))
        patch["maxHorizSpeedMps"] = clamp_param("maxHorizSpeedMps", min(float(pid.get("maxHorizSpeedMps", 6.5)), 4.2))
        rationale_parts.append(
            _t(
                lang,
                f"With lost motor thrust the peak motor saturation reached {max_sat:.1f}%; "
                f"without adaptive mixer compensation the torque asymmetry eats the control margin.",
                f"Motor itki kaybı altında maksimum motor doyumu %{max_sat:.1f} oldu; "
                f"adaptif karıştırıcı dengelemesi olmadan tork asimetrisi kontrol marjını tüketiyor.",
            )
        )
        actions.append(
            _t(
                lang,
                "Enable adaptive motor mixer compensation (motorCompensationEnabled) and limit lean to 16° and speed to 4.2 m/s.",
                "Adaptif motor karıştırıcı dengelemesi (motorCompensationEnabled) açılıp yatış 16° ve hız 4.2 m/s ile sınırlandırılacak.",
            )
        )

    if "BARO_ALTITUDE_DRIFT" in root_causes:
        patch["rangefinderEnabled"] = True
        rationale_parts.append(
            _t(
                lang,
                f"Barometer drift raised the altitude error to {max_alt_err:.2f} m; laser/optical rangefinder fusion is off.",
                f"Barometre sürüklenmesi irtifa hatasını {max_alt_err:.2f}m’ye yükseltti; lazer/optik mesafe ölçer füzyonu kapalı.",
            )
        )
        actions.append(
            _t(
                lang,
                "Enable rangefinder altitude fusion (rangefinderEnabled / EK3_SRC1_POSZ=2).",
                "Rangefinder irtifa füzyonu (rangefinderEnabled / EK3_SRC1_POSZ=2) devreye alınacak.",
            )
        )

    if "COMPASS_YAW_INTERFERENCE" in root_causes:
        max_yaw_err = float(metrics.get("maxYawErrorDeg", 0.0))
        patch["compassFailsafeAction"] = "GSF_YAW_RESET"
        rationale_parts.append(
            _t(
                lang,
                f"Magnetic compass interference raised the yaw error to {max_yaw_err:.1f}°; the EKF3-GSF fallback is off.",
                f"Manyetik pusula paraziti yaw yönelim hatasını {max_yaw_err:.1f}°’ye çıkardı; EKF3-GSF yedeklemesi pasif.",
            )
        )
        actions.append(
            _t(
                lang,
                "Enable the EKF3-GSF yaw reset (GSF_YAW_RESET) to reject compass interference.",
                "Pusula parazitini bastırmak için EKF3-GSF yaw sıfırlaması (GSF_YAW_RESET) etkinleştirilecek.",
            )
        )

    # 5) Geofence / No-Fly Zone breach & multi-waypoint mission completion
    if "GEOFENCE_BREACH" in root_causes:
        max_exc = float(metrics.get("maxGeofenceExcursionM", 0.0))
        min_clr = float(metrics.get("minNoFlyClearanceM", 0.0))
        cur_gf_act = str(pid.get("geofenceAction", "NONE"))
        cur_spd = float(pid.get("maxHorizSpeedMps", 7.2))
        cur_tilt = float(pid.get("maxTiltDeg", 26.0))
        patch["geofenceAction"] = "AVOID_AND_CLAMP"
        if cur_gf_act == "AVOID_AND_CLAMP":
            patch["maxHorizSpeedMps"] = clamp_param("maxHorizSpeedMps", max(3.6, min(cur_spd * 0.80, 5.0)))
            patch["maxTiltDeg"] = clamp_param("maxTiltDeg", max(16.0, min(cur_tilt * 0.88, 19.0)))
        else:
            patch["maxHorizSpeedMps"] = clamp_param("maxHorizSpeedMps", min(cur_spd, 6.2))
            patch["maxTiltDeg"] = clamp_param("maxTiltDeg", min(cur_tilt, 22.0))
        rationale_parts.append(
            _t(
                lang,
                f"The geofence/NFZ limit was breached (excursion {max_exc:.2f} m, min NFZ distance {min_clr:.2f} m); "
                f"tangential no-fly-zone avoidance and the cylindrical fence clamp are off or the turn speed is too high.",
                f"Hava sahası geofence/NFZ sınırı aşıldı (taşma {max_exc:.2f}m, min NFZ mesafesi {min_clr:.2f}m); "
                f"teğetsel yasak bölge kaçınması ve silindirik sınır kıskacı pasif veya dönüş hızı yüksek.",
            )
        )
        actions.append(
            _t(
                lang,
                f"Enable geofence and no-fly-zone avoidance (AVOID_AND_CLAMP) and limit lean to {patch['maxTiltDeg']:.0f}° "
                f"and speed to {patch['maxHorizSpeedMps']:.1f} m/s.",
                f"Geofence ve Yasak Bölge kaçınması (AVOID_AND_CLAMP) etkinleştirilip yatış {patch['maxTiltDeg']:.0f}° ve hız {patch['maxHorizSpeedMps']:.1f} m/s ile sınırlandırılacak.",
            )
        )

    if "MISSION_INCOMPLETE" in root_causes and not energy_issue:
        wp_done = int(metrics.get("waypointsReached", 0))
        wp_tot = int(metrics.get("waypointsTotal", 0))
        cur_spd = float(patch.get("maxHorizSpeedMps", pid.get("maxHorizSpeedMps", 6.0)))
        patch["maxHorizSpeedMps"] = clamp_param("maxHorizSpeedMps", min(7.2, max(cur_spd + 0.8, 6.4)))
        if "geofenceAction" not in patch and str(pid.get("geofenceAction", "NONE")) == "NONE":
            patch["geofenceAction"] = "AVOID_AND_CLAMP"
        rationale_parts.append(
            _t(
                lang,
                f"The mission route was not finished within the time horizon ({wp_done}/{wp_tot} waypoints).",
                f"Çoklu görev rotası zaman ufku içinde tamamlanamadı ({wp_done}/{wp_tot} waypoint).",
            )
        )
        actions.append(
            _t(
                lang,
                f"Tune the mission cruise speed to {patch['maxHorizSpeedMps']:.1f} m/s to finish the route in time.",
                f"Görev seyir hızı {patch['maxHorizSpeedMps']:.1f} m/s düzeyine optimize edilip rota verimliliği artırılacak.",
            )
        )

    # 6) Altitude hold deficit or loss of control fallback
    if "ALTITUDE_HOLD_DEFICIT" in root_causes or "LOSS_OF_CONTROL" in root_causes or crashed:
        cur_alt_p = float(pid.get("altP", 1.6))
        cur_velz_p = float(pid.get("velZP", 2.8))
        patch["altP"] = clamp_param("altP", min(2.4, cur_alt_p * 1.15))
        patch["velZP"] = clamp_param("velZP", min(3.8, cur_velz_p * 1.12))
        if "maxTiltDeg" not in patch:
            patch["maxTiltDeg"] = clamp_param("maxTiltDeg", min(float(pid.get("maxTiltDeg", 24.0)), 20.0))
        rationale_parts.append(
            _t(
                lang,
                f"Altitude error {max_alt_err:.2f} m (crashed={crashed}); vertical thrust margin and altitude gains need support.",
                f"İrtifa hatası {max_alt_err:.2f}m (çarpışma={crashed}); dikey itki marjı ve irtifa kontrol kazançları desteklenmeli.",
            )
        )
        actions.append(
            _t(
                lang,
                "Strengthen the altitude loop (altP/velZP) and pull the lean limit into the safe band.",
                "İrtifa döngüsü (altP/velZP) güçlendirilip yatış limiti güvenli banda çekilecek.",
            )
        )

    if not patch:
        hypothesis = _t(
            lang,
            "Every physical safety-envelope criterion is met, so no further parameter change is needed.",
            "Tüm fiziksel güvenlik zarfı ölçütleri sağlandığı için ek parametre revizyonuna gerek görülmedi.",
        )
    else:
        hypothesis = " ".join(rationale_parts) + _t(lang, " Plan: ", " Hipotez: ") + " ".join(actions)

    return {
        "rootCauses": root_causes,
        "failureReasons": failure_reasons,
        "hypothesis": hypothesis,
        "patch": patch,
    }


def compact_telemetry_preview(telemetry: List[Dict[str, Any]], max_points: int = 120) -> List[Dict[str, Any]]:
    if len(telemetry) <= max_points:
        return telemetry
    stride = max(1, len(telemetry) // max_points)
    sampled = telemetry[::stride]
    if sampled[-1] is not telemetry[-1]:
        sampled.append(telemetry[-1])
    return sampled


def verify_closed_loop(
    scenario_config: Dict[str, Any],
    max_iterations: int = 5,
    target_score: int = 90,
    kernel_path: Path = DEFAULT_KERNEL_PATH,
) -> Dict[str, Any]:
    """Run the autonomous closed-loop verification agent until PASS or max_iterations."""
    max_iters = max(1, min(10, int(max_iterations)))
    current_payload = copy.deepcopy(scenario_config)
    lang = "tr" if current_payload.get("lang") == "tr" else "en"
    if "scenarioId" not in current_payload:
        current_payload["scenarioId"] = "wind_energy_crisis"

    iterations_log: List[Dict[str, Any]] = []
    baseline_run: Optional[Dict[str, Any]] = None
    best_run: Optional[Dict[str, Any]] = None
    best_score = -1

    for idx in range(1, max_iters + 1):
        run_report = run_sitl_kernel(current_payload, kernel_path=kernel_path)
        mav_audit = audit_mavlink_stream(run_report.get("mavlinkFrames", []))

        if baseline_run is None:
            baseline_run = run_report

        summary = run_report.get("summary", {})
        metrics = run_report.get("metrics", {})
        passed = bool(summary.get("passed", False))
        score = int(summary.get("score", 0))
        verdict = str(summary.get("verdict", "FAIL"))

        if score > best_score or (score == best_score and passed):
            best_score = score
            best_run = run_report

        # Diagnose & plan next revision if not yet converged
        should_continue = (not passed or score < target_score) and (idx < max_iters)
        if should_continue:
            diagnosis = diagnose_and_propose_revision(run_report, iteration=idx, lang=lang)
            prev_pid = run_report.get("pid", {})
            next_pid = sanitize_pid_patch(prev_pid, diagnosis["patch"])
            param_diffs = compute_param_diffs(prev_pid, next_pid)
        else:
            diagnosis = {
                "rootCauses": list(summary.get("rootCauses", [])),
                "failureReasons": list(summary.get("failureReasons", [])),
                "hypothesis": (
                    _t(
                        lang,
                        "Safety envelope verified: every PID, battery, motor saturation and EKF criterion is within its limit.",
                        "Güvenlik zarfı doğrulandı: tüm PID, batarya, motor doyumu ve EKF ölçütleri hedef sınırlar içinde.",
                    )
                    if passed
                    else _t(
                        lang,
                        "Reached the closed-loop iteration limit; the highest-scoring configuration was selected.",
                        "Maksimum kapalı döngü iterasyon sınırına ulaşıldı; en yüksek skorlu yapılandırma seçildi.",
                    )
                ),
                "patch": {},
            }
            next_pid = run_report.get("pid", {})
            param_diffs = []

        iterations_log.append(
            {
                "iteration": idx,
                "verdict": verdict,
                "passed": passed,
                "score": score,
                "rootCauses": diagnosis["rootCauses"],
                "failureReasons": diagnosis["failureReasons"],
                "hypothesis": diagnosis["hypothesis"],
                "paramDiffs": param_diffs,
                "appliedPid": copy.deepcopy(run_report.get("pid", {})),
                "mavlinkAudit": {
                    "totalSampledFrames": mav_audit["totalSampledFrames"],
                    "crcVerifiedCount": mav_audit["crcVerifiedCount"],
                    "integrityPct": mav_audit["integrityPct"],
                    "gpsOutageFrames": mav_audit["gpsOutageFrames"],
                    "highEkfVarianceFrames": mav_audit["highEkfVarianceFrames"],
                },
                "metrics": {
                    "rollOvershootPct": metrics.get("rollOvershootPct"),
                    "settlingTimeS": metrics.get("settlingTimeS"),
                    "oscillationIndex": metrics.get("oscillationIndex"),
                    "minBatteryV": metrics.get("minBatteryV"),
                    "peakCurrentA": metrics.get("peakCurrentA"),
                    "maxMotorSaturationPct": metrics.get("maxMotorSaturationPct"),
                    "maxAltitudeErrorM": metrics.get("maxAltitudeErrorM"),
                    "maxEkfDriftM": metrics.get("maxEkfDriftM"),
                    "maxEkfPosVariance": metrics.get("maxEkfPosVariance"),
                    "maxYawErrorDeg": metrics.get("maxYawErrorDeg"),
                    "baroBiasPeakM": metrics.get("baroBiasPeakM"),
                    "crashed": metrics.get("crashed"),
                    "brownout": metrics.get("brownout"),
                    "rtlTriggered": metrics.get("rtlTriggered"),
                    "gpsFailsafeTriggered": metrics.get("gpsFailsafeTriggered"),
                    "waypointsTotal": metrics.get("waypointsTotal"),
                    "waypointsReached": metrics.get("waypointsReached"),
                    "geofenceBreached": metrics.get("geofenceBreached"),
                    "geofenceBreachCount": metrics.get("geofenceBreachCount"),
                    "noFlyZoneBreached": metrics.get("noFlyZoneBreached"),
                    "minNoFlyClearanceM": metrics.get("minNoFlyClearanceM"),
                    "computeTimeMs": metrics.get("computeTimeMs"),
                },
            }
        )

        if not should_continue or not param_diffs:
            break

        # Feed revised PID/failsafe design back into the C++20 SITL kernel
        current_payload["pid"] = next_pid

    assert baseline_run is not None and best_run is not None
    final_summary = best_run.get("summary", {})
    initial_summary = baseline_run.get("summary", {})
    final_mav_audit = audit_mavlink_stream(best_run.get("mavlinkFrames", []))

    airframe_type = str(best_run.get("airframeType", "quadcopter_x"))
    ardupilot_params = generate_ardupilot_params(
        pid=best_run.get("pid", {}),
        scenario_id=str(best_run.get("scenarioId", "custom")),
        verdict=str(final_summary.get("verdict", "FAIL")),
        score=int(final_summary.get("score", 0)),
        iterations=len(iterations_log),
        mission=best_run.get("mission"),
        airframe_type=airframe_type,
    )

    return {
        "agent": "aeroverify-python-closed-loop-v1",
        "scenarioId": best_run.get("scenarioId"),
        "scenarioName": best_run.get("scenarioName"),
        "airframeType": airframe_type,
        "airframe": best_run.get("airframe", {}),
        "converged": bool(final_summary.get("passed", False)),
        "totalIterations": len(iterations_log),
        "initialVerdict": initial_summary.get("verdict"),
        "initialScore": initial_summary.get("score"),
        "finalVerdict": final_summary.get("verdict"),
        "finalScore": final_summary.get("score"),
        "overallParamDiffs": compute_param_diffs(baseline_run.get("pid", {}), best_run.get("pid", {})),
        "iterations": iterations_log,
        "mavlinkAudit": final_mav_audit,
        "ardupilotParams": ardupilot_params,
        "mission": best_run.get("mission", {}),
        "baselineTelemetry": compact_telemetry_preview(baseline_run.get("telemetry", [])),
        "baselineMetrics": baseline_run.get("metrics", {}),
        "bestRun": {
            "summary": final_summary,
            "pid": best_run.get("pid", {}),
            "mission": best_run.get("mission", {}),
            "metrics": best_run.get("metrics", {}),
            "events": best_run.get("events", []),
            "telemetry": compact_telemetry_preview(best_run.get("telemetry", []), max_points=160),
            "mavlinkFrames": best_run.get("mavlinkFrames", [])[:80],
        },
    }


def _force_utf8_stdio() -> None:
    """Emit UTF-8 regardless of the console code page so Turkish text reaches Node intact."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            try:
                reconfigure(encoding="utf-8")
            except (ValueError, OSError):
                pass


def main() -> int:
    _force_utf8_stdio()
    parser = argparse.ArgumentParser(description="AeroVerify Closed-Loop MAVLink/SITL Verification Agent")
    parser.add_argument("--scenario", default="wind_energy_crisis", help="Scenario preset ID")
    parser.add_argument("--max-iter", type=int, default=5, help="Maximum closed-loop verification iterations")
    parser.add_argument("--target-score", type=int, default=90, help="Target passing score (0-100)")
    parser.add_argument("--stdin", action="store_true", help="Read full JSON request from stdin")
    parser.add_argument("--kernel", default=str(DEFAULT_KERNEL_PATH), help="Path to compiled C++20 sitl_kernel")
    parser.add_argument("--lang", choices=("en", "tr"), default=None, help="Language of the report texts (default en)")
    args = parser.parse_args()

    if args.stdin:
        raw = sys.stdin.buffer.read().decode("utf-8-sig").strip()
        req = json.loads(raw) if raw else {}
        scenario_cfg = req.get("scenario") if isinstance(req.get("scenario"), dict) else req
        max_iter = int(req.get("maxIterations", args.max_iter))
        target_score = int(req.get("targetScore", args.target_score))
    else:
        scenario_cfg = {"scenarioId": args.scenario}
        max_iter = args.max_iter
        target_score = args.target_score

    if args.lang and isinstance(scenario_cfg, dict):
        scenario_cfg = {**scenario_cfg, "lang": args.lang}

    # Same bounds as the MCP control plane so CLI users cannot request runaway loops.
    max_iter = max(1, min(6, max_iter))
    target_score = max(0, min(100, target_score))

    result = verify_closed_loop(
        scenario_config=scenario_cfg,
        max_iterations=max_iter,
        target_score=target_score,
        kernel_path=Path(args.kernel),
    )
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
