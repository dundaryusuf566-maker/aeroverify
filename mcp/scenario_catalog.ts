/**
 * Verification scenario catalogue and sanitising of untrusted scenario input for the C++ kernel.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */
import { normalizeAirframeType } from './ci_gate.ts';

const ALLOWED_SCENARIOS = new Set([
  'nominal_hover',
  'pid_oscillation_step',
  'wind_energy_crisis',
  'gps_denied_urban',
  'actuator_sensor_fault',
  'mission_geofence_rtl',
  'custom',
]);

export interface ScenarioDescriptor {
  id: string;
  name: string;
  category: 'PID' | 'WIND_ENERGY' | 'GPS_EKF' | 'ACTUATOR_SENSOR' | 'MISSION_GEOFENCE' | 'NOMINAL';
  difficulty: 'Düşük' | 'Orta' | 'Kritik';
  summary: string;
  faultSummary: string;
  passCriteria: string[];
}

export const SCENARIO_CATALOG: ScenarioDescriptor[] = [
  {
    id: 'pid_oscillation_step',
    name: 'Agresif PID Salınım & Step Yanıtı Testi',
    category: 'PID',
    difficulty: 'Kritik',
    summary: '16° roll adım komutunda aşırı yüksek dış açı kazancı ve zayıf D sönümlemesi ile salınım testi.',
    faultSummary: 'rollP=11.5, rateP=0.11, rateI=0.42, rateD=0.0002 (yetersiz faz marjı)',
    passCriteria: ['Roll overshoot <= %16', 'Yerleşme süresi <= 2.0 s', 'Salınım indeksi <= 14', 'Motor doyumu <= %94'],
  },
  {
    id: 'wind_energy_crisis',
    name: 'Şiddetli Karşı Rüzgar & Batarya Voltaj Düşümü',
    category: 'WIND_ENERGY',
    difficulty: 'Kritik',
    summary: '58 km/sa tepe rüzgar hamlesinde %60 SoC ve 0.25 kg faydalı yükle karşı rüzgara tırmanış enerji krizi.',
    faultSummary: '-9.5 m/s sürekli karşı rüzgar + -6.5 m/s gust, 0.048Ω iç direnç, batteryFailsafeAction=NONE',
    passCriteria: ['Min batarya >= 12.8 V', 'Motor itki doyumu <= %92', 'İrtifa hatası <= 3.5 m', 'Brownout/çarpışma yok'],
  },
  {
    id: 'gps_denied_urban',
    name: 'Kentsel Kanyon GPS Kesintisi & EKF Sapması',
    category: 'GPS_EKF',
    difficulty: 'Kritik',
    summary: '11 saniyelik tam GPS kaybı (0 uydu) ve IMU ivmeölçer önyargısı altında koridor içi konum koruma testi.',
    faultSummary: 't=4s..15s arası GPS fix=0, IMU bias=0.18 m/s², opticalFlowEnabled=false, gpsFailsafeAction=NONE',
    passCriteria: ['Max EKF yatay sapma <= 3.8 m', 'EKF varyansı kontrollü', 'Çarpışma yok'],
  },
  {
    id: 'actuator_sensor_fault',
    name: 'Motor Güç Kaybı, Barometre Kayması & Pusula Paraziti',
    category: 'ACTUATOR_SENSOR',
    difficulty: 'Kritik',
    summary: 'Motor M2 %22 itki kaybı, +0.34 m/s barometre irtifa kayması, +28° manyetik pusula sapması ve rüzgar kesmesi.',
    faultSummary: 'M2 verim=%78 (t=2.5s), Baro drift=+0.34 m/s, Pusula bias=+28°, Rangefinder/GSF/Mixer=OFF',
    passCriteria: ['Motor doyumu <= %92', 'İrtifa hatası <= 3.0 m', 'Yaw hatası <= 14°', 'Çarpışma yok'],
  },
  {
    id: 'mission_geofence_rtl',
    name: 'Çoklu Waypoint Görevi, Geofence & Yasak Bölge Kaçınması',
    category: 'MISSION_GEOFENCE',
    difficulty: 'Kritik',
    summary: '4 noktalı tarama rotası, 46 m silindirik geofence, 26 m tavan ve rota üzerindeki dairesel Yasak Bölge (NFZ) etrafında kaçınma testi.',
    faultSummary: 'NFZ (28N, 14E, R=7.5m) doğrudan WP1->WP2 bacağını keser; geofenceAction=NONE',
    passCriteria: ['0 Geofence & NFZ ihlali', '4/4 Waypoint ulaşımı', 'Min NFZ mesafesi > 0 m', 'MAVLink MISSION_ITEM_INT/ACK %100 CRC'],
  },
  {
    id: 'nominal_hover',
    name: 'Nominal Uçuş & Referans Doğrulama',
    category: 'NOMINAL',
    difficulty: 'Düşük',
    summary: 'Hafif rüzgar ve aktif ECO_RTL + Optik Akış yedeklemeleri ile referans waypoint uçuş doğrulaması.',
    faultSummary: 'Arıza enjeksiyonu yok (Referans baz çizgi)',
    passCriteria: ['Tüm zarf kriterleri 100/100 PASS', 'MAVLink v2 CRC %100 geçerli'],
  },
];


