import type { Vec2 } from './types';

/** A node in the defense communications graph. Index 0 is conventionally the command core. */
export interface NetNode {
  id: number;
  x: number;
  y: number;
  commRange: number;
  jammed: boolean;
  /** Power supplied into the node's component. */
  supply: number;
  /** Power demanded by the node. */
  demand: number;
  isCore: boolean;
  isCommander: boolean;
}

export interface Disruptor {
  x: number;
  y: number;
  radius: number;
}

export interface NetEdge {
  a: number;
  b: number;
  /** Severed by a disruptor this tick (rendered as broken). */
  cut: boolean;
}

export interface Component {
  id: number;
  nodes: number[];
  hasCore: boolean;
  hasCommander: boolean;
  supply: number;
  demand: number;
  /** Power efficiency multiplier for nodes in this component. */
  efficiency: number;
}

export interface NetworkState {
  edges: NetEdge[];
  /** node id -> component id */
  componentOf: Map<number, number>;
  components: Component[];
}

/** Fire-rate multiplier when a sector has no generation and runs on batteries. */
export const BATTERY_EFFICIENCY = 0.4;

/** Two nodes link when they are within the larger of their comm ranges: big antennas reach small ones. */
export function linkRange(a: NetNode, b: NetNode): number {
  return Math.max(a.commRange, b.commRange);
}

/** Squared distance from point p to segment ab. */
export function segmentDistSq(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len = abx * abx + aby * aby;
  let t = len > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = a.x + abx * t - p.x;
  const dy = a.y + aby * t - p.y;
  return dx * dx + dy * dy;
}

/** Most a sector can be overcharged by surplus power (fire rate, recharge and output). */
export const OVERCHARGE_MAX = 1.25;
/** Supply/demand ratio at which overcharge peaks: 150% supply gives the full +25%. */
export const OVERCHARGE_FULL_RATIO = 1.5;

/**
 * Sector power efficiency. Below 1 the sector browns out (floored at battery power); surplus supply
 * overcharges it, rising linearly to OVERCHARGE_MAX at OVERCHARGE_FULL_RATIO.
 */
export function powerEfficiency(supply: number, demand: number): number {
  if (demand <= 0) return 1;
  if (supply <= 0) return BATTERY_EFFICIENCY;
  const ratio = supply / demand;
  if (ratio < 1) return Math.max(BATTERY_EFFICIENCY, ratio);
  const k = Math.min(1, (ratio - 1) / (OVERCHARGE_FULL_RATIO - 1));
  return 1 + k * (OVERCHARGE_MAX - 1);
}

/**
 * Builds the communications graph: links, connected components, and per-component power.
 * Jammed nodes have no links. Links passing within a disruptor's radius are cut.
 */
export function computeNetwork(nodes: NetNode[], disruptors: Disruptor[] = []): NetworkState {
  const edges: NetEdge[] = [];
  const adj = new Map<number, number[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      const r = linkRange(a, b);
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      if (dx * dx + dy * dy > r * r) continue;
      const blocked = a.jammed || b.jammed;
      let cut = false;
      if (!blocked) {
        for (const d of disruptors) {
          if (segmentDistSq(d, a, b) <= d.radius * d.radius) {
            cut = true;
            break;
          }
        }
      }
      if (blocked) continue;
      edges.push({ a: a.id, b: b.id, cut });
      if (!cut) {
        adj.get(a.id)!.push(b.id);
        adj.get(b.id)!.push(a.id);
      }
    }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const componentOf = new Map<number, number>();
  const components: Component[] = [];
  for (const n of nodes) {
    if (componentOf.has(n.id)) continue;
    const comp: Component = {
      id: components.length,
      nodes: [],
      hasCore: false,
      hasCommander: false,
      supply: 0,
      demand: 0,
      efficiency: 1,
    };
    const stack = [n.id];
    componentOf.set(n.id, comp.id);
    while (stack.length) {
      const cur = stack.pop()!;
      const node = byId.get(cur)!;
      comp.nodes.push(cur);
      comp.hasCore ||= node.isCore;
      comp.hasCommander ||= node.isCommander;
      comp.supply += node.supply;
      comp.demand += node.demand;
      for (const nb of adj.get(cur)!) {
        if (!componentOf.has(nb)) {
          componentOf.set(nb, comp.id);
          stack.push(nb);
        }
      }
    }
    comp.efficiency = powerEfficiency(comp.supply, comp.demand);
    components.push(comp);
  }
  return { edges, componentOf, components };
}

export interface Criticality {
  /** Node whose loss disconnects the most structures from the core, or -1. */
  hubId: number;
  /** Fraction of non-core nodes that would lose the core if hub were destroyed. */
  ratio: number;
  /** Per-node count of dependents (nodes that lose the core if this node is removed). */
  dependents: Map<number, number>;
}

/**
 * Measures single points of failure: for each node connected to the core, how many other
 * nodes would be cut off from the core if it were removed. Ignores jamming/disruption so the
 * result reflects the player's architecture, not transient enemy effects.
 */
export function computeCriticality(nodes: NetNode[]): Criticality {
  const clean = nodes.map((n) => ({ ...n, jammed: false }));
  const core = clean.find((n) => n.isCore);
  const dependents = new Map<number, number>();
  if (!core || clean.length < 3) return { hubId: -1, ratio: 0, dependents };
  const reachable = (removed: number): Set<number> => {
    const subset = clean.filter((n) => n.id !== removed);
    const net = computeNetwork(subset);
    const cid = net.componentOf.get(core.id)!;
    return new Set(net.components[cid]!.nodes);
  };
  const base = reachable(-1);
  let hubId = -1;
  let best = 0;
  for (const n of clean) {
    if (n.isCore || !base.has(n.id)) continue;
    const after = reachable(n.id);
    const lost = base.size - 1 - after.size;
    dependents.set(n.id, lost);
    if (lost > best) {
      best = lost;
      hubId = n.id;
    }
  }
  const denom = Math.max(1, clean.length - 1);
  return { hubId, ratio: best / denom, dependents };
}
