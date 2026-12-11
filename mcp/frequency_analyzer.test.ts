import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBiquadNotchTimeDomain,
  computeRealFftSpectrumDb,
  evalNotchBiquadComplex,
  runFrequencyAndNotchAnalysis,
} from './frequency_analyzer.ts';

test('computeRealFftSpectrumDb locates an 88 Hz sine wave accurately in a 400 Hz stream', () => {
  const fs = 400;
  const n = 512;
  const signal = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    signal[i] = 5.0 * Math.sin((2 * Math.PI * 88 * i) / fs);
  }
  const spectrum = computeRealFftSpectrumDb(signal, fs);
  const peak = spectrum.reduce((best, cur) => (cur.magDb > best.magDb ? cur : best), spectrum[0]);
  assert.ok(Math.abs(peak.freqHz - 88) < 1.2, `Expected peak near 88 Hz, got ${peak.freqHz}`);
  assert.ok(peak.magDb > 12, `Expected strong peak magnitude, got ${peak.magDb} dB`);
});

test('applyBiquadNotchTimeDomain attenuates target harmonic by >= 20 dB while preserving 2 Hz maneuver', () => {
  const fs = 400;
  const n = 512;
  const signal = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    signal[i] = 2.0 * Math.sin(2 * Math.PI * 2 * t) + 6.0 * Math.sin(2 * Math.PI * 88 * t);
  }
  const filtered = applyBiquadNotchTimeDomain(signal, fs, 88, 18, 32);
  const rawSpec = computeRealFftSpectrumDb(signal, fs);
  const filtSpec = computeRealFftSpectrumDb(filtered, fs);

  const findAt = (spec: typeof rawSpec, hz: number) =>
    spec.reduce((best, cur) =>
      Math.abs(cur.freqHz - hz) < Math.abs(best.freqHz - hz) ? cur : best
    );

  const raw88 = findAt(rawSpec, 88).magDb;
  const filt88 = findAt(filtSpec, 88).magDb;
  const raw2 = findAt(rawSpec, 2).magDb;
  const filt2 = findAt(filtSpec, 2).magDb;

  assert.ok(raw88 - filt88 >= 20, `Expected >=20 dB attenuation at 88 Hz, got ${raw88 - filt88}`);
  assert.ok(Math.abs(raw2 - filt2) < 1.5, `Expected 2 Hz control band preserved, delta=${raw2 - filt2}`);

  // Continuous-time notch complex transfer function must match attenuation depth at centerHz
  const hCenter = evalNotchBiquadComplex(88, 88, 18, 30);
  const centerDb = 20 * Math.log10(Math.hypot(hCenter.re, hCenter.im));
  assert.ok(Math.abs(centerDb - -30) < 0.25, `Expected -30 dB at center, got ${centerDb}`);
});

test('runFrequencyAndNotchAnalysis achieves PASS stability margins and emits ArduPilot + PX4 notch params', () => {
  const autoRes = runFrequencyAndNotchAnalysis({
    airframeType: 'quadcopter_x',
    notchMode: 'auto_harmonic',
    notchHarmonics: 2,
    propImbalancePct: 40,
  });

  assert.equal(autoRes.verdict, 'PASS');
  assert.ok(autoRes.filteredMargins.phaseMarginDeg >= 45, `PM=${autoRes.filteredMargins.phaseMarginDeg}`);
  assert.ok(autoRes.filteredMargins.gainMarginDb >= 6, `GM=${autoRes.filteredMargins.gainMarginDb}`);
  assert.ok(autoRes.primaryPeakAttenuationDb >= 18, `Atten=${autoRes.primaryPeakAttenuationDb}`);
  assert.ok(autoRes.rmsReductionPct >= 50, `RMS reduction=${autoRes.rmsReductionPct}%`);
  assert.equal(autoRes.bodePoints.length, 72);
  assert.ok(autoRes.fftBins.length >= 100);
  assert.ok(autoRes.ardupilotNotchParams.includes('INS_HNTCH_ENABLE,1'));
  assert.ok(autoRes.ardupilotNotchParams.includes('INS_HNTCH_FREQ,'));
  assert.ok(autoRes.px4NotchParams.includes('IMU_GYRO_NF0_FRQ\t'));
  assert.ok(autoRes.px4NotchParams.includes('IMU_GYRO_NF1_FRQ\t'));

  // Disabled notch mode should warn/penalize score and report 0 notch enable
  const disabledRes = runFrequencyAndNotchAnalysis({
    airframeType: 'quadcopter_x',
    notchMode: 'disabled',
    propImbalancePct: 45,
  });
  assert.notEqual(disabledRes.verdict, 'PASS');
  assert.ok(disabledRes.ardupilotNotchParams.includes('INS_HNTCH_ENABLE,0'));
  assert.ok(disabledRes.filteredGyroRmsDegS > autoRes.filteredGyroRmsDegS);

  // Aggressive destabilizing rateP + rateI should degrade Phase Margin into WARN/FAIL
  const aggressiveRes = runFrequencyAndNotchAnalysis({
    airframeType: 'hexacopter_heavy',
    pid: { rateP: 0.42, rateI: 0.55, rateD: 0.0002 },
    notchMode: 'auto_harmonic',
  });
  assert.ok(
    aggressiveRes.filteredMargins.phaseMarginDeg < autoRes.filteredMargins.phaseMarginDeg,
    'Aggressive gains must lower phase margin'
  );
  assert.notEqual(aggressiveRes.verdict, 'PASS');
});
