# Implementation Status

## Phases

| Phase | Status |
| --- | --- |
| 1. Architecture and phased plan | Done (see ARCHITECTURE.md) |
| 2. Gameplay vertical slice | Done |
| 3. Network mechanics and autonomous behavior | Done |
| 4. Enemy variety and adaptive waves | Done |
| 5. Visual presentation and tactical UI | Done |
| 6. Gameplay system tests | Done: 47 Vitest tests |
| 7. Full victory and defeat playtests | Done: automated campaign runs plus manual browser playtest |
| 8. Fix discovered issues | Done (see log below) |

## Vertical-slice checklist

- [x] One complete battlefield (Meridian Research Annex, 26×18, two gates, merging roads)
- [x] Fifteen waves with briefings
- [x] Eight structures, each with three upgrade tiers that visibly change the model, a distinct model, a role and a weakness
- [x] Nine enemy types covering all spec archetypes, plus a unique boss closing every wave (15 bosses, Overmind last)
- [x] Three difficulty levels (Easy, Medium, Hard)
- [x] Network disruption (destroyed relays, jammers, severers) and recovery (reconnection, queued directives)
- [x] Victory and defeat conditions with end screens and recorded progress
- [x] Saved settings (quality, volumes, mute, edge pan, route overlay, tutorial flag)
- [x] Procedural sound effects and ambience
- [x] Interactive tutorial with 8 steps that advance on in-game conditions
- [x] Minimap, wave intel, construction menu, resource bar, inspection panel, upgrades, topology view, combat log, pause and speed controls, settings

## Balance report (scripted bot, seed 42)

| Difficulty | Bot result |
| --- | --- |
| Easy | Victory, no breaches |
| Medium | Falls around wave 14 |
| Hard | Falls around wave 10 |

The bot uses a fixed build order and never reacts to adaptation. A human who adapts (Blackouts against shields, redundant relays against Ghosts, a Bastion near siege lanes) should do much better. This is the intended difficulty curve.

## Issues found in playtesting and fixed

- Building a structure far from the core left it isolated at 40% power with no explanation. The tutorial now explains this.
- At the starting build, core power (10) was immediately oversubscribed. Raised to 14.
- Enemies were too small to read at tactical zoom. Models are now scaled ×1.7, health bars were moved up, and (later) every enemy got a colour-coded ground ring and tinted hull.
- Moving Severers flooded the combat log with uplink lost/restored messages every tick. Reports are now debounced to every 2 seconds and show the net state.
- The inspection panel rebuilt its DOM every time the targeting text changed, which could swallow button clicks mid-combat. Fast-changing values are now updated in place.
- `netNodes(false)` (used for criticality) cleared live jam state. It now leaves enemy effects alone.
- Munitions piled up to the cap. Ammo costs, core output and resupply were retuned so that munitions run low without Fabricators.
- The battlefield floor was too dark, and the starting camera was too close.

## Known limitations

- One map. The map format supports more, but only Meridian is included.
- Audio is synthesized, with no music tracks.
- Saves cover settings and progression only. A battle in progress isn't saved.
- The production bundle is about 870 kB (257 kB gzipped). Three.js isn't code-split.

## Update: bosses, early calls, tiers, visuals

- [x] Unique boss per wave (`src/data/bosses.ts`), with abilities interpreted by `World.updateBoss`
- [x] Call Next Wave early once the current wave has deployed, for a credit bonus
- [x] Floating credit popups on every kill, plus a credit counter bump
- [x] Third upgrade tier for every structure; tiered models; upgrade light-column effect; affordable-upgrade chevrons
- [x] Realism pass: PBR floor and hull maps, RoomEnvironment IBL, half-resolution GTAO (High), SMAA, bevelled geometry, fresnel shield dome
- [x] Performance: static scenery and tower parts merged per material, shadows refreshed at 20 Hz, 60 fps cap, adaptive quality, Medium default
- [x] Power overcharge (up to +25% at 150% supply) and brownout feedback: top-bar state, LOW POWER / BATTERY labels, flickering or crackling lights, build-card warnings, power overlay in network view, brownout alert sound

## Update: full playthrough fixes, visibility and Reactors

A full Medium game (defeat on wave 14) and a full Easy game (victory over the Overmind) were played in the browser with no script errors. Fixes from that run:

- [x] The Call Next Wave button no longer wraps or overflows
- [x] Calling a wave early while enemies remain says the bounty was paid and how many are still on the field, instead of "repelled"
- [x] No more "Network fracture: 0 structures" log lines when links drop and reconnect inside one report window
- [x] After victory the wave panel reads "All waves cleared"; the defeat screen labels the wave stat "Fell on wave"
- [x] Adaptive quality ignores hidden or unfocused windows and long stalls, which had been wrongly dropping graphics to Low
- [x] Enemies are easier to see: colour-coded glowing ground rings, hulls tinted by type, Mites drawn slightly larger
- [x] Reactors rebalanced: 60 cr for 16 supply (was 80 for 12); upgrades 75 / 120 / 180 cr for 24 / 34 / 48 supply

## Update: isometric view

- [x] Orthographic isometric camera with 90° snap rotation (Q/E or middle-drag); free tilt removed
- [x] Cel-shaded models and tile-art floor with ink outlines (Medium and High), replacing the PBR materials
- [x] Floating diorama board with sunken roads above a hazy city; terrain blocks lowered so they hide less
- [x] Clicking any part of a structure selects it, not just its base tile
- [x] Fixed the placement tile staying nearly invisible after hovering without a build selected

## Update: pixel-art combat effects

- [x] Explosions: white-hot star, fireball puffs cooling into smoke, debris, dust roll and scorch marks; staged blasts for bosses
- [x] Muzzle flashes with jets, barrel smoke and ejected casings
- [x] Bullet impacts in the target's colour; rounds skip off armoured enemies in hot streaks
- [x] Forked lightning from Blackout pulses and boss EMPs to everything they reach; disabled structures crackle
- [x] Hex-cell Bastion dome that forms, ripples when hit and shatters when drained
- [x] Rounds climb to meet flying targets instead of hitting the ground beneath them

## Update: status, stealth and weather effects

- [x] Structures smoke below 65% health and burn below 45%, more fiercely as they fail
- [x] Ghosts and phasing bosses break up into light when they cloak and snap together when revealed; sprinting bosses leave afterimages
- [x] Overcharged structures stream energy upwards; upgrades pull light in, then send a shock along the floor
- [x] Kills drop coins that fly home to the command core
- [x] Rain on waves 4–6 and 13–15 (Settings toggle); embers rise when core integrity drops below 50%
- [x] Fixed graphics quality not changing until restart when picked in Settings

## Update: more generous credits

- [x] Kill, wave-clear and early-call payouts up 50% on Easy and Medium and 58% on Hard
- [x] Starting credits: Easy 480 to 620, Medium 380 to 500, Hard 340 to 500
- [x] Scripted bot over three seeds: Easy still wins, Medium goes from losing on wave 13 to winning, Hard still loses on wave 9

## Install

- [x] `install.ps1` (Windows) and `install.sh` (macOS / Linux) check for Node.js 20.19+ / 22.12+, run `npm ci`, and can start the game
- [x] `package.json` declares the supported Node.js versions in `engines`
