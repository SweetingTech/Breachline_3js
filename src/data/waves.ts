import type { EnemyKind, WaveDef, WaveGroup } from '../sim/types';

const g = (enemy: EnemyKind, count: number, interval: number, delay = 0, spawn = -1): WaveGroup => ({
  enemy,
  count,
  interval,
  delay,
  spawn,
});

/** Spawn 0 = north gate, 1 = south gate, -1 = alternate. */
export const WAVES: WaveDef[] = [
  { name: 'Probe', briefing: 'Light Mite probe through the north gate. Establish point defense.', groups: [g('mite', 10, 1.1, 0, 0)], boss: 'broodmother' },
  { name: 'Pincer', briefing: 'Mites from both gates. Cover the junction.', groups: [g('mite', 16, 0.8)], boss: 'fang' },
  { name: 'Shield Wall', briefing: 'Aegis units carry regenerating shields. Blackout pulses strip them.', groups: [g('mite', 10, 0.8), g('aegis', 3, 2.5, 6)], boss: 'bulwark' },
  { name: 'Skyfall', briefing: 'Wasps fly straight for the core. Artillery cannot hit aircraft.', groups: [g('wasp', 6, 2, 0), g('mite', 12, 0.7, 4)], boss: 'hornet' },
  { name: 'Iron Tide', briefing: 'Armored Juggernauts. Kinetic rounds struggle; consider explosives, energy or armor-piercing upgrades.', groups: [g('mite', 12, 0.6), g('juggernaut', 3, 5, 5, 1)], boss: 'ironclad' },
  { name: 'Cut the Wire', briefing: 'Severers sever any comms link they pass. Build redundant relay paths.', groups: [g('severer', 3, 4, 2), g('aegis', 4, 3, 6), g('mite', 10, 0.6)], boss: 'wirecutter' },
  { name: 'Phantoms', briefing: 'Cloaked Ghosts will leave the road to sabotage relays and reactors. Only Overwatch and Blackout sensors see them.', groups: [g('ghost', 3, 4, 3), g('wasp', 8, 1.5), g('mite', 8, 0.7, 8)], boss: 'specter' },
  { name: 'Static', briefing: 'Jammers isolate everything around them. Towers fall back to local sensors and last directives.', groups: [g('jammer', 2, 8, 4), g('juggernaut', 3, 5, 0, 0), g('aegis', 4, 3, 8, 1)], boss: 'staticking' },
  { name: 'Bombardment', briefing: 'Ram siege platforms shell structures near the road. Bastion shields absorb the punishment.', groups: [g('ram', 3, 7, 2), g('mite', 20, 0.4), g('wasp', 6, 2, 10)], boss: 'earthshaker' },
  { name: 'Combined Arms', briefing: 'A coordinated assault mixing armor, shields, disruptors and infiltrators.', groups: [g('juggernaut', 5, 4), g('aegis', 6, 2.5, 4), g('severer', 3, 4, 8), g('ghost', 3, 4, 12)], boss: 'warlord' },
  { name: 'Locust', briefing: 'A massive air and swarm surge under jammer cover.', groups: [g('wasp', 16, 1), g('jammer', 2, 10, 5), g('mite', 16, 0.4, 3)], boss: 'swarmlord' },
  { name: 'Siegebreak', briefing: 'Heavy siege column with infiltrator escort.', groups: [g('ram', 4, 6), g('juggernaut', 6, 3.5, 3), g('ghost', 4, 4, 10)], boss: 'breaker' },
  { name: 'Blackwire', briefing: 'Shield and comms warfare. Expect your network to fracture.', groups: [g('aegis', 10, 2), g('severer', 4, 4, 4), g('jammer', 3, 7, 8), g('wasp', 10, 1.4, 12)], boss: 'nullshroud' },
  { name: 'The Last Line', briefing: 'Everything the Incursion has left before the command chassis arrives.', groups: [g('juggernaut', 8, 3), g('ram', 4, 6, 6), g('aegis', 8, 2, 10), g('wasp', 12, 1.2, 14), g('ghost', 4, 4, 18), g('mite', 24, 0.35, 20)], boss: 'executioner' },
  { name: 'Overmind', briefing: 'FINAL BOSS: the Overmind command chassis. 900-point shield, network jamming, siege cannon, and endless Mites. Strip its shield and focus fire.', groups: [g('aegis', 6, 3, 0), g('wasp', 10, 1.6, 10), g('juggernaut', 4, 5, 20)], boss: 'overmind' },
];
