import type { ArchiveTrendPoint } from './aeroVerify';

export type ArchiveTrendMetricKey =
  | 'score'
  | 'rollOvershootPct'
  | 'minBatteryV'
  | 'maxMotorSaturationPct'
  | 'maxEkfDriftM';

export interface ArchiveTrendMetricSpec {
  key: ArchiveTrendMetricKey;
  label: string;
  shortLabel: string;
  unit: string;
  lowerIsBetter: boolean;
  targetThreshold: number;
  targetLabel: string;
  strokeColor: string;
  minFloor: number;
  maxCeil?: number;
}

export const ARCHIVE_TREND_METRICS: ArchiveTrendMetricSpec[] = [
  {
    key: 'score',
    label: 'Verification score (0–100)',
    shortLabel: 'Score',
    unit: 'points',
    lowerIsBetter: false,
    targetThreshold: 90,
    targetLabel: 'PASS ≥ 90',
    strokeColor: '#10b981',
    minFloor: 50,
    maxCeil: 102,
  },
  {
    key: 'rollOvershootPct',
    label: 'Roll overshoot (%)',
    shortLabel: 'Roll overshoot',
    unit: '%',
    lowerIsBetter: true,
    targetThreshold: 12,
    targetLabel: 'Limit ≤ 12%',
    strokeColor: '#38bdf8',
    minFloor: 0,
  },
  {
    key: 'minBatteryV',
    label: 'Min battery voltage (V)',
    shortLabel: 'Battery V',
    unit: 'V',
    lowerIsBetter: false,
    targetThreshold: 13.5,
    targetLabel: 'Safe ≥ 13.5 V',
    strokeColor: '#f59e0b',
    minFloor: 12.2,
  },
  {
    key: 'maxMotorSaturationPct',
    label: 'Motor thrust saturation (%)',
    shortLabel: 'Motor %',
    unit: '%',
    lowerIsBetter: true,
    targetThreshold: 85,
    targetLabel: 'Limit ≤ 85%',
    strokeColor: '#a78bfa',
    minFloor: 40,
    maxCeil: 100,
  },
  {
    key: 'maxEkfDriftM',
    label: 'Max EKF horizontal drift (m)',
    shortLabel: 'EKF drift',
    unit: 'm',
    lowerIsBetter: true,
    targetThreshold: 2.5,
    targetLabel: 'Limit ≤ 2.5 m',
    strokeColor: '#22d3ee',
    minFloor: 0,
  },
];

export interface ArchiveTrendPlotNode {
  id: string;
  releaseTag: string;
  verdict: 'PASS' | 'WARN' | 'FAIL';
  value: number;
  x: number;
  y: number;
  scenarioId: string;
  airframeType: string;
}

export interface ArchiveTrendSvgGeometry {
  width: number;
  height: number;
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  minY: number;
  maxY: number;
  yTicks: Array<{ value: number; y: number }>;
  targetY: number;
  polylinePoints: string;
  areaPolygonPoints: string;
  nodes: ArchiveTrendPlotNode[];
  slopePerRelease: number;
  isImproving: boolean;
}

/**
 * Ordinary least-squares linear slope (change per chronological release step).
 */
export function computeTrendSlopePerRelease(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-9) return 0;
  return Number(((n * sumXY - sumX * sumY) / denom).toFixed(3));
}

export function buildArchiveTrendSvgGeometry(
  series: ArchiveTrendPoint[],
  metricKey: ArchiveTrendMetricKey,
  width = 480,
  height = 192
): ArchiveTrendSvgGeometry {
  const spec = ARCHIVE_TREND_METRICS.find((m) => m.key === metricKey) ?? ARCHIVE_TREND_METRICS[0];
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const innerW = Math.max(40, width - padL - padR);
  const innerH = Math.max(40, height - padT - padB);

  const values = series.map((pt) => pt[metricKey]);
  const rawMin = values.length > 0 ? Math.min(...values, spec.targetThreshold) : spec.minFloor;
  const rawMax = values.length > 0 ? Math.max(...values, spec.targetThreshold) : spec.targetThreshold + 10;

  const minY = Math.min(spec.minFloor, Math.floor(rawMin * 0.94));
  const paddedMax = rawMax + Math.max(1, (rawMax - minY) * 0.12);
  const maxY = spec.maxCeil !== undefined ? Math.max(spec.maxCeil, paddedMax) : paddedMax;
  const spanY = Math.max(1, maxY - minY);

  const xOf = (idx: number) => {
    if (series.length <= 1) return padL + innerW * 0.5;
    return padL + (idx / (series.length - 1)) * innerW;
  };
  const yOf = (val: number) => {
    const clamped = Math.max(minY, Math.min(maxY, val));
    return padT + ((maxY - clamped) / spanY) * innerH;
  };

  const nodes: ArchiveTrendPlotNode[] = series.map((pt, idx) => ({
    id: pt.id,
    releaseTag: pt.releaseTag,
    verdict: pt.verdict,
    value: pt[metricKey],
    x: Number(xOf(idx).toFixed(1)),
    y: Number(yOf(pt[metricKey]).toFixed(1)),
    scenarioId: pt.scenarioId,
    airframeType: pt.airframeType,
  }));

  const polylinePoints = nodes.map((n) => `${n.x},${n.y}`).join(' ');
  const bottomY = Number((padT + innerH).toFixed(1));
  const areaPolygonPoints =
    nodes.length >= 2
      ? `${nodes[0].x},${bottomY} ${polylinePoints} ${nodes[nodes.length - 1].x},${bottomY}`
      : '';

  const yTicks: Array<{ value: number; y: number }> = [];
  for (let k = 0; k <= 4; k++) {
    const val = minY + (spanY * k) / 4;
    yTicks.push({
      value: Number(val.toFixed(metricKey === 'minBatteryV' || metricKey === 'maxEkfDriftM' ? 1 : 0)),
      y: Number(yOf(val).toFixed(1)),
    });
  }

  const slopePerRelease = computeTrendSlopePerRelease(values);
  const isImproving = spec.lowerIsBetter ? slopePerRelease <= 0 : slopePerRelease >= 0;

  return {
    width,
    height,
    padL,
    padR,
    padT,
    padB,
    minY,
    maxY,
    yTicks,
    targetY: Number(yOf(spec.targetThreshold).toFixed(1)),
    polylinePoints,
    areaPolygonPoints,
    nodes,
    slopePerRelease,
    isImproving,
  };
}
