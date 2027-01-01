import { SECTOR_1_S, SECTOR_2_S } from '../config/trackData.ts';
import type { Gate } from '../track/gates.ts';
import type { TrackModel } from '../track/trackModel.ts';
import type { VehicleState } from '../physics/vehicle.ts';

export type RaceMode = 'quick_race' | 'time_trial';

export interface SafePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
  gateIndex: number;
}

export interface DriverProgress {
  id: string;
  name: string;
  number: string;
  isPlayer: boolean;
  totalLaps: number; // 3 for Quick Race, 0/Infinity for Time Trial
  mode: RaceMode;

  // Position along track
  prevX: number;
  prevZ: number;
  prevS: number;
  wrappedS: number;
  lastGateIndex: number; // 0 = finish line, 1..G-1
  nextGateIndex: number;
  unwrappedProgress: number; // strictly legal monotonic progress metric for race order

  // Lap & sector state
  lap: number; // 0 on grid/outlap before first line crossing; 1..totalLaps when racing
  startedLap: boolean; // true once first forward crossing of gate 0 occurred
  currentLapStartTime: number;
  lapTimes: number[];
  bestLapTime: number | null;
  sectorStartTime: number;
  currentSectors: [number | null, number | null, number | null];
  bestSectors: [number | null, number | null, number | null];
  lastCompletedSector: number; // 0, 1, 2
  lastSectorTime: number | null;
  lastSectorDelta: number | null;
  sectorFlashTimer: number;
  lastSectorIndex: number; // 0 before S1, 1 between S1-S2, 2 after S2

  // Finish
  finished: boolean;
  finishTime: number | null;
  finishRank: number | null;

  // Legality / warnings
  wrongWayTimer: number;
  wrongWayActive: boolean;
  offTrackTimer: number;
  missedGateIndex: number | null;
  lapInvalid: boolean;
  lapInvalidReason: string | null;
  lastSafePose: SafePose;
  recoverCount: number;
}

export interface CrossingEvent {
  type: 'lap_start' | 'lap_complete' | 'race_finish' | 'sector' | 'missed_gate';
  driverId: string;
  lap?: number;
  time?: number;
  sector?: number;
  sectorDelta?: number | null;
  valid?: boolean;
}

export function createDriverProgress(
  id: string,
  name: string,
  number: string,
  isPlayer: boolean,
  mode: RaceMode,
  totalLaps: number,
  startPose: { x: number; y: number; z: number; yaw: number; s: number },
  track: TrackModel,
): DriverProgress {
  // Start behind s=0 (e.g. grid at L-44 or Time Trial at L-235)
  const distBehindLine = startPose.s > track.totalLength * 0.5 ? track.totalLength - startPose.s : -startPose.s;
  return {
    id,
    name,
    number,
    isPlayer,
    totalLaps,
    mode,
    prevX: startPose.x,
    prevZ: startPose.z,
    prevS: startPose.s,
    wrappedS: startPose.s,
    lastGateIndex: 0,
    nextGateIndex: 0, // Must cross gate 0 first to start lap 1!
    unwrappedProgress: -Math.max(0, distBehindLine),
    lap: 0,
    startedLap: false,
    currentLapStartTime: 0,
    lapTimes: [],
    bestLapTime: null,
    sectorStartTime: 0,
    currentSectors: [null, null, null],
    bestSectors: [null, null, null],
    lastCompletedSector: -1,
    lastSectorTime: null,
    lastSectorDelta: null,
    sectorFlashTimer: 0,
    lastSectorIndex: 2,
    finished: false,
    finishTime: null,
    finishRank: null,
    wrongWayTimer: 0,
    wrongWayActive: false,
    offTrackTimer: 0,
    missedGateIndex: null,
    lapInvalid: false,
    lapInvalidReason: null,
    lastSafePose: { ...startPose, gateIndex: 0 },
    recoverCount: 0,
  };
}

function segmentCrossesGate(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  gate: Gate,
): { crossedForward: boolean; crossedBackward: boolean; t: number; lateral: number } {
  const prevDot = (px - gate.x) * gate.tx + (pz - gate.z) * gate.tz;
  const currDot = (cx - gate.x) * gate.tx + (cz - gate.z) * gate.tz;
  if (prevDot < 0 && currDot >= 0) {
    const denom = currDot - prevDot;
    const t = denom > 1e-8 ? -prevDot / denom : 0;
    const ix = px + (cx - px) * t;
    const iz = pz + (cz - pz) * t;
    const lateral = (ix - gate.x) * gate.rx + (iz - gate.z) * gate.rz;
    return { crossedForward: Math.abs(lateral) <= gate.halfWidth, crossedBackward: false, t, lateral };
  }
  if (prevDot >= 0 && currDot < 0) {
    const denom = prevDot - currDot;
    const t = denom > 1e-8 ? prevDot / denom : 0;
    const ix = px + (cx - px) * t;
    const iz = pz + (cz - pz) * t;
    const lateral = (ix - gate.x) * gate.rx + (iz - gate.z) * gate.rz;
    return { crossedForward: false, crossedBackward: Math.abs(lateral) <= gate.halfWidth, t, lateral };
  }
  return { crossedForward: false, crossedBackward: false, t: 0, lateral: 0 };
}

