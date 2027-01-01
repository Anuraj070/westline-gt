import * as THREE from 'three';
import { DEFAULT_ASSISTS } from '../config/assistConfig.ts';
import { resolveBarrierCollision, resolveCarCollisions } from '../physics/collisions.ts';
import { stepVehicle, type VehicleState, type VehicleInput } from '../physics/vehicle.ts';
import { updateSlipstreamField } from '../render/raceEffects.ts';
import { updateDriverProgress, type DriverProgress } from './rules.ts';
import type { TrackModel } from '../track/trackModel.ts';
import { buildGridSlots, type Gate } from '../track/gates.ts';

export const roomCapacity = 8;
export function raceGrid(track: TrackModel) {
  const slots = buildGridSlots(track);
  while (slots.length < roomCapacity) {
    const i = slots.length,
      s = track.totalLength - 12 - 8 * i,
      d = i % 2 ? 2.75 : -2.75;
    slots.push({ ...track.poseAt(s, d), s, d, position: i + 1 });
  }
  return slots;
}

// Each protection wall is a line of tyre bundles. Rendering, AI and contacts
// use the same surveyed positions. The centre lane stays open for recovery.
const layouts = [
  [
    [615, -1],
    [1490, 1],
    [2340, -1],
  ],
  [
    [750, 1],
    [893, -1],
    [1600, 1],
    [2420, -1],
  ],
  [
    [550, 1],
    [1150, -1],
    [1660, 1],
    [2455, -1],
  ],
];
export function makeBarriers(track: TrackModel, index: number) {
  return layouts[index].map(([s, side]) => {
    const stacks = Array.from({ length: 34 }, (_, i) => {
      const along = i * 0.74 - 16;
      const d = side * (3.52 + 3.65 * THREE.MathUtils.smoothstep(Math.abs(along + 3), 3, 13));
      return { ...track.poseAt(s + along, d), d, s: s + along };
    });
    return { s, side, stacks };
  });
}
export function contact(car: VehicleState, track: TrackModel, walls: ReturnType<typeof makeBarriers>) {
  resolveBarrierCollision(car, track);
  for (const wall of walls) {
    if (Math.abs(car.trackS - wall.s) > 21 || wall.side * car.trackD < 0.45) continue;
    const cs = Math.cos(car.yaw),
      sn = Math.sin(car.yaw);
    const halfW = car.config.width * 0.49,
      halfL = car.config.length * 0.485;
    let deepest = 0,
      nx = 0,
      nz = 0;
    for (const stack of wall.stacks) {
      const dx = stack.x - car.x,
        dz = stack.z - car.z;
      if (dx * dx + dz * dz > 12) continue;
      const lateral = dx * cs - dz * sn,
        longitudinal = dx * sn + dz * cs;
      const u = THREE.MathUtils.clamp(lateral, -halfW, halfW) - lateral;
      const v = THREE.MathUtils.clamp(longitudinal, -halfL, halfL) - longitudinal;
      const dist = Math.hypot(u, v);
      if (dist >= 0.39 - deepest) continue;
      deepest = 0.39 - dist;
      if (dist > 0.0001) {
        nx = (u * cs + v * sn) / dist;
        nz = (v * cs - u * sn) / dist;
      } else {
        const right = track.sampleAt(car.trackS).right;
        nx = -wall.side * right.x;
        nz = -wall.side * right.z;
      }
    }
    if (!deepest) continue;
    car.x += nx * (deepest + 0.008);
    car.z += nz * (deepest + 0.008);
    const impact = Math.max(0, -car.worldVx * nx - car.worldVz * nz);
    const friction = 1 - Math.min(0.21, impact * 0.012);
    car.worldVx = (car.worldVx + nx * impact * 1.13) * friction;
    car.worldVz = (car.worldVz + nz * impact * 1.13) * friction;
    car.vx = -sn * car.worldVx - cs * car.worldVz;
    car.vy = cs * car.worldVx - sn * car.worldVz;
    car.speed = Math.hypot(car.vx, car.vy);
    car.yawRate *= 0.63;
    car.wallScrapeIntensity = Math.max(car.wallScrapeIntensity, 0.45);
    car.impactIntensity = Math.max(car.impactIntensity, Math.min(1, impact / 13));
  }
}

