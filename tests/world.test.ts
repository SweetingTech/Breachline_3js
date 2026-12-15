import { describe, expect, it } from 'vitest';
import { TOWERS } from '../src/data/towers';
import { SIM_DT, World } from '../src/sim/world';
import { playCampaign } from './bot';

const run = (w: World, seconds: number) => {
  for (let t = 0; t < seconds; t += SIM_DT) w.step(SIM_DT);
};

describe('construction and economy', () => {
  it('enforces build rules and charges credits', () => {
    const w = new World({ seed: 1 });
    const start = w.credits;
    expect(w.canBuild('sentinel', 1, 2).reason).toMatch(/road/);
    expect(w.canBuild('sentinel', 3, 6).reason).toMatch(/Blocked/);
    expect(w.build('sentinel', 14, 9)).not.toBeNull();
    expect(w.credits).toBe(start - TOWERS.sentinel.cost);
    expect(w.canBuild('sentinel', 14, 9).reason).toMatch(/occupied/);
    w.economy.credits = 0;
    expect(w.canBuild('sentinel', 15, 9).reason).toMatch(/credits/);
  });
  it('upgrades and sells with a partial refund', () => {
    const w = new World({ seed: 1 });
    w.economy.credits = 1000;
    const s = w.build('longshot', 15, 10)!;
    expect(w.upgrade(s.id)).toBe(true);
    expect(s.stats.weaponRange).toBe(11);
    const before = w.credits;
    const refund = w.sell(s.id);
    expect(refund).toBe(Math.floor((120 + 120) * 0.7));
    expect(w.credits).toBe(before + refund);
    expect(w.grid.occupant(15, 10)).toBe(-1);
  });
});

describe('network mechanics in the world', () => {
  it('structures chained to the core have uplink; distant ones are autonomous on batteries', () => {
    const w = new World({ seed: 1 });
    const near = w.build('sentinel', 22, 10)!;
    const far = w.build('sentinel', 3, 12)!;
    expect(near.coreLinked).toBe(true);
    expect(far.coreLinked).toBe(false);
    expect(far.uplink).toBe(false);
    expect(far.efficiency).toBeCloseTo(0.4);
  });
  it('queues directives outside command reach and applies them when reconnected', () => {
    const w = new World({ seed: 1 });
    w.economy.credits = 2000;
    const far = w.build('sentinel', 14, 9)!;
    expect(w.setDirective(far.id, 'strongest')).toBe('queued');
    expect(far.directive).toBe('first');
    w.build('overwatch', 15, 9); // A commander in the sector grants local command authority.
    expect(far.uplink).toBe(true);
    expect(far.directive).toBe('strongest');
    expect(far.pendingDirective).toBeNull();
  });
  it('destroying a relay fractures the network (graceful degradation)', () => {
    const w = new World({ seed: 1 });
    w.economy.credits = 2000;
    const relay = w.build('overwatch', 19, 7)!;
    const gun = w.build('sentinel', 14, 9)!;
    expect(gun.coreLinked).toBe(true);
    w.damageStructure(relay, 10_000);
    expect(w.structures.has(relay.id)).toBe(false);
    expect(gun.coreLinked).toBe(false);
    expect(gun.uplink).toBe(false);
    expect(w.criticality().ratio).toBe(0);
  });
  it('jammers isolate nearby structures during combat', () => {
    const w = new World({ seed: 1 });
    w.economy.credits = 2000;
    w.build('reactor', 20, 8);
    const s = w.build('sentinel', 20, 7)!;
    w.launchWave();
    const j = w.spawnEnemy('jammer', 0);
    j.x = 20.5;
    j.y = 5.5;
    w.step(SIM_DT);
    expect(s.jammed).toBe(true);
    expect(s.networked).toBe(false);
  });
  it('network intel lets artillery fire beyond its own sensors', () => {
    const fire = (withOverwatch: boolean) => {
      const w = new World({ seed: 3 });
      w.economy.credits = 2000;
      const ls = w.build('longshot', 15, 10)!;
      if (withOverwatch) w.build('overwatch', 16, 10);
      w.launchWave();
      const e = w.spawnEnemy('juggernaut', 0);
      // Seven tiles away: inside weapon range (9), outside Longshot sensors (3.5).
      e.x = 8.5;
      e.y = 10.5;
      e.path = [{ x: 8.5, y: 10.5 }];
      e.suffix = [0];
      e.pathIndex = 0;
      w.step(SIM_DT);
      return ls.decision;
    };
    expect(fire(false).targetId).toBe(-1);
    const d = fire(true);
    expect(d.targetId).toBeGreaterThan(0);
    expect(d.intel).toBe('network');
    expect(d.summary).toMatch(/sector network/);
  });
  it('cloaked infiltrators need detectors', () => {
    const w = new World({ seed: 1 });
    w.economy.credits = 2000;
    w.build('sentinel', 22, 10);
    w.launchWave();
    const g = w.spawnEnemy('ghost', 0);
    g.x = 22.5;
    g.y = 11.5;
    w.step(SIM_DT);
    expect(g.revealed).toBe(false);
    w.build('blackout', 23, 11);
    w.step(SIM_DT);
    expect(g.revealed).toBe(true);
  });
  it('bastion shields absorb structure damage first', () => {
    const w = new World({ seed: 1 });
    w.economy.credits = 2000;
    const b = w.build('bastion', 20, 8)!;
    const s = w.build('sentinel', 20, 7)!;
    w.damageStructure(s, 50);
    expect(s.hp).toBe(s.maxHp);
    expect(b.shieldPool).toBe(b.stats.shieldCapacity - 50);
  });
});

describe('waves, adaptation and outcomes', () => {
  it('runs deterministically for the same seed', () => {
    const a = playCampaign('normal', true, 300);
    const b = playCampaign('normal', true, 300);
    expect(a.totalKills).toBe(b.totalKills);
    expect(a.credits).toBe(b.credits);
    expect(a.waveIndex).toBe(b.waveIndex);
  });
  it('an undefended core falls on wave 1 (defeat condition)', () => {
    const w = playCampaign('normal', false);
    expect(w.phase).toBe('defeat');
    expect(w.coreHp).toBe(0);
  });
  it('a networked defense wins the full 15-wave campaign including the boss (victory condition)', () => {
    const w = playCampaign('easy');
    expect(w.phase).toBe('victory');
    expect(w.waveIndex).toBe(15);
    expect(w.history).toHaveLength(15);
  });
  it('announces adaptation in intel before the wave and applies it at launch', () => {
    const w = new World({ seed: 2 });
    w.economy.credits = 3000;
    w.build('sentinel', 14, 9);
    w.build('sentinel', 12, 9);
    w.build('overwatch', 19, 7);
    w.build('sentinel', 16, 7);
    for (let i = 0; i < 3; i++) {
      w.launchWave();
      while (w.phase === 'combat') w.step(SIM_DT);
    }
    expect(w.waveIndex).toBe(3);
    const intel = w.intel.adaptation;
    expect(intel).not.toBeNull();
    w.launchWave();
    const events = w.drainEvents();
    expect(events.some((e) => e.t === 'adapt')).toBe(true);
  });
  it('wave clear pays a bonus and returns to the build phase', () => {
    const w = new World({ seed: 1 });
    w.build('sentinel', 14, 9);
    w.build('sentinel', 9, 3);
    w.build('sentinel', 7, 3);
    w.launchWave();
    run(w, 120);
    expect(w.phase).toBe('build');
    expect(w.waveIndex).toBe(1);
    expect(w.drainEvents().some((e) => e.t === 'waveClear')).toBe(true);
  });
});
