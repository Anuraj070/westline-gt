export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function dist3(a: Vec3, b: Vec3): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function lerpVec(a: Vec3, b: Vec3, w: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * w,
    y: a.y + (b.y - a.y) * w,
    z: a.z + (b.z - a.z) * w,
  };
}

/**
 * Barry-Goldman evaluation for a centripetal Catmull-Rom segment (alpha = 0.5).
 */
function evalCentripetalSegment(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  u: number,
  alpha = 0.5,
): Vec3 {
  const eps = 1e-6;
  const t0 = 0;
  const t1 = t0 + Math.max(eps, Math.pow(dist3(p0, p1), alpha));
  const t2 = t1 + Math.max(eps, Math.pow(dist3(p1, p2), alpha));
  const t3 = t2 + Math.max(eps, Math.pow(dist3(p2, p3), alpha));

  const t = t1 + (t2 - t1) * u;

  const a1 = lerpVec(p0, p1, (t - t0) / (t1 - t0));
  const a2 = lerpVec(p1, p2, (t - t1) / (t2 - t1));
  const a3 = lerpVec(p2, p3, (t - t2) / (t3 - t2));

  const b1 = lerpVec(a1, a2, (t - t0) / (t2 - t0));
  const b2 = lerpVec(a2, a3, (t - t1) / (t3 - t1));

  return lerpVec(b1, b2, (t - t1) / (t2 - t1));
}

export interface ResampledSpline {
  points: Vec3[];
  totalLength: number;
  ds: number;
}

/**
 * Samples a closed centripetal Catmull-Rom spline densely, builds a cumulative
 * arc-length table, and resamples uniformly at ~targetSpacing meters.
 * First point is guaranteed to stay anchored at controlPoints[0].
 */
export function buildClosedCentripetalSpline(
  controlPoints: ReadonlyArray<readonly [number, number, number]>,
  substepsPerSegment = 60,
  targetSpacing = 1.0,
  alpha = 0.5,
): ResampledSpline {
  const nCtrl = controlPoints.length;
  const ctrl: Vec3[] = controlPoints.map(([x, y, z]) => ({ x, y, z }));

  const densePoints: Vec3[] = [];
  for (let i = 0; i < nCtrl; i++) {
    const p0 = ctrl[(i - 1 + nCtrl) % nCtrl];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % nCtrl];
    const p3 = ctrl[(i + 2) % nCtrl];
    for (let j = 0; j < substepsPerSegment; j++) {
      const u = j / substepsPerSegment;
      densePoints.push(evalCentripetalSegment(p0, p1, p2, p3, u, alpha));
    }
  }

  const m = densePoints.length;
  const cumLen = new Float64Array(m + 1);
  cumLen[0] = 0;
  for (let i = 1; i < m; i++) {
    cumLen[i] = cumLen[i - 1] + dist3(densePoints[i - 1], densePoints[i]);
  }
  const totalLength = cumLen[m - 1] + dist3(densePoints[m - 1], densePoints[0]);
  cumLen[m] = totalLength;

  const count = Math.max(16, Math.round(totalLength / targetSpacing));
  const ds = totalLength / count;

  const points: Vec3[] = new Array(count);
  let cursor = 0;
  for (let k = 0; k < count; k++) {
    const targetS = k * ds;
    while (cursor < m - 1 && cumLen[cursor + 1] < targetS) {
      cursor++;
    }
    const s0 = cumLen[cursor];
    const s1 = cumLen[cursor + 1];
    const span = Math.max(1e-9, s1 - s0);
    const frac = (targetS - s0) / span;
    const pA = densePoints[cursor];
    const pB = densePoints[(cursor + 1) % m];
    points[k] = lerpVec(pA, pB, frac);
  }

  return { points, totalLength, ds };
}
