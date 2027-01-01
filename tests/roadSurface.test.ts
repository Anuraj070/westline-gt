import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildRacingLine } from '../src/ai/racingLine.ts';
import { TUNNEL_END_S, TUNNEL_START_S } from '../src/config/trackData.ts';
import { VEYRA_S6_CONFIG } from '../src/config/vehicleConfig.ts';
import { buildRoadProfile, pavementNormal } from '../src/render/roadSurface.ts';
import { TrackModel } from '../src/track/trackModel.ts';

describe('Road lighting and drainage', () => {
  const track = new TrackModel();
  const line = buildRacingLine(track, VEYRA_S6_CONFIG);
  const profile = buildRoadProfile(track, line);

  it('keeps lighting and reflections facing up through elevation changes and banked corners', () => {
    const normal = new Vector3();
    const invalid = track.samples.filter((s) => {
      pavementNormal(s, normal);
      return !(
        normal.y > 0 &&
        Math.abs(normal.length() - 1) < 1e-6 &&
        Math.abs(normal.dot(s.right)) < 1e-6 &&
        Math.abs(normal.dot(s.tangent)) < 1e-6
      );
    });
    expect(invalid).toHaveLength(0);
  });

  it('puts the worn path on the racing line and closes both edges at the lap seam', () => {
    expect(profile.count).toBe((track.count + 1) * 2);
    const k = line.findIndex((p) => Math.abs(p.offset) > 1);
    expect(k).toBeGreaterThan(-1);
    expect(profile.getX(2 * k)).toBeCloseTo(0.5 + line[k].offset / (2 * track.samples[k].halfRoadWidth));
    expect(profile.getX(2 * k)).toBe(profile.getX(2 * k + 1));
    expect(profile.array.slice(-4)).toEqual(profile.array.slice(0, 4));
  });

  it('fades standing water at both portals and excludes it from the tunnel interior', () => {
    const exposure = (s: number) => profile.getY(2 * track.sampleAt(s).index);
    expect(exposure(TUNNEL_START_S - 20)).toBe(1);
    expect(exposure(TUNNEL_START_S)).toBeGreaterThan(0);
    expect(exposure(TUNNEL_START_S)).toBeLessThan(1);
    expect(exposure((TUNNEL_START_S + TUNNEL_END_S) / 2)).toBe(0);
    expect(exposure(TUNNEL_END_S + 20)).toBe(1);
  });
});
