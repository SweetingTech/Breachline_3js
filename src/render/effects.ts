import * as THREE from 'three';
import { CoinStream } from './pickups';
import { PixelFx, Shape } from './pixelfx';
import { beamTexture, glowTexture, textTexture } from './textures';

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const DEBRIS = [0x8a98c2, 0x5c6b90, 0x3b4260];
const DUST = 0x6d78a0;

/** Pooled transient visual effects: explosions, muzzle flashes, lightning, shockwaves, beams, popups. */
export class Effects {
  readonly group = new THREE.Group();
  private fx = new PixelFx();
  private coins = new CoinStream((at) => {
    this.motes(at, 3, 0xffd84d, 0.4, 2.5);
    this.fx.sprite(Shape.Star, _v.copy(at).add(_w.set(rand(-0.5, 0.5), rand(-0.6, 0.6), rand(-0.5, 0.5))), { life: 0.16, size: 0.5, color: 0xffd84d, dir: _w.set(1, 1, 0) });
  });
  /** Where collected credits fly to. */
  private home = new THREE.Vector3();
  /** Actions waiting to fire, for staged blasts. */
  private queue: { t: number; run: () => void }[] = [];
  private rings: { mesh: THREE.Mesh; life: number; max: number; size: number }[] = [];
  private flashes: { sprite: THREE.Sprite; life: number; max: number; size: number }[] = [];
  private sparkCount = 1500;
  private sparkPos: Float32Array;
  private sparkCol: Float32Array;
  private sparkVel: Float32Array;
  private sparkLife: Float32Array;
  private sparkGeo: THREE.BufferGeometry;
  private sparkMat: THREE.PointsMaterial;
  private nextSpark = 0;
  private tex = glowTexture();
  private beams: { group: THREE.Group; mats: THREE.MeshBasicMaterial[]; life: number; max: number; tier: number }[] = [];
  private popups: { sprite: THREE.Sprite; life: number; max: number; rise: number }[] = [];
  private shock: { mesh: THREE.Mesh; life: number; max: number; size: number }[] = [];

