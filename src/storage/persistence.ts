import { DEFAULT_GAME_SETTINGS, type GameSettings } from '../config/assistConfig.ts';
import type { GhostRecording } from '../race/ghost.ts';

const STORAGE_KEY = 'westline-gt-save-v1';

export interface TimeTrialRecord {
  trackVersion: string;
  assistKey: string;
  bestLapTime: number;
  bestSectors: [number | null, number | null, number | null];
  ghost: GhostRecording;
  savedAt: string;
}

interface SaveDataV1 {
  version: 1;
  settings: GameSettings;
  records: Record<string, TimeTrialRecord>;
}

function getRecordKey(trackVersion: string, assistKey: string): string {
  return `${trackVersion}::${assistKey}`;
}

export class PersistenceStore {
  private memoryFallback: SaveDataV1;

  constructor() {
    this.memoryFallback = {
      version: 1,
      settings: structuredClone(DEFAULT_GAME_SETTINGS),
      records: {},
    };
  }

  private readAll(): SaveDataV1 {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return this.memoryFallback;
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return this.memoryFallback;
      const parsed = JSON.parse(raw) as Partial<SaveDataV1>;
      if (parsed.version !== 1 || !parsed.settings || !parsed.records) {
        return this.memoryFallback;
      }
      // Deep merge with defaults so newly added fields remain valid
      const s = parsed.settings;
      const merged: GameSettings = {
        assists: { ...DEFAULT_GAME_SETTINGS.assists, ...(s.assists ?? {}) },
        input: { ...DEFAULT_GAME_SETTINGS.input, ...(s.input ?? {}) },
        audio: { ...DEFAULT_GAME_SETTINGS.audio, ...(s.audio ?? {}) },
        camera: { ...DEFAULT_GAME_SETTINGS.camera, ...(s.camera ?? {}) },
        difficulty: s.difficulty ?? DEFAULT_GAME_SETTINGS.difficulty,
        graphics: s.graphics ?? DEFAULT_GAME_SETTINGS.graphics,
        minimalHud: s.minimalHud ?? DEFAULT_GAME_SETTINGS.minimalHud,
        showGhost: s.showGhost ?? DEFAULT_GAME_SETTINGS.showGhost,
        showDevOverlay: false, // Always default dev overlay off on fresh boot
      };
      this.memoryFallback = {
        version: 1,
        settings: merged,
        records: parsed.records,
      };
      return this.memoryFallback;
    } catch {
      return this.memoryFallback;
    }
  }

  private writeAll(data: SaveDataV1): void {
    this.memoryFallback = data;
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Storage quota or private browsing restriction — keep working in memory
    }
  }

  public loadSettings(): GameSettings {
    return structuredClone(this.readAll().settings);
  }

  public saveSettings(settings: GameSettings): void {
    const data = this.readAll();
    data.settings = structuredClone(settings);
    this.writeAll(data);
  }

  public loadTimeTrialRecord(trackVersion: string, assistKey: string): TimeTrialRecord | null {
    const data = this.readAll();
    const rec = data.records[getRecordKey(trackVersion, assistKey)];
    if (!rec) return null;
    if (rec.trackVersion !== trackVersion || rec.assistKey !== assistKey) return null;
    if (!Number.isFinite(rec.bestLapTime) || rec.bestLapTime <= 20) return null;
    return rec;
  }

  public saveTimeTrialRecord(record: TimeTrialRecord): boolean {
    if (!Number.isFinite(record.bestLapTime) || record.bestLapTime <= 20) return false;
    const data = this.readAll();
    const key = getRecordKey(record.trackVersion, record.assistKey);
    const existing = data.records[key];
    if (existing && existing.bestLapTime <= record.bestLapTime) return false;
    data.records[key] = record;
    this.writeAll(data);
    return true;
  }

  public clearTimeTrialRecord(trackVersion: string, assistKey: string): void {
    const data = this.readAll();
    delete data.records[getRecordKey(trackVersion, assistKey)];
    this.writeAll(data);
  }
}
