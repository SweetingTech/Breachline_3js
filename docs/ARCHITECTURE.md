# Architecture

## Module layout

```
src/
  data/         Data-driven content: towers.ts, enemies.ts, bosses.ts, waves.ts, maps.ts, difficulty.ts
  sim/          Pure TypeScript simulation, with no DOM or Three.js imports
    types.ts        Shared types
    world.ts        World: the authoritative simulation and its command API
    entities.ts     Structure / Enemy / Projectile / Drone / GameEvent shapes
    grid.ts         Tile grid built from a map layout
    pathfinding.ts  A* (4- or 8-way), waypoint helpers
    spatial.ts      Uniform spatial hash for radius queries
    network.ts      Comms graph: links, components, power, criticality
    targeting.ts    Directive-based target selection with explanations
    adaptation.ts   Incursion doctrine analysis and counter-unit planning
    economy.ts      Credits, munitions, processing, rewards
    rng.ts          Seeded PRNG (the sim never calls Math.random)
  render/       Three.js presentation: scene.ts, models.ts, effects.ts, camera.ts, textures.ts
  ui/           DOM tactical interface (hud.ts), tutorial (tutorial.ts), styles.css
  input/        Keyboard and mouse to semantic commands
  audio/        Web Audio procedural SFX and ambience
  persistence/  Versioned, validated localStorage (injectable store for tests)
  main.ts       Game controller: fixed-timestep loop and wiring
tests/          Vitest suites (core, world, features) plus the scripted bot used for full-campaign playtests
scripts/        balance.ts headless balance report
docs/           This file, STATUS.md and the README screenshot
install.ps1     Windows quick install (Node check, npm ci, optional run)
install.sh      macOS / Linux quick install
```

## Key decisions

**1. Simulation and presentation are fully separated.** `World` advances only through `step(SIM_DT)` at a fixed 30 Hz timestep. Rendering, UI and audio read world state and drain `world.events` once per frame. They change the world only through its command methods (`build`, `upgrade`, `sell`, `setDirective`, `broadcastDirective`, `launchWave`). This is why the whole game runs headless in tests and in `scripts/balance.ts`.

**2. Fixed timestep with interpolation.** `main.ts` accumulates real time multiplied by game speed and runs up to 12 sim steps per frame. Enemies, drones and projectiles store their previous positions (`px`, `py`), and the renderer interpolates them using the leftover `alpha`.

**3. Determinism.** All randomness in the sim goes through a seeded `Rng`. Iteration follows Map insertion order or sorted ids, and the tests check that two runs with the same seed match.

**4. The network graph is recomputed every tick.** There are rarely more than about 40 nodes, so rebuilding the graph each tick (O(n²) link test plus a DFS for components) is cheap. It also stays correct while jammers and severers move. Rules:
- Two nodes link if their distance is at most the larger of their comm ranges.
- A jammed node has no links. Links within a severer's radius are cut.
- Each component pools its power supply and demand. Efficiency = supply ÷ demand, floored at 40% (battery) and, with surplus, rising linearly to 125% at 150% supply (`powerEfficiency`, `OVERCHARGE_MAX`). Efficiency scales fire rate, drone relaunch, shield regeneration and Fabricator output. Changes in the core sector's power state emit a `power` event (debounced for link flicker).
- **Command reach** means the component contains the core or an Overwatch. Directives issued outside command reach are queued.
- **Knowledge** is tracked per component: the set of contacts any sensor in the component sees. A cloaked contact counts only if a detector has revealed it.
- `computeCriticality` removes each node in turn and counts how many structures lose the core. The worst node is reported as the single point of failure, shown in the UI and used by the Incursion's decapitation doctrine.

**5. Targeting is utility selection with explanations.** `selectTarget` is a pure function. It returns the chosen target, the directive actually applied (with fallbacks when processing or the network is missing), and a readable summary. `World` adds where the intel came from (local or network), any Overwatch marking, and autonomy status. The result appears in the Inspection panel.

**6. Adaptation is bounded and announced.** The Incursion may adapt only on waves 4, 6, 8, 10, 12 and 14. It looks at the last two waves' measured stats and scores five doctrines (armor, air, decapitation, shield, swarm). It picks the strongest signal above that doctrine's threshold and spends at most `adaptStrength` (15–35%) of the wave's threat budget. The plan is built during the build phase and shown in Wave Intel, together with the statistic that triggered it and a suggested counter. It adds enemies but never changes enemy or tower stats in secret.

**7. Performance.**
- Enemies use two `InstancedMesh` layers per kind (armored body plus emissive accents), with a translucent layer for cloaked units. Hull and accent colours are per instance, so bosses carry their own livery and regular enemies are tinted by type. One shared instanced mesh draws a colour-coded ground ring under every enemy, and another draws boss markers.
- Static scenery and the static parts of each tower are merged per material (`mergeStatic`), which keeps draw calls down. Shadows are re-rendered at 20 Hz rather than every frame.
- `main.ts` caps rendering at 60 fps. Adaptive quality takes the median frame time over 120 frames and steps quality down (High → Medium → Low) if it stays above 28 ms. It skips samples while the page is hidden or unfocused and ignores single long stalls, because browsers throttle frame callbacks in the background.
- Health and shield bars, projectiles, drones and enemy fields are also instanced.
- Projectiles reuse objects from a free list. Effects come from fixed pools of blasts, rings and flashes, plus a ring-buffer particle system.
- The spatial hash serves every range query.

**8. Content is data.** Towers (stats and upgrade mods), enemies, bosses (base kind, stat multipliers and optional abilities), waves (spawn groups and a boss id), maps (ASCII layouts) and difficulties are plain objects, so new content needs no code changes. Boss abilities (summon, haste, regen, EMP, shield aura, cloak, jamming, link cutting, siege) are interpreted by `World.updateBoss`.

## Data flow per frame

```
input -> Game commands -> World
Game loop: acc += dt*speed; while(acc >= SIM_DT) world.step()
events = world.drainEvents() -> renderer.handleEvents / audio.handleEvents / hud.handleEvents
renderer.render(alpha, viewState); hud.update(viewState); tutorial.update()
```
