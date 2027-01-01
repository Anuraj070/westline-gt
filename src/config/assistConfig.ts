export type TcLevel = 'off' | 'low' | 'moderate' | 'high';
export type EscLevel = 'off' | 'mild' | 'strong';
export type TransmissionMode = 'auto' | 'manual';
export type AiDifficulty = 'easy' | 'sport' | 'expert';
export type GraphicsPreset = 'performance' | 'balanced' | 'quality';
export type CameraMode = 'close' | 'far' | 'hood';

export interface AssistSettings {
  abs: boolean;
  tc: TcLevel;
  esc: EscLevel;
  transmission: TransmissionMode;
  racingLine: boolean;
}

export const DEFAULT_ASSISTS: AssistSettings = {
  abs: true,
  tc: 'moderate',
  esc: 'mild',
  transmission: 'auto',
  racingLine: false,
};

export interface InputSettings {
  steerSensitivity: number; // 0.5 .. 1.5
  deadzone: number; // 0.0 .. 0.25
  steerGamma: number; // 1.0 .. 2.2
}

export const DEFAULT_INPUT_SETTINGS: InputSettings = {
  steerSensitivity: 1.0,
  deadzone: 0.08,
  steerGamma: 1.35,
};

export interface AudioSettings {
  master: number; // 0..1
  engine: number;
  tires: number;
  environment: number;
  opponents: number;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  master: 0.78,
  engine: 0.85,
  tires: 0.72,
  environment: 0.62,
  opponents: 0.58,
};

export interface CameraSettings {
  mode: CameraMode;
  dynamicFov: boolean;
  shake: boolean;
  reducedMotion: boolean;
}

export const DEFAULT_CAMERA_SETTINGS: CameraSettings = {
  mode: 'close',
  dynamicFov: true,
  shake: true,
  reducedMotion: false,
};

export interface GameSettings {
  assists: AssistSettings;
  input: InputSettings;
  audio: AudioSettings;
  camera: CameraSettings;
  difficulty: AiDifficulty;
  graphics: GraphicsPreset;
  minimalHud: boolean;
  showGhost: boolean;
  showDevOverlay: boolean;
}

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  assists: { ...DEFAULT_ASSISTS },
  input: { ...DEFAULT_INPUT_SETTINGS },
  audio: { ...DEFAULT_AUDIO_SETTINGS },
  camera: { ...DEFAULT_CAMERA_SETTINGS },
  difficulty: 'sport',
  graphics: 'balanced',
  minimalHud: false,
  showGhost: true,
  showDevOverlay: false,
};

export interface DifficultyProfile {
  cornerSpeedScale: number;
  brakingMargin: number;
  throttleRamp: number;
  consistencyJitter: number;
  overtakeAggression: number;
}

export const AI_DIFFICULTY_PROFILES: Record<AiDifficulty, DifficultyProfile> = {
  easy: {
    cornerSpeedScale: 0.81,
    brakingMargin: 0.74,
    throttleRamp: 0.82,
    consistencyJitter: 0.045,
    overtakeAggression: 0.35,
  },
  sport: {
    cornerSpeedScale: 0.90,
    brakingMargin: 0.84,
    throttleRamp: 0.92,
    consistencyJitter: 0.024,
    overtakeAggression: 0.62,
  },
  expert: {
    cornerSpeedScale: 0.96,
    brakingMargin: 0.92,
    throttleRamp: 0.98,
    consistencyJitter: 0.011,
    overtakeAggression: 0.82,
  },
};

export function getAssistKey(assists: AssistSettings): string {
  return `abs${assists.abs ? 1 : 0}-tc_${assists.tc}-esc_${assists.esc}-tx_${assists.transmission}`;
}
