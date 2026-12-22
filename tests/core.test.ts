import { describe, expect, it } from 'vitest';
import { ENEMIES } from '../src/data/enemies';
import { MERIDIAN } from '../src/data/maps';
import { TOWERS, TOWER_ORDER, investedCost, statsAtLevel } from '../src/data/towers';
import { WAVES } from '../src/data/waves';
import { ADAPT_WAVES, emptyStats, planAdaptation } from '../src/sim/adaptation';
import { Grid } from '../src/sim/grid';
import { BATTERY_EFFICIENCY, OVERCHARGE_MAX, computeCriticality, computeNetwork, powerEfficiency, type NetNode } from '../src/sim/network';
import { astar, suffixLengths } from '../src/sim/pathfinding';
import { SpatialHash } from '../src/sim/spatial';
import { selectTarget, type Targetable } from '../src/sim/targeting';
import { MemoryStore, Persistence } from '../src/persistence/storage';
import type { Directive } from '../src/sim/types';

const node = (id: number, x: number, y: number, extra: Partial<NetNode> = {}): NetNode => ({
  id,
  x,
  y,
  commRange: 3,
  jammed: false,
  supply: 0,
  demand: 0,
  isCore: false,
  isCommander: false,
  ...extra,
});

describe('data integrity', () => {
  it('defines eight structures with distinct hotkeys and upgrade paths', () => {
    expect(TOWER_ORDER).toHaveLength(8);
    expect(new Set(TOWER_ORDER.map((k) => TOWERS[k].hotkey)).size).toBe(8);
    for (const k of TOWER_ORDER) {
      expect(TOWERS[k].upgrades.length).toBeGreaterThanOrEqual(2);
      expect(TOWERS[k].weakness.length).toBeGreaterThan(5);
    }
  });
  it('has fifteen waves, a boss, and at least six enemy archetypes', () => {
    expect(WAVES).toHaveLength(15);
    expect(WAVES[14]!.boss).toBe('overmind');
    const used = new Set(WAVES.flatMap((w) => w.groups.map((g) => g.enemy)));
    expect(used.size).toBeGreaterThanOrEqual(6);
    for (const k of used) expect(ENEMIES[k]).toBeDefined();
  });
  it('applies upgrades cumulatively', () => {
    expect(statsAtLevel('sentinel', 0).damage).toBe(6);
    expect(statsAtLevel('sentinel', 2).armorPierce).toBe(4);
    expect(investedCost('sentinel', 2)).toBe(60 + 70 + 120);
  });
});

describe('pathfinding', () => {
  it('finds road routes from every spawn to the core', () => {
    const grid = new Grid(MERIDIAN);
    for (const s of MERIDIAN.spawns) {
      const path = astar(grid.width, grid.height, (x, y) => grid.isRoad(x, y), s, MERIDIAN.core);
      expect(path).not.toBeNull();
      expect(path![path!.length - 1]).toEqual(MERIDIAN.core);
      for (const p of path!) expect(grid.isRoad(p.x, p.y)).toBe(true);
    }
  });
  it('returns null when blocked and routes around walls', () => {
    const open = (x: number, y: number) => !(x === 2 && y < 4);
    const p = astar(5, 5, open, { x: 0, y: 0 }, { x: 4, y: 0 });
    expect(p).not.toBeNull();
    expect(p!.some((t) => t.y === 4)).toBe(true);
    expect(astar(5, 5, (x) => x !== 2, { x: 0, y: 0 }, { x: 4, y: 0 })).toBeNull();
  });
  it('computes remaining path lengths', () => {
    expect(suffixLengths([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }])).toEqual([7, 4, 0]);
  });
});

describe('spatial hash', () => {
  it('returns exactly the items within the radius', () => {
    const h = new SpatialHash<{ x: number; y: number; id: number }>(2);
    for (let i = 0; i < 100; i++) h.insert({ x: i % 10, y: Math.floor(i / 10), id: i });
    const out = h.query(5, 5, 1.01, []);
    expect(out.map((o) => o.id).sort((a, b) => a - b)).toEqual([45, 54, 55, 56, 65]);
  });
});

