import type { AssistSettings } from '../config/assistConfig.ts';
import {
  AIR_DENSITY,
  GRAVITY,
  SURFACE_PROPERTIES,
  type SurfaceType,
  type VehicleConfig,
} from '../config/vehicleConfig.ts';
import type { TrackModel } from '../track/trackModel.ts';

export interface VehicleInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: number; // 0..1
  shiftUp: boolean;
  shiftDown: boolean;
  boost?: boolean; // ERS / Overtake hybrid deploy (Shift / F)
}

export interface VehicleState {
  config: VehicleConfig;
  id: string;
  name: string;
  isPlayer: boolean;

  // World pose
  x: number;
  y: number;
  z: number;
  yaw: number; // Three.js Y rotation: forward = (-sin(yaw), -cos(yaw)), right = (cos(yaw), -sin(yaw))

  // Body-frame velocities
  vx: number; // longitudinal m/s (+ forward)
  vy: number; // lateral m/s (+ right)
  yawRate: number; // rad/s (+ right/clockwise from above)

  // World-frame velocity cache
  worldVx: number;
  worldVz: number;
  speed: number; // magnitude m/s

  // Drivetrain
  gear: number; // -1 = R, 0 = N, 1..6 = forward gears
  rpm: number;
  shiftTimer: number; // >0 during shift cut
  shiftDirection: number; // +1 up, -1 down, 0 none
  reverseHoldTimer: number;
  requireBrakeReleaseForReverse: boolean;
  lastBrakeInput: number;
  wasMovingForwardForBrake: boolean;

  // Controls echoed / smoothed
  throttle: number;
  brake: number;
  steerAngle: number;
  handbrake: number;

  // Tire / telemetry
  slipAngleFront: number;
  slipAngleRear: number;
  slipRatio: number;
  longAccel: number;
  latAccel: number;
  totalSlipIntensity: number; // 0..1+ for audio & visual feedback
  wheelSpin: [number, number, number, number]; // FL, FR, RL, RR rad
  wheelSurface: [SurfaceType, SurfaceType, SurfaceType, SurfaceType];
  wheelHeight: [number, number, number, number];
  suspensionY: [number, number, number, number]; // vertical offset relative to body
  primarySurface: SurfaceType;
  curbRumble: number;
  gravelIntensity: number;
  wheelsOffAsphalt: number;

  // Assist indicators (true when actively intervening)
  absActive: boolean;
  tcActive: boolean;
  escActive: boolean;

  // Visual body attitude (separate from collision body)
  visualPitch: number; // rad (+ nose up under accel)
  visualRoll: number; // rad (+ body rolls left in right turn)
  roadPitch: number;
  roadRoll: number;

  // Track projection cache
  trackS: number;
  trackD: number;
  inTunnel: boolean;
  tunnelFactor: number;
  onViaduct: boolean;
  barrierLeft: number;
  barrierRight: number;

  // Race / contact helpers
  holdOnGrid: boolean;
  invulnerableTimer: number;
  impactIntensity: number; // decays quickly, drives audio/camera shake
  wallScrapeIntensity: number; // 0..1 continuous scrape
  brakeLightsOn: boolean;

  // Interactive aero, hybrid overtake, thermal & tactile micro-feedback
  slipstreamFactor: number; // 0..1 tow strength behind car ahead
  drsOpen: boolean; // Active rear-wing DRS flap (Formula / high-speed zones)
  ersCharge: number; // 0..1 hybrid overtake battery
  ersDeploying: boolean;
  brakeDiscTemp: number; // 0..1 glowing rotor temperature
  backfireTimer: number; // >0 during downshift/limiter exhaust flame pop
  turboBoost: number; // 0..1 spool state
  bovTimer: number; // >0 during turbo blow-off chirp
  microBumpPitch: number; // subtle high-speed road surface chatter
  aiLockupTimer: number; // >0 when AI briefly locks inside front tyre under pressure
}