  constructor() {
    this.group.add(this.fx.group, this.coins.mesh);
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
    this.sparkMat = new THREE.PointsMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    });
    const pts = new THREE.Points(this.sparkGeo, this.sparkMat);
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

  /** Billowing cel-shaded smoke or dust. */
  puff(pos: THREE.Vector3, n: number, size: number, color = DUST): void {
    for (let i = 0; i < n; i++) {
      _v.set(pos.x + rand(-0.5, 0.5) * size, pos.y + rand(0, 0.3) * size, pos.z + rand(-0.5, 0.5) * size);
      _w.set(rand(-0.6, 0.6), rand(0.6, 1.8), rand(-0.6, 0.6));
      this.fx.sprite(Shape.Smoke, _v, { life: rand(0.6, 1.2), size: size * rand(0.25, 0.42), grow: 1.7, color, vel: _w, drag: 1.2 });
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

  /**
   * A blast: white-hot star, fireball puffs cooling into smoke, and debris thrown in arcs. Large ones
   * roll dust outwards. `floor` is the ground height below it; pass `scorch` for blasts at ground level.
   */
  explosion(pos: THREE.Vector3, size: number, color = 0xff8a2a, floor = 0, scorch = false): void {
    const at = pos.clone();
    this.fx.sprite(Shape.Star, at, { life: 0.13, size: size * 1.7, grow: 1.25, color, dir: _w.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)) });
    const puffs = Math.min(20, Math.round(4 + size * 4));
    for (let i = 0; i < puffs; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = rand(0.1, 1);
      _w.set(Math.cos(a) * out, rand(0.2, 1.1), Math.sin(a) * out);
      _v.copy(at).addScaledVector(_w, size * 0.3);
      _w.multiplyScalar(size * 2.4);
      this.fx.sprite(Shape.Fire, _v, { life: rand(0.4, 0.75) + size * 0.07, size: size * rand(0.26, 0.46), grow: 1.55, color, vel: _w, drag: 3.2, delay: rand(0, 0.07) });
    }
    const chunks = Math.min(18, Math.round(2 + size * 3.5));
    for (let i = 0; i < chunks; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(1.5, 4) * (0.7 + size * 0.35);
      const k = rand(0.09, 0.19) * (0.8 + size * 0.2);
      this.fx.chunk(at, _w.set(Math.cos(a) * sp, rand(3, 7) * (0.8 + size * 0.12), Math.sin(a) * sp), i % 3 ? DEBRIS[i % DEBRIS.length]! : color, [k, k * 0.7, k], floor, rand(0.6, 1.2));
    }
    this.flash(at, size * 1.8, color, 0.1);
    this.sparks(at, Math.round(5 + size * 6), color, 4 + size * 2);
    if (size > 0.9) {
      const rolls = Math.min(14, Math.round(4 + size * 3));
      for (let i = 0; i < rolls; i++) {
        const a = ((i + Math.random()) / rolls) * Math.PI * 2;
        _w.set(Math.cos(a), 0.08, Math.sin(a)).multiplyScalar(size * rand(2.2, 3.4));
        _v.set(at.x, floor + 0.2, at.z).addScaledVector(_w, 0.08);
        this.fx.sprite(Shape.Smoke, _v, { life: rand(0.45, 0.8), size: size * rand(0.14, 0.24), grow: 1.8, color: DUST, vel: _w, drag: 3.5, delay: 0.04 });
      }
      this.shockwave(at, size * 2.2, color, 0.35);
    }
    if (scorch) this.fx.scorch(at, floor, size * 1.15);
  }

  /** Boss death: a chain of blasts across the hull, then the main one. */
  bigExplosion(pos: THREE.Vector3, size: number, color: number, floor: number): void {
    const at = pos.clone();
    for (let i = 0; i < 5; i++) {
      const p = at.clone().add(_v.set(rand(-1, 1) * size * 0.45, rand(0, 0.4) * size, rand(-1, 1) * size * 0.45));
      this.queue.push({ t: i * 0.09, run: () => this.explosion(p, size * rand(0.2, 0.34), 0xff8a2a, floor) });
    }
    this.queue.push({ t: 0.48, run: () => this.explosion(at, size, color, floor, true) });
  }

  /** Gun flash: star, jet, barrel smoke and an ejected casing. `dir` is the horizontal aim. */
  muzzle(pos: THREE.Vector3, dir: THREE.Vector3, heavy: boolean, color: number, floor: number): void {
    const k = heavy ? 2.1 : 1;
    this.fx.sprite(Shape.Jet, pos, { life: heavy ? 0.13 : 0.075, size: 0.85 * k, color, dir });
    this.fx.sprite(Shape.Star, pos, { life: heavy ? 0.11 : 0.06, size: 0.52 * k, color, dir });
    if (heavy) {
      for (let i = 0; i < 5; i++) {
        _w.copy(dir).multiplyScalar(rand(0.6, 3)).add(_v.set(rand(-0.5, 0.5), rand(0.3, 1.1), rand(-0.5, 0.5)));
        this.fx.sprite(Shape.Smoke, pos, { life: rand(0.5, 0.95), size: rand(0.2, 0.34), grow: 1.9, color: 0x7c86ab, vel: _w, drag: 2.6, delay: 0.05 + i * 0.02 });
      }
    } else if (Math.random() < 0.35) {
      this.fx.sprite(Shape.Smoke, pos, { life: 0.4, size: 0.14, grow: 1.8, color: 0x8c96ba, vel: _w.set(0, 1, 0), drag: 1 });
    }
    // The casing leaves sideways from the breech.
    const c = heavy ? 0.13 : 0.075;
    _v.copy(pos).addScaledVector(dir, heavy ? -1.9 : -1.1);
    _w.set(-dir.z * rand(1.2, 2.2), rand(2.4, 3.6), dir.x * rand(1.2, 2.2));
    this.fx.chunk(_v, _w, 0xffc24a, [c * 2, c, c], floor, heavy ? 1.6 : 0.9);
  }

  /** Bullet hit. Armoured targets shed no chips: the round skips off in a long hot streak. */
  impact(pos: THREE.Vector3, color: number, armored: boolean, floor: number): void {
    this.fx.sprite(Shape.Star, pos, { life: 0.09, size: armored ? 0.5 : 0.42, color: armored ? 0xffb347 : color, dir: _w.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)) });
    const streaks = armored ? 2 : 3;
    for (let i = 0; i < streaks; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = armored ? rand(9, 14) : rand(3, 6);
      _w.set(Math.cos(a) * sp, rand(0.25, 0.7) * sp, Math.sin(a) * sp);
      this.fx.sprite(Shape.Streak, pos, { life: armored ? 0.2 : 0.17, size: armored ? 0.8 : 0.4, color: armored ? 0xffb347 : color, vel: _w, gravity: armored ? 6 : 14 });
    }
    if (!armored && Math.random() < 0.6) {
      this.fx.chunk(pos, _w.set(rand(-2.5, 2.5), rand(2, 4), rand(-2.5, 2.5)), color, [0.1, 0.06, 0.08], floor, 0.55);
    }
  }

  /** Forked lightning between two points. */
  lightning(a: THREE.Vector3, b: THREE.Vector3, color: number, width = 0.09, life = 0.28): void {
    this.fx.bolt(a, b, color, width, life);
  }

  /** Electric strike landing on a target: a star and a few streaks. */
  zap(pos: THREE.Vector3, color: number): void {
    this.fx.sprite(Shape.Star, pos, { life: 0.16, size: 0.6, color, dir: _w.set(1, 1, 0) });
    this.sparks(pos, 3, color, 3);
  }

  /** Small arcs crawling over a disabled structure. */
  crackle(pos: THREE.Vector3, radius: number, color: number): void {
    const a = Math.random() * Math.PI * 2;
    const b = a + rand(0.8, 2.2);
    _v.set(pos.x + Math.cos(a) * radius, pos.y + rand(0.2, 1.5), pos.z + Math.sin(a) * radius);
    _w.set(pos.x + Math.cos(b) * radius, pos.y + rand(0.2, 1.5), pos.z + Math.sin(b) * radius);
    this.fx.bolt(_v, _w, color, 0.055, 0.14);
  }

  setHome(at: THREE.Vector3): void {
    this.home.copy(at);
  }

  /** Credits popping out of a kill and flying home. */
  dropCoins(pos: THREE.Vector3, count: number, floor: number): void {
    this.coins.drop(pos, count, floor, this.home);
  }

  /** Square pixels drifting up from around a point. */
  motes(pos: THREE.Vector3, n: number, color: number, radius: number, rise: number, life = 0.8): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      _v.set(pos.x + Math.cos(a) * r, pos.y, pos.z + Math.sin(a) * r);
      this.fx.sprite(Shape.Mote, _v, { life: life * rand(0.6, 1.2), size: rand(0.05, 0.1), color, vel: _w.set(rand(-0.4, 0.4), rise * rand(0.6, 1.2), rand(-0.4, 0.4)), drag: 0.5 });
    }
  }

  /** One lick of flame, with the odd ember and curl of smoke. `severity` runs 0..1. */
  burn(pos: THREE.Vector3, severity: number): void {
    const a = Math.random() * Math.PI * 2;
    const r = rand(0.15, 0.6);
    _v.set(pos.x + Math.cos(a) * r, pos.y + rand(0, 0.5), pos.z + Math.sin(a) * r);
    if (Math.random() < severity) {
      this.fx.sprite(Shape.Fire, _v, { life: rand(0.45, 0.8), size: rand(0.32, 0.5) * (0.7 + severity * 0.5), grow: 0.4, color: 0xff8a2a, vel: _w.set(rand(-0.2, 0.2), rand(1.5, 2.6), rand(-0.2, 0.2)) });
      if (Math.random() < 0.35) this.motes(_v.clone(), 1, 0xffa040, 0.2, 2.6, 0.9);
    }
    if (Math.random() < 0.3) {
      _v.y += 0.9;
      this.fx.sprite(Shape.Smoke, _v, { life: rand(0.8, 1.4), size: rand(0.16, 0.26), grow: 2, color: severity > 0 ? 0x4a4f70 : 0x7a84a8, vel: _w.set(rand(0.1, 0.5), rand(1.1, 1.7), rand(-0.2, 0.2)), drag: 0.4, delay: rand(0, 0.1) });
    }
  }

  /** A unit coming apart into light as it cloaks, or snapping together as it is revealed. */
  dissolve(pos: THREE.Vector3, height: number, radius: number, color: number, appearing: boolean): void {
    const n = Math.round(14 + radius * 16);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = _w.set(Math.cos(a), rand(-0.3, 0.5), Math.sin(a)).multiplyScalar(rand(0.6, 2.4));
      const life = rand(0.3, 0.65);
      _v.set(pos.x + Math.cos(a) * radius * 0.6, pos.y + Math.random() * height, pos.z + Math.sin(a) * radius * 0.6);
      if (appearing) {
        // Start scattered and fly inwards.
        _v.addScaledVector(out, life);
        out.negate();
      }
      this.fx.sprite(Shape.Mote, _v, { life, size: rand(0.06, 0.12), color: i % 4 ? color : 0xffffff, vel: out });
    }
    _v.set(pos.x, pos.y + height * 0.5, pos.z);
    this.fx.sprite(Shape.Star, _v, { life: 0.18, size: 0.5 + radius, color, dir: _w.set(1, 0, 0), delay: appearing ? 0.3 : 0 });
  }

  /** Overcharge aura: energy streaming up off a structure's rim. */
  aura(pos: THREE.Vector3, color: number): void {
    const a = Math.random() * Math.PI * 2;
    _v.set(pos.x + Math.cos(a) * 0.85, pos.y + 0.25, pos.z + Math.sin(a) * 0.85);
    if (Math.random() < 0.15) this.fx.sprite(Shape.Mote, _v, { life: 0.5, size: 0.11, color, vel: _w.set(0, rand(2.2, 3.4), 0) });
    else this.fx.sprite(Shape.Mote, _v, { life: rand(0.5, 0.9), size: rand(0.05, 0.085), color, vel: _w.set(0, rand(1.2, 2.2), 0) });
  }

  /** Upgrade: light rushes in from all sides, then a shock races out along the floor. */
  floorShock(pos: THREE.Vector3, color: number, tier: number): void {
    const at = pos.clone();
    const n = 10 + tier * 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const r = rand(2.2, 3);
      this.fx.sprite(Shape.Streak, _v.copy(at).addScaledVector(dir, r).setY(rand(0.5, 1.6)), { life: 0.22, size: 0.7, color, vel: _w.copy(dir).multiplyScalar(-r / 0.26) });
    }
    this.queue.push({
      t: 0.22,
      run: () => {
        for (let i = 0; i < n; i++) {
          const a = ((i + 0.5) / n) * Math.PI * 2;
          const dir = _w.set(Math.cos(a), 0, Math.sin(a));
          _v.copy(at).setY(0.15).addScaledVector(dir, 0.9);
          this.fx.sprite(Shape.Smoke, _v, { life: rand(0.35, 0.55), size: 0.16 + tier * 0.03, grow: 1.6, color: DUST, vel: dir.multiplyScalar(4 + tier), drag: 4 });
        }
        this.motes(at.clone().setY(0.4), 10 + tier * 6, tier >= 3 ? 0xffd36b : color, 0.9, 3.4, 1);
      },
    });
  }

  /** One raindrop landing. */
  splash(pos: THREE.Vector3): void {
    for (let i = 0; i < 2; i++) {
      this.fx.sprite(Shape.Mote, pos, { life: 0.2, size: 0.045, color: 0x9fc0ff, vel: _w.set(rand(-1.2, 1.2), rand(1.2, 2), rand(-1.2, 1.2)), gravity: 14 });
    }
  }

  /** A dome breaking into flying plates. */
  shatter(pos: THREE.Vector3, radius: number, color: number): void {
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2;
      const y = Math.random();
      const flat = Math.sqrt(1 - y * y);
      _w.set(Math.cos(a) * flat, y, Math.sin(a) * flat);
      _v.copy(pos).addScaledVector(_w, radius);
      const k = rand(0.22, 0.46);
      this.fx.chunk(_v, _w.multiplyScalar(rand(1, 3.5)), i % 4 ? color : 0xffffff, [k, 0.05, k], 0, rand(0.6, 1.1));
    }
    this.shockwave(pos, radius * 1.25, color, 0.45);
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

  /** Points have a fixed pixel size under an orthographic camera, so zoom is applied here. */
  setPointScale(pixelsPerUnit: number): void {
    this.sparkMat.size = 0.13 * pixelsPerUnit;
  }

  /** Unit vector towards the camera, used to turn ribbons to face it. */
  setView(toCamera: THREE.Vector3): void {
    this.fx.setView(toCamera);
  }

  update(dt: number): void {
    if (this.queue.length) {
      for (const q of this.queue) q.t -= dt;
      const due = this.queue.filter((q) => q.t <= 0);
      this.queue = this.queue.filter((q) => q.t > 0);
      for (const q of due) q.run();
    }
    this.coins.update(dt, this.home);
    this.fx.update(dt);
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
      if (this.sparkLife[k]! <= 0) this.sparkPos[k * 3 + 1] = -999;
    }
    this.sparkGeo.attributes.position!.needsUpdate = true;
    this.sparkGeo.attributes.color!.needsUpdate = true;
  }
}
