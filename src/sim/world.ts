import { BOSSES, type BossDef } from '../data/bosses';
import { DIFFICULTIES } from '../data/difficulty';
import { ENEMIES } from '../data/enemies';
import { MERIDIAN } from '../data/maps';
import { CORE_STATS, TOWERS, statsAtLevel } from '../data/towers';
import { WAVES } from '../data/waves';
import { emptyStats, planAdaptation, type AdaptationReport, type WaveStats } from './adaptation';
import { Economy, processingCapacity, sellValue, waveClearBonus, waveResupply } from './economy';
import type { Enemy, GameEvent, Projectile, Structure } from './entities';
import { Grid } from './grid';
import { computeCriticality, computeNetwork, type Criticality, type NetNode, type NetworkState } from './network';
import { astar, suffixLengths, toWaypoints } from './pathfinding';
import { Rng } from './rng';
import { SpatialHash } from './spatial';
import { ADVANCED_DIRECTIVES, DIRECTIVE_LABELS, selectTarget, type TargetContext } from './targeting';
import type { DamageType, Difficulty, DifficultyDef, Directive, EnemyDef, EnemyKind, MapDef, Phase, TowerKind, Vec2, WaveDef } from './types';

export const SIM_DT = 1 / 30;
export const CORE_ID = 0;
const JAM_PENALTY = 0.7;
const DRONE_SPEED = 5.5;
const CONSERVE_RATE = 1 / 1.4;

export interface WaveIntel {
  index: number;
  name: string;
  briefing: string;
  composition: { enemy: EnemyKind; count: number }[];
  adaptation: AdaptationReport | null;
  threat: number;
  boss: BossDef | null;
}

interface SpawnOrder {
  time: number;
  enemy: EnemyKind;
  spawn: number;
  boss?: BossDef;
}

/** Bonus for calling the next wave before the field is clear. */
export const earlyCallBonus = (waveNumber: number): number => 20 + waveNumber * 4;

export interface WorldOptions {
  difficulty?: Difficulty;
  map?: MapDef;
  seed?: number;
  waves?: WaveDef[];
}

/**
 * The authoritative, deterministic game simulation. Advance it with fixed `step(SIM_DT)` calls.
 * Rendering, audio and UI observe state and drain `events`; they never mutate the world directly
 * except through the public command methods (build, upgrade, sell, setDirective, launchWave).
 */
export class World {
  readonly map: MapDef;
  readonly grid: Grid;
  readonly diff: DifficultyDef;
  readonly waves: WaveDef[];
  readonly rng: Rng;
  readonly economy: Economy;
  readonly core: Vec2;

  phase: Phase = 'build';
  waveIndex = 0;
  coreHp: number;
  coreMaxHp: number;
  time = 0;
  waveTime = 0;
  structures = new Map<number, Structure>();
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  events: GameEvent[] = [];
  network: NetworkState = { edges: [], componentOf: new Map(), components: [] };
  /** Known contacts per network component. */
  knowledge = new Map<number, Set<number>>();
  computeUsed = 0;
  computeCap = CORE_STATS.compute;
  stats: WaveStats = emptyStats();
  history: WaveStats[] = [];
  intel: WaveIntel;
  /** Structure targeted by a decapitation strike this wave. */
  hubTarget = -1;
  totalKills = 0;
  totalLeaks = 0;

  private nextId = 1;
  private nextEnemyId = 1;
  private spawnQueue: SpawnOrder[] = [];
  private roadPaths: { points: Vec2[]; suffix: number[] }[] = [];
  private spatial = new SpatialHash<Enemy>(2);
  private scratch: Enemy[] = [];
  private freeProjectiles: Projectile[] = [];
  private prevUplink = new Map<number, boolean>();
  private uplinkLost = 0;
  private uplinkRestored = 0;
  private uplinkReportAt = 0;
  private lastPowerState: 'brownout' | 'nominal' | 'overcharge' | null = null;
  private powerReportAt = 0;

  constructor(opts: WorldOptions = {}) {
    this.map = opts.map ?? MERIDIAN;
    this.diff = DIFFICULTIES[opts.difficulty ?? 'normal'];
    this.waves = opts.waves ?? WAVES;
    this.rng = new Rng(opts.seed ?? 1337);
    this.grid = new Grid(this.map);
    this.economy = new Economy(this.diff.startCredits, this.diff.startMunitions);
    this.coreHp = this.coreMaxHp = this.diff.coreIntegrity;
    this.core = { x: this.map.core.x + 0.5, y: this.map.core.y + 0.5 };
    for (const s of this.map.spawns) {
      const tiles = astar(this.grid.width, this.grid.height, (x, y) => this.grid.isRoad(x, y), s, this.map.core);
      if (!tiles) throw new Error(`No road from spawn ${s.x},${s.y} to core`);
      const pts = toWaypoints(tiles);
      // Enter from just off the map edge.
      pts.unshift({ x: pts[0]!.x - 1.5, y: pts[0]!.y });
      this.roadPaths.push({ points: pts, suffix: suffixLengths(pts) });
    }
    this.refreshNetwork();
    this.intel = this.buildIntel();
  }

  // ---------------------------------------------------------------- commands

  get credits(): number {
    return this.economy.credits;
  }
  get munitions(): number {
    return this.economy.munitions;
  }
  get roads(): Vec2[][] {
    return this.roadPaths.map((r) => r.points);
  }

  canBuild(kind: TowerKind, tx: number, ty: number): { ok: boolean; reason: string } {
    if (this.phase === 'victory' || this.phase === 'defeat') return { ok: false, reason: 'Operation over' };
    if (!this.grid.inBounds(tx, ty)) return { ok: false, reason: 'Out of bounds' };
    if (this.grid.isRoad(tx, ty)) return { ok: false, reason: 'Cannot build on the road' };
    if (!this.grid.isOpen(tx, ty)) return { ok: false, reason: 'Blocked terrain' };
    if (this.grid.occupant(tx, ty) !== -1) return { ok: false, reason: 'Tile occupied' };
    if (!this.economy.canAfford(TOWERS[kind].cost)) return { ok: false, reason: 'Insufficient credits' };
    return { ok: true, reason: '' };
  }

  build(kind: TowerKind, tx: number, ty: number): Structure | null {
    if (!this.canBuild(kind, tx, ty).ok) return null;
    const def = TOWERS[kind];
    this.economy.spend(def.cost);
    const stats = statsAtLevel(kind, 0);
    const s: Structure = {
      id: this.nextId++,
      kind,
      tx,
      ty,
      x: tx + 0.5,
      y: ty + 0.5,
      level: 0,
      stats,
      hp: stats.hp,
      maxHp: stats.hp,
      directive: kind === 'sentinel' ? 'first' : kind === 'longshot' ? 'strongest' : 'first',
      pendingDirective: null,
      cooldown: 0,
      aim: Math.PI,
      targetId: -1,
      decision: { targetId: -1, summary: def.armed ? 'Awaiting contacts.' : `${def.role}.`, intel: 'none', candidates: 0 },
      component: -1,
      uplink: false,
      coreLinked: false,
      networked: false,
      efficiency: 1,
      jammed: false,
      computeOk: true,
      shieldPool: stats.shieldCapacity,
      drones: [],
      damageDealt: 0,
      kills: 0,
      fireFlash: 0,
      hitFlash: 0,
      stun: 0,
    };
    this.structures.set(s.id, s);
    this.grid.setOccupant(tx, ty, s.id);
    this.refreshNetwork(true);
    this.emit({ t: 'built', id: s.id, kind, x: s.x, y: s.y });
    return s;
  }