function getSectorIndex(s: number): number {
  if (s < SECTOR_1_S) return 0;
  if (s < SECTOR_2_S) return 1;
  return 2;
}

export function updateDriverProgress(
  dp: DriverProgress,
  car: VehicleState,
  track: TrackModel,
  gates: Gate[],
  prevClock: number,
  currClock: number,
  dt: number,
  referenceBestSectors?: [number | null, number | null, number | null] | null,
): CrossingEvent[] {
  const events: CrossingEvent[] = [];
  if (dp.sectorFlashTimer > 0) dp.sectorFlashTimer = Math.max(0, dp.sectorFlashTimer - dt);

  const L = track.totalLength;
  const cx = car.x;
  const cz = car.z;
  const sNow = car.trackS;
  const deltaS = track.deltaS(dp.prevS, sNow);

  dp.wrappedS = sNow;

  // Save safe recovery pose periodically when cleanly on track & moving forward
  const sample = track.sampleAt(sNow);
  const tL = Math.hypot(sample.tangent.x, sample.tangent.z) || 1;
  const headingDot =
    (-Math.sin(car.yaw) * sample.tangent.x) / tL + (-Math.cos(car.yaw) * sample.tangent.z) / tL;

  if (car.primarySurface === 'asphalt' && headingDot > 0.55 && Math.abs(car.trackD) < 5.0 && dp.missedGateIndex === null) {
    dp.lastSafePose = {
      x: sample.pos.x + (sample.right.x / (Math.hypot(sample.right.x, sample.right.z) || 1)) * 0,
      y: sample.pos.y,
      z: sample.pos.z + (sample.right.z / (Math.hypot(sample.right.x, sample.right.z) || 1)) * 0,
      yaw: Math.atan2(-sample.tangent.x, -sample.tangent.z),
      s: sNow,
      gateIndex: dp.lastGateIndex,
    };
  }

  // Wrong-way warning with short delay (only after race clock running & moving)
  if (!dp.finished && currClock > 0.5 && car.speed > 2.2 && headingDot < -0.35) {
    dp.wrongWayTimer += dt;
    if (dp.wrongWayTimer >= 0.85) dp.wrongWayActive = true;
  } else {
    dp.wrongWayTimer = Math.max(0, dp.wrongWayTimer - dt * 2.5);
    if (dp.wrongWayTimer < 0.25) dp.wrongWayActive = false;
  }

  // Sustained four-wheels-off shortcut detection in Time Trial
  if (dp.startedLap && !dp.finished && car.wheelsOffAsphalt >= 4 && car.speed > 6.5) {
    dp.offTrackTimer += dt;
    if (dp.mode === 'time_trial' && dp.offTrackTimer > 1.15 && !dp.lapInvalid) {
      dp.lapInvalid = true;
      dp.lapInvalidReason = 'Off-track shortcut (4 wheels off)';
    }
  } else {
    dp.offTrackTimer = Math.max(0, dp.offTrackTimer - dt * 2.0);
  }

  // Check directional crossings of ordered gates
  const numGates = gates.length;
  const expectedGate = gates[dp.nextGateIndex];
  const expCross = segmentCrossesGate(dp.prevX, dp.prevZ, cx, cz, expectedGate);

  if (expCross.crossedForward) {
    const crossTime = prevClock + (currClock - prevClock) * expCross.t;
    dp.lastGateIndex = expectedGate.index;
    dp.nextGateIndex = (expectedGate.index + 1) % numGates;

    if (dp.missedGateIndex === expectedGate.index) {
      dp.missedGateIndex = null;
    }

    if (expectedGate.isFinishLine) {
      if (!dp.startedLap) {
        // First crossing from grid/outlap starts lap 1
        dp.startedLap = true;
        dp.lap = 1;
        dp.currentLapStartTime = crossTime;
        dp.sectorStartTime = crossTime;
        dp.currentSectors = [null, null, null];
        dp.lastSectorIndex = 0;
        dp.lapInvalid = false;
        dp.lapInvalidReason = null;
        dp.missedGateIndex = null;
        events.push({ type: 'lap_start', driverId: dp.id, lap: 1, time: crossTime });
      } else if (!dp.finished && dp.missedGateIndex === null) {
        // Complete current lap!
        const lapTime = crossTime - dp.currentLapStartTime;
        const s3Time = crossTime - dp.sectorStartTime;
        dp.currentSectors[2] = s3Time;
        dp.lastCompletedSector = 2;
        dp.lastSectorTime = s3Time;
        const refS3 = referenceBestSectors ? referenceBestSectors[2] : dp.bestSectors[2];
        dp.lastSectorDelta = refS3 !== null ? s3Time - refS3 : null;
        dp.sectorFlashTimer = 3.2;

        const valid = !dp.lapInvalid && lapTime > 20;
        if (valid) {
          dp.lapTimes.push(lapTime);
          if (dp.bestLapTime === null || lapTime < dp.bestLapTime) {
            dp.bestLapTime = lapTime;
          }
          for (let sIdx = 0; sIdx < 3; sIdx++) {
            const st = dp.currentSectors[sIdx];
            if (st !== null && (dp.bestSectors[sIdx] === null || st < dp.bestSectors[sIdx]!)) {
              dp.bestSectors[sIdx] = st;
            }
          }
        } else {
          dp.lapTimes.push(lapTime);
        }

        events.push({
          type: 'lap_complete',
          driverId: dp.id,
          lap: dp.lap,
          time: lapTime,
          valid,
        });

        if (dp.mode === 'quick_race' && dp.lap >= dp.totalLaps) {
          dp.finished = true;
          dp.finishTime = crossTime;
          events.push({ type: 'race_finish', driverId: dp.id, time: crossTime });
        } else {
          dp.lap++;
          dp.currentLapStartTime = crossTime;
          dp.sectorStartTime = crossTime;
          dp.currentSectors = [null, null, null];
          dp.lastSectorIndex = 0;
          dp.lapInvalid = false;
          dp.lapInvalidReason = null;
          events.push({ type: 'lap_start', driverId: dp.id, lap: dp.lap, time: crossTime });
        }
      }
    }
  } else if (dp.startedLap && !dp.finished && dp.missedGateIndex === null) {
    // Check if driver skipped ahead to gate +1 or +2 (corner cut / missed gate)
    for (let skip = 1; skip <= 2; skip++) {
      const aheadIdx = (dp.nextGateIndex + skip) % numGates;
      const aheadGate = gates[aheadIdx];
      if (aheadGate.isFinishLine) continue;
      const hit = segmentCrossesGate(dp.prevX, dp.prevZ, cx, cz, aheadGate);
      if (hit.crossedForward) {
        dp.missedGateIndex = dp.nextGateIndex;
        if (dp.mode === 'time_trial') {
          dp.lapInvalid = true;
          dp.lapInvalidReason = 'Missed gate / corner cut';
        }
        events.push({ type: 'missed_gate', driverId: dp.id });
        break;
      }
    }
  }

  // Sector crossings (S1 around 950m, S2 around 2120m)
  if (dp.startedLap && !dp.finished) {
    const newSec = getSectorIndex(sNow);
    if (dp.lastSectorIndex === 0 && newSec === 1 && deltaS > 0) {
      const frac = clamp((SECTOR_1_S - dp.prevS) / Math.max(1e-4, deltaS), 0, 1);
      const tCross = prevClock + (currClock - prevClock) * frac;
      const secTime = tCross - dp.sectorStartTime;
      dp.currentSectors[0] = secTime;
      dp.sectorStartTime = tCross;
      dp.lastCompletedSector = 0;
      dp.lastSectorTime = secTime;
      const ref = referenceBestSectors ? referenceBestSectors[0] : dp.bestSectors[0];
      dp.lastSectorDelta = ref !== null ? secTime - ref : null;
      dp.sectorFlashTimer = 3.0;
      dp.lastSectorIndex = 1;
      events.push({ type: 'sector', driverId: dp.id, sector: 0, time: secTime, sectorDelta: dp.lastSectorDelta });
    } else if (dp.lastSectorIndex === 1 && newSec === 2 && deltaS > 0) {
      const frac = clamp((SECTOR_2_S - dp.prevS) / Math.max(1e-4, deltaS), 0, 1);
      const tCross = prevClock + (currClock - prevClock) * frac;
      const secTime = tCross - dp.sectorStartTime;
      dp.currentSectors[1] = secTime;
      dp.sectorStartTime = tCross;
      dp.lastCompletedSector = 1;
      dp.lastSectorTime = secTime;
      const ref = referenceBestSectors ? referenceBestSectors[1] : dp.bestSectors[1];
      dp.lastSectorDelta = ref !== null ? secTime - ref : null;
      dp.sectorFlashTimer = 3.0;
      dp.lastSectorIndex = 2;
      events.push({ type: 'sector', driverId: dp.id, sector: 1, time: secTime, sectorDelta: dp.lastSectorDelta });
    }
  }

  // Compute monotonic seam-safe unwrapped progress for live standings
  if (!dp.startedLap) {
    // Still behind the line on launch straight
    const distBehind = sNow > L * 0.5 ? L - sNow : -sNow;
    dp.unwrappedProgress = -Math.max(0, distBehind);
  } else if (dp.missedGateIndex !== null) {
    // Cap progress at the missed gate so cutting never grants race positions
    dp.unwrappedProgress = (dp.lap - 1) * L + gates[dp.missedGateIndex].s;
  } else if (dp.finished) {
    dp.unwrappedProgress = dp.totalLaps * L + 1;
  } else {
    // Legal wrapped s within current lap (avoid momentary overshoot right before line crossing)
    const rawS = dp.lastGateIndex >= numGates - 2 && sNow < 60 ? L - 0.1 : sNow;
    dp.unwrappedProgress = (dp.lap - 1) * L + rawS;
  }

  dp.prevX = cx;
  dp.prevZ = cz;
  dp.prevS = sNow;
  return events;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Sorts drivers by official race order: finished drivers are frozen strictly by
 * finish time; active drivers are ordered by unwrapped legal progress.
 */
export function sortStandings(drivers: DriverProgress[]): DriverProgress[] {
  const sorted = [...drivers].sort((a, b) => {
    if (a.finished && b.finished) {
      return (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity);
    }
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.unwrappedProgress - a.unwrappedProgress;
  });
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].finished && sorted[i].finishRank === null) {
      sorted[i].finishRank = i + 1;
    }
  }
  return sorted;
}

