/**
 * AeroVerify → ArduPlane gain mapping (pure, no I/O): shared by the flight test and the .param exporters.
 */

/** Nominal AeroVerify gains (the values the kernel's roll model is normalised to). */
const NOMINAL = { rollP: 5.2, rateD: 0.012 };

/**
 * ArduPlane roll-controller defaults for a real aircraft (ArduPilot 4.5+ documentation), used by the .param export.
 * ArduPlane SITL's plane model uses its own values (RLL2SRV_TCONST 0.25, RLL_RATE_P 0.3), which is why the flight
 * test applies the ratios to whatever the connected firmware currently holds.
 */
export const ARDUPLANE_ROLL_DEFAULTS: Record<string, number> = { RLL2SRV_TCONST: 0.5, RLL_RATE_P: 0.08 };

/**
 * Converts AeroVerify's verified gains into multipliers for ArduPlane's own roll controller. The fixed-wing kernel
 * models roll bandwidth ∝ √(rollP / 5.2) and damping ∝ (rateD / 0.012)^0.35; only these two verified effects are
 * carried over: the angle-loop time constant RLL2SRV_TCONST scales with 1/√(rollP / 5.2) and the rate-loop gain
 * RLL_RATE_P (ArduPlane's damping term) with (rateD / 0.012)^0.35. Pitch, yaw and the integrators are not modelled
 * for the fixed-wing, so they keep the firmware values. Ratios keep the firmware's own airframe-specific baseline.
 */
export function planeGainRatiosFromPid(pid: Record<string, unknown>): Record<string, number> {
  const num = (k: keyof typeof NOMINAL) => {
    const v = Number(pid[k]);
    return Number.isFinite(v) && v > 0 ? v : NOMINAL[k];
  };
  const clampR = (v: number) => Number(Math.min(4, Math.max(0.25, v)).toFixed(4));
  return {
    RLL2SRV_TCONST: clampR(Math.sqrt(NOMINAL.rollP / num('rollP'))),
    RLL_RATE_P: clampR((num('rateD') / NOMINAL.rateD) ** 0.35),
  };
}

/**
 * Safety bounds for a parameter derived from a ratio. Deliberately wide: ArduPlane SITL's own plane model ships
 * RLL2SRV_TCONST 0.25 (below the documented 0.4 for real aircraft), and a bound must never push a gain AGAINST
 * the direction AeroVerify asked for; the ratio itself is already limited to 0.25–4×.
 */
export function clampPlaneParam(name: string, value: number): number {
  if (/2SRV_TCONST$/.test(name)) return Math.min(2.0, Math.max(0.1, value));
  if (/_RATE_(P|I|D)$/.test(name)) return Math.min(2.0, Math.max(0, value));
  return value;
}