  upgrade(id: number): boolean {
    const s = this.structures.get(id);
    if (!s) return false;
    const up = TOWERS[s.kind].upgrades[s.level];
    if (!up || !this.economy.spend(up.cost)) return false;
    s.level++;
    const oldMax = s.maxHp;
    s.stats = statsAtLevel(s.kind, s.level);
    s.maxHp = s.stats.hp;
    s.hp = Math.min(s.maxHp, s.hp + (s.maxHp - oldMax));
    this.emit({ t: 'upgraded', id, kind: s.kind, x: s.x, y: s.y });
    this.log(`${TOWERS[s.kind].name} #${id} upgraded: ${up.name}.`, 'good');
    this.refreshNetwork(true);
    return true;
  }

  sell(id: number): number {
    const s = this.structures.get(id);
    if (!s) return 0;
    const value = sellValue(s.kind, s.level);
    this.economy.earn(value);
    this.removeStructure(s);
    this.emit({ t: 'sold', id, kind: s.kind, x: s.x, y: s.y });
    return value;
  }

  /**
   * Orders a directive. Structures outside command reach (no core and no Overwatch in their sector)
   * queue the order and keep executing their last directive until reach is restored.
   */
  setDirective(id: number, d: Directive): 'applied' | 'queued' | 'rejected' {
    const s = this.structures.get(id);
    if (!s || !TOWERS[s.kind].armed) return 'rejected';
    if (s.uplink) {
      s.directive = d;
      s.pendingDirective = null;
      this.refreshCompute();
      this.emit({ t: 'directive', id, directive: d, queued: false });
      return 'applied';
    }
    s.pendingDirective = d;
    this.emit({ t: 'directive', id, directive: d, queued: true });
    this.log(`${TOWERS[s.kind].name} #${id} out of command reach — "${DIRECTIVE_LABELS[d]}" queued.`, 'warn');
    return 'queued';
  }

  /** Commander broadcast: sets the directive on every armed structure in the commander's sector. */
  broadcastDirective(commanderId: number, d: Directive): number {
    const c = this.structures.get(commanderId);
    if (!c || !TOWERS[c.kind].commander) return 0;
    let n = 0;
    for (const s of this.structures.values()) {
      if (s.component === c.component && TOWERS[s.kind].armed) {
        s.directive = d;
        s.pendingDirective = null;
        n++;
      }
    }
    this.refreshCompute();
    this.log(`Overwatch #${commanderId} broadcast "${DIRECTIVE_LABELS[d]}" to ${n} structure${n === 1 ? '' : 's'} in its sector.`, 'info');
    return n;
  }

  /** The next wave may be called early once the current wave (boss included) has fully deployed. */
  canCallEarly(): boolean {
    return this.phase === 'combat' && this.spawnQueue.length === 0 && this.waveIndex + 1 < this.waves.length;
  }

