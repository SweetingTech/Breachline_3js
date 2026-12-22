# BREACHLINE: Autonomous Defense

A tactical sci-fi tower defense game in a 2.5D isometric style, built with Three.js and TypeScript. You defend the Meridian Research Annex against **The Incursion**, an adaptive machine intelligence. Your towers aren't standalone guns. They are nodes in a distributed defense network, so the shape of that network matters as much as the firepower.

> You don't just design the defense. You architect it.

![BREACHLINE gameplay: a linked tower network holding the road against a boss wave](docs/screenshot.jpg)

## Requirements

- **Node.js 20.19+ or 22.12+** (includes npm). Get the LTS build from [nodejs.org](https://nodejs.org).
- A desktop browser with WebGL 2 (current Chrome, Edge, Firefox or Safari).

Nothing else is needed: Three.js is installed by npm, and every model, texture and sound is generated at runtime.

## Install and run

The quickest way is the install script. It checks your Node.js version, installs dependencies, and with the run flag starts the game in your browser.

```powershell
# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Run
```

```bash
# macOS / Linux
./install.sh --run
```

Or by hand:

```bash
npm ci             # install exact dependency versions
npm run dev        # start the game, then open http://localhost:5173
npm test           # Vitest gameplay-system tests
npm run build      # type-check + production build to dist/
npm run preview    # serve the production build
```

The production build in `dist/` is static files with relative paths, so it can be hosted on any static web host.

To get a headless balance report, run `npx vite-node scripts/balance.ts normal`. It plays the whole campaign with a scripted bot and prints stats for each wave.

## What makes it different

| System | In game |
| --- | --- |
| Agent communication | Linked towers share sensor contacts. A Longshot (9 range, 3.5 sensors) fires on anything its sector sees. |
| Electronic warfare | Blackout pulses strip shields, slow enemies, reveal cloaked units and suppress enemy jammers. Jammers cut your structures off the network. |
| Network integrity | Lose a relay and the structures behind it are cut off. The Topology panel points out single points of failure. |
| Adaptive enemies | From wave 4 onward, the Incursion measures your damage mix, overkill, shield stripping and network centralization, then fields counter-units. It always announces this in Wave Intel first, and its budget is capped. |
| Command hierarchy | An Overwatch gives its sector local command authority, even when the sector is cut off from the core. It can also broadcast one directive to every tower in its sector. |
| Threat intelligence | Overwatch radar marks targets, which then take +20–35% damage from its sector. |
| Autonomous execution | Disconnected towers keep fighting with local sensors and their last directive. New orders are queued until command reach returns. |
| Resource management | **Credits** pay for construction. **Munitions** are spent per shot. **Power** is shared per network sector and sets how fast that sector's structures fire, launch drones, recharge shields and produce. A deficit browns the sector out (speed = supply ÷ demand, never below 40% battery), shown by a pulsing top bar, LOW POWER / BATTERY labels and stuttering lights. Surplus overcharges the sector, up to +25% speed at 150% supply, shown with electric crackle. The network view (N) colours each structure's sector: red brownout, amber battery, green nominal, cyan overcharged. Build cards warn when placing a structure would cause a brownout. **Processing** limits how many towers can run advanced directives. |

## Structures

| # | Name | Role | Weakness |
| --- | --- | --- | --- |
| 1 | Sentinel | Rapid-fire, hits air and ground | Kinetic rounds glance off armor |
| 2 | Longshot | Long-range splash artillery | Can't hit air; blind without network intel |
| 3 | Blackout | EW pulse: shield strip, slow, jammer suppression, cloak reveal | Almost no damage |
| 4 | Hive | Drones that chase targets anywhere in a 9–12 tile leash | Low burst; leash shrinks when isolated |
| 5 | Overwatch | Relay, radar, cloak detection, target marking, sector command, +processing | Unarmed; single point of failure |
| 6 | Bastion | Regenerating shield that absorbs damage to nearby structures | Power hungry; doesn't stop leaks |
| 7 | Reactor | Powers its network sector: 60 cr for 16 supply, up to 48 at tier 3 | High-value target |
| 8 | Fabricator | Produces credits and munitions while linked to the core | Fragile; slow to pay off |

Every structure has three upgrade tiers. Each tier visibly changes the model (armour skirts, radiators, extra barrels, gold trim at tier 3) and plays a light-column upgrade effect. A yellow chevron floats over any structure you can currently afford to upgrade.

**Enemies:** Mite (swarm), Juggernaut (armor), Aegis (shield), Wasp (air), Jammer (EW), Severer (comms disruptor), Ghost (cloaked infiltrator that hunts relays), Ram (siege). Each type has its own colour, shown on its hull and on a glowing ring underneath it (Mites red, Juggernauts orange, Aegis blue, Wasps yellow), so you can read a wave at a glance.

**Bosses:** every wave ends with its own boss (Broodmother, Twin-Fang Alpha, Bulwark Prime, Hornet Queen, Ironclad, Wirecutter, Specter, Static King, Earthshaker, Warlord, Swarmlord, Breaker, Null Shroud, Executioner, and finally the Overmind). Bosses combine abilities: summoning, haste sprints, regeneration, EMP bursts that knock structures offline, shield auras for escorts, phase cloaking, jamming and siege fire. The wave intel panel shows the boss before you launch.

**Credits and early calls:** every kill pays credits on the spot (shown as floating +N popups). Once the current wave has fully deployed, the launch button becomes **Call Next Wave** and pays a bonus for starting the next wave early.

**Reading the battlefield:** damaged structures smoke, then burn. Overcharged ones stream blue energy, and stunned ones crackle. Embers rise when the core is below half integrity. Some waves bring rain, which you can turn off in Settings.

**Difficulty:** Easy, Medium or Hard.

**Graphics and performance:** true isometric projection with cel-shaded models, ink outlines, bloom and SMAA (Medium and High), plus ambient occlusion on High. Rendering is capped at 60 fps, and the game automatically lowers graphics quality if the frame rate stays low while you're playing (not while the window is in the background). Change quality any time in Settings: Low, Medium (default) or High.

## Controls

| Action | Input |
| --- | --- |
| Pan / rotate 90° / zoom | WASD or right-drag · Q/E or middle-drag · wheel |
| Build | 1–8, then click (hold Shift to keep building) |
| Select, cancel | Left-click · Esc or right-click |
| Upgrade / sell / cycle directive | U · X · T |
| Launch wave · pause · speed | Enter · Space · `[` `]` |
| Network overlay · route overlay · center on core · help | N · L · C · H |

## Project layout

```
src/        game source: sim/ (rules), render/ (Three.js), ui/, audio/, data/ (towers, enemies, bosses, waves)
tests/      Vitest suites and the scripted bot player
scripts/    balance.ts headless balance report
docs/       architecture, status and the screenshot
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers module layout, simulation design and key decisions.
- [docs/STATUS.md](docs/STATUS.md) tracks implementation status, the balance report and known limitations.

All models, textures and sounds are generated procedurally at runtime. There are no external assets and no network calls.
