import * as THREE from 'three';
import { toonGradient } from './textures';

const MAX_COINS = 140;
/** Seconds a coin spends popping out and settling before it flies home. */
const SETTLE = 0.5;

interface Coin {
  active: boolean;
  /** Negative while waiting its turn, so a pile leaves as a stream. */
  age: number;
  flight: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  from: THREE.Vector3;
  floor: number;
  spin: number;
}

/** Credits knocked out of destroyed enemies: they pop, bounce, then arc home to the command core. */
export class CoinStream {
  readonly mesh: THREE.InstancedMesh;
  private coins: Coin[] = [];
  private next = 0;

  constructor(private onArrive: (at: THREE.Vector3) => void) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.2, 0.2, 0.07, 8).rotateX(Math.PI / 2),
      new THREE.MeshToonMaterial({ color: 0xffc83a, emissive: 0x6a3c00, gradientMap: toonGradient() }),
      MAX_COINS,
    );
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    for (let i = 0; i < MAX_COINS; i++) {
      this.coins.push({ active: false, age: 0, flight: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), from: new THREE.Vector3(), floor: 0, spin: 0 });
    }
  }

  drop(at: THREE.Vector3, count: number, floor: number, home: THREE.Vector3): void {
    for (let i = 0; i < count; i++) {
      const c = this.coins[this.next]!;
      this.next = (this.next + 1) % MAX_COINS;
      const a = Math.random() * Math.PI * 2;
      const sp = 0.8 + Math.random() * 1.6;
      c.active = true;
      c.age = -i * 0.035;
      // Long trips take longer, but only slightly: the reward should land while the kill is fresh.
      c.flight = 0.45 + Math.min(0.5, at.distanceTo(home) / 90);
      c.pos.copy(at);
      c.vel.set(Math.cos(a) * sp, 4 + Math.random() * 2, Math.sin(a) * sp);
      c.floor = floor + 0.2;
      c.spin = Math.random() * 6;
    }
  }

  update(dt: number, home: THREE.Vector3): void {
    let n = 0;
    for (const c of this.coins) {
      if (!c.active) continue;
      const settling = c.age < SETTLE;
      c.age += dt;
      if (c.age < 0) continue;
      let scale = 1;
      if (c.age < SETTLE) {
        c.vel.y -= 20 * dt;
        c.pos.addScaledVector(c.vel, dt);
        if (c.pos.y < c.floor) {
          c.pos.y = c.floor;
          c.vel.set(c.vel.x * 0.5, Math.abs(c.vel.y) * 0.4, c.vel.z * 0.5);
        }
      } else {
        if (settling) c.from.copy(c.pos);
        const t = Math.min(1, (c.age - SETTLE) / c.flight);
        const k = t * t;
        c.pos.lerpVectors(c.from, home, k);
        c.pos.y += Math.sin(k * Math.PI) * 2.2;
        scale = 1 - Math.max(0, t - 0.85) * 4;
        if (t >= 1) {
          c.active = false;
          this.onArrive(home);
          continue;
        }
      }
      _m.compose(c.pos, _q.setFromAxisAngle(_up, c.spin + c.age * 11), _s.setScalar(scale));
      this.mesh.setMatrixAt(n++, _m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