  /**
   * Launches the next wave. In the build phase this starts combat; during combat it calls the next
   * wave early (once the current one has fully deployed) for a credit bonus, while survivors remain.
   */
  launchWave(): boolean {
    if (this.phase === 'combat') {
      if (!this.canCallEarly()) return false;
      const bonus = Math.round(earlyCallBonus(this.waveIndex + 1) * this.diff.rewardMult);
      this.finalizeWave();
      this.economy.earn(bonus);
      this.emit({ t: 'earlyCall', wave: this.waveIndex, bonus });
      this.log(`Next wave called early: +${bonus} bonus credits.`, 'good');
      this.intel = this.buildIntel();
    } else if (this.phase !== 'build') return false;
    const wave = this.waves[this.waveIndex];
    if (!wave) return false;
    this.phase = 'combat';
    this.waveTime = 0;
    this.stats = emptyStats();
    const orders: SpawnOrder[] = [];
    let alt = 0;
    for (const g of wave.groups) {
      const count = Math.max(1, Math.round(g.count * this.diff.countMult));
      for (let i = 0; i < count; i++) {
        const spawn = g.spawn >= 0 ? g.spawn : alt++ % this.map.spawns.length;
        orders.push({ time: g.delay + i * g.interval, enemy: g.enemy, spawn });
      }
    }
    const adapt = this.intel.adaptation;
    this.hubTarget = -1;
    if (adapt) {
      if (adapt.doctrine === 'decapitation') this.hubTarget = computeCriticality(this.netNodes(false)).hubId;
      let k = 0;
      for (const u of adapt.units) {
        for (let i = 0; i < u.count; i++, k++) orders.push({ time: 4 + k * 2.2, enemy: u.enemy, spawn: k % this.map.spawns.length });
      }
      this.emit({ t: 'adapt', report: adapt });
      this.log(`INCURSION ADAPTATION — ${adapt.title}: ${adapt.reason}`, 'alert');
    }
    const boss = BOSSES[wave.boss];
    if (boss) {
      const last = orders.reduce((m, o) => Math.max(m, o.time), 0);
      orders.push({ time: last + 5, enemy: boss.base, spawn: boss.spawn, boss });
    }
    orders.sort((a, b) => a.time - b.time);
    this.spawnQueue = orders;
    this.emit({ t: 'waveStart', wave: this.waveIndex });
    this.log(`Wave ${this.waveIndex + 1} — ${wave.name} inbound.`, 'alert');
    return true;
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ---------------------------------------------------------------- intel

  private buildIntel(): WaveIntel {
    const wave = this.waves[this.waveIndex];
    if (!wave) return { index: this.waveIndex, name: 'Complete', briefing: '', composition: [], adaptation: null, threat: 0, boss: null };
    const comp = new Map<EnemyKind, number>();
    let threat = 0;
    for (const g of wave.groups) {
      const c = Math.max(1, Math.round(g.count * this.diff.countMult));
      comp.set(g.enemy, (comp.get(g.enemy) ?? 0) + c);
      threat += c * ENEMIES[g.enemy].threat;
    }
    const adaptation = planAdaptation({
      history: this.history,
      centralization: computeCriticality(this.netNodes(false)).ratio,
      waveIndex: this.waveIndex,
      strength: this.diff.adaptStrength,
      baseThreat: threat,
    });
    return {
      index: this.waveIndex,
      name: wave.name,
      briefing: wave.briefing,
      composition: [...comp.entries()].map(([enemy, count]) => ({ enemy, count })),
      adaptation,
      threat,
      boss: BOSSES[wave.boss] ?? null,
    };
  }

  /** Single-point-of-failure analysis of the player's network (ignores enemy jamming). */
  criticality(): Criticality {
    return computeCriticality(this.netNodes(false));
  }

  /** Re-evaluates the upcoming wave's adaptation against the current network (build phase only). */
  refreshIntel(): void {
    if (this.phase === 'build') this.intel = this.buildIntel();
  }

  // ---------------------------------------------------------------- network

  private netNodes(withEnemyEffects: boolean): NetNode[] {
    const jammers = withEnemyEffects ? this.enemies.filter((e) => e.alive && e.def.jamRadius > 0 && e.suppressed <= 0) : [];
    const nodes: NetNode[] = [
      {
        id: CORE_ID,
        x: this.core.x,
        y: this.core.y,
        commRange: CORE_STATS.commRange,
        jammed: false,
        supply: CORE_STATS.powerSupply,
        demand: 0,
        isCore: true,
        isCommander: true,
      },
    ];
    for (const s of this.structures.values()) {
      let jammed = false;
      for (const j of jammers) {
        if (Math.hypot(j.x - s.x, j.y - s.y) <= j.def.jamRadius) {
          jammed = true;
          break;
        }
      }
      if (withEnemyEffects) s.jammed = jammed;
      nodes.push({
        id: s.id,
        x: s.x,
        y: s.y,
        commRange: s.stats.commRange,
        jammed,
        supply: s.stats.powerSupply,
        demand: s.stats.power,
        isCore: false,
        isCommander: TOWERS[s.kind].commander,
      });
    }
    return nodes;
  }

  /** Recomputes topology, power, command reach and processing. */
  refreshNetwork(structural = false): void {
    const cutters = this.enemies
      .filter((e) => e.alive && e.def.cutRadius > 0)
      .map((e) => ({ x: e.x, y: e.y, radius: e.def.cutRadius }));
    this.network = computeNetwork(this.netNodes(true), cutters);
    let lost = 0;
    let restored = 0;
    for (const s of this.structures.values()) {
      const cid = this.network.componentOf.get(s.id)!;
      const comp = this.network.components[cid]!;
      s.component = cid;
      s.uplink = comp.hasCore || comp.hasCommander;
      s.coreLinked = comp.hasCore;
      s.networked = comp.nodes.length > 1;
      s.efficiency = comp.efficiency * (s.jammed ? JAM_PENALTY : 1);
      if (s.uplink && s.pendingDirective) {
        s.directive = s.pendingDirective;
        s.pendingDirective = null;
        this.emit({ t: 'directive', id: s.id, directive: s.directive, queued: false });
        this.log(`${TOWERS[s.kind].name} #${s.id} back in command reach — queued directive applied.`, 'good');
      }
      const prev = this.prevUplink.get(s.id);
      if (!structural && prev !== undefined && prev !== s.coreLinked) {
        if (s.coreLinked) restored++;
        else lost++;
      }
      this.prevUplink.set(s.id, s.coreLinked);
    }
    // Moving disruptors can flicker links every tick; report the net change at most every 2 seconds.
    this.uplinkLost += lost;
    this.uplinkRestored += restored;
    if (this.time >= this.uplinkReportAt && (this.uplinkLost || this.uplinkRestored)) {
      const offline = [...this.structures.values()].filter((x) => !x.coreLinked).length;
      // Links that dropped and reconnected within the window net out to a restore, not a fracture.
      const lost = offline > 0 ? this.uplinkLost : 0;
      if (lost) this.log(`Network fracture: ${offline} structure${offline === 1 ? '' : 's'} now off core uplink.`, 'warn');
      else this.log(`Uplink restored${offline ? ` (${offline} still off-core)` : ' across the network'}.`, 'good');
      this.emit({ t: 'uplink', lost, restored: this.uplinkRestored });
      this.uplinkLost = this.uplinkRestored = 0;
      this.uplinkReportAt = this.time + 2;
    }
    this.reportCorePower(structural);
    this.refreshCompute();
    if (structural) this.refreshIntel();
  }

  /** The core sector's power state, as the player sees it in the top bar. */
  corePowerState(): 'brownout' | 'nominal' | 'overcharge' {
    const comp = this.network.components[this.network.componentOf.get(CORE_ID)!];
    if (!comp) return 'nominal';
    return comp.efficiency < 0.999 ? 'brownout' : comp.efficiency > 1.001 ? 'overcharge' : 'nominal';
  }

  /** Announces changes in the core sector's power state (debounced against flickering links). */
  private reportCorePower(immediate: boolean): void {
    const state = this.corePowerState();
    // Player actions report at once; link flicker from disruptors is rate-limited.
    if (state === this.lastPowerState || (!immediate && this.time < this.powerReportAt)) return;
    const comp = this.network.components[this.network.componentOf.get(CORE_ID)!]!;
    const first = this.lastPowerState === null;
    this.lastPowerState = state;
    this.powerReportAt = this.time + 2;
    if (first && state === 'nominal') return;
    const pct = Math.round(comp.efficiency * 100);
    if (state === 'brownout') this.log(`BROWNOUT: core sector ${comp.demand} demand / ${comp.supply} supply. Structures run at ${pct}% speed. Build or upgrade a Reactor.`, 'alert');
    else if (state === 'overcharge') this.log(`Core sector overcharged: ${comp.demand} demand / ${comp.supply} supply. Structures run at ${pct}% speed.`, 'good');
    else this.log('Core sector power nominal.', 'info');
    this.emit({ t: 'power', state, supply: comp.supply, demand: comp.demand });
  }

  private refreshCompute(): void {
    const ow = [...this.structures.values()].filter((s) => s.kind === 'overwatch').map((s) => s.stats.compute);
    this.computeCap = processingCapacity(ow);
    let used = 0;
    for (const s of this.structures.values()) {
      if (ADVANCED_DIRECTIVES.has(s.directive)) {
        used++;
        s.computeOk = used <= this.computeCap;
      } else s.computeOk = true;
    }
    this.computeUsed = used;
  }

  // ---------------------------------------------------------------- step

  step(dt: number = SIM_DT): void {
    if (this.phase === 'victory' || this.phase === 'defeat') return;
    for (const s of this.structures.values()) {
      s.fireFlash = Math.max(0, s.fireFlash - dt);
      s.hitFlash = Math.max(0, s.hitFlash - dt);
      for (const d of s.drones) {
        d.px = d.x;
        d.py = d.y;
      }
    }
    for (const e of this.enemies) {
      e.px = e.x;
      e.py = e.y;
    }
    for (const p of this.projectiles) {
      p.px = p.x;
      p.py = p.y;
    }
    if (this.phase !== 'combat') {
      // Between waves bastions recharge fully and drones dock.
      for (const s of this.structures.values()) {
        s.shieldPool = s.stats.shieldCapacity;
        for (const d of s.drones) this.moveToward(d, s, DRONE_SPEED * dt);
      }
      return;
    }
    this.time += dt;
    this.waveTime += dt;
    this.spawnDue();
    this.spatial.clear();
    for (const e of this.enemies) if (e.alive) this.spatial.insert(e);
    this.refreshNetwork();
    this.updateSensors();
    this.updateEconomy(dt);
    for (const s of this.structures.values()) this.updateStructure(s, dt);
    this.updateProjectiles(dt);
    for (const e of this.enemies) if (e.alive) this.updateEnemy(e, dt);
    this.enemies = this.enemies.filter((e) => e.alive);
    if (this.coreHp <= 0) {
      this.coreHp = 0;
      this.phase = 'defeat';
      this.log('Command core destroyed. The Incursion has breached the line.', 'alert');
      this.emit({ t: 'defeat' });
      return;
    }
    if (this.spawnQueue.length === 0 && this.enemies.length === 0) this.endWave();
  }

  /** Pays out and records the current wave, then advances the wave counter. */
  private finalizeWave(): void {
    const n = this.waveIndex + 1;
    const bonus = Math.round(waveClearBonus(n) * this.diff.rewardMult);
    this.economy.earn(bonus);
    this.economy.supply(waveResupply(n));
    this.history.push(this.stats);
    this.emit({ t: 'waveClear', wave: this.waveIndex, bonus });
    const left = this.enemies.length;
    this.log(
      left > 0
        ? `Wave ${n} bounty paid: +${bonus} credits, munitions resupplied. ${left} hostile${left === 1 ? '' : 's'} still on the field.`
        : `Wave ${n} repelled. +${bonus} credits, munitions resupplied.`,
      'good',
    );
    this.waveIndex++;
  }

  private endWave(): void {
    this.finalizeWave();
    for (const p of this.projectiles) p.active = false;
    if (this.waveIndex >= this.waves.length) {
      this.phase = 'victory';
      this.emit({ t: 'victory' });
      this.log('The Incursion is broken. Meridian holds.', 'good');
      return;
    }
    this.phase = 'build';
    this.intel = this.buildIntel();
  }

  private spawnDue(): void {
    while (this.spawnQueue.length && this.spawnQueue[0]!.time <= this.waveTime) {
      const o = this.spawnQueue.shift()!;
      if (o.boss) this.spawnBoss(o.boss);
      else this.spawnEnemy(o.enemy, o.spawn);
    }
  }

  /** Spawns a wave boss: a modified chassis of its base archetype with boss abilities. */
  spawnBoss(b: BossDef): Enemy {
    const base = ENEMIES[b.base];
    const def: EnemyDef = {
      ...base,
      name: b.name,
      archetype: 'Boss',
      description: b.description,
      hp: base.hp * b.hpMult,
      shield: base.shield + b.shieldBonus,
      shieldRegen: Math.max(base.shieldRegen, b.shieldBonus > 0 ? 20 : 0),
      armor: base.armor + b.armorBonus,
      speed: base.speed * b.speedMult,
      reward: b.reward,
      leak: b.leak,
      radius: base.radius * b.scale,
      color: b.color,
      jamRadius: b.jamRadius ?? base.jamRadius,
      cutRadius: b.cutRadius ?? base.cutRadius,
      siegeRange: b.siege?.range ?? base.siegeRange,
      siegeDamage: b.siege?.damage ?? base.siegeDamage,
      siegeInterval: b.siege?.interval ?? base.siegeInterval,
      spawnKind: b.summon?.kind ?? base.spawnKind,
      spawnCount: b.summon?.count ?? base.spawnCount,
      spawnInterval: b.summon?.interval ?? base.spawnInterval,
    };
    const e = this.spawnEnemy(b.base, b.spawn, undefined, def);
    e.boss = b;
    e.scale = b.scale;
    e.name = b.name;
    this.emit({ t: 'bossSpawn', name: b.name, title: b.title });
    this.log(`BOSS DETECTED: ${b.name}, ${b.title}. ${b.description}`, 'alert');
    return e;
  }

  spawnEnemy(kind: EnemyKind, spawn: number, at?: Enemy, override?: EnemyDef): Enemy {
    const def = override ?? ENEMIES[kind];
    const hp = def.hp * this.diff.hpMult * (1 + this.waveIndex * 0.035);
    const shield = def.shield * this.diff.hpMult;
    let path: Vec2[];
    let suffix: number[];
    let pathIndex = 0;
    let x: number;
    let y: number;
    if (def.flying) {
      const road = this.roadPaths[spawn % this.roadPaths.length]!.points;
      const start = at ? { x: at.x + this.rng.range(-0.5, 0.5), y: at.y + this.rng.range(-0.5, 0.5) } : { x: road[0]!.x, y: road[0]!.y + this.rng.range(-1.5, 1.5) };
      path = [start, { ...this.core }];
      suffix = suffixLengths(path);
      x = start.x;
      y = start.y;
    } else if (at) {
      path = at.path;
      suffix = at.suffix;
      pathIndex = at.pathIndex;
      x = at.x + this.rng.range(-0.3, 0.3);
      y = at.y + this.rng.range(-0.3, 0.3);
    } else {
      const road = this.roadPaths[spawn % this.roadPaths.length]!;
      path = road.points;
      suffix = road.suffix;
      x = path[0]!.x;
      y = path[0]!.y;
    }
    const e: Enemy = {
      id: this.nextEnemyId++,
      kind,
      def,
      name: def.name,
      x,
      y,
      px: x,
      py: y,
      heading: 0,
      hp,
      maxHp: hp,
      shield,
      maxShield: shield,
      flying: def.flying,
      path,
      suffix,
      pathIndex,
      remaining: suffix[pathIndex] ?? 0,
      slowTimer: 0,
      slowAmount: 0,
      shieldDelay: 0,
      siegeCd: def.siegeInterval * 0.5,
      spawnCd: def.spawnInterval,
      revealTimer: 0,
      revealed: !def.cloaked,
      suppressed: 0,
      markComp: -1,
      markBonus: 0,
      incoming: 0,
      mode: 'road',
      attackTarget: -1,
      attacking: false,
      attackTimer: 0,
      replanCd: 2,
      structureDist: Infinity,
      alive: true,
      phase: this.rng.next() * Math.PI * 2,
      boss: null,
      scale: 1,
      hasteTimer: 0,
      hasteCd: 3,
      empCd: 4,
      cloakTimer: 0,
      cloakCd: 3,
    };
    this.enemies.push(e);
    this.emit({ t: 'spawn', enemy: kind, x, y });
    return e;
  }

  // ---------------------------------------------------------------- sensors & economy

  private updateSensors(): void {
    this.knowledge.clear();
    for (const e of this.enemies) {
      e.markComp = -1;
      e.markBonus = 0;
      e.revealTimer = Math.max(0, e.revealTimer - SIM_DT);
      e.revealed = !this.isCloaked(e) || e.revealTimer > 0;
    }
    // Detectors reveal cloaked units globally (visibility), but only share the contact inside their sector.
    const sensors: { comp: number; x: number; y: number; r: number; detect: boolean; analyze: number }[] = [];
    const coreComp = this.network.componentOf.get(CORE_ID)!;
    sensors.push({ comp: coreComp, x: this.core.x, y: this.core.y, r: CORE_STATS.sensorRange, detect: false, analyze: 0 });
    for (const s of this.structures.values()) {
      if (s.stats.sensorRange <= 0) continue;
      sensors.push({
        comp: s.component,
        x: s.x,
        y: s.y,
        r: s.stats.sensorRange,
        detect: TOWERS[s.kind].detectsCloaked,
        analyze: s.stats.analyze,
      });
    }
    for (const sn of sensors) {
      if (!sn.detect) continue;
      this.scratch.length = 0;
      for (const e of this.spatial.query(sn.x, sn.y, sn.r, this.scratch)) {
        if (this.isCloaked(e)) {
          e.revealed = true;
          e.revealTimer = Math.max(e.revealTimer, 0.5);
        }
      }
    }
    for (const sn of sensors) {
      let set = this.knowledge.get(sn.comp);
      if (!set) this.knowledge.set(sn.comp, (set = new Set()));
      this.scratch.length = 0;
      for (const e of this.spatial.query(sn.x, sn.y, sn.r, this.scratch)) {
        if (!e.revealed) continue;
        set.add(e.id);
        if (sn.analyze > e.markBonus) {
          e.markBonus = sn.analyze;
          e.markComp = sn.comp;
        }
      }
    }
  }

  private updateEconomy(dt: number): void {
    this.economy.supply(CORE_STATS.munitionsIncome * dt);
    for (const s of this.structures.values()) {
      if (s.kind !== 'fabricator' || !s.coreLinked) continue;
      this.economy.earn(s.stats.income * s.efficiency * dt);
      this.economy.supply(s.stats.munitionsIncome * s.efficiency * dt);
    }
  }

  isCloaked(e: Enemy): boolean {
    return e.def.cloaked || e.cloakTimer > 0;
  }

  /** Whether structure s knows about enemy e (own sensors, or shared by its sector). */
  knows(s: Structure, e: Enemy): boolean {
    if (!e.revealed) return false;
    return this.knowledge.get(s.component)?.has(e.id) ?? false;
  }

  // ---------------------------------------------------------------- structures

  private candidates(s: Structure, cx: number, cy: number, range: number): Enemy[] {
    const def = TOWERS[s.kind];
    const out: Enemy[] = [];
    this.scratch.length = 0;
    for (const e of this.spatial.query(cx, cy, range, this.scratch)) {
      if (!e.alive) continue;
      if (e.flying ? !def.hitsAir : !def.hitsGround) continue;
      if (!this.knows(s, e)) continue;
      out.push(e);
    }
    return out;
  }

  private ctx(s: Structure): TargetContext {
    return {
      directive: s.directive,
      damage: s.stats.damage,
      networked: s.networked,
      computeOk: s.computeOk,
      reserved: this.reservedView,
    };
  }

  private reservedView: Map<number, number> = new Map();

  private decide(s: Structure, cands: Enemy[]): Enemy | null {
    this.reservedView.clear();
    if (s.directive === 'coordinate') for (const e of cands) this.reservedView.set(e.id, e.incoming);
    const d = selectTarget(cands, this.ctx(s));
    const t = d.target;
    let intel: 'local' | 'network' | 'none' = 'none';
    let summary = d.summary;
    if (t) {
      const local = Math.hypot(t.x - s.x, t.y - s.y) <= s.stats.sensorRange;
      intel = local ? 'local' : 'network';
      summary += local ? ' Contact from local sensors.' : ' Contact supplied by sector network.';
      if (t.markComp === s.component && t.markBonus > 0) summary += ` Marked by Overwatch (+${Math.round(t.markBonus * 100)}% damage).`;
    }
    if (!s.uplink) summary += ' [Autonomous: no command reach]';
    s.decision = { targetId: t ? t.id : -1, summary, intel, candidates: cands.length };
    return t;
  }

  private updateStructure(s: Structure, dt: number): void {
    const def = TOWERS[s.kind];
    if (s.stun > 0) {
      s.stun = Math.max(0, s.stun - dt);
      s.decision = { targetId: -1, summary: `EMP STRIKE \u2014 systems rebooting (${s.stun.toFixed(1)}s).`, intel: 'none', candidates: 0 };
      s.targetId = -1;
      for (const d of s.drones) this.moveToward(d, s, DRONE_SPEED * dt);
      return;
    }
    if (s.kind === 'bastion') {
      s.shieldPool = Math.min(s.stats.shieldCapacity, s.shieldPool + s.stats.shieldRegen * s.efficiency * dt);
      return;
    }
    if (s.kind === 'hive') return this.updateHive(s, dt);
    if (!def.armed) return;
    const rate = s.efficiency * (s.directive === 'conserve' ? CONSERVE_RATE : 1);
    s.cooldown -= dt * rate;
    if (s.cooldown > 0) {
      // Keep tracking the current target between shots.
      const cur = this.enemies.find((e) => e.id === s.targetId && e.alive);
      if (cur) s.aim = Math.atan2(cur.y - s.y, cur.x - s.x);
      return;
    }
    const cands = this.candidates(s, s.x, s.y, s.stats.weaponRange);
    if (s.kind === 'blackout') {
      if (cands.length === 0) {
        s.decision = { targetId: -1, summary: 'No contacts in pulse radius.', intel: 'none', candidates: 0 };
        return;
      }
      this.pulse(s);
      s.cooldown = s.stats.fireInterval;
      s.decision = {
        targetId: -1,
        summary: `Pulsed ${cands.length} contact${cands.length > 1 ? 's' : ''}: stripped up to ${s.stats.shieldStrip} shield, slowed ${Math.round(s.stats.slow * 100)}%, suppressed jammers.`,
        intel: 'local',
        candidates: cands.length,
      };
      return;
    }
    const target = this.decide(s, cands);
    if (!target) {
      s.targetId = -1;
      return;
    }
    const ammo = s.stats.ammoPerShot * (s.directive === 'conserve' ? 0.5 : 1);
    if (!this.economy.draw(ammo)) {
      s.decision = { ...s.decision, summary: 'MUNITIONS DEPLETED — holding fire. Build Fabricators or wait for resupply.' };
      s.cooldown = 0.5;
      return;
    }
    s.targetId = target.id;
    s.aim = Math.atan2(target.y - s.y, target.x - s.x);
    s.cooldown = s.stats.fireInterval;
    s.fireFlash = 0.08;
    if (s.kind === 'longshot') {
      const dist = Math.hypot(target.x - s.x, target.y - s.y);
      // Lead the target along its heading.
      const flight = 0.35 + dist / 10;
      const v = this.enemySpeed(target);
      const tx = target.x + Math.cos(target.heading) * v * flight * 0.8;
      const ty = target.y + Math.sin(target.heading) * v * flight * 0.8;
      this.fire('shell', s, tx, ty, target.id, flight, s.stats.damage, def.damageType);
    } else {
      this.fire('bullet', s, target.x, target.y, target.id, 0, s.stats.damage, def.damageType);
    }
    target.incoming += s.stats.damage;
    this.emit({ t: 'shot', source: s.kind, x: s.x, y: s.y, tx: target.x, ty: target.y });
  }

  private pulse(s: Structure): void {
    this.emit({ t: 'pulse', x: s.x, y: s.y, radius: s.stats.weaponRange });
    this.scratch.length = 0;
    const hit = this.spatial.query(s.x, s.y, s.stats.weaponRange, this.scratch).slice();
    for (const e of hit) {
      if (!e.alive) continue;
      if (this.isCloaked(e)) {
        e.revealTimer = 2;
        e.revealed = true;
      }
      const stripped = Math.min(e.shield, s.stats.shieldStrip);
      e.shield -= stripped;
      if (stripped > 0) e.shieldDelay = 2.5;
      this.stats.shieldStripped += stripped;
      if (s.stats.slow > e.slowAmount || e.slowTimer <= 0) e.slowAmount = s.stats.slow;
      e.slowTimer = Math.max(e.slowTimer, s.stats.slowDuration);
      if (e.def.jamRadius > 0) e.suppressed = 2.5;
      if (s.stats.damage > 0) this.damageEnemy(e, s.stats.damage, 'energy', 0, s);
    }
  }

  private updateHive(s: Structure, dt: number): void {
    while (s.drones.length < s.stats.drones) {
      s.drones.push({ x: s.x, y: s.y, px: s.x, py: s.y, targetId: -1, cd: 0, heading: 0, attacking: false });
    }
    const leash = s.networked ? s.stats.leash : s.stats.sensorRange;
    const cands = this.candidates(s, s.x, s.y, leash);
    const claimed = new Set<number>();
    let reported = false;
    for (const d of s.drones) {
      let target = d.targetId >= 0 ? cands.find((e) => e.id === d.targetId) ?? null : null;
      if (!target) {
        const open = cands.filter((e) => !claimed.has(e.id));
        target = this.decide(s, open.length ? open : cands);
        reported = true;
        d.targetId = target ? target.id : -1;
      }
      d.attacking = false;
      if (!target) {
        this.moveToward(d, s, DRONE_SPEED * dt);
        continue;
      }
      claimed.add(target.id);
      const dist = Math.hypot(target.x - d.x, target.y - d.y);
      if (dist > 0.55) {
        this.moveToward(d, target, DRONE_SPEED * dt);
      } else {
        d.attacking = true;
        d.cd -= dt * s.efficiency * (s.directive === 'conserve' ? CONSERVE_RATE : 1);
        if (d.cd <= 0) {
          const ammo = s.stats.ammoPerShot * (s.directive === 'conserve' ? 0.5 : 1);
          if (this.economy.draw(ammo)) {
            d.cd = s.stats.fireInterval;
            this.damageEnemy(target, s.stats.damage, 'energy', 0, s);
            this.emit({ t: 'impact', kind: 'drone', x: target.x, y: target.y, radius: 0.2 });
          } else d.cd = 0.5;
        }
      }
    }
    if (!reported && s.drones[0] && s.drones[0].targetId >= 0) {
      s.decision = { ...s.decision, targetId: s.drones[0].targetId };
    }
    if (!s.networked && !s.decision.summary.includes('leash limited')) {
      s.decision = { ...s.decision, summary: `${s.decision.summary} (Drone leash limited to ${leash} tiles: no network intel.)` };
    }
    const first = s.drones.find((d) => d.targetId >= 0);
    s.targetId = first ? first.targetId : -1;
    if (first) s.aim = Math.atan2(first.y - s.y, first.x - s.x);
  }

  private moveToward(o: { x: number; y: number; heading?: number }, t: Vec2, step: number): void {
    const dx = t.x - o.x;
    const dy = t.y - o.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) return;
    if ('heading' in o) o.heading = Math.atan2(dy, dx);
    if (d <= step) {
      o.x = t.x;
      o.y = t.y;
    } else {
      o.x += (dx / d) * step;
      o.y += (dy / d) * step;
    }
  }

