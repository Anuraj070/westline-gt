import type { TrackModel } from '../track/trackModel.ts';
import type { VehicleState } from './vehicle.ts';

function syncBodyVelocities(car: VehicleState): void {
  const fx = -Math.sin(car.yaw);
  const fz = -Math.cos(car.yaw);
  const rx = Math.cos(car.yaw);
  const rz = -Math.sin(car.yaw);
  car.vx = car.worldVx * fx + car.worldVz * fz;
  car.vy = car.worldVx * rx + car.worldVz * rz;
  car.speed = Math.hypot(car.vx, car.vy);
}

/**
 * Resolves barrier impacts for all 4 corners of the car against the track's
 * left/right barrier envelope. Uses low restitution and sliding friction so
 * glancing scrapes cost speed while preserving control, and head-on hits never
 * tunnel, launch, or embed.
 */
export function resolveBarrierCollision(car: VehicleState, track: TrackModel): boolean {
  const cfg = car.config;
  const halfL = cfg.length * 0.48;
  const halfW = cfg.width * 0.48;
  const fx = -Math.sin(car.yaw);
  const fz = -Math.cos(car.yaw);
  const rx = Math.cos(car.yaw);
  const rz = -Math.sin(car.yaw);

  const corners: ReadonlyArray<readonly [number, number]> = [
    [halfL, -halfW],
    [halfL, halfW],
    [-halfL, -halfW],
    [-halfL, halfW],
  ];

  let collided = false;
  let maxPenetration = 0;
  let pushNormX = 0;
  let pushNormZ = 0;
  let avgFwdOffset = 0;
  let hitCount = 0;

  const centerProj = track.projectPoint(car.x, car.z, car.trackS);
  const tHorizLen = Math.hypot(centerProj.tangent.x, centerProj.tangent.z) || 1;
  const tx = centerProj.tangent.x / tHorizLen;
  const tz = centerProj.tangent.z / tHorizLen;
  const rHorizLen = Math.hypot(centerProj.right.x, centerProj.right.z) || 1;
  const crx = centerProj.right.x / rHorizLen;
  const crz = centerProj.right.z / rHorizLen;

  for (let i = 0; i < corners.length; i++) {
    const [cl, cw] = corners[i];
    const wx = car.x + fx * cl + rx * cw;
    const wz = car.z + fz * cl + rz * cw;
    const dx = wx - centerProj.pos.x;
    const dz = wz - centerProj.pos.z;
    const d = dx * crx + dz * crz;

    if (d > centerProj.barrierRight) {
      const pen = d - centerProj.barrierRight;
      if (pen > maxPenetration) maxPenetration = pen;
      pushNormX = -crx;
      pushNormZ = -crz;
      avgFwdOffset += cl;
      hitCount++;
      collided = true;
    } else if (d < -centerProj.barrierLeft) {
      const pen = -centerProj.barrierLeft - d;
      if (pen > maxPenetration) maxPenetration = pen;
      pushNormX = crx;
      pushNormZ = crz;
      avgFwdOffset += cl;
      hitCount++;
      collided = true;
    }
  }

  if (!collided || hitCount === 0) return false;

  // Push out smoothly (full penetration correction prevents embedding/tunneling)
  car.x += pushNormX * (maxPenetration + 0.015);
  car.z += pushNormZ * (maxPenetration + 0.015);

  const vn = car.worldVx * pushNormX + car.worldVz * pushNormZ;
  const vt = car.worldVx * tx + car.worldVz * tz;

  if (vn < 0) {
    const impactSpeed = -vn;
    const restitution = 0.12;
    const newVn = -vn * restitution;
    // Sliding friction scrubs speed proportional to impact normal speed
    const frictionDrop = Math.min(Math.abs(vt), impactSpeed * 0.42 + 0.45);
    const newVt = vt - Math.sign(vt) * frictionDrop;

    car.worldVx = pushNormX * newVn + tx * newVt;
    car.worldVz = pushNormZ * newVn + tz * newVt;
    syncBodyVelocities(car);

    // Subtle yaw straightening on glancing wall scrape so the car slides along the barrier
    const hitBias = avgFwdOffset / hitCount;
    const alignCross = fx * pushNormX + fz * pushNormZ;
    car.yawRate *= 0.45;
    if (hitBias > 0.25 && impactSpeed > 1.5) {
      car.yawRate += Math.sign(alignCross) * Math.min(1.1, impactSpeed * 0.06);
    }

    if (impactSpeed > 1.8) {
      car.impactIntensity = Math.max(car.impactIntensity, Math.min(1, impactSpeed / 16));
    }
    car.wallScrapeIntensity = Math.max(car.wallScrapeIntensity, Math.min(1, Math.abs(vt) / 28));
  } else {
    // Still sliding along wall
    car.worldVx *= 0.996;
    car.worldVz *= 0.996;
    syncBodyVelocities(car);
    car.wallScrapeIntensity = Math.max(car.wallScrapeIntensity, Math.min(0.65, Math.abs(vt) / 30));
  }

  return true;
}

