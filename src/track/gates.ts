import { ANTI_CUT_GATE_S, SECTOR_1_S, SECTOR_2_S } from '../config/trackData.ts';
import type { TrackModel } from './trackModel.ts';

export interface Gate {
  index: number;
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number; // horizontal unit forward
  tz: number;
  rx: number; // horizontal unit right
  rz: number;
  halfWidth: number;
  isFinishLine: boolean;
  isAntiCut: boolean;
}

export interface GridSlot {
  position: number; // 1..6
  s: number;
  d: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/**
 * Generates ordered directional gates every ~95 m plus extra anti-cut gates
 * around corners that could be cut. Gate 0 is always the start/finish line at s = 0.
 */
export function buildGates(track: TrackModel): Gate[] {
  const sValues: Array<{ s: number; isAntiCut: boolean }> = [{ s: 0, isAntiCut: false }];

  const step = 95;
  for (let s = step; s < track.totalLength - 40; s += step) {
    sValues.push({ s, isAntiCut: false });
  }
  for (const acS of ANTI_CUT_GATE_S) {
    if (acS > 20 && acS < track.totalLength - 20) {
      // Avoid duplicates within 20 m of existing gate
      const tooClose = sValues.some((g) => Math.abs(g.s - acS) < 20);
      if (!tooClose) {
        sValues.push({ s: acS, isAntiCut: true });
      }
    }
  }

  // Ensure exact sector boundaries are represented cleanly if needed (timing uses s directly)
  void SECTOR_1_S;
  void SECTOR_2_S;

  sValues.sort((a, b) => a.s - b.s);

  return sValues.map((item, index) => {
    const sample = track.sampleAt(item.s);
    const tL = Math.hypot(sample.tangent.x, sample.tangent.z) || 1;
    const rL = Math.hypot(sample.right.x, sample.right.z) || 1;
    return {
      index,
      s: item.s,
      x: sample.pos.x,
      y: sample.pos.y,
      z: sample.pos.z,
      tx: sample.tangent.x / tL,
      tz: sample.tangent.z / tL,
      rx: sample.right.x / rL,
      rz: sample.right.z / rL,
      // Gate extends slightly past barriers so legal off-track recovery stays detectable,
      // while severe corner cuts are caught by anti-cut rules.
      halfWidth: Math.max(sample.barrierLeft, sample.barrierRight) + 2.5,
      isFinishLine: index === 0,
      isAntiCut: item.isAntiCut,
    };
  });
}

/**
 * Staggered two-column grid entirely behind the start/finish line (s = 0).
 * Player starts P5 (index 4).
 */
export function buildGridSlots(track: TrackModel): GridSlot[] {
  const L = track.totalLength;
  const defs = [
    { position: 1, s: L - 12, d: -2.75 },
    { position: 2, s: L - 20, d: 2.75 },
    { position: 3, s: L - 28, d: -2.75 },
    { position: 4, s: L - 36, d: 2.75 },
    { position: 5, s: L - 44, d: -2.75 },
    { position: 6, s: L - 52, d: 2.75 },
  ];
  return defs.map((def) => {
    const pose = track.poseAt(def.s, def.d);
    return {
      position: def.position,
      s: def.s,
      d: def.d,
      ...pose,
    };
  });
}

export function getTimeTrialSpawn(track: TrackModel): { x: number; y: number; z: number; yaw: number; s: number } {
  const s = track.totalLength - 235;
  const pose = track.poseAt(s, 0);
  return { ...pose, s };
}