describe('network topology', () => {
  it('links nodes within the larger comm range and finds components', () => {
    const net = computeNetwork([node(0, 0, 0, { isCore: true, commRange: 4 }), node(1, 3.5, 0), node(2, 6, 0), node(3, 20, 0)]);
    expect(net.componentOf.get(0)).toBe(net.componentOf.get(2));
    expect(net.componentOf.get(3)).not.toBe(net.componentOf.get(0));
    expect(net.components[net.componentOf.get(0)!]!.hasCore).toBe(true);
  });
  it('isolates jammed nodes and cuts links near disruptors', () => {
    const nodes = [node(0, 0, 0, { isCore: true }), node(1, 2, 0), node(2, 4, 0)];
    const jammed = computeNetwork(nodes.map((n) => (n.id === 1 ? { ...n, jammed: true } : n)));
    expect(jammed.componentOf.get(0)).not.toBe(jammed.componentOf.get(2));
    const cut = computeNetwork(nodes, [{ x: 3, y: 0.2, radius: 0.5 }]);
    expect(cut.edges.some((e) => e.cut)).toBe(true);
    expect(cut.componentOf.get(2)).not.toBe(cut.componentOf.get(0));
  });
  it('shares power within a component and falls back to batteries', () => {
    const net = computeNetwork([node(0, 0, 0, { supply: 10, isCore: true }), node(1, 2, 0, { demand: 20 }), node(2, 30, 0, { demand: 4 })]);
    expect(net.components[net.componentOf.get(1)!]!.efficiency).toBeCloseTo(0.5);
    expect(net.components[net.componentOf.get(2)!]!.efficiency).toBe(BATTERY_EFFICIENCY);
    expect(powerEfficiency(10, 10)).toBe(1);
    expect(powerEfficiency(12.5, 10)).toBeCloseTo(1.125);
    expect(powerEfficiency(15, 10)).toBeCloseTo(OVERCHARGE_MAX);
    expect(powerEfficiency(100, 10)).toBeCloseTo(OVERCHARGE_MAX);
    expect(powerEfficiency(1, 10)).toBe(BATTERY_EFFICIENCY);
  });
  it('identifies single points of failure; redundancy removes them', () => {
    // Chain: core - hub - a - b ; hub is critical.
    const chain = [node(0, 0, 0, { isCore: true }), node(1, 2.5, 0), node(2, 5, 0), node(3, 7.5, 0)];
    const c = computeCriticality(chain);
    expect(c.hubId).toBe(1);
    expect(c.ratio).toBeCloseTo(2 / 3);
    // Ring: two independent paths -> no node disconnects others.
    const ring = [node(0, 0, 0, { isCore: true }), node(1, 2.5, 0), node(2, 0, 2.5), node(3, 2.5, 2.5)];
    expect(computeCriticality(ring).ratio).toBe(0);
  });
});

