import { DIFFICULTIES } from '../data/difficulty';
import { ENEMIES } from '../data/enemies';
import { CORE_STATS, TOWERS, TOWER_ORDER } from '../data/towers';
import type { Settings, Progress } from '../persistence/storage';
import type { GameEvent, Structure } from '../sim/entities';
import { sellValue } from '../sim/economy';
import { powerEfficiency } from '../sim/network';
import { ADVANCED_DIRECTIVES, DIRECTIVE_HELP, DIRECTIVE_LABELS } from '../sim/targeting';
import type { Difficulty, Directive, TowerKind } from '../sim/types';
import { CORE_ID, earlyCallBonus, type World } from '../sim/world';

export interface UiActions {
  selectBuild(kind: TowerKind | null): void;
  launchWave(): void;
  setSpeed(speed: number): void;
  togglePause(): void;
  upgrade(id: number): void;
  sell(id: number): void;
  setDirective(id: number, d: Directive): void;
  broadcast(id: number, d: Directive): void;
  select(id: number): void;
  focus(x: number, y: number): void;
  newGame(d: Difficulty, tutorial: boolean): void;
  applySettings(s: Settings): void;
  toggleNetwork(): void;
  togglePaths(): void;
  resume(): void;
  quitToMenu(): void;
  uiClick(): void;
}

export interface HudView {
  buildKind: TowerKind | null;
  selectedId: number;
  speed: number;
  paused: boolean;
  showNetwork: boolean;
  showPaths: boolean;
  cameraFootprint: { x: number; y: number }[];
}

const DIRECTIVES: Directive[] = ['first', 'strongest', 'weakest', 'air', 'protect', 'coordinate', 'conserve'];
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** DOM-based tactical command interface. Reads the world; issues commands only through UiActions. */
export class Hud {
  private world!: World;
  private el: Record<string, HTMLElement> = {};
  private res: Record<string, HTMLElement> = {};
  private cards = new Map<TowerKind, HTMLButtonElement>();
  private logEl!: HTMLElement;
  private mini!: HTMLCanvasElement;
  private net!: HTMLCanvasElement;
  private inspectKey = '';
  private intelKey = '';
  private slow = 0;
  private bannerTimer = 0;
  private toastTimer = 0;
  private critText = '';
  private critHub = -1;
  private critDeps = new Map<number, number>();

  constructor(
    private root: HTMLElement,
    private actions: UiActions,
    private settings: Settings,
    private progress: Progress,
  ) {
    this.buildTopbar();
    this.buildBuildMenu();
    this.buildIntel();
    this.buildInspect();
    this.buildNetwork();
    this.buildMinimap();
    this.buildLog();
    const banner = h('div', '', '<div class="big"></div><div class="small"></div>');
    banner.id = 'banner';
    banner.style.opacity = '0';
    root.appendChild(banner);
    this.el.banner = banner;
    const toast = h('div');
    toast.id = 'toast';
    toast.style.opacity = '0';
    root.appendChild(toast);
    this.el.toast = toast;
    const tip = h('div', 'hidden');
    tip.id = 'tooltip';
    root.appendChild(tip);
    this.el.tooltip = tip;
    this.setGameUiVisible(false);
  }

  bind(world: World): void {
    this.world = world;
    this.logEl.innerHTML = '';
    this.inspectKey = '';
    this.intelKey = '';
    this.critText = '';
  }

  setGameUiVisible(v: boolean): void {
    for (const k of ['topbar', 'build', 'intel', 'inspect', 'netpanel', 'minimap', 'log']) this.el[k]!.classList.toggle('hidden', !v);
  }

  // ------------------------------------------------------------------ construction

  private panel(id: string, title: string): HTMLElement {
    const p = h('div', 'panel');
    p.id = id;
    if (title) p.appendChild(h('h3', '', title));
    this.root.appendChild(p);
    this.el[id] = p;
    return p;
  }

  private buildTopbar(): void {
    const p = this.panel('topbar', '');
    p.appendChild(h('div', 'brand', 'BREACHLINE<span>AUTONOMOUS DEFENSE</span>'));
    const res = (key: string, label: string, bar = false) => {
      const r = h('div', 'res', `<label>${label}</label><b>0</b>${bar ? '<div class="bar"><i></i></div>' : ''}`);
      p.appendChild(r);
      this.res[key] = r;
      return r;
    };
    res('wave', 'Wave');
    res('credits', 'Credits');
    res('munitions', 'Munitions');
    res('power', 'Core Power', true);
    res('compute', 'Processing');
    res('core', 'Core Integrity', true);
    res('phase', 'Status');
    p.appendChild(h('div', 'spacer'));
    const speed = h('div', 'speed');
    const pause = h('button', 'btn', '&#10074;&#10074;');
    pause.title = 'Pause (Space)';
    pause.onclick = () => this.actions.togglePause();
    speed.appendChild(pause);
    this.el.pause = pause;
    for (const s of [1, 2, 3]) {
      const b = h('button', 'btn', `${s}&times;`);
      b.dataset.speed = String(s);
      b.title = `Game speed ${s}x ( [ / ] )`;
      b.onclick = () => this.actions.setSpeed(s);
      speed.appendChild(b);
    }
    this.el.speed = speed;
    p.appendChild(speed);
    const net = h('button', 'btn', 'NET');
    net.title = 'Network overlay (N)';
    net.onclick = () => this.actions.toggleNetwork();
    this.el.netBtn = net;
    const help = h('button', 'btn', '?');
    help.title = 'Controls (H)';
    help.onclick = () => this.showHelp();
    const menu = h('button', 'btn', '&#9881;');
    menu.title = 'Settings / Menu (Esc)';
    menu.onclick = () => this.showPauseMenu();
    p.append(net, help, menu);
  }

