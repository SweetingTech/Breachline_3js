import { describe, expect, it } from 'vitest';
import { BOSSES } from '../src/data/bosses';
import { DIFFICULTIES } from '../src/data/difficulty';
import { ENEMIES } from '../src/data/enemies';
import { TOWERS, TOWER_ORDER, statsAtLevel } from '../src/data/towers';
import { WAVES } from '../src/data/waves';
import type { GameEvent } from '../src/sim/entities';
import { SIM_DT, World, earlyCallBonus } from '../src/sim/world';

const run = (w: World, seconds: number) => {
  for (let t = 0; t < seconds; t += SIM_DT) w.step(SIM_DT);
};

describe('wave bosses', () => {
  it('every wave closes with its own unique boss', () => {
    const ids = WAVES.map((w) => w.boss);
    expect(ids).toHaveLength(15);
    expect(new Set(ids).size).toBe(15);
    for (const id of ids) expect(BOSSES[id], id).toBeDefined();
    expect(ids[14]).toBe('overmind');
  });

  it('intel names the boss before the wave launches', () => {
    const w = new World({ seed: 2 });
    expect(w.intel.boss?.id).toBe('broodmother');
  });

  it('spawns the boss last in the wave with boosted stats', () => {
    const w = new World({ seed: 2 });
    w.launchWave();
    const events: GameEvent[] = [];
    for (let t = 0; t < 40 && !events.some((e) => e.t === 'bossSpawn'); t += SIM_DT) {
      w.step(SIM_DT);
      events.push(...w.drainEvents());
    }
    const spawn = events.find((e) => e.t === 'bossSpawn');
    expect(spawn).toBeDefined();
    const boss = w.enemies.find((e) => e.boss);
    expect(boss).toBeDefined();
    expect(boss!.name).toBe('Broodmother');
    expect(boss!.maxHp).toBeGreaterThan(ENEMIES.mite.hp * 5);
    expect(boss!.scale).toBeGreaterThan(1);
  });

  it('boss kills award their bounty and are flagged in the kill event', () => {
    const w = new World({ seed: 3 });
    const b = w.spawnBoss(BOSSES.ironclad!);
    w.drainEvents();
    const before = w.credits;
    b.hp = 1;
    w.damageEnemy(b, 1000, 'kinetic', 0);
    const kill = w.drainEvents().find((e) => e.t === 'kill');
    expect(kill && kill.t === 'kill' && kill.boss).toBe(true);
    expect(w.credits).toBeGreaterThan(before);
  });

  it('EMP bosses knock nearby structures offline temporarily', () => {
    const w = new World({ seed: 4 });
    w.economy.credits = 2000;
    const s = w.build('sentinel', 14, 9)!;
    const boss = w.spawnBoss(BOSSES.specter!);
    boss.x = s.x;
    boss.y = s.y;
    boss.empCd = 0;
    w.launchWave();
    w.step(SIM_DT);
    expect(s.stun).toBeGreaterThan(0);
    expect(w.drainEvents().some((e) => e.t === 'emp')).toBe(true);
    run(w, BOSSES.specter!.emp!.duration + 0.5);
    // The stun wears off (another pulse may re-apply it, but never permanently).
    expect(s.stun).toBeLessThanOrEqual(BOSSES.specter!.emp!.duration);
  });

  it('shield-aura bosses overshield their escorts', () => {
    const w = new World({ seed: 5 });
    const boss = w.spawnBoss(BOSSES.bulwark!);
    const mite = w.spawnEnemy('mite', 0);
    mite.x = boss.x + 0.5;
    mite.y = boss.y;
    w.launchWave();
    run(w, 1);
    expect(mite.shield).toBeGreaterThan(0);
  });
});

describe('calling waves early', () => {
  it('is unavailable while the current wave is still deploying', () => {
    const w = new World({ seed: 6 });
    w.launchWave();
    w.step(SIM_DT);
    expect(w.canCallEarly()).toBe(false);
    expect(w.launchWave()).toBe(false);
  });

  it('pays a bonus, records the wave and starts the next one with survivors still on the field', () => {
    const w = new World({ seed: 6 });
    w.launchWave();
    // Let the whole first wave (boss included) deploy, undefended.
    for (let t = 0; t < 60 && !w.canCallEarly(); t += SIM_DT) w.step(SIM_DT);
    expect(w.canCallEarly()).toBe(true);
    const alive = w.enemies.length;
    expect(alive).toBeGreaterThan(0);
    const before = w.credits;
    expect(w.launchWave()).toBe(true);
    expect(w.waveIndex).toBe(1);
    expect(w.phase).toBe('combat');
    expect(w.history).toHaveLength(1);
    const ev = w.drainEvents();
    const early = ev.find((e) => e.t === 'earlyCall');
    expect(early && early.t === 'earlyCall' && early.bonus).toBe(Math.round(earlyCallBonus(1) * w.diff.rewardMult));
    expect(w.credits).toBeGreaterThan(before);
    expect(w.enemies.length).toBe(alive);
  });
});

describe('upgrades and difficulty', () => {
  it('every structure has three upgrade tiers that keep improving it', () => {
    for (const k of TOWER_ORDER) {
      const def = TOWERS[k];
      expect(def.upgrades, k).toHaveLength(3);
      const t0 = statsAtLevel(k, 0);
      const t3 = statsAtLevel(k, 3);
      expect(t3.hp, k).toBeGreaterThanOrEqual(t0.hp);
    }
  });

  it('upgrades to tier 3 and then refuses further upgrades', () => {
    const w = new World({ seed: 7 });
    w.economy.credits = 5000;
    const s = w.build('sentinel', 14, 9)!;
    expect(w.upgrade(s.id)).toBe(true);
    expect(w.upgrade(s.id)).toBe(true);
    expect(w.upgrade(s.id)).toBe(true);
    expect(s.level).toBe(3);
    expect(s.stats.fireInterval).toBeLessThan(TOWERS.sentinel.base.fireInterval);
    expect(w.upgrade(s.id)).toBe(false);
  });

  it('offers Easy, Medium and Hard', () => {
    expect(Object.values(DIFFICULTIES).map((d) => d.name)).toEqual(['Easy', 'Medium', 'Hard']);
  });
});
