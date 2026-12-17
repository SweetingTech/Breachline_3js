/** Shared simulation types. The simulation is pure TypeScript and never imports rendering code. */

export interface Vec2 {
  x: number;
  y: number;
}

export type TowerKind =
  | 'sentinel'
  | 'longshot'
  | 'blackout'
  | 'hive'
  | 'overwatch'
  | 'bastion'
  | 'reactor'
  | 'fabricator';

export type EnemyKind =
  | 'mite'
  | 'juggernaut'
  | 'aegis'
  | 'wasp'
  | 'jammer'
  | 'severer'
  | 'ghost'
  | 'ram'
  | 'overmind';

export type Directive = 'first' | 'strongest' | 'weakest' | 'air' | 'protect' | 'coordinate' | 'conserve';

export type DamageType = 'kinetic' | 'explosive' | 'energy';

export type Difficulty = 'easy' | 'normal' | 'hard';

export type Phase = 'build' | 'combat' | 'victory' | 'defeat';

/** Stats that upgrades can modify. Every tower carries the full set; unused fields stay 0. */
export interface TowerStats {
  hp: number;
  /** Power drawn from the network (supply is separate). */
  power: number;
  powerSupply: number;
  commRange: number;
  sensorRange: number;
  weaponRange: number;
  damage: number;
  fireInterval: number;
  splash: number;
  armorPierce: number;
  ammoPerShot: number;
  /** Blackout: shield points stripped per pulse. */
  shieldStrip: number;
  slow: number;
  slowDuration: number;
  /** Hive drones. */
  drones: number;
  leash: number;
  /** Bastion shield projection. */
  shieldRadius: number;
  shieldCapacity: number;
  shieldRegen: number;
  /** Fabricator output per second of combat. */
  income: number;
  munitionsIncome: number;
  /** Processing capacity provided. */
  compute: number;
  /** Overwatch: extra damage taken by analysed targets (0.2 = +20%). */
  analyze: number;
}

export interface Upgrade {
  name: string;
  cost: number;
  description: string;
  mods: Partial<TowerStats>;
}

export interface TowerDef {
  kind: TowerKind;
  name: string;
  hotkey: string;
  role: string;
  description: string;
  weakness: string;
  cost: number;
  damageType: DamageType;
  hitsAir: boolean;
  hitsGround: boolean;
  detectsCloaked: boolean;
  /** Whether the tower selects targets (weapon or EW). */
  armed: boolean;
  /** Commanders (Overwatch) give a sector local command authority. */
  commander: boolean;
  color: number;
  base: TowerStats;
  upgrades: Upgrade[];
}

export interface EnemyDef {
  kind: EnemyKind;
  name: string;
  archetype: string;
  description: string;
  hp: number;
  shield: number;
  shieldRegen: number;
  armor: number;
  speed: number;
  flying: boolean;
  cloaked: boolean;
  reward: number;
  leak: number;
  /** Threat budget value used by wave composition / adaptation. */
  threat: number;
  jamRadius: number;
  cutRadius: number;
  siegeRange: number;
  siegeDamage: number;
  siegeInterval: number;
  meleeDps: number;
  spawnKind?: EnemyKind;
  spawnInterval: number;
  spawnCount: number;
  radius: number;
  color: number;
}

export interface WaveGroup {
  enemy: EnemyKind;
  count: number;
  /** Seconds between spawns inside the group. */
  interval: number;
  /** Seconds after wave start before the group begins. */
  delay: number;
  /** Spawn index into the map's spawn list; -1 alternates. */
  spawn: number;
}

export interface WaveDef {
  name: string;
  briefing: string;
  groups: WaveGroup[];
  /** Id of the boss (data/bosses.ts) that closes the wave. */
  boss: string;
}

export interface DifficultyDef {
  id: Difficulty;
  name: string;
  description: string;
  hpMult: number;
  countMult: number;
  startCredits: number;
  startMunitions: number;
  coreIntegrity: number;
  /** Max share of a wave's threat budget the Incursion may spend on counter-units. */
  adaptStrength: number;
  rewardMult: number;
}

export interface MapDef {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Row strings. '.' buildable, '#' road, 'X' blocked terrain, 'S' spawn (road), 'C' core (road end). */
  layout: string[];
  core: Vec2;
  spawns: Vec2[];
}

export interface DecisionReport {
  targetId: number;
  summary: string;
  intel: 'local' | 'network' | 'none';
  candidates: number;
}