  private buildBuildMenu(): void {
    const p = this.panel('build', 'Construction <small>1–8</small>');
    const grid = h('div', 'grid');
    for (const kind of TOWER_ORDER) {
      const d = TOWERS[kind];
      const c = h('button', 'card', `<i class="sw" style="border-color:${hex(d.color)};box-shadow:0 0 8px ${hex(d.color)}"></i><span class="nm">${d.name}</span><span class="ct">${d.cost} cr</span><span class="hk">${d.hotkey}</span>`);
      c.onclick = () => {
        this.actions.uiClick();
        this.actions.selectBuild(this.cards.get(kind)!.classList.contains('on') ? null : kind);
      };
      c.onmouseenter = () => this.showTowerTip(kind, c);
      c.onmouseleave = () => this.el.tooltip!.classList.add('hidden');
      this.cards.set(kind, c);
      grid.appendChild(c);
    }
    p.appendChild(grid);
  }

  private showTowerTip(kind: TowerKind, anchor: HTMLElement): void {
    const d = TOWERS[kind];
    const s = d.base;
    const rows: string[] = [];
    if (s.damage) rows.push(`Damage ${s.damage} ${d.damageType} / ${s.fireInterval}s`);
    if (s.weaponRange) rows.push(`Range ${s.weaponRange}${d.hitsAir ? '' : ' (ground only)'}`);
    if (s.leash) rows.push(`Drones ${s.drones}, leash ${s.leash}`);
    if (s.sensorRange) rows.push(`Sensors ${s.sensorRange}${d.detectsCloaked ? ' + cloak detection' : ''}`);
    rows.push(`Comms ${s.commRange}`);
    if (s.power) rows.push(`Power draw ${s.power}`);
    if (s.powerSupply) rows.push(`Power supply +${s.powerSupply}`);
    const projected = this.projectPower(s.power, s.powerSupply);
    if (projected) rows.push(projected);
    if (s.shieldCapacity) rows.push(`Shield ${s.shieldCapacity} (+${s.shieldRegen}/s), radius ${s.shieldRadius}`);
    if (s.income) rows.push(`+${s.income} cr/s, +${s.munitionsIncome} munitions/s (needs core uplink)`);
    if (s.compute) rows.push(`+${s.compute} processing`);
    const t = this.el.tooltip!;
    t.innerHTML = `<div class="role">${d.role}</div><h4 style="color:${hex(d.color)}">${d.name} — ${d.cost} cr</h4><div class="desc">${d.description}</div><div class="desc">${rows.join(' · ')}</div><div class="weak">Weakness: ${d.weakness}</div><div class="desc">Upgrades: ${d.upgrades.map((u) => `${u.name} (${u.cost})`).join(' → ')}</div>`;
    const r = anchor.getBoundingClientRect();
    t.style.left = `${r.right + 10}px`;
    t.style.top = `${Math.min(window.innerHeight - 240, r.top)}px`;
    t.classList.remove('hidden');
  }

  /** "Core sector 12/14 → 16/14 (88%)" for a structure about to be built next to the core sector. */
  private projectPower(draw: number, supply: number): string {
    const w = this.world;
    if (!w || (!draw && !supply)) return '';
    const cid = w.network.componentOf.get(CORE_ID);
    const comp = cid !== undefined ? w.network.components[cid] : undefined;
    if (!comp) return '';
    const d = comp.demand + draw;
    const sp = comp.supply + supply;
    const eff = powerEfficiency(sp, d);
    const pct = Math.round(eff * 100);
    const word = eff < 0.999 ? 'BROWNOUT' : eff > 1.001 ? 'overcharged' : 'nominal';
    return `<b style="color:${eff < 0.999 ? 'var(--red)' : eff > 1.001 ? 'var(--cyan)' : 'inherit'}">If linked to the core: ${comp.demand}/${comp.supply} \u2192 ${d}/${sp} (${word}, ${pct}% speed)</b>`;
  }

  private buildIntel(): void {
    const p = this.panel('intel', 'Wave Intelligence');
    const body = h('div', 'body');
    body.innerHTML = '<div class="wname"></div><div class="brief"></div><div class="chips"></div><div class="adaptbox"></div>';
    const launch = h('button', 'btn primary', 'LAUNCH WAVE <span class="kbd">Enter</span>');
    launch.id = 'launch';
    launch.onclick = () => this.actions.launchWave();
    body.appendChild(launch);
    p.appendChild(body);
    this.el.intelBody = body;
    this.el.launch = launch;
  }

  private buildInspect(): void {
    const p = this.panel('inspect', 'Inspection');
    const body = h('div', 'body');
    p.appendChild(body);
    this.el.inspectBody = body;
  }

  private buildNetwork(): void {
    const p = this.panel('netpanel', 'Network Topology');
    this.net = h('canvas');
    this.net.width = 600;
    this.net.height = 300;
    p.appendChild(this.net);
    const stats = h('div', 'nstats');
    p.appendChild(stats);
    this.el.nstats = stats;
  }

  private buildMinimap(): void {
    const p = this.panel('minimap', 'Tactical Map');
    this.mini = h('canvas');
    this.mini.width = 472;
    this.mini.height = 320;
    const go = (ev: MouseEvent) => {
      const r = this.mini.getBoundingClientRect();
      const { mx, my, s } = this.miniTransform();
      const x = ((ev.clientX - r.left) * (this.mini.width / r.width) - mx) / s;
      const y = ((ev.clientY - r.top) * (this.mini.height / r.height) - my) / s;
      this.actions.focus(x, y);
    };
    this.mini.addEventListener('mousedown', (e) => {
      go(e);
      const move = (m: MouseEvent) => go(m);
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', () => window.removeEventListener('mousemove', move), { once: true });
    });
    p.appendChild(this.mini);
  }

  private buildLog(): void {
    const p = this.panel('log', 'Combat Log');
    this.logEl = h('div', 'entries');
    p.appendChild(this.logEl);
  }

  // ------------------------------------------------------------------ events

