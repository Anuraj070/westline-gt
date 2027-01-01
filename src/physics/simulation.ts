import type { VehicleState } from './vehicle.ts';

export const FIXED_DT = 1 / 120;
export const MAX_FRAME_DT = 0.05; // Cap catch-up to prevent spiral of death
export const MAX_STEPS_PER_FRAME = Math.ceil(MAX_FRAME_DT / FIXED_DT) + 1;

export class FixedStepLoop {
  private accumulator = 0;
  public totalTicks = 0;
  public simTime = 0;

  public reset(): void {
    this.accumulator = 0;
  }

  public hardReset(): void {
    this.accumulator = 0;
    this.totalTicks = 0;
    this.simTime = 0;
  }

  /**
   * Advances the fixed-step accumulator by rawDt (seconds), calling stepFn at
   * exact FIXED_DT intervals. Returns interpolation alpha in [0, 1).
   */
  public advance(rawDt: number, stepFn: (dt: number) => void): number {
    const clampedDt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DT);
    this.accumulator += clampedDt;

    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
      stepFn(FIXED_DT);
      this.accumulator -= FIXED_DT;
      this.totalTicks++;
      this.simTime += FIXED_DT;
      steps++;
    }

    if (steps === MAX_STEPS_PER_FRAME) {
      this.accumulator = 0;
    }

    return this.accumulator / FIXED_DT;
  }
}

export interface InterpolatedPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  visualPitch: number;
  visualRoll: number;
  roadPitch: number;
  roadRoll: number;
  steerAngle: number;
  wheelSpin: [number, number, number, number];
  suspensionY: [number, number, number, number];
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function interpolateVehiclePose(
  prev: VehicleState,
  curr: VehicleState,
  alpha: number,
): InterpolatedPose {
  const l = (x: number, y: number) => x + (y - x) * alpha;
  return {
    x: l(prev.x, curr.x),
    y: l(prev.y, curr.y),
    z: l(prev.z, curr.z),
    yaw: lerpAngle(prev.yaw, curr.yaw, alpha),
    visualPitch: l(prev.visualPitch, curr.visualPitch),
    visualRoll: l(prev.visualRoll, curr.visualRoll),
    roadPitch: l(prev.roadPitch, curr.roadPitch),
    roadRoll: l(prev.roadRoll, curr.roadRoll),
    steerAngle: l(prev.steerAngle, curr.steerAngle),
    wheelSpin: [
      l(prev.wheelSpin[0], curr.wheelSpin[0]),
      l(prev.wheelSpin[1], curr.wheelSpin[1]),
      l(prev.wheelSpin[2], curr.wheelSpin[2]),
      l(prev.wheelSpin[3], curr.wheelSpin[3]),
    ],
    suspensionY: [
      l(prev.suspensionY[0], curr.suspensionY[0]),
      l(prev.suspensionY[1], curr.suspensionY[1]),
      l(prev.suspensionY[2], curr.suspensionY[2]),
      l(prev.suspensionY[3], curr.suspensionY[3]),
    ],
  };
}
