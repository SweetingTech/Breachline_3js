import * as THREE from 'three';

/** True isometric elevation: all three world axes are foreshortened equally (about 35.26 degrees). */
const ISO_PITCH = Math.atan(1 / Math.SQRT2);
/** Distance from the focus point. Orthographic size ignores it; it only has to clear the scenery. */
const CAMERA_DISTANCE = 160;
/** Lifts the focus above screen centre, into the space the bottom HUD panels leave free. */
const HUD_LIFT = 0.07;
const QUARTER = Math.PI / 2;

/**
 * Orthographic isometric camera. The elevation is fixed and the heading snaps to the four diagonals,
 * so the board always reads as an isometric tile map. Pan, zoom and quarter turns are eased.
 */
export class CameraRig {
  readonly camera: THREE.OrthographicCamera;
  target = new THREE.Vector3();
  /** Visible height of the view plane, in world units. */
  viewSize = 49;
  bounds = new THREE.Box2(new THREE.Vector2(-30, -22), new THREE.Vector2(30, 22));
  shake = 0;
  private yaw = -Math.PI / 4;
  private cur = { target: new THREE.Vector3(), yaw: -Math.PI / 4, viewSize: 60 };

  constructor(private aspect: number) {
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400);
    this.update(0);
  }

  /** Eased heading currently on screen; lights follow it so faces keep the same tones in every view. */
  get heading(): number {
    return this.cur.yaw;
  }
  /** Eased visible height, in world units. */
  get visibleHeight(): number {
    return this.cur.viewSize;
  }
  get turning(): boolean {
    return Math.abs(this.yaw - this.cur.yaw) > 0.001;
  }

  setAspect(aspect: number): void {
    this.aspect = aspect;
    this.applyProjection();
  }

  /** Pans in screen directions at a speed proportional to the zoom level. */
  pan(dx: number, dz: number): void {
    const s = this.viewSize / 28;
    this.move(dx * s, dz * s);
  }
  /** Pans by a pointer drag so the ground stays under the cursor. */
  panPixels(dx: number, dy: number, viewportHeight: number): void {
    const unitsPerPixel = this.cur.viewSize / Math.max(1, viewportHeight);
    this.move(dx * unitsPerPixel, (dy * unitsPerPixel) / Math.sin(ISO_PITCH));
  }
  private move(right: number, down: number): void {
    // Screen-right on the ground is (cos, -sin); screen-down is (sin, cos).
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    this.target.x = THREE.MathUtils.clamp(this.target.x + right * cos + down * sin, this.bounds.min.x, this.bounds.max.x);
    this.target.z = THREE.MathUtils.clamp(this.target.z - right * sin + down * cos, this.bounds.min.y, this.bounds.max.y);
  }
  /** Turns the view by whole quarter turns. */
  rotate(quarterTurns: number): void {
    this.yaw += quarterTurns * QUARTER;
  }
  zoom(factor: number): void {
    this.viewSize = THREE.MathUtils.clamp(this.viewSize * factor, 12, 64);
  }
  focus(x: number, z: number): void {
    this.target.set(x, 0, z);
  }

  private applyProjection(): void {
    const h = this.cur.viewSize / 2;
    this.camera.top = h * (1 - HUD_LIFT);
    this.camera.bottom = -h * (1 + HUD_LIFT);
    this.camera.right = h * this.aspect;
    this.camera.left = -h * this.aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 8);
    this.cur.target.lerp(this.target, k);
    this.cur.yaw += (this.yaw - this.cur.yaw) * k;
    this.cur.viewSize += (this.viewSize - this.cur.viewSize) * k;
    const { target, yaw } = this.cur;
    const flat = Math.cos(ISO_PITCH) * CAMERA_DISTANCE;
    this.camera.position.set(target.x + Math.sin(yaw) * flat, Math.sin(ISO_PITCH) * CAMERA_DISTANCE, target.z + Math.cos(yaw) * flat);
    this.camera.lookAt(target);
    if (this.shake > 0) {
      // Offset after aiming: a sideways jolt, never a tilt out of the isometric projection.
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.applyProjection();
    this.camera.updateMatrixWorld();
  }

  /** Ground-plane footprint of the view, for the minimap. */
  footprint(): THREE.Vector3[] {
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const out: THREE.Vector3[] = [];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ray.setFromCamera(new THREE.Vector2(x!, y!), this.camera);
      const p = new THREE.Vector3();
      if (ray.ray.intersectPlane(plane, p)) out.push(p);
    }
    return out;
  }
}
