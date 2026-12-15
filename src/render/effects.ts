import * as THREE from 'three';
import { glowTexture } from './textures';

/** Pooled transient visual effects: explosions, pulse rings, spark particles, flashes. */
export class Effects {
  readonly group = new THREE.Group();
  private blasts: { mesh: THREE.Mesh; life: number; max: number; size: number }[] = [];
  private rings: { mesh: THREE.Mesh; life: number; max: number; size: number }[] = [];
  private flashes: { sprite: THREE.Sprite; life: number; max: number; size: number }[] = [];
  private sparkCount = 1500;
  private sparkPos: Float32Array;
  private sparkCol: Float32Array;
  private sparkVel: Float32Array;
  private sparkLife: Float32Array;
  private sparkGeo: THREE.BufferGeometry;
  private nextSpark = 0;
  private tex = glowTexture();

  constructor() {
    const blastGeo = new THREE.IcosahedronGeometry(1, 2);
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(
        blastGeo,
        new THREE.MeshBasicMaterial({ color: 0xffaa33, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      m.visible = false;
      this.group.add(m);
      this.blasts.push({ mesh: m, life: 0, max: 1, size: 1 });
    }
    const ringGeo = new THREE.RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: 0xb066ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      );
      m.visible = false;
      this.group.add(m);
      this.rings.push({ mesh: m, life: 0, max: 1, size: 1 });
    }
    for (let i = 0; i < 64; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.tex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      s.visible = false;
      this.group.add(s);
      this.flashes.push({ sprite: s, life: 0, max: 1, size: 1 });
    }
    this.sparkPos = new Float32Array(this.sparkCount * 3).fill(-999);
    this.sparkCol = new Float32Array(this.sparkCount * 3);
    this.sparkVel = new Float32Array(this.sparkCount * 3);
    this.sparkLife = new Float32Array(this.sparkCount);
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    const pts = new THREE.Points(
      this.sparkGeo,
      new THREE.PointsMaterial({
        size: 0.35,
        map: this.tex,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    pts.frustumCulled = false;
    this.group.add(pts);
  }

  explosion(pos: THREE.Vector3, size: number, color = 0xffaa33): void {
    const b = this.blasts.find((x) => x.life <= 0) ?? this.blasts[0]!;
    b.life = b.max = 0.45 + size * 0.08;
    b.size = size;
    b.mesh.position.copy(pos);
    (b.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    b.mesh.visible = true;
    this.flash(pos, size * 3, color, 0.25);
    this.sparks(pos, Math.round(10 + size * 14), color, 4 + size * 3);
  }

  ring(pos: THREE.Vector3, radius: number, color: number, duration = 0.6): void {
    const r = this.rings.find((x) => x.life <= 0) ?? this.rings[0]!;
    r.life = r.max = duration;
    r.size = radius;
    r.mesh.position.copy(pos);
    r.mesh.position.y = 0.15;
    (r.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    r.mesh.visible = true;
  }

  flash(pos: THREE.Vector3, size: number, color: number, duration = 0.08): void {
    const f = this.flashes.find((x) => x.life <= 0) ?? this.flashes[0]!;
    f.life = f.max = duration;
    f.size = size;
    f.sprite.position.copy(pos);
    f.sprite.material.color.setHex(color);
    f.sprite.visible = true;
  }

  sparks(pos: THREE.Vector3, n: number, color: number, speed: number): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const k = this.nextSpark;
      this.nextSpark = (this.nextSpark + 1) % this.sparkCount;
      this.sparkPos[k * 3] = pos.x;
      this.sparkPos[k * 3 + 1] = pos.y;
      this.sparkPos[k * 3 + 2] = pos.z;
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      const sp = speed * (0.3 + Math.random() * 0.7);
      this.sparkVel[k * 3] = Math.cos(a) * sp * (1 - up * 0.5);
      this.sparkVel[k * 3 + 1] = up * sp * 1.2;
      this.sparkVel[k * 3 + 2] = Math.sin(a) * sp * (1 - up * 0.5);
      this.sparkLife[k] = 0.4 + Math.random() * 0.5;
      this.sparkCol[k * 3] = c.r;
      this.sparkCol[k * 3 + 1] = c.g;
      this.sparkCol[k * 3 + 2] = c.b;
    }
  }

  update(dt: number): void {
    for (const b of this.blasts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const t = 1 - b.life / b.max;
      b.mesh.scale.setScalar(b.size * (0.3 + t * 0.9));
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t) * 0.9;
      if (b.life <= 0) b.mesh.visible = false;
    }
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      const t = 1 - r.life / r.max;
      r.mesh.scale.setScalar(r.size * (0.15 + t * 0.85));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t);
      if (r.life <= 0) r.mesh.visible = false;
    }
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      const t = 1 - f.life / f.max;
      f.sprite.scale.setScalar(f.size * (1 - t * 0.5));
      f.sprite.material.opacity = Math.max(0, 1 - t);
      if (f.life <= 0) f.sprite.visible = false;
    }
    for (let k = 0; k < this.sparkCount; k++) {
      if (this.sparkLife[k]! <= 0) continue;
      this.sparkLife[k]! -= dt;
      this.sparkVel[k * 3 + 1]! -= 14 * dt;
      this.sparkPos[k * 3]! += this.sparkVel[k * 3]! * dt;
      this.sparkPos[k * 3 + 1] = Math.max(0.05, this.sparkPos[k * 3 + 1]! + this.sparkVel[k * 3 + 1]! * dt);
      this.sparkPos[k * 3 + 2]! += this.sparkVel[k * 3 + 2]! * dt;
      const fade = Math.max(0, Math.min(1, this.sparkLife[k]! * 2));
      this.sparkCol[k * 3]! *= 0.97 + 0.03 * fade;
      this.sparkCol[k * 3 + 1]! *= 0.95 + 0.05 * fade;
      this.sparkCol[k * 3 + 2]! *= 0.95 + 0.05 * fade;
      if (this.sparkLife[k]! <= 0) this.sparkPos[k * 3 + 1] = -999;
    }
    this.sparkGeo.attributes.position!.needsUpdate = true;
    this.sparkGeo.attributes.color!.needsUpdate = true;
  }
}
