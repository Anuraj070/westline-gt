import type { VehicleState } from '../physics/vehicle.ts';
import type { DriverProgress } from './rules.ts';

export type WeatherMode = 'dry' | 'wet' | 'dynamic';

export interface RadioMessage {
  speaker: string;
  text: string;
  accent: 'info' | 'warn' | 'boost';
}

/**
 * Directs evolving mid-race weather fronts (decoupling falling rain intensity
 * from standing tarmac wetness) and drives situational Race Engineer radio calls.
 */
export class WeatherDirector {
  public mode: WeatherMode = 'dry';
  public rainIntensity = 0; // 0..1 active precipitation
  public trackWetness = 0; // 0..1 standing water on tarmac (lags behind rain!)
  private scenario: 'dry_to_storm' | 'storm_to_dry' = 'dry_to_storm';

  private radioEl: HTMLElement;
  private radioTextEl: HTMLElement;
  private radioTagEl: HTMLElement;
  private displayTimer = 0;

  // Cooldown flags so radio never spams
  private warnedRainComing = false;
  private warnedTrackWet = false;
  private warnedTrackDrying = false;
  private warnedTyreWear = false;
  private warnedSlipstream = false;
  private rivalLockupCooldown = 0;

  constructor(hudContainer: HTMLElement) {
    this.radioEl = document.createElement('aside');
    this.radioEl.className = 'engineer-radio';
    this.radioEl.hidden = true;
    this.radioEl.innerHTML = `
      <div class="radio-head">
        <span class="radio-wave"><i></i><i></i><i></i></span>
        <span class="radio-tag">RACE ENGINEER · CH 01</span>
      </div>
      <div class="radio-body"></div>
    `;
    this.radioTagEl = this.radioEl.querySelector('.radio-tag')!;
    this.radioTextEl = this.radioEl.querySelector('.radio-body')!;
    hudContainer.appendChild(this.radioEl);
  }

  public resetSession(mode: WeatherMode, seed = 1): void {
    this.mode = mode;
    this.scenario = seed % 2 === 1 ? 'dry_to_storm' : 'storm_to_dry';

    if (mode === 'dry') {
      this.rainIntensity = 0;
      this.trackWetness = 0;
    } else if (mode === 'wet') {
      this.rainIntensity = 1;
      this.trackWetness = 1;
    } else {
      // Dynamic weather: either starts dry with storm clouds rolling in on Lap 2,
      // or starts damp/raining and dries out into a slick crossover!
      if (this.scenario === 'dry_to_storm') {
        this.rainIntensity = 0;
        this.trackWetness = 0;
      } else {
        this.rainIntensity = 0.92;
        this.trackWetness = 0.88;
      }
    }

    this.displayTimer = 0;
    this.radioEl.hidden = true;
    this.warnedRainComing = false;
    this.warnedTrackWet = false;
    this.warnedTrackDrying = false;
    this.warnedTyreWear = false;
    this.warnedSlipstream = false;
    this.rivalLockupCooldown = 0;
  }

