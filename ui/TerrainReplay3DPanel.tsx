import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  Mountain,
  Pause,
  Play,
  Radar,
  RotateCcw,
  Shield,
} from 'lucide-react';
import type {
  TerrainObstacle,
  TerrainVerificationReport,
} from './aeroVerify';
import {
  buildAirframe3DModel,
  type Airframe3DAssembly,
} from './airframe3dModels';
import {
  computeTerrain3DBounds,
  computeTerrainCameraPose,
  elevationToHypsometricRgb,
  interpolateTerrainSample,
  terrainNedMslToScene3D,
  type TerrainCamera3DMode,
} from './terrain3dMath';
import { t } from './i18n';

interface TerrainReplay3DPanelProps {
  report: TerrainVerificationReport | null;
  phase?: 'verified' | 'baseline';
  onPhaseChange?: (next: 'verified' | 'baseline') => void;
}

// Reusable scratch math objects (zero per-frame GC allocation)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _tmpColor = new THREE.Color();
const _horizonColor = new THREE.Color(0x0c192a);

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function disposeObjectTree(group: THREE.Object3D): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material.dispose();
      }
    }
  });
}

function createBuildingFacadeTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#283030';
    ctx.fillRect(0, 0, 256, 512);
    // Horizontal concrete spandrel bands & reflective glass window bays
    const rows = 16;
    const cols = 6;
    const padX = 10;
    const padY = 8;
    const cellW = (256 - padX * 2) / cols;
    const cellH = (512 - padY * 2) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const hash = (r * 31 + c * 17) % 11;
        ctx.fillStyle =
          hash < 3 ? '#38bdf8' : hash < 6 ? '#182022' : hash < 9 ? '#3C4543' : '#fbbf24';
        ctx.globalAlpha = hash < 3 ? 0.55 : hash >= 9 ? 0.48 : 0.9;
        ctx.fillRect(
          padX + c * cellW + 3,
          padY + r * cellH + 4,
          cellW - 6,
          cellH - 9
        );
      }
    }
    ctx.globalAlpha = 1;
    // Vertical aluminum mullions
    ctx.strokeStyle = '#505A56';
    ctx.lineWidth = 2;
    for (let c = 0; c <= cols; c++) {
      const x = padX + c * cellW;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, Math.max(1, maxAniso));
  return tex;
}

/**
 * Builds a grounded composite 3-7 part 3D obstacle group (bottom-center pivot at y = 0).
 */
