import { describe, expect, it } from 'vitest';
import { SONA_HEADLAND_CONTROL_POINTS } from '../src/config/trackData.ts';
import { buildGates, buildGridSlots, getTimeTrialSpawn } from '../src/track/gates.ts';
import { TrackModel } from '../src/track/trackModel.ts';

describe('Sona Headland TrackModel', () => {
  const track = new TrackModel(SONA_HEADLAND_CONTROL_POINTS);

  it('matches reference centerline geometry checks (length ~3,122 m, height ~24 m, max grade ~6.9%)', () => {
    expect(track.totalLength).toBeGreaterThan(3040);
    expect(track.totalLength).toBeLessThan(3200);
    const heightDiff = track.maxElevation - track.minElevation;
    expect(heightDiff).toBeGreaterThan(22.5);
    expect(heightDiff).toBeLessThan(26.0);
    expect(track.maxAbsGrade).toBeGreaterThan(0.055);
    expect(track.maxAbsGrade).toBeLessThan(0.095);
    console.log(
      `[TRACK CHECK] length=${track.totalLength.toFixed(1)}m, elevDiff=${heightDiff.toFixed(2)}m, maxGrade=${(track.maxAbsGrade * 100).toFixed(2)}%`,
    );
  });

  it('closes smoothly at the start/finish seam with matching positions and tangents', () => {
    const start = track.sampleAt(0);
    const before = track.sampleAt(track.totalLength - 0.5);
    const after = track.sampleAt(0.5);
    const wrapped = track.sampleAt(track.totalLength);

    expect(Math.hypot(start.pos.x - wrapped.pos.x, start.pos.y - wrapped.pos.y, start.pos.z - wrapped.pos.z)).toBeLessThan(1e-4);
    const gapBefore = Math.hypot(start.pos.x - before.pos.x, start.pos.y - before.pos.y, start.pos.z - before.pos.z);
    const gapAfter = Math.hypot(start.pos.x - after.pos.x, start.pos.y - after.pos.y, start.pos.z - after.pos.z);
    expect(gapBefore).toBeLessThan(0.55);
    expect(gapAfter).toBeLessThan(0.55);

    const tDot =
      before.tangent.x * after.tangent.x +
      before.tangent.y * after.tangent.y +
      before.tangent.z * after.tangent.z;
    expect(tDot).toBeGreaterThan(0.999);
    // Initial travel toward -Z
    expect(start.tangent.z).toBeLessThan(-0.98);
    // Right is +X (pit wall)
    expect(start.right.x).toBeGreaterThan(0.98);
  });

  it('projects points locally without jumping across nearby hairpin/esses sections', () => {
    for (let s = 0; s < track.totalLength; s += 25) {
      const pose = track.poseAt(s, 3.0);
      const proj = track.projectPoint(pose.x, pose.z, s + 2);
      expect(proj.usedGlobalFallback).toBe(false);
      expect(Math.abs(track.deltaS(s, proj.s))).toBeLessThan(1.0);
      expect(Math.abs(proj.d - 3.0)).toBeLessThan(0.4);
    }
  });

  it('places ordered directional gates, 6-car staggered grid behind s=0, and Time Trial spawn', () => {
    const gates = buildGates(track);
    expect(gates.length).toBeGreaterThan(35);
    expect(gates[0].isFinishLine).toBe(true);
    expect(gates[0].s).toBe(0);
    for (let i = 1; i < gates.length; i++) {
      expect(gates[i].s).toBeGreaterThan(gates[i - 1].s);
    }

    const grid = buildGridSlots(track);
    expect(grid.length).toBe(6);
    for (const slot of grid) {
      expect(slot.s).toBeGreaterThan(track.totalLength - 70);
      expect(slot.s).toBeLessThan(track.totalLength);
    }
    // Check columns alternate cleanly with adequate spacing
    expect(Math.abs(grid[0].d - grid[1].d)).toBeGreaterThan(4.5);

    const tt = getTimeTrialSpawn(track);
    expect(tt.s).toBeGreaterThan(track.totalLength - 260);
    expect(tt.s).toBeLessThan(track.totalLength - 200);
  });
});