  log(text: string, level: 'info' | 'warn' | 'alert' | 'good' = 'info'): void {
    const t = this.world ? this.world.time : 0;
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    const row = h('div', `e-${level}`, `<span class="t">${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}</span>${esc(text)}`);
    this.logEl.appendChild(row);
    while (this.logEl.childElementCount > 80) this.logEl.firstElementChild!.remove();
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  handleEvents(events: GameEvent[]): void {
    for (const e of events) {
      if (e.t === 'log') this.log(e.text, e.level);
      else if (e.t === 'waveStart') this.banner(`WAVE ${e.wave + 1}`, this.world.waves[e.wave]?.name.toUpperCase() ?? '', true);
      else if (e.t === 'waveClear') this.banner('SECTOR SECURE', `WAVE ${e.wave + 1} REPELLED  +${e.bonus} CR`, false);
      else if (e.t === 'adapt') this.banner('INCURSION ADAPTING', e.report.title.toUpperCase(), true);
      else if (e.t === 'power' && e.state === 'brownout') this.toast(`\u26A1 BROWNOUT: ${e.demand} demand / ${e.supply} supply. Build a Reactor.`);
      else if (e.t === 'power' && e.state === 'overcharge') this.toast(`\u26A1 Overcharged: ${e.demand} demand / ${e.supply} supply.`);
      if (e.t === 'built' || e.t === 'destroyed' || e.t === 'sold' || e.t === 'upgraded' || e.t === 'directive') this.inspectKey = '';
    }
  }

  banner(big: string, small: string, alert: boolean): void {
    const b = this.el.banner!;
    b.querySelector('.big')!.textContent = big;
    b.querySelector('.small')!.textContent = small;
    b.classList.toggle('alert', alert);
    b.style.opacity = '1';
    this.bannerTimer = 2.6;
  }

  toast(text: string): void {
    const t = this.el.toast!;
    t.textContent = text;
    t.style.opacity = '1';
    this.toastTimer = 1.8;
  }

  // ------------------------------------------------------------------ per-frame

  update(dt: number, view: HudView): void {
    const w = this.world;
    if (!w) return;
    if ((this.bannerTimer -= dt) <= 0) this.el.banner!.style.opacity = '0';
    if ((this.toastTimer -= dt) <= 0) this.el.toast!.style.opacity = '0';
    this.updateTopbar(view);
    const coreCid = w.network.componentOf.get(CORE_ID);
    const comp = coreCid !== undefined ? w.network.components[coreCid] : undefined;
    for (const [kind, c] of this.cards) {
      c.classList.toggle('on', view.buildKind === kind);
      c.classList.toggle('poor', w.credits < TOWERS[kind].cost);
      c.classList.toggle('brown', !!comp && TOWERS[kind].base.power > 0 && comp.demand + TOWERS[kind].base.power > comp.supply);
    }
    this.slow -= dt;
    if (this.slow <= 0) {
      this.slow = 0.2;
      this.updateIntel();
      this.updateInspect(view);
      this.drawNetwork(view);
    }
    this.drawMinimap(view);
  }

  private lastCredits = Infinity;

  private setRes(key: string, text: string, cls = '', bar?: number): void {
    const r = this.res[key]!;
    const b = r.querySelector('b')!;
    if (b.textContent !== text) b.textContent = text;
    b.className = cls;
    if (bar !== undefined) {
      const i = r.querySelector('.bar i') as HTMLElement;
      i.style.width = `${Math.max(0, Math.min(1, bar)) * 100}%`;
      i.style.background = bar > 0.5 ? 'var(--cyan)' : bar > 0.25 ? 'var(--amber)' : 'var(--red)';
    }
  }

  private updateTopbar(view: HudView): void {
    const w = this.world;
    this.setRes('wave', `${Math.min(w.waveIndex + 1, w.waves.length)} / ${w.waves.length}`);
    const cr = Math.floor(w.credits);
    if (cr > this.lastCredits + 0.5) {
      // Restart the bump animation whenever kills or bonuses pay out.
      const r = this.res.credits!;
      r.classList.remove('bump');
      void r.offsetWidth;
      r.classList.add('bump');
    }
    this.lastCredits = cr;
    this.setRes('credits', String(cr));
    this.setRes('munitions', String(Math.floor(w.munitions)), w.munitions < 30 ? 'bad' : w.munitions < 100 ? 'warn' : '');
    const cid = w.network.componentOf.get(CORE_ID);
    const comp = cid !== undefined ? w.network.components[cid] : undefined;
    if (comp) {
      const k = comp.demand > 0 ? comp.supply / comp.demand : 2;
      const pct = Math.round(comp.efficiency * 100);
      const state = comp.efficiency < 0.999 ? 'bad' : comp.efficiency > 1.001 ? 'good' : k < 1.1 ? 'warn' : '';
      this.setRes('power', `${comp.demand}/${comp.supply} \u00B7 ${pct}%`, state, Math.min(1, k / 1.5));
      const r = this.res.power!;
      r.classList.toggle('brownout', comp.efficiency < 0.999);
      r.classList.toggle('overcharge', comp.efficiency > 1.001);
      r.title =
        comp.efficiency < 0.999
          ? `BROWNOUT: demand ${comp.demand} exceeds supply ${comp.supply}. Core-sector structures fire, recharge and produce at ${pct}% speed. Build or upgrade a Reactor.`
          : comp.efficiency > 1.001
            ? `OVERCHARGED: ${comp.supply} supply for ${comp.demand} demand. Core-sector structures run at ${pct}% speed (max 125% at 150% supply).`
            : `Demand ${comp.demand} / supply ${comp.supply}. Surplus power overcharges structures (up to +25% at 150% supply); a deficit browns them out.`;
    }
    this.setRes('compute', `${w.computeUsed}/${w.computeCap}`, w.computeUsed > w.computeCap ? 'bad' : '');
    this.setRes('core', `${Math.ceil(w.coreHp)}/${w.coreMaxHp}`, w.coreHp / w.coreMaxHp < 0.3 ? 'bad' : '', w.coreHp / w.coreMaxHp);
    const phase = view.paused ? 'PAUSED' : w.phase === 'build' ? 'PREPARE' : w.phase === 'combat' ? 'ENGAGED' : w.phase.toUpperCase();
    this.setRes('phase', phase, w.phase === 'combat' ? 'bad' : '');
    this.el.pause!.classList.toggle('on', view.paused);
    for (const b of this.el.speed!.querySelectorAll<HTMLElement>('[data-speed]')) b.classList.toggle('on', Number(b.dataset.speed) === view.speed);
    this.el.netBtn!.classList.toggle('on', view.showNetwork);
  }

  private updateIntel(): void {
    const w = this.world;
    const intel = w.intel;
    const key = `${intel.index}|${w.phase}|${intel.adaptation?.title ?? ''}|${intel.adaptation?.units.map((u) => u.count).join(',') ?? ''}`;
    const launch = this.el.launch as HTMLButtonElement;
    const early = w.canCallEarly();
    launch.disabled = w.phase !== 'build' && !early;
    const label = w.phase === 'combat'
      ? early
        ? `CALL NEXT WAVE <small>+${Math.round(earlyCallBonus(w.waveIndex + 1) * w.diff.rewardMult)} cr</small>`
        : 'WAVE DEPLOYING…'
      : 'LAUNCH WAVE <span class="kbd">Enter</span>';
    if (launch.innerHTML !== label) launch.innerHTML = label;
    launch.classList.toggle('early', early);
    if (key === this.intelKey) return;
    this.intelKey = key;
    const body = this.el.intelBody!;
    const final = intel.index >= w.waves.length || w.phase === 'victory';
    body.querySelector('.wname')!.innerHTML = final ? 'All waves cleared' : `${w.phase === 'combat' ? 'Engaging' : 'Next'}: ${intel.index + 1}. ${esc(intel.name)}`;
    if (final) {
      body.querySelector('.brief')!.textContent = 'The Incursion is broken. Meridian holds.';
      body.querySelector('.chips')!.innerHTML = '';
      body.querySelector('.adaptbox')!.innerHTML = '';
      return;
    }
    body.querySelector('.brief')!.textContent = intel.briefing;
    body.querySelector('.chips')!.innerHTML = intel.composition
      .map((c) => {
        const d = ENEMIES[c.enemy];
        return `<span class="chip" style="border-color:${hex(d.color)};color:${hex(d.color)}" title="${esc(d.archetype)}: ${esc(d.description)}">${c.count}× ${d.name}</span>`;
      })
      .join('');
    const a = intel.adaptation;
    const boss = intel.boss;
    body.querySelector('.adaptbox')!.innerHTML =
      (boss
        ? `<div class="bossbox" style="--bc:${hex(boss.color)}"><b>☠ BOSS — ${esc(boss.name)}</b><span>${esc(boss.title)}</span>${esc(boss.description)}</div>`
        : '') +
      (a
        ? `<div class="adapt"><b>⚠ INCURSION ADAPTATION — ${esc(a.title)}</b>${esc(a.reason)}<br/>Reinforcements: ${a.units.map((u) => `+${u.count} ${ENEMIES[u.enemy].name}`).join(', ')}<em>Counter: ${esc(a.counter)}</em></div>`
        : '');
  }

  private structureTitle(s: Structure): string {
    return `${TOWERS[s.kind].name} #${s.id}`;
  }

  private updateInspect(view: HudView): void {
    const w = this.world;
    const body = this.el.inspectBody!;
    const id = view.selectedId;
    const s = id > 0 ? w.structures.get(id) : undefined;
    if (id === CORE_ID) {
      const key = `core|${Math.ceil(w.coreHp)}|${w.computeUsed}`;
      if (key === this.inspectKey) return;
      this.inspectKey = key;
      body.innerHTML = `<div class="wname" style="font-size:18px;font-weight:700;color:var(--cyan)">Command Core</div>
        <div class="desc">The heart of Meridian. Supplies ${CORE_STATS.powerSupply} power and ${CORE_STATS.compute} processing to its sector and holds command authority. Enemies that reach it reduce integrity.</div>
        <div class="stat-row"><span>Integrity</span><b>${Math.ceil(w.coreHp)} / ${w.coreMaxHp}</b></div>
        <div class="stat-row"><span>Comms range</span><b>${CORE_STATS.commRange}</b></div>
        <div class="stat-row"><span>Sensor range</span><b>${CORE_STATS.sensorRange}</b></div>
        <div class="stat-row"><span>Munitions output</span><b>${CORE_STATS.munitionsIncome}/s</b></div>`;
      return;
    }
    if (!s) {
      if (this.inspectKey === 'none') return;
      this.inspectKey = 'none';
      body.innerHTML = `<div class="desc">Select a structure to inspect its network state, directives and targeting logic.<br/><br/>
        <b style="color:var(--cyan)">Cyan links</b> — connected to the command core.<br/>
        <b style="color:#4d8bff">Blue links</b> — sector cut off but under Overwatch command.<br/>
        <b style="color:var(--amber)">Orange</b> — isolated sector: autonomous, last directives only.<br/>
        <b style="color:var(--red)">Flashing red</b> — link severed by a disruptor.</div>`;
      return;
    }
    const def = TOWERS[s.kind];
    // Volatile values (targeting text, hull, damage) are patched in place so buttons stay clickable mid-combat.
    const key = [s.id, s.level, s.stun > 0, s.directive, s.pendingDirective, s.uplink, s.coreLinked, s.networked, s.jammed, s.efficiency.toFixed(1), s.computeOk, w.credits >= (def.upgrades[s.level]?.cost ?? Infinity), this.critDeps.get(s.id) ?? 0].join('|');
    if (key === this.inspectKey) {
      this.patchInspect(s);
      return;
    }
    this.inspectKey = key;
    const tags: string[] = [];
    tags.push(s.coreLinked ? '<span class="tag ok">Core uplink</span>' : s.uplink ? '<span class="tag ok">Overwatch command</span>' : '<span class="tag warn">Autonomous</span>');
    if (s.stun > 0) tags.push('<span class="tag bad">EMP — offline</span>');
    if (s.networked) tags.push('<span class="tag ok">Data link</span>');
    else tags.push('<span class="tag bad">Isolated</span>');
    if (s.jammed) tags.push('<span class="tag vio">Jammed</span>');
    if (s.stats.power > 0 && s.efficiency < 0.99) tags.push(`<span class="tag ${s.efficiency < 0.6 ? 'bad' : 'warn'}">\u26A1 Brownout ${Math.round(s.efficiency * 100)}%</span>`);
    if (s.stats.power > 0 && s.efficiency > 1.01) tags.push(`<span class="tag over">\u26A1 Overcharged ${Math.round(s.efficiency * 100)}%</span>`);
    const dep = this.critDeps.get(s.id) ?? 0;
    if (dep > 0) tags.push(`<span class="tag ${s.id === this.critHub ? 'bad' : 'warn'}">${dep} depend on this node</span>`);
    const st = s.stats;
    const rows: [string, string][] = [];
    if (st.damage) rows.push(['Damage', `${st.damage} ${def.damageType}${st.armorPierce ? ` · pierce ${st.armorPierce}` : ''}`]);
    if (st.damage && s.kind !== 'blackout') rows.push(['Fire interval', `${st.fireInterval}s`]);
    if (st.weaponRange && s.kind !== 'hive') rows.push([s.kind === 'blackout' ? 'Pulse radius' : 'Weapon range', String(st.weaponRange)]);
    if (s.kind === 'hive') rows.push(['Drones / leash', `${st.drones} / ${s.networked ? st.leash : `${st.sensorRange} (no intel)`}`]);
    if (st.sensorRange) rows.push(['Sensors', `${st.sensorRange}${def.detectsCloaked ? ' + cloak detect' : ''}`]);
    rows.push(['Comms range', String(st.commRange)]);
    if (st.power) {
      const c = w.network.components[s.component];
      rows.push(['Power draw', String(st.power)]);
      if (c) rows.push(['Sector power', `${c.demand} demand / ${c.supply} supply \u2192 ${Math.round(s.efficiency * 100)}% speed`]);
    }
    if (st.powerSupply) rows.push(['Power supply', `+${st.powerSupply}`]);
    if (st.shieldCapacity) rows.push(['Shield pool', `<span data-live="pool"></span> / ${st.shieldCapacity}`]);
    if (st.income) rows.push(['Output', `${st.income} cr/s · ${st.munitionsIncome} mun/s${s.coreLinked ? '' : ' (OFFLINE: no core uplink)'}`]);
    if (st.compute) rows.push(['Processing', `+${st.compute}`]);
    if (st.analyze) rows.push(['Target marking', `+${Math.round(st.analyze * 100)}% damage`]);
    if (def.armed) rows.push(['Damage dealt / kills', '<span data-live="dealt"></span>']);
    const up = def.upgrades[s.level];
    let html = `<div style="display:flex;justify-content:space-between;align-items:baseline"><span style="font-size:19px;font-weight:700;color:${hex(def.color)}">${this.structureTitle(s)}</span><span class="tag ${s.level >= def.upgrades.length ? 'gold' : 'ok'}">Tier ${s.level} / ${def.upgrades.length}</span></div>
      <div class="desc">${def.role}</div>
      <div class="hpbar"><i data-live="hpbar"></i></div>
      <div class="stat-row"><span>Hull</span><b data-live="hull"></b></div>
      <div class="state">${tags.join('')}</div>
      ${rows.map(([a, b]) => `<div class="stat-row"><span>${a}</span><b>${b}</b></div>`).join('')}`;
    if (def.armed) {
      html += `<div class="sect">Directive</div><div class="dirs">${DIRECTIVES.map((d) => {
        const cls = d === s.directive ? 'btn on' : d === s.pendingDirective ? 'btn pending' : 'btn';
        const adv = ADVANCED_DIRECTIVES.has(d) ? ' ⚙' : '';
        return `<button class="${cls}" data-dir="${d}" title="${esc(DIRECTIVE_HELP[d])}">${DIRECTIVE_LABELS[d]}${adv}</button>`;
      }).join('')}</div>`;
      if (s.pendingDirective) html += `<div class="weak" style="margin-top:4px">Out of command reach — "${DIRECTIVE_LABELS[s.pendingDirective]}" queued; executing last directive.</div>`;
      if (!s.computeOk) html += `<div class="weak" style="margin-top:4px">Processing overloaded: build or upgrade an Overwatch.</div>`;
      html += `<div class="sect">Targeting logic</div><div class="explain" data-live="explain"></div>`;
    } else {
      html += `<div class="desc" style="margin-top:8px">${def.description}</div>`;
    }
    if (def.commander) {
      html += `<div class="sect">Sector command (broadcast)</div><div class="dirs">${DIRECTIVES.map((d) => `<button class="btn" data-bcast="${d}" title="Set on every armed structure in this Overwatch's sector">${DIRECTIVE_LABELS[d]}</button>`).join('')}</div>`;
    }
    html += `<div class="weak" style="margin-top:8px">Weakness: ${def.weakness}</div>`;
    html += `<div class="actions">${up ? `<button class="btn" data-act="up" ${w.credits < up.cost ? 'disabled' : ''} title="${esc(up.description)}">Upgrade: ${up.name} (${up.cost}) <span class="kbd">U</span></button>` : '<button class="btn" disabled>Fully upgraded</button>'}</div>
      ${up ? `<div class="desc">${up.description}</div>` : ''}
      <div class="actions"><button class="btn danger" data-act="sell">Sell (+${sellValue(s.kind, s.level)}) <span class="kbd">X</span></button></div>`;
    body.innerHTML = html;
    body.querySelectorAll<HTMLElement>('[data-dir]').forEach((b) => (b.onclick = () => this.actions.setDirective(s.id, b.dataset.dir as Directive)));
    body.querySelectorAll<HTMLElement>('[data-bcast]').forEach((b) => (b.onclick = () => this.actions.broadcast(s.id, b.dataset.bcast as Directive)));
    body.querySelector<HTMLElement>('[data-act="up"]')?.addEventListener('click', () => this.actions.upgrade(s.id));
    body.querySelector<HTMLElement>('[data-act="sell"]')?.addEventListener('click', () => this.actions.sell(s.id));
    this.patchInspect(s);
  }

  private patchInspect(s: Structure): void {
    const body = this.el.inspectBody!;
    const set = (k: string, text: string) => {
      const e = body.querySelector<HTMLElement>(`[data-live="${k}"]`);
      if (e && e.textContent !== text) e.textContent = text;
    };
    const hpK = Math.max(0, s.hp / s.maxHp);
    set('hull', `${Math.ceil(s.hp)} / ${s.maxHp}`);
    set('dealt', `${Math.round(s.damageDealt)} / ${s.kills}`);
    set('pool', String(Math.round(s.shieldPool)));
    set('explain', s.decision.summary);
    const bar = body.querySelector<HTMLElement>('[data-live="hpbar"]');
    if (bar) {
      bar.style.width = `${hpK * 100}%`;
      bar.style.background = hpK > 0.5 ? 'var(--green)' : hpK > 0.25 ? 'var(--amber)' : 'var(--red)';
    }
  }

  // ------------------------------------------------------------------ canvases

  private miniTransform() {
    const g = this.world.grid;
    const s = Math.min(this.mini.width / g.width, this.mini.height / g.height);
    return { s, mx: (this.mini.width - g.width * s) / 2, my: (this.mini.height - g.height * s) / 2 };
  }

  private drawMinimap(view: HudView): void {
    const w = this.world;
    const c = this.mini.getContext('2d')!;
    const { s, mx, my } = this.miniTransform();
    c.fillStyle = '#04070d';
    c.fillRect(0, 0, this.mini.width, this.mini.height);
    c.save();
    c.translate(mx, my);
    for (let y = 0; y < w.grid.height; y++) {
      for (let x = 0; x < w.grid.width; x++) {
        const t = w.grid.tile(x, y);
        c.fillStyle = t === 1 || t === 3 ? '#3a1820' : t === 2 ? '#1c2028' : '#0d1420';
        c.fillRect(x * s, y * s, s - 1, s - 1);
      }
    }
    // Links.
    c.lineWidth = 1.5;
    const coreComp = w.network.componentOf.get(CORE_ID);
    for (const e of w.network.edges) {
      const a = e.a === CORE_ID ? w.core : w.structures.get(e.a);
      const b = e.b === CORE_ID ? w.core : w.structures.get(e.b);
      if (!a || !b) continue;
      c.strokeStyle = e.cut ? '#ff3050' : w.network.componentOf.get(e.a) === coreComp ? 'rgba(53,224,255,0.5)' : 'rgba(255,140,30,0.6)';
      c.beginPath();
      c.moveTo(a.x * s, a.y * s);
      c.lineTo(b.x * s, b.y * s);
      c.stroke();
    }
    for (const st of w.structures.values()) {
      c.fillStyle = hex(TOWERS[st.kind].color);
      c.fillRect(st.x * s - s * 0.32, st.y * s - s * 0.32, s * 0.64, s * 0.64);
      if (st.id === view.selectedId) {
        c.strokeStyle = '#fff';
        c.strokeRect(st.x * s - s * 0.45, st.y * s - s * 0.45, s * 0.9, s * 0.9);
      }
    }
    c.fillStyle = '#35e0ff';
    c.beginPath();
    c.arc(w.core.x * s, w.core.y * s, s * 0.55, 0, Math.PI * 2);
    c.fill();
    for (const e of w.enemies) {
      if (!e.revealed) continue;
      c.fillStyle = e.flying ? '#ffd040' : '#ff3a3a';
      const r = Math.max(2, e.def.radius * s * 0.6);
      c.fillRect(e.x * s - r / 2, e.y * s - r / 2, r, r);
    }
    // Camera footprint.
    if (view.cameraFootprint.length === 4) {
      c.strokeStyle = 'rgba(255,255,255,0.6)';
      c.lineWidth = 1;
      c.beginPath();
      view.cameraFootprint.forEach((p, i) => (i ? c.lineTo(p.x * s, p.y * s) : c.moveTo(p.x * s, p.y * s)));
      c.closePath();
      c.stroke();
    }
    c.restore();
  }

  private drawNetwork(view: HudView): void {
    const w = this.world;
    const c = this.net.getContext('2d')!;
    const W = this.net.width;
    const H = this.net.height;
    c.fillStyle = '#04070d';
    c.fillRect(0, 0, W, H);
    const crit = w.criticality();
    this.critHub = crit.hubId;
    this.critDeps = crit.dependents;
    const g = w.grid;
    const s = Math.min((W - 30) / g.width, (H - 30) / g.height);
    const ox = (W - g.width * s) / 2;
    const oy = (H - g.height * s) / 2;
    const P = (x: number, y: number) => [ox + x * s, oy + y * s] as const;
    const net = w.network;
    const palette = ['#35e0ff', '#ff8c1a', '#b066ff', '#5dff8f', '#ff5fa8', '#ffe14d', '#4d8bff'];
    const coreComp = net.componentOf.get(CORE_ID)!;
    const colorOf = (cid: number) => (cid === coreComp ? palette[0]! : palette[1 + (cid % (palette.length - 1))]!);
    c.lineWidth = 2;
    for (const e of net.edges) {
      const a = e.a === CORE_ID ? w.core : w.structures.get(e.a);
      const b = e.b === CORE_ID ? w.core : w.structures.get(e.b);
      if (!a || !b) continue;
      c.strokeStyle = e.cut ? '#ff3050' : colorOf(net.componentOf.get(e.a)!);
      c.globalAlpha = e.cut ? 0.9 : 0.55;
      c.setLineDash(e.cut ? [4, 4] : []);
      c.beginPath();
      c.moveTo(...P(a.x, a.y));
      c.lineTo(...P(b.x, b.y));
      c.stroke();
    }
    c.setLineDash([]);
    c.globalAlpha = 1;
    for (const st of w.structures.values()) {
      const [x, y] = P(st.x, st.y);
      c.fillStyle = colorOf(st.component);
      const r = TOWERS[st.kind].commander ? 6 : 4.5;
      c.beginPath();
      if (TOWERS[st.kind].commander) {
        c.moveTo(x, y - r);
        c.lineTo(x + r, y);
        c.lineTo(x, y + r);
        c.lineTo(x - r, y);
      } else c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      if (st.id === crit.hubId && crit.ratio > 0) {
        c.strokeStyle = '#ff3a55';
        c.lineWidth = 2;
        c.beginPath();
        c.arc(x, y, r + 4, 0, Math.PI * 2);
        c.stroke();
      }
      if (st.jammed) {
        c.strokeStyle = '#b066ff';
        c.beginPath();
        c.arc(x, y, r + 7, 0, Math.PI * 2);
        c.stroke();
      }
      if (st.id === view.selectedId) {
        c.strokeStyle = '#fff';
        c.lineWidth = 1;
        c.strokeRect(x - r - 3, y - r - 3, (r + 3) * 2, (r + 3) * 2);
      }
    }
    const [cx, cy] = P(w.core.x, w.core.y);
    c.fillStyle = '#fff';
    c.fillRect(cx - 6, cy - 6, 12, 12);
    c.strokeStyle = palette[0]!;
    c.strokeRect(cx - 8, cy - 8, 16, 16);
    // Stats.
    const sectors = net.components.length;
    const isolated = [...w.structures.values()].filter((x) => !x.networked).length;
    const offline = [...w.structures.values()].filter((x) => !x.coreLinked).length;
    const hub = w.structures.get(crit.hubId);
    const pct = Math.round(crit.ratio * 100);
    const text = `Sectors <b>${sectors}</b> · Off-core <b>${offline}</b> · Isolated <b>${isolated}</b><br/>Links <b>${net.edges.filter((e) => !e.cut).length}</b>${net.edges.some((e) => e.cut) ? ` · <span style="color:var(--red)">Severed ${net.edges.filter((e) => e.cut).length}</span>` : ''}<br/>Single point of failure: ${hub && pct > 0 ? `<b style="color:${pct >= 40 ? 'var(--red)' : 'var(--amber)'}">${TOWERS[hub.kind].name} #${hub.id} (${pct}% depend)</b>` : '<b style="color:var(--green)">none — redundant</b>'}`;
    if (text !== this.critText) {
      this.critText = text;
      this.el.nstats!.innerHTML = text;
    }
  }

  // ------------------------------------------------------------------ screens

  private screen(id: string, inner: string): HTMLElement {
    this.root.querySelector(`#${id}`)?.remove();
    const s = h('div', 'screen');
    s.id = id;
    s.innerHTML = `<div class="box panel" style="position:relative">${inner}</div>`;
    this.root.appendChild(s);
    return s;
  }

  closeScreens(): void {
    this.root.querySelectorAll('.screen').forEach((s) => s.remove());
  }

  hasScreen(): boolean {
    return !!this.root.querySelector('.screen');
  }

  showMainMenu(): void {
    this.setGameUiVisible(false);
    const p = this.progress;
    const diffs = (Object.keys(DIFFICULTIES) as Difficulty[])
      .map((d) => {
        const def = DIFFICULTIES[d];
        const best = p.victories[d] > 0 ? `★ Victories: ${p.victories[d]}` : p.bestWave[d] > 0 ? `Best: wave ${p.bestWave[d]}` : '';
        return `<button class="btn diff ${d === 'normal' ? 'on' : ''}" data-diff="${d}"><b>${def.name}</b><small>${def.description}</small><span class="best">${best}</span></button>`;
      })
      .join('');
    const s = this.screen(
      'menu',
      `<h1 class="title">BREACHLINE</h1><div class="subtitle">AUTONOMOUS DEFENSE</div>
      <div class="pitch">The Incursion — an evolving machine intelligence — is marching on the Meridian Research Annex. Your towers are not just guns: they are nodes in a distributed defense network. Share intelligence, route power, command sectors, and build redundancy before an infiltrator cuts your central relay.<br/><br/><b style="color:var(--text)">You don't just design the defense. You architect it.</b></div>
      <div class="diffs">${diffs}</div>
      <div class="menu-actions"><button class="btn primary" data-go="play">DEPLOY</button><button class="btn" data-go="tutorial">Tutorial briefing</button><button class="btn" data-go="settings">Settings</button><button class="btn" data-go="help">Controls</button></div>`,
    );
    let diff: Difficulty = 'normal';
    s.querySelectorAll<HTMLElement>('[data-diff]').forEach((b) => {
      b.onclick = () => {
        this.actions.uiClick();
        diff = b.dataset.diff as Difficulty;
        s.querySelectorAll('[data-diff]').forEach((x) => x.classList.toggle('on', x === b));
      };
    });
    s.querySelector<HTMLElement>('[data-go="play"]')!.onclick = () => this.actions.newGame(diff, !this.settings.tutorialDone);
    s.querySelector<HTMLElement>('[data-go="tutorial"]')!.onclick = () => this.actions.newGame('easy', true);
    s.querySelector<HTMLElement>('[data-go="settings"]')!.onclick = () => this.showSettings(() => this.showMainMenu());
    s.querySelector<HTMLElement>('[data-go="help"]')!.onclick = () => this.showHelp(() => this.showMainMenu());
  }

  showPauseMenu(): void {
    const s = this.screen(
      'pausemenu',
      `<h2 style="letter-spacing:0.3em;margin:0 0 12px;color:var(--cyan)">COMMAND PAUSED</h2>
      <div class="menu-actions"><button class="btn primary" data-go="resume">Resume</button><button class="btn" data-go="settings">Settings</button><button class="btn" data-go="help">Controls</button><button class="btn danger" data-go="quit">Abandon operation</button></div>`,
    );
    s.querySelector<HTMLElement>('[data-go="resume"]')!.onclick = () => this.actions.resume();
    s.querySelector<HTMLElement>('[data-go="settings"]')!.onclick = () => this.showSettings(() => this.showPauseMenu());
    s.querySelector<HTMLElement>('[data-go="help"]')!.onclick = () => this.showHelp(() => this.showPauseMenu());
    s.querySelector<HTMLElement>('[data-go="quit"]')!.onclick = () => this.actions.quitToMenu();
  }

  showSettings(back: () => void): void {
    const st = this.settings;
    const s = this.screen(
      'settings',
      `<h2 style="letter-spacing:0.3em;margin:0;color:var(--cyan)">SETTINGS</h2>
      <div class="settings-grid">
        <label>Graphics quality</label><select data-k="quality"><option value="low">Low (no bloom/shadows)</option><option value="medium">Medium</option><option value="high">High</option></select>
        <label>Master volume</label><input type="range" min="0" max="1" step="0.05" data-k="masterVolume" />
        <label>Effects volume</label><input type="range" min="0" max="1" step="0.05" data-k="sfxVolume" />
        <label>Ambience volume</label><input type="range" min="0" max="1" step="0.05" data-k="ambienceVolume" />
        <label>Mute audio</label><input type="checkbox" data-k="muted" />
        <label>Edge-of-screen panning</label><input type="checkbox" data-k="edgePan" />
        <label>Show enemy route flow</label><input type="checkbox" data-k="showPaths" />
        <label>Weather (rain)</label><input type="checkbox" data-k="weather" />
        <label>Tutorial</label><button class="btn" data-go="resettut">${st.tutorialDone ? 'Show again next deploy' : 'Will show on next deploy'}</button>
      </div>
      <div class="menu-actions"><button class="btn primary" data-go="back">Back</button></div>`,
    );
    s.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((inp) => {
      const k = inp.dataset.k as keyof Settings;
      if (inp instanceof HTMLInputElement && inp.type === 'checkbox') inp.checked = Boolean(st[k]);
      else inp.value = String(st[k]);
      inp.oninput = () => {
        const v = inp instanceof HTMLInputElement && inp.type === 'checkbox' ? inp.checked : inp instanceof HTMLInputElement ? Number(inp.value) : inp.value;
        (st as unknown as Record<string, unknown>)[k] = v;
        this.actions.applySettings(st);
      };
    });
    s.querySelector<HTMLElement>('[data-go="resettut"]')!.onclick = (e) => {
      st.tutorialDone = false;
      this.actions.applySettings(st);
      (e.target as HTMLElement).textContent = 'Will show on next deploy';
    };
    s.querySelector<HTMLElement>('[data-go="back"]')!.onclick = back;
  }

  showHelp(back?: () => void): void {
    const rows: [string, string][] = [
      ['Pan camera', 'WASD / Arrows / Right-drag'],
      ['Rotate 90°', 'Q / E / Middle-drag'],
      ['Zoom', 'Mouse wheel'],
      ['Build structure', '1 – 8, then click'],
      ['Keep building', 'Shift + click'],
      ['Cancel / deselect', 'Esc / Right-click'],
      ['Select structure', 'Left-click'],
      ['Upgrade selected', 'U'],
      ['Sell selected', 'X / Delete'],
      ['Cycle directive', 'T'],
      ['Launch wave', 'Enter'],
      ['Pause', 'Space / P'],
      ['Game speed', '[ / ]'],
      ['Network overlay', 'N'],
      ['Route overlay', 'L'],
      ['Center on core', 'C'],
      ['This help', 'H'],
    ];
    const s = this.screen(
      'help',
      `<h2 style="letter-spacing:0.3em;margin:0;color:var(--cyan)">CONTROLS</h2>
      <div class="help-grid">${rows.map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('')}</div>
      <div class="desc"><b>Network rules:</b> two structures link when within the larger of their comms ranges. Sectors connected to the core share sensor contacts, power and command authority. An Overwatch gives a sector local command even when cut from the core. Isolated structures keep fighting on local sensors and their last directive, and fall back to 40% battery power without a Reactor.</div>
      <div class="menu-actions" style="margin-top:12px"><button class="btn primary" data-go="back">Back</button></div>`,
    );
    s.querySelector<HTMLElement>('[data-go="back"]')!.onclick = () => (back ? back() : this.closeScreens());
  }

  showEnd(victory: boolean, difficulty: Difficulty): void {
    const w = this.world;
    const s = this.screen(
      'end',
      `<h1 class="title" style="font-size:44px;${victory ? '' : 'text-shadow:0 0 28px rgba(255,58,85,0.9)'}">${victory ? 'LINE HELD' : 'BREACHED'}</h1>
      <div class="subtitle" style="color:${victory ? 'var(--cyan)' : 'var(--red)'}">${victory ? 'THE INCURSION IS BROKEN' : 'COMMAND CORE LOST'} — ${DIFFICULTIES[difficulty].name.toUpperCase()}</div>
      <div class="end-stats">
        <div><b>${Math.min(w.waveIndex + (victory ? 0 : 1), w.waves.length)}/${w.waves.length}</b><span>${victory ? 'Waves' : 'Fell on wave'}</span></div>
        <div><b>${w.totalKills}</b><span>Machines destroyed</span></div>
        <div><b>${w.totalLeaks}</b><span>Breaches</span></div>
        <div><b>${w.structures.size}</b><span>Structures standing</span></div>
        <div><b>${Math.round(w.economy.earned)}</b><span>Credits earned</span></div>
        <div><b>${Math.floor(w.time / 60)}:${String(Math.floor(w.time % 60)).padStart(2, '0')}</b><span>Combat time</span></div>
      </div>
      <div class="menu-actions"><button class="btn primary" data-go="again">Redeploy</button><button class="btn" data-go="menu">Main menu</button></div>`,
    );
    s.querySelector<HTMLElement>('[data-go="again"]')!.onclick = () => this.actions.newGame(difficulty, false);
    s.querySelector<HTMLElement>('[data-go="menu"]')!.onclick = () => this.actions.quitToMenu();
  }

  setProgress(p: Progress): void {
    this.progress = p;
  }
}