  // ---------------------------------------------------------------- projectiles & damage

  private fire(
    kind: Projectile['kind'],
    src: { x: number; y: number; id: number },
    tx: number,
    ty: number,
    targetId: number,
    duration: number,
    damage: number,
    dtype: DamageType,
  ): void {
    const p = this.freeProjectiles.pop() ?? ({} as Projectile);
    const s = this.structures.get(src.id);
    p.active = true;
    p.kind = kind;
    p.x = p.sx = p.px = src.x;
    p.y = p.sy = p.py = src.y;
    p.tx = tx;
    p.ty = ty;
    p.targetId = targetId;
    p.speed = kind === 'bullet' ? 16 : 9;
    p.damage = damage;
    p.dtype = dtype;
    p.splash = kind === 'shell' && s ? s.stats.splash : 0;
    p.pierce = kind !== 'siege' && s ? s.stats.armorPierce : 0;
    p.sourceId = kind === 'siege' ? -1 : src.id;
    p.t = 0;
    p.duration = duration;
    this.projectiles.push(p);
  }

  private updateProjectiles(dt: number): void {
    for (const p of this.projectiles) {
      if (!p.active) continue;
      p.t += dt;
      if (p.kind === 'shell') {
        const k = Math.min(1, p.t / p.duration);
        p.x = p.sx + (p.tx - p.sx) * k;
        p.y = p.sy + (p.ty - p.sy) * k;
        if (k >= 1) {
          p.active = false;
          this.explode(p);
        }
        continue;
      }
      if (p.kind === 'siege') {
        const k = Math.min(1, p.t / p.duration);
        p.x = p.sx + (p.tx - p.sx) * k;
        p.y = p.sy + (p.ty - p.sy) * k;
        if (k >= 1) {
          p.active = false;
          const s = this.structures.get(p.targetId);
          this.emit({ t: 'impact', kind: 'siege', x: p.tx, y: p.ty, radius: 0.6 });
          if (s) this.damageStructure(s, p.damage);
        }
        continue;
      }
      const e = this.enemies.find((en) => en.id === p.targetId && en.alive);
      if (!e) {
        p.active = false;
        continue;
      }
      p.tx = e.x;
      p.ty = e.y;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      const step = p.speed * dt;
      if (d <= step + e.def.radius * 0.5) {
        p.active = false;
        e.incoming = Math.max(0, e.incoming - p.damage);
        const src = this.structures.get(p.sourceId);
        this.damageEnemy(e, p.damage, p.dtype, p.pierce, src);
        this.emit({ t: 'impact', kind: 'bullet', x: e.x, y: e.y, radius: 0.15 });
      } else {
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
      }
    }
    const live: Projectile[] = [];
    for (const p of this.projectiles) {
      if (p.active) live.push(p);
      else this.freeProjectiles.push(p);
    }
    this.projectiles = live;
  }

