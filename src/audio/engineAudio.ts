import type { AudioSettings } from '../config/assistConfig.ts';
import type { VehicleState } from '../physics/vehicle.ts';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface AcousticSpec {
  pitchMult: number;
  harmonicRatio: number;
  subGain: number;
  harmGain: number;
  filterBase: number;
  filterSpan: number;
  filterQ: number;
  whineMult: number;
  hasTurboBov: boolean;
}

const ACOUSTIC_SPECS: Record<string, AcousticSpec> = {
  // Veyra S6: Deep GT Inline-6 growl
  'veyra-s6': {
    pitchMult: 1.0,
    harmonicRatio: 1.5,
    subGain: 0.42,
    harmGain: 0.48,
    filterBase: 320,
    filterSpan: 1550,
    filterQ: 1.7,
    whineMult: 1.0,
    hasTurboBov: false,
  },
  // Kite RS: Punchy Turbo-4 Rally Hatch with turbo spool & blow-off chirp
  'kite-rs': {
    pitchMult: 0.86,
    harmonicRatio: 2.0,
    subGain: 0.52,
    harmGain: 0.38,
    filterBase: 280,
    filterSpan: 1350,
    filterQ: 2.2,
    whineMult: 1.25,
    hasTurboBov: true,
  },
  // Astra V10: Exotic screaming 5th-harmonic V10 Supercar howl
  'astra-v10': {
    pitchMult: 1.32,
    harmonicRatio: 2.5,
    subGain: 0.24,
    harmGain: 0.68,
    filterBase: 460,
    filterSpan: 2400,
    filterQ: 2.5,
    whineMult: 1.15,
    hasTurboBov: false,
  },
  // Aero R1: 12,300 RPM Open-Wheel Formula V6-Hybrid scream + MGU-H turbine whine
  'aero-r1': {
    pitchMult: 1.74,
    harmonicRatio: 3.0,
    subGain: 0.16,
    harmGain: 0.78,
    filterBase: 620,
    filterSpan: 3200,
    filterQ: 2.9,
    whineMult: 1.85,
    hasTurboBov: true,
  },
};

