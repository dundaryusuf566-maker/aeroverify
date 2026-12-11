"""Independent Python MAVLink v2 binary frame verifier & telemetry auditor.

Cross-validates wire-level hex frames emitted by the C++20 SITL kernel using
an independent implementation of CRC-16/MCRF4XX (X.25) + official CRC_EXTRA.
"""

from __future__ import annotations

from collections import Counter
from typing import Any, Dict, List

MAVLINK_STX_V2 = 0xFD

CRC_EXTRA_TABLE: Dict[int, int] = {
    0: 50,    # HEARTBEAT
    1: 124,   # SYS_STATUS
    20: 214,  # PARAM_REQUEST_READ
    21: 159,  # PARAM_REQUEST_LIST
    22: 220,  # PARAM_VALUE
    23: 168,  # PARAM_SET
    24: 24,   # GPS_RAW_INT
    30: 39,   # ATTITUDE
    32: 185,  # LOCAL_POSITION_NED
    39: 254,  # MISSION_ITEM_INT
    47: 153,  # MISSION_ACK
    74: 20,   # VFR_HUD
    76: 152,  # COMMAND_LONG
    77: 143,  # COMMAND_ACK
    193: 71,  # EKF_STATUS_REPORT
    253: 83,  # STATUSTEXT
}

MSG_NAME_TABLE: Dict[int, str] = {
    0: "HEARTBEAT",
    1: "SYS_STATUS",
    20: "PARAM_REQUEST_READ",
    21: "PARAM_REQUEST_LIST",
    22: "PARAM_VALUE",
    23: "PARAM_SET",
    24: "GPS_RAW_INT",
    30: "ATTITUDE",
    32: "LOCAL_POSITION_NED",
    39: "MISSION_ITEM_INT",
    47: "MISSION_ACK",
    74: "VFR_HUD",
    76: "COMMAND_LONG",
    77: "COMMAND_ACK",
    193: "EKF_STATUS_REPORT",
    253: "STATUSTEXT",
}


def crc16_mcrf4xx(data: bytes, crc_extra: int) -> int:
    """Compute MAVLink X.25 CRC-16/MCRF4XX over header+payload plus CRC_EXTRA."""
    crc = 0xFFFF
    for b in data:
        tmp = (b ^ (crc & 0xFF)) & 0xFF
        tmp = (tmp ^ ((tmp << 4) & 0xFF)) & 0xFF
        crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xFFFF
    tmp = (crc_extra ^ (crc & 0xFF)) & 0xFF
    tmp = (tmp ^ ((tmp << 4) & 0xFF)) & 0xFF
    crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xFFFF
    return crc


def verify_hex_frame(hex_str: str) -> Dict[str, Any]:
    """Decode a hex-encoded MAVLink v2 wire frame and independently check CRC."""
    try:
        raw = bytes.fromhex(hex_str.strip())
    except ValueError:
        return {"valid": False, "crcValid": False, "error": "INVALID_HEX"}

    if len(raw) < 12 or raw[0] != MAVLINK_STX_V2:
        return {"valid": False, "crcValid": False, "error": "INVALID_STX_OR_LEN"}

    plen = raw[1]
    expected_len = 10 + plen + 2
    if len(raw) != expected_len:
        return {"valid": False, "crcValid": False, "error": "LENGTH_MISMATCH"}

    seq = raw[4]
    sysid = raw[5]
    compid = raw[6]
    msgid = raw[7] | (raw[8] << 8) | (raw[9] << 16)
    wire_crc = raw[10 + plen] | (raw[11 + plen] << 8)

    crc_extra = CRC_EXTRA_TABLE.get(msgid, 0)
    computed_crc = crc16_mcrf4xx(raw[1 : 10 + plen], crc_extra)

    return {
        "valid": True,
        "crcValid": wire_crc == computed_crc,
        "seq": seq,
        "sysid": sysid,
        "compid": compid,
        "msgid": msgid,
        "msgName": MSG_NAME_TABLE.get(msgid, f"MSG_{msgid}"),
        "payloadLen": plen,
        "wireCrcHex": f"0x{wire_crc:04X}",
        "computedCrcHex": f"0x{computed_crc:04X}",
    }


def audit_mavlink_stream(frames: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Run an independent wire-level audit on all sampled MAVLink v2 frames."""
    total = len(frames)
    verified = 0
    corrupted = 0
    histogram: Counter[str] = Counter()
    critical_alerts: List[str] = []
    gps_outage_frames = 0
    high_ekf_frames = 0

    for item in frames:
        hex_str = str(item.get("hex", ""))
        check = verify_hex_frame(hex_str)
        if check.get("valid") and check.get("crcValid"):
            verified += 1
        else:
            corrupted += 1

        name = str(check.get("msgName") or item.get("msgName") or "UNKNOWN")
        histogram[name] += 1

        fields = item.get("fields") or {}
        if name == "STATUSTEXT" and fields.get("severity") == "CRITICAL":
            critical_alerts.append(str(fields.get("text", "")))
        elif name == "GPS_RAW_INT" and int(fields.get("fixType", 3)) < 3:
            gps_outage_frames += 1
        elif name == "EKF_STATUS_REPORT" and float(fields.get("posVar", 0.0)) > 1.0:
            high_ekf_frames += 1

    integrity_pct = round((verified / total) * 100.0, 2) if total > 0 else 100.0
    return {
        "totalSampledFrames": total,
        "crcVerifiedCount": verified,
        "corruptedCount": corrupted,
        "integrityPct": integrity_pct,
        "messageHistogram": dict(histogram),
        "criticalStatusTexts": critical_alerts,
        "gpsOutageFrames": gps_outage_frames,
        "highEkfVarianceFrames": high_ekf_frames,
    }
