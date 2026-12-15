import type { TowerDef, TowerKind, TowerStats } from '../sim/types';

const zero: TowerStats = {
  hp: 100,
  power: 0,
  powerSupply: 0,
  commRange: 2.6,
  sensorRange: 0,
  weaponRange: 0,
  damage: 0,
  fireInterval: 1,
  splash: 0,
  armorPierce: 0,
  ammoPerShot: 0,
  shieldStrip: 0,
  slow: 0,
  slowDuration: 0,
  drones: 0,
  leash: 0,
  shieldRadius: 0,
  shieldCapacity: 0,
  shieldRegen: 0,
  income: 0,
  munitionsIncome: 0,
  compute: 0,
  analyze: 0,
};

const stats = (s: Partial<TowerStats>): TowerStats => ({ ...zero, ...s });

export const TOWERS: Record<TowerKind, TowerDef> = {
  sentinel: {
    kind: 'sentinel',
    name: 'Sentinel',
    hotkey: '1',
    role: 'Rapid-fire point defense',
    description: 'General-purpose autocannon. Engages ground and aerial contacts at short range.',
    weakness: 'Kinetic rounds glance off heavy armor.',
    cost: 60,
    damageType: 'kinetic',
    hitsAir: true,
    hitsGround: true,
    detectsCloaked: false,
    armed: true,
    commander: false,
    color: 0x35e0ff,
    base: stats({ hp: 120, power: 2, sensorRange: 4, weaponRange: 3.6, damage: 6, fireInterval: 0.25, ammoPerShot: 0.4 }),
    upgrades: [
      { name: 'Twin Feed', cost: 70, description: 'Second barrel: +50% damage, faster cycling.', mods: { damage: 9, fireInterval: 0.2 } },
      { name: 'Tungsten Rounds', cost: 120, description: 'Armor-piercing rounds (pierce 4), longer reach.', mods: { damage: 13, armorPierce: 4, weaponRange: 4.2, hp: 170 } },
      { name: 'Gatling Overdrive', cost: 200, description: 'Rotary cannons: 18 damage every 0.15s, pierce 6.', mods: { damage: 18, fireInterval: 0.15, armorPierce: 6, hp: 240 } },
    ],
  },
  longshot: {
    kind: 'longshot',
    name: 'Longshot',
    hotkey: '2',
    role: 'Long-range artillery',
    description: 'Heavy explosive shells with splash. Its own sensors are short — it relies on network targeting data to use its full range.',
    weakness: 'Cannot engage aircraft. Nearly blind when cut off from the network.',
    cost: 120,
    damageType: 'explosive',
    hitsAir: false,
    hitsGround: true,
    detectsCloaked: false,
    armed: true,
    commander: false,
    color: 0xffa030,
    base: stats({ hp: 100, power: 4, sensorRange: 3.5, weaponRange: 9, damage: 55, fireInterval: 2.2, splash: 1.2, ammoPerShot: 3, armorPierce: 2 }),
    upgrades: [
      { name: 'Extended Barrel', cost: 120, description: 'Range 11, damage 75.', mods: { weaponRange: 11, damage: 75 } },
      { name: 'Siege Shells', cost: 200, description: 'Damage 120, wider blast, pierce 8.', mods: { damage: 120, splash: 1.8, armorPierce: 8 } },
      { name: 'Rail Artillery', cost: 280, description: 'Range 13, 170 damage, pierce 12, faster reload.', mods: { weaponRange: 13, damage: 170, armorPierce: 12, fireInterval: 1.9 } },
    ],
  },
  blackout: {
    kind: 'blackout',
    name: 'Blackout',
    hotkey: '3',
    role: 'Electronic warfare',
    description: 'Pulses strip enemy shields, slow movement, suppress enemy jammers and reveal cloaked infiltrators.',
    weakness: 'Deals almost no damage on its own.',
    cost: 100,
    damageType: 'energy',
    hitsAir: true,
    hitsGround: true,
    detectsCloaked: true,
    armed: true,
    commander: false,
    color: 0xb066ff,
    base: stats({ hp: 90, power: 5, commRange: 3, sensorRange: 4.5, weaponRange: 4, damage: 4, fireInterval: 1.5, shieldStrip: 40, slow: 0.35, slowDuration: 1.5 }),
    upgrades: [
      { name: 'Wideband Emitter', cost: 110, description: 'Pulse radius 5, strips 70 shield.', mods: { weaponRange: 5, sensorRange: 5.5, shieldStrip: 70 } },
      { name: 'Cascade Pulse', cost: 170, description: 'Strips 140 shield, 50% slow, 10 damage.', mods: { shieldStrip: 140, slow: 0.5, damage: 10 } },
      { name: 'Singularity Field', cost: 240, description: 'Radius 6, strips 220 shield, 60% slow, 18 damage.', mods: { weaponRange: 6, sensorRange: 6.5, shieldStrip: 220, slow: 0.6, damage: 18 } },
    ],
  },
  hive: {
    kind: 'hive',
    name: 'Hive',
    hotkey: '4',
    role: 'Autonomous interceptor drones',
    description: 'Launches drones that pursue targets beyond fixed firing range. With network intel drones hunt across the whole leash radius.',
    weakness: 'Low burst damage. Disconnected drones only hunt within local sensor range.',
    cost: 140,
    damageType: 'energy',
    hitsAir: true,
    hitsGround: true,
    detectsCloaked: false,
    armed: true,
    commander: false,
    color: 0x7dff6a,
    base: stats({ hp: 110, power: 4, sensorRange: 4, weaponRange: 0.7, leash: 9, drones: 2, damage: 9, fireInterval: 0.6, ammoPerShot: 0.25 }),
    upgrades: [
      { name: 'Expanded Bay', cost: 140, description: 'Three drones.', mods: { drones: 3 } },
      { name: 'Hunter-Killer AI', cost: 200, description: 'Four drones, 15 damage, leash 12.', mods: { drones: 4, damage: 15, leash: 12 } },
      { name: 'Swarm Carrier', cost: 280, description: 'Six drones, 20 damage, leash 14.', mods: { drones: 6, damage: 20, leash: 14 } },
    ],
  },
  overwatch: {
    kind: 'overwatch',
    name: 'Overwatch',
    hotkey: '5',
    role: 'Comms relay & targeting command',
    description: 'Long-range relay and radar. Shares contacts across its sector, detects cloaked units, marks targets (+20% damage taken) and gives its sector local command authority.',
    weakness: 'Unarmed. A centralized Overwatch is a single point of failure.',
    cost: 90,
    damageType: 'energy',
    hitsAir: false,
    hitsGround: false,
    detectsCloaked: true,
    armed: false,
    commander: true,
    color: 0x4d8bff,
    base: stats({ hp: 80, power: 3, commRange: 7.5, sensorRange: 8, compute: 3, analyze: 0.2 }),
    upgrades: [
      { name: 'Phased Array', cost: 100, description: 'Comms 9.5, radar 10.', mods: { commRange: 9.5, sensorRange: 10, hp: 120 } },
      { name: 'Battle Network', cost: 160, description: 'Marked targets take +35% damage; +5 processing.', mods: { analyze: 0.35, compute: 5 } },
      { name: 'Strategic Uplink', cost: 220, description: 'Comms 12, radar 12, +50% marking, +8 processing.', mods: { commRange: 12, sensorRange: 12, analyze: 0.5, compute: 8, hp: 200 } },
    ],
  },
  bastion: {
    kind: 'bastion',
    name: 'Bastion',
    hotkey: '6',
    role: 'Shield projection',
    description: 'Projects a regenerating shield that absorbs damage dealt to nearby structures.',
    weakness: 'Power hungry. Cannot stop enemies from reaching the core.',
    cost: 110,
    damageType: 'energy',
    hitsAir: false,
    hitsGround: false,
    detectsCloaked: false,
    armed: false,
    commander: false,
    color: 0x3dffd2,
    base: stats({ hp: 200, power: 5, commRange: 3, sensorRange: 3, shieldRadius: 3, shieldCapacity: 120, shieldRegen: 8 }),
    upgrades: [
      { name: 'Layered Field', cost: 110, description: 'Capacity 220, radius 3.6.', mods: { shieldCapacity: 220, shieldRadius: 3.6 } },
      { name: 'Aegis Lattice', cost: 170, description: 'Capacity 360, regen 18, hull 300.', mods: { shieldCapacity: 360, shieldRegen: 18, hp: 300 } },
      { name: 'Citadel Dome', cost: 240, description: 'Capacity 600, regen 30, radius 4.2.', mods: { shieldCapacity: 600, shieldRegen: 30, shieldRadius: 4.2, hp: 450 } },
    ],
  },
  reactor: {
    kind: 'reactor',
    name: 'Reactor',
    hotkey: '7',
    role: 'Power generation',
    description: 'Supplies power to every structure in its network sector. Unpowered sectors fall back to batteries.',
    weakness: 'High-value target. Power only flows through network links.',
    cost: 80,
    damageType: 'energy',
    hitsAir: false,
    hitsGround: false,
    detectsCloaked: false,
    armed: false,
    commander: false,
    color: 0xffe14d,
    base: stats({ hp: 150, powerSupply: 12, commRange: 3 }),
    upgrades: [
      { name: 'Fusion Core', cost: 100, description: 'Supply 18.', mods: { powerSupply: 18 } },
      { name: 'Overdrive', cost: 150, description: 'Supply 26, comms 4.5.', mods: { powerSupply: 26, commRange: 4.5 } },
      { name: 'Antimatter Core', cost: 220, description: 'Supply 38, comms 5.5.', mods: { powerSupply: 38, commRange: 5.5, hp: 260 } },
    ],
  },
  fabricator: {
    kind: 'fabricator',
    name: 'Fabricator',
    hotkey: '8',
    role: 'Resource production',
    description: 'Produces credits and munitions during combat while powered and connected.',
    weakness: 'Fragile and slow to pay off.',
    cost: 100,
    damageType: 'energy',
    hitsAir: false,
    hitsGround: false,
    detectsCloaked: false,
    armed: false,
    commander: false,
    color: 0xff5fa8,
    base: stats({ hp: 70, power: 3, income: 1.2, munitionsIncome: 2 }),
    upgrades: [
      { name: 'Assembly Line', cost: 120, description: '2 credits/s, 3.5 munitions/s.', mods: { income: 2, munitionsIncome: 3.5 } },
      { name: 'Nanoforge', cost: 180, description: '3.2 credits/s, 5 munitions/s.', mods: { income: 3.2, munitionsIncome: 5, hp: 110 } },
      { name: 'Orbital Foundry', cost: 260, description: '5 credits/s, 8 munitions/s.', mods: { income: 5, munitionsIncome: 8, hp: 160 } },
    ],
  },
};

export const TOWER_ORDER: TowerKind[] = ['sentinel', 'longshot', 'blackout', 'hive', 'overwatch', 'bastion', 'reactor', 'fabricator'];

/** The command core is a network node too. */
export const CORE_STATS = { commRange: 4, sensorRange: 4.5, powerSupply: 14, compute: 4, munitionsIncome: 0.8 };

export const SELL_REFUND = 0.7;

export function statsAtLevel(kind: TowerKind, level: number): TowerStats {
  const def = TOWERS[kind];
  let s: TowerStats = { ...def.base };
  for (let i = 0; i < level && i < def.upgrades.length; i++) s = { ...s, ...def.upgrades[i]!.mods };
  return s;
}

export function investedCost(kind: TowerKind, level: number): number {
  const def = TOWERS[kind];
  let c = def.cost;
  for (let i = 0; i < level; i++) c += def.upgrades[i]!.cost;
  return c;
}
