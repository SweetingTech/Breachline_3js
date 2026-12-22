import './ui/styles.css';
import { AudioSystem } from './audio/audio';
import { TOWERS, TOWER_ORDER } from './data/towers';
import { Input } from './input/input';
import { Persistence, type Settings } from './persistence/storage';
import { TILE } from './render/textures';
import { GameRenderer } from './render/scene';
import type { Difficulty, Directive, TowerKind } from './sim/types';
import { CORE_ID, SIM_DT, World } from './sim/world';
import { Hud } from './ui/hud';
import { Tutorial } from './ui/tutorial';

const DIRECTIVE_CYCLE: Directive[] = ['first', 'strongest', 'weakest', 'air', 'protect', 'coordinate', 'conserve'];
/** Max sim steps per frame, so a long frame never spirals. */
const MAX_STEPS = 12;

/** Top-level game controller: owns the fixed-timestep loop and wires sim, renderer, UI, input and audio. */
class Game {
  private persistence = new Persistence(window.localStorage);
  private settings: Settings = this.persistence.loadSettings();
  private audio = new AudioSystem();
  private renderer: GameRenderer;
  private hud: Hud;
  private tutorial: Tutorial;
  private input: Input;
  world: World | null = null;
  private difficulty: Difficulty = 'normal';
  private acc = 0;
  private last = performance.now();
  private speed = 1;
  private paused = false;
  private buildKind: TowerKind | null = null;
  private selectedId = -1;
  private hoverTile: { x: number; y: number } | null = null;
  private showNetwork = false;
  private directiveChanged = false;
  private ended = false;
  /** Idle world shown behind the main menu. */
  private attract = true;

  constructor() {
    const viewport = document.getElementById('viewport')!;
    const ui = document.getElementById('ui')!;
    this.renderer = new GameRenderer(viewport);
    this.renderer.applyQuality(this.settings.quality);
    this.renderer.upgradeAffordable = (s) => {
      const w = this.world;
      if (!w || !this.playing) return false;
      const up = TOWERS[s.kind].upgrades[s.level];
      return !!up && w.credits >= up.cost;
    };
    this.hud = new Hud(ui, this.uiActions(), this.settings, this.persistence.loadProgress());
    this.tutorial = new Tutorial(ui, () => {
      this.settings.tutorialDone = true;
      this.persistence.saveSettings(this.settings);
    });
    this.input = new Input(viewport, {
      onKey: (code, e) => this.onKey(code, e),
      onPointerMove: (x, y) => (this.hoverTile = x < 0 || !this.world ? null : this.pickAt(x, y)),
      onLeftClick: (x, y, shift) => this.onClick(x, y, shift),
      onRightClick: () => this.cancel(),
      onPan: (dx, dz) => this.renderer.rig.pan(dx, dz),
      onDragPan: (dx, dy) => this.renderer.rig.panPixels(dx, dy, viewport.clientHeight),
      onRotate: (d) => this.renderer.rig.rotate(d),
      onZoom: (f) => this.renderer.rig.zoom(f),
    });
    this.input.edgePan = this.settings.edgePan;
    this.applyAudioSettings();
    // Browsers require a gesture before audio can start.
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    this.startAttract();
    this.hud.showMainMenu();
    requestAnimationFrame((t) => this.frame(t));
  }

  private applyAudioSettings(): void {
    this.audio.volume = { master: this.settings.masterVolume, sfx: this.settings.sfxVolume, ambience: this.settings.ambienceVolume };
    this.audio.muted = this.settings.muted;
    this.audio.applyVolume();
  }

  /** A self-playing demo battle runs behind the main menu. */
  private startAttract(): void {
    const w = new World({ difficulty: 'easy', seed: 7 });
    const plan: [TowerKind, number, number][] = [
      ['sentinel', 14, 9], ['overwatch', 19, 7], ['longshot', 15, 10], ['sentinel', 12, 9], ['blackout', 14, 7], ['hive', 16, 9],
    ];
    w.economy.credits = 2000;
    for (const [k, x, y] of plan) w.build(k, x, y);
    w.drainEvents();
    this.world = w;
    this.attract = true;
    this.renderer.load(w);
    this.hud.bind(w);
    this.renderer.rig.viewSize = 27;
    w.launchWave();
  }

