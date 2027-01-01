import * as THREE from 'three';
import type { VehicleState } from '../physics/vehicle.ts';
import type { CarVisual } from '../render/carModel.ts';
import type { TrackModel } from '../track/trackModel.ts';

const RECORD_INTERVAL = 1 / 15; // 15 Hz compact multi-car replay capture
const MAX_FRAMES = 3600; // 4 minutes of full-grid telemetry (< 420 KB)
const FLOATS_PER_CAR = 9; // x, y, z, yaw, steer, pitch, roll, trackS, flags

export type ReplayCamStyle = 'tv' | 'chase' | 'onboard';

interface TvCameraSpot {
  s: number;
  x: number;
  y: number;
  z: number;
  baseFov: number;
}

/**
 * Provides multi-car Broadcast TV Replay (trackside telephoto panning cuts)
 * and an interactive Free-Orbit Photo Mode Studio with PNG snapshot capture.
 */
export class ReplayAndPhotoStudio {
  public mode: 'inactive' | 'replay' | 'photo' = 'inactive';
  private returnToReplay = false;

  // Multi-car recording buffer
  private carCount = 0;
  private frameCount = 0;
  private sampleAccum = 0;
  private times = new Float32Array(MAX_FRAMES);
  private data = new Float32Array(MAX_FRAMES * 8 * FLOATS_PER_CAR);

  // Replay playback state
  private playTime = 0;
  private playing = true;
  private speed = 1.0;
  private focusCar = 0;
  private camStyle: ReplayCamStyle = 'tv';
  private tvSpots: TvCameraSpot[] = [];
  private smoothedLook = new THREE.Vector3();

  // Photo Mode free-orbit state
  private orbitTarget = new THREE.Vector3();
  private orbitYaw = 0.6;
  private orbitPitch = 0.18;
  private orbitDist = 6.8;
  private photoFov = 40;
  private photoRoll = 0;
  private photoExposure = 1.08;
  private showGrid = false;
  private uiHidden = false;
  private dragging = false;
  private panning = false;
  private lastPtrX = 0;
  private lastPtrY = 0;

  private readonly overlay: HTMLElement;
  private readonly gridOverlay: HTMLElement;
  private readonly onExitCallback: () => void;
  private readonly onCaptureFrame: () => string;
  private readonly setExposure: (exp: number) => void;

  private readonly onPtrDown: (e: PointerEvent) => void;
  private readonly onPtrMove: (e: PointerEvent) => void;
  private readonly onPtrUp: () => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onKey: (e: KeyboardEvent) => void;

