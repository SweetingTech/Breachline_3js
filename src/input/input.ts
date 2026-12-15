/** Keyboard and mouse input. Translates raw DOM events into semantic commands. */

export interface InputHandlers {
  onKey(code: string, e: KeyboardEvent): void;
  onPointerMove(x: number, y: number): void;
  onLeftClick(x: number, y: number, shift: boolean): void;
  onRightClick(): void;
  onPan(dx: number, dz: number): void;
  onRotate(d: number): void;
  onTilt(d: number): void;
  onZoom(factor: number): void;
}

export class Input {
  private held = new Set<string>();
  private dragging: 'none' | 'pan' | 'rotate' = 'none';
  private dragMoved = 0;
  private last = { x: 0, y: 0 };
  private mouse = { x: -1, y: -1, inside: false };
  edgePan = false;
  enabled = true;

  constructor(canvasHost: HTMLElement, private h: InputHandlers) {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      this.held.add(e.code);
      if (!e.repeat) this.h.onKey(e.code, e);
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
    const el = canvasHost;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('mousedown', (e) => {
      this.last = { x: e.clientX, y: e.clientY };
      this.dragMoved = 0;
      if (e.button === 2) this.dragging = 'pan';
      else if (e.button === 1) {
        this.dragging = 'rotate';
        e.preventDefault();
      }
    });
    window.addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      if (this.dragging !== 'none') {
        const dx = e.clientX - this.last.x;
        const dy = e.clientY - this.last.y;
        this.dragMoved += Math.abs(dx) + Math.abs(dy);
        if (this.dragging === 'pan') this.h.onPan(-dx * 0.06, -dy * 0.06);
        else {
          this.h.onRotate(-dx * 0.006);
          this.h.onTilt(dy * 0.004);
        }
        this.last = { x: e.clientX, y: e.clientY };
      }
    });
    el.addEventListener('mousemove', (e) => this.h.onPointerMove(e.clientX, e.clientY));
    el.addEventListener('mouseenter', () => (this.mouse.inside = true));
    el.addEventListener('mouseleave', () => {
      this.mouse.inside = false;
      this.h.onPointerMove(-1, -1);
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2 && this.dragging === 'pan' && this.dragMoved < 6 && e.target instanceof HTMLCanvasElement) this.h.onRightClick();
      this.dragging = 'none';
    });
    el.addEventListener('click', (e) => {
      if (e.button === 0) this.h.onLeftClick(e.clientX, e.clientY, e.shiftKey);
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.h.onZoom(e.deltaY > 0 ? 1.1 : 1 / 1.1);
      },
      { passive: false },
    );
  }

  /** Continuous (held-key) camera controls; call every frame. */
  update(dt: number): void {
    if (!this.enabled) return;
    const k = (c: string) => this.held.has(c);
    const speed = 26 * dt;
    let dx = 0;
    let dz = 0;
    if (k('KeyW') || k('ArrowUp')) dz -= 1;
    if (k('KeyS') || k('ArrowDown')) dz += 1;
    if (k('KeyA') || k('ArrowLeft')) dx -= 1;
    if (k('KeyD') || k('ArrowRight')) dx += 1;
    if (this.edgePan && this.mouse.inside) {
      const m = 12;
      if (this.mouse.x < m) dx -= 1;
      if (this.mouse.x > window.innerWidth - m) dx += 1;
      if (this.mouse.y < m) dz -= 1;
      if (this.mouse.y > window.innerHeight - m) dz += 1;
    }
    if (dx || dz) this.h.onPan(dx * speed, dz * speed);
    if (k('KeyQ')) this.h.onRotate(1.6 * dt);
    if (k('KeyE')) this.h.onRotate(-1.6 * dt);
    if (k('KeyR')) this.h.onTilt(0.8 * dt);
    if (k('KeyF')) this.h.onTilt(-0.8 * dt);
    if (k('Equal') || k('NumpadAdd')) this.h.onZoom(1 - dt * 1.5);
    if (k('Minus') || k('NumpadSubtract')) this.h.onZoom(1 + dt * 1.5);
  }
}
