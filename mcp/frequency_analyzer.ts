import { AIRFRAME_PROFILES, normalizeAirframeType, type AirframeType } from './ci_gate.ts';
import { L } from './i18n.ts';

export type NotchMode = 'auto_harmonic' | 'manual' | 'disabled';

export interface FrequencyAnalysisRequest {
  airframeType?: string;
  scenarioId?: string;
  axis?: 'roll' | 'pitch';
  pid?: {
    rollP?: number;
    pitchP?: number;
    rateP?: number;
    rateI?: number;
    rateD?: number;
    gyroLpfHz?: number;
  };
  notchMode?: NotchMode | string;
  notchCenterHz?: number;
  notchBandwidthHz?: number;
  notchHarmonics?: number;
  notchAttenuationDb?: number;
  gyroLpfHz?: number;
  hoverThrottlePct?: number;
  propImbalancePct?: number;
}

export interface BodePoint {
  freqHz: number;
  rawMagDb: number;
  rawPhaseDeg: number;
  filteredMagDb: number;
  filteredPhaseDeg: number;
  notchMagDb: number;
}

export interface FftBinPoint {
  freqHz: number;
  rawDb: number;
  filteredDb: number;
  notchGainDb: number;
}

export interface DetectedSpectralPeak {
  rank: number;
  label: string;
  freqHz: number;
  rawDb: number;
  filteredDb: number;
  attenuationDb: number;
}

export interface StabilityMargins {
  gainCrossoverHz: number | null;
  phaseMarginDeg: number;
  phaseCrossoverHz: number | null;
  gainMarginDb: number;
  closedLoopBandwidthHz: number;
  sensitivityPeakDb: number;
  stable: boolean;
}

export interface NotchFilterConfig {
  mode: NotchMode;
  enabled: boolean;
  centerHz: number;
  bandwidthHz: number;
  harmonics: number;
  attenuationDb: number;
  gyroLpfHz: number;
  harmonicFrequenciesHz: number[];
}

export interface FrequencyAnalysisReport {
  engine: string;
  analyzedAt: string;
  airframeType: AirframeType;
  airframeLabel: string;
  scenarioId: string;
  axis: 'roll' | 'pitch';
  sampleRateHz: number;
  fftSize: number;
  verdict: 'PASS' | 'WARN' | 'FAIL';
  score: number;
  summary: string;
  recommendations: string[];
  notchConfig: NotchFilterConfig;
  baselineMargins: StabilityMargins;
  filteredMargins: StabilityMargins;
  notchPhaseCostDeg: number;
  rawGyroRmsDegS: number;
  filteredGyroRmsDegS: number;
  rmsReductionPct: number;
  primaryPeakAttenuationDb: number;
  peaks: DetectedSpectralPeak[];
  bodePoints: BodePoint[];
  fftBins: FftBinPoint[];
  ardupilotNotchParams: string;
  px4NotchParams: string;
}

interface Complex {
  re: number;
  im: number;
}

function cMul(a: Complex, b: Complex): Complex {
  return {
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  };
}

function cDiv(a: Complex, b: Complex): Complex {
  const denom = Math.max(1e-18, b.re * b.re + b.im * b.im);
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

function cAdd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}

function cAbs(a: Complex): number {
  return Math.hypot(a.re, a.im);
}