  constructor(
    uiRoot: HTMLElement,
    canvas: HTMLCanvasElement,
    onExit: () => void,
    capturePngDataUrl: () => string,
    setExposure: (exp: number) => void,
  ) {
    this.onExitCallback = onExit;
    this.onCaptureFrame = capturePngDataUrl;
    this.setExposure = setExposure;

    this.gridOverlay = document.createElement('div');
    this.gridOverlay.className = 'photo-grid-lines';
    this.gridOverlay.hidden = true;
    this.gridOverlay.innerHTML = '<i></i><i></i><b></b><b></b>';
    uiRoot.appendChild(this.gridOverlay);

    this.overlay = document.createElement('div');
    this.overlay.className = 'studio-bar';
    this.overlay.hidden = true;
    uiRoot.appendChild(this.overlay);

    // Interactive mouse / touch orbit & zoom on canvas during Photo Mode
    this.onPtrDown = (e: PointerEvent) => {
      if (this.mode !== 'photo') return;
      this.dragging = e.button === 0;
      this.panning = e.button === 2 || e.shiftKey;
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
    };
    this.onPtrMove = (e: PointerEvent) => {
      if (this.mode !== 'photo' || (!this.dragging && !this.panning)) return;
      const dx = e.clientX - this.lastPtrX;
      const dy = e.clientY - this.lastPtrY;
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
      if (this.panning) {
        const rightX = Math.cos(this.orbitYaw);
        const rightZ = -Math.sin(this.orbitYaw);
        this.orbitTarget.x -= rightX * dx * 0.015;
        this.orbitTarget.z -= rightZ * dx * 0.015;
        this.orbitTarget.y += dy * 0.015;
      } else {
        this.orbitYaw -= dx * 0.0065;
        this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.0055, -0.08, 1.25);
      }
    };
    this.onPtrUp = () => {
      this.dragging = false;
      this.panning = false;
    };
    this.onWheel = (e: WheelEvent) => {
      if (this.mode !== 'photo') return;
      e.preventDefault();
      this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + e.deltaY * 0.008, 2.4, 42);
    };
    this.onKey = (e: KeyboardEvent) => {
      if (this.mode === 'inactive') return;
      if (e.code === 'KeyH' && this.mode === 'photo') {
        this.uiHidden = !this.uiHidden;
        this.overlay.style.opacity = this.uiHidden ? '0.06' : '1';
      }
    };

    canvas.addEventListener('pointerdown', this.onPtrDown);
    window.addEventListener('pointermove', this.onPtrMove);
    window.addEventListener('pointerup', this.onPtrUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKey);
  }

  public get hasRecording(): boolean {
    return this.frameCount > 12;
  }

  public resetRecording(track: TrackModel, carCount: number, playerIndex: number): void {
    this.carCount = Math.min(8, carCount);
    this.frameCount = 0;
    this.sampleAccum = 0;
    this.focusCar = playerIndex;
    this.buildTvCameras(track);
  }

  private buildTvCameras(track: TrackModel): void {
    this.tvSpots = [];
    const step = 165;
    for (let s = 35; s < track.totalLength - 40; s += step) {
      const samp = track.sampleAt(s);
      if (samp.inTunnel) {
        // Dramatic low tunnel wall camera!
        const pose = track.poseAt(s, samp.barrierRight - 0.8);
        this.tvSpots.push({ s, x: pose.x, y: pose.y + 2.2, z: pose.z, baseFov: 50 });
        continue;
      }
      const side = samp.curvature >= 0 ? -1 : 1; // outside of bend for dramatic sweeping arc
      const lat = side * ((side < 0 ? samp.barrierLeft : samp.barrierRight) + 4.5);
      const pose = track.poseAt(s, lat);
      const height = Math.abs(samp.curvature) > 0.008 ? 3.8 : 5.4;
      this.tvSpots.push({ s, x: pose.x, y: pose.y + height, z: pose.z, baseFov: 36 });
    }
  }

  public recordStep(dt: number, raceClock: number, cars: VehicleState[]): void {
    if (this.frameCount >= MAX_FRAMES || cars.length === 0) return;
    this.sampleAccum += dt;
    if (this.frameCount > 0 && this.sampleAccum < RECORD_INTERVAL) return;
    this.sampleAccum = 0;

    const f = this.frameCount++;
    this.times[f] = raceClock;
    const base = f * 8 * FLOATS_PER_CAR;
    const n = Math.min(this.carCount, cars.length);
    for (let i = 0; i < n; i++) {
      const c = cars[i];
      const o = base + i * FLOATS_PER_CAR;
      this.data[o] = c.x;
      this.data[o + 1] = c.y;
      this.data[o + 2] = c.z;
      this.data[o + 3] = c.yaw;
      this.data[o + 4] = c.steerAngle;
      this.data[o + 5] = c.visualPitch;
      this.data[o + 6] = c.visualRoll;
      this.data[o + 7] = c.trackS;
      this.data[o + 8] = (c.brakeLightsOn ? 1 : 0) | (c.backfireTimer > 0.01 ? 2 : 0) | (c.inTunnel ? 4 : 0);
    }
  }

  public enterReplay(playerIndex: number, carNames: string[]): void {
    if (!this.hasRecording) return;
    this.mode = 'replay';
    this.returnToReplay = false;
    this.playTime = 0;
    this.playing = true;
    this.speed = 1.0;
    this.camStyle = 'tv';
    this.focusCar = Math.min(playerIndex, this.carCount - 1);
    this.gridOverlay.hidden = true;
    this.renderReplayControls(carNames);
  }

  public enterPhotoMode(focusCarPos: THREE.Vector3, focusCarYaw: number, fromReplay = false): void {
    this.mode = 'photo';
    this.returnToReplay = fromReplay;
    this.uiHidden = false;
    this.overlay.style.opacity = '1';
    this.orbitTarget.set(focusCarPos.x, focusCarPos.y + 0.68, focusCarPos.z);
    this.orbitYaw = focusCarYaw + 0.62;
    this.orbitPitch = 0.17;
    this.orbitDist = 6.2;
    this.photoFov = 38;
    this.photoRoll = 0;
    this.photoExposure = 1.08;
    this.gridOverlay.hidden = !this.showGrid;
    this.renderPhotoControls();
  }

  public exit(): void {
    if (this.mode === 'photo' && this.returnToReplay) {
      this.mode = 'replay';
      this.gridOverlay.hidden = true;
      this.setExposure(1.06);
      this.renderReplayControls();
      return;
    }
    this.mode = 'inactive';
    this.overlay.hidden = true;
    this.gridOverlay.hidden = true;
    this.setExposure(1.06);
    this.onExitCallback();
  }

  private renderReplayControls(carNames?: string[]): void {
    this.overlay.hidden = false;
    const maxT = this.times[Math.max(0, this.frameCount - 1)] || 1;
    const names = carNames ?? Array.from({ length: this.carCount }, (_, i) => `Car ${i + 1}`);
    this.overlay.innerHTML = `
      <div class="studio-badge">TV REPLAY</div>
      <button class="studio-btn" data-act="play">${this.playing ? '❚❚ Pause' : '▶ Play'}</button>
      <input class="studio-scrub" type="range" min="0" max="${maxT.toFixed(2)}" step="0.05" value="${this.playTime.toFixed(2)}" aria-label="Replay timeline" />
      <button class="studio-btn" data-act="cam">${this.camStyle === 'tv' ? 'Cam: TV Broadcast' : this.camStyle === 'chase' ? 'Cam: Chase' : 'Cam: Onboard'}</button>
      <button class="studio-btn" data-act="spd">${this.speed}×</button>
      <select class="studio-sel" data-act="car" aria-label="Focus driver">
        ${names.slice(0, this.carCount).map((n, i) => `<option value="${i}" ${i === this.focusCar ? 'selected' : ''}>${n}</option>`).join('')}
      </select>
      <button class="studio-btn accent" data-act="photo">Photo Mode</button>
      <button class="studio-btn" data-act="exit">Exit ✕</button>
    `;

    const scrub = this.overlay.querySelector<HTMLInputElement>('.studio-scrub')!;
    scrub.oninput = () => {
      this.playTime = parseFloat(scrub.value);
    };
    this.overlay.querySelector<HTMLSelectElement>('[data-act="car"]')!.onchange = (e) => {
      this.focusCar = Number((e.target as HTMLSelectElement).value);
    };
    this.overlay.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'play') {
        this.playing = !this.playing;
        b.textContent = this.playing ? '❚❚ Pause' : '▶ Play';
      } else if (act === 'cam') {
        this.camStyle = this.camStyle === 'tv' ? 'chase' : this.camStyle === 'chase' ? 'onboard' : 'tv';
        b.textContent =
          this.camStyle === 'tv' ? 'Cam: TV Broadcast' : this.camStyle === 'chase' ? 'Cam: Chase' : 'Cam: Onboard';
      } else if (act === 'spd') {
        this.speed = this.speed === 1 ? 0.5 : this.speed === 0.5 ? 2 : 1;
        b.textContent = `${this.speed}×`;
      } else if (act === 'photo') {
        const pos = this.getInterpolatedCar(this.playTime, this.focusCar);
        this.enterPhotoMode(new THREE.Vector3(pos.x, pos.y, pos.z), pos.yaw, true);
      } else if (act === 'exit') {
        this.returnToReplay = false;
        this.exit();
      }
    };
  }

  private renderPhotoControls(): void {
    this.overlay.hidden = false;
    this.overlay.innerHTML = `
      <div class="studio-badge">PHOTO STUDIO</div>
      <span class="studio-hint">Drag Orbit · Shift+Drag Pan · Scroll Zoom</span>
      <label class="studio-lbl">Zoom <input data-p="fov" type="range" min="20" max="82" step="1" value="${this.photoFov}" /></label>
      <label class="studio-lbl">Tilt <input data-p="roll" type="range" min="-24" max="24" step="1" value="${this.photoRoll}" /></label>
      <label class="studio-lbl">Exp <input data-p="exp" type="range" min="0.7" max="1.45" step="0.03" value="${this.photoExposure}" /></label>
      <button class="studio-btn" data-act="grid">${this.showGrid ? 'Grid: On' : 'Grid: Off'}</button>
      <button class="studio-btn accent" data-act="snap">Save PNG</button>
      <button class="studio-btn" data-act="exit">${this.returnToReplay ? '← Replay' : 'Resume ✕'}</button>
    `;

    this.overlay.querySelector<HTMLInputElement>('[data-p="fov"]')!.oninput = (e) => {
      this.photoFov = parseFloat((e.target as HTMLInputElement).value);
    };
    this.overlay.querySelector<HTMLInputElement>('[data-p="roll"]')!.oninput = (e) => {
      this.photoRoll = parseFloat((e.target as HTMLInputElement).value);
    };
    this.overlay.querySelector<HTMLInputElement>('[data-p="exp"]')!.oninput = (e) => {
      this.photoExposure = parseFloat((e.target as HTMLInputElement).value);
      this.setExposure(this.photoExposure);
    };
    this.overlay.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      if (b.dataset.act === 'grid') {
        this.showGrid = !this.showGrid;
        this.gridOverlay.hidden = !this.showGrid;
        b.textContent = this.showGrid ? 'Grid: On' : 'Grid: Off';
      } else if (b.dataset.act === 'snap') {
        this.overlay.hidden = true;
        this.gridOverlay.hidden = true;
        const url = this.onCaptureFrame();
        this.overlay.hidden = false;
        this.gridOverlay.hidden = !this.showGrid;
        const a = document.createElement('a');
        a.href = url;
        a.download = `westline-gt-${Date.now()}.png`;
        a.click();
        b.textContent = 'Saved ✓';
        setTimeout(() => (b.textContent = 'Save PNG'), 1400);
      } else if (b.dataset.act === 'exit') {
        this.exit();
      }
    };
  }

  private getInterpolatedCar(t: number, carIdx: number) {
    let lo = 0;
    let hi = Math.max(0, this.frameCount - 1);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.times[mid] <= t) lo = mid;
      else hi = mid;
    }
    const t0 = this.times[lo] ?? 0;
    const t1 = this.times[hi] ?? 0.01;
    const alpha = t1 > t0 ? THREE.MathUtils.clamp((t - t0) / (t1 - t0), 0, 1) : 0;

    const o0 = (lo * 8 + carIdx) * FLOATS_PER_CAR;
    const o1 = (hi * 8 + carIdx) * FLOATS_PER_CAR;
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    let dyaw = this.data[o1 + 3] - this.data[o0 + 3];
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;

    const flags = this.data[o0 + 8] | 0;
    return {
      x: lerp(this.data[o0], this.data[o1]),
      y: lerp(this.data[o0 + 1], this.data[o1 + 1]),
      z: lerp(this.data[o0 + 2], this.data[o1 + 2]),
      yaw: this.data[o0 + 3] + dyaw * alpha,
      steer: lerp(this.data[o0 + 4], this.data[o1 + 4]),
      pitch: lerp(this.data[o0 + 5], this.data[o1 + 5]),
      roll: lerp(this.data[o0 + 6], this.data[o1 + 6]),
      trackS: this.data[o0 + 7],
      brakeOn: (flags & 1) !== 0,
      inTunnel: (flags & 4) !== 0,
    };
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    visuals: CarVisual[],
    track: TrackModel,
    isQuickRace: boolean,
    playerSlotIndex: number,
  ): { focusPos: THREE.Vector3; focusYaw: number; tunnelFactor: number } {
    if (this.mode === 'replay') {
      const maxT = this.times[Math.max(0, this.frameCount - 1)] || 1;
      if (this.playing) {
        this.playTime += dt * this.speed;
        if (this.playTime > maxT) this.playTime = 0;
        const scrub = this.overlay.querySelector<HTMLInputElement>('.studio-scrub');
        if (scrub) scrub.value = this.playTime.toFixed(2);
      }

      // Pose all recorded cars cleanly
      for (let i = 0; i < this.carCount; i++) {
        const c = this.getInterpolatedCar(this.playTime, i);
        const visIdx = isQuickRace ? i : playerSlotIndex;
        const vis = visuals[visIdx];
        if (!vis) continue;
        vis.root.visible = true;
        vis.updateFromPose(
          {
            x: c.x,
            y: c.y,
            z: c.z,
            yaw: c.yaw,
            visualPitch: c.pitch,
            visualRoll: c.roll,
            roadPitch: 0,
            roadRoll: 0,
            steerAngle: c.steer,
            wheelSpin: [this.playTime * 32, this.playTime * 32, this.playTime * 32, this.playTime * 32],
            suspensionY: [0, 0, 0, 0],
          },
          c.brakeOn,
          c.inTunnel ? 1 : 0,
        );
      }

      const focus = this.getInterpolatedCar(this.playTime, this.focusCar);
      const focusVec = new THREE.Vector3(focus.x, focus.y + 0.65, focus.z);
      const fx = -Math.sin(focus.yaw);
      const fz = -Math.cos(focus.yaw);

      if (this.camStyle === 'tv' && this.tvSpots.length > 0) {
        // Pick closest trackside broadcast camera
        let best = this.tvSpots[0];
        let bestDist = Infinity;
        for (const spot of this.tvSpots) {
          const d = Math.abs(track.deltaS(spot.s, focus.trackS));
          if (d < bestDist) {
            bestDist = d;
            best = spot;
          }
        }
        camera.position.set(best.x, best.y, best.z);
        this.smoothedLook.lerp(focusVec, Math.min(1, dt * 14));
        if (this.smoothedLook.distanceTo(focusVec) > 25) this.smoothedLook.copy(focusVec);
        camera.lookAt(this.smoothedLook);
        const worldDist = camera.position.distanceTo(focusVec);
        // Telephoto broadcast zoom!
        camera.fov = THREE.MathUtils.clamp(best.baseFov * (26 / Math.max(12, worldDist)), 22, 54);
        camera.updateProjectionMatrix();
      } else if (this.camStyle === 'onboard') {
        camera.position.set(focus.x - fx * 0.25, focus.y + 1.24, focus.z - fz * 0.25);
        camera.lookAt(focus.x + fx * 26, focus.y + 0.65, focus.z + fz * 26);
        camera.fov = 64;
        camera.updateProjectionMatrix();
      } else {
        camera.position.set(focus.x - fx * 6.4, focus.y + 2.2, focus.z - fz * 6.4);
        camera.lookAt(focus.x + fx * 8, focus.y + 0.7, focus.z + fz * 8);
        camera.fov = 52;
        camera.updateProjectionMatrix();
      }

      return { focusPos: focusVec, focusYaw: focus.yaw, tunnelFactor: focus.inTunnel ? 1 : 0 };
    }

    // Photo Mode free-orbit camera
    const cosP = Math.cos(this.orbitPitch);
    const camX = this.orbitTarget.x + Math.sin(this.orbitYaw) * cosP * this.orbitDist;
    const camY = Math.max(this.orbitTarget.y - 0.45, this.orbitTarget.y + Math.sin(this.orbitPitch) * this.orbitDist);
    const camZ = this.orbitTarget.z + Math.cos(this.orbitYaw) * cosP * this.orbitDist;
    camera.position.set(camX, camY, camZ);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.orbitTarget);
    if (Math.abs(this.photoRoll) > 0.1) {
      camera.rotateZ(THREE.MathUtils.degToRad(this.photoRoll));
    }
    camera.fov = this.photoFov;
    camera.updateProjectionMatrix();
    return { focusPos: this.orbitTarget, focusYaw: this.orbitYaw, tunnelFactor: 0 };
  }

  public dispose(canvas: HTMLCanvasElement): void {
    canvas.removeEventListener('pointerdown', this.onPtrDown);
    window.removeEventListener('pointermove', this.onPtrMove);
    window.removeEventListener('pointerup', this.onPtrUp);
    canvas.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKey);
    this.overlay.remove();
    this.gridOverlay.remove();
  }
}
