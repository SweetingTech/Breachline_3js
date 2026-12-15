import * as THREE from 'three';
import { beamTexture, glowTexture, textTexture } from './textures';

/** Pooled transient visual effects: explosions, smoke, shockwaves, upgrade beams, popups, sparks. */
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
  private beams: { group: THREE.Group; mats: THREE.MeshBasicMaterial[]; life: number; max: number; tier: number }[] = [];
  private popups: { sprite: THREE.Sprite; life: number; max: number; rise: number }[] = [];
  private smoke: { sprite: THREE.Sprite; life: number; max: number; size: number; vy: number }[] = [];
  private shock: { mesh: THREE.Mesh; life: number; max: number; size: number }[] = [];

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

    // Upgrade beams: a light column, a rising halo and an expanding floor ring.
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0);
    const haloGeo = new THREE.TorusGeometry(1, 0.06, 8, 48).rotateX(Math.PI / 2);
    const btex = beamTexture();
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      const mk = (map?: THREE.Texture) =>
        new THREE.MeshBasicMaterial({ color: 0xffffff, map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const mats = [mk(btex), mk(), mk(), mk(btex)];
      const column = new THREE.Mesh(beamGeo, mats[0]);
      const halo1 = new THREE.Mesh(haloGeo, mats[1]);
      const halo2 = new THREE.Mesh(haloGeo, mats[2]);
      const core = new THREE.Mesh(beamGeo, mats[3]);
      g.add(column, halo1, halo2, core);
      g.visible = false;
      this.group.add(g);
      this.beams.push({ group: g, mats, life: 0, max: 1, tier: 1 });
    }
    for (let i = 0; i < 48; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false }));
      sp.renderOrder = 20;
      sp.visible = false;
      this.group.add(sp);
      this.popups.push({ sprite: sp, life: 0, max: 1, rise: 2 });
    }
    for (let i = 0; i < 64; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, color: 0x2a2a2e, transparent: true, depthWrite: false }));
      sp.visible = false;
      this.group.add(sp);
      this.smoke.push({ sprite: sp, life: 0, max: 1, size: 1, vy: 1 });
    }
    const shockGeo = new THREE.RingGeometry(0.7, 1, 64).rotateX(-Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(shockGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false;
      this.group.add(m);
      this.shock.push({ mesh: m, life: 0, max: 1, size: 1 });
    }
  }

  /** Upgrade celebration: a light column scaled by tier, rising halos, sparks and a shockwave. */
  upgradeBeam(pos: THREE.Vector3, color: number, tier: number): void {
    const b = this.beams.find((x) => x.life <= 0) ?? this.beams[0]!;
    b.life = b.max = 1.3 + tier * 0.2;
    b.tier = tier;
    b.group.position.copy(pos);
    b.group.visible = true;
    const c = new THREE.Color(color);
    b.mats[0]!.color.copy(c);
    b.mats[1]!.color.copy(c).multiplyScalar(1.6);
    b.mats[2]!.color.set(tier >= 3 ? 0xffd36b : 0xffffff);
    b.mats[3]!.color.set(0xffffff);
    this.shockwave(pos, 2.4 + tier * 0.8, color, 0.7);
    this.sparks(pos.clone().setY(0.8), 30 + tier * 15, color, 5 + tier);
    this.sparks(pos.clone().setY(1.4), 15, tier >= 3 ? 0xffd36b : 0xffffff, 4);
    this.flash(pos.clone().setY(1.2), 4 + tier * 1.5, color, 0.35);
  }

  /** Floating text that rises and fades (credit rewards, status). */
  popup(pos: THREE.Vector3, text: string, color = '#ffd84d', scale = 1, duration = 1.1): void {
    const p = this.popups.find((x) => x.life <= 0) ?? this.popups[0]!;
    p.life = p.max = duration;
    p.rise = 1.6 + scale;
    p.sprite.material.map = textTexture(text, color);
    p.sprite.material.needsUpdate = true;
    p.sprite.position.copy(pos);
    p.sprite.scale.set(2.4 * scale, 0.9 * scale, 1);
    p.sprite.visible = true;
  }

  /** Billowing smoke puffs for explosions and wreckage. */
  puff(pos: THREE.Vector3, n: number, size: number): void {
    for (let i = 0; i < n; i++) {
      const s = this.smoke.find((x) => x.life <= 0);
      if (!s) return;
      s.life = s.max = 0.9 + Math.random() * 0.9;
      s.size = size * (0.7 + Math.random() * 0.6);
      s.vy = 0.8 + Math.random() * 1.2;
      s.sprite.position.set(pos.x + (Math.random() - 0.5) * size, pos.y, pos.z + (Math.random() - 0.5) * size);
      s.sprite.visible = true;
    }
  }

  /** Flat ground shockwave. */
  shockwave(pos: THREE.Vector3, radius: number, color: number, duration = 0.5): void {
    const s = this.shock.find((x) => x.life <= 0) ?? this.shock[0]!;
    s.life = s.max = duration;
    s.size = radius;
    s.mesh.position.set(pos.x, 0.1, pos.z);
    (s.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    s.mesh.visible = true;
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
    this.sparks(pos, Math.round(6 + size * 6), 0xfff0c0, 6 + size * 3);
    if (size > 0.9) {
      this.puff(pos, Math.min(6, Math.round(size * 2)), size * 1.2);
      this.shockwave(pos, size * 2.2, color, 0.35);
    }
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
    for (const b of this.beams) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const t = 1 - b.life / b.max;
      const fade = t < 0.15 ? t / 0.15 : Math.max(0, 1 - (t - 0.15) / 0.85);
      const [column, halo1, halo2, core] = b.group.children as THREE.Mesh[];
      const h = 6 + b.tier * 3;
      const r = 1.1 + b.tier * 0.15;
      column!.scale.set(r * (1 - t * 0.5), h * Math.min(1, t * 5), r * (1 - t * 0.5));
      core!.scale.set(0.25, h * 1.2 * Math.min(1, t * 6), 0.25);
      halo1!.position.y = 0.3 + t * h * 0.6;
      halo1!.scale.setScalar(r * 1.2 * (1 - t * 0.4));
      halo2!.position.y = 0.3 + ((t * 1.7) % 1) * h * 0.4;
      halo2!.scale.setScalar(r * 0.9);
      b.mats[0]!.opacity = fade * 0.35;
      b.mats[1]!.opacity = fade;
      b.mats[2]!.opacity = fade * 0.8;
      b.mats[3]!.opacity = fade * 0.6;
      if (b.life <= 0) b.group.visible = false;
    }
    for (const p of this.popups) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const t = 1 - p.life / p.max;
      p.sprite.position.y += dt * p.rise * (1 - t);
      p.sprite.material.opacity = t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3);
      if (p.life <= 0) p.sprite.visible = false;
    }
    for (const s of this.smoke) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const t = 1 - s.life / s.max;
      s.sprite.position.y += s.vy * dt;
      s.sprite.scale.setScalar(s.size * (0.6 + t * 1.6));
      s.sprite.material.opacity = Math.max(0, (1 - t) * 0.55);
      if (s.life <= 0) s.sprite.visible = false;
    }
    for (const s of this.shock) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const t = 1 - s.life / s.max;
      s.mesh.scale.setScalar(s.size * (0.1 + t * 0.9));
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t) * 0.9;
      if (s.life <= 0) s.mesh.visible = false;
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
