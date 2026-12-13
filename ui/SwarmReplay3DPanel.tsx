import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  GitBranch,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Users,
} from 'lucide-react';
import type { SwarmPhaseResult, SwarmVerificationReport } from './aeroVerify';
import {
  buildAirframe3DModel,
  createAirfieldGroundTexture,
  createContactShadowTexture,
  type Airframe3DAssembly,
} from './airframe3dModels';
import { nedToScene3D } from './flight3dMath';
import {
  computeSwarm3DBounds,
  computeSwarmCameraPose,
  computeSwarmInstantSnapshot,
  type SwarmCamera3DMode,
} from './swarm3dMath';
import { t } from './i18n';

interface SwarmReplay3DPanelProps {
  report: SwarmVerificationReport | null;
  phase?: 'deconflicted' | 'baseline';
  onPhaseChange?: (next: 'deconflicted' | 'baseline') => void;
  compact?: boolean;
  externalTimeS?: number;
  onTimeChange?: (t: number) => void;
}

// Pre-allocated scratch vectors (zero per-frame GC allocation)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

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

interface SwarmVehicleRig {
  sysid: number;
  baseColorHex: number;
  assembly: Airframe3DAssembly;
  container: THREE.Group;
  idRingMat: THREE.MeshStandardMaterial;
  safetySphereGroup: THREE.Group;
  safetyShellMat: THREE.MeshStandardMaterial;
  safetyRingMat: THREE.LineBasicMaterial;
  dropLine: THREE.Line;
  dropLinePositions: Float32Array;
  shadowDisc: THREE.Mesh;
}

interface PairLinkRig {
  line: THREE.Line;
  positions: Float32Array;
  mat: THREE.LineBasicMaterial;
}