export class EngineAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private oscPrimary: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private oscHarmGain: GainNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscSubGain: GainNode | null = null;
  private whineOsc: OscillatorNode | null = null;
  private whineGain: GainNode | null = null;
  private ersOsc: OscillatorNode | null = null;
  private ersGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private tireGain: GainNode | null = null;
  private tireFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private gravelGain: GainNode | null = null;
  private curbOsc: OscillatorNode | null = null;
  private curbGain: GainNode | null = null;

  // Tunnel slapback delay echo
  private delayFeedback: GainNode | null = null;
  private delayWet: GainNode | null = null;

  // Nearest 2 stereo-panned rival voices
  private rivalVoices: Array<{
    osc: OscillatorNode;
    filter: BiquadFilterNode;
    gain: GainNode;
    panner: StereoPannerNode;
  }> = [];

  private initialized = false;
  private muted = false;
  private lastImpact = 0;
  private lastBackfire = 0;
  private lastBov = 0;

  public get activeVoiceCount(): number {
    return this.initialized ? 7 + this.rivalVoices.length : 0;
  }

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 8;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;
      this.compressor = comp;

      const master = ctx.createGain();
      master.gain.value = 0.0;
      this.masterGain = master;

      const delay = ctx.createDelay(0.5);
      delay.delayTime.value = 0.095;
      const fb = ctx.createGain();
      fb.gain.value = 0.34;
      const wet = ctx.createGain();
      wet.gain.value = 0.0;
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
      wet.connect(comp);
      this.delayFeedback = fb;
      this.delayWet = wet;

      comp.connect(master);
      master.connect(ctx.destination);

      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 900;
      engFilter.Q.value = 1.6;
      const engGain = ctx.createGain();
      engGain.gain.value = 0.0;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      const osc2 = ctx.createOscillator();
      osc2.type = 'sawtooth';
      const osc3 = ctx.createOscillator();
      osc3.type = 'sine';
      const osc2Gain = ctx.createGain();
      osc2Gain.gain.value = 0.48;
      const osc3Gain = ctx.createGain();
      osc3Gain.gain.value = 0.38;

      osc1.connect(engFilter);
      osc2.connect(osc2Gain);
      osc2Gain.connect(engFilter);
      osc3.connect(osc3Gain);
      osc3Gain.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(comp);
      engGain.connect(delay);

      // Transmission & MGU-H turbine whine
      const whineOsc = ctx.createOscillator();
      whineOsc.type = 'triangle';
      const whineGain = ctx.createGain();
      whineGain.gain.value = 0;
      whineOsc.connect(whineGain);
      whineGain.connect(comp);

      // ERS / Overtake electric motor deploy hum
      const ersOsc = ctx.createOscillator();
      ersOsc.type = 'sine';
      const ersGain = ctx.createGain();
      ersGain.gain.value = 0;
      ersOsc.connect(ersGain);
      ersGain.connect(comp);

      osc1.start();
      osc2.start();
      osc3.start();
      whineOsc.start();
      ersOsc.start();

      this.oscPrimary = osc1;
      this.oscHarmonic = osc2;
      this.oscHarmGain = osc2Gain;
      this.oscSub = osc3;
      this.oscSubGain = osc3Gain;
      this.engineFilter = engFilter;
      this.engineGain = engGain;
      this.whineOsc = whineOsc;
      this.whineGain = whineGain;
      this.ersOsc = ersOsc;
      this.ersGain = ersGain;

      const bufSize = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;

      const makeNoiseLoop = (filterType: BiquadFilterType, freq: number, q: number) => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        const flt = ctx.createBiquadFilter();
        flt.type = filterType;
        flt.frequency.value = freq;
        flt.Q.value = q;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(flt);
        flt.connect(g);
        g.connect(comp);
        src.start();
        return { flt, g };
      };

      const tire = makeNoiseLoop('bandpass', 1450, 2.2);
      this.tireFilter = tire.flt;
      this.tireGain = tire.g;

      const wind = makeNoiseLoop('lowpass', 620, 0.8);
      this.windFilter = wind.flt;
      this.windGain = wind.g;

      const gravel = makeNoiseLoop('bandpass', 920, 1.1);
      this.gravelGain = gravel.g;

      const curbOsc = ctx.createOscillator();
      curbOsc.type = 'square';
      curbOsc.frequency.value = 28;
      const curbFlt = ctx.createBiquadFilter();
      curbFlt.type = 'lowpass';
      curbFlt.frequency.value = 140;
      const curbGain = ctx.createGain();
      curbGain.gain.value = 0;
      curbOsc.connect(curbFlt);
      curbFlt.connect(curbGain);
      curbGain.connect(comp);
      curbOsc.start();
      this.curbOsc = curbOsc;
      this.curbGain = curbGain;

      this.rivalVoices = [];
      for (let i = 0; i < 2; i++) {
        const rOsc = ctx.createOscillator();
        rOsc.type = 'sawtooth';
        const rFlt = ctx.createBiquadFilter();
        rFlt.type = 'lowpass';
        rFlt.frequency.value = 600;
        const rGain = ctx.createGain();
        rGain.gain.value = 0;
        const panner = ctx.createStereoPanner();
        rOsc.connect(rFlt);
        rFlt.connect(rGain);
        rGain.connect(panner);
        panner.connect(comp);
        panner.connect(delay);
        rOsc.start();
        this.rivalVoices.push({ osc: rOsc, filter: rFlt, gain: rGain, panner });
      }

      this.initialized = true;
    } catch {
      this.initialized = false;
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (mute) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.03);
    }
  }

  public triggerImpact(intensity: number): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 180 + intensity * 240;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(clamp(intensity * 0.42, 0.05, 0.45), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.compressor);
    src.start(now);
    src.stop(now + 0.19);
  }

  /**
   * Crisp dual-pop exhaust crackle on aggressive downshifts / high-RPM overrun.
   */
  public triggerBackfire(): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    for (const offset of [0, 0.048]) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = offset === 0 ? 410 : 320;
      flt.Q.value = 1.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(offset === 0 ? 0.28 : 0.19, now + offset + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.085);
      src.connect(flt);
      flt.connect(g);
      g.connect(this.compressor);
      src.start(now + offset);
      src.stop(now + offset + 0.1);
    }
  }

  /**
   * Turbo blow-off valve flutter chirp when lifting off boost (Kite RS / Aero R1).
   */
  public triggerTurboBov(): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(3400, now);
    flt.frequency.exponentialRampToValueAtTime(1700, now + 0.15);
    flt.Q.value = 4.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.compressor);
    src.start(now);
    src.stop(now + 0.18);
  }

  /**
   * Motorsport telemetry PTT radio double-beep when Race Engineer calls out strategy/weather.
   */
  public playRadioChirp(): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const g = this.ctx.createGain();
    osc.frequency.setValueAtTime(1560, now);
    osc.frequency.setValueAtTime(1920, now + 0.055);
    g.gain.setValueAtTime(0.065, now);
    g.gain.setValueAtTime(0.001, now + 0.045);
    g.gain.setValueAtTime(0.065, now + 0.055);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
    osc.connect(g);
    g.connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public update(
    player: VehicleState,
    opponents: VehicleState[],
    settings: AudioSettings,
    isLiveDriving: boolean,
  ): void {
    if (!this.initialized || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    if (this.muted || !isLiveDriving) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    this.masterGain.gain.setTargetAtTime(settings.master * 0.62, now, 0.05);

    const spec = ACOUSTIC_SPECS[player.config.id] ?? ACOUSTIC_SPECS['veyra-s6'];
    const rpmNorm = clamp((player.rpm - 850) / (player.config.redlineRpm - 850), 0, 1);
    const load = player.throttle;
    const shiftCut = player.shiftTimer > 0 ? 0.16 : 1.0;

    // Distinct per-class fundamental & harmonic character!
    const baseFreq = (56 + rpmNorm * 252) * spec.pitchMult;
    this.oscPrimary?.frequency.setTargetAtTime(baseFreq, now, 0.018);
    this.oscHarmonic?.frequency.setTargetAtTime(baseFreq * spec.harmonicRatio, now, 0.018);
    this.oscSub?.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.018);
    this.oscHarmGain?.gain.setTargetAtTime(spec.harmGain, now, 0.04);
    this.oscSubGain?.gain.setTargetAtTime(spec.subGain, now, 0.04);

    const liftOffBurble = load < 0.08 && rpmNorm > 0.35 ? 0.82 + 0.18 * Math.sin(now * 38) : 1.0;
    const filterFreq =
      (spec.filterBase + rpmNorm * spec.filterSpan + load * 1100) * (load > 0.1 ? 1.0 : 0.65);
    this.engineFilter?.frequency.setTargetAtTime(filterFreq, now, 0.025);
    this.engineFilter?.Q.setTargetAtTime(spec.filterQ, now, 0.05);

    const engVol = (0.065 + rpmNorm * 0.115 + load * 0.13) * shiftCut * liftOffBurble * settings.engine;
    this.engineGain?.gain.setTargetAtTime(engVol, now, 0.022);

    // Transmission + turbo/MGU-H whine
    const speedNorm = clamp(player.speed / 68, 0, 1);
    const turboSpool = spec.hasTurboBov ? player.turboBoost * 420 : 0;
    this.whineOsc?.frequency.setTargetAtTime((240 + speedNorm * 720) * spec.whineMult + turboSpool, now, 0.035);
    this.whineGain?.gain.setTargetAtTime(
      (speedNorm * 0.024 + (spec.hasTurboBov ? player.turboBoost * 0.014 : 0)) *
        settings.engine *
        (0.42 + 0.58 * load),
      now,
      0.045,
    );

    // ERS Hybrid Overtake electric deploy hum
    const ersActive = player.ersDeploying ? 1 : 0;
    this.ersOsc?.frequency.setTargetAtTime(420 + speedNorm * 980, now, 0.03);
    this.ersGain?.gain.setTargetAtTime(ersActive * 0.042 * settings.engine, now, 0.03);

    // Tire scrub proportional to combined slip
    const scrub = clamp(player.totalSlipIntensity, 0, 1.25);
    this.tireFilter?.frequency.setTargetAtTime(1250 + scrub * 650, now, 0.04);
    this.tireGain?.gain.setTargetAtTime(scrub * 0.14 * settings.tires, now, 0.035);

    // Wind & road noise — noticeably hushes when tucked inside a slipstream pocket!
    const slipHush = 1 - clamp(player.slipstreamFactor, 0, 1) * 0.38;
    this.windFilter?.frequency.setTargetAtTime((280 + speedNorm * 1100) * slipHush, now, 0.08);
    this.windGain?.gain.setTargetAtTime(
      Math.pow(speedNorm, 1.5) * 0.11 * slipHush * settings.environment,
      now,
      0.06,
    );

    // Gravel crunch & curb rumble
    const grav = player.gravelIntensity * Math.min(1, player.speed / 8);
    this.gravelGain?.gain.setTargetAtTime(grav * 0.14 * settings.tires, now, 0.04);

    const curb = player.curbRumble * Math.min(1, player.speed / 10);
    this.curbOsc?.frequency.setTargetAtTime(18 + speedNorm * 32, now, 0.04);
    this.curbGain?.gain.setTargetAtTime(curb * 0.095 * settings.tires, now, 0.025);

    // Tunnel echo blend
    this.delayWet?.gain.setTargetAtTime(player.tunnelFactor * 0.48, now, 0.12);
    this.delayFeedback?.gain.setTargetAtTime(0.28 + player.tunnelFactor * 0.24, now, 0.12);

    // Edge triggers: collision, downshift backfire crackle, turbo blow-off chirp
    if (player.impactIntensity > 0.25 && this.lastImpact < 0.2) {
      this.triggerImpact(player.impactIntensity);
    }
    this.lastImpact = player.impactIntensity;

    if (player.backfireTimer > 0.05 && this.lastBackfire <= 0.02) {
      this.triggerBackfire();
    }
    this.lastBackfire = player.backfireTimer;

    if (spec.hasTurboBov && player.bovTimer > 0.1 && this.lastBov <= 0.05) {
      this.triggerTurboBov();
    }
    this.lastBov = player.bovTimer;

    // Nearest 2 stereo-panned opponents (using their own class pitch!)
    const rx = Math.cos(player.yaw);
    const rz = -Math.sin(player.yaw);
    const sorted = opponents
      .map((c) => {
        const dx = c.x - player.x;
        const dz = c.z - player.z;
        const dist = Math.hypot(dx, dz);
        return { c, dx, dz, dist };
      })
      .sort((a, b) => a.dist - b.dist);

    for (let i = 0; i < this.rivalVoices.length; i++) {
      const voice = this.rivalVoices[i];
      const entry = sorted[i];
      if (!entry || entry.dist > 60) {
        voice.gain.gain.setTargetAtTime(0, now, 0.06);
        continue;
      }
      const rSpec = ACOUSTIC_SPECS[entry.c.config.id] ?? ACOUSTIC_SPECS['veyra-s6'];
      const rRpm = clamp((entry.c.rpm - 900) / (entry.c.config.redlineRpm - 900), 0, 1);
      const atten = clamp(1 - entry.dist / 60, 0, 1);
      // Subtle Doppler frequency shift as rival passes you!
      const relVx = entry.c.worldVx - player.worldVx;
      const relVz = entry.c.worldVz - player.worldVz;
      const radialSpeed = (entry.dx * relVx + entry.dz * relVz) / Math.max(2, entry.dist);
      const doppler = clamp(1 - radialSpeed / 343, 0.86, 1.16);

      const vol = atten * atten * 0.095 * settings.opponents;
      const pan = clamp((entry.dx * rx + entry.dz * rz) / Math.max(4, entry.dist), -1, 1);

      voice.osc.frequency.setTargetAtTime((62 + rRpm * 240) * rSpec.pitchMult * doppler, now, 0.035);
      voice.filter.frequency.setTargetAtTime((300 + rRpm * 1200) * rSpec.pitchMult * atten, now, 0.045);
      voice.gain.gain.setTargetAtTime(vol, now, 0.045);
      voice.panner.pan.setTargetAtTime(pan, now, 0.035);
    }
  }

  public dispose(): void {
    if (!this.initialized || !this.ctx) return;
    try {
      void this.ctx.close();
    } catch {
      // Ignore close errors
    }
    this.ctx = null;
    this.initialized = false;
    this.rivalVoices = [];
  }
}