  private explode(p: Projectile): void {
    this.emit({ t: 'impact', kind: 'shell', x: p.tx, y: p.ty, radius: p.splash });
    const src = this.structures.get(p.sourceId);
    const primary = this.enemies.find((e) => e.id === p.targetId);
    if (primary) primary.incoming = Math.max(0, primary.incoming - p.damage);
    this.scratch.length = 0;
    const hit = this.spatial.query(p.tx, p.ty, p.splash + 0.4, this.scratch).slice();
    for (const e of hit) {
      if (!e.alive || e.flying) continue;
      const d = Math.hypot(e.x - p.tx, e.y - p.ty);
      const falloff = d <= 0.4 ? 1 : Math.max(0.5, 1 - (d - 0.4) / (p.splash * 2));
      this.damageEnemy(e, p.damage * falloff, p.dtype, p.pierce, src);
    }
  }

  /** Applies damage through shields and armor. Returns damage actually dealt. */
  damageEnemy(e: Enemy, raw: number, dtype: DamageType, pierce: number, src?: Structure): number {
    if (!e.alive) return 0;
    if (src && e.markComp === src.component && e.markBonus > 0) raw *= 1 + e.markBonus;
    let dealt = 0;
    if (e.shield > 0) {
      const absorbed = Math.min(e.shield, raw);
      e.shield -= absorbed;
      this.stats.shieldEncountered += absorbed;
      dealt += absorbed;
      raw -= absorbed;
      e.shieldDelay = 2.5;
    }
    if (raw > 0) {
      const armor = Math.max(0, (dtype === 'energy' ? e.def.armor * 0.5 : e.def.armor) - pierce);
      const dmg = Math.max(raw * 0.15, raw - armor);
      const applied = Math.min(dmg, e.hp);
      this.stats.overkill += dmg - applied;
      e.hp -= dmg;
      dealt += applied;
    }
    this.stats.damageByType[dtype] += dealt;
    if (src) {
      this.stats.damageByTower[src.kind] = (this.stats.damageByTower[src.kind] ?? 0) + dealt;
      src.damageDealt += dealt;
    }
    if (e.flying) this.stats.airDamage += dealt;
    if (e.hp <= 0) {
      e.alive = false;
      const reward = Math.round(e.def.reward * this.diff.rewardMult);
      this.economy.earn(reward);
      this.stats.kills++;
      this.totalKills++;
      if (src) src.kills++;
      this.emit({ t: 'kill', enemy: e.kind, x: e.x, y: e.y, reward, boss: !!e.boss });
      if (e.boss) this.log(`BOSS DESTROYED: ${e.boss.name}. +${reward} credits.`, 'good');
    }
    return dealt;
  }

