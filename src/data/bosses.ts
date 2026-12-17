import type { EnemyKind } from '../sim/types';

/**
 * Boss machines: one unique commander closes every wave. Each is a heavily modified chassis of a
 * base archetype with its own abilities. Everything here is data; the simulation interprets it.
 */
export interface BossDef {
  id: string;
  name: string;
  title: string;
  description: string;
  base: EnemyKind;
  hpMult: number;
  shieldBonus: number;
  armorBonus: number;
  speedMult: number;
  /** Visual scale relative to the base chassis. */
  scale: number;
  color: number;
  reward: number;
  leak: number;
  /** Spawn gate (0 north, 1 south). */
  spawn: number;
  summon?: { kind: EnemyKind; count: number; interval: number };
  haste?: { mult: number; duration: number; interval: number };
  /** Hull regeneration per second. */
  regen?: number;
  /** Disables structures in radius for `duration` seconds. */
  emp?: { radius: number; duration: number; interval: number };
  /** Grants nearby allies an overshield of up to `cap` at `rate` per second. */
  shieldAura?: { radius: number; rate: number; cap: number };
  /** Periodically cloaks; only detectors can see it while cloaked. */
  cloak?: { duration: number; interval: number };
  jamRadius?: number;
  cutRadius?: number;
  siege?: { range: number; damage: number; interval: number };
}