describe('targeting directives', () => {
  const t = (id: number, o: Partial<Targetable>): Targetable => ({
    id,
    name: 'T',
    hp: 100,
    maxHp: 100,
    shield: 0,
    remaining: 10,
    flying: false,
    structureDist: 5,
    attacking: false,
    ...o,
  });
  const cands = [t(1, { remaining: 5, hp: 50 }), t(2, { remaining: 8, hp: 300 }), t(3, { remaining: 12, hp: 10, flying: true })];
  const ctx = (directive: Directive, extra = {}) => ({
    directive,
    damage: 40,
    networked: true,
    computeOk: true,
    reserved: new Map<number, number>(),
    ...extra,
  });
  it('implements each directive', () => {
    expect(selectTarget(cands, ctx('first')).target!.id).toBe(1);
    expect(selectTarget(cands, ctx('strongest')).target!.id).toBe(2);
    expect(selectTarget(cands, ctx('weakest')).target!.id).toBe(3);
    expect(selectTarget(cands, ctx('air')).target!.id).toBe(3);
    expect(selectTarget(cands, ctx('conserve')).target!.id).toBe(1);
  });
  it('protect prefers units attacking infrastructure', () => {
    const list = [t(1, { structureDist: 1 }), t(2, { structureDist: 4, attacking: true })];
    expect(selectTarget(list, ctx('protect')).target!.id).toBe(2);
  });
  it('coordinate skips targets already doomed by incoming fire', () => {
    const reserved = new Map([[1, 60]]);
    const d = selectTarget(cands, ctx('coordinate', { reserved }));
    expect(d.target!.id).toBe(2);
    expect(d.summary).toMatch(/skipped/);
  });
  it('falls back gracefully without network or processing, and explains why', () => {
    const offline = selectTarget(cands, ctx('coordinate', { networked: false }));
    expect(offline.effective).toBe('first');
    expect(offline.summary).toMatch(/coordination offline/);
    expect(selectTarget(cands, ctx('protect', { computeOk: false })).summary).toMatch(/Processing overloaded/);
  });
});

describe('enemy adaptation', () => {
  const kineticHistory = () => {
    const s = emptyStats();
    s.damageByType.kinetic = 900;
    s.damageByType.energy = 100;
    s.damageByTower.sentinel = 900;
    return [s];
  };
  it('counters dominant kinetic strategies with armor, within its budget', () => {
    const r = planAdaptation({ history: kineticHistory(), centralization: 0, waveIndex: 3, strength: 0.25, baseThreat: 64 });
    expect(r?.doctrine).toBe('armor');
    expect(r!.reason).toMatch(/90%/);
    const threat = r!.units.reduce((a, u) => a + u.count * ENEMIES[u.enemy].threat, 0);
    expect(threat).toBeLessThanOrEqual(64 * 0.25 + ENEMIES.juggernaut.threat);
  });
  it('targets centralized networks with a decapitation strike', () => {
    const r = planAdaptation({ history: kineticHistory(), centralization: 0.9, waveIndex: 5, strength: 0.25, baseThreat: 80 });
    expect(r?.doctrine).toBe('decapitation');
    expect(r!.units.map((u) => u.enemy)).toEqual(['ghost', 'severer']);
  });
  it('only adapts on announced waves and never without evidence', () => {
    expect(planAdaptation({ history: kineticHistory(), centralization: 0, waveIndex: 4, strength: 0.25, baseThreat: 64 })).toBeNull();
    const balanced = emptyStats();
    balanced.damageByType = { kinetic: 300, explosive: 100, energy: 400 };
    expect(planAdaptation({ history: [balanced], centralization: 0.1, waveIndex: 3, strength: 0.25, baseThreat: 64 })).toBeNull();
    expect(ADAPT_WAVES.size).toBe(6);
  });
});

describe('persistence', () => {
  it('round-trips settings and repairs corrupt values', () => {
    const store = new MemoryStore();
    const p = new Persistence(store);
    const s = p.loadSettings();
    s.quality = 'low';
    s.masterVolume = 0.3;
    p.saveSettings(s);
    expect(p.loadSettings().quality).toBe('low');
    store.setItem('breachline.settings.v1', JSON.stringify({ quality: 'ultra', masterVolume: 9, muted: 'yes' }));
    const fixed = p.loadSettings();
    expect(fixed.quality).toBe('medium');
    expect(fixed.masterVolume).toBe(1);
    expect(fixed.muted).toBe(false);
    // Settings saved before the weather option existed pick up its default.
    expect(fixed.weather).toBe(true);
    store.setItem('breachline.settings.v1', '{not json');
    expect(p.loadSettings().quality).toBe('medium');
  });
  it('records best wave and victories', () => {
    const p = new Persistence(new MemoryStore());
    p.recordRun('normal', 7, false);
    const r = p.recordRun('normal', 15, true);
    expect(r.bestWave.normal).toBe(15);
    expect(r.victories.normal).toBe(1);
    expect(r.gamesPlayed).toBe(2);
  });
});