  /** Damage to a structure is absorbed by any covering Bastion shield first. */
  damageStructure(s: Structure, dmg: number): void {
    for (const b of this.structures.values()) {
      if (dmg <= 0) break;
      if (b.kind !== 'bastion' || b.shieldPool <= 0) continue;
      if (Math.hypot(b.x - s.x, b.y - s.y) > b.stats.shieldRadius) continue;
      const a = Math.min(b.shieldPool, dmg);
      b.shieldPool -= a;
      dmg -= a;
      this.emit({ t: 'shieldHit', x: s.x, y: s.y });
    }
    if (dmg <= 0) return;
    s.hp -= dmg;
    s.hitFlash = 0.2;
    if (s.hp <= 0) {
      this.removeStructure(s);
      this.emit({ t: 'destroyed', id: s.id, kind: s.kind, x: s.x, y: s.y });
      this.log(`${TOWERS[s.kind].name} #${s.id} destroyed!`, 'alert');
    }
  }

  private removeStructure(s: Structure): void {
    this.structures.delete(s.id);
    this.prevUplink.delete(s.id);
    this.grid.setOccupant(s.tx, s.ty, -1);
    this.refreshNetwork(true);
  }

  // ---------------------------------------------------------------- enemies

  enemySpeed(e: Enemy): number {
    const haste = e.hasteTimer > 0 && e.boss?.haste ? e.boss.haste.mult : 1;
    return e.def.speed * haste * (e.slowTimer > 0 ? 1 - e.slowAmount : 1);
  }

