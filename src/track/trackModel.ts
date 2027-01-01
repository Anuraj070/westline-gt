import {
  BRAKING_ZONES,
  CURB_LEFT_INTERVALS,
  CURB_RIGHT_INTERVALS,
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  SONA_HEADLAND_CONTROL_POINTS,
  TRACK_VERSION,
  TUNNEL_END_S,
  TUNNEL_START_S,
  VIADUCT_END_S,
  VIADUCT_START_S,
  type SInterval,
} from '../config/trackData.ts';
import type { SurfaceType } from '../config/vehicleConfig.ts';
import { buildClosedCentripetalSpline, type Vec3 } from './spline.ts';

export interface TrackSample {
  index: number;
  s: number;
  pos: Vec3;
  tangent: Vec3; // unit forward
  right: Vec3; // unit right (T x U)
  up: Vec3; // unit surface normal (incl. banking)
  curvature: number; // signed horizontal curvature (rad/m), + = right turn
  grade: number; // dy / ds
  bankAngle: number; // radians, + = tilts right side down (or banking into turn)
  halfRoadWidth: number;
  curbLeft: boolean;
  curbRight: boolean;
  barrierLeft: number; // positive distance left of centerline (|d| limit)
  barrierRight: number; // positive distance right of centerline (|d| limit)
  inTunnel: boolean;
  tunnelFactor: number; // 0 outside, smooth 1 inside
  onViaduct: boolean;
  brakingZoneWeight: number; // 0..1 rubber darkening factor
}

export interface TrackProjection {
  s: number; // wrapped [0, totalLength)
  d: number; // signed lateral offset (+ = right, - = left)
  y: number; // road surface height at (s, d)
  pos: Vec3; // centerline position at s
  tangent: Vec3;
  right: Vec3;
  normal: Vec3;
  curvature: number;
  grade: number;
  surface: SurfaceType;
  barrierLeft: number;
  barrierRight: number;
  inTunnel: boolean;
  tunnelFactor: number;
  onViaduct: boolean;
  usedGlobalFallback: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function inAnyInterval(s: number, intervals: readonly SInterval[]): boolean {
  for (let i = 0; i < intervals.length; i++) {
    if (s >= intervals[i].start && s <= intervals[i].end) return true;
  }
  return false;
}

function computeZoneBump(s: number, start: number, end: number, ramp: number, totalLength: number): number {
  // Handle non-wrapping interval cleanly
  if (start <= end) {
    if (s < start - ramp || s > end + ramp) return 0;
    if (s < start) return smoothstep(start - ramp, start, s);
    if (s > end) return 1 - smoothstep(end, end + ramp, s);
    return 1;
  }
  // Wrapping interval (e.g., 2960 .. 320)
  if (s >= start || s <= end) return 1;
  if (s >= start - ramp && s < start) return smoothstep(start - ramp, start, s);
  if (s > end && s <= end + ramp) return 1 - smoothstep(end, end + ramp, s);
  return Math.max(0, s > totalLength ? 0 : 0);
}

export class TrackModel {
  public readonly version = TRACK_VERSION;
  public readonly samples: TrackSample[];
  public readonly totalLength: number;
  public readonly ds: number;
  public readonly count: number;
  public readonly minElevation: number;
  public readonly maxElevation: number;
  public readonly maxAbsGrade: number;
  public readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };

  constructor(controlPoints: ReadonlyArray<readonly [number, number, number]> = SONA_HEADLAND_CONTROL_POINTS) {
    const spline = buildClosedCentripetalSpline(controlPoints, 60, 1.0, 0.5);
    const n = spline.points.length;
    this.count = n;
    this.totalLength = spline.totalLength;
    this.ds = spline.ds;

    // 1. Tangents, grades, bounds, elevations
    const tangents: Vec3[] = new Array(n);
    const grades = new Float64Array(n);
    let minY = Infinity;
    let maxY = -Infinity;
    let maxGrade = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < n; i++) {
      const p = spline.points[i];
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;

      const prev = spline.points[(i - 1 + n) % n];
      const next = spline.points[(i + 1) % n];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const dz = next.z - prev.z;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      tangents[i] = { x: dx / len, y: dy / len, z: dz / len };
      const horiz = Math.sqrt(dx * dx + dz * dz) || 1;
      const g = dy / horiz;
      grades[i] = g;
      if (Math.abs(g) > maxGrade) maxGrade = Math.abs(g);
    }

    this.minElevation = minY;
    this.maxElevation = maxY;
    this.maxAbsGrade = maxGrade;
    this.bounds = { minX, maxX, minZ, maxZ };

