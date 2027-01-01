import * as THREE from 'three';
import {
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  TUNNEL_END_S,
  TUNNEL_START_S,
  VIADUCT_END_S,
  VIADUCT_START_S,
} from '../config/trackData.ts';
import type { RacingLinePoint } from '../ai/racingLine.ts';
import { buildRoadProfile, pavementNormal } from './roadSurface.ts';
import type { TrackModel } from '../track/trackModel.ts';
import type { GridSlot } from '../track/gates.ts';
import { createCheckeredLineTexture, type TextureBundle } from './textures.ts';

export interface TrackMeshResult {
  group: THREE.Group;
  brakingLineMesh: THREE.Mesh;
  dispose: () => void;
}

function buildRibbon(
  track: TrackModel,
  dLeftFn: (i: number) => number,
  dRightFn: (i: number) => number,
  yOffsetFn: (i: number) => number,
  uScale: number,
  vTileLen: number,
  colorFn?: (i: number, isRight: boolean) => [number, number, number],
): THREE.BufferGeometry {
  const n = track.count;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const normal = new THREE.Vector3();
  const normals = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const colors = colorFn ? new Float32Array((n + 1) * 2 * 3) : null;
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = track.samples[idx];
    const dL = dLeftFn(idx);
    const dR = dRightFn(idx);
    const yOff = yOffsetFn(idx);

    const vIdx = i * 2;
    const pBase = vIdx * 3;
    const uBase = vIdx * 2;

    // Left vertex
    positions[pBase] = s.pos.x + s.right.x * dL;
    positions[pBase + 1] = s.pos.y + s.right.y * dL + yOff;
    positions[pBase + 2] = s.pos.z + s.right.z * dL;
    // Right vertex
    positions[pBase + 3] = s.pos.x + s.right.x * dR;
    positions[pBase + 4] = s.pos.y + s.right.y * dR + yOff;
    positions[pBase + 5] = s.pos.z + s.right.z * dR;

    pavementNormal(s, normal);
    normal.toArray(normals, pBase);
    normal.toArray(normals, pBase + 3);

    const vCoord = (i * track.ds) / vTileLen;
    uvs[uBase] = 0;
    uvs[uBase + 1] = vCoord;
    uvs[uBase + 2] = uScale;
    uvs[uBase + 3] = vCoord;

    if (colors && colorFn) {
      const cL = colorFn(idx, false);
      const cR = colorFn(idx, true);
      colors[pBase] = cL[0];
      colors[pBase + 1] = cL[1];
      colors[pBase + 2] = cL[2];
      colors[pBase + 3] = cR[0];
      colors[pBase + 4] = cR[1];
      colors[pBase + 5] = cR[2];
    }

    if (i < n) {
      const a = vIdx;
      const b = vIdx + 1;
      const c = vIdx + 2;
      const d = vIdx + 3;
      // Upward-facing counter-clockwise winding (+Y normal when T = -Z, R = +X)
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setIndex(indices);
  return g;
}

function buildWallStrip(
  track: TrackModel,
  side: 'left' | 'right',
  height: number,
  thickness: number,
  startS: number,
  endS: number,
  wrap = false,
): THREE.BufferGeometry {
  const step = 2; // 2m wall segments with smooth continuous explicit normals (zero sawtooth shading!)
  const indicesS: number[] = [];
  for (let i = 0; i < track.count; i += step) {
    const s = track.samples[i].s;
    const include = wrap ? s >= startS || s <= endS : s >= startS && s <= endS;
    if (include) indicesS.push(i);
  }
  if (indicesS.length < 2) {
    return new THREE.BufferGeometry();
  }

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const sign = side === 'right' ? 1 : -1;

  for (let k = 0; k < indicesS.length - 1; k++) {
    const i0 = indicesS[k];
    const i1 = indicesS[k + 1];
    const dsDiff = track.deltaS(track.samples[i0].s, track.samples[i1].s);
    if (dsDiff <= 0 || dsDiff > 10) continue;

    const s0 = track.samples[i0];
    const s1 = track.samples[i1];
    const d0 = sign * (side === 'right' ? s0.barrierRight : s0.barrierLeft);
    const d1 = sign * (side === 'right' ? s1.barrierRight : s1.barrierLeft);

    const in0x = s0.pos.x + s0.right.x * d0;
    const in0y = s0.pos.y + s0.right.y * d0;
    const in0z = s0.pos.z + s0.right.z * d0;

    const in1x = s1.pos.x + s1.right.x * d1;
    const in1y = s1.pos.y + s1.right.y * d1;
    const in1z = s1.pos.z + s1.right.z * d1;

    const out0x = in0x + s0.right.x * sign * thickness;
    const out0y = in0y + s0.right.y * sign * thickness;
    const out0z = in0z + s0.right.z * sign * thickness;

    const out1x = in1x + s1.right.x * sign * thickness;
    const out1y = in1y + s1.right.y * sign * thickness;
    const out1z = in1z + s1.right.z * sign * thickness;

    const base = pos.length / 3;
    const u0 = s0.s / 10;
    const u1 = s1.s / 10;

    // Inner face vertices (0..3) use smooth inward horizontal track normal (-sign * right)
    const n0x = -sign * s0.right.x;
    const n0z = -sign * s0.right.z;
    const n1x = -sign * s1.right.x;
    const n1z = -sign * s1.right.z;

    pos.push(
      in0x, in0y - 0.15, in0z,
      in1x, in1y - 0.15, in1z,
      in0x, in0y + height, in0z,
      in1x, in1y + height, in1z,
      // Top face vertices (4..7) use crisp upward normal
      in0x, in0y + height, in0z,
      in1x, in1y + height, in1z,
      out0x, out0y + height, out0z,
      out1x, out1y + height, out1z,
    );
    norm.push(
      n0x, 0, n0z,
      n1x, 0, n1z,
      n0x, 0, n0z,
      n1x, 0, n1z,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
    );
    uv.push(
      u0, 0, u1, 0, u0, 1, u1, 1,
      u0, 0, u1, 0, u0, 0.35, u1, 0.35,
    );

    if (side === 'right') {
      idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      idx.push(base + 4, base + 6, base + 5, base + 5, base + 6, base + 7);
    } else {
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      idx.push(base + 4, base + 5, base + 6, base + 5, base + 7, base + 6);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function buildCurbRuns(track: TrackModel, side: 'left' | 'right'): THREE.BufferGeometry {
  const n = track.count;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const sign = side === 'right' ? 1 : -1;

  for (let i = 0; i < n; i++) {
    const a = track.samples[i];
    const b = track.samples[(i + 1) % n];
    const hasA = side === 'right' ? a.curbRight : a.curbLeft;
    const hasB = side === 'right' ? b.curbRight : b.curbLeft;
    if (!hasA || !hasB) continue;

    const dIn = sign * (ROAD_HALF_WIDTH - 0.04);
    const dOut = sign * (ROAD_HALF_WIDTH + CURB_WIDTH);

    const p0x = a.pos.x + a.right.x * dIn;
    const p0y = a.pos.y + a.right.y * dIn + 0.032;
    const p0z = a.pos.z + a.right.z * dIn;

    const p1x = a.pos.x + a.right.x * dOut;
    const p1y = a.pos.y + a.right.y * dOut + 0.078;
    const p1z = a.pos.z + a.right.z * dOut;

    const p2x = b.pos.x + b.right.x * dIn;
    const p2y = b.pos.y + b.right.y * dIn + 0.032;
    const p2z = b.pos.z + b.right.z * dIn;

    const p3x = b.pos.x + b.right.x * dOut;
    const p3y = b.pos.y + b.right.y * dOut + 0.078;
    const p3z = b.pos.z + b.right.z * dOut;

    const base = pos.length / 3;
    const v0 = a.s / 3.2;
    const v1 = (a.s + track.ds) / 3.2;

    if (side === 'right') {
      pos.push(p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z);
    } else {
      pos.push(p1x, p1y, p1z, p0x, p0y, p0z, p3x, p3y, p3z, p2x, p2y, p2z);
    }
    uv.push(0, v0, 1, v0, 0, v1, 1, v1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildTrackMeshes(
  track: TrackModel,
  gridSlots: GridSlot[],
  racingLine: RacingLinePoint[],
  textures: TextureBundle,
): TrackMeshResult {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const d = <T extends { dispose: () => void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  // 1. Main Continuous Asphalt Ribbon (distance-based UVs, duplicated seam, vertex-colored rubber marks)
  const asphaltGeo = d(
    buildRibbon(
      track,
      () => -ROAD_HALF_WIDTH,
      () => ROAD_HALF_WIDTH,
      () => 0,
      1,
      12,
      (i) => {
        const bw = track.samples[i].brakingZoneWeight;
        const shade = 1.0 - bw * 0.24; // subtle dark braking-zone rubber
        return [shade, shade, shade * 1.01];
      },
    ),
  );
  asphaltGeo.setAttribute('roadProfile', buildRoadProfile(track, racingLine));
  const asphaltMat = d(
    new THREE.MeshStandardMaterial({
      color: '#d4d6da',
      map: textures.asphaltMap,
      roughnessMap: textures.asphaltRoughness,
      bumpMap: textures.asphaltBump,
      bumpScale: 0.028,
      roughness: 0.78,
      metalness: 0.06,
      vertexColors: true,
    }),
  );
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);

  // 2. Shoulder / Runoff Verge (left & right from road edge to barriers + 2m tuck)
  const shoulderMat = d(
    new THREE.MeshStandardMaterial({
      map: textures.gravelMap,
      roughness: 0.96,
      metalness: 0.02,
      vertexColors: true,
    }),
  );
  const leftVergeGeo = d(
    buildRibbon(
      track,
      (i) => -track.samples[i].barrierLeft - 1.5,
      () => -ROAD_HALF_WIDTH + 0.05,
      () => -0.04,
      1,
      10,
      (i) => {
        const s = track.samples[i].s;
        const isGravel =
          (s >= 340 && s <= 565) ||
          (s >= 960 && s <= 1265) ||
          (s >= 2250 && s <= 2475) ||
          (s >= 2670 && s <= 2925);
        if (track.samples[i].inTunnel || track.samples[i].onViaduct) return [0.32, 0.33, 0.35];
        return isGravel ? [1.0, 0.96, 0.9] : [0.32, 0.58, 0.24];
      },
    ),
  );
  const rightVergeGeo = d(
    buildRibbon(
      track,
      () => ROAD_HALF_WIDTH - 0.05,
      (i) => track.samples[i].barrierRight + 1.5,
      () => -0.04,
      1,
      10,
      (i) => {
        const s = track.samples[i].s;
        const isGravel = s >= 2250 && s <= 2475;
        if (track.samples[i].inTunnel || track.samples[i].onViaduct) return [0.32, 0.33, 0.35];
        return isGravel ? [1.0, 0.96, 0.9] : [0.32, 0.58, 0.24];
      },
    ),
  );
  const lvMesh = new THREE.Mesh(leftVergeGeo, shoulderMat);
  lvMesh.receiveShadow = true;
  group.add(lvMesh);
  const rvMesh = new THREE.Mesh(rightVergeGeo, shoulderMat);
  rvMesh.receiveShadow = true;
  group.add(rvMesh);

  // 3. Beveled Motorsport Curbs (Red & Warm Ivory)
  const curbMat = d(
    new THREE.MeshStandardMaterial({
      map: textures.curbMap,
      roughness: 0.72,
      metalness: 0.04,
    }),
  );
  const leftCurb = new THREE.Mesh(d(buildCurbRuns(track, 'left')), curbMat);
  leftCurb.receiveShadow = true;
  group.add(leftCurb);
  const rightCurb = new THREE.Mesh(d(buildCurbRuns(track, 'right')), curbMat);
  rightCurb.receiveShadow = true;
  group.add(rightCurb);

  // 4. Start / Finish Checkered Line & Grid Boxes
  const checkTex = d(createCheckeredLineTexture());
  const checkMat = d(
    new THREE.MeshStandardMaterial({
      map: checkTex,
      roughness: 0.76,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    }),
  );
  const lineStart = track.sampleAt(0);
  const checkMesh = new THREE.Mesh(d(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2 - 0.6, 2.2)), checkMat);
  checkMesh.position.set(lineStart.pos.x, lineStart.pos.y + 0.025, lineStart.pos.z);
  checkMesh.rotation.x = -Math.PI / 2;
  checkMesh.rotation.z = -Math.atan2(-lineStart.tangent.x, -lineStart.tangent.z);
  checkMesh.receiveShadow = true;
  group.add(checkMesh);

  const gridLineMat = d(
    new THREE.MeshBasicMaterial({
      color: '#ece7dc',
      transparent: true,
      opacity: 0.78,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  // All starting boxes share one material and one draw call.
  const gridPaint = d(new THREE.InstancedMesh(d(new THREE.PlaneGeometry()), gridLineMat, gridSlots.length * 3));
  const line = new THREE.Object3D();
  const anchor = new THREE.Matrix4();
  for (const [i, slot] of gridSlots.entries()) {
    anchor.makeRotationY(slot.yaw).setPosition(slot.x, slot.y + 0.025, slot.z);
    for (let j = 0; j < 3; j++) {
      line.rotation.x = -Math.PI / 2;
      line.position.set(j === 0 ? 0 : j === 1 ? -1.25 : 1.25, 0, j === 0 ? -2.55 : -1);
      line.scale.set(j === 0 ? 2.55 : 0.14, j === 0 ? 0.16 : 3.2, 1);
      line.updateMatrix();
      gridPaint.setMatrixAt(i * 3 + j, line.matrix.premultiply(anchor));
    }
  }
  group.add(gridPaint);

  // 5. Continuous Guardrails, Concrete Pit Wall & Hairpin Chevron Wall
  const railMat = d(
    new THREE.MeshStandardMaterial({
      color: '#959ca3',
      roughness: 0.42,
      metalness: 0.65,
    }),
  );
  const concreteMat = d(
    new THREE.MeshStandardMaterial({
      color: '#c9c4b8',
      roughness: 0.85,
      metalness: 0.04,
    }),
  );

  // Full circuit steel barriers
  const leftBarrier = new THREE.Mesh(d(buildWallStrip(track, 'left', 0.92, 0.28, 0, 960)), railMat);
  leftBarrier.castShadow = true;
  leftBarrier.receiveShadow = true;
  group.add(leftBarrier);

  const leftBarrier2 = new THREE.Mesh(
    d(buildWallStrip(track, 'left', 0.92, 0.28, 1260, TUNNEL_START_S)),
    railMat,
  );
  leftBarrier2.castShadow = true;
  leftBarrier2.receiveShadow = true;
  group.add(leftBarrier2);

  const leftBarrier3 = new THREE.Mesh(
    d(buildWallStrip(track, 'left', 0.92, 0.28, TUNNEL_END_S, track.totalLength)),
    railMat,
  );
  leftBarrier3.castShadow = true;
  leftBarrier3.receiveShadow = true;
  group.add(leftBarrier3);

  // Right barrier outside pit wall & tunnel
  const rightBarrier1 = new THREE.Mesh(d(buildWallStrip(track, 'right', 0.92, 0.28, 300, TUNNEL_START_S)), railMat);
  rightBarrier1.castShadow = true;
  rightBarrier1.receiveShadow = true;
  group.add(rightBarrier1);

  const rightBarrier2 = new THREE.Mesh(
    d(buildWallStrip(track, 'right', 0.92, 0.28, TUNNEL_END_S, 2965)),
    railMat,
  );
  rightBarrier2.castShadow = true;
  rightBarrier2.receiveShadow = true;
  group.add(rightBarrier2);

  // Solid Concrete Pit Wall on main straight (right side, 2965 -> 300 wrapped)
  const pitWall = new THREE.Mesh(d(buildWallStrip(track, 'right', 1.15, 0.45, 2965, 300, true)), concreteMat);
  pitWall.castShadow = true;
  pitWall.receiveShadow = true;
  group.add(pitWall);

  // Striped Outside Chevron Wall framing the Hairpin (left side, 960..1260)
  const chevMat = d(
    new THREE.MeshStandardMaterial({
      map: textures.chevronMap,
      roughness: 0.55,
      metalness: 0.08,
    }),
  );
  const hairpinWall = new THREE.Mesh(d(buildWallStrip(track, 'left', 1.65, 0.45, 960, 1260)), chevMat);
  hairpinWall.castShadow = true;
  hairpinWall.receiveShadow = true;
  group.add(hairpinWall);

  // 6. Coastal Viaduct Under-Deck & Piers (2,515 - 2,655 m)
  const pierGeo = d(new THREE.BoxGeometry(2.2, 16, 3.2));
  const viaductBeamGeo = d(
    buildRibbon(
      track,
      (i) => -track.samples[i].barrierLeft - 0.6,
      (i) => track.samples[i].barrierRight + 0.6,
      () => -0.95,
      1,
      20,
    ),
  );
  void viaductBeamGeo;
  const pierMat = d(new THREE.MeshStandardMaterial({ color: '#aba69a', roughness: 0.88 }));
  const parapetGeo = d(new THREE.BoxGeometry(0.42, 0.75, 4.0));
  for (let s = VIADUCT_START_S; s <= VIADUCT_END_S; s += 20) {
    const samp = track.sampleAt(s);
    const pier = new THREE.Mesh(pierGeo, pierMat);
    pier.position.set(samp.pos.x, samp.pos.y - 8.2, samp.pos.z);
    pier.rotation.y = Math.atan2(-samp.tangent.x, -samp.tangent.z);
    pier.castShadow = true;
    pier.receiveShadow = true;
    group.add(pier);
  }
  for (let s = VIADUCT_START_S; s <= VIADUCT_END_S; s += 4) {
    const samp = track.sampleAt(s);
    const yaw = Math.atan2(-samp.tangent.x, -samp.tangent.z);
    for (const side of [-1, 1]) {
      const off = side * (side < 0 ? samp.barrierLeft + 0.25 : samp.barrierRight + 0.25);
      const para = new THREE.Mesh(parapetGeo, concreteMat);
      para.position.set(samp.pos.x + samp.right.x * off, samp.pos.y + 0.85, samp.pos.z + samp.right.z * off);
      para.rotation.y = yaw;
      group.add(para);
    }
  }

  // 7. Optional Suggested Braking Line Ribbon (off by default, toggled via Settings)
  const linePos: number[] = [];
  const lineCol: number[] = [];
  const lineIdx: number[] = [];
  const nLine = racingLine.length;
  for (let i = 0; i <= nLine; i++) {
    const p = racingLine[i % nLine];
    const next = racingLine[(i + 1) % nLine];
    const dx = next.x - p.x;
    const dz = next.z - p.z;
    const l = Math.hypot(dx, dz) || 1;
    const rx = -dz / l;
    const rz = dx / l;
    const halfW = 0.42;

    // Color shifts from subtle pale sage (accelerating) to amber/vermilion (braking zone)
    const speedDrop = p.targetSpeed - next.targetSpeed;
    const brakeUrg = Math.max(0, Math.min(1, speedDrop * 3.8));
    const r = 0.35 + brakeUrg * 0.6;
    const g = 0.82 - brakeUrg * 0.62;
    const b = 0.50 - brakeUrg * 0.38;

    linePos.push(p.x - rx * halfW, p.y + 0.045, p.z - rz * halfW);
    linePos.push(p.x + rx * halfW, p.y + 0.045, p.z + rz * halfW);
    lineCol.push(r, g, b, r, g, b);

    if (i < nLine) {
      const a = i * 2;
      lineIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const lineGeo = d(new THREE.BufferGeometry());
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
  lineGeo.setAttribute('color', new THREE.Float32BufferAttribute(lineCol, 3));
  lineGeo.setIndex(lineIdx);
  const lineMat = d(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    }),
  );
  const brakingLineMesh = new THREE.Mesh(lineGeo, lineMat);
  brakingLineMesh.visible = false;
  group.add(brakingLineMesh);

  return {
    group,
    brakingLineMesh,
    dispose: () => {
      for (const x of disposables) x.dispose();
    },
  };
}
