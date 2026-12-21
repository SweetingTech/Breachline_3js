import type { World } from '../sim/world';

export interface TutorialState {
  world: World;
  showNetwork: boolean;
  directiveChanged: boolean;
  selectedId: number;
}

interface Step {
  title: string;
  text: string;
  /** Element to highlight. */
  highlight?: string;
  /** Advance automatically when this returns true. If absent a Next button is shown. */
  done?: (s: TutorialState) => boolean;
}

const has = (w: World, kind: string) => [...w.structures.values()].some((s) => s.kind === kind);

export const STEPS: Step[] = [
  {
    title: 'Welcome, Architect',
    text: 'The Incursion will march down the red-lit roads toward your Command Core (east). Pan with WASD or right-drag, rotate with Q/E, zoom with the wheel.',
  },
  {
    title: 'Deploy point defense',
    text: 'Press 1 (or click Sentinel) and place it on a plate tile beside the road junction in the middle of the map. Dashed lines preview the network links it will form. If it shows AUTONOMOUS it is out of link range of the core — the next step fixes that.',
    highlight: '#build',
    done: (s) => has(s.world, 'sentinel'),
  },
  {
    title: 'Everything is a network node',
    text: 'Cyan links mean a structure is connected to the core: it shares sensor contacts, draws core power and obeys your orders. Build an Overwatch (5) — a long-range relay and radar that extends the network and marks targets.',
    highlight: '#build',
    done: (s) => has(s.world, 'overwatch'),
  },
  {
    title: 'See the architecture',
    text: 'Press N to show comms ranges. The Network Topology panel (bottom right) highlights any single point of failure — a node whose loss cuts others off from the core.',
    highlight: '#netpanel',
    done: (s) => s.showNetwork,
  },
  {
    title: 'Give orders',
    text: 'Click your Sentinel, then pick a directive in the Inspection panel. The Targeting logic box explains every decision the tower makes.',
    highlight: '#inspect',
    done: (s) => s.directiveChanged,
  },
  {
    title: 'Artillery needs intel',
    text: 'A Longshot (2) has 9-tile guns but only 3.5-tile eyes. Linked to an Overwatch it fires on anything the network sees. Cut off, it is nearly blind. Build one within link range of your network.',
    highlight: '#build',
    done: (s) => has(s.world, 'longshot'),
  },
  {
    title: 'Read the intel, then launch',
    text: 'The Wave Intelligence panel lists the incoming composition. From wave 4 the Incursion studies your tactics and may field counter-units — it always warns you here first. Press Enter to launch.',
    highlight: '#intel',
    done: (s) => s.world.phase === 'combat',
  },
  {
    title: 'Graceful degradation',
    text: 'If a relay falls or a disruptor cuts a link, structures turn orange: they keep fighting on local sensors and their last directives, at battery power. Watch Core Power in the top bar: if demand exceeds supply your sector browns out (slower fire, lightning icons); surplus supply overcharges it, up to +25% speed. Reactors (7) add supply; Fabricators (8) produce credits and munitions. Good luck.',
  },
];

/** Interactive, condition-driven tutorial overlay. */
export class Tutorial {
  private idx = 0;
  private el: HTMLElement;
  active = false;
  private lastHl: Element | null = null;

  constructor(root: HTMLElement, private onFinish: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'panel hidden';
    this.el.id = 'tutorial';
    root.appendChild(this.el);
  }

  start(): void {
    this.active = true;
    this.idx = 0;
    this.render();
  }

  stop(): void {
    this.active = false;
    this.el.classList.add('hidden');
    this.lastHl?.classList.remove('pulse-hl');
    this.lastHl = null;
  }

  private next(): void {
    this.idx++;
    if (this.idx >= STEPS.length) {
      this.stop();
      this.onFinish();
      return;
    }
    this.render();
  }

  private render(): void {
    const s = STEPS[this.idx]!;
    this.el.classList.remove('hidden');
    this.el.innerHTML = `<div class="step">BRIEFING ${this.idx + 1} / ${STEPS.length}</div><h4>${s.title}</h4><p>${s.text}</p>
      <div class="row"><button class="btn" data-t="skip">Skip tutorial</button>${s.done ? '' : `<button class="btn primary" data-t="next">${this.idx === STEPS.length - 1 ? 'Finish' : 'Next'}</button>`}</div>`;
    this.el.querySelector<HTMLElement>('[data-t="skip"]')!.onclick = () => {
      this.stop();
      this.onFinish();
    };
    const n = this.el.querySelector<HTMLElement>('[data-t="next"]');
    if (n) n.onclick = () => this.next();
    this.lastHl?.classList.remove('pulse-hl');
    this.lastHl = s.highlight ? document.querySelector(s.highlight) : null;
    this.lastHl?.classList.add('pulse-hl');
  }

  update(state: TutorialState): void {
    if (!this.active) return;
    const s = STEPS[this.idx]!;
    if (s.done?.(state)) this.next();
  }
}
