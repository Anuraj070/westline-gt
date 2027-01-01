import * as THREE from 'three';
import { VEYRA_S6_CONFIG, type LiveryDef } from '../config/vehicleConfig.ts';
import type { InterpolatedPose } from '../physics/simulation.ts';
import { createCarLiveryPaintTexture, createNumberPanelTexture, type TextureBundle } from './textures.ts';

export interface CarVisual {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  knuckles: [THREE.Group, THREE.Group]; // FL, FR steer knuckles (calipers attached here!)
  wheelRotors: [THREE.Group, THREE.Group, THREE.Group, THREE.Group]; // FL, FR, RL, RR spinning tire+rim+disc
  wheelMounts: [THREE.Group, THREE.Group, THREE.Group, THREE.Group]; // suspension Y translation
  brakeLightsMat: THREE.MeshStandardMaterial;
  tailLightsMat: THREE.MeshStandardMaterial;
  paintMat: THREE.MeshPhysicalMaterial;
  contactShadow: THREE.Mesh;
  updateFromPose: (pose: InterpolatedPose, brakeLightsOn: boolean, tunnelFactor: number) => void;
  setGhostAlpha: (alpha: number) => void;
  dispose: () => void;
}

interface BodyStation {
  z: number; // -front .. +rear (car faces -Z)
  bottomY: number;
  lowerW: number;
  beltY: number;
  beltW: number;
  hoodY: number;
  shoulderW: number;
  archCut?: number;
}

/**
 * Ensures closed lofted BufferGeometry has outward-pointing normals via signed volume check.
 */
function ensureOutwardWinding(geom: THREE.BufferGeometry): void {
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const idx = geom.getIndex();
  if (!idx) return;
  let vol = 0;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    const b = idx.getX(i + 1);
    const c = idx.getX(i + 2);
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  if (vol < 0) {
    const arr = Array.from(idx.array);
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    geom.setIndex(arr);
  }
  geom.computeVertexNormals();
}

/**
 * Generates a solid, outward-wound sculpted sports-coupe body shell with long
 * sculpted hood, flared front & rear haunches, recessed wheel openings, and
 * clipped fastback tail with subtle integrated ducktail lip.
 */