  public step(
    dt: number,
    raceClock: number,
    player: VehicleState,
    allCars: VehicleState[],
    progress: DriverProgress,
    currentCompound: number, // 0=S, 1=M, 2=H, 3=W
    tyreWear: number,
    pitQueued: boolean,
    isLiveRace: boolean,
    onChirp: () => void,
  ): void {
    if (this.displayTimer > 0) {
      this.displayTimer -= dt;
      if (this.displayTimer <= 0) {
        this.radioEl.hidden = true;
      }
    }
    if (this.rivalLockupCooldown > 0) this.rivalLockupCooldown -= dt;

    if (this.mode === 'dry') {
      this.rainIntensity = 0;
      this.trackWetness = 0;
    } else if (this.mode === 'wet') {
      this.rainIntensity = 1;
      this.trackWetness = 1;
    } else if (isLiveRace) {
      // Evolve weather smoothly across a 3–4 minute race (~180-270s)
      let targetRain = 0;
      if (this.scenario === 'dry_to_storm') {
        // Dry until ~48s -> light drizzle at 58s -> heavy squall by 95s -> eases late
        if (raceClock < 48) targetRain = 0;
        else if (raceClock < 78) targetRain = ((raceClock - 48) / 30) * 0.45;
        else if (raceClock < 135) targetRain = 0.45 + ((raceClock - 78) / 57) * 0.55;
        else targetRain = 0.95;
      } else {
        // Heavy rain for first 55s -> rain stops around 75s -> track dries into slick crossover!
        if (raceClock < 42) targetRain = 0.92;
        else if (raceClock < 76) targetRain = 0.92 * (1 - (raceClock - 42) / 34);
        else targetRain = 0;
      }

      this.rainIntensity += (targetRain - this.rainIntensity) * Math.min(1, dt * 0.35);

      // Standing water builds up over ~16s of heavy rain and dries over ~26s once rain stops
      const wetRate = this.rainIntensity > this.trackWetness ? 0.062 : 0.038;
      this.trackWetness += (this.rainIntensity - this.trackWetness) * Math.min(1, dt * wetRate);
    }

    if (!isLiveRace || raceClock < 3.5) return;

    // Situational Race Engineer Radio triggers
    if (
      this.mode === 'dynamic' &&
      this.scenario === 'dry_to_storm' &&
      !this.warnedRainComing &&
      raceClock >= 34 &&
      currentCompound !== 3
    ) {
      this.warnedRainComing = true;
      this.pushMessage(
        {
          speaker: 'WEATHER RADAR · CH 01',
          text: 'Rain front hitting the circuit in 15s. Press T / P to prep Wet tyres.',
          accent: 'warn',
        },
        onChirp,
      );
      return;
    }

    if (
      this.trackWetness > 0.46 &&
      currentCompound !== 3 &&
      !pitQueued &&
      !this.warnedTrackWet &&
      progress.lap < progress.totalLaps
    ) {
      this.warnedTrackWet = true;
      this.pushMessage(
        {
          speaker: 'RACE ENGINEER · BOX',
          text: 'Standing water on track! Slicks losing grip — press P to box for Wets.',
          accent: 'warn',
        },
        onChirp,
      );
      return;
    }

    if (
      this.mode === 'dynamic' &&
      this.scenario === 'storm_to_dry' &&
      this.trackWetness < 0.30 &&
      currentCompound === 3 &&
      !pitQueued &&
      !this.warnedTrackDrying &&
      progress.lap < progress.totalLaps
    ) {
      this.warnedTrackDrying = true;
      this.pushMessage(
        {
          speaker: 'RACE ENGINEER · CROSSOVER',
          text: 'Dry racing line forming — Softs/Mediums are now faster! Press T + P to box.',
          accent: 'info',
        },
        onChirp,
      );
      return;
    }

    if (!this.warnedTyreWear && tyreWear > 0.72 && !pitQueued) {
      this.warnedTyreWear = true;
      this.pushMessage(
        {
          speaker: 'TYRE TELEMETRY',
          text: `Tyres at ${Math.round(tyreWear * 100)}% wear — rear grip dropping on corner exit.`,
          accent: 'warn',
        },
        onChirp,
      );
      return;
    }

    if (!this.warnedSlipstream && player.slipstreamFactor > 0.48 && player.ersCharge > 0.4) {
      this.warnedSlipstream = true;
      this.pushMessage(
        {
          speaker: 'AERO / HYBRID',
          text: 'Slipstream tow locked! Hold Shift / F to deploy Hybrid Overtake boost.',
          accent: 'boost',
        },
        onChirp,
      );
      return;
    }

    // Rival lockup ahead callout
    if (this.rivalLockupCooldown <= 0 && this.displayTimer <= 0) {
      for (const other of allCars) {
        if (other.isPlayer || other.aiLockupTimer < 0.45) continue;
        const d = Math.hypot(other.x - player.x, other.z - player.z);
        if (d < 34) {
          this.rivalLockupCooldown = 22;
          this.pushMessage(
            {
              speaker: 'SPOTTER · CH 01',
              text: `${other.name} locked up under braking ahead — undercut the apex!`,
              accent: 'info',
            },
            onChirp,
          );
          break;
        }
      }
    }
  }

  public pushMessage(msg: RadioMessage, onChirp?: () => void): void {
    this.radioTagEl.textContent = msg.speaker;
    this.radioTextEl.textContent = msg.text;
    this.radioEl.dataset.accent = msg.accent;
    this.radioEl.hidden = false;
    this.displayTimer = 5.2;
    onChirp?.();
  }

  public get forecastLabel(): string {
    if (this.mode === 'dry') return 'Dry';
    if (this.mode === 'wet') return 'Rain';
    if (this.rainIntensity > 0.55) return 'Squall';
    if (this.rainIntensity > 0.12) return 'Drizzle';
    return this.trackWetness > 0.25 ? 'Drying' : 'Dynamic';
  }

  public dispose(): void {
    this.radioEl.remove();
  }
}