// Compound data is tuned for short races. Wear is a fraction of a set's useful life.
export const compounds = [
  { name: 'Soft', code: 'S', colour: '#ff635a', grip: 1.055, life: 7200 },
  { name: 'Medium', code: 'M', colour: '#ffce45', grip: 1, life: 11900 },
  { name: 'Hard', code: 'H', colour: '#f9fbff', grip: 0.966, life: 16300 },
  { name: 'Wet', code: 'W', colour: '#59bcff', grip: 0.91, life: 11100 },
];
export interface PitRun {
  distance: number;
  from: number;
  box: number;
  service: number;
  done: boolean;
}
export function newStint(car: VehicleState, rain: boolean, compound = rain ? 3 : 1) {
  return {
    base: car.config.tireMuPeak,
    compound,
    next: rain ? 3 : compound === 0 ? 1 : 0,
    wear: 0,
    stops: 0,
    request: false,
    pit: null as PitRun | null,
  };
}
export type Stint = ReturnType<typeof newStint>;
export function stepStint(
  c: VehicleState,
  dp: DriverProgress,
  t: Stint,
  track: TrackModel,
  dt: number,
  rain: boolean | number,
  race: boolean,
  mandatory: boolean,
  index: number,
  traffic: readonly Stint[] = [],
) {
  const wetLevel = typeof rain === 'number' ? rain : rain ? 1 : 0;
  const rubber = compounds[t.compound],
    wet = t.compound === 3;
  const wetAdhesion = wet ? 0.83 : 0.61;
  const adhesion = THREE.MathUtils.lerp(rubber.grip, wetAdhesion, wetLevel);
  const loss = 0.07 * t.wear + 0.22 * THREE.MathUtils.smoothstep(t.wear, 0.56, 1);
  c.config.tireMuPeak = t.base * adhesion * (1 - loss);
  if (!race || c.holdOnGrid || dp.finished) return false;
  if (!t.pit) {
    const load =
      0.82 +
      Math.min(0.38, Math.abs(c.latAccel) * 0.024) +
      Math.min(0.8, c.totalSlipIntensity * 0.72) +
      0.14 * c.brake;
    t.wear = Math.min(1, t.wear + (dt * c.speed * load * (wet && wetLevel < 0.25 ? 2.2 : 1)) / rubber.life);
    const distance = c.trackS - track.totalLength;
    if (dp.lap >= dp.totalLaps) t.request = false;
    const auto = mandatory && !t.stops && dp.lap >= dp.totalLaps - 1;
    if (
      !dp.startedLap ||
      dp.lastGateIndex < 2 ||
      dp.lap >= dp.totalLaps ||
      dp.missedGateIndex !== null ||
      distance < -210 ||
      distance > -188 ||
      c.vx < 1 ||
      (!t.request && !auto)
    )
      return false;
    t.pit = { distance, from: c.trackD, box: -(20 + index * 10), service: 2.8, done: false };
    t.request = false;
  }
  // Drive the actual pit path, including the timing line, under the limiter.
  const pit = t.pit;
  const remaining = pit.box - pit.distance;
  const stopped = !pit.done && remaining <= 0.001;
  const speedLimit = 22.22;
  const limit = pit.distance < -110 ? Math.sqrt(speedLimit ** 2 + 2 * 15 * (-110 - pit.distance)) : speedLimit;
  const target = pit.done ? limit : Math.min(limit, Math.sqrt(Math.max(0, 2 * 12 * remaining)));
  let v = stopped ? 0 : Math.min(target, c.speed + dt * 7.8);
  for (const other of traffic) {
    if (other === t || !other.pit) continue;
    const gap = other.pit.distance - pit.distance;
    if (gap > 0 || (gap === 0 && other.pit.box > pit.box)) {
      v = Math.min(v, Math.sqrt(Math.max(0, 2 * 11 * (gap - 6.4))));
    }
  }
  if (stopped) {
    pit.service -= dt;
    if (pit.service <= 0) {
      t.compound = t.next;
      t.stops++;
      t.wear = 0;
      pit.done = true;
    }
  }
  pit.distance = pit.done ? pit.distance + v * dt : Math.min(pit.box, pit.distance + v * dt);
  const s = pit.distance,
    smooth = THREE.MathUtils.smoothstep;
  const lateral = (m: number) =>
    THREE.MathUtils.lerp(pit.from, 12.64, smooth(m, -188, -110)) - 9.64 * smooth(m, 32, 126);
  const d = lateral(s),
    pose = track.poseAt(track.wrapS(s), d);
  const yaw = pose.yaw - Math.atan((lateral(s + 1) - lateral(s - 1)) * 0.5);
  const braking = v < c.speed || stopped;
  Object.assign(c, {
    trackS: track.wrapS(s),
    trackD: d,
    x: pose.x,
    z: pose.z,
    y: pose.y + (stopped ? 0.062 * Math.sin((Math.PI * Math.max(0, pit.service)) / 2.8) : 0),
    yaw,
    vx: v,
    vy: 0,
    yawRate: 0,
    worldVx: -Math.sin(yaw) * v,
    worldVz: -Math.cos(yaw) * v,
    speed: v,
    gear: v > 16 ? 2 : 1,
    rpm: 1500 + v * 190,
    steerAngle: 0,
    throttle: braking ? 0 : 0.32,
    brake: braking ? 1 : 0,
    brakeLightsOn: braking,
    visualPitch: 0,
    visualRoll: 0,
    roadPitch: 0,
    roadRoll: 0,
    totalSlipIntensity: 0,
    impactIntensity: 0,
    wallScrapeIntensity: 0,
    wheelsOffAsphalt: 0,
    curbRumble: 0,
    primarySurface: 'asphalt',
  });
  for (let i = 0; i < 4; i++) c.wheelSpin[i] += (v * dt) / c.config.wheelRadius;
  if (s >= 126) {
    t.pit = null;
    c.invulnerableTimer = 1;
  }
  return true;
}

