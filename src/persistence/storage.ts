import type { Difficulty } from '../sim/types';

export interface Settings {
  quality: 'low' | 'medium' | 'high';
  masterVolume: number;
  sfxVolume: number;
  ambienceVolume: number;
  muted: boolean;
  edgePan: boolean;
  showPaths: boolean;
  weather: boolean;
  tutorialDone: boolean;
}

export interface Progress {
  /** Best wave reached (1-based) per difficulty. */
  bestWave: Record<Difficulty, number>;
  victories: Record<Difficulty, number>;
  gamesPlayed: number;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'medium',
  masterVolume: 0.7,
  sfxVolume: 0.8,
  ambienceVolume: 0.4,
  muted: false,
  edgePan: false,
  showPaths: true,
  weather: true,
  tutorialDone: false,
};

export const DEFAULT_PROGRESS: Progress = {
  bestWave: { easy: 0, normal: 0, hard: 0 },
  victories: { easy: 0, normal: 0, hard: 0 },
  gamesPlayed: 0,
};

/** Minimal key-value interface so tests can inject an in-memory store. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class MemoryStore implements KeyValueStore {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
}

const KEY_SETTINGS = 'breachline.settings.v1';
const KEY_PROGRESS = 'breachline.progress.v1';

/** Versioned, validated persistence for settings and progression. */
export class Persistence {
  constructor(private store: KeyValueStore) {}

  private read<T extends object>(key: string, defaults: T): T {
    try {
      const raw = this.store.getItem(key);
      if (!raw) return structuredClone(defaults);
      const parsed = JSON.parse(raw) as Partial<T>;
      return mergeDefaults(defaults, parsed);
    } catch {
      return structuredClone(defaults);
    }
  }

  loadSettings(): Settings {
    const s = this.read(KEY_SETTINGS, DEFAULT_SETTINGS);
    if (!['low', 'medium', 'high'].includes(s.quality)) s.quality = DEFAULT_SETTINGS.quality;
    for (const k of ['masterVolume', 'sfxVolume', 'ambienceVolume'] as const) s[k] = clamp01(s[k]);
    return s;
  }
  saveSettings(s: Settings): void {
    this.store.setItem(KEY_SETTINGS, JSON.stringify(s));
  }
  loadProgress(): Progress {
    return this.read(KEY_PROGRESS, DEFAULT_PROGRESS);
  }
  saveProgress(p: Progress): void {
    this.store.setItem(KEY_PROGRESS, JSON.stringify(p));
  }
  /** Records the outcome of a run. */
  recordRun(difficulty: Difficulty, waveReached: number, won: boolean): Progress {
    const p = this.loadProgress();
    p.gamesPlayed++;
    p.bestWave[difficulty] = Math.max(p.bestWave[difficulty], waveReached);
    if (won) p.victories[difficulty]++;
    this.saveProgress(p);
    return p;
  }
}

function clamp01(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0.5;
  return Math.max(0, Math.min(1, n));
}

function mergeDefaults<T extends object>(defaults: T, value: Partial<T>): T {
  const out = structuredClone(defaults) as Record<string, unknown>;
  for (const [k, def] of Object.entries(defaults)) {
    const v = (value as Record<string, unknown>)[k];
    if (v === undefined || v === null) continue;
    if (typeof def === 'object' && def !== null) {
      if (typeof v === 'object') out[k] = mergeDefaults(def as object, v as object);
    } else if (typeof v === typeof def) out[k] = v;
  }
  return out as T;
}
