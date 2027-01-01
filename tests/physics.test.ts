import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSISTS } from '../src/config/assistConfig.ts';
import { VEYRA_S6_CONFIG } from '../src/config/vehicleConfig.ts';
import { resolveBarrierCollision } from '../src/physics/collisions.ts';
import { FIXED_DT, FixedStepLoop } from '../src/physics/simulation.ts';
import { createVehicleState, stepVehicle, type VehicleInput } from '../src/physics/vehicle.ts';
import { TrackModel } from '../src/track/trackModel.ts';

const neutralInput: VehicleInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: 0,
  shiftUp: false,
  shiftDown: false,
};

describe('Veyra S6 Physics Calibration & Stability', () => {
  const track = new TrackModel();

  it('meets flat-stretch 0-100 km/h (target ~4.5-5.5 s) and 100-0 km/h braking (target ~34-40 m)', () => {
    const car = createVehicleState(VEYRA_S6_CONFIG, 'p', 'Test', true, 0, 0, 0, 0, 0);
    let t = 0;
    let timeTo100 = -1;
    let prevX = car.z;
    void prevX;

    while (t < 10) {
      stepVehicle(car, { ...neutralInput, throttle: 1 }, track, DEFAULT_ASSISTS, FIXED_DT, true);
      t += FIXED_DT;
      if (timeTo100 < 0 && car.speed * 3.6 >= 100) {
        timeTo100 = t;
        break;
      }
    }

    // Measure braking from exactly 100 km/h (27.7778 m/s) to rest
    const brakeCar = createVehicleState(VEYRA_S6_CONFIG, 'b', 'Brake', true, 0, 0, 0, 0, 0);
    brakeCar.vx = 100 / 3.6;
    brakeCar.speed = brakeCar.vx;
    brakeCar.gear = 3;
    brakeCar.rpm = 4600;
    const startZ = brakeCar.z;
    let bt = 0;
    while (bt < 6 && brakeCar.speed > 0.1) {
      stepVehicle(brakeCar, { ...neutralInput, brake: 1 }, track, DEFAULT_ASSISTS, FIXED_DT, true);
      bt += FIXED_DT;
    }
    const brakeDist = Math.abs(brakeCar.z - startZ);

    console.log(
      `[PHYSICS MEASURE] 0-100 km/h=${timeTo100.toFixed(2)}s (target 4.5-5.5s), 100-0 km/h=${brakeDist.toFixed(2)}m (target 34-40m)`,
    );

    expect(timeTo100).toBeGreaterThan(4.2);
    expect(timeTo100).toBeLessThan(5.8);
    expect(brakeDist).toBeGreaterThan(32);
    expect(brakeDist).toBeLessThan(43);
  });

  it('is deterministic across 30, 60, and 120 FPS render pacing at the same simulation tick', () => {
    const runAtFps = (fps: number) => {
      const car = createVehicleState(VEYRA_S6_CONFIG, 'p', 'Det', true, 0, 0, 0, 0, 0);
      const loop = new FixedStepLoop();
      const targetTicks = 720; // 6.0 seconds
      const frameDt = 1 / fps;

      while (loop.totalTicks < targetTicks) {
        loop.advance(frameDt, (dt) => {
          const simT = loop.totalTicks * dt;
          const steer = simT > 2.0 && simT < 3.5 ? 0.35 : simT >= 3.5 && simT < 5.0 ? -0.35 : 0;
          const throttle = simT < 4.8 ? 1 : 0;
          const brake = simT >= 4.8 ? 0.85 : 0;
          stepVehicle(car, { ...neutralInput, throttle, brake, steer }, track, DEFAULT_ASSISTS, dt, true);
        });
      }
      return { x: car.x, z: car.z, yaw: car.yaw, speed: car.speed, ticks: loop.totalTicks };
    };

    const r30 = runAtFps(30);
    const r60 = runAtFps(60);
    const r120 = runAtFps(120);

    expect(r30.ticks).toBe(r60.ticks);
    expect(r60.ticks).toBe(r120.ticks);
    expect(Math.abs(r30.x - r120.x)).toBeLessThan(1e-5);
    expect(Math.abs(r30.z - r120.z)).toBeLessThan(1e-5);
    expect(Math.abs(r30.yaw - r120.yaw)).toBeLessThan(1e-5);
    expect(Math.abs(r30.speed - r120.speed)).toBeLessThan(1e-5);
  });

  it('handles full-lock low-speed turn, mid-corner throttle lift, grass re-entry, and wall impacts safely', () => {
    // 1. Full-lock parking-speed U-turn
    const uCar = createVehicleState(VEYRA_S6_CONFIG, 'u', 'Uturn', true, 0, 0, 0, 0, 0);
    for (let i = 0; i < 660; i++) {
      stepVehicle(uCar, { ...neutralInput, throttle: 0.28, steer: 1.0 }, track, DEFAULT_ASSISTS, FIXED_DT, true);
    }
    expect(Math.abs(uCar.yaw)).toBeGreaterThan(2.5); // cleanly rotated > 143 deg
    expect(Number.isFinite(uCar.x) && Number.isFinite(uCar.z)).toBe(true);

    // 2. Glancing wall strike scrubs speed without launching/embedding
    const wPose = track.poseAt(120, 7.6);
    const wCar = createVehicleState(VEYRA_S6_CONFIG, 'w', 'Wall', true, wPose.x, wPose.y, wPose.z, wPose.yaw - 0.14, 120);
    wCar.vx = 40;
    wCar.worldVx = -Math.sin(wCar.yaw) * 40;
    wCar.worldVz = -Math.cos(wCar.yaw) * 40;
    wCar.speed = 40;
    let wallHits = 0;
    for (let i = 0; i < 120; i++) {
      stepVehicle(wCar, { ...neutralInput, throttle: 0.2 }, track, DEFAULT_ASSISTS, FIXED_DT);
      if (resolveBarrierCollision(wCar, track)) wallHits++;
    }
    expect(wallHits).toBeGreaterThan(0);
    expect(wCar.trackD).toBeLessThan(wCar.barrierRight + 0.1);
    expect(wCar.speed).toBeLessThan(40);
    expect(wCar.speed).toBeGreaterThan(10);

    // 3. High-speed direct impact never tunnels or produces NaN
    const hPose = track.poseAt(120, 0);
    const hCar = createVehicleState(VEYRA_S6_CONFIG, 'h', 'Hit', true, hPose.x, hPose.y, hPose.z, hPose.yaw - Math.PI / 2, 120);
    hCar.vx = 55;
    hCar.worldVx = -Math.sin(hCar.yaw) * 55;
    hCar.worldVz = -Math.cos(hCar.yaw) * 55;
    for (let i = 0; i < 180; i++) {
      stepVehicle(hCar, neutralInput, track, DEFAULT_ASSISTS, FIXED_DT);
      resolveBarrierCollision(hCar, track);
    }
    expect(Math.abs(hCar.trackD)).toBeLessThan(hCar.barrierRight + 0.5);
    expect(Number.isFinite(hCar.x) && Number.isFinite(hCar.speed)).toBe(true);
    expect(hCar.speed).toBeLessThan(20);
  });

  it('prevents over-revving on manual downshift and enforces reverse hold rule in automatic', () => {
    const mCar = createVehicleState(VEYRA_S6_CONFIG, 'm', 'Man', true, 0, 0, 0, 0, 0);
    mCar.vx = 50; // ~180 km/h
    mCar.gear = 4;
    mCar.rpm = 6200;
    const manualAssists = { ...DEFAULT_ASSISTS, transmission: 'manual' as const };
    stepVehicle(mCar, { ...neutralInput, shiftDown: true }, track, manualAssists, FIXED_DT, true);
    // Dropping 4 -> 3 at 180 km/h would exceed redline; must stay in 4th
    expect(mCar.gear).toBe(4);

    // Auto reverse: braking down from speed requires release before engaging reverse
    const aCar = createVehicleState(VEYRA_S6_CONFIG, 'a', 'Auto', true, 0, 0, 0, 0, 0);
    aCar.vx = 5.0;
    for (let i = 0; i < 240; i++) {
      stepVehicle(aCar, { ...neutralInput, brake: 1 }, track, DEFAULT_ASSISTS, FIXED_DT, true);
    }
    expect(aCar.gear).toBe(1); // still holding brake after stopping from speed
    // Release brake
    for (let i = 0; i < 10; i++) {
      stepVehicle(aCar, neutralInput, track, DEFAULT_ASSISTS, FIXED_DT, true);
    }
    // Fresh hold engages reverse
    for (let i = 0; i < 80; i++) {
      stepVehicle(aCar, { ...neutralInput, brake: 1 }, track, DEFAULT_ASSISTS, FIXED_DT, true);
    }
    expect(aCar.gear).toBe(-1);
  });

  it('activates Formula DRS on fast straights, deploys/harvests ERS boost, heats brake discs, and triggers downshift backfire', () => {
    const fCfg = { ...VEYRA_S6_CONFIG, id: 'aero-r1', mass: 862, downforceArea: 2.18 };
    const pose = track.poseAt(120, 0); // straight section
    const fCar = createVehicleState(fCfg, 'f', 'Formula', true, pose.x, pose.y, pose.z, pose.yaw, 120);
    fCar.vx = 52;
    fCar.speed = 52;
    fCar.gear = 5;
    fCar.rpm = 6900;

    // Straight full throttle + ERS boost -> DRS opens & ERS deploys
    for (let i = 0; i < 30; i++) {
      stepVehicle(fCar, { ...neutralInput, throttle: 1, boost: true }, track, DEFAULT_ASSISTS, FIXED_DT);
    }
    expect(fCar.drsOpen).toBe(true);
    expect(fCar.ersDeploying).toBe(true);
    expect(fCar.ersCharge).toBeLessThan(1.0);
    const depletedCharge = fCar.ersCharge;

    // Hard braking + manual downshift -> DRS snaps shut, brake discs heat up, ERS harvests, backfire pops!
    const manualAssists = { ...DEFAULT_ASSISTS, transmission: 'manual' as const };
    stepVehicle(fCar, { ...neutralInput, brake: 1, shiftDown: true }, track, manualAssists, FIXED_DT);
    expect(fCar.drsOpen).toBe(false);
    expect(fCar.backfireTimer).toBeGreaterThan(0.05);

    for (let i = 0; i < 45; i++) {
      stepVehicle(fCar, { ...neutralInput, brake: 1 }, track, manualAssists, FIXED_DT);
    }
    expect(fCar.brakeDiscTemp).toBeGreaterThan(0.2);
    expect(fCar.ersCharge).toBeGreaterThan(depletedCharge);
  });
});
