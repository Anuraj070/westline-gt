import type { InputSettings } from '../config/assistConfig.ts';
import type { VehicleInput } from '../physics/vehicle.ts';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface InputActions {
  shiftUp: boolean;
  shiftDown: boolean;
  cycleCamera: boolean;
  togglePause: boolean;
  toggleGhost: boolean;
  toggleDevOverlay: boolean;
  togglePhotoMode: boolean;
  lookBack: boolean;
  boost: boolean;
  recoverHoldProgress: number; // 0..1
  recoverTriggered: boolean;
  hasDriven: boolean;
  activeDevice: 'keyboard' | 'gamepad';
}

export class InputManager {
  private keys = new Set<string>();
  private keyDownEdges = new Set<string>();
  private prevGamepadButtons: boolean[] = [];
  private ownsInput = false;
  private disposed = false;

  // Smoothed keyboard controls
  private kbSteer = 0;
  private kbThrottle = 0;
  private kbBrake = 0;
  private recoverHoldTimer = 0;
  private recoverFiredThisHold = false;
  public hasDriven = false;
  public activeDevice: 'keyboard' | 'gamepad' = 'keyboard';
  public gamepadConnected = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;
  private readonly onGamepadConnected: () => void;
  private readonly onGamepadDisconnected: () => void;

  constructor() {
    this.onKeyDown = (e: KeyboardEvent) => {
      if (this.ownsInput) {
        const gameCodes = new Set([
          'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
          'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'KeyC', 'KeyV', 'KeyR', 'KeyG',
          'KeyF', 'ShiftLeft', 'ShiftRight', 'KeyO',
        ]);
        if (gameCodes.has(e.code)) {
          e.preventDefault();
        }
      }
      if (!e.repeat) {
        this.keyDownEdges.add(e.code);
      }
      this.keys.add(e.code);
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        this.activeDevice = 'keyboard';
      }
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    this.onBlur = () => {
      this.clearAll();
    };

    this.onGamepadConnected = () => {
      this.gamepadConnected = true;
    };

    this.onGamepadDisconnected = () => {
      this.gamepadConnected = false;
      this.prevGamepadButtons = [];
    };

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('gamepadconnected', this.onGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.onGamepadDisconnected);
  }

  public setOwnsInput(owns: boolean): void {
    this.ownsInput = owns;
    if (!owns) {
      this.recoverHoldTimer = 0;
      this.recoverFiredThisHold = false;
    }
  }

  public clearAll(): void {
    this.keys.clear();
    this.keyDownEdges.clear();
    this.kbSteer = 0;
    this.kbThrottle = 0;
    this.kbBrake = 0;
    this.recoverHoldTimer = 0;
    this.recoverFiredThisHold = false;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('gamepadconnected', this.onGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected);
  }

  public consumeEdge(code: string): boolean {
    if (this.keyDownEdges.has(code)) {
      this.keyDownEdges.delete(code);
      return true;
    }
    return false;
  }