  /** Boss abilities: regeneration, haste, EMP, shield aura and phase cloak. */
  private updateBoss(e: Enemy, b: BossDef, dt: number): void {
    if (b.regen) e.hp = Math.min(e.maxHp, e.hp + b.regen * this.diff.hpMult * dt);
    if (b.haste) {
      e.hasteTimer = Math.max(0, e.hasteTimer - dt);
      if ((e.hasteCd -= dt) <= 0) {
        e.hasteCd = b.haste.interval;
        e.hasteTimer = b.haste.duration;
      }
    }
    if (b.cloak) {
      e.cloakTimer = Math.max(0, e.cloakTimer - dt);
      if ((e.cloakCd -= dt) <= 0) {
        e.cloakCd = b.cloak.interval;
        e.cloakTimer = b.cloak.duration;
      }
    }
    if (b.emp && (e.empCd -= dt) <= 0) {
      e.empCd = b.emp.interval;
      let hit = 0;
      for (const s of this.structures.values()) {
        if (Math.hypot(s.x - e.x, s.y - e.y) <= b.emp.radius) {
          s.stun = Math.max(s.stun, b.emp.duration);
          hit++;
        }
      }
      this.emit({ t: 'emp', x: e.x, y: e.y, radius: b.emp.radius });
      if (hit) this.log(`${b.name} EMP: ${hit} structure${hit > 1 ? 's' : ''} offline for ${b.emp.duration}s.`, 'warn');
    }
    if (b.shieldAura) {
      const a = b.shieldAura;
      this.scratch.length = 0;
      for (const o of this.spatial.query(e.x, e.y, a.radius, this.scratch)) {
        if (o === e || !o.alive) continue;
        const cap = Math.max(o.maxShield, a.cap);
        if (o.shield < cap) o.shield = Math.min(cap, o.shield + a.rate * dt);
      }
    }
  }

