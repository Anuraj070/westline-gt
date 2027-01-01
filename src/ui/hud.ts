import type { VehicleState } from '../physics/vehicle.ts';
import type { DriverProgress, RaceMode } from '../race/rules.ts';
import type { TrackModel } from '../track/trackModel.ts';

export function formatTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '--:--.---';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds - Math.floor(seconds)) * 1000);
  return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
}

export function formatDelta(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return '';
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${Math.abs(delta).toFixed(3)}`;
}

export interface HudUpdateData {
  mode: RaceMode;
  playerCar: VehicleState;
  playerProgress: DriverProgress;
  rank: number;
  totalCars: number;
  allCars: VehicleState[];
  raceClock: number;
  personalBest: number | null;
  liveGhostDelta: number | null;
  minimalHud: boolean;
  showDevOverlay: boolean;
  hasDriven: boolean;
  recoverHoldProgress: number;
  countdownState: { active: boolean; litCount: number; goFlash: boolean; skippable: boolean };
  frameMs: number;
  drawCalls: number;
  ghostHidden: boolean;
}

export class RaceHud {
  private readonly root: HTMLElement;
  private readonly track: TrackModel;
  private readonly mapDots: SVGCircleElement[] = [];
  private readonly playerArrow: SVGPolygonElement;

  private readonly topLeft: HTMLElement;
  private readonly posValue: HTMLElement;
  private readonly lapValue: HTMLElement;
  private readonly posLabel: HTMLElement;
  private readonly lapLabel: HTMLElement;

  private readonly timeValue: HTMLElement;
  private readonly deltaEl: HTMLElement;
  private readonly invalidEl: HTMLElement;

  private readonly minimapWrap: HTMLElement;
  private readonly clusterWrap: HTMLElement;
  private readonly absPill: HTMLElement;
  private readonly tcPill: HTMLElement;
  private readonly escPill: HTMLElement;
  private readonly drsPill: HTMLElement;
  private readonly towPill: HTMLElement;
  private readonly ersFill: HTMLElement;
  private readonly brakeFill: HTMLElement;
  private readonly throttleFill: HTMLElement;
  private readonly revFill: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly gearEl: HTMLElement;

  private readonly bannerWrap: HTMLElement;
  private readonly bannerPill: HTMLElement;
  private readonly controlHint: HTMLElement;
  private readonly countdownWrap: HTMLElement;
  private readonly lampsRow: HTMLElement;
  private readonly lampDots: HTMLElement[] = [];
  private readonly skipHint: HTMLElement;
  private readonly devOverlay: HTMLElement;

  private readonly mapScale: number;
  private readonly mapOffX: number;
  private readonly mapOffZ: number;

  constructor(container: HTMLElement, track: TrackModel) {
    this.track = track;
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.style.display = 'none';

    // Top Left (P5 / 6 and Lap 1 / 3, or TT Lap & PB)
    this.topLeft = document.createElement('div');
    this.topLeft.className = 'hud-top-left';
    this.topLeft.innerHTML = `
      <div class="hud-card">
        <div class="hud-label" data-role="pos-label">Position</div>
        <div class="hud-big tabular" data-role="pos-val">P5 <span>/ 6</span></div>
      </div>
      <div class="hud-card neutral">
        <div class="hud-label" data-role="lap-label">Lap</div>
        <div class="hud-big tabular" data-role="lap-val">1 <span>/ 3</span></div>
      </div>
    `;
    this.posLabel = this.topLeft.querySelector('[data-role="pos-label"]')!;
    this.posValue = this.topLeft.querySelector('[data-role="pos-val"]')!;
    this.lapLabel = this.topLeft.querySelector('[data-role="lap-label"]')!;
    this.lapValue = this.topLeft.querySelector('[data-role="lap-val"]')!;

    // Top Right (Time + signed sector/ghost delta)
    const topRight = document.createElement('div');
    topRight.className = 'hud-top-right';
    topRight.innerHTML = `
      <div class="hud-card neutral">
        <div class="hud-label">Time</div>
        <div class="hud-time tabular" data-role="time-val">0:00.000</div>
      </div>
      <div class="hud-delta tabular" data-role="delta" style="display:none"></div>
      <div class="hud-invalid" data-role="invalid" style="display:none"></div>
    `;
    this.timeValue = topRight.querySelector('[data-role="time-val"]')!;
    this.deltaEl = topRight.querySelector('[data-role="delta"]')!;
    this.invalidEl = topRight.querySelector('[data-role="invalid"]')!;

    // Bottom Left: Simplified accurate SVG Minimap
    this.minimapWrap = document.createElement('div');
    this.minimapWrap.className = 'hud-minimap';
    const b = track.bounds;
    const pad = 50;
    const w = b.maxX - b.minX + pad * 2;
    const h = b.maxZ - b.minZ + pad * 2;
    const svgW = 146;
    const svgH = 106;
    this.mapScale = Math.min(svgW / w, svgH / h);
    this.mapOffX = (svgW - (b.maxX - b.minX) * this.mapScale) * 0.5 - b.minX * this.mapScale;
    this.mapOffZ = (svgH - (b.maxZ - b.minZ) * this.mapScale) * 0.5 - b.minZ * this.mapScale;

    let pathD = '';
    for (let i = 0; i < track.count; i += 8) {
      const p = track.samples[i].pos;
      const mx = p.x * this.mapScale + this.mapOffX;
      const mz = p.z * this.mapScale + this.mapOffZ;
      pathD += (i === 0 ? 'M' : 'L') + mx.toFixed(1) + ',' + mz.toFixed(1) + ' ';
    }
    pathD += 'Z';

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
    svg.style.width = '100%';
    svg.style.height = '100%';

    const trackPath = document.createElementNS(svgNS, 'path');
    trackPath.setAttribute('d', pathD);
    trackPath.setAttribute('fill', 'none');
    trackPath.setAttribute('stroke', 'rgba(243,239,230,0.45)');
    trackPath.setAttribute('stroke-width', '3.2');
    trackPath.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(trackPath);

    // Start line tick
    const p0 = track.samples[0].pos;
    const startDot = document.createElementNS(svgNS, 'circle');
    startDot.setAttribute('cx', (p0.x * this.mapScale + this.mapOffX).toFixed(1));
    startDot.setAttribute('cy', (p0.z * this.mapScale + this.mapOffZ).toFixed(1));
    startDot.setAttribute('r', '2.5');
    startDot.setAttribute('fill', '#f3efe6');
    svg.appendChild(startDot);

    for (let i = 0; i < 6; i++) {
      const dot = document.createElementNS(svgNS, 'circle');
      dot.setAttribute('r', '3.0');
      dot.setAttribute('fill', 'rgba(243,239,230,0.72)');
      svg.appendChild(dot);
      this.mapDots.push(dot);
    }

    this.playerArrow = document.createElementNS(svgNS, 'polygon');
    this.playerArrow.setAttribute('points', '0,-5.5 4,4.2 -4,4.2');
    this.playerArrow.setAttribute('fill', '#ef4d33');
    this.playerArrow.setAttribute('stroke', '#14171c');
    this.playerArrow.setAttribute('stroke-width', '0.8');
    svg.appendChild(this.playerArrow);

    this.minimapWrap.appendChild(svg);

    // Bottom Right: Cluster
    this.clusterWrap = document.createElement('div');
    this.clusterWrap.className = 'hud-cluster';
    this.clusterWrap.innerHTML = `
      <div class="hud-assists">
        <div class="assist-pill drs" data-role="drs" style="display:none">DRS</div>
        <div class="assist-pill tow" data-role="tow" style="display:none">TOW</div>
        <div class="assist-pill" data-role="abs" style="display:none">ABS</div>
        <div class="assist-pill" data-role="tc" style="display:none">TC</div>
        <div class="assist-pill" data-role="esc" style="display:none">ESC</div>
      </div>
      <div class="input-bars">
        <div class="input-bar-track"><div class="input-bar-fill brake" data-role="brake-bar"></div></div>
        <div class="input-bar-track"><div class="input-bar-fill throttle" data-role="throttle-bar"></div></div>
      </div>
      <div class="speed-block">
        <div class="rev-bar-wrap"><div class="rev-bar-fill" data-role="rev-fill"></div></div>
        <div class="ers-bar-wrap" title="Hybrid Overtake Battery (Hold Shift or F)"><div class="ers-bar-fill" data-role="ers-fill"></div></div>
        <div class="speed-readout tabular" data-role="speed">0</div>
        <div class="speed-unit">KM/H</div>
      </div>
      <div class="gear-badge tabular" data-role="gear">1</div>
    `;
    this.drsPill = this.clusterWrap.querySelector('[data-role="drs"]')!;
    this.towPill = this.clusterWrap.querySelector('[data-role="tow"]')!;
    this.ersFill = this.clusterWrap.querySelector('[data-role="ers-fill"]')!;
    this.absPill = this.clusterWrap.querySelector('[data-role="abs"]')!;
    this.tcPill = this.clusterWrap.querySelector('[data-role="tc"]')!;
    this.escPill = this.clusterWrap.querySelector('[data-role="esc"]')!;
    this.brakeFill = this.clusterWrap.querySelector('[data-role="brake-bar"]')!;
    this.throttleFill = this.clusterWrap.querySelector('[data-role="throttle-bar"]')!;
    this.revFill = this.clusterWrap.querySelector('[data-role="rev-fill"]')!;
    this.speedEl = this.clusterWrap.querySelector('[data-role="speed"]')!;
    this.gearEl = this.clusterWrap.querySelector('[data-role="gear"]')!;

    // Center warning / recovery banner
    this.bannerWrap = document.createElement('div');
    this.bannerWrap.className = 'hud-center-banner';
    this.bannerWrap.style.display = 'none';
    this.bannerPill = document.createElement('div');
    this.bannerPill.className = 'banner-pill';
    this.bannerWrap.appendChild(this.bannerPill);

    // Brief disappearing control hint
    this.controlHint = document.createElement('div');
    this.controlHint.className = 'control-hint';
    this.controlHint.textContent = 'W/S Gas·Brake   A/D Steer   Shift Overtake   C View   Hold R Reset   Esc Pause';

    // Countdown overlay mirror (synced with gantry lights)
    this.countdownWrap = document.createElement('div');
    this.countdownWrap.className = 'countdown-hint';
    this.countdownWrap.style.display = 'none';
    const lamps = document.createElement('div');
    lamps.className = 'countdown-lamps';
    this.lampsRow = lamps;
    for (let i = 0; i < 5; i++) {
      const dot = document.createElement('div');
      dot.className = 'lamp-dot';
      lamps.appendChild(dot);
      this.lampDots.push(dot);
    }
    this.skipHint = document.createElement('div');
    this.skipHint.className = 'control-hint';
    this.skipHint.style.position = 'static';
    this.skipHint.style.transform = 'none';
    this.skipHint.textContent = 'Hold W to rev · Enter / Space to skip intro';
    this.countdownWrap.appendChild(lamps);
    this.countdownWrap.appendChild(this.skipHint);

    // Dev telemetry overlay (off by default)
    this.devOverlay = document.createElement('div');
    this.devOverlay.className = 'dev-overlay';
    this.devOverlay.style.display = 'none';

    this.root.appendChild(this.topLeft);
    this.root.appendChild(topRight);
    this.root.appendChild(this.minimapWrap);
    this.root.appendChild(this.clusterWrap);
    this.root.appendChild(this.bannerWrap);
    this.root.appendChild(this.controlHint);
    this.root.appendChild(this.countdownWrap);
    this.root.appendChild(this.devOverlay);

    container.appendChild(this.root);
  }

  public setVisible(visible: boolean): void {
    this.root.style.display = visible ? 'block' : 'none';
  }

  public update(d: HudUpdateData): void {
    const car = d.playerCar;
    const dp = d.playerProgress;

    // Minimal HUD hides minimap & input bars while preserving speed/lap/time
    this.minimapWrap.style.display = d.minimalHud ? 'none' : 'block';
    this.clusterWrap.querySelector<HTMLElement>('.input-bars')!.style.display = d.minimalHud ? 'none' : 'flex';

    // Top Left
    if (d.mode === 'time_trial') {
      this.posLabel.textContent = 'Best Lap';
      this.posValue.textContent = formatTime(d.personalBest);
      this.lapLabel.textContent = 'Lap';
      this.lapValue.textContent = dp.lap > 0 ? String(dp.lap) : 'OUT';
    } else {
      this.posLabel.textContent = 'Position';
      this.posValue.innerHTML = `P${d.rank} <span>/ ${d.totalCars}</span>`;
      this.lapLabel.textContent = 'Lap';
      const dispLap = dp.lap === 0 ? 1 : Math.min(dp.lap, dp.totalLaps);
      this.lapValue.innerHTML = `${dispLap} <span>/ ${dp.totalLaps}</span>`;
    }

    // Top Right Time & Delta
    const activeTime =
      d.mode === 'time_trial'
        ? dp.startedLap
          ? Math.max(0, d.raceClock - dp.currentLapStartTime)
          : 0
        : d.raceClock;
    this.timeValue.textContent = formatTime(activeTime);

    let showDelta: number | null = null;
    if (dp.sectorFlashTimer > 0 && dp.lastSectorDelta !== null) {
      showDelta = dp.lastSectorDelta;
    } else if (d.mode === 'time_trial' && dp.startedLap && d.liveGhostDelta !== null) {
      showDelta = d.liveGhostDelta;
    }
    if (showDelta !== null && Number.isFinite(showDelta)) {
      const faster = showDelta < 0;
      const cue = faster ? '▲' : '▼';
      this.deltaEl.style.display = 'inline-flex';
      this.deltaEl.className = `hud-delta tabular ${faster ? 'faster' : 'slower'}`;
      this.deltaEl.textContent = `${cue} ${formatDelta(showDelta)}`;
    } else {
      this.deltaEl.style.display = 'none';
    }

    if (d.mode === 'time_trial' && dp.lapInvalid) {
      this.invalidEl.style.display = 'block';
      this.invalidEl.textContent = `Lap Invalid · ${dp.lapInvalidReason ?? 'Off Track'}`;
    } else if (dp.missedGateIndex !== null) {
      this.invalidEl.style.display = 'block';
      this.invalidEl.textContent = 'Corner Cut · Hold R to Recover';
    } else {
      this.invalidEl.style.display = 'none';
    }

    // Speed, gear, rev bar, shift cue
    const kmh = Math.round(car.speed * 3.6);
    this.speedEl.textContent = String(kmh);
    this.gearEl.textContent = car.gear === -1 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    const rpmFrac = Math.max(0, Math.min(1, (car.rpm - 900) / (car.config.redlineRpm - 900)));
    this.revFill.style.width = `${(rpmFrac * 100).toFixed(1)}%`;
    this.gearEl.className = `gear-badge tabular${car.rpm > 6950 ? ' shift-cue' : ''}`;

    // Input bars, DRS / Slipstream Tow / ERS Overtake & assist pills
    this.throttleFill.style.height = `${(car.throttle * 100).toFixed(0)}%`;
    this.brakeFill.style.height = `${(car.brake * 100).toFixed(0)}%`;
    this.drsPill.style.display = car.drsOpen ? 'block' : 'none';
    this.towPill.style.display = car.slipstreamFactor > 0.22 ? 'block' : 'none';
    this.ersFill.style.width = `${(car.ersCharge * 100).toFixed(1)}%`;
    this.ersFill.classList.toggle('deploying', car.ersDeploying);
    this.absPill.style.display = car.absActive ? 'block' : 'none';
    this.tcPill.style.display = car.tcActive ? 'block' : 'none';
    this.escPill.style.display = car.escActive ? 'block' : 'none';

    // Minimap dots
    if (!d.minimalHud) {
      for (let i = 0; i < this.mapDots.length; i++) {
        const c = d.allCars[i];
        const dot = this.mapDots[i];
        if (!c || c.isPlayer) {
          dot.setAttribute('visibility', 'hidden');
        } else {
          dot.setAttribute('visibility', 'visible');
          dot.setAttribute('cx', (c.x * this.mapScale + this.mapOffX).toFixed(1));
          dot.setAttribute('cy', (c.z * this.mapScale + this.mapOffZ).toFixed(1));
        }
      }
      const px = car.x * this.mapScale + this.mapOffX;
      const pz = car.z * this.mapScale + this.mapOffZ;
      // Rotate player arrow so -Z (yaw=0) points UP on minimap
      const deg = (-car.yaw * 180) / Math.PI;
      this.playerArrow.setAttribute('transform', `translate(${px.toFixed(1)}, ${pz.toFixed(1)}) rotate(${deg.toFixed(1)})`);
    }

    // Center warnings
    if (dp.wrongWayActive) {
      this.bannerWrap.style.display = 'block';
      this.bannerPill.textContent = 'Wrong Way';
    } else if (d.recoverHoldProgress > 0.05) {
      this.bannerWrap.style.display = 'block';
      this.bannerPill.textContent = `Recovering ${Math.round(d.recoverHoldProgress * 100)}%`;
    } else if (d.mode === 'time_trial' && d.ghostHidden && !d.hasDriven) {
      this.bannerWrap.style.display = 'none';
    } else {
      this.bannerWrap.style.display = 'none';
    }

    // Control hint disappears once driver drives
    this.controlHint.style.display = !d.hasDriven && !d.countdownState.active ? 'block' : 'none';

    // Countdown lights — hide duplicate 2D lamp bar when 3D gantry is directly ahead on main straight grid!
    if (d.countdownState.active || d.countdownState.goFlash) {
      const gantryVisibleAhead =
        d.mode === 'quick_race' &&
        !d.countdownState.skippable &&
        (car.trackS > this.track.totalLength - 95 || car.trackS < 15);
      this.lampsRow.style.display = gantryVisibleAhead ? 'none' : 'flex';
      this.countdownWrap.style.display = gantryVisibleAhead && !d.countdownState.skippable ? 'none' : 'flex';
      for (let i = 0; i < 5; i++) {
        const el = this.lampDots[i];
        if (d.countdownState.goFlash) {
          el.className = 'lamp-dot go';
        } else {
          el.className = i < d.countdownState.litCount ? 'lamp-dot on' : 'lamp-dot';
        }
      }
      this.skipHint.style.display = d.countdownState.skippable ? 'block' : 'none';
    } else {
      this.countdownWrap.style.display = 'none';
    }

    // Optional development overlay
    if (d.showDevOverlay) {
      this.devOverlay.style.display = 'block';
      this.devOverlay.innerHTML =
        `SPD ${(car.speed * 3.6).toFixed(1)} km/h | G${car.gear} ${Math.round(car.rpm)} rpm<br>` +
        `THR ${car.throttle.toFixed(2)} BRK ${car.brake.toFixed(2)} STR ${car.steerAngle.toFixed(3)}<br>` +
        `SLIP F ${(car.slipAngleFront * 57.3).toFixed(1)}° R ${(car.slipAngleRear * 57.3).toFixed(1)}°<br>` +
        `SURF ${car.primarySurface} (${car.wheelsOffAsphalt} off) | TUN ${car.tunnelFactor.toFixed(2)}<br>` +
        `S ${car.trackS.toFixed(1)} / ${this.track.totalLength.toFixed(0)}m | D ${car.trackD.toFixed(2)}m | GATE ${dp.nextGateIndex}<br>` +
        `FRAME ${d.frameMs.toFixed(1)} ms | DRAW ${d.drawCalls}`;
    } else {
      this.devOverlay.style.display = 'none';
    }
  }

  public dispose(): void {
    this.root.remove();
  }
}