export function sanitizeScenarioInput(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const sid = typeof raw.scenarioId === 'string' && ALLOWED_SCENARIOS.has(raw.scenarioId)
    ? raw.scenarioId
    : 'wind_energy_crisis';
  out.scenarioId = sid;
  if (typeof raw.airframeType === 'string' && raw.airframeType.trim()) {
    out.airframeType = normalizeAirframeType(raw.airframeType);
  }

  const numericKeys = [
    'durationS',
    'telemetryHz',
    'seed',
    'startNorthM',
    'startEastM',
    'startAltM',
    'targetNorthM',
    'targetEastM',
    'targetAltM',
    'stepRollDeg',
    'stepStartS',
    'stepDurationS',
    'windNorthMps',
    'windEastMps',
    'windDownMps',
    'turbulenceIntensity',
    'gustStartS',
    'gustDurationS',
    'gustNorthMps',
    'gustEastMps',
    'gustDownMps',
    'batteryCells',
    'batteryCapacityMah',
    'initialSoc',
    'internalResistanceOhm',
    'payloadMassKg',
    'gpsDropoutStartS',
    'gpsDropoutDurationS',
    'imuAccelBiasMps2',
    'imuGyroBiasRps',
    'motorFaultIdx',
    'motorEfficiency',
    'motorFaultStartS',
    'baroDriftMps',
    'baroFaultStartS',
    'compassBiasDeg',
    'windShearMpsPer10m',
    'geofenceRadiusM',
    'geofenceMaxAltM',
  ];

  for (const key of numericKeys) {
    if (key in raw && typeof raw[key] === 'number' && Number.isFinite(raw[key])) {
      out[key] = raw[key];
    }
  }

  if (Array.isArray(raw.waypoints)) {
    const cleanWps = raw.waypoints
      .slice(0, 12)
      .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
      .map((w) => ({
        northM: Number.isFinite(Number(w.northM)) ? Math.max(-400, Math.min(400, Number(w.northM))) : 0,
        eastM: Number.isFinite(Number(w.eastM)) ? Math.max(-400, Math.min(400, Number(w.eastM))) : 0,
        altM: Number.isFinite(Number(w.altM)) ? Math.max(4, Math.min(140, Number(w.altM))) : 20,
        holdS: Number.isFinite(Number(w.holdS ?? 0)) ? Math.max(0, Math.min(10, Number(w.holdS ?? 0))) : 0,
      }));
    if (cleanWps.length > 0) out.waypoints = cleanWps;
  }

  if (Array.isArray(raw.noFlyZones)) {
    const cleanNfz = raw.noFlyZones
      .slice(0, 6)
      .filter((z): z is Record<string, unknown> => Boolean(z && typeof z === 'object'))
      .map((z) => ({
        centerNorthM: Number.isFinite(Number(z.centerNorthM)) ? Math.max(-400, Math.min(400, Number(z.centerNorthM))) : 0,
        centerEastM: Number.isFinite(Number(z.centerEastM)) ? Math.max(-400, Math.min(400, Number(z.centerEastM))) : 0,
        radiusM: Number.isFinite(Number(z.radiusM)) ? Math.max(2, Math.min(80, Number(z.radiusM))) : 8,
      }));
    out.noFlyZones = cleanNfz;
  }

  if (raw.pid && typeof raw.pid === 'object' && !Array.isArray(raw.pid)) {
    const rawPid = { ...(raw.pid as Record<string, unknown>) };
    if (typeof rawPid.geofenceAction === 'string') {
      const act = rawPid.geofenceAction.toUpperCase();
      rawPid.geofenceAction = ['NONE', 'CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(act) ? act : 'NONE';
    }
    out.pid = rawPid;
  }

  return out;
}
