/**
 * Headless balance report: plays the campaign with the scripted bot and prints per-wave stats.
 * Usage: npx vite-node scripts/balance.ts [easy|normal|hard]
 */
import { botBuild } from '../tests/bot';
import { SIM_DT, World } from '../src/sim/world';
import type { Difficulty } from '../src/sim/types';

declare const process: { argv: string[] };
const d = (process.argv[2] ?? 'normal') as Difficulty;
const w = new World({ difficulty: d, seed: 42 });
let destroyed = 0;
let minMun = Infinity;
while (w.phase !== 'victory' && w.phase !== 'defeat') {
  if (w.phase === 'build') {
    botBuild(w);
    const a = w.intel.adaptation;
    if (a) console.log(`  adapt: ${a.title} — ${a.reason} ${JSON.stringify(a.units)}`);
    w.launchWave();
  }
  w.step(SIM_DT);
  minMun = Math.min(minMun, w.munitions);
  for (const e of w.drainEvents()) {
    if (e.t === 'destroyed') destroyed++;
    if (e.t === 'waveClear' || e.t === 'defeat') {
      console.log(
        `wave ${String(w.waveIndex + (e.t === 'defeat' ? 1 : 0)).padStart(2)}  core ${w.coreHp.toFixed(0).padStart(3)}  leaks ${w.totalLeaks}  lost ${destroyed}  structures ${w.structures.size}  credits ${Math.round(w.credits)}  min munitions ${Math.round(minMun)}  duration ${w.waveTime.toFixed(0)}s`,
      );
      minMun = Infinity;
    }
  }
}
console.log(`${d}: ${w.phase.toUpperCase()}`);
