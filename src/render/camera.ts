import * as THREE from 'three';

/** Smoothed isometric-style orbit camera: pan, rotate, zoom, with cinematic easing. */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  target = new THREE.Vector3();
  yaw = -0.6;
  pitch = 0.92;
  distance = 60;
  private cur = { target: new THREE.Vector3(), yaw: -0.6, pitch: 0.92, distance: 70 };
  bounds = new THREE.Box2(new THREE.Vector2(-30, -22), new THREE.Vector2(30, 22));
  shake = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.5, 600);
    this.cur.target.copy(this.target);
  }

  pan(dx: number, dz: number): void {
    // Move relative to the camera yaw so W always pushes "up the screen".
    const s = this.distance / 40;
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    // Screen-right on the ground is (cos, -sin); screen-down is (sin, cos).
    this.target.x += (dx * cos + dz * sin) * s;
    this.target.z += (-dx * sin + dz * cos) * s;
    this.target.x = THREE.MathUtils.clamp(this.target.x, this.bounds.min.x, this.bounds.max.x);
    this.target.z = THREE.MathUtils.clamp(this.target.z, this.bounds.min.y, this.bounds.max.y);
  }
  rotate(d: number): void {
    this.yaw += d;
  }
  tilt(d: number): void {
    this.pitch = THREE.MathUtils.clamp(this.pitch + d, 0.45, 1.35);
  }
  zoom(factor: number): void {
    this.distance = THREE.MathUtils.clamp(this.distance * factor, 14, 85);
  }
  focus(x: number, z: number): void {
    this.target.set(x, 0, z);
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 8);
    this.cur.target.lerp(this.target, k);
    this.cur.yaw += (this.yaw - this.cur.yaw) * k;
    this.cur.pitch += (this.pitch - this.cur.pitch) * k;
    this.cur.distance += (this.distance - this.cur.distance) * (1 - Math.exp(-dt * 5));
    const { target, yaw, pitch, distance } = this.cur;
    const off = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch) * distance,
      Math.sin(pitch) * distance,
      Math.cos(yaw) * Math.cos(pitch) * distance,
    );
    this.camera.position.copy(target).add(off);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.camera.lookAt(target);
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