export function createVehicleState(
  config: VehicleConfig,
  id: string,
  name: string,
  isPlayer: boolean,
  x: number,
  y: number,
  z: number,
  yaw: number,
  trackS: number,
): VehicleState {
  return {
    config,
    id,
    name,
    isPlayer,
    x,
    y,
    z,
    yaw,
    vx: 0,
    vy: 0,
    yawRate: 0,
    worldVx: 0,
    worldVz: 0,
    speed: 0,
    gear: 1,
    rpm: config.idleRpm,
    shiftTimer: 0,
    shiftDirection: 0,
    reverseHoldTimer: 0,
    requireBrakeReleaseForReverse: false,
    lastBrakeInput: 0,
    wasMovingForwardForBrake: false,
    throttle: 0,
    brake: 0,
    steerAngle: 0,
    handbrake: 0,
    slipAngleFront: 0,
    slipAngleRear: 0,
    slipRatio: 0,
    longAccel: 0,
    latAccel: 0,
    totalSlipIntensity: 0,
    wheelSpin: [0, 0, 0, 0],
    wheelSurface: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
    wheelHeight: [y, y, y, y],
    suspensionY: [0, 0, 0, 0],
    primarySurface: 'asphalt',
    curbRumble: 0,
    gravelIntensity: 0,
    wheelsOffAsphalt: 0,
    absActive: false,
    tcActive: false,
    escActive: false,
    visualPitch: 0,
    visualRoll: 0,
    roadPitch: 0,
    roadRoll: 0,
    trackS,
    trackD: 0,
    inTunnel: false,
    tunnelFactor: 0,
    onViaduct: false,
    barrierLeft: 10.6,
    barrierRight: 10.6,
    holdOnGrid: false,
    invulnerableTimer: 0,
    impactIntensity: 0,
    wallScrapeIntensity: 0,
    brakeLightsOn: false,
    slipstreamFactor: 0,
    drsOpen: false,
    ersCharge: 1.0,
    ersDeploying: false,
    brakeDiscTemp: 0,
    backfireTimer: 0,
    turboBoost: 0,
    bovTimer: 0,
    microBumpPitch: 0,
    aiLockupTimer: 0,
  };
}