function cArgDeg(a: Complex): number {
  return (Math.atan2(a.im, a.re) * 180) / Math.PI;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundN(v: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(v * factor) / factor;
}

/**
 * Airframe-specific 6-DoF rotational plant & propulsion harmonic signatures
 * aligned with aeroverify/core/physics_engine.hpp (400 Hz RK4, 30 ms ESC lag).
 */
interface AirframeDynamicsSpec {
  plantGain: number;
  escTauS: number;
  transportDelayS: number;
  baseMotorHz: number;
  frameResonanceHz: number;
  defaultRateP: number;
  defaultRateI: number;
  defaultRateD: number;
  defaultGyroLpfHz: number;
  sysAutostart: number;
}

const AIRFRAME_DYNAMICS: Record<AirframeType, AirframeDynamicsSpec> = {
  quadcopter_x: {
    plantGain: 74,
    escTauS: 0.028,
    transportDelayS: 0.0025,
    baseMotorHz: 88,
    frameResonanceHz: 56,
    defaultRateP: 0.125,
    defaultRateI: 0.14,
    defaultRateD: 0.0042,
    defaultGyroLpfHz: 42,
    sysAutostart: 4001,
  },
  hexacopter_heavy: {
    plantGain: 56,
    escTauS: 0.034,
    transportDelayS: 0.003,
    baseMotorHz: 70,
    frameResonanceHz: 44,
    defaultRateP: 0.145,
    defaultRateI: 0.15,
    defaultRateD: 0.0048,
    defaultGyroLpfHz: 36,
    sysAutostart: 6001,
  },
  fixed_wing: {
    plantGain: 48,
    escTauS: 0.038,
    transportDelayS: 0.0035,
    baseMotorHz: 106,
    frameResonanceHz: 64,
    defaultRateP: 0.135,
    defaultRateI: 0.11,
    defaultRateD: 0.0034,
    defaultGyroLpfHz: 45,
    sysAutostart: 2100,
  },
  vtol_quadplane: {
    plantGain: 60,
    escTauS: 0.033,
    transportDelayS: 0.003,
    baseMotorHz: 78,
    frameResonanceHz: 49,
    defaultRateP: 0.138,
    defaultRateI: 0.145,
    defaultRateD: 0.0045,
    defaultGyroLpfHz: 38,
    sysAutostart: 13000,
  },
};

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT on real-valued time-series.
 * Applies a Hann window and returns single-sided magnitude spectrum in dB (0..Fs/2).
 */
export function computeRealFftSpectrumDb(
  samples: Float64Array,
  sampleRateHz: number
): Array<{ freqHz: number; magDb: number; linearMag: number }> {
  const n = samples.length;
  if (n < 16 || (n & (n - 1)) !== 0) {
    throw new Error(L(`The FFT size must be a power of 2 (got ${n}).`, `FFT boyutu 2'nin kuvveti olmalıdır (alınan: ${n}).`));
  }

  const re = new Float64Array(n);
  const im = new Float64Array(n);

  // Apply Hann window with coherent gain compensation (2.0)
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    re[i] = samples[i] * w;
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
    }
  }

  // Butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angleStep = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(angleStep);
    const wStepIm = Math.sin(angleStep);

    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const uRe = re[start + k];
        const uIm = im[start + k];
        const vRe = re[start + k + half] * wRe - im[start + k + half] * wIm;
        const vIm = re[start + k + half] * wIm + im[start + k + half] * wRe;

        re[start + k] = uRe + vRe;
        im[start + k] = uIm + vIm;
        re[start + k + half] = uRe - vRe;
        im[start + k + half] = uIm - vIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }

  const out: Array<{ freqHz: number; magDb: number; linearMag: number }> = [];
  const halfBins = n / 2;
  for (let k = 0; k <= halfBins; k++) {
    const freqHz = (k * sampleRateHz) / n;
    const scale = k === 0 || k === halfBins ? 2 / n : 4 / n;
    const mag = Math.hypot(re[k], im[k]) * scale;
    const magDb = 20 * Math.log10(Math.max(1e-5, mag));
    out.push({
      freqHz: roundN(freqHz, 2),
      magDb: roundN(magDb, 2),
      linearMag: mag,
    });
  }
  return out;
}

/**
 * Evaluates a depth-controlled continuous-time biquad notch filter H(j*2*pi*f)
 * with exact center frequency f0, bandwidth bwHz, and target attenuation depth (dB).
 */
export function evalNotchBiquadComplex(
  freqHz: number,
  centerHz: number,
  bandwidthHz: number,
  attenuationDb: number
): Complex {
  const f0 = Math.max(10, centerHz);
  const bw = Math.max(2, bandwidthHz);
  const q = Math.max(0.6, f0 / bw);
  const w = 2 * Math.PI * freqHz;
  const w0 = 2 * Math.PI * f0;
  const aMin = Math.pow(10, -Math.abs(attenuationDb) / 20); // notch floor gain (e.g. -30dB -> 0.0316)

  // H(s) = (s^2 + aMin*(w0/Q)*s + w0^2) / (s^2 + (w0/Q)*s + w0^2)
  const realPart = w0 * w0 - w * w;
  const num: Complex = { re: realPart, im: aMin * (w0 / q) * w };
  const den: Complex = { re: realPart, im: (w0 / q) * w };
  return cDiv(num, den);
}

/**
 * Applies a discrete-time bilinear-transform biquad notch filter (Direct Form II)
 * directly to a 400 Hz gyro signal so the post-filter FFT reflects genuine DSP filtering.
 */