  public poll(
    dt: number,
    speedMs: number,
    settings: InputSettings,
  ): { vehicle: VehicleInput; actions: InputActions } {
    const k = this.keys;

    // Raw keyboard state
    const kbThrottleTarget = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    const kbBrakeTarget = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    const kbLeft = k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0;
    const kbRight = k.has('KeyD') || k.has('ArrowRight') ? 1 : 0;
    const kbSteerTarget = kbRight - kbLeft;
    const kbHandbrake = k.has('Space') ? 1 : 0;
    const kbLookBack = k.has('KeyV');
    const kbRecoverHeld = k.has('KeyR');

    // Progressive keyboard throttle/brake
    const tRate = kbThrottleTarget > this.kbThrottle ? 6.2 : 9.5;
    this.kbThrottle += (kbThrottleTarget - this.kbThrottle) * clamp(tRate * dt, 0, 1);
    const bRate = kbBrakeTarget > this.kbBrake ? 7.5 : 10.5;
    this.kbBrake += (kbBrakeTarget - this.kbBrake) * clamp(bRate * dt, 0, 1);

    // Keyboard steering: prompt direction change/unwind, speed-scaled ceiling so taps work at 180 km/h
    const speedFactor = 1 / (1 + Math.pow(speedMs / 34, 1.35)); // ~1.0 at parking, ~0.35 at 180 km/h
    const maxKbSteer = clamp(0.24 + 0.76 * speedFactor, 0.24, 1.0) * settings.steerSensitivity;
    const reversingDirection = Math.sign(kbSteerTarget) !== 0 && Math.sign(kbSteerTarget) !== Math.sign(this.kbSteer);
    const steerRate =
      kbSteerTarget === 0
        ? 8.5
        : reversingDirection
          ? 11.5
          : 4.8 + speedFactor * 2.2;
    const targetScaled = kbSteerTarget * maxKbSteer;
    const delta = targetScaled - this.kbSteer;
    const maxDelta = steerRate * dt;
    this.kbSteer += Math.abs(delta) <= maxDelta ? delta : Math.sign(delta) * maxDelta;
    this.kbSteer = clamp(this.kbSteer, -1, 1);

    let throttle = this.kbThrottle;
    let brake = this.kbBrake;
    let steer = this.kbSteer;
    let handbrake = kbHandbrake;
    let lookBack = kbLookBack;
    let recoverHeld = kbRecoverHeld;
    let boost = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyF');

    let shiftUp = this.consumeEdge('KeyE');
    let shiftDown = this.consumeEdge('KeyQ');
    let cycleCamera = this.consumeEdge('KeyC');
    let togglePause = this.consumeEdge('Escape');
    let toggleGhost = this.consumeEdge('KeyG');
    let toggleDevOverlay = this.consumeEdge('Backquote') || this.consumeEdge('F3');
    let togglePhotoMode = this.consumeEdge('KeyO');

    // Standard Gamepad polling (if connected)
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && pads[0] ? pads[0] : null;
    if (pad) {
      this.gamepadConnected = true;
      const btn = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
      const val = (idx: number) => pad.buttons[idx]?.value ?? 0;
      const edge = (idx: number) => btn(idx) && !this.prevGamepadButtons[idx];

      // Analog stick with deadzone & curve
      const rawAxis = pad.axes[0] ?? 0;
      const absAxis = Math.abs(rawAxis);
      if (absAxis > settings.deadzone) {
        const norm = (absAxis - settings.deadzone) / (1 - settings.deadzone);
        const curved = Math.pow(clamp(norm, 0, 1), settings.steerGamma) * Math.sign(rawAxis);
        steer = clamp(curved * settings.steerSensitivity, -1, 1);
        this.activeDevice = 'gamepad';
      }

      const rt = val(7);
      const lt = val(6);
      if (rt > 0.04) {
        throttle = rt;
        this.activeDevice = 'gamepad';
      }
      if (lt > 0.04) {
        brake = lt;
        this.activeDevice = 'gamepad';
      }
      if (btn(0)) handbrake = 1; // South = handbrake
      if (btn(10)) boost = true; // L3 = ERS overtake boost
      if (edge(5)) shiftUp = true; // RB
      if (edge(4)) shiftDown = true; // LB
      if (edge(3)) cycleCamera = true; // North
      if (btn(11)) lookBack = true; // R3
      if (btn(1)) recoverHeld = true; // East
      if (edge(9)) togglePause = true; // Menu/Start
      if (edge(2)) toggleGhost = true; // West

      this.prevGamepadButtons = pad.buttons.map((b) => b.pressed);
    }

    // Hold R / East for 0.7s to recover
    let recoverTriggered = false;
    if (recoverHeld && this.ownsInput) {
      this.recoverHoldTimer += dt;
      if (this.recoverHoldTimer >= 0.7 && !this.recoverFiredThisHold) {
        recoverTriggered = true;
        this.recoverFiredThisHold = true;
      }
    } else {
      this.recoverHoldTimer = 0;
      this.recoverFiredThisHold = false;
    }

    if (this.ownsInput && (throttle > 0.1 || Math.abs(steer) > 0.1 || brake > 0.1)) {
      this.hasDriven = true;
    }

    return {
      vehicle: {
        throttle,
        brake,
        steer,
        handbrake,
        shiftUp,
        shiftDown,
        boost,
      },
      actions: {
        shiftUp,
        shiftDown,
        cycleCamera,
        togglePause,
        toggleGhost,
        toggleDevOverlay,
        togglePhotoMode,
        lookBack,
        boost,
        recoverHoldProgress: clamp(this.recoverHoldTimer / 0.7, 0, 1),
        recoverTriggered,
        hasDriven: this.hasDriven,
        activeDevice: this.activeDevice,
      },
    };
  }
}