  private newGame(d: Difficulty, tutorial: boolean): void {
    this.difficulty = d;
    this.world = new World({ difficulty: d, seed: (Date.now() & 0xffff) + 1 });
    this.attract = false;
    this.ended = false;
    this.paused = false;
    this.speed = 1;
    this.acc = 0;
    this.buildKind = null;
    this.selectedId = -1;
    this.directiveChanged = false;
    this.renderer.load(this.world);
    this.renderer.rig.viewSize = 49;
    this.hud.bind(this.world);
    this.hud.closeScreens();
    this.hud.setGameUiVisible(true);
    this.hud.log(`Operation start — ${this.world.map.name}. Difficulty: ${d}.`, 'info');
    this.hud.log('Build defenses, then launch the first wave (Enter).', 'info');
    this.audio.unlock();
    this.tutorial.stop();
    if (tutorial) this.tutorial.start();
  }

  private uiActions() {
    return {
      selectBuild: (k: TowerKind | null) => this.setBuild(k),
      launchWave: () => this.launch(),
      setSpeed: (s: number) => {
        this.speed = s;
        this.paused = false;
      },
      togglePause: () => (this.paused = !this.paused),
      upgrade: (id: number) => this.upgrade(id),
      sell: (id: number) => this.sell(id),
      setDirective: (id: number, d: Directive) => this.setDirective(id, d),
      broadcast: (id: number, d: Directive) => {
        if (!this.world) return;
        this.world.broadcastDirective(id, d);
        this.directiveChanged = true;
        this.audio.play('click');
      },
      select: (id: number) => (this.selectedId = id),
      focus: (x: number, y: number) => {
        if (!this.world) return;
        const g = this.world.grid;
        this.renderer.rig.focus((x - g.width / 2) * TILE, (y - g.height / 2) * TILE);
      },
      newGame: (d: Difficulty, t: boolean) => this.newGame(d, t),
      applySettings: (s: Settings) => {
        this.settings = s;
        this.persistence.saveSettings(s);
        this.applyAudioSettings();
        this.input.edgePan = s.edgePan;
        this.renderer.applyQuality(s.quality);
      },
      toggleNetwork: () => (this.showNetwork = !this.showNetwork),
      togglePaths: () => {
        this.settings.showPaths = !this.settings.showPaths;
        this.persistence.saveSettings(this.settings);
      },
      resume: () => {
        this.hud.closeScreens();
        this.paused = false;
      },
      quitToMenu: () => {
        this.tutorial.stop();
        this.hud.closeScreens();
        this.startAttract();
        this.hud.showMainMenu();
      },
      uiClick: () => this.audio.play('click'),
    };
  }

  // ------------------------------------------------------------------ commands

  private get playing(): boolean {
    return !!this.world && !this.attract && !this.ended;
  }

  private setBuild(k: TowerKind | null): void {
    if (!this.playing) return;
    this.buildKind = k;
    if (k) this.selectedId = -1;
  }

  private launch(): void {
    if (!this.playing || !this.world!.launchWave()) return;
    this.paused = false;
  }

  private upgrade(id: number): void {
    if (!this.world) return;
    if (!this.world.upgrade(id)) {
      this.audio.play('error');
      this.hud.toast('Cannot upgrade: insufficient credits or max level.');
    }
  }

  private sell(id: number): void {
    if (!this.world || !this.world.structures.has(id)) return;
    this.world.sell(id);
    if (this.selectedId === id) this.selectedId = -1;
  }

  private setDirective(id: number, d: Directive): void {
    if (!this.world) return;
    const r = this.world.setDirective(id, d);
    if (r !== 'rejected') {
      this.directiveChanged = true;
      this.audio.play('click');
    }
  }

  private cancel(): void {
    if (this.buildKind) this.buildKind = null;
    else this.selectedId = -1;
  }

  /** Placement aims at ground tiles; selection aims at whatever is drawn under the pointer. */
  private pickAt(x: number, y: number): { x: number; y: number } | null {
    return this.buildKind ? this.renderer.pick(x, y) : this.renderer.pickObject(x, y);
  }