export function applyBiquadNotchTimeDomain(
  input: Float64Array,
  sampleRateHz: number,
  centerHz: number,
  bandwidthHz: number,
  attenuationDb: number
): Float64Array {
  const nyq = sampleRateHz * 0.49;
  if (centerHz <= 5 || centerHz >= nyq) {
    return Float64Array.from(input);
  }

  const w0 = (2 * Math.PI * centerHz) / sampleRateHz;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const q = Math.max(0.6, centerHz / Math.max(2, bandwidthHz));
  const alpha = sinW0 / (2 * q);
  const aMin = Math.pow(10, -Math.abs(attenuationDb) / 20);

  const b0 = 1 + alpha * aMin;
  const b1 = -2 * cosW0;
  const b2 = 1 - alpha * aMin;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  const out = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * Applies a 2nd-order Butterworth low-pass filter at cutoffHz in the time domain.
 */
function applyButterworthLpfTimeDomain(
  input: Float64Array,
  sampleRateHz: number,
  cutoffHz: number
): Float64Array {
  const fc = clamp(cutoffHz, 12, sampleRateHz * 0.44);
  const w0 = (2 * Math.PI * fc) / sampleRateHz;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / Math.SQRT2;

  const b0 = (1 - cosW0) * 0.5;
  const b1 = 1 - cosW0;
  const b2 = (1 - cosW0) * 0.5;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  const out = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

function evalButterworthLpfComplex(freqHz: number, cutoffHz: number): Complex {
  const r = freqHz / Math.max(10, cutoffHz);
  // 1 / (1 - r^2 + j * sqrt(2) * r)
  return cDiv({ re: 1, im: 0 }, { re: 1 - r * r, im: Math.SQRT2 * r });
}

function evalOpenLoopComplex(
  freqHz: number,
  dyn: AirframeDynamicsSpec,
  rateP: number,
  rateI: number,
  rateD: number,
  gyroLpfHz: number,
  harmonicNotchesHz: number[],
  notchBwHz: number,
  notchAttenDb: number
): { openLoop: Complex; notchOnly: Complex } {
  const w = 2 * Math.PI * freqHz;
  const dCutoffW = 2 * Math.PI * Math.max(25, Math.min(95, gyroLpfHz * 1.45));

  // Rate PID C(jw) = Kp + Ki/(jw) + (Kd * jw) / (1 + jw/w_d)
  const pTerm: Complex = { re: rateP, im: 0 };
  const iTerm: Complex = { re: 0, im: -rateI / Math.max(1e-6, w) };
  const dTerm = cDiv({ re: 0, im: rateD * w }, { re: 1, im: w / dCutoffW });
  const controller = cAdd(cAdd(pTerm, iTerm), dTerm);

  // Plant P(jw) = K_plant / (jw * (1 + jw * tau_esc)) * e^(-jw * T_d)
  const denomPlant = cMul({ re: 0, im: w }, { re: 1, im: w * dyn.escTauS });
  const delayPhasor: Complex = {
    re: Math.cos(-w * dyn.transportDelayS),
    im: Math.sin(-w * dyn.transportDelayS),
  };
  const plant = cMul(cDiv({ re: dyn.plantGain, im: 0 }, denomPlant), delayPhasor);

  // Gyro 2nd-order LPF
  const lpf = evalButterworthLpfComplex(freqHz, gyroLpfHz);

  // Cascaded Harmonic Notch Filter
  let notchOnly: Complex = { re: 1, im: 0 };
  for (const fH of harmonicNotchesHz) {
    const stage = evalNotchBiquadComplex(freqHz, fH, notchBwHz, notchAttenDb);
    notchOnly = cMul(notchOnly, stage);
  }

  const openLoop = cMul(cMul(cMul(controller, plant), lpf), notchOnly);
  return { openLoop, notchOnly };
}

function unwrapPhaseSeries(rawWrappedDeg: number[]): number[] {
  if (rawWrappedDeg.length === 0) return [];
  const out = [rawWrappedDeg[0]];
  for (let i = 1; i < rawWrappedDeg.length; i++) {
    let delta = rawWrappedDeg[i] - rawWrappedDeg[i - 1];
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    out.push(out[i - 1] + delta);
  }
  return out;
}

function extractMarginsFromSweep(
  freqs: number[],
  magsDb: number[],
  phasesDeg: number[],
  openLoopComplex: Complex[]
): StabilityMargins {
  let gainCrossoverHz: number | null = null;
  let phaseAtGc = -180;
  let phaseCrossoverHz: number | null = null;
  let magAtPcDb = 0;

  // Find gain crossover (magnitude crosses 0 dB downward)
  for (let i = 1; i < freqs.length; i++) {
    if (magsDb[i - 1] >= 0 && magsDb[i] < 0) {
      const frac = (0 - magsDb[i - 1]) / (magsDb[i] - magsDb[i - 1]);
      gainCrossoverHz = Math.exp(
        Math.log(freqs[i - 1]) + frac * (Math.log(freqs[i]) - Math.log(freqs[i - 1]))
      );
      phaseAtGc = phasesDeg[i - 1] + frac * (phasesDeg[i] - phasesDeg[i - 1]);
      break;
    }
  }

  // Find phase crossover (phase crosses -180 deg downward)
  for (let i = 1; i < freqs.length; i++) {
    if (phasesDeg[i - 1] >= -180 && phasesDeg[i] < -180) {
      const frac = (-180 - phasesDeg[i - 1]) / (phasesDeg[i] - phasesDeg[i - 1]);
      phaseCrossoverHz = Math.exp(
        Math.log(freqs[i - 1]) + frac * (Math.log(freqs[i]) - Math.log(freqs[i - 1]))
      );
      magAtPcDb = magsDb[i - 1] + frac * (magsDb[i] - magsDb[i - 1]);
      break;
    }
  }

  // Compute Closed-loop -3dB bandwidth and Sensitivity Peak Ms = max |1 / (1 + L(jw))|
  let closedLoopBandwidthHz = gainCrossoverHz ?? 4.0;
  let maxSensitivityLin = 1.0;
  let prevClDb = 0;

  for (let i = 0; i < freqs.length; i++) {
    const l = openLoopComplex[i];
    const onePlusL = cAdd({ re: 1, im: 0 }, l);
    const sens = cAbs(cDiv({ re: 1, im: 0 }, onePlusL));
    if (sens > maxSensitivityLin) maxSensitivityLin = sens;

    const clMag = cAbs(cDiv(l, onePlusL));
    const clDb = 20 * Math.log10(Math.max(1e-5, clMag));
    if (i > 0 && prevClDb >= -3 && clDb < -3) {
      const frac = (-3 - prevClDb) / (clDb - prevClDb);
      closedLoopBandwidthHz = Math.exp(
        Math.log(freqs[i - 1]) + frac * (Math.log(freqs[i]) - Math.log(freqs[i - 1]))
      );
    }
    prevClDb = clDb;
  }

  const phaseMarginDeg = gainCrossoverHz !== null ? roundN(180 + phaseAtGc, 1) : 78;
  const gainMarginDb = phaseCrossoverHz !== null ? roundN(-magAtPcDb, 1) : 24;
  const sensitivityPeakDb = roundN(20 * Math.log10(Math.max(1, maxSensitivityLin)), 2);

  return {
    gainCrossoverHz: gainCrossoverHz !== null ? roundN(gainCrossoverHz, 2) : null,
    phaseMarginDeg,
    phaseCrossoverHz: phaseCrossoverHz !== null ? roundN(phaseCrossoverHz, 2) : null,
    gainMarginDb,
    closedLoopBandwidthHz: roundN(closedLoopBandwidthHz, 2),
    sensitivityPeakDb,
    stable: phaseMarginDeg > 20 && gainMarginDb > 2.0,
  };
}

function deterministicNoise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

function computeRms(samples: Float64Array): number {
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / Math.max(1, samples.length));
}

function buildArduPilotNotchParams(
  cfg: NotchFilterConfig,
  airframeType: AirframeType,
  hoverThrottlePct: number
): string {
  const hmncsBitmask = cfg.enabled
    ? cfg.harmonics >= 3
      ? 7
      : cfg.harmonics === 2
        ? 3
        : 1
    : 0;
  const lines = [
    `# AeroVerify Harmonic Notch & Gyro Filter Export (ArduPilot)`,
    `# Airframe: ${airframeType} | Mode: ${cfg.mode}`,
    `INS_GYRO_FILTER,${roundN(cfg.gyroLpfHz, 1)}`,
    `INS_HNTCH_ENABLE,${cfg.enabled ? 1 : 0}`,
    `INS_HNTCH_MODE,${cfg.enabled ? 1 : 0}`,
    `INS_HNTCH_FREQ,${roundN(cfg.centerHz, 1)}`,
    `INS_HNTCH_BW,${roundN(cfg.bandwidthHz, 1)}`,
    `INS_HNTCH_ATT,${roundN(cfg.attenuationDb, 1)}`,
    `INS_HNTCH_HMNCS,${hmncsBitmask}`,
    `INS_HNTCH_REF,${roundN(hoverThrottlePct / 100, 3)}`,
    `INS_HNTCH_FM_RAT,0.70`,
    `ATC_RAT_RLL_FLTD,${roundN(Math.min(45, cfg.gyroLpfHz * 0.68), 1)}`,
    `ATC_RAT_PIT_FLTD,${roundN(Math.min(45, cfg.gyroLpfHz * 0.68), 1)}`,
  ];
  return lines.join('\n');
}

function buildPx4NotchParams(
  cfg: NotchFilterConfig,
  airframeType: AirframeType,
  sysAutostart: number
): string {
  const f0 = cfg.enabled ? roundN(cfg.centerHz, 1) : 0;
  const bw0 = cfg.enabled ? roundN(cfg.bandwidthHz, 1) : 0;
  const f1 = cfg.enabled && cfg.harmonics >= 2 && cfg.centerHz * 2 < 195 ? roundN(cfg.centerHz * 2, 1) : 0;
  const bw1 = f1 > 0 ? roundN(cfg.bandwidthHz * 1.15, 1) : 0;

  const rows: Array<[string, number | string, number]> = [
    ['SYS_AUTOSTART', sysAutostart, 6],
    ['IMU_GYRO_CUTOFF', roundN(cfg.gyroLpfHz, 1), 9],
    ['IMU_DGYRO_CUTOFF', roundN(Math.min(50, cfg.gyroLpfHz * 0.72), 1), 9],
    ['IMU_GYRO_NF0_FRQ', f0, 9],
    ['IMU_GYRO_NF0_BW', bw0, 9],
    ['IMU_GYRO_NF1_FRQ', f1, 9],
    ['IMU_GYRO_NF1_BW', bw1, 9],
    ['IMU_GYRO_FFT_EN', cfg.enabled ? 1 : 0, 6],
  ];

  const header = [
    `# AeroVerify PX4 Gyro Notch & Filter Parameters (QGroundControl TSV)`,
    `# Airframe: ${airframeType} | Mode: ${cfg.mode}`,
    `# Vehicle-Id\tComponent-Id\tName\tValue\tType`,
  ];
  const body = rows.map(([name, val, typ]) => `1\t1\t${name}\t${val}\t${typ}`);
  return [...header, ...body].join('\n');
}

/**
 * Runs complete Bode Open-Loop Stability Margin Analysis (Phase Margin, Gain Margin,
 * Closed-Loop Bandwidth, Sensitivity Peak Ms) + 400 Hz Radix-2 FFT Vibration Spectrum
 * & Cascaded Biquad Harmonic Notch Filter Design.
 */
export function runFrequencyAndNotchAnalysis(
  raw: FrequencyAnalysisRequest = {}
): FrequencyAnalysisReport {
  const airframeType = normalizeAirframeType(raw.airframeType);
  const airframeLabel =
    AIRFRAME_PROFILES.find((a) => a.id === airframeType)?.label ?? airframeType;
  const dyn = AIRFRAME_DYNAMICS[airframeType];
  const scenarioId =
    typeof raw.scenarioId === 'string' && raw.scenarioId.trim()
      ? raw.scenarioId.trim()
      : 'pid_oscillation_step';
  const axis: 'roll' | 'pitch' = raw.axis === 'pitch' ? 'pitch' : 'roll';

  const hoverThrottlePct = clamp(
    Number.isFinite(Number(raw.hoverThrottlePct)) ? Number(raw.hoverThrottlePct) : 52,
    25,
    88
  );
  const propImbalancePct = clamp(
    Number.isFinite(Number(raw.propImbalancePct)) ? Number(raw.propImbalancePct) : 28,
    0,
    100
  );

  const rateP = clamp(
    Number.isFinite(Number(raw.pid?.rateP)) ? Number(raw.pid?.rateP) : dyn.defaultRateP,
    0.03,
    0.45
  );
  const rateI = clamp(
    Number.isFinite(Number(raw.pid?.rateI)) ? Number(raw.pid?.rateI) : dyn.defaultRateI,
    0.01,
    0.65
  );
  const rateD = clamp(
    Number.isFinite(Number(raw.pid?.rateD)) ? Number(raw.pid?.rateD) : dyn.defaultRateD,
    0.0001,
    0.025
  );
  const gyroLpfHz = clamp(
    Number.isFinite(Number(raw.gyroLpfHz ?? raw.pid?.gyroLpfHz))
      ? Number(raw.gyroLpfHz ?? raw.pid?.gyroLpfHz)
      : dyn.defaultGyroLpfHz,
    16,
    90
  );

  // 1. Synthesize authentic 400 Hz IMU Gyro time-series (512 samples = 1.28 s)
  const sampleRateHz = 400;
  const fftSize = 512;
  const throttleScale = Math.sqrt(hoverThrottlePct / 50);
  const trueMotorHz = clamp(dyn.baseMotorHz * throttleScale, 42, 145);
  const trueHarmonic2Hz = trueMotorHz * 2;
  const frameResHz = dyn.frameResonanceHz;

  const imbalanceGain = 1 + (propImbalancePct / 100) * 2.4;
  const ampMotor1 = 4.2 * imbalanceGain; // deg/s peak at 1x motor harmonic
  const ampMotor2 = 2.1 * (0.7 + (propImbalancePct / 100) * 1.4); // 2x blade-pass
  const ampFrame = 1.65 * (0.8 + (propImbalancePct / 100) * 0.7); // frame arm mode
  const ampControl = 1.8; // low-frequency 1.8 Hz attitude maneuver energy

  const rng = deterministicNoise(
    airframeType.length * 1337 + Math.round(hoverThrottlePct * 17) + Math.round(propImbalancePct * 31)
  );

  const rawSignal = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    const t = i / sampleRateHz;
    let v =
      ampControl * Math.sin(2 * Math.PI * 1.8 * t + 0.3) +
      ampFrame * Math.sin(2 * Math.PI * frameResHz * t + 1.1) +
      ampMotor1 * Math.sin(2 * Math.PI * trueMotorHz * t + 0.5) +
      0.75 * Math.sin(2 * Math.PI * (trueMotorHz + 3.2) * t + 2.1); // slight motor spread
    if (trueHarmonic2Hz < 194) {
      v += ampMotor2 * Math.sin(2 * Math.PI * trueHarmonic2Hz * t + 0.9);
    }
    v += rng() * 0.85;
    rawSignal[i] = v;
  }

  // 2. Compute Raw 400 Hz Radix-2 FFT to locate dominant motor/prop vibration peak (> 25 Hz)
  const rawFft = computeRealFftSpectrumDb(rawSignal, sampleRateHz);

  // Detect dominant motor peak in [28 Hz, 185 Hz]
  let detectedPrimaryHz = trueMotorHz;
  let detectedPrimaryDb = -120;
  for (const bin of rawFft) {
    if (bin.freqHz >= 28 && bin.freqHz <= 155 && bin.magDb > detectedPrimaryDb) {
      detectedPrimaryDb = bin.magDb;
      detectedPrimaryHz = bin.freqHz;
    }
  }

  const rawMode = typeof raw.notchMode === 'string' ? raw.notchMode.trim().toLowerCase() : 'auto_harmonic';
  const notchMode: NotchMode =
    rawMode === 'manual' || rawMode === 'disabled' ? rawMode : 'auto_harmonic';
  const enabled = notchMode !== 'disabled';

  const centerHz =
    notchMode === 'manual' && Number.isFinite(Number(raw.notchCenterHz))
      ? clamp(Number(raw.notchCenterHz), 20, 175)
      : roundN(detectedPrimaryHz, 1);

  const bandwidthHz = clamp(
    Number.isFinite(Number(raw.notchBandwidthHz))
      ? Number(raw.notchBandwidthHz)
      : roundN(Math.max(12, centerHz * 0.24), 1),
    4,
    60
  );

  const harmonics = clamp(
    Number.isFinite(Number(raw.notchHarmonics)) ? Math.round(Number(raw.notchHarmonics)) : 2,
    1,
    3
  );

  const attenuationDb = clamp(
    Number.isFinite(Number(raw.notchAttenuationDb)) ? Number(raw.notchAttenuationDb) : 32,
    10,
    45
  );

  const harmonicFrequenciesHz: number[] = [];
  if (enabled) {
    for (let h = 1; h <= harmonics; h++) {
      const fH = roundN(centerHz * h, 1);
      if (fH < sampleRateHz * 0.485) {
        harmonicFrequenciesHz.push(fH);
      }
    }
  }

  // 3. Filter the 400 Hz Gyro Time-Series through real cascaded biquad notches + Gyro LPF
  let filteredSignal: Float64Array = new Float64Array(rawSignal);
  if (enabled) {
    for (const fH of harmonicFrequenciesHz) {
      filteredSignal = applyBiquadNotchTimeDomain(
        filteredSignal,
        sampleRateHz,
        fH,
        bandwidthHz * (1 + (fH / centerHz - 1) * 0.15),
        attenuationDb
      );
    }
  }
  // Apply gyro LPF to high-frequency vibration component (>15 Hz comparison)
  const filteredWithLpf = applyButterworthLpfTimeDomain(filteredSignal, sampleRateHz, gyroLpfHz);

  // Measure RMS strictly on vibration band (remove low-freq 1.8Hz control maneuver via high-pass diff or FFT energy >= 20 Hz)
  const filteredFft = computeRealFftSpectrumDb(filteredWithLpf, sampleRateHz);

  let rawVibeEnergy = 0;
  let filtVibeEnergy = 0;
  for (let k = 0; k < rawFft.length; k++) {
    if (rawFft[k].freqHz >= 20) {
      rawVibeEnergy += rawFft[k].linearMag * rawFft[k].linearMag * 0.5;
      filtVibeEnergy += filteredFft[k].linearMag * filteredFft[k].linearMag * 0.5;
    }
  }
  const rawGyroRmsDegS = roundN(Math.max(0.05, Math.sqrt(rawVibeEnergy)), 2);
  const filteredGyroRmsDegS = roundN(Math.max(0.02, Math.sqrt(filtVibeEnergy)), 2);
  const rmsReductionPct = roundN(
    clamp(((rawGyroRmsDegS - filteredGyroRmsDegS) / Math.max(0.01, rawGyroRmsDegS)) * 100, 0, 99.5),
    1
  );

  // Build 128-bin FFT output (0..200 Hz, every 2nd bin = 1.56 Hz step for crisp SVG rendering)
  const fftBins: FftBinPoint[] = [];
  for (let k = 0; k < rawFft.length; k += 2) {
    const f = rawFft[k].freqHz;
    let notchComplex: Complex = { re: 1, im: 0 };
    for (const fH of harmonicFrequenciesHz) {
      notchComplex = cMul(notchComplex, evalNotchBiquadComplex(f, fH, bandwidthHz, attenuationDb));
    }
    const notchGainDb = roundN(20 * Math.log10(Math.max(1e-4, cAbs(notchComplex))), 2);
    fftBins.push({
      freqHz: f,
      rawDb: rawFft[k].magDb,
      filteredDb: filteredFft[k].magDb,
      notchGainDb,
    });
  }

  // Extract top 3 distinct spectral vibration peaks (>= 25 Hz, separated by >= 12 Hz)
  const candidateBins = rawFft
    .map((b, idx) => ({ ...b, idx }))
    .filter((b) => b.freqHz >= 25 && b.freqHz <= 194)
    .sort((a, b) => b.magDb - a.magDb);

  const peaks: DetectedSpectralPeak[] = [];
  for (const cand of candidateBins) {
    if (peaks.length >= 3) break;
    if (peaks.some((p) => Math.abs(p.freqHz - cand.freqHz) < 12)) continue;
    const filtDb = filteredFft[cand.idx]?.magDb ?? cand.magDb;
    const label =
      Math.abs(cand.freqHz - trueMotorHz) < 9
        ? L('1× motor harmonic (f₁)', '1× Motor Harmoniği (f₁)')
        : Math.abs(cand.freqHz - trueHarmonic2Hz) < 12
          ? L('2× propeller harmonic (2f₁)', '2× Pervane Harmoniği (2f₁)')
          : Math.abs(cand.freqHz - frameResHz) < 9
            ? L('Frame resonance', 'Gövde Rezonansı')
            : L(`Peak #${peaks.length + 1}`, `Tepe #${peaks.length + 1}`);
    peaks.push({
      rank: peaks.length + 1,
      label,
      freqHz: roundN(cand.freqHz, 1),
      rawDb: roundN(cand.magDb, 1),
      filteredDb: roundN(filtDb, 1),
      attenuationDb: roundN(cand.magDb - filtDb, 1),
    });
  }

  const primaryPeakAttenuationDb = peaks[0]?.attenuationDb ?? 0;

  // 4. Compute 72-point Logarithmic Bode Open-Loop Sweep (0.5 Hz -> 180 Hz)
  const sweepCount = 72;
  const fMin = 0.5;
  const fMax = 180;
  const freqs: number[] = [];
  const rawComplexArr: Complex[] = [];
  const filtComplexArr: Complex[] = [];
  const rawMagDbArr: number[] = [];
  const filtMagDbArr: number[] = [];
  const notchMagDbArr: number[] = [];
  const rawWrappedPhase: number[] = [];
  const filtWrappedPhase: number[] = [];

  for (let i = 0; i < sweepCount; i++) {
    const f = fMin * Math.pow(fMax / fMin, i / (sweepCount - 1));
    freqs.push(f);

    const baseEval = evalOpenLoopComplex(f, dyn, rateP, rateI, rateD, gyroLpfHz, [], bandwidthHz, attenuationDb);
    const filtEval = evalOpenLoopComplex(
      f,
      dyn,
      rateP,
      rateI,
      rateD,
      gyroLpfHz,
      harmonicFrequenciesHz,
      bandwidthHz,
      attenuationDb
    );

    rawComplexArr.push(baseEval.openLoop);
    filtComplexArr.push(filtEval.openLoop);

    rawMagDbArr.push(20 * Math.log10(Math.max(1e-5, cAbs(baseEval.openLoop))));
    filtMagDbArr.push(20 * Math.log10(Math.max(1e-5, cAbs(filtEval.openLoop))));
    notchMagDbArr.push(20 * Math.log10(Math.max(1e-5, cAbs(filtEval.notchOnly))));

    rawWrappedPhase.push(cArgDeg(baseEval.openLoop));
    filtWrappedPhase.push(cArgDeg(filtEval.openLoop));
  }

  const rawPhaseUnwrapped = unwrapPhaseSeries(rawWrappedPhase);
  const filtPhaseUnwrapped = unwrapPhaseSeries(filtWrappedPhase);

  const bodePoints: BodePoint[] = freqs.map((f, i) => ({
    freqHz: roundN(f, 2),
    rawMagDb: roundN(rawMagDbArr[i], 2),
    rawPhaseDeg: roundN(rawPhaseUnwrapped[i], 1),
    filteredMagDb: roundN(filtMagDbArr[i], 2),
    filteredPhaseDeg: roundN(filtPhaseUnwrapped[i], 1),
    notchMagDb: roundN(notchMagDbArr[i], 2),
  }));

  const baselineMargins = extractMarginsFromSweep(freqs, rawMagDbArr, rawPhaseUnwrapped, rawComplexArr);
  const filteredMargins = extractMarginsFromSweep(freqs, filtMagDbArr, filtPhaseUnwrapped, filtComplexArr);
  const notchPhaseCostDeg = roundN(
    Math.max(0, baselineMargins.phaseMarginDeg - filteredMargins.phaseMarginDeg),
    1
  );

  // 5. Engineering Verdict & Score
  let score = 100;
  const recommendations: string[] = [];

  if (filteredMargins.phaseMarginDeg < 30) {
    score -= 42;
    recommendations.push(
      L(`Phase margin is critically low (${filteredMargins.phaseMarginDeg}° < 30°): lower rateP/rateI or narrow the notch bandwidth.`, `Faz marjı kritik düzeyde düşük (${filteredMargins.phaseMarginDeg}° < 30°): rateP/rateI kazancını azaltın veya çentik bant genişliğini daraltın.`)
    );
  } else if (filteredMargins.phaseMarginDeg < 45) {
    score -= 16;
    recommendations.push(
      L(`Phase margin is marginal (${filteredMargins.phaseMarginDeg}°; target ≥ 45°): add D-term damping or raise the INS_GYRO_FILTER cutoff.`, `Faz marjı sınırda (${filteredMargins.phaseMarginDeg}°; hedef ≥ 45°): D-terimi sönümlemesini artırın veya INS_GYRO_FILTER kesimini yükseltin.`)
    );
  }

  if (filteredMargins.gainMarginDb < 3) {
    score -= 35;
    recommendations.push(
      L(`Gain margin is too small (${filteredMargins.gainMarginDb} dB < 3 dB): risk of high-frequency oscillation, lower rateP by 20%.`, `Kazanç marjı yetersiz (${filteredMargins.gainMarginDb} dB < 3 dB): yüksek frekanslı salınım riski var, rateP kazancını %20 düşürün.`)
    );
  } else if (filteredMargins.gainMarginDb < 6) {
    score -= 12;
    recommendations.push(
      L(`Gain margin is moderate (${filteredMargins.gainMarginDb} dB; target ≥ 6 dB): lowering rateP would add stability margin.`, `Kazanç marjı orta (${filteredMargins.gainMarginDb} dB; hedef ≥ 6 dB): daha güvenli kararlılık için rateP azaltılabilir.`)
    );
  }

  if (!enabled) {
    score -= 22;
    recommendations.push(
      L(`Notch filter is off: ${rawGyroRmsDegS}°/s raw vibration at the ${peaks[0]?.freqHz ?? centerHz} Hz motor harmonic. Turn on automatic harmonic notch mode.`, `Çentik filtre kapalı: ${peaks[0]?.freqHz ?? centerHz} Hz motor harmoniğinde ${rawGyroRmsDegS}°/s ham titreşim mevcut. Otomatik Harmonik Çentik modunu açın.`)
    );
  } else if (primaryPeakAttenuationDb < 14) {
    score -= 18;
    recommendations.push(
      L(`Weak suppression of the primary motor peak (${primaryPeakAttenuationDb} dB): align the center frequency to ${peaks[0]?.freqHz ?? centerHz} Hz.`, `Birincil motor tepe bastırması zayıf (${primaryPeakAttenuationDb} dB): merkez frekansı ${peaks[0]?.freqHz ?? centerHz} Hz değerine hizalayın.`)
    );
  }

  if (notchPhaseCostDeg > 10) {
    score -= 10;
    recommendations.push(
      L(`The notch filter adds ${notchPhaseCostDeg}° of phase lag at crossover: narrow the bandwidth (${bandwidthHz} Hz) to cut the phase cost.`, `Çentik filtresi kesim frekansında ${notchPhaseCostDeg}° faz gecikmesi ekliyor: bant genişliğini (${bandwidthHz} Hz) daraltarak faz maliyetini düşürün.`)
    );
  }

  if (recommendations.length === 0) {
    recommendations.push(
      L(`The Bode stability envelope and harmonic notch suppression are fit to fly (PM ${filteredMargins.phaseMarginDeg}°, GM ${filteredMargins.gainMarginDb} dB, ${primaryPeakAttenuationDb} dB peak suppression).`, `Bode kararlılık zarfı ve harmonik çentik bastırması uçuşa uygun (PM ${filteredMargins.phaseMarginDeg}°, GM ${filteredMargins.gainMarginDb} dB, ${primaryPeakAttenuationDb} dB tepe bastırma).`)
    );
  }

  score = clamp(Math.round(score), 0, 100);
  const verdict: 'PASS' | 'WARN' | 'FAIL' =
    filteredMargins.phaseMarginDeg >= 45 &&
    filteredMargins.gainMarginDb >= 6 &&
    (!enabled ? false : primaryPeakAttenuationDb >= 14)
      ? 'PASS'
      : filteredMargins.phaseMarginDeg < 30 || filteredMargins.gainMarginDb < 3 || score < 55
        ? 'FAIL'
        : 'WARN';

  const notchConfig: NotchFilterConfig = {
    mode: notchMode,
    enabled,
    centerHz: roundN(centerHz, 1),
    bandwidthHz: roundN(bandwidthHz, 1),
    harmonics,
    attenuationDb: roundN(attenuationDb, 1),
    gyroLpfHz: roundN(gyroLpfHz, 1),
    harmonicFrequenciesHz,
  };

  const ardupilotNotchParams = buildArduPilotNotchParams(notchConfig, airframeType, hoverThrottlePct);
  const px4NotchParams = buildPx4NotchParams(notchConfig, airframeType, dyn.sysAutostart);

  const summary = enabled
    ? L(`${airframeLabel} (${axis.toUpperCase()}): PM ${filteredMargins.phaseMarginDeg}° · GM ${filteredMargins.gainMarginDb} dB · the ${centerHz} Hz (${harmonics}× harmonic) notch filter cut peak vibration by ${primaryPeakAttenuationDb} dB (gyro RMS -${rmsReductionPct}%, phase cost ${notchPhaseCostDeg}°).`, `${airframeLabel} (${axis.toUpperCase()}): PM ${filteredMargins.phaseMarginDeg}° · GM ${filteredMargins.gainMarginDb} dB · ${centerHz} Hz (${harmonics}× harmonik) çentik filtresi tepe titreşimi ${primaryPeakAttenuationDb} dB bastırdı (Gyro RMS -%${rmsReductionPct}, faz maliyeti ${notchPhaseCostDeg}°).`)
    : L(`${airframeLabel} (${axis.toUpperCase()}): notch filter disabled · PM ${filteredMargins.phaseMarginDeg}° · GM ${filteredMargins.gainMarginDb} dB · raw gyro RMS ${rawGyroRmsDegS}°/s (${peaks[0]?.freqHz ?? centerHz} Hz peak).`, `${airframeLabel} (${axis.toUpperCase()}): Çentik filtre devre dışı — PM ${filteredMargins.phaseMarginDeg}° · GM ${filteredMargins.gainMarginDb} dB · Ham Gyro RMS ${rawGyroRmsDegS}°/s (${peaks[0]?.freqHz ?? centerHz} Hz tepe).`);

  return {
    engine: 'AeroVerify Bode + 400Hz Radix-2 FFT Notch Analyzer',
    analyzedAt: new Date().toISOString(),
    airframeType,
    airframeLabel,
    scenarioId,
    axis,
    sampleRateHz,
    fftSize,
    verdict,
    score,
    summary,
    recommendations,
    notchConfig,
    baselineMargins,
    filteredMargins,
    notchPhaseCostDeg,
    rawGyroRmsDegS,
    filteredGyroRmsDegS,
    rmsReductionPct,
    primaryPeakAttenuationDb,
    peaks,
    bodePoints,
    fftBins,
    ardupilotNotchParams,
    px4NotchParams,
  };
}
