import * as THREE from 'three';
import { toonGradient } from './textures';

/**
 * Hard-edged pixel-art effects: sprites with stepped palettes, tumbling chunks, scorch decals and
 * lightning. Shapes are cut on a fixed world-space pixel grid and erode by dithering, never by
 * blurring or fading, so they sit with the outlined isometric models.
 *
 * Everything lives in fixed ring buffers: under load the oldest particle is recycled.
 */

/** Edge length of one effect "pixel", in world units. */
const PIXEL = 0.11;
const MAX_SPRITES = 1000;
const MAX_CHUNKS = 400;
const MAX_DECALS = 40;
const MAX_BOLTS = 64;
const MAX_BOLT_QUADS = 5000;
/** Seconds between lightning re-shapes; stepping rather than flowing keeps it looking drawn. */
const BOLT_STEP = 0.045;

/** Sprite shapes, matching the branches in the fragment shader. */
export const Shape = { Fire: 0, Smoke: 1, Star: 2, Jet: 3, Streak: 4, Mote: 5 } as const;
type ShapeId = (typeof Shape)[keyof typeof Shape];

interface Sprite {
  /** Seconds since birth; negative while a delayed sprite waits to appear. */
  age: number;
  life: number;
  size: number;
  /** Size multiplier reached at the end of life. */
  grow: number;
  shape: ShapeId;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  /** Pointing direction for stars, jets and streaks. */
  dir: THREE.Vector3;
  color: THREE.Color;
  gravity: number;
  drag: number;
  seed: number;
}
interface Chunk {
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  scale: THREE.Vector3;
  color: THREE.Color;
  floor: number;
}
interface Decal {
  age: number;
  life: number;
  pos: THREE.Vector3;
  size: number;
  seed: number;
}
interface Bolt {
  life: number;
  a: THREE.Vector3;
  b: THREE.Vector3;
  color: THREE.Color;
  width: number;
  seed: number;
}

export interface SpriteOptions {
  life: number;
  size: number;
  grow?: number;
  color: number;
  vel?: THREE.Vector3;
  dir?: THREE.Vector3;
  gravity?: number;
  drag?: number;
  delay?: number;
}

/**
 * Solid effect pixels are written with zero alpha, which tells OutlinePass not to draw the ink lines
 * of whatever is behind them. Needs NoBlending, so the colour itself is stored as is.
 */
const DITHER = `
  #define NO_INK 0.0
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  // 4x4 ordered dither threshold for a pixel index.
  float bayer2(vec2 a) { a = mod(a, 2.0); return a.x * 0.5 + a.y * 0.75 - a.x * a.y; }
  float bayer4(vec2 a) { return bayer2(floor(a * 0.5)) * 0.25 + bayer2(a); }`;
const OUTPUT = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

function instanced(geo: THREE.BufferGeometry, sizes: Record<string, number>, count: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.index = geo.index;
  g.attributes = { ...geo.attributes };
  for (const [name, size] of Object.entries(sizes)) {
    g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage));
  }
  g.instanceCount = 0;
  return g;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

export class PixelFx {
  readonly group = new THREE.Group();
  private sprites: Sprite[] = [];
  private nextSprite = 0;
  private spriteGeo: THREE.InstancedBufferGeometry;
  private chunks: Chunk[] = [];
  private nextChunk = 0;
  private chunkMesh: THREE.InstancedMesh;
  private decals: Decal[] = [];
  private nextDecal = 0;
  private decalGeo: THREE.InstancedBufferGeometry;
  private bolts: Bolt[] = [];
  private nextBolt = 0;
  private boltGeo = new THREE.BufferGeometry();
  private boltPos = new Float32Array(MAX_BOLT_QUADS * 12);
  private boltCol = new Float32Array(MAX_BOLT_QUADS * 12);
  private boltQuads = 0;
  private time = 0;
  /** Unit vector from the scene towards the camera; ribbons turn to face it. */
  private toCamera = new THREE.Vector3(0, 1, 0);

