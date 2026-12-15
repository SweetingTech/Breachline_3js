import type { Directive } from './types';

/** Minimal view of an enemy needed for target selection. */
export interface Targetable {
  id: number;
  name: string;
  hp: number;
  maxHp: number;
  shield: number;
  /** Path distance remaining to the core. */
  remaining: number;
  flying: boolean;
  /** Distance to the nearest friendly structure. */
  structureDist: number;
  /** Currently attacking a structure (siege / sabotage). */
  attacking: boolean;
}

export interface TargetContext {
  directive: Directive;
  /** Damage per shot of the deciding tower (for overkill/conservation logic). */
  damage: number;
  /** Tower can exchange data with other nodes. */
  networked: boolean;
  /** Processing capacity is available for advanced directives. */
  computeOk: boolean;
  /** Damage already committed to each target by coordinated towers this tick. */
  reserved: Map<number, number>;
}

export interface TargetDecision<T extends Targetable> {
  target: T | null;
  /** Directive actually applied (may fall back if a requirement is missing). */
  effective: Directive;
  summary: string;
}

export const DIRECTIVE_LABELS: Record<Directive, string> = {
  first: 'Intercept lead',
  strongest: 'Strongest',
  weakest: 'Weakest',
  air: 'Air priority',
  protect: 'Protect infrastructure',
  coordinate: 'Coordinate fire',
  conserve: 'Conserve munitions',
};

export const DIRECTIVE_HELP: Record<Directive, string> = {
  first: 'Engage the contact closest to the command core.',
  strongest: 'Engage the contact with the most hull + shield.',
  weakest: 'Finish off the most damaged contact.',
  air: 'Prefer aerial contacts, then the lead contact.',
  protect: 'Engage whatever threatens structures: siege units and saboteurs first, then the closest to any structure. Uses 1 processing.',
  coordinate: 'Share firing solutions with the sector so towers skip targets already doomed. Requires network link. Uses 1 processing.',
  conserve: 'Skip trivial targets, fire 30% slower, use half the munitions.',
};

export const ADVANCED_DIRECTIVES: ReadonlySet<Directive> = new Set<Directive>(['protect', 'coordinate']);

const ehp = (t: Targetable) => t.hp + t.shield;

function pick<T extends Targetable>(cands: T[], score: (t: T) => number): T | null {
  let best: T | null = null;
  let bestScore = Infinity;
  for (const c of cands) {
    const s = score(c);
    // Tie-break by id for determinism.
    if (s < bestScore || (s === bestScore && best !== null && c.id < best.id)) {
      best = c;
      bestScore = s;
    }
  }
  return best;
}

const describe = (t: Targetable) => `${t.name} #${t.id} (${Math.ceil(ehp(t))} HP, ${t.remaining.toFixed(1)} tiles from core)`;

/** Deterministic utility-style target selection with a human-readable explanation. */
export function selectTarget<T extends Targetable>(cands: T[], ctx: TargetContext): TargetDecision<T> {
  let directive = ctx.directive;
  let note = '';
  if ((directive === 'protect' || directive === 'coordinate') && !ctx.computeOk) {
    note = ' Processing overloaded — fell back to Intercept lead.';
    directive = 'first';
  } else if (directive === 'coordinate' && !ctx.networked) {
    note = ' No network link — coordination offline, fell back to Intercept lead.';
    directive = 'first';
  }
  if (cands.length === 0) return { target: null, effective: directive, summary: 'No known contacts in range.' + note };
  const n = cands.length;
  let target: T | null = null;
  let why = '';
  switch (directive) {
    case 'first':
      target = pick(cands, (c) => c.remaining);
      why = `closest to the core of ${n} contact${n > 1 ? 's' : ''}`;
      break;
    case 'strongest':
      target = pick(cands, (c) => -ehp(c));
      why = `highest hull + shield of ${n} contacts`;
      break;
    case 'weakest':
      target = pick(cands, (c) => ehp(c));
      why = `lowest hull + shield of ${n} contacts`;
      break;
    case 'air': {
      const air = cands.filter((c) => c.flying);
      if (air.length) {
        target = pick(air, (c) => c.remaining);
        why = `aerial priority (${air.length} aircraft in range)`;
      } else {
        target = pick(cands, (c) => c.remaining);
        why = 'no aircraft in range; engaging lead ground contact';
      }
      break;
    }
    case 'protect': {
      const attackers = cands.filter((c) => c.attacking);
      if (attackers.length) {
        target = pick(attackers, (c) => c.structureDist);
        why = `actively attacking infrastructure (${attackers.length} attacker${attackers.length > 1 ? 's' : ''})`;
      } else {
        target = pick(cands, (c) => c.structureDist);
        why = `closest to friendly structures (${target!.structureDist.toFixed(1)} tiles)`;
      }
      break;
    }
    case 'coordinate': {
      const open = cands.filter((c) => (ctx.reserved.get(c.id) ?? 0) < ehp(c));
      const skipped = n - open.length;
      if (open.length) {
        target = pick(open, (c) => c.remaining);
        why = `lead contact not already covered by sector fire (${skipped} doomed contact${skipped === 1 ? '' : 's'} skipped)`;
      } else {
        target = pick(cands, (c) => c.remaining);
        why = 'all contacts covered; reinforcing lead contact';
      }
      break;
    }
    case 'conserve': {
      const worth = cands.filter((c) => ehp(c) >= ctx.damage * 0.35);
      if (worth.length) {
        target = pick(worth, (c) => c.remaining);
        why = `lead contact worth the munitions (${n - worth.length} trivial target${n - worth.length === 1 ? '' : 's'} ignored)`;
      } else {
        target = pick(cands, (c) => c.remaining);
        why = 'only trivial targets remain; engaging lead';
      }
      break;
    }
  }
  return {
    target,
    effective: directive,
    summary: target ? `Engaging ${describe(target)} — ${why}.${note}` : 'Holding fire.' + note,
  };
}