export const BOSSES: Record<string, BossDef> = {
  broodmother: {
    id: 'broodmother', name: 'Broodmother', title: 'Hive Progenitor', base: 'mite',
    description: 'A bloated Mite carrier that births swarmlings as it crawls.',
    hpMult: 11, shieldBonus: 0, armorBonus: 0, speedMult: 0.5, scale: 2.6, color: 0xff3030, reward: 60, leak: 3, spawn: 0,
    summon: { kind: 'mite', count: 2, interval: 7 },
  },
  fang: {
    id: 'fang', name: 'Twin-Fang Alpha', title: 'Pack Leader', base: 'mite',
    description: 'A predator chassis that surges forward in sudden sprints.',
    hpMult: 15, shieldBonus: 0, armorBonus: 1, speedMult: 0.6, scale: 2.4, color: 0xff6a2a, reward: 70, leak: 3, spawn: 1,
    haste: { mult: 2.2, duration: 1.5, interval: 7 },
  },
  bulwark: {
    id: 'bulwark', name: 'Bulwark Prime', title: 'Shield Warden', base: 'aegis',
    description: 'Projects overshields onto every machine around it.',
    hpMult: 5, shieldBonus: 300, armorBonus: 0, speedMult: 0.7, scale: 2.2, color: 0x4fb0ff, reward: 90, leak: 3, spawn: 0,
    shieldAura: { radius: 3.5, rate: 25, cap: 80 },
  },
  hornet: {
    id: 'hornet', name: 'Hornet Queen', title: 'Aerial Matriarch', base: 'wasp',
    description: 'A flying carrier that launches Wasp escorts on approach.',
    hpMult: 7, shieldBonus: 0, armorBonus: 1, speedMult: 0.55, scale: 2.6, color: 0xffc83a, reward: 100, leak: 4, spawn: 1,
    summon: { kind: 'wasp', count: 2, interval: 7 },
  },
  ironclad: {
    id: 'ironclad', name: 'Ironclad', title: 'Armored Juggernaut', base: 'juggernaut',
    description: 'Armor 12 and self-repair systems. Bring piercing rounds or energy.',
    hpMult: 3.4, shieldBonus: 0, armorBonus: 5, speedMult: 0.8, scale: 1.8, color: 0xff8a1a, reward: 120, leak: 4, spawn: 0,
    regen: 12,
  },
  wirecutter: {
    id: 'wirecutter', name: 'Wirecutter', title: 'Network Severer', base: 'severer',
    description: 'Severs every comms link within 4 tiles and sprints between relays.',
    hpMult: 7, shieldBonus: 150, armorBonus: 2, speedMult: 0.75, scale: 2.2, color: 0xff3fc8, reward: 120, leak: 4, spawn: 1,
    cutRadius: 4, haste: { mult: 2, duration: 2, interval: 7 },
  },
  specter: {
    id: 'specter', name: 'Specter', title: 'Infiltrator Prime', base: 'ghost',
    description: 'Cloaked saboteur whose EMP bursts knock structures offline.',
    hpMult: 11, shieldBonus: 0, armorBonus: 2, speedMult: 0.85, scale: 2.2, color: 0xa8fcff, reward: 140, leak: 4, spawn: 0,
    emp: { radius: 3, duration: 3, interval: 8 },
  },
  staticking: {
    id: 'staticking', name: 'Static King', title: 'Electronic Warlord', base: 'jammer',
    description: 'A 5-tile jamming field plus EMP pulses. Blackout suppression is vital.',
    hpMult: 9, shieldBonus: 250, armorBonus: 2, speedMult: 0.8, scale: 2.2, color: 0xc84aff, reward: 150, leak: 5, spawn: 1,
    jamRadius: 5, emp: { radius: 3.5, duration: 2.5, interval: 9 },
  },
  earthshaker: {
    id: 'earthshaker', name: 'Earthshaker', title: 'Siege Colossus', base: 'ram',
    description: 'Long-range siege battery that levels structures from the road.',
    hpMult: 6, shieldBonus: 0, armorBonus: 4, speedMult: 0.8, scale: 1.9, color: 0xff2a2a, reward: 160, leak: 5, spawn: 0,
    siege: { range: 6.5, damage: 70, interval: 2.4 },
  },
  warlord: {
    id: 'warlord', name: 'Warlord', title: 'Field Commander', base: 'juggernaut',
    description: 'Shields its escort and calls in Aegis reinforcements.',
    hpMult: 5.5, shieldBonus: 400, armorBonus: 3, speedMult: 0.85, scale: 1.9, color: 0xffb02a, reward: 180, leak: 5, spawn: 1,
    shieldAura: { radius: 4, rate: 30, cap: 120 }, summon: { kind: 'aegis', count: 1, interval: 8 },
  },
  swarmlord: {
    id: 'swarmlord', name: 'Swarmlord', title: 'Sky Carrier', base: 'wasp',
    description: 'A flying fortress that rains Mites onto the road beneath it.',
    hpMult: 20, shieldBonus: 300, armorBonus: 2, speedMult: 0.5, scale: 3, color: 0xffe040, reward: 200, leak: 6, spawn: 0,
    summon: { kind: 'wasp', count: 3, interval: 6 }, regen: 12,
  },
  breaker: {
    id: 'breaker', name: 'Breaker', title: 'EMP Siege Engine', base: 'ram',
    description: 'Shells structures and fries their electronics with EMP blasts.',
    hpMult: 7, shieldBonus: 300, armorBonus: 4, speedMult: 0.85, scale: 2, color: 0xff4a6a, reward: 220, leak: 6, spawn: 1,
    siege: { range: 5.5, damage: 55, interval: 2.5 }, emp: { radius: 4, duration: 3, interval: 10 },
  },
  nullshroud: {
    id: 'nullshroud', name: 'Null Shroud', title: 'Phase Warden', base: 'aegis',
    description: 'Cloaks in cycles, jams networks, and overshields its escorts.',
    hpMult: 12, shieldBonus: 700, armorBonus: 2, speedMult: 0.8, scale: 2.4, color: 0x6a8cff, reward: 240, leak: 6, spawn: 0,
    cloak: { duration: 4, interval: 10 }, jamRadius: 3.5, shieldAura: { radius: 4, rate: 35, cap: 150 },
  },
  executioner: {
    id: 'executioner', name: 'Executioner', title: 'Assault Prime', base: 'juggernaut',
    description: 'Fast, self-repairing, EMP-armed — the Incursion’s finest line breaker.',
    hpMult: 8, shieldBonus: 600, armorBonus: 5, speedMult: 0.95, scale: 2.1, color: 0xff2060, reward: 280, leak: 8, spawn: 1,
    haste: { mult: 1.9, duration: 3, interval: 8 }, regen: 30, emp: { radius: 4, duration: 3, interval: 9 },
  },
  overmind: {
    id: 'overmind', name: 'Overmind', title: 'Incursion Command Chassis', base: 'overmind',
    description: 'Massive shield, network jamming, siege cannon, endless Mites.',
    hpMult: 1, shieldBonus: 0, armorBonus: 0, speedMult: 1, scale: 1, color: 0xff1050, reward: 400, leak: 99, spawn: 1,
  },
};