  constructor() {
    for (let i = 0; i < MAX_SPRITES; i++) {
      this.sprites.push({
        age: 1, life: 0, size: 1, grow: 1, shape: Shape.Fire, gravity: 0, drag: 0, seed: 0,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(), dir: new THREE.Vector3(), color: new THREE.Color(),
      });
    }
    this.spriteGeo = instanced(new THREE.PlaneGeometry(2, 2), { aPos: 4, aDir: 4, aColor: 4, aSeed: 1 }, MAX_SPRITES);
    const spriteMat = new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.NoBlending,
      depthWrite: false,
      vertexShader: `
        attribute vec4 aPos; attribute vec4 aDir; attribute vec4 aColor; attribute float aSeed;
        varying vec2 vP; varying vec2 vDir; varying vec3 vColor;
        varying float vT; varying float vShape; varying float vSize; varying float vSeed;
        void main() {
          vSize = aPos.w; vShape = aDir.w; vColor = aColor.rgb; vT = aColor.a; vSeed = aSeed;
          vP = position.xy * vSize;
          vec2 d = (viewMatrix * vec4(aDir.xyz, 0.0)).xy;
          vDir = length(d) > 0.001 ? normalize(d) : vec2(1.0, 0.0);
          vec4 c = viewMatrix * vec4(aPos.xyz, 1.0);
          // Orthographic: sliding towards the camera moves nothing on screen, but keeps the lower half
          // of the sprite from sinking into the ground.
          c.z += vSize;
          c.xy += vP;
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: `
        varying vec2 vP; varying vec2 vDir; varying vec3 vColor;
        varying float vT; varying float vShape; varying float vSize; varying float vSeed;
        ${DITHER}
        void main() {
          vec2 cell = floor(vP / ${PIXEL});
          vec2 p = (cell + 0.5) * ${PIXEL} / vSize;
          vec2 p0 = vP / vSize;
          vec2 q = vec2(dot(p, vDir), dot(p, vec2(-vDir.y, vDir.x)));
          vec3 hot = mix(vec3(1.0, 0.97, 0.85), vColor, 0.2) * 1.5;
          vec3 c;
          if (vShape < 1.5) {
            // Billowing puff: a lumpy disc that dithers away at the end of its life.
            float r = length(p) + (noise(p * 2.6 + vSeed * 17.0) - 0.5) * 0.55;
            if (r > 0.86) discard;
            if (bayer4(cell) < (vT - 0.62) * 2.7) discard;
            float lit = dot(p, vec2(-0.55, 0.8)) + (noise(p * 4.0 - vSeed * 9.0) - 0.5) * 0.5;
            float heat = vShape > 0.5 ? -1.0 : 1.08 - vT * 1.75 - r * 0.42 + lit * 0.12;
            if (heat > 0.66) c = hot;
            else if (heat > 0.44) c = mix(vec3(1.0, 0.85, 0.4), vColor, 0.6) * 1.3;
            else if (heat > 0.24) c = vColor * 1.05;
            else if (heat > 0.08) c = vColor * vColor * 0.42;
            else {
              vec3 smoke = vShape > 0.5 ? vColor : vec3(0.13, 0.12, 0.21);
              c = lit > 0.28 ? smoke * 1.9 : lit > -0.12 ? smoke * 1.2 : smoke * 0.7;
            }
          } else if (vShape < 2.5) {
            // Four-point star with concave sides, snapping shut.
            float r = pow(abs(q.x), 0.6) + pow(abs(q.y), 0.6);
            float edge = 1.0 - vT * 0.65;
            if (r > edge) discard;
            c = r < edge * 0.72 ? hot * 1.2 : vColor * 1.5;
          } else if (vShape > 4.5) {
            // Single square pixel that cools and then halves before going out.
            if (vT > 0.7 && max(abs(p0.x), abs(p0.y)) > 0.55) discard;
            c = vT < 0.12 ? mix(hot, vColor, 0.4) : vColor * (vT < 0.7 ? 1.25 : 0.8);
          } else {
            // Teardrop from the origin along its direction: a wide jet or a thin streak.
            float w = vShape < 3.5 ? 0.3 : 0.075;
            float len = vShape < 3.5 ? 1.0 - vT * 0.5 : 1.0;
            float x = q.x / len;
            if (x < 0.0 || x > 1.0) discard;
            float half_ = max(w * (1.0 - x) * (0.55 + 1.3 * x), ${PIXEL} * 0.55 / vSize);
            float y = abs(q.y) / half_;
            if (y > 1.0) discard;
            c = y < 0.5 && x < 0.65 && vT < 0.6 ? hot * 1.1 : vColor * (vT < 0.75 ? 1.5 : 0.7);
          }
          gl_FragColor = vec4(c, NO_INK);
          ${OUTPUT}
        }`,
    });
    const spriteMesh = new THREE.Mesh(this.spriteGeo, spriteMat);
    spriteMesh.renderOrder = 5;

    for (let i = 0; i < MAX_CHUNKS; i++) {
      this.chunks.push({
        life: 0, floor: 0,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1), color: new THREE.Color(),
      });
    }
    this.chunkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshToonMaterial({ gradientMap: toonGradient() }), MAX_CHUNKS);
    this.chunkMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CHUNKS * 3), 3);
    this.chunkMesh.count = 0;

    for (let i = 0; i < MAX_DECALS; i++) this.decals.push({ age: 1, life: 0, pos: new THREE.Vector3(), size: 1, seed: 0 });
    this.decalGeo = instanced(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), { aPos: 4, aAge: 2 }, MAX_DECALS);
    const decalMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute vec4 aPos; attribute vec2 aAge;
        varying vec2 vP; varying float vT; varying float vSeed; varying float vSize;
        void main() {
          vP = position.xz * aPos.w; vT = aAge.x; vSeed = aAge.y; vSize = aPos.w;
          gl_Position = projectionMatrix * viewMatrix * vec4(position * aPos.w + aPos.xyz, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vP; varying float vT; varying float vSeed; varying float vSize;
        ${DITHER}
        void main() {
          vec2 cell = floor(vP / 0.14);
          vec2 p = (cell + 0.5) * 0.14 / vSize;
          // Spokes of soot thrown outwards from the centre.
          float a = atan(p.y, p.x);
          float r = length(p) + (noise(vec2(a * 3.0 + vSeed * 40.0, vSeed * 9.0)) - 0.35) * 0.5;
          if (r > 0.8) discard;
          if (bayer4(cell) < max((r - 0.45) * 2.4, (vT - 0.6) * 2.6)) discard;
          float ember = step(r, 0.5) * step(vT, 0.12 - r * 0.15);
          gl_FragColor = ember > 0.5 ? vec4(1.8, 0.55, 0.12, 1.0) : vec4(0.025, 0.02, 0.055, 0.72);
          ${OUTPUT}
        }`,
    });
    const decalMesh = new THREE.Mesh(this.decalGeo, decalMat);
    decalMesh.renderOrder = -1;

    for (let i = 0; i < MAX_BOLTS; i++) this.bolts.push({ life: 0, a: new THREE.Vector3(), b: new THREE.Vector3(), color: new THREE.Color(), width: 0.1, seed: 0 });
    const index = new Uint32Array(MAX_BOLT_QUADS * 6);
    for (let i = 0; i < MAX_BOLT_QUADS; i++) index.set([0, 1, 2, 2, 1, 3].map((k) => k + i * 4), i * 6);
    this.boltGeo.setIndex(new THREE.BufferAttribute(index, 1));
    this.boltGeo.setAttribute('position', new THREE.BufferAttribute(this.boltPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.boltGeo.setAttribute('color', new THREE.BufferAttribute(this.boltCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.boltGeo.setDrawRange(0, 0);
    // Not depth-written, so layers are drawn in buffer order: dark rim, colour, then white core.
    const boltMesh = new THREE.Mesh(this.boltGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0, blending: THREE.NoBlending, depthWrite: false }));
    boltMesh.renderOrder = 6;

    for (const m of [decalMesh, this.chunkMesh, spriteMesh, boltMesh]) {
      m.frustumCulled = false;
      this.group.add(m);
    }
  }

  // ------------------------------------------------------------------ emitters

  sprite(shape: ShapeId, pos: THREE.Vector3, o: SpriteOptions): void {
    const s = this.sprites[this.nextSprite]!;
    this.nextSprite = (this.nextSprite + 1) % MAX_SPRITES;
    s.shape = shape;
    s.age = -(o.delay ?? 0);
    s.life = o.life;
    s.size = o.size;
    s.grow = o.grow ?? 1;
    s.gravity = o.gravity ?? 0;
    s.drag = o.drag ?? 0;
    s.seed = Math.random();
    s.pos.copy(pos);
    if (o.vel) s.vel.copy(o.vel);
    else s.vel.set(0, 0, 0);
    if (o.dir) s.dir.copy(o.dir);
    else s.dir.set(1, 0, 0);
    s.color.setHex(o.color);
  }

  /** One tumbling solid piece that bounces on `floor` and shrinks away. */
  chunk(pos: THREE.Vector3, vel: THREE.Vector3, color: number, size: [number, number, number], floor: number, life = 0.9): void {
    const c = this.chunks[this.nextChunk]!;
    this.nextChunk = (this.nextChunk + 1) % MAX_CHUNKS;
    c.life = life;
    c.pos.copy(pos);
    c.vel.copy(vel);
    c.rot.set(rand(0, 6), rand(0, 6), rand(0, 6));
    c.spin.set(rand(-12, 12), rand(-12, 12), rand(-12, 12));
    c.scale.set(...size);
    c.color.setHex(color);
    c.floor = floor + size[1] / 2;
  }

  scorch(pos: THREE.Vector3, floor: number, size: number, life = 7): void {
    const d = this.decals[this.nextDecal]!;
    this.nextDecal = (this.nextDecal + 1) % MAX_DECALS;
    d.age = 0;
    d.life = life;
    d.size = size;
    d.seed = Math.random();
    d.pos.set(pos.x, floor + 0.03, pos.z);
  }

  bolt(a: THREE.Vector3, b: THREE.Vector3, color: number, width = 0.1, life = 0.25): void {
    const l = this.bolts[this.nextBolt]!;
    this.nextBolt = (this.nextBolt + 1) % MAX_BOLTS;
    l.a.copy(a);
    l.b.copy(b);
    l.color.setHex(color);
    l.width = width;
    l.life = life;
    l.seed = Math.floor(Math.random() * 1e6);
  }

  // ------------------------------------------------------------------ frame

  setView(toCamera: THREE.Vector3): void {
    this.toCamera.copy(toCamera);
  }

  update(dt: number): void {
    this.time += dt;
    this.updateSprites(dt);
    this.updateChunks(dt);
    this.updateDecals(dt);
    this.updateBolts(dt);
  }

  private updateSprites(dt: number): void {
    const [pos, dir, col, seed] = ['aPos', 'aDir', 'aColor', 'aSeed'].map((n) => this.spriteGeo.attributes[n] as THREE.InstancedBufferAttribute);
    let n = 0;
    // Oldest first, so newer sprites draw over older ones.
    for (let i = 0; i < MAX_SPRITES; i++) {
      const s = this.sprites[(this.nextSprite + i) % MAX_SPRITES]!;
      if (s.age >= s.life) continue;
      s.age += dt;
      if (s.age < 0 || s.age >= s.life) continue;
      s.vel.y -= s.gravity * dt;
      s.vel.multiplyScalar(Math.exp(-s.drag * dt));
      s.pos.addScaledVector(s.vel, dt);
      const t = s.age / s.life;
      // Growth is front-loaded: a burst, then a slow swell.
      const size = s.size * (1 + (s.grow - 1) * (1 - (1 - t) ** 3));
      pos!.setXYZW(n, s.pos.x, s.pos.y, s.pos.z, size);
      if (s.shape === Shape.Streak) dir!.setXYZW(n, -s.vel.x, -s.vel.y, -s.vel.z, s.shape);
      else dir!.setXYZW(n, s.dir.x, s.dir.y, s.dir.z, s.shape);
      col!.setXYZW(n, s.color.r, s.color.g, s.color.b, t);
      seed!.setX(n++, s.seed);
    }
    this.spriteGeo.instanceCount = n;
    for (const a of [pos, dir, col, seed]) a!.needsUpdate = true;
  }

  private updateChunks(dt: number): void {
    let n = 0;
    for (const c of this.chunks) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) continue;
      c.vel.y -= 18 * dt;
      c.pos.addScaledVector(c.vel, dt);
      if (c.pos.y < c.floor) {
        c.pos.y = c.floor;
        c.vel.set(c.vel.x * 0.5, Math.abs(c.vel.y) * 0.35, c.vel.z * 0.5);
        c.spin.multiplyScalar(0.4);
      }
      c.rot.set(c.rot.x + c.spin.x * dt, c.rot.y + c.spin.y * dt, c.rot.z + c.spin.z * dt);
      const k = Math.min(1, c.life / 0.2);
      _m.compose(c.pos, _q.setFromEuler(c.rot), _s.copy(c.scale).multiplyScalar(k));
      this.chunkMesh.setMatrixAt(n, _m);
      this.chunkMesh.setColorAt(n++, c.color);
    }
    this.chunkMesh.count = n;
    this.chunkMesh.instanceMatrix.needsUpdate = true;
    this.chunkMesh.instanceColor!.needsUpdate = true;
  }

  private updateDecals(dt: number): void {
    const pos = this.decalGeo.attributes.aPos as THREE.InstancedBufferAttribute;
    const age = this.decalGeo.attributes.aAge as THREE.InstancedBufferAttribute;
    let n = 0;
    for (const d of this.decals) {
      if (d.age >= d.life) continue;
      d.age += dt;
      pos.setXYZW(n, d.pos.x, d.pos.y, d.pos.z, d.size);
      age.setXY(n++, d.age / d.life, d.seed);
    }
    this.decalGeo.instanceCount = n;
    pos.needsUpdate = age.needsUpdate = true;
  }

  private updateBolts(dt: number): void {
    this.boltQuads = 0;
    const step = Math.floor(this.time / BOLT_STEP);
    const pts: THREE.Vector3[] = [];
    for (const l of this.bolts) {
      if (l.life <= 0) continue;
      l.life -= dt;
      if (l.life <= 0) continue;
      let seed = (l.seed + step * 7919) % 2147483646 + 1;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const width = l.width * (l.life < 0.08 ? 0.55 : 1);
      const len = l.a.distanceTo(l.b);
      const count = Math.max(3, Math.min(14, Math.ceil(len / 0.55)));
      const jag = Math.min(0.55, len * 0.16);
      pts.length = 0;
      for (let i = 0; i <= count; i++) {
        const p = l.a.clone().lerp(l.b, i / count);
        if (i > 0 && i < count) p.add(_p.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(jag * 2));
        pts.push(p);
      }
      const paths = [pts.slice()];
      // Side forks on longer bolts.
      for (let f = 0; f < (len > 2.5 ? 2 : 0); f++) {
        const at = 1 + Math.floor(rnd() * (count - 1));
        const fork = [pts[at]!];
        const drift = pts[at]!.clone().sub(pts[at - 1]!);
        for (let k = 0; k < 3; k++) {
          fork.push(fork[k]!.clone().add(drift).add(_p.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(jag * 2.2)));
        }
        paths.push(fork);
      }
      // A dark rim keeps the bolt readable on pale floor tiles.
      const { r, g, b } = l.color;
      for (const [w, cr, cg, cb] of [
        [2.6, r * 0.12, g * 0.1, b * 0.25],
        [1.5, r, g, b],
        [0.6, 1.35, 1.35, 1.45],
      ] as const) {
        paths.forEach((path, i) => this.ribbon(path, width * w * (i ? 0.6 : 1), cr, cg, cb));
      }
    }
    this.boltGeo.setDrawRange(0, this.boltQuads * 6);
    this.boltGeo.attributes.position!.needsUpdate = true;
    this.boltGeo.attributes.color!.needsUpdate = true;
  }

  private ribbon(path: THREE.Vector3[], width: number, r: number, g: number, b: number): void {
    for (let i = 1; i < path.length && this.boltQuads < MAX_BOLT_QUADS; i++) {
      const a = path[i - 1]!;
      const c = path[i]!;
      _p.subVectors(c, a);
      _s.crossVectors(_p, this.toCamera).normalize().multiplyScalar(width / 2);
      const o = this.boltQuads++ * 12;
      this.boltPos.set([a.x - _s.x, a.y - _s.y, a.z - _s.z, a.x + _s.x, a.y + _s.y, a.z + _s.z], o);
      this.boltPos.set([c.x - _s.x, c.y - _s.y, c.z - _s.z, c.x + _s.x, c.y + _s.y, c.z + _s.z], o + 6);
      for (let k = 0; k < 4; k++) this.boltCol.set([r, g, b], o + k * 3);
    }
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