export function cloneVehicleState(s: VehicleState): VehicleState {
  return {
    ...s,
    wheelSpin: [s.wheelSpin[0], s.wheelSpin[1], s.wheelSpin[2], s.wheelSpin[3]],
    wheelSurface: [s.wheelSurface[0], s.wheelSurface[1], s.wheelSurface[2], s.wheelSurface[3]],
    wheelHeight: [s.wheelHeight[0], s.wheelHeight[1], s.wheelHeight[2], s.wheelHeight[3]],
    suspensionY: [s.suspensionY[0], s.suspensionY[1], s.suspensionY[2], s.suspensionY[3]],
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lookupEngineTorque(config: VehicleConfig, rpm: number): number {
  const curve = config.torqueCurve;
  if (rpm <= curve[0][0]) return curve[0][1];
  const last = curve.length - 1;
  if (rpm >= curve[last][0]) return curve[last][1];
  for (let i = 0; i < last; i++) {
    const [r0, t0] = curve[i];
    const [r1, t1] = curve[i + 1];
    if (rpm >= r0 && rpm <= r1) {
      const f = (rpm - r0) / (r1 - r0);
      return t0 + (t1 - t0) * f;
    }
  }
  return curve[last][1];
}

function getGearRatio(config: VehicleConfig, gear: number): number {
  if (gear === -1) return config.reverseRatio;
  if (gear >= 1 && gear <= config.gearRatios.length) return config.gearRatios[gear - 1];
  return 0;
}

/**
 * Smooth Pacejka-inspired lateral tire force normalized per unit normal load.
 * Positive slipAngle => positive lateral force.
 */
function lateralTireMu(slipAngle: number, peakMu: number, stiffness: number): number {
  const B = stiffness / Math.max(0.5, peakMu * 1.45);
  const C = 1.45;
  const E = -0.35;
  const x = B * slipAngle;
  return peakMu * Math.sin(C * Math.atan(x - E * (x - Math.atan(x))));
}

function updateGearbox(
  state: VehicleState,
  input: VehicleInput,
  transmission: AssistSettings['transmission'],
  dt: number,
): void {
  const cfg = state.config;
  const maxGear = cfg.gearRatios.length;

  if (state.shiftTimer > 0) {
    state.shiftTimer = Math.max(0, state.shiftTimer - dt);
    if (state.shiftTimer === 0) state.shiftDirection = 0;
    return;
  }

  // Track if driver braked down from speed (so auto doesn't accidentally engage reverse immediately)
  if (state.vx > 2.0 && input.brake > 0.2) {
    state.wasMovingForwardForBrake = true;
  }
  if (input.brake < 0.08) {
    state.requireBrakeReleaseForReverse = false;
    state.wasMovingForwardForBrake = false;
    state.reverseHoldTimer = 0;
  }

  if (transmission === 'manual') {
    if (input.shiftUp) {
      if (state.gear === -1 && Math.abs(state.vx) < 3.5) {
        state.gear = 0;
        state.shiftTimer = 0.08;
      } else if (state.gear === 0) {
        state.gear = 1;
        state.shiftTimer = 0.08;
      } else if (state.gear >= 1 && state.gear < maxGear) {
        state.gear++;
        state.shiftTimer = cfg.shiftCutSeconds;
        state.shiftDirection = 1;
      }
    } else if (input.shiftDown) {
      if (state.gear > 1) {
        const nextRatio = cfg.gearRatios[state.gear - 2] * cfg.finalDrive;
        const projRpm = Math.abs(state.vx / cfg.wheelRadius) * nextRatio * (60 / (2 * Math.PI));
        // Over-rev protection
        if (projRpm <= cfg.redlineRpm + 50) {
          state.gear--;
          state.shiftTimer = cfg.shiftCutSeconds;
          state.shiftDirection = -1;
        }
      } else if (state.gear === 1 && Math.abs(state.vx) < 3.0) {
        state.gear = 0;
        state.shiftTimer = 0.08;
      } else if (state.gear === 0 && Math.abs(state.vx) < 2.2) {
        state.gear = -1;
        state.shiftTimer = 0.1;
      }
    }
    return;
  }

  // Automatic transmission with hysteresis & reverse hold rule
  if (state.holdOnGrid) {
    state.gear = 1;
    return;
  }

  if (state.gear === -1) {
    if (input.throttle > 0.18 && state.vx > -1.2) {
      state.gear = 1;
      state.shiftTimer = 0.12;
      state.reverseHoldTimer = 0;
    }
    return;
  }

  if (state.gear === 0) {
    if (input.throttle > 0.12) state.gear = 1;
    return;
  }

  // Engaging reverse from rest in automatic mode
  if (state.gear === 1 && Math.abs(state.vx) < 0.7 && input.brake > 0.5 && input.throttle < 0.08) {
    if (state.wasMovingForwardForBrake) {
      state.requireBrakeReleaseForReverse = true;
    }
    if (!state.requireBrakeReleaseForReverse) {
      state.reverseHoldTimer += dt;
      if (state.reverseHoldTimer >= 0.42) {
        state.gear = -1;
        state.shiftTimer = 0.14;
        state.reverseHoldTimer = 0;
      }
    }
  } else {
    state.reverseHoldTimer = 0;
  }

  // Forward upshift / downshift with hysteresis & corner-holding
  const absLat = Math.abs(state.latAccel);
  const cornerHold = absLat > 4.8; // Hold gear through mid-corner load
  const upshiftRpm = input.throttle > 0.75 ? 7320 : 5400 + input.throttle * 1700;
  const downshiftRpm = cornerHold ? 2750 : 3400;

  if (state.gear < maxGear && state.rpm >= upshiftRpm && state.vx > 3.0) {
    state.gear++;
    state.shiftTimer = cfg.shiftCutSeconds;
    state.shiftDirection = 1;
  } else if (state.gear > 1 && state.rpm < downshiftRpm && input.brake > 0.15) {
    const nextRatio = cfg.gearRatios[state.gear - 2] * cfg.finalDrive;
    const projRpm = Math.abs(state.vx / cfg.wheelRadius) * nextRatio * (60 / (2 * Math.PI));
    if (projRpm < cfg.redlineRpm - 380) {
      state.gear--;
      state.shiftTimer = cfg.shiftCutSeconds;
      state.shiftDirection = -1;
    }
  } else if (state.gear > 1 && state.rpm < (cornerHold ? 2400 : 2950)) {
    const nextRatio = cfg.gearRatios[state.gear - 2] * cfg.finalDrive;
    const projRpm = Math.abs(state.vx / cfg.wheelRadius) * nextRatio * (60 / (2 * Math.PI));
    if (projRpm < cfg.redlineRpm - 550) {
      state.gear--;
      state.shiftTimer = cfg.shiftCutSeconds;
      state.shiftDirection = -1;
    }
  }
}

export function stepVehicle(
  state: VehicleState,
  input: VehicleInput,
  track: TrackModel,
  assists: AssistSettings,
  dt: number,
  flatTestMode = false,
): void {
  const cfg = state.config;
  state.impactIntensity = Math.max(0, state.impactIntensity - dt * 3.8);
  state.wallScrapeIntensity = Math.max(0, state.wallScrapeIntensity - dt * 6.0);
  if (state.invulnerableTimer > 0) {
    state.invulnerableTimer = Math.max(0, state.invulnerableTimer - dt);
  }

  const rawThrottle = clamp(input.throttle, 0, 1);
  const rawBrake = clamp(input.brake, 0, 1);
  const rawHandbrake = clamp(input.handbrake, 0, 1);
  const steerCmd = clamp(input.steer, -1, 1);

  state.throttle = rawThrottle;
  state.brake = rawBrake;
  state.handbrake = rawHandbrake;
  state.steerAngle = steerCmd * cfg.maxSteerAngle;
  state.lastBrakeInput = rawBrake;
  state.brakeLightsOn = rawBrake > 0.08 || (state.gear === -1 && rawThrottle > 0.05) || rawHandbrake > 0.2;

  // Handle holding car still on grid while allowing free-revving
  if (state.holdOnGrid) {
    state.vx = 0;
    state.vy = 0;
    state.yawRate = 0;
    state.worldVx = 0;
    state.worldVz = 0;
    state.speed = 0;
    state.gear = 1;
    const targetRevRpm = cfg.idleRpm + rawThrottle * (cfg.redlineRpm - cfg.idleRpm - 180);
    const revRate = rawThrottle > 0.05 ? 7.5 : 4.2;
    state.rpm += (targetRevRpm - state.rpm) * clamp(revRate * dt, 0, 1);
    state.absActive = false;
    state.tcActive = false;
    state.escActive = false;
    // Slight chassis squat shimmer when revving on grid
    const pitchTarget = rawThrottle * 0.008 * Math.sin(state.rpm * 0.05);
    state.visualPitch += (pitchTarget - state.visualPitch) * clamp(10 * dt, 0, 1);
    state.visualRoll += (0 - state.visualRoll) * clamp(10 * dt, 0, 1);
    return;
  }

  // Forward / right horizontal unit vectors
  const fx = -Math.sin(state.yaw);
  const fz = -Math.cos(state.yaw);
  const rx = Math.cos(state.yaw);
  const rz = -Math.sin(state.yaw);

  // Sample 4 wheel contacts & center projection
  let centerY = state.y;
  let grade = 0;
  let bankSlope = 0; // dy / dRight
  let gripFront = 1.0;
  let gripRear = 1.0;
  let rollRes = SURFACE_PROPERTIES.asphalt.rollingResistance;
  let dragExtra = 0;
  let curbRumble = 0;
  let gravelAmount = 0;
  let offAsphalt = 0;

  if (!flatTestMode) {
    const centerProj = track.projectPoint(state.x, state.z, state.trackS);
    state.trackS = centerProj.s;
    state.trackD = centerProj.d;
    state.inTunnel = centerProj.inTunnel;
    state.tunnelFactor = centerProj.tunnelFactor;
    state.onViaduct = centerProj.onViaduct;
    state.barrierLeft = centerProj.barrierLeft;
    state.barrierRight = centerProj.barrierRight;
    state.primarySurface = centerProj.surface;
    centerY = centerProj.y;

    // Road orientation relative to car heading
    const dotTF = centerProj.tangent.x * fx + centerProj.tangent.z * fz;
    const dotRF = centerProj.right.x * fx + centerProj.right.z * fz;
    grade = centerProj.grade * dotTF + centerProj.right.y * dotRF;
    const dotTR = centerProj.tangent.x * rx + centerProj.tangent.z * rz;
    const dotRR = centerProj.right.x * rx + centerProj.right.z * rz;
    bankSlope = centerProj.grade * dotTR + centerProj.right.y * dotRR;

    const halfTrack = cfg.trackWidth * 0.5;
    const wheelOffsets: ReadonlyArray<readonly [number, number]> = [
      [cfg.cgFrontDist, -halfTrack], // FL
      [cfg.cgFrontDist, halfTrack], // FR
      [-cfg.cgRearDist, -halfTrack], // RL
      [-cfg.cgRearDist, halfTrack], // RR
    ];

    let gF = 0;
    let gR = 0;
    let rrSum = 0;
    let dExSum = 0;
    let cRumb = 0;
    let grv = 0;

    for (let w = 0; w < 4; w++) {
      const [wf, wr] = wheelOffsets[w];
      const wx = state.x + fx * wf + rx * wr;
      const wz = state.z + fz * wf + rz * wr;
      const wp = track.projectPoint(wx, wz, state.trackS);
      state.wheelSurface[w] = wp.surface;
      state.wheelHeight[w] = wp.y;
      state.suspensionY[w] = clamp(wp.y - centerY, -0.14, 0.14);

      const sp = SURFACE_PROPERTIES[wp.surface];
      if (w < 2) gF += sp.grip;
      else gR += sp.grip;
      rrSum += sp.rollingResistance;
      dExSum += sp.dragExtra;
      if (sp.rumble > 0) cRumb += sp.rumble * (wp.surface === 'curb' ? 1 : 0.4);
      if (wp.surface === 'gravel') grv += 0.25;
      if (wp.surface !== 'asphalt' && wp.surface !== 'curb') offAsphalt++;
    }

    gripFront = gF * 0.5;
    gripRear = gR * 0.5;
    rollRes = rrSum * 0.25;
    dragExtra = dExSum * 0.25;
    curbRumble = clamp(cRumb * 0.5, 0, 1);
    gravelAmount = clamp(grv, 0, 1);
    offAsphalt = offAsphalt;
  } else {
    state.primarySurface = 'asphalt';
    state.wheelSurface = ['asphalt', 'asphalt', 'asphalt', 'asphalt'];
    state.wheelHeight = [0, 0, 0, 0];
    state.suspensionY = [0, 0, 0, 0];
  }

  state.curbRumble = curbRumble;
  state.gravelIntensity = gravelAmount;
  state.wheelsOffAsphalt = offAsphalt;
  state.roadPitch = Math.atan(grade);
  state.roadRoll = Math.atan(bankSlope);

  // Gearbox update
  const prevGear = state.gear;
  const prevThrottle = state.throttle;
  updateGearbox(state, input, assists.transmission, dt);

  // Trigger exhaust backfire crackle/flame on aggressive high-RPM downshifts or abrupt lift
  if (state.backfireTimer > 0) state.backfireTimer = Math.max(0, state.backfireTimer - dt);
  if (state.bovTimer > 0) state.bovTimer = Math.max(0, state.bovTimer - dt);
  if (!flatTestMode) {
    if (state.gear < prevGear && state.gear >= 1 && state.rpm > cfg.redlineRpm * 0.56) {
      state.backfireTimer = 0.095;
    } else if (state.gear > prevGear && prevGear >= 1 && state.rpm > cfg.redlineRpm * 0.88) {
      state.backfireTimer = 0.06;
    }
    // Turbo spool & blow-off chirp on abrupt throttle lift
    const prevBoost = state.turboBoost;
    const boostTarget = rawThrottle > 0.55 ? clamp((state.rpm - 2200) / 4500, 0, 1) * rawThrottle : 0;
    state.turboBoost += (boostTarget - state.turboBoost) * clamp((boostTarget > prevBoost ? 3.2 : 8.5) * dt, 0, 1);
    if (prevBoost > 0.62 && rawThrottle < 0.15 && prevThrottle >= 0.15) {
      state.bovTimer = 0.18;
      if (state.rpm > cfg.redlineRpm * 0.72) state.backfireTimer = Math.max(state.backfireTimer, 0.07);
    }
  }

  const gearRatio = getGearRatio(cfg, state.gear);
  const totalRatio = gearRatio * cfg.finalDrive;

  // Driven wheel RPM & smooth clutch blend at very low speed
  const speed = Math.hypot(state.vx, state.vy);
  const wheelOmega = state.vx / cfg.wheelRadius;
  const coupledRpm = Math.abs(wheelOmega * totalRatio) * (60 / (2 * Math.PI));
  const targetIdle = cfg.idleRpm + (state.gear === 0 ? rawThrottle * 6200 : rawThrottle * 1950);
  if (state.gear === 0) {
    state.rpm += (targetIdle - state.rpm) * clamp(6.0 * dt, 0, 1);
  } else if (speed < 7.5 && rawThrottle > 0.05) {
    // Slip clutch during launch for crisp off-the-line pull
    const launchRpm = Math.max(coupledRpm, cfg.idleRpm + 1600 + rawThrottle * 2600);
    state.rpm += (clamp(launchRpm, cfg.idleRpm, cfg.redlineRpm) - state.rpm) * clamp(12.0 * dt, 0, 1);
  } else {
    const nextRpm = clamp(Math.max(cfg.idleRpm, coupledRpm), cfg.idleRpm, cfg.redlineRpm + 40);
    state.rpm += (nextRpm - state.rpm) * clamp(20.0 * dt, 0, 1);
  }

  // Longitudinal load transfer + aero downforce + slipstream & DRS drag reduction
  const isFormula = cfg.id === 'aero-r1';
  if (!flatTestMode) {
    const sampleCurv = Math.abs(track.sampleAt(state.trackS).curvature);
    state.drsOpen =
      isFormula &&
      state.speed > 36 &&
      rawThrottle > 0.72 &&
      rawBrake < 0.05 &&
      sampleCurv < 0.0028 &&
      state.wheelsOffAsphalt === 0;
  } else {
    state.drsOpen = false;
  }
  const slipDragMult = 1 - clamp(state.slipstreamFactor, 0, 1) * 0.22;
  const drsDragMult = state.drsOpen ? 0.84 : 1.0;
  const drsDownforceMult = state.drsOpen ? 0.88 : 1.0;

  const aeroSpeedSq = state.vx * Math.abs(state.vx);
  const aeroDrag = -0.5 * AIR_DENSITY * (cfg.dragArea * slipDragMult * drsDragMult + dragExtra) * aeroSpeedSq;
  const downforce = 0.5 * AIR_DENSITY * cfg.downforceArea * drsDownforceMult * state.vx * state.vx;
  const staticFzF = cfg.mass * GRAVITY * (cfg.cgRearDist / cfg.wheelbase) + downforce * 0.42;
  const staticFzR = cfg.mass * GRAVITY * (cfg.cgFrontDist / cfg.wheelbase) + downforce * 0.58;
  const transfer = clamp(
    (cfg.mass * state.longAccel * cfg.cgHeight) / cfg.wheelbase,
    -staticFzF * 0.48,
    staticFzR * 0.48,
  );
  const fzF = Math.max(1200, staticFzF - transfer);
  const fzR = Math.max(1200, staticFzR + transfer);

  // Throttle / engine drive force (RWD)
  let throttleEff = rawThrottle;
  let brakeEff = rawBrake;
  // In auto reverse, brake pedal drives backward, throttle pedal brakes
  if (assists.transmission === 'auto' && state.gear === -1) {
    throttleEff = rawBrake;
    brakeEff = rawThrottle;
  }

  // ERS / Hybrid Overtake Battery harvest (under braking) & deploy (holding Shift / F)
  let ersTorqueMult = 1.0;
  if (!flatTestMode) {
    const wantDeploy = Boolean(input.boost) && rawThrottle > 0.45 && state.gear >= 1 && state.speed > 8;
    if (wantDeploy && state.ersCharge > 0.015) {
      state.ersDeploying = true;
      state.ersCharge = Math.max(0, state.ersCharge - dt * 0.145); // ~6.9s full deploy
      ersTorqueMult = isFormula ? 1.15 : 1.12;
    } else {
      state.ersDeploying = false;
      // Harvest kinetic energy under braking + trickle regen off-throttle
      const harvest =
        rawBrake > 0.18 && state.speed > 10
          ? rawBrake * Math.min(1, state.speed / 35) * 0.16
          : rawThrottle < 0.1 && state.speed > 15
            ? 0.035
            : 0.012;
      state.ersCharge = Math.min(1, state.ersCharge + harvest * dt);
    }
  } else {
    state.ersDeploying = false;
  }

  const cutScale = state.shiftTimer > 0 ? 0.08 : 1.0;
  const revLimiter = state.rpm >= cfg.redlineRpm - 35 ? 0.05 : 1.0;
  let wheelDriveTorque = 0;
  if (state.gear !== 0) {
    const engineTorque = lookupEngineTorque(cfg, state.rpm) * throttleEff * cutScale * revLimiter * ersTorqueMult;
    const engineBrake =
      throttleEff < 0.06 && Math.abs(state.vx) > 2.5
        ? -cfg.engineBrakeCoeff * state.rpm * Math.sign(totalRatio) * Math.sign(state.vx)
        : 0;
    wheelDriveTorque = (engineTorque + engineBrake) * totalRatio * cfg.drivelineEfficiency;
  }

  let FxDriveRear = wheelDriveTorque / cfg.wheelRadius;

  // Brakes (per axle)
  const brakeSign = Math.abs(state.vx) > 0.25 ? -Math.sign(state.vx) : 0;
  let brakeForceF = (cfg.brakeMaxTorque * cfg.brakeBiasFront * brakeEff) / cfg.wheelRadius;
  let brakeForceR =
    (cfg.brakeMaxTorque * (1 - cfg.brakeBiasFront) * brakeEff + cfg.handbrakeTorque * rawHandbrake) /
    cfg.wheelRadius;

  // Tire peak grip forces
  const muPeakF = cfg.tireMuPeak * gripFront;
  const muPeakR = cfg.tireMuPeak * gripRear;
  const maxForceF = fzF * muPeakF;
  const maxForceR = fzR * muPeakR;

  // ABS intervention
  state.absActive = false;
  if (assists.abs && brakeEff > 0.12 && Math.abs(state.vx) > 3.2) {
    if (brakeForceF > maxForceF * 0.94) {
      brakeForceF = maxForceF * 0.92;
      state.absActive = true;
    }
    if (brakeForceR > maxForceR * 0.92 && rawHandbrake < 0.2) {
      brakeForceR = maxForceR * 0.90;
      state.absActive = true;
    }
  }

  // Rolling resistance
  const Froll = -Math.sign(state.vx) * cfg.mass * GRAVITY * rollRes * Math.min(1, Math.abs(state.vx) / 0.8);

  // Slip angles & lateral tire forces
  const vLongSafe = Math.max(2.8, Math.abs(state.vx));
  const steer = state.steerAngle;
  let alphaF = 0;
  let alphaR = 0;
  if (state.vx >= -0.5) {
    alphaF = steer - Math.atan2(state.vy + cfg.cgFrontDist * state.yawRate, vLongSafe);
    alphaR = -Math.atan2(state.vy - cfg.cgRearDist * state.yawRate, vLongSafe);
  } else {
    // Stable backing up
    alphaF = -steer - Math.atan2(state.vy + cfg.cgFrontDist * state.yawRate, vLongSafe);
    alphaR = -Math.atan2(state.vy - cfg.cgRearDist * state.yawRate, vLongSafe);
  }

  state.slipAngleFront = alphaF;
  state.slipAngleRear = alphaR;

  // Fade slip-angle tire forces smoothly to zero at very low speed so a
  // stationary steered wheel never pushes the car backward (kinematic Ackermann
  // handles low-speed turning cleanly below 3.5 m/s).
  const tireSpeedFade = clamp((Math.hypot(state.vx, state.vy) - 0.15) / 2.6, 0, 1);
  let FyF = fzF * lateralTireMu(alphaF, muPeakF, cfg.tireFrontStiffness) * tireSpeedFade;
  let FyR = fzR * lateralTireMu(alphaR, muPeakR, cfg.tireRearStiffness) * tireSpeedFade;

  // Longitudinal tire forces
  let FxF = brakeSign * brakeForceF;
  let FxR = FxDriveRear + brakeSign * brakeForceR;

  // Handbrake significantly reduces rear lateral traction for handbrake turns
  const hbRearGripScale = 1.0 - rawHandbrake * 0.65;
  FyR *= hbRearGripScale;

  // Traction control intervention (limits rear torque when exceeding available ellipse)
  state.tcActive = false;
  const tcFactorMap = { off: 0, low: 1.04, moderate: 0.94, high: 0.82 };
  const tcLimit = tcFactorMap[assists.tc];
  if (tcLimit > 0 && throttleEff > 0.2 && state.gear > 0 && FxDriveRear > 0) {
    const latFrac = clamp(Math.abs(FyR) / Math.max(1, maxForceR), 0, 0.96);
    const availLongR = maxForceR * Math.sqrt(Math.max(0.08, 1 - latFrac * latFrac)) * tcLimit;
    if (FxR > availLongR) {
      FxR = availLongR;
      state.tcActive = true;
    }
  }

  // Combined-slip friction ellipse clipping
  let slipRatioRaw = 0;
  const fMag = Math.hypot(FxF, FyF);
  if (fMag > maxForceF) {
    const scale = maxForceF / fMag;
    // Slight ABS-off lockup penalty for extra realism
    const lockPenalty = !assists.abs && brakeEff > 0.7 ? 0.88 : 1.0;
    FxF *= scale * lockPenalty;
    FyF *= scale * (brakeEff > 0.65 ? 0.82 : 1.0);
  }
  const rMag = Math.hypot(FxR, FyR);
  if (rMag > maxForceR) {
    slipRatioRaw = (rMag - maxForceR) / maxForceR;
    const scale = maxForceR / rMag;
    FxR *= scale;
    // Gentle progressive oversteer instead of snap spin
    const rearOverstep = clamp(1 - slipRatioRaw * 0.22, 0.72, 1.0);
    FyR *= scale * rearOverstep;
  }
  state.slipRatio = slipRatioRaw;

  // ESC stabilizing yaw torque when body slip or spin rate diverges
  state.escActive = false;
  let escYawTorque = 0;
  if (assists.esc !== 'off' && speed > 6.5) {
    const desiredYawRate = (state.vx / (cfg.wheelbase + 0.0022 * state.vx * state.vx)) * Math.tan(steer);
    const yawErr = state.yawRate - desiredYawRate;
    const bodySlip = Math.abs(Math.atan2(state.vy, Math.max(3, Math.abs(state.vx))));
    const thresh = assists.esc === 'strong' ? 0.14 : 0.28;
    const gain = assists.esc === 'strong' ? 5200 : 3000;
    if (Math.abs(yawErr) > thresh || bodySlip > (assists.esc === 'strong' ? 0.16 : 0.26)) {
      escYawTorque = clamp(-yawErr * gain, -7500, 7500);
      state.escActive = true;
    }
  }

  // Slope & banking gravity components (zero on flat test stretch)
  const gravLong = -cfg.mass * GRAVITY * Math.sin(state.roadPitch);
  const gravLat = cfg.mass * GRAVITY * Math.sin(state.roadRoll);

  // Sum forces in body frame
  const sumFx = FxF * Math.cos(steer) - FyF * Math.sin(steer) + FxR + aeroDrag + Froll + gravLong;
  const sumFy = FyF * Math.cos(steer) + FxF * Math.sin(steer) + FyR + gravLat;
  const sumMz = cfg.cgFrontDist * (FyF * Math.cos(steer) + FxF * Math.sin(steer)) - cfg.cgRearDist * FyR + escYawTorque;

  const ax = sumFx / cfg.mass;
  const ay = sumFy / cfg.mass;

  // Integrate velocities in rotating body frame
  const dvx = ax + state.yawRate * state.vy;
  const dvy = ay - state.yawRate * state.vx;
  const dr = sumMz / cfg.yawInertia;

  state.vx += dvx * dt;
  state.vy += dvy * dt;
  state.yawRate += dr * dt;

  // Blend smoothly into kinematic Ackermann steering at very low speeds for clean U-turns
  const postSpeed = Math.hypot(state.vx, state.vy);
  if (postSpeed < 4.5) {
    const blend = clamp(1 - postSpeed / 4.5, 0, 1);
    const kinYawRate = (state.vx / cfg.wheelbase) * Math.tan(steer);
    state.yawRate = state.yawRate * (1 - blend * 0.85) + kinYawRate * (blend * 0.85);
    // Damp phantom lateral drift near rest
    state.vy *= Math.max(0, 1 - blend * 8.0 * dt);
  }

  // Stop cleanly when holding brake near zero speed
  if (brakeEff > 0.15 && throttleEff < 0.05 && Math.abs(state.vx) < 0.25 && Math.abs(state.vy) < 0.25) {
    state.vx = 0;
    state.vy = 0;
    state.yawRate = 0;
  }

  // Gentle natural yaw damping to prevent numeric oscillation
  state.yawRate *= Math.max(0, 1 - 0.18 * dt);
  state.yawRate = clamp(state.yawRate, -3.5, 3.5);

  // Update world heading & position (yaw decreases on right turn since yawRate > 0 is right)
  state.yaw -= state.yawRate * dt;
  const nfx = -Math.sin(state.yaw);
  const nfz = -Math.cos(state.yaw);
  const nrx = Math.cos(state.yaw);
  const nrz = -Math.sin(state.yaw);

  state.worldVx = state.vx * nfx + state.vy * nrx;
  state.worldVz = state.vx * nfz + state.vy * nrz;
  state.x += state.worldVx * dt;
  state.z += state.worldVz * dt;
  state.speed = Math.hypot(state.vx, state.vy);

  // Update ground height cleanly
  if (!flatTestMode) {
    const afterProj = track.projectPoint(state.x, state.z, state.trackS);
    state.trackS = afterProj.s;
    state.trackD = afterProj.d;
    state.y = afterProj.y;
    state.inTunnel = afterProj.inTunnel;
    state.tunnelFactor = afterProj.tunnelFactor;
    state.onViaduct = afterProj.onViaduct;
    state.barrierLeft = afterProj.barrierLeft;
    state.barrierRight = afterProj.barrierRight;
    state.primarySurface = afterProj.surface;
  } else {
    state.y = 0;
  }

  // Filtered accelerations & visual body attitude (weight transfer + high-speed road micro-bumps!)
  state.longAccel += (ax - state.longAccel) * clamp(14 * dt, 0, 1);
  state.latAccel += (ay - state.latAccel) * clamp(14 * dt, 0, 1);
  if (!flatTestMode) {
    const speedBumpScale = clamp((state.speed - 14) / 52, 0, 1.15);
    const wave =
      Math.sin(state.trackS * 1.45) * Math.cos(state.trackS * 0.57) * 0.65 +
      Math.sin(state.trackS * 3.9) * 0.35;
    state.microBumpPitch = wave * speedBumpScale * speedBumpScale * 0.0052;
    for (let w = 0; w < 4; w++) {
      const wWave = Math.sin(state.trackS * 2.7 + w * 1.7) * 0.0055 * speedBumpScale;
      state.suspensionY[w] = clamp(state.suspensionY[w] + wWave, -0.14, 0.14);
    }
    // Brake disc thermal model (heats under kinetic brake power, cools with airflow)
    const heatIn = brakeEff * clamp(state.speed / 48, 0, 1.35) * 0.92;
    const coolRate = 0.24 + clamp(state.speed / 65, 0, 1) * 0.44;
    state.brakeDiscTemp = clamp(state.brakeDiscTemp + (heatIn - state.brakeDiscTemp * coolRate) * dt * 1.45, 0, 1);
    if (state.aiLockupTimer > 0) state.aiLockupTimer = Math.max(0, state.aiLockupTimer - dt);
  } else {
    state.microBumpPitch = 0;
    state.brakeDiscTemp = 0;
  }
  const targetPitch = clamp(-state.longAccel * 0.0024 + state.microBumpPitch, -0.048, 0.048);
  const targetRoll = clamp(state.latAccel * 0.0034, -0.068, 0.068);
  state.visualPitch += (targetPitch - state.visualPitch) * clamp(12 * dt, 0, 1);
  state.visualRoll += (targetRoll - state.visualRoll) * clamp(11 * dt, 0, 1);

  // Wheel spin angles
  const dSpin = (state.vx / cfg.wheelRadius) * dt;
  state.wheelSpin[0] += dSpin * (brakeEff > 0.9 && !assists.abs ? 0.1 : 1);
  state.wheelSpin[1] += dSpin * (brakeEff > 0.9 && !assists.abs ? 0.1 : 1);
  const rearSpinBoost = state.tcActive ? 1.15 : 1 + clamp(slipRatioRaw * 0.65, 0, 1.4);
  state.wheelSpin[2] += dSpin * (1 - rawHandbrake * 0.95) * rearSpinBoost;
  state.wheelSpin[3] += dSpin * (1 - rawHandbrake * 0.95) * rearSpinBoost;

  // Slip intensity for tire scrub audio / visual cues
  const latSlipNorm = Math.max(Math.abs(alphaF), Math.abs(alphaR)) / 0.19;
  const speedFade = clamp((state.speed - 2.2) / 5.0, 0, 1);
  state.totalSlipIntensity = clamp((Math.max(latSlipNorm - 0.55, 0) * 1.4 + slipRatioRaw * 0.8 + rawHandbrake * (state.speed > 3 ? 0.9 : 0)) * speedFade, 0, 1.5);
}
