import type { BossDef } from '../data/bosses';
import type { AdaptationReport } from './adaptation';
import type {
  DamageType,
  DecisionReport,
  Directive,
  EnemyDef,
  EnemyKind,
  TowerKind,
  TowerStats,
  Vec2,
} from './types';

export interface Drone {
  x: number;
  y: number;
  /** Position at the previous sim step (render interpolation). */
  px: number;
  py: number;
  targetId: number;
  cd: number;
  heading: number;
  attacking: boolean;
}

export interface Structure {
  id: number;
  kind: TowerKind;
  tx: number;
  ty: number;
  x: number;
  y: number;
  level: number;
  stats: TowerStats;
  hp: number;
  maxHp: number;
  /** Directive currently executed. */
  directive: Directive;
  /** Directive ordered while out of command reach; applied when reach returns. */
  pendingDirective: Directive | null;
  cooldown: number;
  aim: number;
  targetId: number;
  decision: DecisionReport;
  /** Network component id this tick. */
  component: number;
  /** Component has command authority (core or an Overwatch commander). */
  uplink: boolean;
  /** Component contains the command core. */
  coreLinked: boolean;
  /** Component has more than one node (data sharing possible). */
  networked: boolean;
  /** Fire-rate / output multiplier from power and jamming. */
  efficiency: number;
  jammed: boolean;
  computeOk: boolean;
  /** Bastion shield pool. */
  shieldPool: number;
  drones: Drone[];
  damageDealt: number;
  kills: number;
  /** Visual timers (seconds). */
  fireFlash: number;
  hitFlash: number;
  /** Seconds remaining disabled by an EMP. */
  stun: number;
}

export type EnemyMode = 'road' | 'hunt' | 'attack' | 'return';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  def: EnemyDef;
  name: string;
  x: number;
  y: number;
  px: number;
  py: number;
  heading: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  flying: boolean;
  path: Vec2[];
  suffix: number[];
  pathIndex: number;
  remaining: number;
  slowTimer: number;
  slowAmount: number;
  shieldDelay: number;
  siegeCd: number;
  spawnCd: number;
  /** Cloak broken by a detector or EW pulse (seconds left). */
  revealTimer: number;
  revealed: boolean;
  /** Jammer suppressed by Blackout (seconds left). */
  suppressed: number;
  markComp: number;
  markBonus: number;
  /** In-flight damage already committed (used by Coordinate fire). */
  incoming: number;
  mode: EnemyMode;
  attackTarget: number;
  attacking: boolean;
  attackTimer: number;
  replanCd: number;
  structureDist: number;
  alive: boolean;
  /** Visual time offset. */
  phase: number;
  /** Boss definition when this enemy is a wave boss. */
  boss: BossDef | null;
  /** Visual scale multiplier. */
  scale: number;
  hasteTimer: number;
  hasteCd: number;
  empCd: number;
  cloakTimer: number;
  cloakCd: number;
}

export type ProjectileKind = 'bullet' | 'shell' | 'siege';

export interface Projectile {
  active: boolean;
  kind: ProjectileKind;
  x: number;
  y: number;
  px: number;
  py: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  /** Enemy id (bullet) or structure id (siege). */
  targetId: number;
  speed: number;
  damage: number;
  dtype: DamageType;
  splash: number;
  pierce: number;
  sourceId: number;
  t: number;
  duration: number;
}

export type GameEvent =
  | { t: 'shot'; source: TowerKind | 'siege' | 'drone'; x: number; y: number; tx: number; ty: number }
  | { t: 'impact'; kind: ProjectileKind | 'drone'; x: number; y: number; radius: number }
  | { t: 'pulse'; x: number; y: number; radius: number }
  | { t: 'kill'; enemy: EnemyKind; x: number; y: number; reward: number; boss: boolean }
  | { t: 'bossSpawn'; name: string; title: string }
  | { t: 'emp'; x: number; y: number; radius: number }
  | { t: 'earlyCall'; wave: number; bonus: number }
  | { t: 'leak'; enemy: EnemyKind; damage: number }
  | { t: 'built' | 'upgraded' | 'sold' | 'destroyed'; id: number; kind: TowerKind; x: number; y: number }
  | { t: 'shieldHit'; x: number; y: number }
  | { t: 'spawn'; enemy: EnemyKind; x: number; y: number }
  | { t: 'waveStart'; wave: number }
  | { t: 'waveClear'; wave: number; bonus: number }
  | { t: 'uplink'; lost: number; restored: number }
  | { t: 'power'; state: 'brownout' | 'nominal' | 'overcharge'; supply: number; demand: number }
  | { t: 'directive'; id: number; directive: Directive; queued: boolean }
  | { t: 'adapt'; report: AdaptationReport }
  | { t: 'log'; text: string; level: 'info' | 'warn' | 'alert' | 'good' }
  | { t: 'victory' }
  | { t: 'defeat' };
