import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  Pause,
  Play,
  RotateCcw,
  Shield,
} from 'lucide-react';
import {
  AIRFRAME_CATALOG,
  MISSION_PLAN_PRESETS,
  type AeroClosedLoopReport,
  type AeroMissionGeometry,
  type AirframeType,
} from './aeroVerify';
import {
  buildAirframe3DModel,
  createAirfieldGroundTexture,
  createContactShadowTexture,
  type Airframe3DAssembly,
} from './airframe3dModels';
import {
  computeAirspace3DBounds,
  computeCameraPresetPose,
  formatTelemetry3DHud,
  interpolateTelemetrySample,
  nedToScene3D,
  type Camera3DMode,
} from './flight3dMath';
import { t } from './i18n';

interface FlightReplay3DPanelProps {
  report: AeroClosedLoopReport | null;
  airframeType: AirframeType;
  scenarioId: string;
  customMission?: AeroMissionGeometry | null;
}

// Reusable scratch math objects (zero per-frame GC allocation)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _craftPos = new THREE.Vector3();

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

export const FlightReplay3DPanel: React.FC<FlightReplay3DPanelProps> = ({
  report,
  airframeType,
  scenarioId,
  customMission,
}) => {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);

  // Interactive UI controls state
  const [cameraMode, setCameraMode] = useState<Camera3DMode>('orbit');
  const [playing, setPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);
  const [showBaseline, setShowBaseline] = useState<boolean>(true);
  const [showAirspace, setShowAirspace] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [currentTimeS, setCurrentTimeS] = useState<number>(0);

  const convergedTelemetry = useMemo(
    () => report?.bestRun?.telemetry ?? [],
    [report]
  );
  const baselineTelemetry = useMemo(
    () => report?.baselineTelemetry ?? [],
    [report]
  );

  const durationS = useMemo(() => {
    if (convergedTelemetry.length === 0) return 10;
    return Math.max(0.5, convergedTelemetry[convergedTelemetry.length - 1].t);
  }, [convergedTelemetry]);

  // Resolve mission geometry (custom mission -> report.mission -> mission_geofence_rtl default -> null)
  const activeMission: AeroMissionGeometry | null = useMemo(() => {
    if (customMission) return customMission;
    if (report?.mission) return report.mission;
    if (report?.bestRun?.mission) return report.bestRun.mission;
    if (scenarioId === 'mission_geofence_rtl') {
      return MISSION_PLAN_PRESETS.scan_nfz.plan;
    }
    return null;
  }, [customMission, report, scenarioId]);

  const bounds = useMemo(
    () => computeAirspace3DBounds(baselineTelemetry, convergedTelemetry, activeMission),
    [baselineTelemetry, convergedTelemetry, activeMission]
  );

  // Default to ~55% through the flight on new reports so the craft is mid-air in an informative pose
  useEffect(() => {
    const startT = Number((durationS * 0.55).toFixed(2));
    setPlaying(false);
    setCurrentTimeS(startT);
    stateRef.current.timeS = startT;
    engineHooksRef.current?.setTimeAndRender(startT);
  }, [report, durationS]);

  // Keyboard shortcut 'H' to toggle dock collapse (Zen Mode)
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

  // Mutable ref bridge so WebGL renderer mounts ONCE and reacts cleanly to React state
  const stateRef = useRef({
    convergedTelemetry,
    baselineTelemetry,
    durationS,
    activeMission,
    bounds,
    airframeType,
    cameraMode,
    playing,
    speed,
    showBaseline,
    showAirspace,
    timeS: currentTimeS,
    camTransitionActive: true,
    lastHudSyncMs: 0,
  });

  stateRef.current.convergedTelemetry = convergedTelemetry;
  stateRef.current.baselineTelemetry = baselineTelemetry;
  stateRef.current.durationS = durationS;
  stateRef.current.activeMission = activeMission;
  stateRef.current.bounds = bounds;
  stateRef.current.airframeType = airframeType;
  stateRef.current.cameraMode = cameraMode;
  stateRef.current.playing = playing;
  stateRef.current.speed = speed;
  stateRef.current.showBaseline = showBaseline;
  stateRef.current.showAirspace = showAirspace;

  // Exposed imperative hooks from the mounted Three.js engine
  const engineHooksRef = useRef<{
    rebuildData: () => void;
    rebuildAirframe: () => void;
    triggerCameraPreset: (mode: Camera3DMode) => void;
    syncVisibility: () => void;
    setTimeAndRender: (t: number) => void;
    requestRender: () => void;
  } | null>(null);

  // Mount WebGLRenderer & Three.js scene ONCE
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(320, container.clientWidth || 900);
    const height = Math.max(320, container.clientHeight || 560);

    const scene = new THREE.Scene();
    const skyBgHex = 0x0b1221;
    scene.background = new THREE.Color(skyBgHex);
    scene.fog = new THREE.FogExp2(skyBgHex, 0.0036);

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.4, 900);
    camera.position.set(42, 34, 48);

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

    // Balanced warm/cool 3-point aviation lighting rig
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    keyLight.position.set(55, 85, 45);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -80;
      keyLight.shadow.camera.right = 80;
      keyLight.shadow.camera.top = 80;
      keyLight.shadow.camera.bottom = -80;
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 240;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.75);
    rimLight.position.set(-60, 42, -55);
    scene.add(rimLight);

    // Extended procedural airfield ground (disjoint horizon fade, zero boxed walls)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const groundTex = createAirfieldGroundTexture(maxAniso);
    const groundGeo = new THREE.PlaneGeometry(540, 540, 1, 1);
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

    // Grounded Home Helipad ring at origin (y = +0.03 to prevent Z-fighting)
    const homeGroup = new THREE.Group();
    const padOuterGeo = new THREE.RingGeometry(2.6, 3.1, 36);
    const padOuterMat = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      roughness: 0.45,
      metalness: 0.2,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const padOuter = new THREE.Mesh(padOuterGeo, padOuterMat);
    padOuter.rotation.x = -Math.PI * 0.5;
    padOuter.position.y = 0.03;
    homeGroup.add(padOuter);

    const padDiscGeo = new THREE.CircleGeometry(2.55, 36);
    const padDiscMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.82,
      metalness: 0.1,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const padDisc = new THREE.Mesh(padDiscGeo, padDiscMat);
    padDisc.rotation.x = -Math.PI * 0.5;
    padDisc.position.y = 0.025;
    homeGroup.add(padDisc);

    // North cardinal pointer beacon at -Z = 18m
    const northConeGeo = new THREE.ConeGeometry(0.9, 2.2, 4);
    northConeGeo.rotateX(-Math.PI * 0.5);
    const northConeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      roughness: 0.35,
    });
    const northMarker = new THREE.Mesh(northConeGeo, northConeMat);
    northMarker.position.set(0, 0.45, -10.5);
    homeGroup.add(northMarker);
    scene.add(homeGroup);

    // Soft radial contact shadow beneath active aircraft
    const shadowTex = createContactShadowTexture();
    const contactShadowGeo = new THREE.CircleGeometry(2.6, 24);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadow.rotation.x = -Math.PI * 0.5;
    contactShadow.position.y = 0.04;
    scene.add(contactShadow);

    // Dynamic vertical altitude drop-line from craft to ground projection
    const plumbPositions = new Float32Array([0, 0.05, 0, 0, 15, 0]);
    const plumbGeo = new THREE.BufferGeometry();
    plumbGeo.setAttribute('position', new THREE.BufferAttribute(plumbPositions, 3));
    const plumbMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.55,
    });
    const plumbLine = new THREE.Line(plumbGeo, plumbMat);
    scene.add(plumbLine);

    // Dynamic scene layers
    const convergedPathGroup = new THREE.Group();
    const baselinePathGroup = new THREE.Group();
    const airspaceGroup = new THREE.Group();
    const craftMountGroup = new THREE.Group();
    scene.add(convergedPathGroup, baselinePathGroup, airspaceGroup, craftMountGroup);

    // OrbitControls (damping off on software WebGL per threejs skill)
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 8;
    controls.maxDistance = 260;

    let activeAssembly: Airframe3DAssembly | null = null;
    let disposed = false;
    // Separate handles: a timer id and an animation-frame id come from different pools, and cancelling one with
    // the other's function could hit an unrelated callback that happens to share the number.
    let frameId = 0;
    let timerId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTickMs = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      let polls = 0;
      const poll = () => {
        if (disposed) return;
        polls += 1;
        const st = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (st === gl.UNSIGNALED && polls < 40) {
          timerId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timerId = window.setTimeout(cb, 80);
        }
      };
      timerId = window.setTimeout(poll, 5);
    }

    function updateCraftPose(dtSec: number) {
      const st = stateRef.current;
      const sample = interpolateTelemetrySample(st.convergedTelemetry, st.timeS);
      if (!sample) return;

      const p = nedToScene3D(sample.n, sample.e, sample.alt);
      _craftPos.set(p.x, p.y, p.z);
      craftMountGroup.position.copy(_craftPos);

      // Apply NED aerospace attitude (Yaw around +Y, Pitch around +X, Roll around -Z forward)
      const yawRad = (-sample.yaw * Math.PI) / 180;
      const pitchRad = (sample.pitch * Math.PI) / 180;
      const rollRad = (-sample.roll * Math.PI) / 180;
      craftMountGroup.rotation.order = 'YXZ';
      craftMountGroup.rotation.set(pitchRad, yawRad, rollRad);

      // Spin propellers/rotors continuously during flight
      if (activeAssembly) {
        const spinStep = (st.playing ? dtSec : 0.016) * 26;
        for (let i = 0; i < activeAssembly.rotors.length; i++) {
          activeAssembly.rotors[i].rotation.y += (i % 2 === 0 ? 1 : -1) * spinStep;
        }
      }

      // Ground contact shadow + vertical plumb-line
      contactShadow.position.set(p.x, 0.04, p.z);
      const altScale = Math.max(0.45, 1.35 - p.y * 0.018);
      contactShadow.scale.setScalar(altScale);
      contactShadowMat.opacity = Math.max(0.14, 0.52 - p.y * 0.012);

      const posAttr = plumbGeo.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, p.x, 0.05, p.z);
      posAttr.setXYZ(1, p.x, p.y, p.z);
      posAttr.needsUpdate = true;

      // Camera chase / smooth preset transitions
      if (st.cameraMode === 'chase') {
        const pose = computeCameraPresetPose('chase', sample, st.bounds);
        _camGoalPos.set(pose.position.x, pose.position.y, pose.position.z);
        _camGoalTarget.set(pose.target.x, pose.target.y, pose.target.z);
        const alpha = isSoftwareGl ? 0.45 : 1 - Math.exp(-5.5 * Math.max(0.016, dtSec));
        camera.position.lerp(_camGoalPos, alpha);
        controls.target.lerp(_camGoalTarget, alpha);
      } else if (st.camTransitionActive) {
        const pose = computeCameraPresetPose(st.cameraMode, sample, st.bounds);
        _camGoalPos.set(pose.position.x, pose.position.y, pose.position.z);
        _camGoalTarget.set(pose.target.x, pose.target.y, pose.target.z);
        if (isSoftwareGl) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          st.camTransitionActive = false;
        } else {
          const alpha = 1 - Math.exp(-7 * Math.max(0.016, dtSec));
          camera.position.lerp(_camGoalPos, alpha);
          controls.target.lerp(_camGoalTarget, alpha);
          if (
            camera.position.distanceTo(_camGoalPos) < 0.25 &&
            controls.target.distanceTo(_camGoalTarget) < 0.25
          ) {
            st.camTransitionActive = false;
          }
        }
      }
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dtSec = Math.min(0.4, Math.max(0.016, (now - lastTickMs) / 1000));
        lastTickMs = now;

        const st = stateRef.current;
        if (st.playing) {
          let nextT = st.timeS + dtSec * st.speed;
          if (nextT > st.durationS) nextT = 0;
          st.timeS = nextT;
          if (now - st.lastHudSyncMs > 90) {
            st.lastHudSyncMs = now;
            setCurrentTimeS(Number(nextT.toFixed(2)));
          }
        }

        updateCraftPose(dtSec);
        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          if (disposed) return;
          renderBusy = false;
          if (st.playing || st.camTransitionActive || renderDirty) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    // Cancel scripted camera transitions immediately when user drags/zooms OrbitControls
    const onControlStart = () => {
      stateRef.current.camTransitionActive = false;
    };
    const onControlChange = () => {
      if (!stateRef.current.playing) requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    function buildAirframe() {
      if (activeAssembly) {
        craftMountGroup.remove(activeAssembly.root);
        activeAssembly.dispose();
        activeAssembly = null;
      }
      activeAssembly = buildAirframe3DModel(stateRef.current.airframeType);
      craftMountGroup.add(activeAssembly.root);
      requestRender();
    }

    function buildTrajectoryAndAirspace() {
      disposeObjectTree(convergedPathGroup);
      convergedPathGroup.clear();
      disposeObjectTree(baselinePathGroup);
      baselinePathGroup.clear();
      disposeObjectTree(airspaceGroup);
      airspaceGroup.clear();

      const st = stateRef.current;

      // 1. Converged Verified 3D Trajectory Tube + Altitude Drop Curtain
      if (st.convergedTelemetry.length >= 2) {
        const pts: THREE.Vector3[] = [];
        const curtainVerts: number[] = [];
        const stride = Math.max(1, Math.floor(st.convergedTelemetry.length / 120));
        for (let i = 0; i < st.convergedTelemetry.length; i += stride) {
          const s = st.convergedTelemetry[i];
          const v = nedToScene3D(s.n, s.e, s.alt);
          pts.push(new THREE.Vector3(v.x, v.y, v.z));
          if (i % (stride * 4) === 0) {
            curtainVerts.push(v.x, 0.05, v.z, v.x, v.y, v.z);
          }
        }
        const lastS = st.convergedTelemetry[st.convergedTelemetry.length - 1];
        const lastV = nedToScene3D(lastS.n, lastS.e, lastS.alt);
        if (pts.length > 0 && pts[pts.length - 1].distanceTo(new THREE.Vector3(lastV.x, lastV.y, lastV.z)) > 0.1) {
          pts.push(new THREE.Vector3(lastV.x, lastV.y, lastV.z));
        }

        if (pts.length >= 2) {
          const curve = new THREE.CatmullRomCurve3(pts);
          const tubeGeo = new THREE.TubeGeometry(curve, Math.min(180, pts.length * 2), 0.24, 8, false);
          const tubeMat = new THREE.MeshStandardMaterial({
            color: 0x06b6d4,
            emissive: 0x0891b2,
            emissiveIntensity: 0.45,
            roughness: 0.3,
            metalness: 0.2,
          });
          convergedPathGroup.add(new THREE.Mesh(tubeGeo, tubeMat));

          // Ground shadow track polyline
          const groundPts = pts.map((p) => new THREE.Vector3(p.x, 0.08, p.z));
          const groundTrackGeo = new THREE.BufferGeometry().setFromPoints(groundPts);
          const groundTrackMat = new THREE.LineBasicMaterial({
            color: 0x06b6d4,
            transparent: true,
            opacity: 0.38,
          });
          convergedPathGroup.add(new THREE.Line(groundTrackGeo, groundTrackMat));
        }

        if (curtainVerts.length > 0) {
          const curtainGeo = new THREE.BufferGeometry();
          curtainGeo.setAttribute('position', new THREE.Float32BufferAttribute(curtainVerts, 3));
          const curtainMat = new THREE.LineBasicMaterial({
            color: 0x22d3ee,
            transparent: true,
            opacity: 0.2,
          });
          convergedPathGroup.add(new THREE.LineSegments(curtainGeo, curtainMat));
        }
      }

      // 2. Baseline (Fault / Unverified) Ghost Trajectory
      if (st.baselineTelemetry.length >= 2) {
        const bPts: THREE.Vector3[] = [];
        const stride = Math.max(1, Math.floor(st.baselineTelemetry.length / 100));
        for (let i = 0; i < st.baselineTelemetry.length; i += stride) {
          const s = st.baselineTelemetry[i];
          const v = nedToScene3D(s.n, s.e, s.alt);
          bPts.push(new THREE.Vector3(v.x, v.y, v.z));
        }
        if (bPts.length >= 2) {
          const bCurve = new THREE.CatmullRomCurve3(bPts);
          const bTubeGeo = new THREE.TubeGeometry(bCurve, Math.min(140, bPts.length * 2), 0.14, 6, false);
          const bTubeMat = new THREE.MeshStandardMaterial({
            color: 0xf43f5e,
            emissive: 0xbe123c,
            emissiveIntensity: 0.35,
            transparent: true,
            opacity: 0.65,
            roughness: 0.45,
          });
          baselinePathGroup.add(new THREE.Mesh(bTubeGeo, bTubeMat));
        }
      }

      // 3. Airspace Volumes: Cylindrical Geofence + Red NFZ Cylinders + 3D Waypoint Beacons
      const mission = st.activeMission;
      if (mission) {
        const fenceR = Math.max(12, mission.geofenceRadiusM || 46);
        const fenceH = Math.max(12, mission.geofenceMaxAltM || 26);

        // Translucent amber cylindrical geofence wall
        const fenceCylGeo = new THREE.CylinderGeometry(fenceR, fenceR, fenceH, 48, 1, true);
        const fenceCylMat = new THREE.MeshStandardMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: 0.08,
          roughness: 0.6,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const fenceCyl = new THREE.Mesh(fenceCylGeo, fenceCylMat);
        fenceCyl.position.y = fenceH * 0.5;
        fenceCyl.renderOrder = 1;
        airspaceGroup.add(fenceCyl);

        // Crisp top & bottom geofence perimeter rings
        const ringGeo = new THREE.TorusGeometry(fenceR, 0.14, 8, 64);
        const ringMat = new THREE.MeshStandardMaterial({
          color: 0xf59e0b,
          emissive: 0xd97706,
          emissiveIntensity: 0.5,
          roughness: 0.35,
        });
        const baseRing = new THREE.Mesh(ringGeo, ringMat);
        baseRing.rotation.x = Math.PI * 0.5;
        baseRing.position.y = 0.12;
        airspaceGroup.add(baseRing);

        const topRing = new THREE.Mesh(ringGeo, ringMat);
        topRing.rotation.x = Math.PI * 0.5;
        topRing.position.y = fenceH;
        airspaceGroup.add(topRing);

        // 3D No-Fly Zone (NFZ) Crimson Danger Cylinders
        for (const nfz of mission.noFlyZones) {
          const nfzPos = nedToScene3D(nfz.centerNorthM, nfz.centerEastM, 0);
          const nfzR = Math.max(2, nfz.radiusM);
          const nfzH = fenceH + 4;

          const nfzCylGeo = new THREE.CylinderGeometry(nfzR, nfzR, nfzH, 32, 1, false);
          const nfzCylMat = new THREE.MeshStandardMaterial({
            color: 0xef4444,
            emissive: 0x991b1b,
            emissiveIntensity: 0.35,
            transparent: true,
            opacity: 0.24,
            roughness: 0.4,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const nfzMesh = new THREE.Mesh(nfzCylGeo, nfzCylMat);
          nfzMesh.position.set(nfzPos.x, nfzH * 0.5, nfzPos.z);
          nfzMesh.renderOrder = 2;
          airspaceGroup.add(nfzMesh);

          const nfzRingGeo = new THREE.TorusGeometry(nfzR, 0.18, 8, 40);
          const nfzRingMat = new THREE.MeshStandardMaterial({
            color: 0xf43f5e,
            emissive: 0xe11d48,
            emissiveIntensity: 0.75,
            roughness: 0.25,
          });
          const nfzBase = new THREE.Mesh(nfzRingGeo, nfzRingMat);
          nfzBase.rotation.x = Math.PI * 0.5;
          nfzBase.position.set(nfzPos.x, 0.16, nfzPos.z);
          airspaceGroup.add(nfzBase);

          const nfzTop = new THREE.Mesh(nfzRingGeo, nfzRingMat);
          nfzTop.rotation.x = Math.PI * 0.5;
          nfzTop.position.set(nfzPos.x, nfzH, nfzPos.z);
          airspaceGroup.add(nfzTop);
        }

        // 3D Waypoint Pylons + Illuminated Beacons
        const wpBeaconGeo = new THREE.OctahedronGeometry(0.9, 0);
        const wpBeaconMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: 0.85,
          roughness: 0.2,
          metalness: 0.4,
        });
        const wpPylonMat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.45,
        });
        const wpRingGeo = new THREE.RingGeometry(0.95, 1.35, 24);
        const wpRingMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
        });

        for (const wp of mission.waypoints) {
          const wp3 = nedToScene3D(wp.northM, wp.eastM, wp.altM);
          const beacon = new THREE.Mesh(wpBeaconGeo, wpBeaconMat);
          beacon.position.set(wp3.x, wp3.y, wp3.z);
          airspaceGroup.add(beacon);

          const pylonGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(wp3.x, 0.06, wp3.z),
            new THREE.Vector3(wp3.x, wp3.y, wp3.z),
          ]);
          airspaceGroup.add(new THREE.Line(pylonGeo, wpPylonMat));

          const groundRing = new THREE.Mesh(wpRingGeo, wpRingMat);
          groundRing.rotation.x = -Math.PI * 0.5;
          groundRing.position.set(wp3.x, 0.06, wp3.z);
          airspaceGroup.add(groundRing);
        }
      }

      baselinePathGroup.visible = st.showBaseline;
      airspaceGroup.visible = st.showAirspace;
      st.camTransitionActive = true;
      requestRender();
    }

    // Initial build
    buildAirframe();
    buildTrajectoryAndAirspace();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    engineHooksRef.current = {
      rebuildData: buildTrajectoryAndAirspace,
      rebuildAirframe: buildAirframe,
      triggerCameraPreset: (mode) => {
        stateRef.current.cameraMode = mode;
        stateRef.current.camTransitionActive = true;
        requestRender();
      },
      syncVisibility: () => {
        baselinePathGroup.visible = stateRef.current.showBaseline;
        airspaceGroup.visible = stateRef.current.showAirspace;
        requestRender();
      },
      setTimeAndRender: (t) => {
        stateRef.current.timeS = t;
        requestRender();
      },
      requestRender: () => {
        if (stateRef.current.playing) {
          lastTickMs = performance.now();
        }
        requestRender();
      },
    };

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || disposed) return;
      const w = Math.max(280, Math.floor(entry.contentRect.width));
      const h = Math.max(280, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      if (activeAssembly) activeAssembly.dispose();
      disposeObjectTree(convergedPathGroup);
      disposeObjectTree(baselinePathGroup);
      disposeObjectTree(airspaceGroup);
      disposeObjectTree(homeGroup);
      groundGeo.dispose();
      groundMat.dispose();
      groundTex.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      shadowTex.dispose();
      plumbGeo.dispose();
      plumbMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineHooksRef.current = null;
    };
  }, []);

  // React prop -> imperative scene updates (zero WebGL teardown)
  useEffect(() => {
    engineHooksRef.current?.rebuildAirframe();
  }, [airframeType]);

  useEffect(() => {
    engineHooksRef.current?.rebuildData();
  }, [report, activeMission]);

  useEffect(() => {
    engineHooksRef.current?.syncVisibility();
  }, [showBaseline, showAirspace]);

  useEffect(() => {
    engineHooksRef.current?.requestRender();
  }, [playing, speed]);

  const activeSample = useMemo(
    () => interpolateTelemetrySample(convergedTelemetry, currentTimeS),
    [convergedTelemetry, currentTimeS]
  );
  const hud = useMemo(() => formatTelemetry3DHud(activeSample), [activeSample]);
  const airframeMeta = useMemo(
    () => AIRFRAME_CATALOG.find((a) => a.id === airframeType) ?? AIRFRAME_CATALOG[0],
    [airframeType]
  );

  const handleSelectCamera = (mode: Camera3DMode) => {
    setCameraMode(mode);
    engineHooksRef.current?.triggerCameraPreset(mode);
  };

  const handleScrub = (nextT: number) => {
    setPlaying(false);
    setCurrentTimeS(nextT);
    engineHooksRef.current?.setTimeAndRender(nextT);
  };

  const handleReset = () => {
    setPlaying(false);
    setCurrentTimeS(0);
    engineHooksRef.current?.setTimeAndRender(0);
    setCameraMode('orbit');
    engineHooksRef.current?.triggerCameraPreset('orbit');
  };

  return (
    <section
      data-testid="aeroverify-3d-viewport"
      data-camera-mode={cameraMode}
      data-airframe={airframeType}
      data-playing={playing ? 'true' : 'false'}
      className="relative w-full h-[580px] rounded-lg border border-ink-200 dark:border-ink-800 bg-ink-950 overflow-hidden select-none"
    >
      {/* Dedicated isolated WebGL canvas container (never shares DOM children with React HUD) */}
      <div ref={canvasMountRef} className="absolute inset-0" />

      {/* Minimal Top-Left Aerospace Telemetry Spec Badge (solid rgba, zero backdrop-blur) */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 max-w-[330px] rounded-md border border-ink-700/80 bg-[#182022]/90 px-3 py-2 text-ink-100">
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="font-semibold text-brand-300 truncate">
            {airframeMeta.shortLabel} {t('· 3D airspace')}
          </span>
          <span className="font-mono text-[12px] text-emerald-400 whitespace-nowrap">
            {report ? `${report.finalVerdict} ${report.finalScore}/100` : t('Idle')}
          </span>
        </div>
        <div className="mt-1 grid grid-cols-3 gap-x-3 gap-y-0.5 font-mono text-[11.5px] tabular-nums text-ink-300">
          <span>
            <span className="text-ink-500">T </span>
            {hud.timeText}
          </span>
          <span>
            <span className="text-ink-500">ALT </span>
            {hud.altText}
          </span>
          <span>
            <span className="text-ink-500">SPD </span>
            {hud.spdText}
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[12px] text-ink-400">
          <span className="truncate">{hud.attText}</span>
          <span className="text-amber-300 shrink-0">{hud.battText}</span>
        </div>
        <div className="mt-1 flex items-center gap-3 text-[12px] font-mono text-ink-400 border-t border-ink-800 pt-1">
          <span className="text-brand-400">{t('━ Verified')}</span>
          {showBaseline && <span className="text-rose-400">{t('━ Baseline')}</span>}
          {activeMission && showAirspace && (
            <>
              <span className="text-amber-400">◯ Geofence</span>
              <span className="text-red-400">● NFZ</span>
            </>
          )}
        </div>
      </div>

      {/* Unified Collapsible Bottom Control Dock (zero viewport side occlusion, zero backdrop-blur) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(920px,95%)] flex flex-col items-center">
        <button
          type="button"
          data-testid="aeroverify-3d-dock-toggle"
          onClick={() => setDockCollapsed((prev) => !prev)}
          aria-expanded={!dockCollapsed}
          className="inline-flex items-center gap-1 px-3 py-1 rounded-t-md border border-b-0 border-ink-700/80 bg-[#182022]/95 text-[11.5px] font-mono text-ink-300 hover:text-brand-300 cursor-pointer transition-colors"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3 h-3" />
              <span>{t('Show controls (H)')}</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" />
              <span>{t('Hide controls (H)')}</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="w-full rounded-lg border border-ink-700/80 bg-[#182022]/95 px-3 py-2.5 text-ink-100 space-y-2">
            {/* Row 1: Playback + Timeline Scrubber + Speed */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                data-testid="aeroverify-3d-play-btn"
                onClick={() => setPlaying((p) => !p)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-brand-600 hover:bg-brand-500 text-white text-[12px] font-semibold cursor-pointer shrink-0"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{playing ? t('Pause') : t('Play')}</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                aria-label={t('Rewind and reset the camera')}
                className="p-1.5 rounded border border-ink-700 bg-ink-900 text-ink-300 hover:text-white hover:border-ink-500 cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <input
                type="range"
                data-testid="aeroverify-3d-scrubber"
                aria-label={t('3D flight timeline')}
                min={0}
                max={durationS}
                step={0.05}
                value={Math.min(durationS, currentTimeS)}
                onChange={(e) => handleScrub(Number(e.target.value))}
                className="flex-1 accent-brand-400 cursor-pointer"
              />

              <span className="font-mono text-[12px] tabular-nums text-ink-300 whitespace-nowrap shrink-0">
                {currentTimeS.toFixed(1)}s / {durationS.toFixed(1)}s
              </span>

              <div className="inline-flex items-center rounded border border-ink-700 bg-ink-900 p-0.5 shrink-0">
                {[0.5, 1, 2].map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setSpeed(sp)}
                    className={`px-1.5 py-0.5 rounded font-mono text-[12px] cursor-pointer ${
                      speed === sp
                        ? 'bg-brand-600 text-white font-semibold'
                        : 'text-ink-400 hover:text-ink-200'
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            {/* Row 2: Camera Mode Presets + Layer Visibility Toggles */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-ink-800 text-[12px]">
              <div className="flex items-center gap-1">
                <Camera className="w-3.5 h-3.5 text-ink-400 mr-1" />
                {(
                  [
                    { id: 'orbit', label: t('Free orbit') },
                    { id: 'chase', label: t('Chase camera') },
                    { id: 'top', label: t('Top-down view') },
                  ] as const
                ).map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    data-testid={`aeroverify-3d-cam-${cam.id}`}
                    onClick={() => handleSelectCamera(cam.id)}
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                      cameraMode === cam.id
                        ? 'bg-brand-600/90 text-white'
                        : 'bg-ink-900 text-ink-300 border border-ink-700 hover:border-ink-500'
                    }`}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="aeroverify-3d-toggle-baseline"
                  onClick={() => setShowBaseline((b) => !b)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer ${
                    showBaseline
                      ? 'border-rose-500/70 bg-rose-950/50 text-rose-200'
                      : 'border-ink-700 bg-ink-900 text-ink-400'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>{t('Baseline route')}</span>
                </button>
                <button
                  type="button"
                  data-testid="aeroverify-3d-toggle-airspace"
                  onClick={() => setShowAirspace((a) => !a)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer ${
                    showAirspace
                      ? 'border-amber-500/70 bg-amber-950/50 text-amber-200'
                      : 'border-ink-700 bg-ink-900 text-ink-400'
                  }`}
                >
                  <Shield className="w-3 h-3" />
                  <span>Geofence / NFZ</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