export const SwarmReplay3DPanel: React.FC<SwarmReplay3DPanelProps> = ({
  report,
  phase: controlledPhase,
  onPhaseChange,
  compact = false,
  externalTimeS,
  onTimeChange,
}) => {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);

  const [internalPhase, setInternalPhase] = useState<'deconflicted' | 'baseline'>('deconflicted');
  const activePhaseKey = controlledPhase ?? internalPhase;
  const setPhaseKey = (next: 'deconflicted' | 'baseline') => {
    if (onPhaseChange) onPhaseChange(next);
    else setInternalPhase(next);
  };

  const [cameraMode, setCameraMode] = useState<SwarmCamera3DMode>('orbit');
  const [playing, setPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);
  const [showSafetySpheres, setShowSafetySpheres] = useState<boolean>(true);
  const [showSeparationLinks, setShowSeparationLinks] = useState<boolean>(true);
  const [showAirspace, setShowAirspace] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [currentTimeS, setCurrentTimeS] = useState<number>(7.2);

  const activePhase: SwarmPhaseResult | null = useMemo(() => {
    if (!report) return null;
    return activePhaseKey === 'baseline' ? report.baseline : report.deconflicted;
  }, [report, activePhaseKey]);

  const durationS = useMemo(() => {
    return Math.max(1, activePhase?.durationS ?? 18);
  }, [activePhase]);

  const bounds = useMemo(() => computeSwarm3DBounds(report), [report]);

  // Jump to baseline peak conflict timestamp on new report so user immediately sees the key crossing moment
  useEffect(() => {
    if (!report) return;
    const peakT = report.baseline.conflicts[0]?.timeS ?? durationS * 0.48;
    const clamped = Number(Math.max(0, Math.min(durationS, peakT)).toFixed(2));
    setPlaying(false);
    setCurrentTimeS(clamped);
    stateRef.current.timeS = clamped;
  }, [report, durationS]);

  // Sync external scrubber if embedded inside SwarmCoordinationPanel
  useEffect(() => {
    if (typeof externalTimeS === 'number' && Math.abs(externalTimeS - stateRef.current.timeS) > 0.05) {
      setCurrentTimeS(externalTimeS);
      stateRef.current.timeS = externalTimeS;
      engineHooksRef.current?.setTimeAndRender(externalTimeS);
    }
  }, [externalTimeS]);

  // Keyboard shortcut 'H' to toggle dock collapse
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
    activePhase,
    activePhaseKey,
    durationS,
    bounds,
    cameraMode,
    playing,
    speed,
    showSafetySpheres,
    showSeparationLinks,
    showAirspace,
    timeS: currentTimeS,
    camTransitionActive: false,
    lastHudSyncMs: 0,
    onTimeChange,
  });

  stateRef.current.report = report;
  stateRef.current.activePhase = activePhase;
  stateRef.current.activePhaseKey = activePhaseKey;
  stateRef.current.durationS = durationS;
  stateRef.current.bounds = bounds;
  stateRef.current.cameraMode = cameraMode;
  stateRef.current.playing = playing;
  stateRef.current.speed = speed;
  stateRef.current.showSafetySpheres = showSafetySpheres;
  stateRef.current.showSeparationLinks = showSeparationLinks;
  stateRef.current.showAirspace = showAirspace;
  stateRef.current.onTimeChange = onTimeChange;

  const engineHooksRef = useRef<{
    rebuildSwarmScene: () => void;
    triggerCameraPreset: (mode: SwarmCamera3DMode) => void;
    syncVisibility: () => void;
    setTimeAndRender: (t: number) => void;
    requestRender: () => void;
  } | null>(null);

  // Mount WebGLRenderer & Three.js scene ONCE
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(320, container.clientWidth || 860);
    const height = Math.max(300, container.clientHeight || (compact ? 420 : 580));

    const scene = new THREE.Scene();
    const skyBgHex = 0x09101f;
    scene.background = new THREE.Color(skyBgHex);
    scene.fog = new THREE.FogExp2(skyBgHex, 0.0032);

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 950);
    camera.position.set(48, 36, 54);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // Mandatory studio environment map on every device
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Warm/Cool 3-point aviation lighting rig
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    keyLight.position.set(60, 92, 48);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -85;
      keyLight.shadow.camera.right = 85;
      keyLight.shadow.camera.top = 85;
      keyLight.shadow.camera.bottom = -85;
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 250;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.78);
    rimLight.position.set(-65, 45, -55);
    scene.add(rimLight);

    // Extended procedural airfield ground
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const groundTex = createAirfieldGroundTexture(maxAniso);
    const groundGeo = new THREE.PlaneGeometry(580, 580, 1, 1);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: groundTex,
      roughness: 0.88,
      metalness: 0.05,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI * 0.5;
    ground.receiveShadow = !isSoftwareGl;
    scene.add(ground);

    // Central Origin Marker Ring (y = +0.03 to avoid Z-fighting)
    const originRingGeo = new THREE.RingGeometry(1.8, 2.3, 32);
    const originRingMat = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      roughness: 0.45,
      metalness: 0.2,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const originRing = new THREE.Mesh(originRingGeo, originRingMat);
    originRing.rotation.x = -Math.PI * 0.5;
    originRing.position.y = 0.03;
    scene.add(originRing);

    const shadowTex = createContactShadowTexture();
    const sharedShadowGeo = new THREE.CircleGeometry(2.3, 20);
    const sharedSafetySphereGeo = new THREE.SphereGeometry(1, 20, 14);
    const sharedSafetyRingGeo = new THREE.BufferGeometry();
    {
      const pts: THREE.Vector3[] = [];
      const segs = 40;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
      }
      sharedSafetyRingGeo.setFromPoints(pts);
    }

    // Dynamic scene groups
    const tracksGroup = new THREE.Group();
    const airspaceGroup = new THREE.Group();
    const vehiclesGroup = new THREE.Group();
    const linksGroup = new THREE.Group();
    scene.add(tracksGroup, airspaceGroup, vehiclesGroup, linksGroup);

    let vehicleRigs: SwarmVehicleRig[] = [];
    let pairLinkRigs: PairLinkRig[] = [];

    const clearDynamicSwarmObjects = () => {
      for (const rig of vehicleRigs) {
        rig.assembly.dispose();
        rig.idRingMat.dispose();
        rig.safetyShellMat.dispose();
        rig.safetyRingMat.dispose();
        (rig.dropLine.geometry as THREE.BufferGeometry).dispose();
        (rig.dropLine.material as THREE.Material).dispose();
        (rig.shadowDisc.material as THREE.Material).dispose();
      }
      vehicleRigs = [];
      while (vehiclesGroup.children.length > 0) {
        vehiclesGroup.remove(vehiclesGroup.children[0]);
      }

      for (const link of pairLinkRigs) {
        (link.line.geometry as THREE.BufferGeometry).dispose();
        link.mat.dispose();
      }
      pairLinkRigs = [];
      while (linksGroup.children.length > 0) {
        linksGroup.remove(linksGroup.children[0]);
      }

      disposeObjectTree(tracksGroup);
      while (tracksGroup.children.length > 0) {
        tracksGroup.remove(tracksGroup.children[0]);
      }

      disposeObjectTree(airspaceGroup);
      while (airspaceGroup.children.length > 0) {
        airspaceGroup.remove(airspaceGroup.children[0]);
      }
    };

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 10;
    controls.maxDistance = 300;
    controls.target.set(0, 14, 0);

    // Software WebGL safe pacing + on-demand coalesced rendering
    // Separate handles: timer ids and animation-frame ids come from different pools
    let frameId = 0;
    let timerId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let lastTickMs = performance.now();

    function afterDraw(cb: () => void) {
      if (disposed) return;
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
        gl.flush();
        let polls = 0;
        const poll = () => {
          if (disposed) return;
          polls += 1;
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED && polls < 30) {
            timerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timerId = window.setTimeout(cb, 60);
          }
        };
        timerId = window.setTimeout(poll, 5);
      } catch {
        timerId = window.setTimeout(cb, 60);
      }
    }

    const updateSwarmPoseAtTime = (t: number, dtSec: number) => {
      const st = stateRef.current;
      if (!st.report || !st.activePhase) return;

      const snap = computeSwarmInstantSnapshot(st.activePhase, t, st.report.minSeparationM);
      const halfSep = Math.max(1.5, st.report.minSeparationM * 0.5);

      for (const rig of vehicleRigs) {
        const vState = snap.vehicles.find((v) => v.sysid === rig.sysid);
        if (!vState) {
          rig.container.visible = false;
          rig.dropLine.visible = false;
          rig.shadowDisc.visible = false;
          continue;
        }
        rig.container.visible = true;
        rig.dropLine.visible = true;
        rig.shadowDisc.visible = true;

        rig.container.position.set(vState.position.x, vState.position.y, vState.position.z);
        const yawRad = (-vState.sample.yawDeg * Math.PI) / 180;
        rig.assembly.root.rotation.set(0, yawRad, 0, 'YXZ');

        // Spin rotors during playback or gently at rest
        const spin = st.playing ? dtSec * 36 : 0.14;
        for (let r = 0; r < rig.assembly.rotors.length; r++) {
          const dir = r % 2 === 0 ? 1 : -1;
          rig.assembly.rotors[r].rotation.y += spin * dir;
        }

        // Safety separation sphere radius = minSeparationM / 2 (spheres touch at exact minSeparationM!)
        rig.safetySphereGroup.visible = st.showSafetySpheres;
        rig.safetySphereGroup.scale.setScalar(halfSep);

        const sphereHex = vState.inBreach ? 0xf43f5e : rig.baseColorHex;
        rig.safetyShellMat.color.setHex(sphereHex);
        rig.safetyShellMat.opacity = vState.inBreach ? 0.24 : 0.09;
        rig.safetyRingMat.color.setHex(sphereHex);
        rig.safetyRingMat.opacity = vState.inBreach ? 0.92 : 0.45;

        // Vertical drop-line to airfield floor
        rig.dropLinePositions[0] = vState.position.x;
        rig.dropLinePositions[1] = vState.position.y;
        rig.dropLinePositions[2] = vState.position.z;
        rig.dropLinePositions[3] = vState.position.x;
        rig.dropLinePositions[4] = 0.06;
        rig.dropLinePositions[5] = vState.position.z;
        (rig.dropLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

        // Ground contact shadow disc
        rig.shadowDisc.position.set(vState.position.x, 0.04, vState.position.z);
        const sScale = Math.max(0.45, Math.min(1.4, 1.35 - vState.position.y * 0.02));
        rig.shadowDisc.scale.setScalar(sScale);
      }

      // Pairwise 3D separation vector lines
      for (let i = 0; i < pairLinkRigs.length; i++) {
        const linkRig = pairLinkRigs[i];
        const link = snap.links[i];
        if (!link || !st.showSeparationLinks) {
          linkRig.line.visible = false;
          continue;
        }
        // Always show breaches, warnings, and closest pair; show all others softly if <= 6 pairs
        const showThis =
          link.status === 'BREACH' ||
          link.status === 'WARNING' ||
          i === 0 ||
          snap.links.length <= 6;
        linkRig.line.visible = showThis;
        if (!showThis) continue;

        linkRig.positions[0] = link.posA.x;
        linkRig.positions[1] = link.posA.y;
        linkRig.positions[2] = link.posA.z;
        linkRig.positions[3] = link.posB.x;
        linkRig.positions[4] = link.posB.y;
        linkRig.positions[5] = link.posB.z;
        (linkRig.line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

        if (link.status === 'BREACH') {
          linkRig.mat.color.setHex(0xfb7185);
          linkRig.mat.opacity = 0.96;
        } else if (link.status === 'WARNING') {
          linkRig.mat.color.setHex(0xf59e0b);
          linkRig.mat.opacity = 0.85;
        } else {
          linkRig.mat.color.setHex(i === 0 ? 0x38bdf8 : 0x64748b);
          linkRig.mat.opacity = i === 0 ? 0.72 : 0.28;
        }
      }
    };

    const rebuildSwarmScene = () => {
      clearDynamicSwarmObjects();
      const st = stateRef.current;
      if (!st.report || !st.activePhase) {
        requestRender();
        return;
      }

      // 1. Airspace: Translucent Cylindrical Geofence + Crimson 3D NFZ Cylinders
      const gfR = Math.max(24, st.report.geofenceRadiusM || 55);
      const rawGfH = Math.max(22, st.report.geofenceMaxAltM || 36);
      const gfH = Math.min(rawGfH, Math.max(44, st.bounds.maxAltM + 12));

      const gfWallGeo = new THREE.CylinderGeometry(gfR, gfR, gfH, 48, 1, true);
      const gfWallMat = new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.05,
        roughness: 0.4,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const gfWall = new THREE.Mesh(gfWallGeo, gfWallMat);
      gfWall.position.y = gfH * 0.5;
      airspaceGroup.add(gfWall);

      const gfRingPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        gfRingPts.push(new THREE.Vector3(Math.cos(a) * gfR, 0, Math.sin(a) * gfR));
      }
      const gfRingGeo = new THREE.BufferGeometry().setFromPoints(gfRingPts);
      const gfRingMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 });
      const gfBottom = new THREE.Line(gfRingGeo, gfRingMat);
      gfBottom.position.y = 0.12;
      const gfTop = new THREE.Line(gfRingGeo.clone(), gfRingMat.clone());
      gfTop.position.y = gfH;
      airspaceGroup.add(gfBottom, gfTop);

      for (const nfz of st.report.noFlyZones) {
        const p = nedToScene3D(nfz.centerNorthM, nfz.centerEastM, 0);
        const nfzGeo = new THREE.CylinderGeometry(nfz.radiusM, nfz.radiusM, gfH, 28, 1, false);
        const nfzMat = new THREE.MeshStandardMaterial({
          color: 0xf43f5e,
          emissive: 0xbe123c,
          emissiveIntensity: 0.32,
          transparent: true,
          opacity: 0.2,
          roughness: 0.35,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const nfzMesh = new THREE.Mesh(nfzGeo, nfzMat);
        nfzMesh.position.set(p.x, gfH * 0.5, p.z);
        airspaceGroup.add(nfzMesh);

        const nfzRingPts: THREE.Vector3[] = [];
        for (let i = 0; i <= 32; i++) {
          const a = (i / 32) * Math.PI * 2;
          nfzRingPts.push(new THREE.Vector3(Math.cos(a) * nfz.radiusM, 0, Math.sin(a) * nfz.radiusM));
        }
        const nfzRingGeo = new THREE.BufferGeometry().setFromPoints(nfzRingPts);
        const nfzRingMat = new THREE.LineBasicMaterial({ color: 0xfb7185, transparent: true, opacity: 0.85 });
        const nfzTopRing = new THREE.Line(nfzRingGeo, nfzRingMat);
        nfzTopRing.position.set(p.x, gfH + 0.08, p.z);
        airspaceGroup.add(nfzTopRing);
      }

      // Recorded conflict hotspot rings in baseline phase
      for (const c of st.activePhase.conflicts) {
        const cp = nedToScene3D(c.midpointNorthM, c.midpointEastM, c.midpointAltM);
        const hotGeo = new THREE.TorusGeometry(Math.max(2.2, st.report.minSeparationM * 0.35), 0.14, 10, 28);
        const hotMat = new THREE.MeshStandardMaterial({
          color: 0xf43f5e,
          emissive: 0xf43f5e,
          emissiveIntensity: 0.9,
          transparent: true,
          opacity: 0.72,
          roughness: 0.3,
        });
        const hotRing = new THREE.Mesh(hotGeo, hotMat);
        hotRing.position.set(cp.x, cp.y, cp.z);
        hotRing.rotation.x = Math.PI * 0.5;
        tracksGroup.add(hotRing);
      }

      // 2. Per-UAV 3D Trajectories + Multi-Part Procedural 3D Airframe Models + Safety Spheres
      for (const v of st.activePhase.vehicles) {
        const colorHex = new THREE.Color(v.color).getHex();

        // 3D Flight Path Tube
        const pts: THREE.Vector3[] = [];
        for (const s of v.samples) {
          const p = nedToScene3D(s.n, s.e, s.alt);
          const vec = new THREE.Vector3(p.x, p.y, p.z);
          if (pts.length === 0 || pts[pts.length - 1].distanceTo(vec) > 0.25) {
            pts.push(vec);
          }
        }
        if (pts.length >= 2) {
          const curve = new THREE.CatmullRomCurve3(pts);
          const segs = Math.min(140, Math.max(24, pts.length * 2));
          const tubeGeo = new THREE.TubeGeometry(curve, segs, 0.18, 6, false);
          const tubeMat = new THREE.MeshStandardMaterial({
            color: colorHex,
            emissive: colorHex,
            emissiveIntensity: 0.28,
            roughness: 0.35,
            transparent: true,
            opacity: 0.78,
          });
          tracksGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
        }

        // Ground start pad dot
        const sp = nedToScene3D(v.startPos.northM, v.startPos.eastM, 0);
        const startPadGeo = new THREE.RingGeometry(0.7, 1.15, 20);
        const startPadMat = new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.4,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const startPad = new THREE.Mesh(startPadGeo, startPadMat);
        startPad.rotation.x = -Math.PI * 0.5;
        startPad.position.set(sp.x, 0.05, sp.z);
        tracksGroup.add(startPad);

        // Multi-part procedural 3D Airframe
        const containerGroup = new THREE.Group();
        const assembly = buildAirframe3DModel(v.airframeType);
        assembly.root.scale.setScalar(1.45);
        containerGroup.add(assembly.root);

        // Color-coded callsign halo ring around the UAV
        const idRingGeo = new THREE.TorusGeometry(1.45, 0.08, 8, 24);
        const idRingMat = new THREE.MeshStandardMaterial({
          color: colorHex,
          emissive: colorHex,
          emissiveIntensity: 0.75,
          roughness: 0.25,
        });
        const idRing = new THREE.Mesh(idRingGeo, idRingMat);
        idRing.rotation.x = Math.PI * 0.5;
        containerGroup.add(idRing);

        // Translucent 3D Safety Separation Sphere (radius = minSeparationM / 2)
        const safetySphereGroup = new THREE.Group();
        const safetyShellMat = new THREE.MeshStandardMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.1,
          roughness: 0.3,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const safetyShell = new THREE.Mesh(sharedSafetySphereGeo, safetyShellMat);
        safetyShell.renderOrder = 3;
        safetySphereGroup.add(safetyShell);

        const safetyRingMat = new THREE.LineBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.48,
        });
        const eqRing = new THREE.Line(sharedSafetyRingGeo, safetyRingMat);
        const merRing = new THREE.Line(sharedSafetyRingGeo, safetyRingMat);
        merRing.rotation.x = Math.PI * 0.5;
        safetySphereGroup.add(eqRing, merRing);
        containerGroup.add(safetySphereGroup);

        vehiclesGroup.add(containerGroup);

        // Vertical altitude drop-line to ground
        const dropLinePositions = new Float32Array(6);
        const dropLineGeo = new THREE.BufferGeometry();
        dropLineGeo.setAttribute('position', new THREE.BufferAttribute(dropLinePositions, 3));
        const dropLineMat = new THREE.LineBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.42,
        });
        const dropLine = new THREE.Line(dropLineGeo, dropLineMat);
        dropLine.frustumCulled = false;
        vehiclesGroup.add(dropLine);

        // Contact shadow disc
        const shadowMat = new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        });
        const shadowDisc = new THREE.Mesh(sharedShadowGeo, shadowMat);
        shadowDisc.rotation.x = -Math.PI * 0.5;
        shadowDisc.position.y = 0.04;
        vehiclesGroup.add(shadowDisc);

        vehicleRigs.push({
          sysid: v.sysid,
          baseColorHex: colorHex,
          assembly,
          container: containerGroup,
          idRingMat,
          safetySphereGroup,
          safetyShellMat,
          safetyRingMat,
          dropLine,
          dropLinePositions,
          shadowDisc,
        });
      }

      // 3. Allocate pairwise 3D separation lines (N*(N-1)/2)
      const n = st.activePhase.vehicles.length;
      const pairCount = (n * (n - 1)) / 2;
      for (let i = 0; i < pairCount; i++) {
        const positions = new Float32Array(6);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const mat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.7,
        });
        const line = new THREE.Line(geo, mat);
        line.frustumCulled = false;
        linksGroup.add(line);
        pairLinkRigs.push({ line, positions, mat });
      }

      airspaceGroup.visible = st.showAirspace;
      updateSwarmPoseAtTime(st.timeS, 0);
      applyCameraPresetImmediate(st.cameraMode);
      controls.update();
      renderer.render(scene, camera);
      requestRender();
    };

    const applyCameraPresetImmediate = (mode: SwarmCamera3DMode) => {
      const st = stateRef.current;
      const snap = computeSwarmInstantSnapshot(
        st.activePhase,
        st.timeS,
        st.report?.minSeparationM ?? 8
      );
      const fallbackHot = st.report?.baseline.conflicts[0]
        ? {
            northM: st.report.baseline.conflicts[0].midpointNorthM,
            eastM: st.report.baseline.conflicts[0].midpointEastM,
            altM: st.report.baseline.conflicts[0].midpointAltM,
          }
        : null;
      const pose = computeSwarmCameraPose(mode, snap, st.bounds, fallbackHot);
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      controls.target.set(pose.target.x, pose.target.y, pose.target.z);
      controls.update();
      st.camTransitionActive = false;
    };

    const stepFrame = () => {
      if (disposed) return;
      renderDirty = false;
      const now = performance.now();
      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastTickMs) / 1000));
      lastTickMs = now;
      const st = stateRef.current;

      if (st.playing && st.activePhase) {
        let nextT = st.timeS + dtSec * st.speed * 1.8;
        if (nextT > st.durationS) nextT = 0;
        st.timeS = nextT;
        updateSwarmPoseAtTime(nextT, dtSec);

        if (now - st.lastHudSyncMs >= 100) {
          st.lastHudSyncMs = now;
          setCurrentTimeS(Number(nextT.toFixed(2)));
          st.onTimeChange?.(Number(nextT.toFixed(2)));
        }
      }

      if (st.camTransitionActive) {
        const snap = computeSwarmInstantSnapshot(
          st.activePhase,
          st.timeS,
          st.report?.minSeparationM ?? 8
        );
        const fallbackHot = st.report?.baseline.conflicts[0]
          ? {
              northM: st.report.baseline.conflicts[0].midpointNorthM,
              eastM: st.report.baseline.conflicts[0].midpointEastM,
              altM: st.report.baseline.conflicts[0].midpointAltM,
            }
          : null;
        const pose = computeSwarmCameraPose(st.cameraMode, snap, st.bounds, fallbackHot);
        _camGoalPos.set(pose.position.x, pose.position.y, pose.position.z);
        _camGoalTarget.set(pose.target.x, pose.target.y, pose.target.z);

        const dampAlpha = 1 - Math.exp(-6.5 * dtSec);
        camera.position.lerp(_camGoalPos, dampAlpha);
        controls.target.lerp(_camGoalTarget, dampAlpha);
        if (
          camera.position.distanceTo(_camGoalPos) < 0.2 &&
          controls.target.distanceTo(_camGoalTarget) < 0.2
        ) {
          st.camTransitionActive = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      const continueLoop = st.playing || st.camTransitionActive;
      const finishDraw = () => {
        renderBusy = false;
        if (disposed) return;
        if (continueLoop || renderDirty) {
          requestRender();
        }
      };

      if (isSoftwareGl) {
        afterDraw(finishDraw);
      } else {
        finishDraw();
      }
    };

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame(stepFrame);
    }

    const onControlsChange = () => requestRender();
    const onControlsStart = () => {
      stateRef.current.camTransitionActive = false;
    };
    controls.addEventListener('change', onControlsChange);
    controls.addEventListener('start', onControlsStart);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || disposed) return;
      const w = Math.max(300, Math.floor(entry.contentRect.width));
      const h = Math.max(280, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    engineHooksRef.current = {
      rebuildSwarmScene,
      triggerCameraPreset: (mode) => {
        stateRef.current.cameraMode = mode;
        if (isSoftwareGl) {
          applyCameraPresetImmediate(mode);
          renderer.render(scene, camera);
          requestRender();
        } else {
          stateRef.current.camTransitionActive = true;
          requestRender();
        }
      },
      syncVisibility: () => {
        airspaceGroup.visible = stateRef.current.showAirspace;
        updateSwarmPoseAtTime(stateRef.current.timeS, 0);
        requestRender();
      },
      setTimeAndRender: (t) => {
        stateRef.current.timeS = t;
        updateSwarmPoseAtTime(t, 0);
        requestRender();
      },
      requestRender,
    };

    rebuildSwarmScene();
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timerId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', onControlsChange);
      controls.removeEventListener('start', onControlsStart);
      controls.dispose();
      clearDynamicSwarmObjects();
      sharedShadowGeo.dispose();
      sharedSafetySphereGeo.dispose();
      sharedSafetyRingGeo.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      groundTex.dispose();
      originRingGeo.dispose();
      originRingMat.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineHooksRef.current = null;
    };
  }, [compact]);

  // Rebuild 3D swarm when report or phase (baseline vs deconflicted) changes
  useEffect(() => {
    engineHooksRef.current?.rebuildSwarmScene();
  }, [report, activePhaseKey]);

  // Sync layer toggles without rebuilding WebGL
  useEffect(() => {
    engineHooksRef.current?.syncVisibility();
  }, [showSafetySpheres, showSeparationLinks, showAirspace]);

  // Trigger render loop when playing toggles
  useEffect(() => {
    engineHooksRef.current?.requestRender();
  }, [playing, speed]);

  const liveSnapshot = useMemo(
    () => computeSwarmInstantSnapshot(activePhase, currentTimeS, report?.minSeparationM ?? 8),
    [activePhase, currentTimeS, report?.minSeparationM]
  );

  const handleCameraPreset = (mode: SwarmCamera3DMode) => {
    setCameraMode(mode);
    engineHooksRef.current?.triggerCameraPreset(mode);
  };

  const handleScrub = (val: number) => {
    setPlaying(false);
    setCurrentTimeS(val);
    onTimeChange?.(val);
    engineHooksRef.current?.setTimeAndRender(val);
  };

  return (
    <div
      data-testid="aeroverify-swarm3d-viewport"
      data-phase={activePhaseKey}
      data-vehicles={activePhase?.vehicles.length ?? 0}
      data-breaches={liveSnapshot.activeBreachCount}
      className={`relative w-full ${
        compact ? 'h-[430px]' : 'h-[calc(100vh-195px)] min-h-[540px]'
      } rounded-xl overflow-hidden border border-ink-200 dark:border-ink-800 bg-ink-950 select-none`}
    >
      {/* Dedicated WebGL Mount Container */}
      <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

      {/* Minimal Top-Left Swarm 3D Telemetry HUD (solid surface, zero backdrop-blur) */}
      <div className="absolute top-3 left-3 z-10 pointer-events-none flex flex-col gap-1.5 max-w-[368px]">
        <div className="px-3 py-2 rounded-lg bg-ink-950/92 border border-ink-700/80 text-ink-100 space-y-1.5">
          <div className="flex items-center justify-between gap-2.5 text-[12px] font-mono">
            <span className="inline-flex items-center gap-1.5 font-semibold text-brand-300 min-w-0">
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {report ? report.presetLabel : t('3D swarm airspace')}
              </span>
              {report && (
                <span className="shrink-0 text-ink-400">· {report.vehicleCount} {t('Drone')}</span>
              )}
            </span>
            <span
              data-testid="aeroverify-swarm3d-status"
              className={`font-semibold shrink-0 ${
                liveSnapshot.activeBreachCount > 0
                  ? 'text-rose-400'
                  : 'text-emerald-400'
              }`}
            >
              {liveSnapshot.activeBreachCount > 0
                ? t('✖ {0} violations', { 0: liveSnapshot.activeBreachCount })
                : t('● Safe')}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11.5px] font-mono tabular-nums text-ink-300">
            <div>
              <span className="text-ink-500">T </span>
              {currentTimeS.toFixed(1)}s / {durationS.toFixed(0)}s
            </div>
            <div>
              <span className="text-ink-500">HEDEF </span>
              ≥ {(report?.minSeparationM ?? 8).toFixed(1)}m
            </div>
            {liveSnapshot.closestPair && (
              <>
                <div className="col-span-2 pt-0.5 border-t border-ink-800/90 flex items-center justify-between gap-2">
                  <span className="text-ink-400 truncate">
                    {t('Closest:')} {liveSnapshot.closestPair.pairId}
                  </span>
                  <span
                    data-testid="aeroverify-swarm3d-closest-dist"
                    className={`font-bold whitespace-nowrap ${
                      liveSnapshot.closestPair.status === 'BREACH'
                        ? 'text-rose-400'
                        : liveSnapshot.closestPair.status === 'WARNING'
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    {liveSnapshot.closestPair.dist3DM.toFixed(1)}m (ΔZ {liveSnapshot.closestPair.verticalM.toFixed(1)}m)
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Per-UAV Live Altitude Strip */}
          {liveSnapshot.vehicles.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-1 border-t border-ink-800/80 text-[12px] font-mono">
              {liveSnapshot.vehicles.map((v) => (
                <span key={v.sysid} className="inline-flex items-center gap-1 text-ink-300">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: v.inBreach ? '#f43f5e' : v.color }}
                  />
                  <span>
                    {v.callsign} {Math.round(v.sample.alt)}m
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Unified Bottom Control Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(94%,880px)] flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          aria-expanded={!dockCollapsed}
          aria-label={dockCollapsed ? t('Show 3D swarm controls') : t('Hide 3D swarm controls')}
          className="mb-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-t-md bg-ink-950/92 border border-b-0 border-ink-700/80 text-[11.5px] font-mono text-ink-300 hover:text-white cursor-pointer"
        >
          {dockCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          <span>{dockCollapsed ? t('Show controls (H)') : t('Hide controls (H)')}</span>
        </button>

        {!dockCollapsed && (
          <div className="w-full px-3 py-2.5 rounded-xl bg-ink-950/94 border border-ink-700/80 text-ink-100 space-y-2 shadow-xl">
            {/* Row 1: Playback & Timeline Scrubber */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="aeroverify-swarm3d-play"
                onClick={() => setPlaying((p) => !p)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-brand-600 hover:bg-brand-500 text-white cursor-pointer shrink-0"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{playing ? t('Pause') : t('Play')}</span>
              </button>
              <button
                type="button"
                aria-label={t('Rewind the swarm')}
                onClick={() => handleScrub(0)}
                className="p-1.5 rounded-md border border-ink-700 bg-ink-900 hover:bg-ink-800 text-ink-300 cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <input
                type="range"
                aria-label={t('3D swarm flight time')}
                min={0}
                max={durationS}
                step={0.1}
                value={currentTimeS}
                onChange={(e) => handleScrub(Number(e.target.value))}
                className="flex-1 accent-brand-500 cursor-pointer"
              />

              <span className="font-mono tabular-nums text-[12px] text-ink-300 whitespace-nowrap">
                {currentTimeS.toFixed(1)}s / {durationS.toFixed(0)}s
              </span>

              <div className="hidden sm:inline-flex items-center rounded-md border border-ink-700 bg-ink-900 p-0.5 text-[11.5px] font-mono shrink-0">
                {[0.5, 1, 2].map((mult) => (
                  <button
                    key={mult}
                    type="button"
                    onClick={() => setSpeed(mult)}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      speed === mult ? 'bg-brand-600 text-white' : 'text-ink-400 hover:text-white'
                    }`}
                  >
                    {mult}×
                  </button>
                ))}
              </div>
            </div>

            {/* Row 2: Phase Switcher + Camera Presets + 3D Overlays */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-ink-800/90 text-[12px]">
              {/* Phase toggle: Deconflicted vs Baseline */}
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  data-testid="aeroverify-swarm3d-phase-deconflicted"
                  onClick={() => setPhaseKey('deconflicted')}
                  className={`px-2 py-1 rounded-md font-mono cursor-pointer transition-colors ${
                    activePhaseKey === 'deconflicted'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-ink-900 text-ink-300 border border-ink-700 hover:bg-ink-800'
                  }`}
                >
                  {t('Verified (')}{report?.deconflicted.breachCount ?? 0})
                </button>
                <button
                  type="button"
                  data-testid="aeroverify-swarm3d-phase-baseline"
                  onClick={() => setPhaseKey('baseline')}
                  className={`px-2 py-1 rounded-md font-mono cursor-pointer transition-colors ${
                    activePhaseKey === 'baseline'
                      ? 'bg-rose-600 text-white'
                      : 'bg-ink-900 text-ink-300 border border-ink-700 hover:bg-ink-800'
                  }`}
                >
                  {t('Baseline (')}{report?.baseline.breachCount ?? 0})
                </button>
              </div>

              {/* Camera presets */}
              <div className="inline-flex items-center gap-1">
                <Camera className="w-3.5 h-3.5 text-ink-400 mr-0.5 shrink-0" />
                {(
                  [
                    { id: 'orbit', label: t('Free 3D') },
                    { id: 'conflict', label: t('Conflict focus') },
                    { id: 'top', label: t('Top') },
                  ] as const
                ).map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    data-testid={`aeroverify-swarm3d-cam-${cam.id}`}
                    onClick={() => handleCameraPreset(cam.id)}
                    className={`px-2 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                      cameraMode === cam.id
                        ? 'bg-brand-600 text-white'
                        : 'bg-ink-900 text-ink-300 border border-ink-700 hover:bg-ink-800'
                    }`}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>

              {/* Layer visibility toggles */}
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowSafetySpheres((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border cursor-pointer ${
                    showSafetySpheres
                      ? 'border-brand-500/70 bg-brand-950/70 text-brand-200'
                      : 'border-ink-700 bg-ink-900 text-ink-400'
                  }`}
                >
                  <Shield className="w-3 h-3" />
                  <span>{t('Sphere')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSeparationLinks((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border cursor-pointer ${
                    showSeparationLinks
                      ? 'border-amber-500/70 bg-amber-950/60 text-amber-200'
                      : 'border-ink-700 bg-ink-900 text-ink-400'
                  }`}
                >
                  <GitBranch className="w-3 h-3" />
                  <span>{t('Vector')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAirspace((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border cursor-pointer ${
                    showAirspace
                      ? 'border-sky-500/70 bg-sky-950/60 text-sky-200'
                      : 'border-ink-700 bg-ink-900 text-ink-400'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>NFZ</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