function buildCompositeObstacleGroup(
  obs: TerrainObstacle,
  facadeTex: THREE.CanvasTexture,
  safetyBufferM: number
): { group: THREE.Group; bufferMesh: THREE.LineSegments } {
  const group = new THREE.Group();
  const h = obs.heightM;

  if (obs.kind === 'building') {
    const w = obs.widthM;
    const d = obs.depthM;
    // 1. Ground concrete plinth
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(w + 1.4, 2.2, d + 1.4),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88, metalness: 0.08 })
    );
    plinth.position.y = 1.1;
    group.add(plinth);

    // 2. Main curtain-wall shaft
    const shaftH = Math.max(4, h - 3.6);
    const shaft = new THREE.Mesh(
      new THREE.BoxGeometry(w, shaftH, d),
      new THREE.MeshStandardMaterial({
        map: facadeTex,
        color: 0xcbd5e1,
        roughness: 0.34,
        metalness: 0.45,
      })
    );
    shaft.position.y = 2.0 + shaftH * 0.5;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    group.add(shaft);

    // 3. Stepped roof parapet + penthouse mechanical room
    const roofCap = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.5, 0.9, d + 0.5),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.72, metalness: 0.2 })
    );
    roofCap.position.y = h - 1.1;
    group.add(roofCap);

    const penthouse = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.46, 2.2, d * 0.46),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.65, metalness: 0.25 })
    );
    penthouse.position.set(w * 0.12, h - 0.1, -d * 0.1);
    group.add(penthouse);

    // 4. Rooftop aviation obstruction beacon (red)
    const beaconMast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.18, 2.2, 8),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.7 })
    );
    beaconMast.position.set(-w * 0.28, h + 0.6, d * 0.25);
    group.add(beaconMast);

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 10, 10),
      new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xf43f5e,
        emissiveIntensity: 1.4,
        roughness: 0.2,
      })
    );
    beacon.position.set(-w * 0.28, h + 1.8, d * 0.25);
    group.add(beacon);

    // Safety buffer wireframe box
    const bufGeo = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(w + safetyBufferM * 2, h + safetyBufferM, d + safetyBufferM * 2)
    );
    const bufferMesh = new THREE.LineSegments(
      bufGeo,
      new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.42 })
    );
    bufferMesh.position.y = (h + safetyBufferM) * 0.5;
    group.add(bufferMesh);
    return { group, bufferMesh };
  }

  if (obs.kind === 'tower') {
    const r = Math.max(1.8, obs.radiusM * 0.55);
    // 1. Concrete foundation pad
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.35, r * 1.55, 2.0, 8),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.9, metalness: 0.05 })
    );
    pad.position.y = 1.0;
    group.add(pad);

    // 2. Lower tapered lattice/steel tower shaft
    const lowerH = h * 0.62;
    const lower = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.45, r * 0.95, lowerH, 6),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.45, metalness: 0.55 })
    );
    lower.position.y = 1.8 + lowerH * 0.5;
    group.add(lower);

    // 3. Upper white aviation mast section
    const upperH = h * 0.36;
    const upper = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.18, r * 0.44, upperH, 6),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.65 })
    );
    upper.position.y = 1.8 + lowerH + upperH * 0.5;
    group.add(upper);

    // 4. Microwave platform collar
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.15, r * 1.15, 0.8, 12),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.6 })
    );
    collar.position.y = h * 0.72;
    group.add(collar);

    // 5. Top red obstruction beacon
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 10, 10),
      new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xf43f5e,
        emissiveIntensity: 1.5,
        roughness: 0.2,
      })
    );
    beacon.position.y = h + 0.5;
    group.add(beacon);

    const bufGeo = new THREE.EdgesGeometry(
      new THREE.CylinderGeometry(obs.radiusM + safetyBufferM, obs.radiusM + safetyBufferM, h + safetyBufferM, 14)
    );
    const bufferMesh = new THREE.LineSegments(
      bufGeo,
      new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.42 })
    );
    bufferMesh.position.y = (h + safetyBufferM) * 0.5;
    group.add(bufferMesh);
    return { group, bufferMesh };
  }

  if (obs.kind === 'silo') {
    const r = obs.radiusM;
    // 1. Concrete foundation ring
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(r + 0.6, r + 0.9, 1.6, 20),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88, metalness: 0.08 })
    );
    ring.position.y = 0.8;
    group.add(ring);

    // 2. Brushed cylindrical tank
    const tankH = Math.max(4, h - 3.2);
    const tank = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, tankH, 22),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.32, metalness: 0.72 })
    );
    tank.position.y = 1.5 + tankH * 0.5;
    group.add(tank);

    // 3. Domed roof cap + hazard band
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(r + 0.14, r + 0.14, 1.8, 22),
      new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4, metalness: 0.35 })
    );
    band.position.y = h - 3.8;
    group.add(band);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(r * 0.96, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.65 })
    );
    dome.position.y = 1.5 + tankH;
    group.add(dome);

    const bufGeo = new THREE.EdgesGeometry(
      new THREE.CylinderGeometry(r + safetyBufferM, r + safetyBufferM, h + safetyBufferM, 16)
    );
    const bufferMesh = new THREE.LineSegments(
      bufGeo,
      new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.42 })
    );
    bufferMesh.position.y = (h + safetyBufferM) * 0.5;
    group.add(bufferMesh);
    return { group, bufferMesh };
  }

  // ridge_spire: multi-part stepped rocky crag
  const r = obs.radiusM;
  const rockBase = new THREE.Mesh(
    new THREE.ConeGeometry(r * 1.1, h * 0.78, 7),
    new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.92, metalness: 0.04, flatShading: true })
  );
  rockBase.position.y = h * 0.39;
  group.add(rockBase);

  const rockPeak = new THREE.Mesh(
    new THREE.ConeGeometry(r * 0.62, h * 0.65, 6),
    new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.85, metalness: 0.06, flatShading: true })
  );
  rockPeak.position.set(r * 0.18, h * 0.68, -r * 0.12);
  group.add(rockPeak);

  const shoulder = new THREE.Mesh(
    new THREE.DodecahedronGeometry(r * 0.55, 0),
    new THREE.MeshStandardMaterial({ color: 0x44403c, roughness: 0.95, metalness: 0.03, flatShading: true })
  );
  shoulder.position.set(-r * 0.36, h * 0.25, r * 0.22);
  group.add(shoulder);

  const bufGeo = new THREE.EdgesGeometry(
    new THREE.CylinderGeometry(r + safetyBufferM, r + safetyBufferM, h + safetyBufferM, 12)
  );
  const bufferMesh = new THREE.LineSegments(
    bufGeo,
    new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.38 })
  );
  bufferMesh.position.y = (h + safetyBufferM) * 0.5;
  group.add(bufferMesh);
  return { group, bufferMesh };
}