  private nearestStructure(e: Enemy, maxRange: number, prefer?: (s: Structure) => number): Structure | null {
    let best: Structure | null = null;
    let bestScore = Infinity;
    for (const s of this.structures.values()) {
      const d = Math.hypot(s.x - e.x, s.y - e.y);
      if (d > maxRange) continue;
      const score = d + (prefer ? prefer(s) : 0);
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  private updateEnemy(e: Enemy, dt: number): void {
    e.slowTimer = Math.max(0, e.slowTimer - dt);
    e.suppressed = Math.max(0, e.suppressed - dt);
    e.attackTimer = Math.max(0, e.attackTimer - dt);
    e.shieldDelay = Math.max(0, e.shieldDelay - dt);
    if (e.boss) this.updateBoss(e, e.boss, dt);
    if (e.shieldDelay <= 0 && e.shield < e.maxShield) e.shield = Math.min(e.maxShield, e.shield + e.def.shieldRegen * dt);
    let nearest = Infinity;
    for (const s of this.structures.values()) nearest = Math.min(nearest, Math.hypot(s.x - e.x, s.y - e.y));
    e.structureDist = nearest;

    // Siege bombardment.
    if (e.def.siegeRange > 0) {
      e.siegeCd -= dt;
      if (e.siegeCd <= 0) {
        const t = this.nearestStructure(e, e.def.siegeRange);
        if (t) {
          const dist = Math.hypot(t.x - e.x, t.y - e.y);
          this.fire('siege', { x: e.x, y: e.y, id: -1 }, t.x, t.y, t.id, 0.4 + dist / 8, e.def.siegeDamage * this.diff.hpMult, 'explosive');
          this.emit({ t: 'shot', source: 'siege', x: e.x, y: e.y, tx: t.x, ty: t.y });
          e.attackTimer = 1.5;
          e.siegeCd = e.def.siegeInterval;
        } else e.siegeCd = 0.5;
      }
    }
    // Boss reinforcements.
    if (e.def.spawnKind && e.def.spawnCount > 0) {
      e.spawnCd -= dt;
      if (e.spawnCd <= 0) {
        e.spawnCd = e.def.spawnInterval;
        for (let i = 0; i < e.def.spawnCount; i++) this.spawnEnemy(e.def.spawnKind, 0, e);
      }
    }
    if (e.def.meleeDps > 0) this.updateInfiltrator(e, dt);
    e.attacking = e.attackTimer > 0 || e.mode === 'attack';
    if (e.mode === 'attack') return;

    // Path following.
    let step = this.enemySpeed(e) * dt;
    while (step > 0 && e.pathIndex < e.path.length - 1) {
      const next = e.path[e.pathIndex + 1]!;
      const dx = next.x - e.x;
      const dy = next.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-6) e.heading = Math.atan2(dy, dx);
      if (d <= step) {
        e.x = next.x;
        e.y = next.y;
        e.pathIndex++;
        step -= d;
      } else {
        e.x += (dx / d) * step;
        e.y += (dy / d) * step;
        step = 0;
      }
    }
    const next = e.path[e.pathIndex + 1];
    e.remaining = next ? Math.hypot(next.x - e.x, next.y - e.y) + e.suffix[e.pathIndex + 1]! : 0;
    if (e.pathIndex >= e.path.length - 1) {
      if (e.mode === 'hunt') {
        e.mode = 'attack';
        return;
      }
      this.leak(e);
    }
  }

  /** Ghost behaviour: leave the road to sabotage high-value network nodes, then push for the core. */
  private updateInfiltrator(e: Enemy, dt: number): void {
    const target = e.attackTarget >= 0 ? this.structures.get(e.attackTarget) : undefined;
    if (e.mode === 'attack') {
      if (!target) {
        e.attackTarget = -1;
        this.replanInfiltrator(e, true);
        return;
      }
      e.heading = Math.atan2(target.y - e.y, target.x - e.x);
      this.damageStructure(target, e.def.meleeDps * dt);
      return;
    }
    if (e.mode === 'hunt' && !target) {
      e.attackTarget = -1;
      this.replanInfiltrator(e, true);
      return;
    }
    if (e.mode !== 'road') return;
    e.replanCd -= dt;
    if (e.replanCd > 0) return;
    e.replanCd = 1;
    this.replanInfiltrator(e, false);
  }

  private replanInfiltrator(e: Enemy, mustMove: boolean): void {
    const priority = (s: Structure) =>
      s.id === this.hubTarget ? -8 : s.kind === 'overwatch' ? -4 : s.kind === 'reactor' ? -3 : s.kind === 'fabricator' ? -2 : 0;
    const hub = this.hubTarget >= 0 ? this.structures.get(this.hubTarget) : undefined;
    const range = hub ? 9 : 5;
    const t = this.nearestStructure(e, range, priority);
    const from = { x: Math.max(0, Math.min(this.grid.width - 1, Math.floor(e.x))), y: Math.max(0, Math.min(this.grid.height - 1, Math.floor(e.y))) };
    const open = (x: number, y: number) => this.grid.isOpen(x, y);
    if (t) {
      const tiles = astar(this.grid.width, this.grid.height, open, from, { x: t.tx, y: t.ty }, true);
      if (tiles && tiles.length > 1) {
        this.setPath(e, tiles);
        // Stop adjacent to the target rather than on top of it.
        e.path[e.path.length - 1] = { x: (e.path[e.path.length - 2]!.x + t.x) / 2, y: (e.path[e.path.length - 2]!.y + t.y) / 2 };
        e.suffix = suffixLengths(e.path);
        e.attackTarget = t.id;
        e.mode = 'hunt';
        return;
      }
      if (tiles) {
        e.attackTarget = t.id;
        e.mode = 'attack';
        return;
      }
    }
    if (mustMove) {
      const tiles = astar(this.grid.width, this.grid.height, open, from, this.map.core, true);
      if (tiles) this.setPath(e, tiles);
      e.mode = 'return';
    }
  }

  private setPath(e: Enemy, tiles: Vec2[]): void {
    const pts = toWaypoints(tiles);
    pts[0] = { x: e.x, y: e.y };
    e.path = pts;
    e.suffix = suffixLengths(pts);
    e.pathIndex = 0;
  }

  private leak(e: Enemy): void {
    e.alive = false;
    const dmg = e.def.leak;
    this.coreHp -= dmg;
    this.stats.leaks++;
    this.totalLeaks++;
    this.emit({ t: 'leak', enemy: e.kind, damage: dmg });
    this.log(`${e.name} breached the core (-${dmg} integrity).`, 'alert');
  }

  // ---------------------------------------------------------------- util

  emit(ev: GameEvent): void {
    this.events.push(ev);
  }

  log(text: string, level: 'info' | 'warn' | 'alert' | 'good' = 'info'): void {
    this.events.push({ t: 'log', text, level });
  }

  enemyById(id: number): Enemy | undefined {
    return this.enemies.find((e) => e.id === id);
  }

  /** Nodes a hypothetical structure at (tx,ty) would link to (for build previews). */
  previewLinks(kind: TowerKind, tx: number, ty: number): Vec2[] {
    const r = TOWERS[kind].base.commRange;
    const x = tx + 0.5;
    const y = ty + 0.5;
    const out: Vec2[] = [];
    if (Math.hypot(this.core.x - x, this.core.y - y) <= Math.max(r, CORE_STATS.commRange)) out.push(this.core);
    for (const s of this.structures.values()) {
      if (Math.hypot(s.x - x, s.y - y) <= Math.max(r, s.stats.commRange)) out.push({ x: s.x, y: s.y });
    }
    return out;
  }
}
