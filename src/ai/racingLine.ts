import { GRAVITY, type VehicleConfig } from '../config/vehicleConfig.ts';
import type { TrackModel } from '../track/trackModel.ts';

export interface RacingLinePoint {
  s: number;
  x: number;
  z: number;
  y: number;
  offset: number; // lateral offset from centerline (+ right)
  curvature: number;
  targetSpeed: number; // m/s baseline speed limit at 100% grip
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Builds a smoothed racing line inside the asphalt width using iterative
 * curvature relaxation, then computes curvature-based corner speeds and
 * propagates braking zones backwards across the closed loop.
 */
export function buildRacingLine(track: TrackModel, config: VehicleConfig): RacingLinePoint[] {
  const n = track.count;
  const ds = track.ds;
  const maxOffset = track.samples[0].halfRoadWidth - 1.75; // stay safely on asphalt

  const offsets = new Float64Array(n);

  // Start with gentle apex-bias heuristic based on track curvature
  for (let i = 0; i < n; i++) {
    const c = track.samples[i].curvature;
    // Positive curvature = right turn => apex is +offset (right)
    offsets[i] = clamp(c * 210, -maxOffset * 0.72, maxOffset * 0.72);
  }

  // Smooth & relax line iteratively so entry goes wide, hits apex, exits wide
  const px = new Float64Array(n);
  const pz = new Float64Array(n);
  const updateWorld = () => {
    for (let i = 0; i < n; i++) {
      const s = track.samples[i];
      const rL = Math.hypot(s.right.x, s.right.z) || 1;
      px[i] = s.pos.x + (s.right.x / rL) * offsets[i];
      pz[i] = s.pos.z + (s.right.z / rL) * offsets[i];
    }
  };

  for (let iter = 0; iter < 55; iter++) {
    updateWorld();
    const nextOff = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const prev = (i - 6 + n) % n;
      const next = (i + 6) % n;
      const mx = (px[prev] + px[next]) * 0.5;
      const mz = (pz[prev] + pz[next]) * 0.5;
      const s = track.samples[i];
      const rL = Math.hypot(s.right.x, s.right.z) || 1;
      const targetOff = ((mx - s.pos.x) * s.right.x + (mz - s.pos.z) * s.right.z) / rL;
      nextOff[i] = clamp(offsets[i] * 0.55 + targetOff * 0.45, -maxOffset, maxOffset);
    }
    for (let i = 0; i < n; i++) offsets[i] = nextOff[i];
  }

  updateWorld();

  // Compute curvature of the smoothed racing line
  const curv = new Float64Array(n);
  const w = 6;
  for (let i = 0; i < n; i++) {
    const i0 = (i - w + n) % n;
    const i1 = (i + w) % n;
    const dx1 = px[i] - px[i0];
    const dz1 = pz[i] - pz[i0];
    const dx2 = px[i1] - px[i];
    const dz2 = pz[i1] - pz[i];
    const l1 = Math.hypot(dx1, dz1) || 1;
    const l2 = Math.hypot(dx2, dz2) || 1;
    const a1 = Math.atan2(dx1 / l1, -dz1 / l1);
    const a2 = Math.atan2(dx2 / l2, -dz2 / l2);
    let da = a2 - a1;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    curv[i] = da / ((l1 + l2) * 0.5);
  }

  // Compute baseline corner speed limits using usable lateral grip
  const usableLatA = config.tireMuPeak * GRAVITY * 0.90;
  const maxSpeedCap = 72; // ~260 km/h
  const speeds = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const absC = Math.abs(curv[i]);
    if (absC < 0.0012) {
      speeds[i] = maxSpeedCap;
    } else {
      speeds[i] = clamp(Math.sqrt(usableLatA / absC), 12.5, maxSpeedCap);
    }
  }

  // Backward braking pass (twice around the loop to close seam cleanly)
  const usableBrakeA = config.tireMuPeak * GRAVITY * 0.88;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = (i + 1) % n;
      const vNext = speeds[next];
      const vAllow = Math.sqrt(vNext * vNext + 2 * usableBrakeA * ds);
      if (vAllow < speeds[i]) speeds[i] = vAllow;
    }
  }

  // Forward acceleration pass (smooth out sharp dips)
  const usableAccelA = 7.8;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const prev = (i - 1 + n) % n;
      const vPrev = speeds[prev];
      const vAllow = Math.sqrt(vPrev * vPrev + 2 * usableAccelA * ds);
      if (vAllow < speeds[i]) speeds[i] = vAllow;
    }
  }

  const line: RacingLinePoint[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = track.samples[i];
    line[i] = {
      s: s.s,
      x: px[i],
      z: pz[i],
      y: s.pos.y + s.right.y * offsets[i],
      offset: offsets[i],
      curvature: curv[i],
      targetSpeed: speeds[i],
    };
  }
  return line;
}
