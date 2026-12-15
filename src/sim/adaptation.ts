import { ENEMIES } from '../data/enemies';
import type { DamageType, EnemyKind, TowerKind } from './types';

/** Measurable per-wave statistics the Incursion learns from. */
export interface WaveStats {
  damageByType: Record<DamageType, number>;
  damageByTower: Partial<Record<TowerKind, number>>;
  airDamage: number;
  overkill: number;
  shieldEncountered: number;
  shieldStripped: number;
  kills: number;
  leaks: number;
}

export const emptyStats = (): WaveStats => ({
  damageByType: { kinetic: 0, explosive: 0, energy: 0 },
  damageByTower: {},
  airDamage: 0,
  overkill: 0,
  shieldEncountered: 0,
  shieldStripped: 0,
  kills: 0,
  leaks: 0,
});

export type Doctrine = 'armor' | 'air' | 'decapitation' | 'shield' | 'swarm';

export interface AdaptationReport {
  doctrine: Doctrine;
  title: string;
  /** Human-readable reason including the measured statistic. */
  reason: string;
  /** Counter-play hint shown to the player. */
  counter: string;
  metric: number;
  units: { enemy: EnemyKind; count: number }[];
}

export interface AdaptationInput {
  history: WaveStats[];
  /** Criticality ratio of the player's most central node (0..1). */
  centralization: number;
  waveIndex: number;
  strength: number;
  /** Threat budget of the upcoming wave before adaptation. */
  baseThreat: number;
}

/** Waves (0-based) on which the Incursion may adapt. Bounded and predictable. */
export const ADAPT_WAVES: ReadonlySet<number> = new Set([3, 5, 7, 9, 11, 13]);

const COUNTERS: Record<Doctrine, { title: string; units: EnemyKind[]; counter: string }> = {
  armor: { title: 'Hardened Chassis', units: ['juggernaut'], counter: 'Energy drones, armor-piercing upgrades and Longshot splash punch through armor.' },
  air: { title: 'Air Superiority', units: ['wasp'], counter: 'Sentinels and Hives engage aircraft; Longshots cannot.' },
  decapitation: { title: 'Decapitation Strike', units: ['ghost', 'severer'], counter: 'Add redundant relay paths and detectors around your hub.' },
  shield: { title: 'Shield Doctrine', units: ['aegis'], counter: 'Blackout pulses strip shields before your guns fire.' },
  swarm: { title: 'Saturation Swarm', units: ['mite'], counter: 'Rapid-fire Sentinels, splash and Coordinate fire waste less damage.' },
};

function aggregate(history: WaveStats[]): WaveStats {
  const out = emptyStats();
  for (const h of history.slice(-2)) {
    for (const k of Object.keys(out.damageByType) as DamageType[]) out.damageByType[k] += h.damageByType[k];
    for (const [k, v] of Object.entries(h.damageByTower) as [TowerKind, number][]) {
      out.damageByTower[k] = (out.damageByTower[k] ?? 0) + v;
    }
    out.airDamage += h.airDamage;
    out.overkill += h.overkill;
    out.shieldEncountered += h.shieldEncountered;
    out.shieldStripped += h.shieldStripped;
    out.kills += h.kills;
    out.leaks += h.leaks;
  }
  return out;
}

/** Each doctrine's signal strength: positive means the player over-relies on what it counters. */
export function doctrineSignals(input: AdaptationInput): Record<Doctrine, { score: number; reason: string; metric: number }> {
  const s = aggregate(input.history);
  const total = s.damageByType.kinetic + s.damageByType.explosive + s.damageByType.energy;
  const t = Math.max(1, total);
  const kinetic = (s.damageByType.kinetic + s.damageByType.explosive) / t;
  const groundOnly = (s.damageByTower.longshot ?? 0) / t;
  const overkill = s.overkill / Math.max(1, total + s.overkill);
  const strip = s.shieldEncountered > 0 ? s.shieldStripped / s.shieldEncountered : 1;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return {
    armor: { score: kinetic - 0.7, metric: kinetic, reason: `Kinetic/explosive saturation: ${pct(kinetic)} of your damage.` },
    air: { score: groundOnly - 0.3, metric: groundOnly, reason: `Ground-only artillery dealt ${pct(groundOnly)} of your damage.` },
    decapitation: {
      score: input.centralization - 0.4,
      metric: input.centralization,
      reason: `Network centralization: one node links ${pct(input.centralization)} of your structures to the core.`,
    },
    shield: {
      score: input.waveIndex >= 5 && s.shieldEncountered > 0 ? 0.25 - strip : -1,
      metric: strip,
      reason: `Only ${pct(strip)} of enemy shielding was stripped by electronic warfare.`,
    },
    swarm: { score: overkill - 0.3, metric: overkill, reason: `${pct(overkill)} of your firepower was wasted as overkill.` },
  };
}

/** Chooses at most one counter-doctrine for an eligible wave. Returns null when no adaptation applies. */
export function planAdaptation(input: AdaptationInput): AdaptationReport | null {
  if (!ADAPT_WAVES.has(input.waveIndex) || input.history.length === 0) return null;
  const signals = doctrineSignals(input);
  let best: Doctrine | null = null;
  let bestScore = 0;
  for (const d of ['decapitation', 'armor', 'air', 'shield', 'swarm'] as Doctrine[]) {
    if (signals[d].score > bestScore) {
      best = d;
      bestScore = signals[d].score;
    }
  }
  if (!best) return null;
  const c = COUNTERS[best];
  const budget = input.baseThreat * input.strength;
  const per = budget / c.units.length;
  const units = c.units.map((enemy) => ({ enemy, count: Math.max(1, Math.min(12, Math.floor(per / ENEMIES[enemy].threat))) }));
  return { doctrine: best, title: c.title, reason: signals[best].reason, counter: c.counter, metric: signals[best].metric, units };
}