function buildSculptedCoupeShell(): THREE.BufferGeometry {
  const stations: BodyStation[] = [
    // Front nose
    { z: -2.23, bottomY: 0.21, lowerW: 0.72, beltY: 0.44, beltW: 0.79, hoodY: 0.56, shoulderW: 0.66 },
    { z: -2.10, bottomY: 0.20, lowerW: 0.87, beltY: 0.54, beltW: 0.91, hoodY: 0.67, shoulderW: 0.76 },
    { z: -1.88, bottomY: 0.19, lowerW: 0.92, beltY: 0.62, beltW: 0.95, hoodY: 0.75, shoulderW: 0.82 },
    // Front wheel arch flare (axle z = -1.31)
    { z: -1.66, bottomY: 0.19, lowerW: 0.94, beltY: 0.66, beltW: 0.97, hoodY: 0.79, shoulderW: 0.85, archCut: 0.06 },
    { z: -1.49, bottomY: 0.22, lowerW: 0.94, beltY: 0.68, beltW: 0.985, hoodY: 0.82, shoulderW: 0.86, archCut: 0.17 },
    { z: -1.31, bottomY: 0.23, lowerW: 0.94, beltY: 0.69, beltW: 0.99, hoodY: 0.835, shoulderW: 0.87, archCut: 0.21 },
    { z: -1.13, bottomY: 0.22, lowerW: 0.94, beltY: 0.68, beltW: 0.98, hoodY: 0.84, shoulderW: 0.87, archCut: 0.17 },
    { z: -0.95, bottomY: 0.19, lowerW: 0.93, beltY: 0.67, beltW: 0.96, hoodY: 0.85, shoulderW: 0.87, archCut: 0.06 },
    // Long hood / cowl
    { z: -0.72, bottomY: 0.18, lowerW: 0.91, beltY: 0.69, beltW: 0.94, hoodY: 0.875, shoulderW: 0.87 },
    { z: -0.45, bottomY: 0.18, lowerW: 0.90, beltY: 0.71, beltW: 0.93, hoodY: 0.895, shoulderW: 0.87 },
    // Door waist (subtle coke-bottle tuck)
    { z: -0.05, bottomY: 0.18, lowerW: 0.89, beltY: 0.72, beltW: 0.925, hoodY: 0.905, shoulderW: 0.865 },
    { z: 0.42, bottomY: 0.18, lowerW: 0.90, beltY: 0.74, beltW: 0.945, hoodY: 0.915, shoulderW: 0.875 },
    // Muscular rear haunches (axle z = +1.36)
    { z: 0.82, bottomY: 0.19, lowerW: 0.94, beltY: 0.77, beltW: 0.985, hoodY: 0.945, shoulderW: 0.895 },
    { z: 1.02, bottomY: 0.21, lowerW: 0.96, beltY: 0.78, beltW: 1.00, hoodY: 0.96, shoulderW: 0.905, archCut: 0.07 },
    { z: 1.19, bottomY: 0.24, lowerW: 0.96, beltY: 0.79, beltW: 1.01, hoodY: 0.97, shoulderW: 0.91, archCut: 0.19 },
    { z: 1.36, bottomY: 0.25, lowerW: 0.96, beltY: 0.79, beltW: 1.015, hoodY: 0.975, shoulderW: 0.91, archCut: 0.22 },
    { z: 1.54, bottomY: 0.24, lowerW: 0.96, beltY: 0.78, beltW: 1.00, hoodY: 0.965, shoulderW: 0.90, archCut: 0.18 },
    { z: 1.72, bottomY: 0.22, lowerW: 0.94, beltY: 0.76, beltW: 0.98, hoodY: 0.95, shoulderW: 0.88, archCut: 0.06 },
    // Clipped rear deck & subtle ducktail kick
    { z: 1.98, bottomY: 0.24, lowerW: 0.91, beltY: 0.74, beltW: 0.945, hoodY: 0.935, shoulderW: 0.84 },
    { z: 2.15, bottomY: 0.29, lowerW: 0.86, beltY: 0.72, beltW: 0.89, hoodY: 0.95, shoulderW: 0.78 },
    { z: 2.24, bottomY: 0.34, lowerW: 0.80, beltY: 0.70, beltW: 0.83, hoodY: 0.92, shoulderW: 0.73 },
  ];

  const ringCount = 16;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const arch = st.archCut ?? 0;
    const lw = st.lowerW - arch * 0.28;
    const by = st.bottomY + arch * 0.42;
    const hw = st.beltW;
    const sw = st.shoulderW;

    // Counter-clockwise ring viewed from rear (+Z looking toward -Z)
    const ring: Array<[number, number]> = [
      [0, st.bottomY], // 0 bottom center
      [lw * 0.55, st.bottomY], // 1
      [lw, by + 0.04], // 2 lower right sill / arch lip
      [hw * 0.98, st.beltY - 0.14], // 3
      [hw, st.beltY], // 4 right beltline widest
      [sw * 1.03, st.hoodY - 0.06], // 5 right shoulder crease
      [sw * 0.86, st.hoodY], // 6 right fender crest
      [sw * 0.36, st.hoodY + 0.015], // 7
      [0, st.hoodY + 0.02], // 8 top center
      [-sw * 0.36, st.hoodY + 0.015], // 9
      [-sw * 0.86, st.hoodY], // 10
      [-sw * 1.03, st.hoodY - 0.06], // 11
      [-hw, st.beltY], // 12 left beltline widest
      [-hw * 0.98, st.beltY - 0.14], // 13
      [-lw, by + 0.04], // 14 left sill / arch lip
      [-lw * 0.55, st.bottomY], // 15
    ];

    for (let j = 0; j < ringCount; j++) {
      const [px, py] = ring[j];
      positions.push(px, py, st.z);
      uvs.push((px + 1.05) / 2.1, 1.0 - (st.z + 2.26) / 4.52);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    const r0 = i * ringCount;
    const r1 = (i + 1) * ringCount;
    for (let j = 0; j < ringCount; j++) {
      const jn = (j + 1) % ringCount;
      indices.push(r0 + j, r1 + jn, r1 + j);
      indices.push(r0 + j, r0 + jn, r1 + jn);
    }
  }

  // Front cap (-Z)
  const frontCenterIdx = positions.length / 3;
  positions.push(0, 0.44, -2.24);
  uvs.push(0.5, 0.99);
  for (let j = 0; j < ringCount; j++) {
    const jn = (j + 1) % ringCount;
    indices.push(frontCenterIdx, jn, j);
  }

  // Rear cap (+Z)
  const lastStart = (stations.length - 1) * ringCount;
  const rearCenterIdx = positions.length / 3;
  positions.push(0, 0.64, 2.24);
  uvs.push(0.5, 0.01);
  for (let j = 0; j < ringCount; j++) {
    const jn = (j + 1) % ringCount;
    indices.push(rearCenterIdx, lastStart + j, lastStart + jn);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  ensureOutwardWinding(geom);
  return geom;
}

/**
 * Generates a solid, outward-wound fastback glasshouse canopy with end caps.
 */
function buildGreenhouseGeometry(): THREE.BufferGeometry {
  const stations = [
    { z: -0.56, baseY: 0.85, baseW: 0.77, topY: 0.89, topW: 0.71 },
    { z: -0.24, baseY: 0.87, baseW: 0.78, topY: 1.15, topW: 0.62 },
    { z: 0.08, baseY: 0.89, baseW: 0.78, topY: 1.28, topW: 0.59 },
    { z: 0.46, baseY: 0.90, baseW: 0.77, topY: 1.29, topW: 0.58 },
    { z: 0.92, baseY: 0.92, baseW: 0.75, topY: 1.22, topW: 0.56 },
    { z: 1.44, baseY: 0.93, baseW: 0.71, topY: 1.07, topW: 0.55 },
    { z: 1.74, baseY: 0.92, baseW: 0.66, topY: 0.97, topW: 0.53 },
  ];

  const ringCount = 8;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    const pts: Array<[number, number]> = [
      [0, s.baseY],
      [s.baseW, s.baseY],
      [s.topW * 1.05, s.topY - 0.025],
      [s.topW * 0.5, s.topY],
      [0, s.topY + 0.014],
      [-s.topW * 0.5, s.topY],
      [-s.topW * 1.05, s.topY - 0.025],
      [-s.baseW, s.baseY],
    ];
    for (let j = 0; j < ringCount; j++) {
      pos.push(pts[j][0], pts[j][1], s.z);
      uv.push((pts[j][0] + 0.85) / 1.7, 1.0 - (s.z + 2.26) / 4.52);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    const r0 = i * ringCount;
    const r1 = (i + 1) * ringCount;
    for (let j = 0; j < ringCount; j++) {
      const jn = (j + 1) % ringCount;
      idx.push(r0 + j, r1 + jn, r1 + j);
      idx.push(r0 + j, r0 + jn, r1 + jn);
    }
  }

  // Caps
  const fc = pos.length / 3;
  pos.push(0, 0.88, -0.56);
  uv.push(0.5, 0.6);
  for (let j = 0; j < ringCount; j++) {
    const jn = (j + 1) % ringCount;
    idx.push(fc, jn, j);
  }
  const ls = (stations.length - 1) * ringCount;
  const rc = pos.length / 3;
  pos.push(0, 0.94, 1.74);
  uv.push(0.5, 0.15);
  for (let j = 0; j < ringCount; j++) {
    const jn = (j + 1) % ringCount;
    idx.push(rc, ls + j, ls + jn);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  ensureOutwardWinding(g);
  return g;
}

/**
 * Merges 10 concave motorsport wheel spokes into a single BufferGeometry
 * (saves ~216 draw calls across the 6-car grid!).
 */
function buildMergedSpokesGeometry(r: number, wWidth: number, isRight: boolean): THREE.BufferGeometry {
  const spokeCount = 10;
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const baseBox = new THREE.BoxGeometry(0.028, 0.21, 0.028);
  const bPos = baseBox.attributes.position as THREE.BufferAttribute;
  const bNorm = baseBox.attributes.normal as THREE.BufferAttribute;
  const bIdx = baseBox.index!;

  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nMat = new THREE.Matrix3();
  const midR = r * 0.37;
  const xOff = isRight ? wWidth * 0.42 : -wWidth * 0.42;

  for (let s = 0; s < spokeCount; s++) {
    const ang = (s / spokeCount) * Math.PI * 2;
    euler.set(ang, 0, isRight ? -0.14 : 0.14);
    quat.setFromEuler(euler);
    mat.compose(
      new THREE.Vector3(xOff, Math.cos(ang) * midR, Math.sin(ang) * midR),
      quat,
      new THREE.Vector3(1, 1, 1),
    );
    nMat.getNormalMatrix(mat);
    const vStart = pos.length / 3;
    for (let i = 0; i < bPos.count; i++) {
      v.fromBufferAttribute(bPos, i).applyMatrix4(mat);
      n.fromBufferAttribute(bNorm, i).applyMatrix3(nMat).normalize();
      pos.push(v.x, v.y, v.z);
      norm.push(n.x, n.y, n.z);
    }
    for (let i = 0; i < bIdx.count; i++) {
      idx.push(vStart + bIdx.getX(i));
    }
  }
  baseBox.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  merged.setIndex(idx);
  return merged;
}

export function createVeyraS6Model(
  livery: LiveryDef,
  textures: TextureBundle,
  isGhost = false,
): CarVisual {
  const disposables: Array<{ dispose: () => void }> = [];
  const trackD = <T extends { dispose: () => void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);

  // Primary clearcoat livery material (body shell only)
  const paintTex = trackD(createCarLiveryPaintTexture(livery));
  const paintMat = trackD(
    new THREE.MeshPhysicalMaterial({
      map: isGhost ? null : paintTex,
      color: isGhost ? new THREE.Color('#eef4ff') : new THREE.Color('#ffffff'),
      metalness: isGhost ? 0.1 : 0.18,
      roughness: isGhost ? 0.35 : 0.22,
      clearcoat: isGhost ? 0.4 : 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: isGhost ? 0.5 : 1.15,
      transparent: isGhost,
      opacity: isGhost ? 0.34 : 1.0,
      depthWrite: !isGhost,
      emissive: isGhost ? new THREE.Color('#7ca8ff') : new THREE.Color('#000000'),
      emissiveIntensity: isGhost ? 0.25 : 0,
    }),
  );

  // Matching solid body-color clearcoat for mirrors & roof trim (no stretched UV stripes!)
  const solidPaintMat = trackD(
    new THREE.MeshPhysicalMaterial({
      color: isGhost ? new THREE.Color('#eef4ff') : new THREE.Color(livery.bodyHex),
      metalness: isGhost ? 0.1 : 0.18,
      roughness: isGhost ? 0.35 : 0.22,
      clearcoat: isGhost ? 0.4 : 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: isGhost ? 0.5 : 1.15,
      transparent: isGhost,
      opacity: isGhost ? 0.34 : 1.0,
      depthWrite: !isGhost,
    }),
  );

  const glassMat = trackD(
    new THREE.MeshPhysicalMaterial({
      color: isGhost ? '#b9d4ff' : '#111820',
      metalness: 0.25,
      roughness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.35,
      transparent: true,
      opacity: isGhost ? 0.26 : 0.90,
      depthWrite: !isGhost,
    }),
  );

  const darkTrimMat = trackD(
    new THREE.MeshStandardMaterial({
      color: isGhost ? '#8aa4c9' : '#1d2025',
      roughness: 0.58,
      metalness: 0.25,
      transparent: isGhost,
      opacity: isGhost ? 0.24 : 1,
      depthWrite: !isGhost,
    }),
  );

  const carbonMat = trackD(
    new THREE.MeshStandardMaterial({
      color: isGhost ? '#8aa4c9' : '#252930',
      roughness: 0.38,
      metalness: 0.42,
      transparent: isGhost,
      opacity: isGhost ? 0.24 : 1,
      depthWrite: !isGhost,
    }),
  );

  const metalMat = trackD(
    new THREE.MeshStandardMaterial({
      color: isGhost ? '#bfd0e8' : '#c6ccd2',
      roughness: 0.22,
      metalness: 0.92,
      transparent: isGhost,
      opacity: isGhost ? 0.26 : 1,
      depthWrite: !isGhost,
    }),
  );

  const tireMat = trackD(
    new THREE.MeshStandardMaterial({
      color: '#222529',
      bumpMap: textures.tireTreadMap,
      bumpScale: 0.015,
      roughness: 0.82,
      metalness: 0.05,
      transparent: isGhost,
      opacity: isGhost ? 0.22 : 1,
      depthWrite: !isGhost,
    }),
  );

  const rimMat = trackD(
    new THREE.MeshStandardMaterial({
      color: isGhost ? livery.wheelHex : '#727a84',
      roughness: 0.28,
      metalness: 0.85,
      transparent: isGhost,
      opacity: isGhost ? 0.25 : 1,
      depthWrite: !isGhost,
    }),
  );

  const rotorMat = trackD(
    new THREE.MeshStandardMaterial({
      color: '#9aa0a6',
      roughness: 0.38,
      metalness: 0.88,
      transparent: isGhost,
      opacity: isGhost ? 0.2 : 1,
      depthWrite: !isGhost,
    }),
  );

  const caliperMat = trackD(
    new THREE.MeshStandardMaterial({
      color: livery.caliperHex,
      roughness: 0.3,
      metalness: 0.45,
      transparent: isGhost,
      opacity: isGhost ? 0.2 : 1,
      depthWrite: !isGhost,
    }),
  );

  const tailLightsMat = trackD(
    new THREE.MeshStandardMaterial({
      color: '#7a120a',
      emissive: '#e82e18',
      emissiveIntensity: 1.25,
      roughness: 0.14,
      metalness: 0.1,
      transparent: isGhost,
      opacity: isGhost ? 0.35 : 1,
    }),
  );

  const brakeLightsMat = trackD(
    new THREE.MeshStandardMaterial({
      color: '#521008',
      emissive: '#ff2b12',
      emissiveIntensity: 0.3,
      roughness: 0.12,
      metalness: 0.1,
      transparent: isGhost,
      opacity: isGhost ? 0.35 : 1,
    }),
  );

  const headLightMat = trackD(
    new THREE.MeshStandardMaterial({
      color: '#fff6e4',
      emissive: '#ffe9c4',
      emissiveIntensity: 1.65,
      roughness: 0.1,
      transparent: isGhost,
      opacity: isGhost ? 0.3 : 1,
    }),
  );

  // 1. Solid sculpted coupe body shell
  const shellGeo = trackD(buildSculptedCoupeShell());
  const shellMesh = new THREE.Mesh(shellGeo, paintMat);
  shellMesh.castShadow = !isGhost;
  shellMesh.receiveShadow = !isGhost;
  bodyTilt.add(shellMesh);

  // 2. Solid flush fastback glasshouse canopy
  const ghGeo = trackD(buildGreenhouseGeometry());
  const ghMesh = new THREE.Mesh(ghGeo, glassMat);
  ghMesh.castShadow = !isGhost;
  bodyTilt.add(ghMesh);

  // Sleek flush contoured roof cap matching curved greenhouse profile (zero overhanging box corners!)
  const roofCap = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.68, 0.026, 0.56)), solidPaintMat);
  roofCap.position.set(0, 1.292, 0.26);
  bodyTilt.add(roofCap);

  // Subtle offset vermilion roof stripe segment
  if (!isGhost) {
    const roofStripe = new THREE.Mesh(
      trackD(new THREE.BoxGeometry(0.085, 0.028, 0.565)),
      trackD(new THREE.MeshStandardMaterial({ color: livery.stripeHex, roughness: 0.24, metalness: 0.15 })),
    );
    roofStripe.position.set(-0.15, 1.293, 0.26);
    bodyTilt.add(roofStripe);
  }

  // Raise tire rubber slightly for better separation from dark shadow under backlit sunset
  const tireMatColor = isGhost ? '#222529' : '#2d3136';
  tireMat.color.set(tireMatColor);
  // Flat dark underbody floor sealing wheel arches
  const underbody = new THREE.Mesh(trackD(new THREE.BoxGeometry(1.66, 0.06, 4.10)), darkTrimMat);
  underbody.position.set(0, 0.20, 0);
  bodyTilt.add(underbody);

  // Wheel coordinates (flush inside flared arches)
  const wheelCoords: Array<[number, number, number]> = [
    [-0.84, 0.34, -1.31], // FL
    [0.84, 0.34, -1.31], // FR
    [-0.86, 0.34, 1.36], // RL
    [0.86, 0.34, 1.36], // RR
  ];

  // Recessed dark wheel-well cylinders closing space behind tires
  if (!isGhost) {
    const wellGeo = trackD(new THREE.CylinderGeometry(0.365, 0.365, 0.28, 20));
    const wellMat = trackD(new THREE.MeshStandardMaterial({ color: '#101215', roughness: 0.95 }));
    for (const [wx, wy, wz] of wheelCoords) {
      const well = new THREE.Mesh(wellGeo, wellMat);
      well.position.set(wx * 0.80, wy + 0.02, wz);
      well.rotation.z = Math.PI / 2;
      bodyTilt.add(well);
    }
  }

  // Front aero splitter & lower side skirts
  const splitter = new THREE.Mesh(trackD(new THREE.BoxGeometry(1.86, 0.035, 0.36)), carbonMat);
  splitter.position.set(0, 0.19, -2.06);
  bodyTilt.add(splitter);

  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.08, 0.055, 1.76)), carbonMat);
    skirt.position.set(side * 0.89, 0.19, 0.04);
    bodyTilt.add(skirt);

    // Compact flush aerodynamic mirrors attached cleanly to door shoulder
    const stalk = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.14, 0.032, 0.06)), darkTrimMat);
    stalk.position.set(side * 0.87, 0.88, -0.34);
    bodyTilt.add(stalk);
    const cap = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.15, 0.075, 0.12)), solidPaintMat);
    cap.position.set(side * 0.96, 0.905, -0.32);
    bodyTilt.add(cap);
  }

  // Rear diffuser + vertical strakes + twin brushed exhaust tips (mounted flush to tail)
  const diffuser = new THREE.Mesh(trackD(new THREE.BoxGeometry(1.48, 0.21, 0.12)), carbonMat);
  diffuser.position.set(0, 0.36, 2.21);
  bodyTilt.add(diffuser);
  for (const sx of [-0.48, -0.24, 0, 0.24, 0.48]) {
    const fin = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.025, 0.19, 0.14)), darkTrimMat);
    fin.position.set(sx, 0.35, 2.22);
    bodyTilt.add(fin);
  }
  const exhaustGeo = trackD(new THREE.CylinderGeometry(0.048, 0.054, 0.14, 16));
  for (const ex of [-0.44, 0.44]) {
    const tip = new THREE.Mesh(exhaustGeo, metalMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(ex, 0.34, 2.24);
    bodyTilt.add(tip);
  }

  // Subtle integrated rear ducktail lip spoiler sitting right on the rear deck
  const lip = new THREE.Mesh(trackD(new THREE.BoxGeometry(1.48, 0.035, 0.13)), carbonMat);
  lip.position.set(0, 0.945, 2.16);
  lip.rotation.x = -0.28;
  bodyTilt.add(lip);

  // Two thin interrupted signature LED taillights + bright center brake lamps flush on tail
  const tailBarOuterGeo = trackD(new THREE.BoxGeometry(0.44, 0.036, 0.04));
  const tailBarInnerGeo = trackD(new THREE.BoxGeometry(0.24, 0.036, 0.04));
  for (const side of [-1, 1]) {
    const outer = new THREE.Mesh(tailBarOuterGeo, tailLightsMat);
    outer.position.set(side * 0.50, 0.72, 2.238);
    bodyTilt.add(outer);

    const brake = new THREE.Mesh(tailBarInnerGeo, brakeLightsMat);
    brake.position.set(side * 0.50, 0.768, 2.238);
    bodyTilt.add(brake);
  }
  const chmsl = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.38, 0.022, 0.03)), brakeLightsMat);
  chmsl.position.set(0, 0.92, 2.23);
  bodyTilt.add(chmsl);

  // Front grille + sculpted projector headlights flush on nose
  const grille = new THREE.Mesh(trackD(new THREE.BoxGeometry(1.04, 0.16, 0.06)), darkTrimMat);
  grille.position.set(0, 0.34, -2.215);
  bodyTilt.add(grille);
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.30, 0.055, 0.09)), headLightMat);
    hl.position.set(side * 0.58, 0.61, -2.125);
    hl.rotation.y = side * 0.28;
    bodyTilt.add(hl);
  }

  // Hand-designed door number panels mounted flush against door flanks + rear plate
  if (!isGhost) {
    const panelTex = trackD(createNumberPanelTexture(livery));
    const panelMat = trackD(
      new THREE.MeshStandardMaterial({
        map: panelTex,
        roughness: 0.38,
        metalness: 0.08,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    const panelGeo = trackD(new THREE.PlaneGeometry(0.54, 0.38));
    const leftPanel = new THREE.Mesh(panelGeo, panelMat);
    leftPanel.position.set(-0.925, 0.58, 0.08);
    leftPanel.rotation.y = -Math.PI / 2;
    bodyTilt.add(leftPanel);

    const rightPanel = new THREE.Mesh(panelGeo, panelMat);
    rightPanel.position.set(0.925, 0.58, 0.08);
    rightPanel.rotation.y = Math.PI / 2;
    bodyTilt.add(rightPanel);

    const rearBadge = new THREE.Mesh(trackD(new THREE.PlaneGeometry(0.34, 0.20)), panelMat);
    rearBadge.position.set(0, 0.57, 2.248);
    bodyTilt.add(rearBadge);
  }

  // Grounded contact shadow quad
  const shadowMat = trackD(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: isGhost ? 0 : 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const contactShadow = new THREE.Mesh(trackD(new THREE.PlaneGeometry(2.55, 5.25)), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.03;
  root.add(contactShadow);

  // Separated Wheel Assemblies (with merged spokes for ultra-low draw calls!)
  const wheelMounts: THREE.Group[] = [];
  const knuckles: THREE.Group[] = [];
  const wheelRotors: THREE.Group[] = [];

  const r = VEYRA_S6_CONFIG.wheelRadius;
  const tireWidthF = 0.255;
  const tireWidthR = 0.285;

  for (let i = 0; i < 4; i++) {
    const [wx, wy, wz] = wheelCoords[i];
    const isFront = i < 2;
    const isRight = i % 2 === 1;
    const wWidth = isFront ? tireWidthF : tireWidthR;

    const mount = new THREE.Group();
    mount.position.set(wx, wy, wz);
    root.add(mount);
    wheelMounts.push(mount);

    const knuckle = new THREE.Group();
    mount.add(knuckle);
    if (isFront) knuckles.push(knuckle);

    // Fixed brake caliper mounted on knuckle/upright — NEVER spins with wheel!
    if (!isGhost) {
      const caliper = new THREE.Mesh(trackD(new THREE.BoxGeometry(0.075, 0.145, 0.095)), caliperMat);
      caliper.position.set(isRight ? -0.02 : 0.02, 0.04, isFront ? 0.14 : -0.14);
      knuckle.add(caliper);
    }

    const rotor = new THREE.Group();
    knuckle.add(rotor);
    wheelRotors.push(rotor);

    const tireGeo = trackD(new THREE.CylinderGeometry(r, r, wWidth, 24));
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = !isGhost;
    rotor.add(tire);

    const barrelGeo = trackD(new THREE.CylinderGeometry(r * 0.72, r * 0.72, wWidth + 0.008, 22));
    const barrel = new THREE.Mesh(barrelGeo, darkTrimMat);
    barrel.rotation.z = Math.PI / 2;
    rotor.add(barrel);

    const lipRing = new THREE.Mesh(trackD(new THREE.TorusGeometry(r * 0.69, 0.018, 10, 24)), rimMat);
    lipRing.rotation.y = Math.PI / 2;
    lipRing.position.x = isRight ? wWidth * 0.48 : -wWidth * 0.48;
    rotor.add(lipRing);

    if (!isGhost) {
      const disc = new THREE.Mesh(trackD(new THREE.CylinderGeometry(r * 0.52, r * 0.52, 0.026, 20)), rotorMat);
      disc.rotation.z = Math.PI / 2;
      disc.position.x = isRight ? -0.02 : 0.02;
      rotor.add(disc);
    }

    const hub = new THREE.Mesh(trackD(new THREE.CylinderGeometry(0.065, 0.065, 0.055, 14)), rimMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.x = isRight ? wWidth * 0.36 : -wWidth * 0.36;
    rotor.add(hub);

    const mergedSpokes = new THREE.Mesh(trackD(buildMergedSpokesGeometry(r, wWidth, isRight)), rimMat);
    rotor.add(mergedSpokes);
  }

  return {
    root,
    bodyTilt,
    knuckles: [knuckles[0], knuckles[1]],
    wheelRotors: [wheelRotors[0], wheelRotors[1], wheelRotors[2], wheelRotors[3]],
    wheelMounts: [wheelMounts[0], wheelMounts[1], wheelMounts[2], wheelMounts[3]],
    brakeLightsMat,
    tailLightsMat,
    paintMat,
    contactShadow,
    updateFromPose: (pose: InterpolatedPose, brakeLightsOn: boolean, tunnelFactor: number) => {
      root.position.set(pose.x, pose.y, pose.z);
      root.rotation.set(pose.roadPitch, pose.yaw, -pose.roadRoll, 'YXZ');

      bodyTilt.rotation.set(-pose.visualPitch, 0, pose.visualRoll);
      bodyTilt.position.y = -Math.abs(pose.visualRoll) * 0.04;

      knuckles[0].rotation.y = -pose.steerAngle;
      knuckles[1].rotation.y = -pose.steerAngle;

      for (let i = 0; i < 4; i++) {
        wheelMounts[i].position.y = r + pose.suspensionY[i] * 0.65;
        wheelRotors[i].rotation.x = -pose.wheelSpin[i];
      }

      if (!isGhost) {
        brakeLightsMat.emissiveIntensity = brakeLightsOn ? 4.4 + tunnelFactor * 1.2 : 0.25;
        tailLightsMat.emissiveIntensity = 1.25 + tunnelFactor * 1.1;
        paintMat.envMapIntensity = 1.15 - tunnelFactor * 0.65;
      }
    },
    setGhostAlpha: (alpha: number) => {
      if (!isGhost) return;
      const a = Math.max(0, Math.min(1, alpha));
      root.visible = a > 0.02;
      paintMat.opacity = a * 0.36;
      solidPaintMat.opacity = a * 0.36;
      glassMat.opacity = a * 0.26;
      darkTrimMat.opacity = a * 0.22;
      carbonMat.opacity = a * 0.22;
      metalMat.opacity = a * 0.24;
      tireMat.opacity = a * 0.22;
      rimMat.opacity = a * 0.24;
      tailLightsMat.opacity = a * 0.38;
      brakeLightsMat.opacity = a * 0.38;
      headLightMat.opacity = a * 0.28;
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