export const TerrainReplay3DPanel: React.FC<TerrainReplay3DPanelProps> = ({
  report,
  phase: controlledPhase,
  onPhaseChange,
}) => {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);

  const [internalPhase, setInternalPhase] = useState<'verified' | 'baseline'>('verified');
  const activePhaseKey = controlledPhase ?? internalPhase;
  const setPhaseKey = (next: 'verified' | 'baseline') => {
    if (onPhaseChange) onPhaseChange(next);
    else setInternalPhase(next);
  };

  const [cameraMode, setCameraMode] = useState<TerrainCamera3DMode>('orbit');
  const [playing, setPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);
  const [showBuffers, setShowBuffers] = useState<boolean>(true);
  const [showBaselinePath, setShowBaselinePath] = useState<boolean>(true);
  const [showLidarBeam, setShowLidarBeam] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [currentTimeS, setCurrentTimeS] = useState<number>(8.5);

  const durationS = useMemo(() => {
    const samples = report?.verified?.samples ?? [];
    if (samples.length === 0) return 18;
    return Math.max(1, samples[samples.length - 1].t);
  }, [report]);

  const activeSamples = useMemo(() => {
    if (!report) return [];
    return activePhaseKey === 'baseline' ? report.baseline.samples : report.verified.samples;
  }, [report, activePhaseKey]);

  const bounds = useMemo(() => computeTerrain3DBounds(report), [report]);

  const activeSample = useMemo(
    () => interpolateTerrainSample(activeSamples, currentTimeS),
    [activeSamples, currentTimeS]
  );

  // Reset scrub position to ~52% (over mid-corridor hills/buildings) when report changes
  useEffect(() => {
    const startT = Number((durationS * 0.52).toFixed(2));
    setPlaying(false);
    setCurrentTimeS(startT);
    stateRef.current.timeS = startT;
    engineHooksRef.current?.setTimeAndRender(startT);
  }, [report, durationS]);

  // Keyboard shortcut 'H' toggles Zen Mode dock collapse
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return; // keep browser shortcuts (Ctrl+H history)
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const stateRef = useRef({
    report,
    activePhaseKey,
    bounds,
    durationS,
    cameraMode,
    playing,
    speed,
    showBuffers,
    showBaselinePath,
    showLidarBeam,
    timeS: currentTimeS,
    camTransitionActive: true,
    lastHudSyncMs: 0,
  });

  stateRef.current.report = report;
  stateRef.current.activePhaseKey = activePhaseKey;
  stateRef.current.bounds = bounds;
  stateRef.current.durationS = durationS;
  stateRef.current.cameraMode = cameraMode;
  stateRef.current.playing = playing;
  stateRef.current.speed = speed;
  stateRef.current.showBuffers = showBuffers;
  stateRef.current.showBaselinePath = showBaselinePath;
  stateRef.current.showLidarBeam = showLidarBeam;

  const engineHooksRef = useRef<{
    rebuildSceneData: () => void;
    triggerCameraPreset: (mode: TerrainCamera3DMode) => void;
    syncVisibility: () => void;
    setTimeAndRender: (t: number) => void;
    requestRender: () => void;
  } | null>(null);

  // Mount Three.js WebGLRenderer ONCE
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(320, container.clientWidth || 920);
    const height = Math.max(320, container.clientHeight || 540);

    const scene = new THREE.Scene();
    const skyBgHex = 0x0a1322;
    scene.background = new THREE.Color(skyBgHex);
    scene.fog = new THREE.FogExp2(skyBgHex, 0.0014);

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 1100);
    camera.position.set(95, 72, 102);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: isSoftwareGl,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Warm/cool 3-point aviation daylight lighting rig
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.15);
    keyLight.position.set(85, 125, 65);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -120;
      keyLight.shadow.camera.right = 120;
      keyLight.shadow.camera.top = 120;
      keyLight.shadow.camera.bottom = -120;
      keyLight.shadow.camera.near = 15;
      keyLight.shadow.camera.far = 340;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
    rimLight.position.set(-85, 55, -75);
    scene.add(rimLight);

    // Extended dark outer sea/horizon plane so terrain never floats in a void
    const horizonGeo = new THREE.PlaneGeometry(1400, 1400, 1, 1);
    const horizonMat = new THREE.MeshStandardMaterial({
      color: 0x0c192a,
      roughness: 0.95,
      metalness: 0.05,
    });
    const horizonMesh = new THREE.Mesh(horizonGeo, horizonMat);
    horizonMesh.rotation.x = -Math.PI / 2;
    horizonMesh.position.y = -4.5;
    scene.add(horizonMesh);

    const facadeTex = createBuildingFacadeTexture(renderer.capabilities.getMaxAnisotropy());

    // Dynamic scene groups
    const terrainGroup = new THREE.Group();
    const obstaclesGroup = new THREE.Group();
    const pathsGroup = new THREE.Group();
    const craftRoot = new THREE.Group();
    scene.add(terrainGroup, obstaclesGroup, pathsGroup, craftRoot);

    let bufferMeshes: THREE.LineSegments[] = [];
    let baselinePathObj: THREE.Object3D | null = null;
    let craftAssembly: Airframe3DAssembly | null = null;

    // AGL Laser Altimeter vertical beam + ground-spot ring
    const lidarPositions = new Float32Array(6);
    const lidarGeo = new THREE.BufferGeometry();
    lidarGeo.setAttribute('position', new THREE.BufferAttribute(lidarPositions, 3));
    const lidarMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.92,
    });
    const lidarBeam = new THREE.Line(lidarGeo, lidarMat);
    lidarBeam.frustumCulled = false;
    scene.add(lidarBeam);

    const lidarSpotGeo = new THREE.RingGeometry(0.9, 2.2, 24);
    const lidarSpotMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const lidarSpot = new THREE.Mesh(lidarSpotGeo, lidarSpotMat);
    lidarSpot.rotation.x = -Math.PI / 2;
    scene.add(lidarSpot);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 16;
    controls.maxDistance = 360;

    // Separate handles: timer ids and animation-frame ids come from different pools
    let frameId = 0;
    let timerId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let lastTickTimeMs = performance.now();

    function afterDraw(cb: () => void) {
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (gl && typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) return;
            const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
            if (status === gl.UNSIGNALED) {
              timerId = window.setTimeout(poll, 5);
            } else {
              if (sync) gl.deleteSync(sync);
              timerId = window.setTimeout(cb, 80);
            }
          };
          timerId = window.setTimeout(poll, 5);
          return;
        }
      } catch {
        // fallback below
      }
      timerId = window.setTimeout(cb, 80);
    }

    function updateAircraftForTime(tSec: number, dtSec: number) {
      const st = stateRef.current;
      const rep = st.report;
      if (!rep || !craftAssembly) {
        craftRoot.visible = false;
        lidarBeam.visible = false;
        lidarSpot.visible = false;
        return;
      }

      const samples = st.activePhaseKey === 'baseline' ? rep.baseline.samples : rep.verified.samples;
      const sample = interpolateTerrainSample(samples, tSec);
      if (!sample) {
        craftRoot.visible = false;
        return;
      }

      craftRoot.visible = true;
      const craftScene = terrainNedMslToScene3D(sample.n, sample.e, sample.altMsl, rep.baseMslM);
      const groundY = sample.groundMsl - rep.baseMslM;

      craftRoot.position.set(craftScene.x, craftScene.y, craftScene.z);

      // Apply yaw, pitch, roll in aerospace YXZ order
      const yawRad = (-sample.yaw * Math.PI) / 180;
      const pitchRad = (sample.pitch * Math.PI) / 180;
      const rollRad = (-sample.roll * Math.PI) / 180;
      craftRoot.rotation.set(pitchRad, yawRad, rollRad, 'YXZ');

      // Spin rotors gently
      const spinStep = dtSec * (st.playing ? 26 : 6);
      craftAssembly.rotors.forEach((rotor, idx) => {
        rotor.rotation.y += idx % 2 === 0 ? spinStep : -spinStep;
      });

      // Update AGL LiDAR laser beam & ground contact spot
      const beamColor =
        sample.hazardLevel === 'BREACH'
          ? 0xf43f5e
          : sample.hazardLevel === 'CAUTION'
            ? 0xf59e0b
            : 0x22d3ee;
      lidarMat.color.setHex(beamColor);
      lidarSpotMat.color.setHex(beamColor);

      lidarPositions[0] = craftScene.x;
      lidarPositions[1] = craftScene.y;
      lidarPositions[2] = craftScene.z;
      lidarPositions[3] = craftScene.x;
      lidarPositions[4] = groundY + 0.15;
      lidarPositions[5] = craftScene.z;
      lidarGeo.attributes.position.needsUpdate = true;

      lidarSpot.position.set(craftScene.x, groundY + 0.25, craftScene.z);
      lidarBeam.visible = st.showLidarBeam;
      lidarSpot.visible = st.showLidarBeam;
    }

    function rebuildSceneData() {
      // Dispose previous dynamic children
      disposeObjectTree(terrainGroup);
      terrainGroup.clear();
      disposeObjectTree(obstaclesGroup);
      obstaclesGroup.clear();
      disposeObjectTree(pathsGroup);
      pathsGroup.clear();
      disposeObjectTree(craftRoot);
      craftRoot.clear();
      bufferMeshes = [];
      baselinePathObj = null;
      craftAssembly = null;

      const rep = stateRef.current.report;
      if (!rep) {
        requestRender();
        return;
      }

      const { grid, baseMslM, obstacles, waypoints, baseline, verified } = rep;
      const n = grid.gridN;
      const span = grid.spanM;
      const segs = n - 1;

      // Position outer horizon cleanly below lowest DEM trough
      const horizonY = Math.min(-8, grid.minMslM - baseMslM - 2.5);
      horizonMesh.position.y = horizonY;

      // 1. Vertex-colored DEM Terrain Mesh with feathered outer border & proper sRGB->Linear colors
      const demGeo = new THREE.PlaneGeometry(span, span, segs, segs);
      demGeo.rotateX(-Math.PI / 2);
      const posAttr = demGeo.attributes.position;
      const colors = new Float32Array(posAttr.count * 3);
      const elevRange = Math.max(1, grid.maxMslM - grid.minMslM);

      // PlaneGeometry after rotateX(-PI/2): row 0 = -Z (North = +half), row segs = +Z (South = -half)
      // Our grid row=0 is South (-half), row=n-1 is North (+half)
      for (let vz = 0; vz < n; vz++) {
        const gridRow = n - 1 - vz;
        for (let vx = 0; vx < n; vx++) {
          const idx = vz * n + vx;
          const elevMsl = grid.elevationsMsl[gridRow * n + vx] ?? baseMslM;
          const rawRelY = elevMsl - baseMslM;
          const edgeDist = Math.min(vx, vz, segs - vx, segs - vz);
          const edgeWeight = edgeDist === 0 ? 0 : edgeDist === 1 ? 0.52 : edgeDist === 2 ? 0.86 : 1;
          const relY = horizonY + (rawRelY - horizonY) * edgeWeight;
          posAttr.setY(idx, relY);

          const normH = (elevMsl - grid.minMslM) / elevRange;
          const [r, g, b] = elevationToHypsometricRgb(normH);
          _tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace);
          if (edgeWeight < 1) {
            _tmpColor.lerp(_horizonColor, 1 - edgeWeight);
          }
          colors[idx * 3] = _tmpColor.r;
          colors[idx * 3 + 1] = _tmpColor.g;
          colors[idx * 3 + 2] = _tmpColor.b;
        }
      }
      demGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      demGeo.computeVertexNormals();

      const demMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.04,
        envMapIntensity: 0.25,
        flatShading: false,
      });
      const demMesh = new THREE.Mesh(demGeo, demMat);
      demMesh.receiveShadow = true;
      terrainGroup.add(demMesh);

      // Subtle topographic wireframe overlay offset slightly above DEM surface
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
        transparent: true,
        opacity: 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const wireMesh = new THREE.Mesh(demGeo.clone(), wireMat);
      wireMesh.position.y = 0.08;
      terrainGroup.add(wireMesh);

      // 2. Composite 3D Obstacles (buildings, towers, silos, ridge spires) grounded on DEM
      for (const obs of obstacles) {
        const built = buildCompositeObstacleGroup(obs, facadeTex, rep.safetyBufferM);
        const basePos = terrainNedMslToScene3D(obs.northM, obs.eastM, obs.baseMslM, baseMslM);
        built.group.position.set(basePos.x, basePos.y - 0.35, basePos.z);
        built.bufferMesh.visible = stateRef.current.showBuffers;
        bufferMeshes.push(built.bufferMesh);
        obstaclesGroup.add(built.group);
      }

      // 3. Waypoint vertical markers
      for (const wp of waypoints) {
        const gPos = terrainNedMslToScene3D(wp.northM, wp.eastM, wp.groundMslM, baseMslM);
        const topY = wp.targetAglM;
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.18, 0.18, topY, 8),
          new THREE.MeshStandardMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 })
        );
        pole.position.set(gPos.x, gPos.y + topY * 0.5, gPos.z);
        pathsGroup.add(pole);

        const beacon = new THREE.Mesh(
          new THREE.OctahedronGeometry(1.1, 0),
          new THREE.MeshStandardMaterial({
            color: wp.seq === 0 ? 0x10b981 : 0x38bdf8,
            emissive: wp.seq === 0 ? 0x10b981 : 0x0284c7,
            emissiveIntensity: 0.7,
            roughness: 0.25,
          })
        );
        beacon.position.set(gPos.x, gPos.y + topY, gPos.z);
        pathsGroup.add(beacon);
      }

      // 4. Verified Terrain-Following Flight Tube (glowing emerald-cyan)
      if (verified.samples.length >= 2) {
        const pts = verified.samples.map((s) => {
          const p = terrainNedMslToScene3D(s.n, s.e, s.altMsl, baseMslM);
          return new THREE.Vector3(p.x, p.y, p.z);
        });
        const curve = new THREE.CatmullRomCurve3(pts);
        const tubeGeo = new THREE.TubeGeometry(curve, 120, 0.52, 8, false);
        const tubeMat = new THREE.MeshStandardMaterial({
          color: 0x10b981,
          emissive: 0x059669,
          emissiveIntensity: 0.65,
          roughness: 0.28,
          metalness: 0.2,
        });
        pathsGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
      }

      // 5. Baseline Constant-MSL Flight Path (crimson warning tube)
      if (baseline.samples.length >= 2) {
        const pts = baseline.samples.map((s) => {
          const p = terrainNedMslToScene3D(s.n, s.e, s.altMsl, baseMslM);
          return new THREE.Vector3(p.x, p.y, p.z);
        });
        const curve = new THREE.CatmullRomCurve3(pts);
        const baseGeo = new THREE.TubeGeometry(curve, 110, 0.36, 6, false);
        const baseMat = new THREE.MeshStandardMaterial({
          color: 0xf43f5e,
          emissive: 0xbe123c,
          emissiveIntensity: 0.55,
          transparent: true,
          opacity: 0.72,
          roughness: 0.4,
        });
        const baseMesh = new THREE.Mesh(baseGeo, baseMat);
        baseMesh.visible = stateRef.current.showBaselinePath;
        baselinePathObj = baseMesh;
        pathsGroup.add(baseMesh);
      }

      // 6. Composite 3D Airframe (scaled slightly for terrain-scale readability)
      craftAssembly = buildAirframe3DModel(rep.airframeType);
      craftAssembly.root.scale.setScalar(2.4);
      craftRoot.add(craftAssembly.root);

      updateAircraftForTime(stateRef.current.timeS, 0);

      // Snap camera cleanly on new dataset
      const samples = stateRef.current.activePhaseKey === 'baseline' ? rep.baseline.samples : rep.verified.samples;
      const sample = interpolateTerrainSample(samples, stateRef.current.timeS);
      const pose = computeTerrainCameraPose(
        stateRef.current.cameraMode,
        sample,
        stateRef.current.bounds,
        rep
      );
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      controls.target.set(pose.target.x, pose.target.y, pose.target.z);
      controls.update();
      stateRef.current.camTransitionActive = false;

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }
      // Clear any pending software-GL frame lock and draw the newly built DEM scene immediately
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      renderBusy = false;
      renderDirty = false;
      renderer.render(scene, camera);
      requestRender();
    }

    function syncVisibility() {
      for (const b of bufferMeshes) {
        b.visible = stateRef.current.showBuffers;
      }
      if (baselinePathObj) {
        baselinePathObj.visible = stateRef.current.showBaselinePath;
      }
      lidarBeam.visible = stateRef.current.showLidarBeam && craftRoot.visible;
      lidarSpot.visible = stateRef.current.showLidarBeam && craftRoot.visible;
      requestRender();
    }

    function stepFrame() {
      if (disposed) return;
      renderDirty = false;
      const nowMs = performance.now();
      const dtSec = Math.min(0.1, Math.max(0.001, (nowMs - lastTickTimeMs) / 1000));
      lastTickTimeMs = nowMs;

      const st = stateRef.current;

      if (st.playing && st.report) {
        st.timeS += dtSec * st.speed;
        if (st.timeS > st.durationS) {
          st.timeS = 0;
        }
        if (nowMs - st.lastHudSyncMs > 75) {
          st.lastHudSyncMs = nowMs;
          setCurrentTimeS(Number(st.timeS.toFixed(2)));
        }
      }

      updateAircraftForTime(st.timeS, dtSec);

      // Smooth damped camera transitions (or active chase tracking)
      if (st.camTransitionActive || (st.cameraMode === 'chase' && st.playing)) {
        const samples =
          st.report
            ? st.activePhaseKey === 'baseline'
              ? st.report.baseline.samples
              : st.report.verified.samples
            : [];
        const sample = interpolateTerrainSample(samples, st.timeS);
        const pose = computeTerrainCameraPose(st.cameraMode, sample, st.bounds, st.report);
        _camGoalPos.set(pose.position.x, pose.position.y, pose.position.z);
        _camGoalTarget.set(pose.target.x, pose.target.y, pose.target.z);

        const lambda = st.cameraMode === 'chase' ? 6.5 : 8.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, lambda, dtSec);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, lambda, dtSec);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, lambda, dtSec);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, lambda, dtSec);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, lambda, dtSec);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, lambda, dtSec);

        if (
          st.cameraMode !== 'chase' &&
          camera.position.distanceTo(_camGoalPos) < 0.35 &&
          controls.target.distanceTo(_camGoalTarget) < 0.35
        ) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          st.camTransitionActive = false;
        } else {
          renderDirty = true;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      const finish = () => {
        if (disposed) return;
        renderBusy = false;
        if (stateRef.current.playing || stateRef.current.camTransitionActive || renderDirty) {
          requestRender();
        }
      };
      if (isSoftwareGl) afterDraw(finish);
      else finish();
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(stepFrame);
    }

    controls.addEventListener('start', () => {
      stateRef.current.camTransitionActive = false;
    });
    controls.addEventListener('change', () => {
      requestRender();
    });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        const h = Math.max(300, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    engineHooksRef.current = {
      rebuildSceneData,
      triggerCameraPreset: (mode) => {
        stateRef.current.cameraMode = mode;
        stateRef.current.camTransitionActive = true;
        requestRender();
      },
      syncVisibility,
      setTimeAndRender: (t) => {
        stateRef.current.timeS = t;
        updateAircraftForTime(t, 0.016);
        requestRender();
      },
      requestRender,
    };

    rebuildSceneData();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      resizeObserver.disconnect();
      controls.dispose();
      disposeObjectTree(terrainGroup);
      disposeObjectTree(obstaclesGroup);
      disposeObjectTree(pathsGroup);
      disposeObjectTree(craftRoot);
      horizonGeo.dispose();
      horizonMat.dispose();
      lidarGeo.dispose();
      lidarMat.dispose();
      lidarSpotGeo.dispose();
      lidarSpotMat.dispose();
      facadeTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineHooksRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineHooksRef.current?.rebuildSceneData();
  }, [report]);

  useEffect(() => {
    engineHooksRef.current?.syncVisibility();
  }, [showBuffers, showBaselinePath, showLidarBeam]);

  useEffect(() => {
    engineHooksRef.current?.setTimeAndRender(currentTimeS);
  }, [activePhaseKey]);

  useEffect(() => {
    if (playing) {
      engineHooksRef.current?.requestRender();
    }
  }, [playing, speed]);

  const handleSelectCamera = (mode: TerrainCamera3DMode) => {
    setCameraMode(mode);
    engineHooksRef.current?.triggerCameraPreset(mode);
  };

  const handleScrub = (nextT: number) => {
    setCurrentTimeS(nextT);
    stateRef.current.timeS = nextT;
    engineHooksRef.current?.setTimeAndRender(nextT);
  };

  const handleReset = () => {
    setPlaying(false);
    handleScrub(0);
    handleSelectCamera('orbit');
  };

  const hazardTone =
    activeSample?.hazardLevel === 'BREACH'
      ? 'text-rose-400'
      : activeSample?.hazardLevel === 'CAUTION'
        ? 'text-amber-300'
        : 'text-emerald-400';

  return (
    <div
      data-testid="aeroverify-terrain-3d-panel"
      className="relative w-full h-[540px] sm:h-[580px] rounded-lg border border-ink-200 dark:border-ink-800 bg-ink-950 overflow-hidden select-none"
    >
      {/* Isolated WebGL Canvas Mount */}
      <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

      {/* Minimal Top-Left Spec & Live AGL/MSL Telemetry Strip (solid dark surface, zero backdrop-blur) */}
      <div className="absolute top-3 left-3 z-10 pointer-events-none flex flex-col gap-1.5 max-w-[calc(100%-24px)]">
        <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-3 py-1.5 rounded-md bg-ink-950/90 border border-ink-800 text-[12px] font-mono text-ink-200">
          <span className="inline-flex items-center gap-1.5 font-semibold text-brand-300">
            <Mountain className="w-3.5 h-3.5" />
            <span>{report ? report.presetName : t('3D terrain & obstacle map')}</span>
          </span>
          {report && (
            <>
              <span className="text-ink-600">·</span>
              <span className={activePhaseKey === 'verified' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                {activePhaseKey === 'verified' ? t('AGL terrain following') : t('Raw fixed MSL')}
              </span>
              <span className="text-ink-600">·</span>
              <span className="tabular-nums text-ink-300">
                {report.obstacles.length} {t('3D obstacle')}
              </span>
            </>
          )}
        </div>

        {activeSample && (
          <div
            data-testid="aeroverify-terrain-3d-hud"
            className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1 rounded-md bg-ink-950/88 border border-ink-800/90 text-[12px] font-mono tabular-nums text-ink-300"
          >
            <span className={hazardTone}>
              AGL {activeSample.altAgl.toFixed(1)} m
            </span>
            <span className="text-ink-600">|</span>
            <span>MSL {activeSample.altMsl.toFixed(1)} m</span>
            <span className="text-ink-600">|</span>
            <span>{t('Ground')} {activeSample.groundMsl.toFixed(1)} m</span>
            <span className="text-ink-600">|</span>
            <span className={activeSample.nearestObstacleDistM < (report?.safetyBufferM ?? 7.5) ? 'text-rose-400 font-semibold' : 'text-brand-300'}>
              {t('Obstacle')} {activeSample.nearestObstacleDistM.toFixed(1)} m
            </span>
            <span className="text-ink-600">|</span>
            <span>t={activeSample.t.toFixed(1)}s</span>
          </div>
        )}
      </div>

      {/* Empty-state overlay if report is loading */}
      {!report && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
          <div className="px-4 py-2.5 rounded-md bg-ink-950/90 border border-ink-800 text-xs font-mono text-ink-300">
            {t('Preparing the 3D terrain DEM & obstacle scene…')}
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock (Zero Side-Panel Occlusion) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[min(880px,calc(100%-24px))] flex flex-col items-center">
        <button
          type="button"
          data-testid="aeroverify-terrain-3d-dock-toggle"
          onClick={() => setDockCollapsed((prev) => !prev)}
          className="mb-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-t-md bg-ink-950/92 border border-b-0 border-ink-700/90 text-[12px] font-mono text-ink-300 hover:text-white cursor-pointer"
        >
          {dockCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          <span>{dockCollapsed ? t('Show controls (H)') : t('Hide controls (H)')}</span>
        </button>

        {!dockCollapsed && (
          <div className="w-full px-3 py-2 rounded-lg bg-ink-950/94 border border-ink-700/90 space-y-2">
            {/* Row 1: Play/Pause, Scrubber, Speed, Phase Toggle */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="aeroverify-terrain-3d-play"
                onClick={() => setPlaying((p) => !p)}
                disabled={!report}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-brand-600 hover:bg-brand-500 text-white text-[12px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{playing ? t('Pause') : t('Play')}</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                title={t('Rewind and reset the camera')}
                className="p-1.5 rounded border border-ink-700 bg-ink-900 text-ink-300 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <input
                type="range"
                aria-label={t('3D terrain flight timeline')}
                min={0}
                max={durationS}
                step={0.1}
                value={Math.min(durationS, currentTimeS)}
                onChange={(e) => handleScrub(Number(e.target.value))}
                className="flex-1 min-w-[120px] accent-brand-500 cursor-pointer"
              />

              <span className="font-mono text-[12px] tabular-nums text-ink-300 whitespace-nowrap">
                {currentTimeS.toFixed(1)}s / {durationS.toFixed(1)}s
              </span>

              <div className="inline-flex items-center rounded border border-ink-700 bg-ink-900 p-0.5 text-[12px] font-mono">
                {[0.5, 1, 2].map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setSpeed(sp)}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      speed === sp ? 'bg-brand-600 text-white font-semibold' : 'text-ink-400 hover:text-ink-200'
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            {/* Row 2: Phase Switcher, Camera Presets, Layer Toggles */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-ink-800 text-[12px]">
              <div className="inline-flex items-center gap-1 p-0.5 rounded bg-ink-900 border border-ink-800">
                <button
                  type="button"
                  data-testid="aeroverify-terrain-phase-verified"
                  onClick={() => setPhaseKey('verified')}
                  className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                    activePhaseKey === 'verified'
                      ? 'bg-emerald-600 text-white'
                      : 'text-ink-400 hover:text-ink-200'
                  }`}
                >
                  {t('AGL terrain following')}
                </button>
                <button
                  type="button"
                  data-testid="aeroverify-terrain-phase-baseline"
                  onClick={() => setPhaseKey('baseline')}
                  className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                    activePhaseKey === 'baseline'
                      ? 'bg-rose-600 text-white'
                      : 'text-ink-400 hover:text-ink-200'
                  }`}
                >
                  {t('Raw fixed MSL')}
                </button>
              </div>

              <div className="inline-flex items-center gap-1">
                <Camera className="w-3.5 h-3.5 text-ink-500 mr-0.5" />
                {(
                  [
                    { id: 'orbit', label: t('3/4 terrain') },
                    { id: 'chase', label: t('Chase') },
                    { id: 'ridge', label: t('Ridge/obstacle') },
                    { id: 'top', label: t('Top') },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`aeroverify-terrain-cam-${c.id}`}
                    onClick={() => handleSelectCamera(c.id)}
                    className={`px-2 py-0.5 rounded font-mono text-[12px] border cursor-pointer ${
                      cameraMode === c.id
                        ? 'border-brand-500 bg-brand-950/70 text-brand-200'
                        : 'border-ink-800 bg-ink-900 text-ink-400 hover:text-ink-200'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowLidarBeam((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[12px] border cursor-pointer ${
                    showLidarBeam
                      ? 'border-brand-600 bg-brand-950/60 text-brand-200'
                      : 'border-ink-800 bg-ink-900 text-ink-500'
                  }`}
                >
                  <Radar className="w-3 h-3" />
                  <span>LiDAR AGL</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBuffers((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[12px] border cursor-pointer ${
                    showBuffers
                      ? 'border-amber-600 bg-amber-950/50 text-amber-200'
                      : 'border-ink-800 bg-ink-900 text-ink-500'
                  }`}
                >
                  <Shield className="w-3 h-3" />
                  <span>Tampon</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBaselinePath((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[12px] border cursor-pointer ${
                    showBaselinePath
                      ? 'border-rose-600 bg-rose-950/50 text-rose-200'
                      : 'border-ink-800 bg-ink-900 text-ink-500'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>Ham MSL</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
