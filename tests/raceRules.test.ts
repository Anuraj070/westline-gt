import { describe, expect, it } from 'vitest';
import { createVehicleState } from '../src/physics/vehicle.ts';
import { VEYRA_S6_CONFIG } from '../src/config/vehicleConfig.ts';
import { computeGhostDeltaAtS, GhostRecorder, interpolateGhost } from '../src/race/ghost.ts';
import {
  createDriverProgress,
  recoverVehicle,
  sortStandings,
  updateDriverProgress,
} from '../src/race/rules.ts';
import { buildGates, buildGridSlots } from '../src/track/gates.ts';
import { TrackModel } from '../src/track/trackModel.ts';

describe('Race Rules, Gates, Ghost & Recovery', () => {
  const track = new TrackModel();
  const gates = buildGates(track);
  const grid = buildGridSlots(track);

  it('separates pre-start grid crossing from lap completion and finishes after 3 valid laps', () => {
    const start = grid[4];
    const car = createVehicleState(VEYRA_S6_CONFIG, 'p', 'Player', true, start.x, start.y, start.z, start.yaw, start.s);
    const dp = createDriverProgress('p', 'Player', '27', true, 'quick_race', 3, start, track);

    expect(dp.lap).toBe(0);
    expect(dp.startedLap).toBe(false);

    // Move across the whole circuit 3 full laps + launch straight
    let clock = 0;
    const stepCar = (s: number) => {
      const p = track.poseAt(s, 0);
      car.x = p.x;
      car.y = p.y;
      car.z = p.z;
      car.yaw = p.yaw;
      car.trackS = s;
      car.speed = 40;
      car.primarySurface = 'asphalt';
      const prev = clock;
      clock += 0.25;
      return updateDriverProgress(dp, car, track, gates, prev, clock, 0.25);
    };

    // Cross start line first time -> starts Lap 1
    let started = false;
    for (let s = start.s; s < track.totalLength; s += 10) {
      const ev = stepCar(s);
      if (ev.some((e) => e.type === 'lap_start' && e.lap === 1)) started = true;
    }
    const evStart = stepCar(8);
    if (evStart.some((e) => e.type === 'lap_start' && e.lap === 1)) started = true;
    expect(started).toBe(true);
    expect(dp.lap).toBe(1);

    // Drive 3 full laps (crossing gate 0 three times)
    let lapsCompleted = 0;
    let finished = false;
    for (let lapRun = 0; lapRun < 3; lapRun++) {
      for (let s = 20; s < track.totalLength; s += 14) {
        const ev = stepCar(s);
        if (ev.some((e) => e.type === 'lap_complete')) lapsCompleted++;
        if (ev.some((e) => e.type === 'race_finish')) finished = true;
      }
      const evFinish = stepCar(8);
      if (evFinish.some((e) => e.type === 'lap_complete')) lapsCompleted++;
      if (evFinish.some((e) => e.type === 'race_finish')) finished = true;
    }

    expect(lapsCompleted).toBe(3);
    expect(finished).toBe(true);
    expect(dp.finished).toBe(true);
    expect(dp.finishTime).not.toBeNull();
  });

  it('ignores reverse crossings and catches skipped gates / corner cuts', () => {
    const start = track.poseAt(10, 0);
    const car = createVehicleState(VEYRA_S6_CONFIG, 'p', 'Cut', true, start.x, start.y, start.z, start.yaw, 10);
    const dp = createDriverProgress('p', 'Cut', '27', true, 'time_trial', 0, { ...start, s: 10 }, track);
    // Simulate already crossed line
    dp.startedLap = true;
    dp.lap = 1;
    dp.nextGateIndex = 1;

    // Cross backwards across s=0
    const back = track.poseAt(track.totalLength - 10, 0);
    car.x = back.x;
    car.z = back.z;
    car.trackS = track.totalLength - 10;
    updateDriverProgress(dp, car, track, gates, 1, 2, 1);
    expect(dp.lap).toBe(1);
    expect(dp.finished).toBe(false);

    // Jump directly over gate 1 across gate 2
    const g2 = gates[2];
    dp.prevX = g2.x - g2.tx * 5;
    dp.prevZ = g2.z - g2.tz * 5;
    car.x = g2.x + g2.tx * 5;
    car.z = g2.z + g2.tz * 5;
    car.trackS = g2.s + 5;
    const ev = updateDriverProgress(dp, car, track, gates, 2, 3, 1);
    expect(ev.some((e) => e.type === 'missed_gate')).toBe(true);
    expect(dp.lapInvalid).toBe(true);
  });

  it('freezes race standings strictly by finishTime once finished and handles seam ordering', () => {
    const a = createDriverProgress('a', 'A', '1', false, 'quick_race', 3, grid[0], track);
    const b = createDriverProgress('b', 'B', '2', true, 'quick_race', 3, grid[1], track);
    a.finished = true;
    a.finishTime = 240.12;
    b.finished = true;
    b.finishTime = 238.55;
    const sorted = sortStandings([a, b]);
    expect(sorted[0].id).toBe('b');
    expect(sorted[0].finishRank).toBe(1);
    expect(sorted[1].id).toBe('a');
    expect(sorted[1].finishRank).toBe(2);
  });

  it('interpolates ghost recording smoothly and fades when overlapping player', () => {
    const rec = new GhostRecorder();
    for (let t = 0; t <= 10; t += 0.1) {
      rec.record(t, t * 2, 8, -t * 30, 0, t * 30, 0, 0);
    }
    const ghost = rec.finalize(track.version, 'test', 10, [3, 3, 4]);
    const farPose = interpolateGhost(ghost, 2.55, 500, 500);
    expect(farPose).not.toBeNull();
    expect(farPose!.alpha).toBe(1);
    expect(farPose!.z).toBeCloseTo(-2.55 * 30, 0);

    const overlapPose = interpolateGhost(ghost, 2.55, farPose!.x, farPose!.z);
    expect(overlapPose!.alpha).toBe(0);

    const delta = computeGhostDeltaAtS(ghost, 3.4, 90);
    expect(delta).not.toBeNull();
    expect(delta!).toBeCloseTo(0.4, 1);
  });

  it('recovers car safely behind last valid progress with invulnerability and marks TT lap invalid', () => {
    const p = track.poseAt(400, 0);
    const car = createVehicleState(VEYRA_S6_CONFIG, 'p', 'Rec', true, p.x, p.y, p.z, p.yaw, 400);
    const otherP = track.poseAt(386, 0);
    const other = createVehicleState(VEYRA_S6_CONFIG, 'o', 'Other', false, otherP.x, otherP.y, otherP.z, otherP.yaw, 386);
    const dp = createDriverProgress('p', 'Rec', '27', true, 'time_trial', 0, { ...p, s: 400 }, track);
    dp.startedLap = true;
    dp.lastSafePose = { ...p, s: 400, gateIndex: 4 };

    recoverVehicle(dp, car, [car, other], track, gates);
    expect(car.invulnerableTimer).toBeGreaterThan(2.0);
    expect(dp.lapInvalid).toBe(true);
    // Offset laterally away from blocking car
    const sep = Math.hypot(car.x - other.x, car.z - other.z);
    expect(sep).toBeGreaterThan(2.4);
  });
});
