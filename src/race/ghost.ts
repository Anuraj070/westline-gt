export interface GhostSample {
  t: number; // elapsed lap time (seconds)
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
  pitch: number;
  roll: number;
}

export interface GhostRecording {
  trackVersion: string;
  assistKey: string;
  lapTime: number;
  sectors: [number | null, number | null, number | null];
  samples: GhostSample[];
}

export interface GhostPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
  pitch: number;
  roll: number;
  alpha: number; // 0..1 visibility including proximity fade
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class GhostRecorder {
  private samples: GhostSample[] = [];
  private nextSampleTime = 0;
  private readonly interval = 0.1; // 10 Hz compact ghost storage

  public reset(): void {
    this.samples = [];
    this.nextSampleTime = 0;
  }

  public record(
    lapElapsed: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    s: number,
    pitch: number,
    roll: number,
  ): void {
    if (lapElapsed < this.nextSampleTime) return;
    this.samples.push({
      t: Number(lapElapsed.toFixed(3)),
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      z: Number(z.toFixed(2)),
      yaw: Number(yaw.toFixed(4)),
      s: Number(s.toFixed(2)),
      pitch: Number(pitch.toFixed(4)),
      roll: Number(roll.toFixed(4)),
    });
    this.nextSampleTime = lapElapsed + this.interval;
  }

  public finalize(
    trackVersion: string,
    assistKey: string,
    lapTime: number,
    sectors: [number | null, number | null, number | null],
  ): GhostRecording {
    return {
      trackVersion,
      assistKey,
      lapTime,
      sectors: [sectors[0], sectors[1], sectors[2]],
      samples: this.samples,
    };
  }
}

export function interpolateGhost(
  ghost: GhostRecording,
  lapElapsed: number,
  playerX: number,
  playerZ: number,
): GhostPose | null {
  const arr = ghost.samples;
  if (arr.length < 2 || lapElapsed < 0 || lapElapsed > ghost.lapTime) return null;

  // Binary search for bracketing samples
  let lo = 0;
  let hi = arr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= lapElapsed) lo = mid;
    else hi = mid;
  }

  const a = arr[lo];
  const b = arr[hi];
  const span = Math.max(1e-5, b.t - a.t);
  const f = Math.max(0, Math.min(1, (lapElapsed - a.t) / span));

  const x = a.x + (b.x - a.x) * f;
  const y = a.y + (b.y - a.y) * f;
  const z = a.z + (b.z - a.z) * f;
  const yaw = lerpAngle(a.yaw, b.yaw, f);
  const s = a.s + (b.s - a.s) * f;
  const pitch = a.pitch + (b.pitch - a.pitch) * f;
  const roll = a.roll + (b.roll - a.roll) * f;

  // Fade out ghost when overlapping the player's car so view stays clear
  const dist = Math.hypot(x - playerX, z - playerZ);
  const alpha = Math.max(0, Math.min(1, (dist - 3.6) / 6.4));

  return { x, y, z, yaw, s, pitch, roll, alpha };
}

/**
 * Computes signed live delta vs ghost recording at the same track distance s.
 * Negative = player is FASTER than ghost. Returns null if no valid reference.
 */
export function computeGhostDeltaAtS(
  ghost: GhostRecording | null,
  currentLapElapsed: number,
  currentS: number,
): number | null {
  if (!ghost || ghost.samples.length < 4 || currentS < 15) return null;
  const arr = ghost.samples;
  for (let i = 1; i < arr.length; i++) {
    const a = arr[i - 1];
    const b = arr[i];
    if (b.s < a.s) continue; // ignore wrap
    if (a.s <= currentS && b.s >= currentS) {
      const span = Math.max(1e-4, b.s - a.s);
      const frac = (currentS - a.s) / span;
      const refTime = a.t + (b.t - a.t) * frac;
      return currentLapElapsed - refTime;
    }
  }
  return null;
}
