import * as THREE from 'three';
import type { AirframeType } from './aeroVerify';

export interface Airframe3DAssembly {
  root: THREE.Group;
  rotors: THREE.Object3D[];
  dispose: () => void;
}

/**
 * Builds a composite multi-part (8-12+ part) procedural 3D aerospace vehicle
 * with distinct roughness/metalness contrast across fuselage, canopy, arms/wings,
 * brushed metallic motors, landing gear, and navigation LEDs.
 */
export function buildAirframe3DModel(airframeType: AirframeType): Airframe3DAssembly {
  const root = new THREE.Group();
  const rotors: THREE.Object3D[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Distinct PBR material library (roughness contrast >= 0.25 between adjacent parts)
  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.72,
      metalness: 0.18,
    })
  );
  const compositeBodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.52,
      metalness: 0.08,
    })
  );
  const accentCyanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      roughness: 0.32,
      metalness: 0.35,
    })
  );
  const brushedMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.22,
      metalness: 0.86,
    })
  );
  const glossyCanopyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.12,
      metalness: 0.35,
    })
  );
  const rotorDiscMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.28,
      metalness: 0.1,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const bladeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.4,
      metalness: 0.2,
    })
  );
  const navRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xf43f5e,
      emissiveIntensity: 1.4,
      roughness: 0.25,
    })
  );
  const navGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 1.4,
      roughness: 0.25,
    })
  );

  // Shared rotor assembly factory (motor bell + shaft + 2 blades + motion disc)
  const motorBellGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.18, 0.2, 16));
  const hubGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.08, 0.12, 12));
  const bladeGeo = trackGeo(new THREE.BoxGeometry(1.05, 0.025, 0.1));
  const discGeo = trackGeo(new THREE.RingGeometry(0.14, 0.56, 24));
  const navLedGeo = trackGeo(new THREE.SphereGeometry(0.065, 10, 10));

  const addRotorPod = (
    x: number,
    y: number,
    z: number,
    scale = 1,
    isFront = false,
    isRight = false,
    horizontalPusher = false
  ) => {
    const pod = new THREE.Group();
    pod.position.set(x, y, z);
    pod.scale.setScalar(scale);

    const bell = new THREE.Mesh(motorBellGeo, brushedMetalMat);
    if (horizontalPusher) bell.rotation.x = Math.PI * 0.5;
    pod.add(bell);

    const spinGroup = new THREE.Group();
    if (horizontalPusher) {
      spinGroup.position.set(0, 0, 0.14);
      spinGroup.rotation.x = Math.PI * 0.5;
    } else {
      spinGroup.position.set(0, 0.13, 0);
    }

    const hub = new THREE.Mesh(hubGeo, accentCyanMat);
    spinGroup.add(hub);

    const blade1 = new THREE.Mesh(bladeGeo, bladeMat);
    spinGroup.add(blade1);

    const disc = new THREE.Mesh(discGeo, rotorDiscMat);
    disc.rotation.x = -Math.PI * 0.5;
    spinGroup.add(disc);

    pod.add(spinGroup);
    rotors.push(spinGroup);

    if (isFront) {
      const led = new THREE.Mesh(navLedGeo, isRight ? navGreenMat : navRedMat);
      led.position.set(0, -0.11, 0);
      pod.add(led);
    }

    root.add(pod);
  };

  // Beveled octagonal fuselage shape helper for multirotors
  const makeOctagonShape = (r: number) => {
    const shape = new THREE.Shape();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 + Math.PI / 8;
      const px = Math.cos(ang) * r;
      const py = Math.sin(ang) * r;
      if (i === 0) shape.moveTo(px, py);
      else shape.lineTo(px, py);
    }
    shape.closePath();
    return shape;
  };

  if (airframeType === 'quadcopter_x' || airframeType === 'hexacopter_heavy') {
    const isHex = airframeType === 'hexacopter_heavy';
    const bodyRadius = isHex ? 0.72 : 0.58;
    const armLen = isHex ? 1.55 : 1.28;

    // 1. Beveled central carbon hull
    const hullGeo = trackGeo(
      new THREE.ExtrudeGeometry(makeOctagonShape(bodyRadius), {
        depth: 0.22,
        bevelEnabled: true,
        bevelThickness: 0.05,
        bevelSize: 0.05,
        bevelSegments: 2,
      })
    );
    hullGeo.rotateX(Math.PI * 0.5);
    hullGeo.translate(0, 0.11, 0);
    const hull = new THREE.Mesh(hullGeo, carbonMat);
    root.add(hull);

    // 2. Glossy avionics canopy dome
    const canopyGeo = trackGeo(new THREE.SphereGeometry(bodyRadius * 0.72, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52));
    const canopy = new THREE.Mesh(canopyGeo, glossyCanopyMat);
    canopy.scale.set(0.95, 0.55, 1.15);
    canopy.position.set(0, 0.14, -0.04);
    root.add(canopy);

    // 3. Forward nose orientation stripe & optical gimbal pod (-Z is forward/North)
    const noseStripeGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.05, 0.34));
    const noseStripe = new THREE.Mesh(noseStripeGeo, accentCyanMat);
    noseStripe.position.set(0, 0.17, -bodyRadius * 0.62);
    root.add(noseStripe);

    const gimbalGeo = trackGeo(new THREE.SphereGeometry(0.16, 14, 12));
    const gimbal = new THREE.Mesh(gimbalGeo, brushedMetalMat);
    gimbal.position.set(0, -0.22, -bodyRadius * 0.52);
    root.add(gimbal);

    const lensGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 12));
    lensGeo.rotateX(Math.PI * 0.5);
    const lens = new THREE.Mesh(lensGeo, glossyCanopyMat);
    lens.position.set(0, -0.22, -bodyRadius * 0.52 - 0.14);
    root.add(lens);

    // 4. Dual landing skids
    const skidGeo = trackGeo(new THREE.CylinderGeometry(0.035, 0.035, isHex ? 1.5 : 1.15, 10));
    skidGeo.rotateX(Math.PI * 0.5);
    const strutGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.44, 8));
    for (const side of [-1, 1]) {
      const skid = new THREE.Mesh(skidGeo, carbonMat);
      skid.position.set(side * (isHex ? 0.56 : 0.42), -0.46, 0);
      root.add(skid);

      for (const zOff of [-0.34, 0.34]) {
        const strut = new THREE.Mesh(strutGeo, brushedMetalMat);
        strut.position.set(side * (isHex ? 0.48 : 0.36), -0.24, zOff);
        strut.rotation.z = side * 0.25;
        root.add(strut);
      }
    }

    // 5. Heavy battery pack on Hexacopter H6
    if (isHex) {
      const battGeo = trackGeo(new THREE.BoxGeometry(0.58, 0.22, 0.78));
      const batt = new THREE.Mesh(battGeo, compositeBodyMat);
      batt.position.set(0, -0.24, 0.08);
      root.add(batt);
    }

    // 6. Tubular carbon arms + motor/rotor pods
    const armGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.058, armLen, 10));
    armGeo.rotateZ(Math.PI * 0.5);
    const armAngles = isHex
      ? [30, 90, 150, 210, 270, 330]
      : [45, 135, 225, 315];

    for (const deg of armAngles) {
      const rad = (deg * Math.PI) / 180;
      const dx = Math.sin(rad);
      const dz = -Math.cos(rad);
      const arm = new THREE.Mesh(armGeo, carbonMat);
      arm.position.set(dx * armLen * 0.5, 0.02, dz * armLen * 0.5);
      arm.rotation.y = Math.atan2(-dz, dx);
      root.add(arm);

      addRotorPod(
        dx * armLen,
        0.08,
        dz * armLen,
        isHex ? 1.05 : 1.0,
        dz < -0.1,
        dx > 0,
        false
      );
    }
  } else {
    // Fixed-Wing & VTOL QuadPlane composite aerodynamic assembly
    const isVtol = airframeType === 'vtol_quadplane';

    // 1. Aerodynamic tapered fuselage (LatheGeometry along -Z forward)
    const lathePts = [
      new THREE.Vector2(0.01, -1.55),
      new THREE.Vector2(0.18, -1.25),
      new THREE.Vector2(0.28, -0.7),
      new THREE.Vector2(0.3, 0.1),
      new THREE.Vector2(0.22, 0.8),
      new THREE.Vector2(0.12, 1.45),
      new THREE.Vector2(0.02, 1.65),
    ];
    const fuselageGeo = trackGeo(new THREE.LatheGeometry(lathePts, 18));
    fuselageGeo.rotateX(Math.PI * 0.5);
    const fuselage = new THREE.Mesh(fuselageGeo, compositeBodyMat);
    root.add(fuselage);

    // 2. Glossy cockpit canopy
    const canopyGeo = trackGeo(new THREE.SphereGeometry(0.24, 16, 12));
    const canopy = new THREE.Mesh(canopyGeo, glossyCanopyMat);
    canopy.scale.set(0.85, 0.65, 1.95);
    canopy.position.set(0, 0.19, -0.42);
    root.add(canopy);

    // 3. Swept main wings (beveled ExtrudeGeometry)
    const wingShape = new THREE.Shape();
    wingShape.moveTo(-2.35, -0.18);
    wingShape.lineTo(-0.22, 0.36);
    wingShape.lineTo(0.22, 0.36);
    wingShape.lineTo(2.35, -0.18);
    wingShape.lineTo(2.35, -0.44);
    wingShape.lineTo(0.22, -0.22);
    wingShape.lineTo(-0.22, -0.22);
    wingShape.lineTo(-2.35, -0.44);
    wingShape.closePath();

    const wingGeo = trackGeo(
      new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.08,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 2,
      })
    );
    wingGeo.rotateX(-Math.PI * 0.5);
    const wing = new THREE.Mesh(wingGeo, compositeBodyMat);
    wing.position.set(0, 0.06, -0.15);
    root.add(wing);

    // 4. Wing leading-edge cyan trim + upturned winglets + nav LEDs
    const wingletGeo = trackGeo(new THREE.BoxGeometry(0.05, 0.32, 0.34));
    for (const side of [-1, 1]) {
      const winglet = new THREE.Mesh(wingletGeo, accentCyanMat);
      winglet.position.set(side * 2.34, 0.22, 0.18);
      winglet.rotation.z = -side * 0.22;
      root.add(winglet);

      const led = new THREE.Mesh(navLedGeo, side > 0 ? navGreenMat : navRedMat);
      led.position.set(side * 2.36, 0.12, 0.08);
      root.add(led);
    }

    // 5. Horizontal & vertical tail empennage
    const hTailGeo = trackGeo(new THREE.BoxGeometry(1.18, 0.05, 0.32));
    const hTail = new THREE.Mesh(hTailGeo, compositeBodyMat);
    hTail.position.set(0, 0.14, 1.45);
    root.add(hTail);

    const vTailGeo = trackGeo(new THREE.BoxGeometry(0.05, 0.52, 0.42));
    const vTail = new THREE.Mesh(vTailGeo, accentCyanMat);
    vTail.position.set(0, 0.36, 1.42);
    root.add(vTail);

    // 6. Rear pusher cruise propeller (+Z aft)
    addRotorPod(0, 0.04, 1.66, 0.72, false, false, true);

    // 7. VTOL QuadPlane twin lift booms + 4 vertical lift rotors
    if (isVtol) {
      const boomGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 2.05, 10));
      boomGeo.rotateX(Math.PI * 0.5);
      for (const side of [-1, 1]) {
        const boom = new THREE.Mesh(boomGeo, carbonMat);
        boom.position.set(side * 1.15, 0.02, 0.05);
        root.add(boom);

        addRotorPod(side * 1.15, 0.11, -0.92, 0.85, true, side > 0, false);
        addRotorPod(side * 1.15, 0.11, 0.98, 0.85, false, side > 0, false);
      }
    }
  }

  // Scale slightly so vehicle silhouette reads clearly across a 50-100m airspace
  root.scale.setScalar(1.55);

  return {
    root,
    rotors,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}

/**
 * Generates a crisp procedural airfield / helipad + compass ground texture
 * entirely via HTML5 Canvas (zero external image files / zero 404s).
 */
export function createAirfieldGroundTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Rich dark tactical asphalt-slate ground
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    // Subtle tileable 10m metric engineering grid
    const step = size / 16;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 16; i++) {
      const p = i * step;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Major crosshairs
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, 0);
    ctx.lineTo(size * 0.5, size);
    ctx.moveTo(0, size * 0.5);
    ctx.lineTo(size, size * 0.5);
    ctx.stroke();

    // Subtle surface grain noise so ground feels tactile rather than flat plastic
    for (let i = 0; i < 2400; i++) {
      const rx = (i * 397) % size;
      const ry = (i * 613) % size;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(rx, ry, 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft radial contact shadow CanvasTexture for grounded depth separation.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(2, 6, 23, 0.72)');
    grad.addColorStop(0.55, 'rgba(2, 6, 23, 0.28)');
    grad.addColorStop(1, 'rgba(2, 6, 23, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