/**
 * Resolves car-to-car contacts using two overlapping bounding circles per car
 * (front & rear capsule), preserving clean side-by-side racing and preventing
 * cars from passing through or launching each other.
 */
export function resolveCarCollisions(cars: VehicleState[]): number {
  let contacts = 0;
  const circleRadius = 0.94;
  const circleOffset = 1.24;
  const minDist = circleRadius * 2;
  const minDistSq = minDist * minDist;

  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    if (a.invulnerableTimer > 0) continue;
    const afx = -Math.sin(a.yaw);
    const afz = -Math.cos(a.yaw);

    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j];
      if (b.invulnerableTimer > 0) continue;
      // Quick broadphase check
      const cdx = b.x - a.x;
      const cdz = b.z - a.z;
      if (cdx * cdx + cdz * cdz > 28) continue;

      const bfx = -Math.sin(b.yaw);
      const bfz = -Math.cos(b.yaw);

      let deepestPen = 0;
      let normX = 0;
      let normZ = 0;

      for (const ao of [-circleOffset, circleOffset]) {
        const ax = a.x + afx * ao;
        const az = a.z + afz * ao;
        for (const bo of [-circleOffset, circleOffset]) {
          const bx = b.x + bfx * bo;
          const bz = b.z + bfz * bo;
          const dx = bx - ax;
          const dz = bz - az;
          const dSq = dx * dx + dz * dz;
          if (dSq < minDistSq && dSq > 1e-8) {
            const dist = Math.sqrt(dSq);
            const pen = minDist - dist;
            if (pen > deepestPen) {
              deepestPen = pen;
              normX = dx / dist;
              normZ = dz / dist;
            }
          }
        }
      }

      if (deepestPen <= 0) continue;
      contacts++;

      // Positional separation
      const sep = deepestPen * 0.52;
      a.x -= normX * sep;
      a.z -= normZ * sep;
      b.x += normX * sep;
      b.z += normZ * sep;

      // Relative velocity impulse (low restitution = realistic touring/GT rub)
      const rvx = b.worldVx - a.worldVx;
      const rvz = b.worldVz - a.worldVz;
      const velAlongNorm = rvx * normX + rvz * normZ;
      if (velAlongNorm >= 0) continue;

      const e = 0.14;
      const impulse = (-(1 + e) * velAlongNorm) * 0.5;
      a.worldVx -= normX * impulse;
      a.worldVz -= normZ * impulse;
      b.worldVx += normX * impulse;
      b.worldVz += normZ * impulse;

      // Tangential rub friction
      const tx = -normZ;
      const tz = normX;
      const relTan = rvx * tx + rvz * tz;
      const fric = relTan * 0.08;
      a.worldVx += tx * fric;
      a.worldVz += tz * fric;
      b.worldVx -= tx * fric;
      b.worldVz -= tz * fric;

      syncBodyVelocities(a);
      syncBodyVelocities(b);

      a.yawRate *= 0.72;
      b.yawRate *= 0.72;

      const impact = Math.min(1, Math.abs(velAlongNorm) / 10);
      if (impact > 0.15) {
        a.impactIntensity = Math.max(a.impactIntensity, impact);
        b.impactIntensity = Math.max(b.impactIntensity, impact);
      }
    }
  }

  return contacts;
}