// A single race tick for the WebSocket/HTTP server, standalone LAN and browser host.
// Driver indices never change during a race, including after disconnects.
interface GridDriver {
  car?: VehicleState;
  dp?: DriverProgress;
  stint?: Stint;
  input: VehicleInput;
  last: number;
  retired: boolean;
}
export function stepGrid(
  drivers: GridDriver[],
  track: TrackModel,
  gates: Gate[],
  walls: ReturnType<typeof makeBarriers>,
  dt: number,
  clock: number,
  rain: boolean,
  now: number,
) {
  const active = drivers.filter(
    (p): p is Required<GridDriver> => !!p.car && !!p.stint && !!p.dp && !p.retired && !p.dp.finished,
  );
  const traffic = active.map((p) => p.stint);
  updateSlipstreamField(
    active.filter((p) => !p.stint.pit).map((p) => p.car),
    track,
    dt,
  );
  for (const p of active) {
    const { car, dp, stint } = p;
    car.holdOnGrid = clock < 0;
    if (now - p.last > 1000)
      p.input = {
        throttle: 0,
        steer: 0,
        brake: 0.45,
        handbrake: 0,
        shiftUp: false,
        shiftDown: false,
        boost: false,
      };
    if (stepStint(car, dp, stint, track, dt, rain, true, false, drivers.indexOf(p), traffic)) continue;
    stepVehicle(car, p.input, track, DEFAULT_ASSISTS, dt);
    contact(car, track, walls);
  }
  resolveCarCollisions(active.filter((p) => !p.stint.pit).map((p) => p.car));
  if (clock < 0) return false;
  for (const { car, dp } of active) updateDriverProgress(dp, car, track, gates, clock - dt, clock, dt);
  return active.some((p) => p.dp.finished);
}
