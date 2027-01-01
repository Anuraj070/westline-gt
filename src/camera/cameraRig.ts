import * as THREE from 'three';
import { CAMERA_CONFIG } from '../config/cameraConfig.ts';
import type { CameraSettings } from '../config/assistConfig.ts';
import type { InterpolatedPose } from '../physics/simulation.ts';
import type { TrackModel } from '../track/trackModel.ts';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class CameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  private smoothedYaw = 0;
  private smoothedPos = new THREE.Vector3();
  private smoothedTarget = new THREE.Vector3();
  private smoothedFov = CAMERA_CONFIG.close.baseFov;
  private initialized = false;
  private shakeSeed = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(CAMERA_CONFIG.close.baseFov, aspect, 0.15, 3200);
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  public resetHistory(): void {
    this.initialized = false;
  }

  /**
   * Title screen hero shot: rear three-quarter view of Veyra S6 #27 in the shaded
   * pit bay, warm western sky tracing roof and left fender, framing start gantry,
   * ocean stripe, and fluttering coastal flag through the opening.
   */
  public applyPitBayHeroView(carX: number, carY: number, carZ: number, carYaw: number, time: number): void {
    const breatheX = Math.sin(time * 0.25) * 0.14;
    const breatheY = Math.cos(time * 0.2) * 0.03;

    const fx = -Math.sin(carYaw);
    const fz = -Math.cos(carYaw);
    const rx = Math.cos(carYaw);
    const rz = -Math.sin(carYaw);

    // Classic Gran Turismo rear three-quarter hero shot:
    // Positions camera to the RIGHT-REAR looking diagonally across the sculpted roof,
    // left fender, and taillights out toward the start gantry, coastal flag, and sunlit sea!
    // Shifts car slightly right of center so title & "Race now" button have clean breathing room.
    const camX = carX + rx * (2.9 + breatheX) - fx * 4.55;
    const camY = carY + 1.24 + breatheY;
    const camZ = carZ + rz * (2.9 + breatheX) - fz * 4.55;

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(carX - rx * 1.15 + fx * 1.6, carY + 0.78, carZ - rz * 1.15 + fz * 1.6);
    this.camera.fov = 42;
    this.camera.updateProjectionMatrix();
    this.initialized = false;
  }

  /**
   * Skippable pre-race grid intro cut: dramatic low front-left 3/4 sweep
   * rising smoothly behind the staggered 6-car grid framing the gantry lights.
   */
  public applyGridIntroView(
    pose: InterpolatedPose,
    progress: number, // 0..1
    track: TrackModel,
  ): void {
    const fx = -Math.sin(pose.yaw);
    const fz = -Math.cos(pose.yaw);
    const rx = Math.cos(pose.yaw);
    const rz = -Math.sin(pose.yaw);

    if (progress < 0.50) {
      const t = progress / 0.50;
      const ease = t * t * (3 - 2 * t);
      // Generous clearance outside the car so it NEVER clips inside bodywork or arches!
      const side = -3.45 + ease * 0.55;
      const fwd = 4.65 - ease * 1.4;
      const cx = pose.x + rx * side + fx * fwd;
      const cy = pose.y + 0.88 + ease * 0.25;
      const cz = pose.z + rz * side + fz * fwd;
      this.camera.position.set(cx, cy, cz);
      this.camera.lookAt(pose.x + fx * 0.6, pose.y + 0.72, pose.z + fz * 0.6);
      this.camera.fov = 44;
      this.camera.updateProjectionMatrix();
      this.initialized = false;
    } else {
      const t = (progress - 0.50) / 0.50;
      const ease = 1 - Math.pow(1 - t, 3);
      const cfg = CAMERA_CONFIG.close;
      const chaseX = pose.x - fx * cfg.distance;
      const chaseY = pose.y + cfg.height;
      const chaseZ = pose.z - fz * cfg.distance;
      const startX = pose.x - rx * 3.1 - fx * 3.2;
      const startY = pose.y + 1.45;
      const startZ = pose.z - rz * 3.1 - fz * 3.2;
      const cx = startX + (chaseX - startX) * ease;
      const cy = startY + (chaseY - startY) * ease;
      const cz = startZ + (chaseZ - startZ) * ease;
      const proj = track.projectPoint(cx, cz, undefined);
      this.camera.position.set(cx, Math.max(cy, proj.y + 0.85), cz);
      this.camera.lookAt(pose.x + fx * cfg.lookAheadDist, pose.y + cfg.lookAheadHeight, pose.z + fz * cfg.lookAheadDist);
      this.camera.fov = 46 + (cfg.baseFov - 46) * ease;
      this.camera.updateProjectionMatrix();
    }
  }

  public update(
    pose: InterpolatedPose,
    speedMs: number,
    steerInput: number,
    curbRumble: number,
    impactIntensity: number,
    tunnelFactor: number,
    trackS: number,
    track: TrackModel,
    settings: CameraSettings,
    lookBack: boolean,
    dt: number,
  ): void {
    const mode = settings.mode;
    const speedFrac = clamp(speedMs / CAMERA_CONFIG.fovSpeedRefMs, 0, 1);

    if (mode === 'hood' && !lookBack) {
      const hCfg = CAMERA_CONFIG.hood;
      const fx = -Math.sin(pose.yaw);
      const fz = -Math.cos(pose.yaw);
      const cx = pose.x + fx * hCfg.forwardOffset;
      const cy = pose.y + hCfg.height;
      const cz = pose.z + fz * hCfg.forwardOffset;

      let sx = 0;
      let sy = 0;
      if (settings.shake && !settings.reducedMotion) {
        this.shakeSeed += dt * 42;
        const amp = curbRumble * 0.015 + impactIntensity * 0.045;
        sx = Math.sin(this.shakeSeed * 1.9) * amp;
        sy = Math.cos(this.shakeSeed * 2.3) * amp;
      }

      this.camera.position.set(cx + sx, cy + sy, cz);
      this.camera.lookAt(
        pose.x + fx * hCfg.lookAheadDist,
        pose.y + hCfg.lookAheadHeight + Math.sin(pose.roadPitch) * hCfg.lookAheadDist,
        pose.z + fz * hCfg.lookAheadDist,
      );
      const targetFov = settings.dynamicFov && !settings.reducedMotion
        ? hCfg.baseFov + (hCfg.maxFov - hCfg.baseFov) * speedFrac
        : hCfg.baseFov;
      this.smoothedFov += (targetFov - this.smoothedFov) * clamp(6 * dt, 0, 1);
      this.camera.fov = this.smoothedFov;
      this.camera.updateProjectionMatrix();
      this.initialized = false;
      return;
    }

    const cfg = mode === 'far' ? CAMERA_CONFIG.far : CAMERA_CONFIG.close;

    if (!this.initialized) {
      this.smoothedYaw = pose.yaw;
      const fx = -Math.sin(pose.yaw);
      const fz = -Math.cos(pose.yaw);
      this.smoothedPos.set(pose.x - fx * cfg.distance, pose.y + cfg.height, pose.z - fz * cfg.distance);
      this.smoothedTarget.set(pose.x + fx * cfg.lookAheadDist, pose.y + cfg.lookAheadHeight, pose.z + fz * cfg.lookAheadDist);
      this.smoothedFov = cfg.baseFov;
      this.initialized = true;
    }

    const targetYaw = lookBack ? pose.yaw + Math.PI : pose.yaw;
    if (lookBack) {
      this.smoothedYaw = targetYaw;
    } else {
      const yawLerp = settings.reducedMotion ? 1.0 : clamp(cfg.yawStiffness * dt, 0, 1);
      this.smoothedYaw = lerpAngle(this.smoothedYaw, targetYaw, yawLerp);
      // Clamp yaw lag so camera stays responsive without swinging violently during slides
      let lag = this.smoothedYaw - targetYaw;
      while (lag > Math.PI) lag -= Math.PI * 2;
      while (lag < -Math.PI) lag += Math.PI * 2;
      if (Math.abs(lag) > cfg.maxYawLag) {
        this.smoothedYaw = targetYaw + Math.sign(lag) * cfg.maxYawLag;
      }
    }

    const cfx = -Math.sin(this.smoothedYaw);
    const cfz = -Math.cos(this.smoothedYaw);
    const crx = Math.cos(this.smoothedYaw);
    const crz = -Math.sin(this.smoothedYaw);

    // Subtle lateral look-ahead from steering to show apexes cleanly
    const steerLead = lookBack || settings.reducedMotion ? 0 : steerInput * 0.85 * Math.min(1, speedMs / 12);
    const idealPos = new THREE.Vector3(
      pose.x - cfx * cfg.distance + crx * steerLead * 0.3,
      pose.y + cfg.height,
      pose.z - cfz * cfg.distance + crz * steerLead * 0.3,
    );

    // Protect camera from clipping into barriers, terrain, or tunnel roof
    const camProj = track.projectPoint(idealPos.x, idealPos.z, trackS);
    const maxLat = Math.max(2, camProj.barrierRight - 0.65);
    const minLat = -Math.max(2, camProj.barrierLeft - 0.65);
    if (camProj.d > maxLat || camProj.d < minLat) {
      const clampedD = clamp(camProj.d, minLat, maxLat);
      const rL = Math.hypot(camProj.right.x, camProj.right.z) || 1;
      idealPos.x = camProj.pos.x + (camProj.right.x / rL) * clampedD;
      idealPos.z = camProj.pos.z + (camProj.right.z / rL) * clampedD;
    }
    const minCamY = camProj.y + 0.85;
    const maxCamY = tunnelFactor > 0.25 ? camProj.y + CAMERA_CONFIG.tunnelMaxCameraHeightOffset : Infinity;
    idealPos.y = clamp(idealPos.y, minCamY, maxCamY);

    if (lookBack) {
      this.smoothedPos.copy(idealPos);
    } else {
      const posLerp = settings.reducedMotion ? 1.0 : clamp(cfg.posStiffness * dt, 0, 1);
      this.smoothedPos.lerp(idealPos, posLerp);
      // Keep strict tunnel ceiling clamp after interpolation
      if (tunnelFactor > 0.25) {
        this.smoothedPos.y = Math.min(this.smoothedPos.y, camProj.y + CAMERA_CONFIG.tunnelMaxCameraHeightOffset);
      }
      this.smoothedPos.y = Math.max(this.smoothedPos.y, camProj.y + 0.72);
    }

    const idealTarget = new THREE.Vector3(
      pose.x + cfx * cfg.lookAheadDist + crx * steerLead,
      pose.y + cfg.lookAheadHeight + Math.sin(pose.roadPitch) * 3.5,
      pose.z + cfz * cfg.lookAheadDist + crz * steerLead,
    );
    if (lookBack) {
      this.smoothedTarget.copy(idealTarget);
    } else {
      this.smoothedTarget.lerp(idealTarget, clamp(14 * dt, 0, 1));
    }

    // Restrained tactile camera shake (curb rumble + impacts only)
    let sx = 0;
    let sy = 0;
    if (settings.shake && !settings.reducedMotion && (curbRumble > 0.05 || impactIntensity > 0.05)) {
      this.shakeSeed += dt * 45;
      const amp = curbRumble * 0.025 + impactIntensity * 0.085;
      sx = Math.sin(this.shakeSeed * 1.7) * amp;
      sy = Math.cos(this.shakeSeed * 2.4) * amp;
    }

    this.camera.position.set(this.smoothedPos.x + sx, this.smoothedPos.y + sy, this.smoothedPos.z);
    this.camera.lookAt(this.smoothedTarget);

    // Smooth speed-based FOV (52 -> 60 deg on close chase; zero shift zoom pump)
    const targetFov = settings.dynamicFov && !settings.reducedMotion && !lookBack
      ? cfg.baseFov + (cfg.maxFov - cfg.baseFov) * speedFrac
      : cfg.baseFov;
    this.smoothedFov += (targetFov - this.smoothedFov) * clamp(4.5 * dt, 0, 1);
    this.camera.fov = this.smoothedFov;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Free debug camera placement for inspecting landmarks (tunnel exit, hairpin, lighthouse, finish).
   */
  public applyCustomView(
    pos: [number, number, number],
    lookAt: [number, number, number],
    fov = 52,
  ): void {
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.initialized = false;
  }
}