    // 2. Signed horizontal curvature: positive = right turn (turning toward +right)
    const rawCurv = new Float64Array(n);
    const win = 5;
    for (let i = 0; i < n; i++) {
      const tPrev = tangents[(i - win + n) % n];
      const tNext = tangents[(i + win) % n];
      const hPrevLen = Math.hypot(tPrev.x, tPrev.z) || 1;
      const hNextLen = Math.hypot(tNext.x, tNext.z) || 1;
      const a1 = Math.atan2(tPrev.x / hPrevLen, -tPrev.z / hPrevLen);
      const a2 = Math.atan2(tNext.x / hNextLen, -tNext.z / hNextLen);
      let dAngle = a2 - a1;
      while (dAngle > Math.PI) dAngle -= Math.PI * 2;
      while (dAngle < -Math.PI) dAngle += Math.PI * 2;
      rawCurv[i] = dAngle / (2 * win * this.ds);
    }

    // Circular Gaussian-like smoothing over curvature
    const smoothCurv = new Float64Array(n);
    const kRad = 12;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let wSum = 0;
      for (let k = -kRad; k <= kRad; k++) {
        const w = Math.exp(-(k * k) / (2 * 5.0 * 5.0));
        sum += rawCurv[(i + k + n) % n] * w;
        wSum += w;
      }
      smoothCurv[i] = sum / wSum;
    }

    // 3. Build TrackSample array with subtle banking & zone profiles
    this.samples = new Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * this.ds;
      const pos = spline.points[i];
      const t = tangents[i];
      const curv = smoothCurv[i];

      // Subtle inward road banking on corners (max ~3.2 deg), flat on straight/tunnel/viaduct
      const inTunnel = s >= TUNNEL_START_S && s <= TUNNEL_END_S;
      const onViaduct = s >= VIADUCT_START_S && s <= VIADUCT_END_S;
      const bankFade = (inTunnel || onViaduct) ? 0 : 1 - computeZoneBump(s, TUNNEL_START_S - 20, TUNNEL_END_S + 20, 25, this.totalLength);
      // Right turn (curv > 0) tilts right side down => right.y < 0 => positive bankAngle
      const bankAngle = clamp(curv * 1.45, -0.052, 0.052) * bankFade;

      // Base right = normalize(T x (0, 1, 0))
      const rx0 = -t.z;
      const rz0 = t.x;
      const rLen = Math.hypot(rx0, rz0) || 1;
      const rxFlat = rx0 / rLen;
      const rzFlat = rz0 / rLen;

      // Base up = normalize(rightFlat x T)
      const ux0 = -(t.y * rzFlat);
      const uy0 = t.z * rxFlat - t.x * rzFlat; // note: cross((rx,0,rz),(tx,ty,tz)) = (-rz*ty, rz*tx - rx*tz, rx*ty)
      const uz0 = t.y * rxFlat;
      const uLen = Math.hypot(ux0, uy0, uz0) || 1;
      const uxFlat = ux0 / uLen;
      const uyFlat = uy0 / uLen;
      const uzFlat = uz0 / uLen;

      // Apply bank tilt around forward tangent axis
      const cb = Math.cos(bankAngle);
      const sb = Math.sin(bankAngle);
      const right: Vec3 = {
        x: rxFlat * cb - uxFlat * sb,
        y: -uyFlat * sb,
        z: rzFlat * cb - uzFlat * sb,
      };
      const up: Vec3 = {
        x: uxFlat * cb + rxFlat * sb,
        y: uyFlat * cb,
        z: uzFlat * cb + rzFlat * sb,
      };

      // Smooth barrier/runoff half-widths
      let barrierLeft = 10.6;
      let barrierRight = 10.6;

      // Main straight pit wall on right, coastal railing on left
      const pitZone = computeZoneBump(s, 2965, 310, 45, this.totalLength);
      barrierRight = barrierRight * (1 - pitZone) + 8.6 * pitZone;
      barrierLeft = barrierLeft * (1 - pitZone) + 12.2 * pitZone;

      // Turn 1 runoff (wide left outside)
      const t1 = computeZoneBump(s, 330, 560, 40, this.totalLength);
      barrierLeft = Math.max(barrierLeft, 10.6 + t1 * 9.8);

      // Hairpin deep outside runoff (left)
      const hp = computeZoneBump(s, 965, 1255, 38, this.totalLength);
      barrierLeft = Math.max(barrierLeft, 10.6 + hp * 11.4);

      // Chicane runoff (both sides)
      const ch = computeZoneBump(s, 2245, 2475, 32, this.totalLength);
      barrierLeft = Math.max(barrierLeft, 10.6 + ch * 5.8);
      barrierRight = Math.max(barrierRight, 10.6 + ch * 5.2);

      // Final corner outside runoff (left)
      const fc = computeZoneBump(s, 2675, 2915, 38, this.totalLength);
      barrierLeft = Math.max(barrierLeft, 10.6 + fc * 7.2);

      // Rock tunnel tight envelope (overrides runoff cleanly)
      const tunBlend = computeZoneBump(s, TUNNEL_START_S, TUNNEL_END_S, 24, this.totalLength);
      barrierLeft = barrierLeft * (1 - tunBlend) + 8.0 * tunBlend;
      barrierRight = barrierRight * (1 - tunBlend) + 8.0 * tunBlend;

      // Coastal viaduct
      const viaBlend = computeZoneBump(s, VIADUCT_START_S, VIADUCT_END_S, 16, this.totalLength);
      barrierLeft = barrierLeft * (1 - viaBlend) + 8.4 * viaBlend;
      barrierRight = barrierRight * (1 - viaBlend) + 8.4 * viaBlend;

      // Braking-zone rubber weight
      let brakingWeight = 0;
      for (let b = 0; b < BRAKING_ZONES.length; b++) {
        const z = BRAKING_ZONES[b];
        if (s >= z.start && s <= z.end) {
          const w = s < z.peak
            ? smoothstep(z.start, z.peak, s)
            : 1 - smoothstep(z.peak, z.end, s);
          if (w > brakingWeight) brakingWeight = w;
        }
      }

      this.samples[i] = {
        index: i,
        s,
        pos,
        tangent: t,
        right,
        up,
        curvature: curv,
        grade: grades[i],
        bankAngle,
        halfRoadWidth: ROAD_HALF_WIDTH,
        curbLeft: inAnyInterval(s, CURB_LEFT_INTERVALS),
        curbRight: inAnyInterval(s, CURB_RIGHT_INTERVALS),
        barrierLeft,
        barrierRight,
        inTunnel,
        tunnelFactor: computeZoneBump(s, TUNNEL_START_S + 8, TUNNEL_END_S - 8, 16, this.totalLength),
        onViaduct,
        brakingZoneWeight: brakingWeight,
      };
    }
  }

  public wrapS(s: number): number {
    const L = this.totalLength;
    let r = s % L;
    if (r < 0) r += L;
    return r;
  }

  /**
   * Shortest signed delta from sFrom to sTo along the wrapped track loop.
   */
  public deltaS(sFrom: number, sTo: number): number {
    const L = this.totalLength;
    let d = (sTo - sFrom) % L;
    if (d > L * 0.5) d -= L;
    if (d < -L * 0.5) d += L;
    return d;
  }

  public sampleAt(s: number): TrackSample {
    const sw = this.wrapS(s);
    const f = sw / this.ds;
    const i0 = Math.floor(f) % this.count;
    const i1 = (i0 + 1) % this.count;
    const t = f - Math.floor(f);

    const a = this.samples[i0];
    const b = this.samples[i1];

    const lerp = (x: number, y: number) => x + (y - x) * t;
    const tx = lerp(a.tangent.x, b.tangent.x);
    const ty = lerp(a.tangent.y, b.tangent.y);
    const tz = lerp(a.tangent.z, b.tangent.z);
    const tL = Math.hypot(tx, ty, tz) || 1;

    const rx = lerp(a.right.x, b.right.x);
    const ry = lerp(a.right.y, b.right.y);
    const rz = lerp(a.right.z, b.right.z);
    const rL = Math.hypot(rx, ry, rz) || 1;

    const ux = lerp(a.up.x, b.up.x);
    const uy = lerp(a.up.y, b.up.y);
    const uz = lerp(a.up.z, b.up.z);
    const uL = Math.hypot(ux, uy, uz) || 1;

    return {
      index: i0,
      s: sw,
      pos: { x: lerp(a.pos.x, b.pos.x), y: lerp(a.pos.y, b.pos.y), z: lerp(a.pos.z, b.pos.z) },
      tangent: { x: tx / tL, y: ty / tL, z: tz / tL },
      right: { x: rx / rL, y: ry / rL, z: rz / rL },
      up: { x: ux / uL, y: uy / uL, z: uz / uL },
      curvature: lerp(a.curvature, b.curvature),
      grade: lerp(a.grade, b.grade),
      bankAngle: lerp(a.bankAngle, b.bankAngle),
      halfRoadWidth: lerp(a.halfRoadWidth, b.halfRoadWidth),
      curbLeft: t < 0.5 ? a.curbLeft : b.curbLeft,
      curbRight: t < 0.5 ? a.curbRight : b.curbRight,
      barrierLeft: lerp(a.barrierLeft, b.barrierLeft),
      barrierRight: lerp(a.barrierRight, b.barrierRight),
      inTunnel: t < 0.5 ? a.inTunnel : b.inTunnel,
      tunnelFactor: lerp(a.tunnelFactor, b.tunnelFactor),
      onViaduct: t < 0.5 ? a.onViaduct : b.onViaduct,
      brakingZoneWeight: lerp(a.brakingZoneWeight, b.brakingZoneWeight),
    };
  }

  public getSurfaceAt(sample: TrackSample, d: number): SurfaceType {
    const absD = Math.abs(d);
    if (absD <= sample.halfRoadWidth) return 'asphalt';
    const hasCurb = d < 0 ? sample.curbLeft : sample.curbRight;
    if (hasCurb && absD <= sample.halfRoadWidth + CURB_WIDTH) return 'curb';

    // Wide runoff zones outside corners are gravel traps; tighter verges are coastal grass
    const s = sample.s;
    const isGravelTrap =
      (d < 0 && s >= 340 && s <= 565) ||
      (d < 0 && s >= 960 && s <= 1265) ||
      (s >= 2250 && s <= 2475) ||
      (d < 0 && s >= 2670 && s <= 2925);

    if (isGravelTrap && absD > sample.halfRoadWidth + (hasCurb ? CURB_WIDTH : 0.4)) {
      return 'gravel';
    }
    if (sample.inTunnel || sample.onViaduct) return 'asphalt';
    return 'grass';
  }

  /**
   * Projects world horizontal position (x, z) onto the track centerline.
   * Uses a local wrapped window around hintS to prevent jumping across close
   * sections (like the hairpin or esses). Falls back to global search if far away.
   */
  public projectPoint(x: number, z: number, hintS?: number): TrackProjection {
    const n = this.count;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    let usedGlobalFallback = false;

    if (hintS !== undefined && Number.isFinite(hintS)) {
      const centerIdx = Math.round(this.wrapS(hintS) / this.ds) % n;
      const win = 90; // ±90m
      for (let k = -win; k <= win; k++) {
        const idx = (centerIdx + k + n) % n;
        const p = this.samples[idx].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
      if (bestDistSq > 3200) {
        usedGlobalFallback = true;
      }
    } else {
      usedGlobalFallback = true;
    }

    if (usedGlobalFallback) {
      bestDistSq = Infinity;
      for (let i = 0; i < n; i++) {
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
    }

    // Sub-sample refinement along segment tangent
    const base = this.samples[bestIdx];
    const relX = x - base.pos.x;
    const relZ = z - base.pos.z;
    const tHorizLen = Math.hypot(base.tangent.x, base.tangent.z) || 1;
    const tx = base.tangent.x / tHorizLen;
    const tz = base.tangent.z / tHorizLen;
    const projT = clamp(relX * tx + relZ * tz, -this.ds, this.ds);
    const s = this.wrapS(base.s + projT);
    const sample = this.sampleAt(s);

    const dx = x - sample.pos.x;
    const dz = z - sample.pos.z;
    const rHorizLen = Math.hypot(sample.right.x, sample.right.z) || 1;
    const rx = sample.right.x / rHorizLen;
    const rz = sample.right.z / rHorizLen;
    const d = dx * rx + dz * rz;

    // Surface elevation includes road banking tilt
    const y = sample.pos.y + sample.right.y * d;
    const surface = this.getSurfaceAt(sample, d);

    return {
      s,
      d,
      y,
      pos: sample.pos,
      tangent: sample.tangent,
      right: sample.right,
      normal: sample.up,
      curvature: sample.curvature,
      grade: sample.grade,
      surface,
      barrierLeft: sample.barrierLeft,
      barrierRight: sample.barrierRight,
      inTunnel: sample.inTunnel,
      tunnelFactor: sample.tunnelFactor,
      onViaduct: sample.onViaduct,
      usedGlobalFallback,
    };
  }

  /**
   * Returns world pose [x, y, z, yaw] for a track coordinate (s, d).
   * Yaw follows Three.js convention where forward = (-sin(yaw), 0, -cos(yaw)).
   */
  public poseAt(s: number, d: number): { x: number; y: number; z: number; yaw: number } {
    const sample = this.sampleAt(s);
    const rHorizLen = Math.hypot(sample.right.x, sample.right.z) || 1;
    const rx = sample.right.x / rHorizLen;
    const rz = sample.right.z / rHorizLen;
    const x = sample.pos.x + rx * d;
    const z = sample.pos.z + rz * d;
    const y = sample.pos.y + sample.right.y * d;
    // forward = (-sin(yaw), 0, -cos(yaw)) => yaw = atan2(-tx, -tz)
    const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);
    return { x, y, z, yaw };
  }
}
