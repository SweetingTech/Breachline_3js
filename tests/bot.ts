import { TOWERS } from '../src/data/towers';
import type { TowerKind } from '../src/sim/types';
import { SIM_DT, World } from '../src/sim/world';

/** Scripted build order used for automated playtests. */
export const BUILD_PLAN: [TowerKind, number, number][] = [
  ['sentinel', 14, 9],
  ['sentinel', 12, 9],
  ['overwatch', 19, 7],
  ['sentinel', 16, 7],
  ['longshot', 15, 10],
  ['blackout', 14, 7],
  ['sentinel', 18, 9],
  ['reactor', 20, 8],
  ['hive', 16, 9],
  ['sentinel', 20, 5],
  ['longshot', 12, 11],
  ['fabricator', 24, 8],
  ['blackout', 18, 5],
  ['hive', 22, 7],
  ['sentinel', 10, 9],
  ['bastion', 17, 10],
  ['overwatch', 11, 10],
  ['reactor', 15, 11],
  ['sentinel', 14, 11],
  ['hive', 10, 7],
  ['longshot', 19, 10],
  ['sentinel', 22, 10],
  ['blackout', 12, 7],
  ['sentinel', 16, 5],
];

export function botBuild(w: World): void {
  for (const [kind, x, y] of BUILD_PLAN) {
    if (w.grid.occupant(x, y) !== -1) continue;
    if (w.credits < TOWERS[kind].cost) return;
    w.build(kind, x, y);
  }
  // Everything placed: pour remaining credits into upgrades, cheapest first.
  for (;;) {
    let best = -1;
    let cost = Infinity;
    for (const s of w.structures.values()) {
      const up = TOWERS[s.kind].upgrades[s.level];
      if (up && up.cost < cost) {
        cost = up.cost;
        best = s.id;
      }
    }
    if (best < 0 || w.credits < cost) return;
    w.upgrade(best);
  }
}

/** Plays the whole campaign with the scripted bot. Returns the final world. */
export function playCampaign(difficulty: 'easy' | 'normal' | 'hard', build = true, maxSeconds = 4000): World {
  const w = new World({ difficulty, seed: 42 });
  let t = 0;
  while (w.phase !== 'victory' && w.phase !== 'defeat' && t < maxSeconds) {
    if (w.phase === 'build') {
      if (build) botBuild(w);
      w.launchWave();
    }
    w.step(SIM_DT);
    w.drainEvents();
    t += SIM_DT;
  }
  return w;
}
