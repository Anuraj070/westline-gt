import { AI_DIFFICULTY_PROFILES, type AiDifficulty } from '../config/assistConfig.ts';
import type { TrackModel } from '../track/trackModel.ts';
import type { VehicleInput, VehicleState } from '../physics/vehicle.ts';
import type { RacingLinePoint } from './racingLine.ts';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface AiPersonality {
  paceBias: number;
  brakingBias: number;
  lineOffsetBias: number;
  aggression: number;
  defenseSkill: number;
}

export class AiDriver {
  public readonly carId: string;
  private readonly personality: AiPersonality;
  private readonly rng: () => number;

  private laneOffset = 0;
  private laneOffsetTarget = 0;
  private stuckTimer = 0;
  private reverseEscapeTimer = 0;
  private jitterTimer = 0;
  private currentJitter = 0;
  private lockupCooldown = 8.0;
  private lockupWideBias = 0;

  constructor(carId: string, seed: number, index: number) {
    this.carId = carId;
    this.rng = createRng(seed + index * 7919);
    const spread = [-0.032, -0.015, 0.0, 0.016, 0.030];
    this.personality = {
      paceBias: 1.0 + (spread[index % spread.length] ?? 0) + (this.rng() - 0.5) * 0.014,
      brakingBias: 0.94 + this.rng() * 0.12,
      lineOffsetBias: (this.rng() - 0.5) * 0.9,
      aggression: 0.35 + this.rng() * 0.55,
      defenseSkill: 0.3 + this.rng() * 0.65,
    };
  }

  public reset(): void {
    this.laneOffset = 0;
    this.laneOffsetTarget = 0;
    this.stuckTimer = 0;
    this.reverseEscapeTimer = 0;
    this.jitterTimer = 0;
    this.currentJitter = 0;
    this.lockupCooldown = 8.0;
    this.lockupWideBias = 0;
  }

