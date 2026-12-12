"""Unit and integration tests for AeroVerify Python Closed-Loop Verification Agent."""

from __future__ import annotations

import unittest
from pathlib import Path

from ardupilot_export import generate_ardupilot_params
from closed_loop_agent import (
    DEFAULT_KERNEL_PATH,
    sanitize_pid_patch,
    verify_closed_loop,
)
from mavlink_inspector import audit_mavlink_stream, verify_hex_frame


class TestAeroVerifyClosedLoopAgent(unittest.TestCase):
    def test_kernel_binary_exists(self) -> None:
        self.assertTrue(DEFAULT_KERNEL_PATH.exists(), f"Missing C++20 binary at {DEFAULT_KERNEL_PATH}")

    def test_closed_loop_converges_pid_oscillation(self) -> None:
        res = verify_closed_loop({"scenarioId": "pid_oscillation_step"}, max_iterations=5)
        self.assertEqual(res["initialVerdict"], "FAIL")
        self.assertTrue(res["converged"], f"Expected PID convergence, got iterations={res['iterations']}")
        self.assertEqual(res["finalVerdict"], "PASS")
        self.assertGreaterEqual(res["finalScore"], 95)
        self.assertLessEqual(res["totalIterations"], 4)
        self.assertLess(
            res["bestRun"]["metrics"]["rollOvershootPct"],
            res["baselineMetrics"]["rollOvershootPct"],
        )
        self.assertEqual(res["mavlinkAudit"]["corruptedCount"], 0)
        self.assertEqual(res["mavlinkAudit"]["integrityPct"], 100.0)

    def test_closed_loop_converges_wind_energy_crisis(self) -> None:
        res = verify_closed_loop({"scenarioId": "wind_energy_crisis"}, max_iterations=5)
        self.assertEqual(res["initialVerdict"], "FAIL")
        self.assertTrue(res["converged"], f"Expected wind convergence, got iterations={res['iterations']}")
        self.assertEqual(res["finalVerdict"], "PASS")
        self.assertGreater(
            res["bestRun"]["metrics"]["minBatteryV"],
            res["baselineMetrics"]["minBatteryV"],
        )
        self.assertEqual(res["bestRun"]["pid"]["batteryFailsafeAction"], "ECO_RTL")
        self.assertTrue(res["bestRun"]["metrics"]["rtlTriggered"])
        self.assertEqual(res["mavlinkAudit"]["corruptedCount"], 0)

    def test_report_language_english_default_and_turkish_on_request(self) -> None:
        en = verify_closed_loop({"scenarioId": "wind_energy_crisis"}, max_iterations=2)
        tr = verify_closed_loop({"scenarioId": "wind_energy_crisis", "lang": "tr"}, max_iterations=2)
        self.assertIn("In the headwind the battery sagged", en["iterations"][0]["hypothesis"])
        self.assertIn("Battery voltage fell below the safe floor", en["iterations"][0]["failureReasons"][0])
        self.assertIn("Karşı rüzgar altında", tr["iterations"][0]["hypothesis"])
        self.assertIn("Batarya voltajı güvenli tabanın", tr["iterations"][0]["failureReasons"][0])
        # The physics and the tuning decisions do not depend on the language
        strip = lambda m: {k: v for k, v in m.items() if k != "computeTimeMs"}  # noqa: E731
        self.assertEqual(strip(en["iterations"][0]["metrics"]), strip(tr["iterations"][0]["metrics"]))
        self.assertEqual(en["overallParamDiffs"], tr["overallParamDiffs"])

    def test_closed_loop_converges_gps_denied_urban(self) -> None:
        res = verify_closed_loop({"scenarioId": "gps_denied_urban"}, max_iterations=5)
        self.assertNotEqual(res["initialVerdict"], "PASS")
        self.assertTrue(res["converged"], f"Expected GPS-denied convergence, got iterations={res['iterations']}")
        self.assertEqual(res["finalVerdict"], "PASS")
        self.assertLess(res["bestRun"]["metrics"]["maxEkfDriftM"], 3.8)
        self.assertTrue(res["bestRun"]["pid"]["opticalFlowEnabled"])
        self.assertEqual(res["bestRun"]["pid"]["gpsFailsafeAction"], "OPTICAL_FLOW_FALLBACK")
        self.assertGreater(res["mavlinkAudit"]["gpsOutageFrames"], 0)
        self.assertEqual(res["mavlinkAudit"]["corruptedCount"], 0)

    def test_nominal_passes_on_first_iteration_without_mutations(self) -> None:
        res = verify_closed_loop({"scenarioId": "nominal_hover"}, max_iterations=4)
        self.assertTrue(res["converged"])
        self.assertEqual(res["totalIterations"], 1)
        self.assertEqual(res["finalScore"], 100)
        self.assertEqual(res["overallParamDiffs"], [])

    def test_mavlink_crc_catches_corrupted_hex_frame(self) -> None:
        res = verify_closed_loop({"scenarioId": "nominal_hover"}, max_iterations=1)
        frame = res["bestRun"]["mavlinkFrames"][0]
        good = verify_hex_frame(frame["hex"])
        self.assertTrue(good["valid"] and good["crcValid"])

        # Flip last nibble of payload/CRC
        bad_hex = frame["hex"][:-2] + f"{(int(frame['hex'][-2:], 16) ^ 0xFF):02X}"
        bad = verify_hex_frame(bad_hex)
        self.assertTrue(bad["valid"])
        self.assertFalse(bad["crcValid"])

        audit = audit_mavlink_stream([frame, {"hex": bad_hex, "msgName": "ATTITUDE"}])
        self.assertEqual(audit["crcVerifiedCount"], 1)
        self.assertEqual(audit["corruptedCount"], 1)

    def test_parameter_bounds_and_ardupilot_export(self) -> None:
        clamped = sanitize_pid_patch(
            {"rollP": 5.0, "maxTiltDeg": 24.0, "batteryFailsafeAction": "NONE"},
            {"rollP": 999.0, "maxTiltDeg": -50.0, "batteryFailsafeAction": "INVALID_ACT"},
        )
        self.assertEqual(clamped["rollP"], 12.0)
        self.assertEqual(clamped["maxTiltDeg"], 10.0)
        self.assertEqual(clamped["batteryFailsafeAction"], "NONE")

        params_txt = generate_ardupilot_params(
            {"rollP": 4.8, "rateP": 0.28, "maxTiltDeg": 19.0, "batteryFailsafeV": 13.7, "batteryFailsafeAction": "ECO_RTL", "opticalFlowEnabled": True},
            scenario_id="wind_energy_crisis",
            verdict="PASS",
            score=100,
            iterations=2,
        )
        self.assertIn("ATC_ANG_RLL_P,4.8000", params_txt)
        self.assertIn("ANGLE_MAX,1900", params_txt)
        self.assertIn("BATT_FS_LOW_ACT,2", params_txt)
        self.assertIn("FLOW_TYPE,1", params_txt)

    def test_closed_loop_converges_actuator_sensor_fault(self) -> None:
        res = verify_closed_loop({"scenarioId": "actuator_sensor_fault"}, max_iterations=5)
        self.assertEqual(res["initialVerdict"], "FAIL")
        self.assertTrue(res["converged"], f"Expected hardware fault convergence, got iterations={res['iterations']}")
        self.assertEqual(res["finalVerdict"], "PASS")
        self.assertGreaterEqual(res["finalScore"], 95)
        best_pid = res["bestRun"]["pid"]
        self.assertTrue(best_pid["rangefinderEnabled"])
        self.assertTrue(best_pid["motorCompensationEnabled"])
        self.assertEqual(best_pid["compassFailsafeAction"], "GSF_YAW_RESET")
        self.assertIn("RNGFND1_TYPE,1", res["ardupilotParams"])
        self.assertIn("EK3_YAW_USE_GSF,1", res["ardupilotParams"])
        self.assertEqual(res["mavlinkAudit"]["corruptedCount"], 0)

    def test_closed_loop_converges_mission_geofence_rtl(self) -> None:
        res = verify_closed_loop({"scenarioId": "mission_geofence_rtl"}, max_iterations=5)
        self.assertEqual(res["initialVerdict"], "FAIL")
        self.assertTrue(res["converged"], f"Expected mission geofence convergence, got iterations={res['iterations']}")
        self.assertEqual(res["finalVerdict"], "PASS")
        self.assertEqual(res["finalScore"], 100)
        best_pid = res["bestRun"]["pid"]
        best_metrics = res["bestRun"]["metrics"]
        self.assertEqual(best_pid["geofenceAction"], "AVOID_AND_CLAMP")
        self.assertFalse(best_metrics["geofenceBreached"])
        self.assertFalse(best_metrics["noFlyZoneBreached"])
        self.assertEqual(best_metrics["waypointsTotal"], 4)
        self.assertEqual(best_metrics["waypointsReached"], 4)
        self.assertGreater(best_metrics["minNoFlyClearanceM"], 0.0)
        self.assertIn("FENCE_ENABLE,1", res["ardupilotParams"])
        self.assertIn("OA_TYPE,1", res["ardupilotParams"])
        self.assertEqual(res["mavlinkAudit"]["corruptedCount"], 0)

    def test_multi_airframe_closed_loop_and_param_exports(self) -> None:
        hexa = verify_closed_loop(
            {"scenarioId": "actuator_sensor_fault", "airframeType": "hexacopter_heavy"},
            max_iterations=5,
        )
        self.assertEqual(hexa["airframeType"], "hexacopter_heavy")
        self.assertTrue(hexa["converged"])
        self.assertIn("FRAME_CLASS,2", hexa["ardupilotParams"])
        self.assertEqual(hexa["mavlinkAudit"]["corruptedCount"], 0)

        fw = verify_closed_loop(
            {"scenarioId": "wind_energy_crisis", "airframeType": "fixed_wing"},
            max_iterations=5,
        )
        self.assertEqual(fw["airframeType"], "fixed_wing")
        self.assertTrue(fw["converged"])
        self.assertIn("AIRSPEED_CRUISE,", fw["ardupilotParams"])

        vtol = verify_closed_loop(
            {"scenarioId": "mission_geofence_rtl", "airframeType": "vtol_quadplane"},
            max_iterations=5,
        )
        self.assertEqual(vtol["airframeType"], "vtol_quadplane")
        self.assertTrue(vtol["converged"])
        self.assertIn("Q_ENABLE,1", vtol["ardupilotParams"])
        self.assertIn("Q_TRANSITION_MS,5000", vtol["ardupilotParams"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
