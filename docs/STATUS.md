# Implementation Status

## Phases

| Phase | Status |
| --- | --- |
| 1. Architecture and phased plan | Done (see ARCHITECTURE.md) |
| 2. Gameplay vertical slice | Done |
| 3. Network mechanics and autonomous behavior | Done |
| 4. Enemy variety and adaptive waves | Done |
| 5. Visual presentation and tactical UI | Done |
| 6. Gameplay system tests | Done: 34 Vitest tests |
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
| Hard | Falls around wave 8 |

The bot uses a fixed build order and never reacts to adaptation. A human who adapts (Blackouts against shields, redundant relays against Ghosts, a Bastion near siege lanes) should do much better. This is the intended difficulty curve.

## Issues found in playtesting and fixed

- Building a structure far from the core left it isolated at 40% power with no explanation. The tutorial now explains this.
- At the starting build, core power (10) was immediately oversubscribed. Raised to 14.
- Enemies were too small to read at tactical zoom. Models are now scaled ×1.7, and health bars were moved up.
- Moving Severers flooded the combat log with uplink lost/restored messages every tick. Reports are now debounced to every 2 seconds and show the net state.
- The inspection panel rebuilt its DOM every time the targeting text changed, which could swallow button clicks mid-combat. Fast-changing values are now updated in place.
- `netNodes(false)` (used for criticality) cleared live jam state. It now leaves enemy effects alone.
- Munitions piled up to the cap. Ammo costs, core output and resupply were retuned so that munitions run low without Fabricators.
- The battlefield floor was too dark, and the starting camera was too close.

## Known limitations

- One map. The map format supports more, but only Meridian is included.
- Audio is synthesized, with no music tracks.
- Saves cover settings and progression only. A battle in progress isn't saved.
- The production bundle is about 710 kB (190 kB gzipped). Three.js isn't code-split.

## Update: bosses, early calls, tiers, visuals

- [x] Unique boss per wave (`src/data/bosses.ts`), with abilities interpreted by `World.updateBoss`
- [x] Call Next Wave early once the current wave has deployed, for a credit bonus
- [x] Floating credit popups on every kill, plus a credit counter bump
- [x] Third upgrade tier for every structure; tiered models; upgrade light-column effect; affordable-upgrade chevrons
- [x] Realism pass: PBR floor and hull maps, RoomEnvironment IBL, half-resolution GTAO (High), SMAA, bevelled geometry, fresnel shield dome
- [x] Performance: static scenery and tower parts merged per material, shadows refreshed at 20 Hz, 60 fps cap, adaptive quality, Medium default
- [x] Power overcharge (up to +25% at 150% supply) and brownout feedback: top-bar state, LOW/BATT icons, flickering or crackling lights, build-card warnings, power overlay in network view, brownout alert sound