  public computeInput(
    car: VehicleState,
    allCars: VehicleState[],
    track: TrackModel,
    line: RacingLinePoint[],
    difficulty: AiDifficulty,
    dt: number,
  ): VehicleInput {
    if (car.holdOnGrid) {
      const pulse = 0.25 + 0.35 * Math.sin(this.personality.aggression * 10 + performance.now() * 0.008);
      return {
        throttle: clamp(pulse, 0.15, 0.65),
        brake: 0,
        steer: 0,
        handbrake: 0,
        shiftUp: false,
        shiftDown: false,
        boost: false,
      };
    }

    const profile = AI_DIFFICULTY_PROFILES[difficulty];
    const n = line.length;

    this.jitterTimer -= dt;
    if (this.jitterTimer <= 0) {
      this.jitterTimer = 1.6 + this.rng() * 2.2;
      this.currentJitter = (this.rng() - 0.5) * 2 * profile.consistencyJitter;
    }

    if (this.lockupCooldown > 0) this.lockupCooldown -= dt;

    if (this.reverseEscapeTimer > 0) {
      this.reverseEscapeTimer -= dt;
      return {
        throttle: 0,
        brake: 0.85,
        steer: car.trackD > 0 ? 0.6 : -0.6,
        handbrake: 0,
        shiftUp: false,
        shiftDown: false,
        boost: false,
      };
    }

    if (car.speed < 1.2) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.8) {
        this.stuckTimer = 0;
        this.reverseEscapeTimer = 0.9;
      }
    } else {
      this.stuckTimer = 0;
    }

    const lookAheadDist = clamp(9.0 + car.speed * 0.30, 9.0, 29.0);
    const speedLookDist = clamp(12.0 + car.speed * 0.58, 12.0, 48.0);
    const curIdx = Math.floor(track.wrapS(car.trackS) / track.ds) % n;
    const targetIdx = (curIdx + Math.round(lookAheadDist / track.ds)) % n;
    const speedIdx = (curIdx + Math.round(speedLookDist / track.ds)) % n;
    const cornerAheadIdx = (curIdx + Math.round(62 / track.ds)) % n;
    const upcomingCurv = line[cornerAheadIdx].curvature;

    // Spatial awareness: cars ahead (for slipstream tow & passing) AND cars behind (for inside defense & pressure!)
    let desiredPassOffset = this.personality.lineOffsetBias;
    let blockingCarDist = Infinity;
    let blockingCarSpeed = car.speed;
    let blockingCarD = 0;
    let chaserDist = Infinity;
    let overlappingLeft = false;
    let overlappingRight = false;

    for (let i = 0; i < allCars.length; i++) {
      const other = allCars[i];
      if (other.id === car.id) continue;
      const ds = track.deltaS(car.trackS, other.trackS);
      const dd = other.trackD - car.trackD;

      if (Math.abs(ds) < 5.8 && Math.abs(dd) < 3.4) {
        if (dd < 0) overlappingLeft = true;
        else overlappingRight = true;
      }

      if (ds > 2.5 && ds < 40.0 && Math.abs(dd) < 3.2) {
        if (ds < blockingCarDist) {
          blockingCarDist = ds;
          blockingCarSpeed = other.speed;
          blockingCarD = other.trackD;
        }
      }

      if (ds < -2.5 && ds > -22.0 && other.speed >= car.speed - 2.0) {
        if (-ds < chaserDist) chaserDist = -ds;
      }
    }

    const baseLinePt = line[targetIdx];
    const sampleHere = track.sampleAt(car.trackS);
    const maxSafeLat = sampleHere.halfRoadWidth - 1.5;
    const onStraight = Math.abs(sampleHere.curvature) < 0.0032 && Math.abs(upcomingCurv) < 0.0045;

    if (
      onStraight &&
      blockingCarDist >= 17.5 &&
      blockingCarDist < 38.0 &&
      car.speed > 34 &&
      !overlappingLeft &&
      !overlappingRight
    ) {
      // Hunt slipstream tow behind car ahead on fast straights before pulling out!
      desiredPassOffset = clamp(blockingCarD - baseLinePt.offset, -3.2, 3.2);
    } else if (blockingCarDist < 22.0 && this.personality.aggression * profile.overtakeAggression > 0.15) {
      const preferSide = Math.abs(upcomingCurv) > 0.005 ? Math.sign(upcomingCurv) : car.trackD > 0 ? -1 : 1;
      const passOffset = clamp(preferSide * 3.4, -maxSafeLat - baseLinePt.offset, maxSafeLat - baseLinePt.offset);
      const laneBlocked = (preferSide < 0 && overlappingLeft) || (preferSide > 0 && overlappingRight);
      desiredPassOffset = laneBlocked ? 0 : passOffset;
    } else if (
      chaserDist < 17.5 &&
      Math.abs(upcomingCurv) > 0.0065 &&
      !overlappingLeft &&
      !overlappingRight &&
      this.personality.defenseSkill > 0.45
    ) {
      // Proactive inside-line defense approaching a heavy corner when chased closely!
      const insideDir = Math.sign(upcomingCurv); // +right turn => +right inside
      desiredPassOffset = clamp(insideDir * 1.85, -2.6, 2.6);
    } else if (overlappingLeft && !overlappingRight) {
      desiredPassOffset = Math.max(desiredPassOffset, 1.4);
    } else if (overlappingRight && !overlappingLeft) {
      desiredPassOffset = Math.min(desiredPassOffset, -1.4);
    }

    // Occasional human-like front-inside brake lockup under heavy braking pressure
    if (car.aiLockupTimer > 0) {
      desiredPassOffset = clamp(desiredPassOffset + this.lockupWideBias, -3.8, 3.8);
    }

    this.laneOffsetTarget = clamp(desiredPassOffset, -3.8, 3.8);
    this.laneOffset += (this.laneOffsetTarget - this.laneOffset) * clamp(2.8 * dt, 0, 1);

    const targetSample = track.sampleAt(baseLinePt.s);
    const rL = Math.hypot(targetSample.right.x, targetSample.right.z) || 1;
    const totalOffset = clamp(baseLinePt.offset + this.laneOffset, -maxSafeLat, maxSafeLat);
    const tx = targetSample.pos.x + (targetSample.right.x / rL) * totalOffset;
    const tz = targetSample.pos.z + (targetSample.right.z / rL) * totalOffset;

    const fx = -Math.sin(car.yaw);
    const fz = -Math.cos(car.yaw);
    const rx = Math.cos(car.yaw);
    const rz = -Math.sin(car.yaw);

    const dx = tx - car.x;
    const dz = tz - car.z;
    const localFwd = dx * fx + dz * fz;
    const localRight = dx * rx + dz * rz;

    const angleToTarget = Math.atan2(localRight, Math.max(0.5, localFwd));
    const steerGain = clamp(1.95 / (1 + car.speed * 0.018), 1.05, 2.15);
    const steer = clamp((angleToTarget / car.config.maxSteerAngle) * steerGain, -1, 1);

    const speedScale = clamp(
      profile.cornerSpeedScale * this.personality.paceBias + this.currentJitter,
      0.72,
      1.01,
    );
    let targetSpeed = Math.min(line[curIdx].targetSpeed, line[speedIdx].targetSpeed) * speedScale;

    for (let k = 2; k <= 5; k++) {
      const ahead = line[(curIdx + Math.round((k * 12) / track.ds)) % n];
      const distAhead = k * 12;
      const brakeCap = Math.sqrt(
        (ahead.targetSpeed * speedScale) ** 2 +
          2 * 9.8 * profile.brakingMargin * this.personality.brakingBias * distAhead,
      );
      if (brakeCap < targetSpeed) targetSpeed = brakeCap;
    }

    if (blockingCarDist < 10.5 && Math.abs(this.laneOffset) < 1.2) {
      targetSpeed = Math.min(targetSpeed, blockingCarSpeed * 0.96);
    }

    if (car.primarySurface === 'gravel' || car.primarySurface === 'grass') {
      targetSpeed = Math.min(targetSpeed, 24);
    }

    const hDot =
      (fx * sampleHere.tangent.x + fz * sampleHere.tangent.z) /
      (Math.hypot(sampleHere.tangent.x, sampleHere.tangent.z) || 1);
    if (hDot < -0.2) {
      return {
        throttle: 0.45,
        brake: 0,
        steer: car.trackD > 0 ? -1 : 1,
        handbrake: car.speed > 5 ? 0.6 : 0,
        shiftUp: false,
        shiftDown: false,
        boost: false,
      };
    }

    const speedErr = targetSpeed - car.speed;
    let throttle = 0;
    let brake = 0;

    if (speedErr > 0.6) {
      throttle = clamp((speedErr / 7.5) * profile.throttleRamp, 0.25, 1.0);
      if (Math.abs(car.slipAngleRear) > 0.14) throttle *= 0.68;
      if (Math.abs(angleToTarget) > 0.35) throttle *= 0.62;
    } else if (speedErr < -1.5) {
      brake = clamp((-speedErr - 1.2) / 7.5, 0.08, 1.0);
      // Pressured braking lockup chance into heavy braking zone
      if (
        brake > 0.72 &&
        chaserDist < 12.0 &&
        car.speed > 32 &&
        Math.abs(upcomingCurv) > 0.008 &&
        this.lockupCooldown <= 0
      ) {
        const mistakeProb = difficulty === 'easy' ? 0.16 : difficulty === 'sport' ? 0.10 : 0.05;
        if (this.rng() < mistakeProb) {
          car.aiLockupTimer = 0.65;
          car.totalSlipIntensity = Math.max(car.totalSlipIntensity, 0.95);
          this.lockupWideBias = -Math.sign(upcomingCurv) * 1.55; // drift slightly outside apex
          this.lockupCooldown = 18.0;
        }
      } else if (this.lockupCooldown <= 0 && brake > 0.8) {
        this.lockupCooldown = 3.0;
      }
    } else {
      throttle = 0.28;
    }

    // AI deploys ERS boost intelligently on straights when overtaking or defending
    const useBoost =
      onStraight &&
      throttle > 0.88 &&
      car.ersCharge > 0.35 &&
      (blockingCarDist < 28 || chaserDist < 14);

    return {
      throttle,
      brake,
      steer,
      handbrake: 0,
      shiftUp: false,
      shiftDown: false,
      boost: useBoost,
    };
  }
}