  private onClick(x: number, y: number, shift: boolean): void {
    if (!this.playing) return;
    const w = this.world!;
    const t = this.pickAt(x, y);
    if (!t) return;
    if (this.buildKind) {
      const chk = w.canBuild(this.buildKind, t.x, t.y);
      if (!chk.ok) {
        this.audio.play('error');
        this.hud.toast(chk.reason);
        return;
      }
      const s = w.build(this.buildKind, t.x, t.y);
      if (s && !shift) {
        this.buildKind = null;
        this.selectedId = s.id;
      }
      return;
    }
    const occ = w.grid.occupant(t.x, t.y);
    if (occ >= 0) this.selectedId = occ;
    else if (t.x === w.map.core.x && t.y === w.map.core.y) this.selectedId = CORE_ID;
    else this.selectedId = -1;
    this.audio.play('click');
  }

  private onKey(code: string, e: KeyboardEvent): void {
    if (code === 'Escape') {
      if (this.hud.hasScreen()) {
        if (this.playing && document.getElementById('pausemenu')) {
          this.hud.closeScreens();
          this.paused = false;
        }
        return;
      }
      if (!this.playing) return;
      if (this.buildKind || this.selectedId >= 0) this.cancel();
      else {
        this.paused = true;
        this.hud.showPauseMenu();
      }
      return;
    }
    if (!this.playing || this.hud.hasScreen()) return;
    const w = this.world!;
    const digit = /^Digit([1-8])$/.exec(code) ?? /^Numpad([1-8])$/.exec(code);
    if (digit) {
      const kind = TOWER_ORDER[Number(digit[1]) - 1]!;
      this.setBuild(this.buildKind === kind ? null : kind);
      return;
    }
    switch (code) {
      case 'Enter':
      case 'NumpadEnter':
        this.launch();
        break;
      case 'Space':
      case 'KeyP':
        this.paused = !this.paused;
        break;
      case 'BracketLeft':
        this.speed = Math.max(1, this.speed - 1);
        break;
      case 'BracketRight':
        this.speed = Math.min(3, this.speed + 1);
        break;
      case 'KeyQ':
        this.renderer.rig.rotate(1);
        break;
      case 'KeyE':
        this.renderer.rig.rotate(-1);
        break;
      case 'KeyN':
        this.showNetwork = !this.showNetwork;
        break;
      case 'KeyL':
        this.settings.showPaths = !this.settings.showPaths;
        this.persistence.saveSettings(this.settings);
        break;
      case 'KeyC':
        this.renderer.rig.focus((w.core.x - w.grid.width / 2) * TILE, (w.core.y - w.grid.height / 2) * TILE);
        break;
      case 'KeyH':
        this.hud.showHelp();
        break;
      case 'KeyU':
        if (this.selectedId > 0) this.upgrade(this.selectedId);
        break;
      case 'KeyX':
      case 'Delete':
        if (this.selectedId > 0) this.sell(this.selectedId);
        break;
      case 'KeyT': {
        const s = w.structures.get(this.selectedId);
        if (s && TOWERS[s.kind].armed) {
          const cur = s.pendingDirective ?? s.directive;
          const next = DIRECTIVE_CYCLE[(DIRECTIVE_CYCLE.indexOf(cur) + (e.shiftKey ? DIRECTIVE_CYCLE.length - 1 : 1)) % DIRECTIVE_CYCLE.length]!;
          this.setDirective(s.id, next);
        }
        break;
      }
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ loop

  /** Frame-time samples (ms) for adaptive quality. */
  private frameSamples: number[] = [];
  private qualityCooldown = 0;

  /**
   * Steps graphics quality down when the machine cannot hold ~35 fps, so the game never
   * saturates the GPU. The choice is saved and announced; players can raise it again in Settings.
   */
  private adaptQuality(frameMs: number): void {
    if (this.attract || this.paused || this.hud.hasScreen()) return;
    // Background or unfocused pages get throttled frame callbacks; that is not the GPU struggling.
    if (document.hidden || !document.hasFocus()) {
      this.frameSamples.length = 0;
      return;
    }
    // A single long gap is a stall (tab switch, GC, OS), not sustained load.
    if (frameMs > 250) return;
    if (this.qualityCooldown > 0) {
      this.qualityCooldown--;
      return;
    }
    this.frameSamples.push(frameMs);
    if (this.frameSamples.length < 120) return;
    const sorted = [...this.frameSamples].sort((a, b) => a - b);
    this.frameSamples.length = 0;
    const median = sorted[sorted.length >> 1]!;
    if (median <= 28 || this.settings.quality === 'low') return;
    const next = this.settings.quality === 'high' ? 'medium' : 'low';
    this.settings.quality = next;
    this.persistence.saveSettings(this.settings);
    this.renderer.applyQuality(next);
    this.qualityCooldown = 180;
    this.hud.toast(`Graphics lowered to ${next.toUpperCase()} to keep the game smooth (Settings to change).`);
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    // Cap at ~60 fps: high-refresh monitors would otherwise render 2-3x more frames for no gain.
    if (now - this.last < 1000 / 62) return;
    const frameMs = now - this.last;
    const dt = Math.min(0.1, frameMs / 1000);
    this.last = now;
    if (this.playing) this.adaptQuality(frameMs);
    const w = this.world;
    if (w) {
      this.input.update(dt);
      const running = this.attract ? true : !this.paused && !this.hud.hasScreen();
      if (running) {
        this.acc += dt * (this.attract ? 1 : this.speed);
        let steps = 0;
        while (this.acc >= SIM_DT && steps < MAX_STEPS) {
          w.step(SIM_DT);
          this.acc -= SIM_DT;
          steps++;
        }
        if (steps === MAX_STEPS) this.acc = 0;
      }
      const events = w.drainEvents();
      if (this.attract) {
        // Keep the menu backdrop alive forever.
        if (w.phase === 'build') w.launchWave();
        if (w.phase === 'defeat' || w.phase === 'victory') this.startAttract();
        this.renderer.rig.focus(Math.sin(now / 9000) * 7, Math.cos(now / 13000) * 5);
        this.renderer.handleEvents(events);
      } else {
        this.renderer.handleEvents(events);
        this.audio.handleEvents(events);
        this.hud.handleEvents(events);
        this.checkEnd();
      }
      if (this.selectedId > 0 && !w.structures.has(this.selectedId)) this.selectedId = -1;
      const alpha = running ? this.acc / SIM_DT : 1;
      this.renderer.render(dt, alpha, {
        hoverTile: this.playing ? this.hoverTile : null,
        buildKind: this.playing ? this.buildKind : null,
        selectedId: this.playing ? this.selectedId : -1,
        showNetwork: this.showNetwork,
        showPaths: this.settings.showPaths,
        weather: this.settings.weather,
      });
      if (!this.attract) {
        const g = w.grid;
        const fp = this.renderer.rig.footprint().map((p) => ({ x: p.x / TILE + g.width / 2, y: p.z / TILE + g.height / 2 }));
        this.hud.update(dt, {
          buildKind: this.buildKind,
          selectedId: this.selectedId,
          speed: this.speed,
          paused: this.paused,
          showNetwork: this.showNetwork,
          showPaths: this.settings.showPaths,
          cameraFootprint: fp,
        });
        this.tutorial.update({ world: w, showNetwork: this.showNetwork, directiveChanged: this.directiveChanged, selectedId: this.selectedId });
      }
    }
  }

  private checkEnd(): void {
    const w = this.world!;
    if (this.ended || (w.phase !== 'victory' && w.phase !== 'defeat')) return;
    this.ended = true;
    const won = w.phase === 'victory';
    const progress = this.persistence.recordRun(this.difficulty, Math.min(w.waveIndex + (won ? 0 : 1), w.waves.length), won);
    this.hud.setProgress(progress);
    this.tutorial.stop();
    this.buildKind = null;
    window.setTimeout(() => this.hud.showEnd(won, this.difficulty), 1500);
  }
}

const game = new Game();
// Exposed in development builds for debugging and automated playtests.
if (import.meta.env.DEV) (window as unknown as { breachline: Game }).breachline = game;