/**
 * Computes a safe recovery pose behind the driver's last valid progress,
 * shifting laterally if another car occupies the target spot.
 */
export function recoverVehicle(
  dp: DriverProgress,
  car: VehicleState,
  otherCars: VehicleState[],
  track: TrackModel,
  gates: Gate[],
): void {
  const baseS =
    dp.missedGateIndex !== null
      ? track.wrapS(gates[dp.missedGateIndex].s - 18)
      : track.wrapS(dp.lastSafePose.s - 14);

  // Pick a clear lateral offset (0, -3.2, +3.2, -4.6, +4.6) that maximizes clearance
  const candidates = [0, -3.2, 3.2, -4.6, 4.6];
  let chosenPose = track.poseAt(baseS, 0);
  let bestMinDistSq = -1;
  for (const offset of candidates) {
    const p = track.poseAt(baseS, offset);
    let minDistSq = Infinity;
    for (const other of otherCars) {
      if (other.id === car.id) continue;
      const dx = other.x - p.x;
      const dz = other.z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) minDistSq = dSq;
    }
    if (minDistSq >= 9.0) { // >= 3.0m center-to-center clearance (> 1.92m car width)
      chosenPose = p;
      break;
    }
    if (minDistSq > bestMinDistSq) {
      bestMinDistSq = minDistSq;
      chosenPose = p;
    }
  }

  car.x = chosenPose.x;
  car.y = chosenPose.y;
  car.z = chosenPose.z;
  car.yaw = chosenPose.yaw;
  car.vx = 0;
  car.vy = 0;
  car.yawRate = 0;
  car.worldVx = 0;
  car.worldVz = 0;
  car.speed = 0;
  car.gear = 1;
  car.rpm = car.config.idleRpm;
  car.shiftTimer = 0;
  car.trackS = baseS;
  car.trackD = 0;
  car.invulnerableTimer = 2.6;
  car.visualPitch = 0;
  car.visualRoll = 0;
  car.longAccel = 0;
  car.latAccel = 0;
  car.impactIntensity = 0;
  car.wallScrapeIntensity = 0;

  dp.prevX = chosenPose.x;
  dp.prevZ = chosenPose.z;
  dp.prevS = baseS;
  dp.wrappedS = baseS;
  dp.wrongWayActive = false;
  dp.wrongWayTimer = 0;
  dp.offTrackTimer = 0;
  dp.recoverCount++;

  // If recovering behind a missed gate, clear missed gate flag; in Time Trial, mark lap invalid
  if (dp.missedGateIndex !== null) {
    dp.nextGateIndex = dp.missedGateIndex;
    dp.missedGateIndex = null;
  }
  if (dp.mode === 'time_trial' && dp.startedLap && !dp.lapInvalid) {
    dp.lapInvalid = true;
    dp.lapInvalidReason = 'Vehicle reset during lap';
  }
}
