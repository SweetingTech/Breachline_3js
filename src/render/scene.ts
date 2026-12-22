import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ENEMIES, ENEMY_ORDER } from '../data/enemies';
import { CORE_STATS, TOWERS } from '../data/towers';
import type { Enemy, GameEvent, Structure } from '../sim/entities';
import { Tile } from '../sim/grid';
import type { EnemyKind, TowerKind } from '../sim/types';
import { CORE_ID, type World } from '../sim/world';
import { CameraRig } from './camera';
import { Effects } from './effects';
import { buildCoreModel, buildTowerModel, enemyGeometry, glow, hull, type TowerModel } from './models';
import { OutlinePass } from './outline';
import { ShieldDome } from './shield';
import { Rain } from './weather';
import { TILE, battlefieldTexture, glowTexture, textTexture, toonGradient, windowTexture } from './textures';

export type Quality = 'low' | 'medium' | 'high';

export interface ViewState {
  hoverTile: { x: number; y: number } | null;
  buildKind: TowerKind | null;
  selectedId: number;
  showNetwork: boolean;
  showPaths: boolean;
  weather: boolean;
}

interface TowerView {
  model: TowerModel;
  level: number;
  pips: THREE.Group;
  commRing: THREE.LineLoop;
  dome?: ShieldDome;
  recoilT: number;
  /** Bobbing chevron shown when an upgrade is affordable. */
  upgradeHint: THREE.Sprite;
  /** Lightning icon shown while the structure is under-powered. */
  powerIcon: THREE.Sprite;
}

interface EnemyLayer {
  body: THREE.InstancedMesh;
  glow: THREE.InstancedMesh;
  cloak?: THREE.InstancedMesh;
  /** Afterimages of sprinting bosses. */
  trail: THREE.InstancedMesh;
  hover: number;
}

/** Lets the renderer show which structures the player can currently afford to upgrade. */
export type UpgradeAffordable = (s: Structure) => boolean;

const MAX_PER_KIND = 220;
/** Enemy models are authored in tile units; scale them up to read clearly at tactical zoom. */
const ENEMY_SCALE = 1.7;
/** Roads are sunk below the build plates so the board reads as stacked isometric tiles. */
const ROAD_Y = -0.22;
/** Haze the city far below the board dissolves into; also the clear colour. */
const HAZE = 0x1b2348;
const SUN_INTENSITY = 2.7;
const TRAIL_LENGTH = 5;
/** Seconds between afterimages, and between cloak effects on one enemy (detectors can flip it fast). */
const TRAIL_STEP = 0.07;
const CLOAK_FX_COOLDOWN = 0.6;
/** Structures smoke below the first fraction of health and burn below the second. */
const SMOKE_BELOW = 0.65;
const BURN_BELOW = 0.45;
/** Below this core integrity, embers rise around the board. */
const EMBERS_BELOW = 0.5;
/** Rain falls for three waves out of every nine, starting with wave 4. */
const isRainy = (waveIndex: number) => Math.floor(waveIndex / 3) % 3 === 1;
/** Clickable height of a structure, in world units. */
const pickHeight = (kind: TowerKind) => (kind === 'overwatch' ? 3 : kind === 'blackout' ? 2 : 1.5);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();
const _tmpC = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

function circle(radius = 1, segments = 96): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

/** Owns the Three.js scene and draws the simulation each frame. Never mutates the world. */
export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly rig: CameraRig;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private quality: Quality | null = null;
  private useBloom = true;
  private sun: THREE.DirectionalLight;
  private rim: THREE.DirectionalLight;
  private world!: World;
  private board = new THREE.Group();
  private dynamic = new THREE.Group();
  readonly effects = new Effects();
  private towers = new Map<number, TowerView>();
  private enemyLayers = new Map<EnemyKind, EnemyLayer>();
  private hpBg!: THREE.InstancedMesh;
  private hpFill!: THREE.InstancedMesh;
  private shieldFill!: THREE.InstancedMesh;
  private bullets!: THREE.InstancedMesh;
  private shells!: THREE.InstancedMesh;
  private drones!: THREE.InstancedMesh;
  private fields!: THREE.InstancedMesh;
  private links!: THREE.LineSegments;
  private packets!: THREE.Points;
  private flow!: THREE.Points;
  private flowPaths: { pts: THREE.Vector3[]; len: number[]; total: number }[] = [];
  private core!: ReturnType<typeof buildCoreModel>;
  private hoverTile!: THREE.Mesh;
  private ringWeapon!: THREE.LineLoop;
  private ringSensor!: THREE.LineLoop;
  private ringComm!: THREE.LineLoop;
  private preview: { kind: TowerKind; model: TowerModel } | null = null;
  private previewLinks!: THREE.LineSegments;
  private selectMarker!: THREE.Mesh;
  private time = 0;
  private frameDt = 0;
  private rain = new Rain();
  private cloakState = new Map<number, { revealed: boolean; cooldown: number }>();
  private trails = new Map<number, { kind: EnemyKind; color: number; clock: number; poses: THREE.Matrix4[] }>();
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private shadowClock = 0;
  private gtao: GTAOPass;
  private smaa: SMAAPass;
  private bossMarkers!: THREE.InstancedMesh;
  private enemyRings!: THREE.InstancedMesh;
  private hintTex = textTexture('\u25B2', '#ffe14d', 72);
  private lowPowerTex = textTexture('LOW POWER', '#ff5a3c', 36);
  private batteryTex = textTexture('BATTERY', '#ffb030', 36);
  private powerDiscs!: THREE.InstancedMesh;
  /** Set by the controller; decides when the upgrade chevron is shown. */
  upgradeAffordable: UpgradeAffordable = () => false;

  constructor(private container: HTMLElement) {
    // MSAA is off: SMAA in the composer anti-aliases far more cheaply than a multisampled backbuffer.
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    this.rig = new CameraRig(container.clientWidth / container.clientHeight);
    this.scene.background = new THREE.Color(HAZE);
    // Image-based lighting gives the glass parts reflections; cel-shaded hulls ignore it.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0xc4d2ff, 0x5a4a78, 1.5));
    this.sun = new THREE.DirectionalLight(0xfff0d6, SUN_INTENSITY);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -36;
    sc.right = 36;
    sc.top = 36;
    sc.bottom = -36;
    sc.far = 140;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 1;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.scene.add(this.sun);
    this.rim = new THREE.DirectionalLight(0x7f9cff, 0.8);
    this.scene.add(this.rim);

    const w = container.clientWidth;
    const h = container.clientHeight;
    // The scene pass keeps its depth in a texture so the outline pass can read it back.
    const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(w, h) });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.rig.camera));
    this.composer.addPass(new OutlinePass(this.rig.camera));
    // Ground-truth ambient occlusion grounds every structure and enemy in the scene.
    this.gtao = new GTAOPass(this.scene, this.rig.camera, w / 2, h / 2);
    // AO is computed at half resolution: a quarter of the pixels, visually indistinguishable here.
    const gtaoSetSize = this.gtao.setSize.bind(this.gtao);
    this.gtao.setSize = (sw: number, sh: number) => gtaoSetSize(Math.max(1, Math.floor(sw / 2)), Math.max(1, Math.floor(sh / 2)));
    this.gtao.blendIntensity = 0.85;
    this.gtao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.5, thickness: 2, scale: 1.2, samples: 12 });
    this.composer.addPass(this.gtao);
    // AO must only see solid geometry: hide sprites, overlays and additive effects while it samples.
    const gtaoRender = this.gtao.render.bind(this.gtao);
    this.gtao.render = (...args: Parameters<GTAOPass['render']>) => {
      const hidden: THREE.Object3D[] = [];
      for (const o of this.aoExcluded()) if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
      gtaoRender(...args);
      for (const o of hidden) o.visible = true;
    };
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.5, 0.4, 1);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);

    this.scene.add(this.board, this.dynamic, this.effects.group, this.rain.mesh);
    this.buildCity();
    this.buildSharedObjects();
    window.addEventListener('resize', () => this.resize());
  }

  private *aoExcluded(): Iterable<THREE.Object3D> {
    yield this.effects.group;
    yield this.rain.mesh;
    for (const l of this.enemyLayers.values()) yield l.trail;
    yield* [this.hpBg, this.hpFill, this.shieldFill, this.fields, this.links, this.packets, this.flow, this.bossMarkers, this.enemyRings, this.powerDiscs];
    yield* [this.hoverTile, this.ringWeapon, this.ringSensor, this.ringComm, this.previewLinks, this.selectMarker];
    for (const tv of this.towers.values()) {
      yield tv.upgradeHint;
      yield tv.powerIcon;
      yield tv.commRing;
      if (tv.dome) yield tv.dome.mesh;
    }
    if (this.preview) yield this.preview.model.root;
  }

  /** Safe to call on every settings change: it only does work when the quality differs. */
  applyQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.useBloom = q !== 'low';
    this.gtao.enabled = q === 'high';
    this.smaa.enabled = q !== 'low';
    this.renderer.shadowMap.enabled = q !== 'low';
    this.renderer.shadowMap.needsUpdate = true;
    this.sun.castShadow = q !== 'low';
    const size = q === 'high' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.renderer.setPixelRatio(q === 'high' ? Math.min(window.devicePixelRatio, 1.5) : 1);
    this.resize();
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
  }

  resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.setSize(w, h);
    this.rig.setAspect(w / h);
  }

  // ------------------------------------------------------------------ coordinates

  toWorld(x: number, y: number, h = 0, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set((x - this.world.grid.width / 2) * TILE, h, (y - this.world.grid.height / 2) * TILE);
  }

  /** Aims the shared raycaster through a pointer position (client px). */
  private aimRay(clientX: number, clientY: number): THREE.Ray {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.rig.camera);
    return this.raycaster.ray;
  }

  /** Converts a pointer position (client px) into a tile coordinate on the battlefield. */
  pick(clientX: number, clientY: number): { x: number; y: number } | null {
    const p = new THREE.Vector3();
    if (!this.aimRay(clientX, clientY).intersectPlane(this.groundPlane, p)) return null;
    const x = Math.floor(p.x / TILE + this.world.grid.width / 2);
    const y = Math.floor(p.z / TILE + this.world.grid.height / 2);
    return this.world.grid.inBounds(x, y) ? { x, y } : null;
  }

  /**
   * Like pick, but prefers the structure or core drawn under the pointer. At isometric angles a tall
   * structure covers the tiles behind it, so the ground tile alone would select the wrong thing.
   */
  pickObject(clientX: number, clientY: number): { x: number; y: number } | null {
    const ray = this.aimRay(clientX, clientY);
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    const test = (x: number, y: number, half: number, height: number) => {
      this.toWorld(x, y, 0, _p);
      box.min.set(_p.x - half, 0, _p.z - half);
      box.max.set(_p.x + half, height, _p.z + half);
      if (!ray.intersectBox(box, hit)) return;
      const d = hit.distanceToSquared(ray.origin);
      if (d < bestD) {
        bestD = d;
        best = { x: Math.floor(x), y: Math.floor(y) };
      }
    };
    for (const s of this.world.structures.values()) test(s.x, s.y, 0.7, pickHeight(s.kind));
    test(this.world.core.x, this.world.core.y, 1.4, 4.5);
    return best ?? this.pick(clientX, clientY);
  }

  // ------------------------------------------------------------------ setup

  /**
   * A tile-aligned megacity far below the floating board. It is shaded in the material itself, two
   * wall tones plus a roof fading down into the haze, so it stays a quiet backdrop at any quality.
   */
  private buildCity(): void {
    const CELL = 9;
    const HALF = 13;
    const mat = new THREE.ShaderMaterial({
      uniforms: { haze: { value: new THREE.Color(HAZE) } },
      vertexShader: `
        varying vec3 vN; varying vec3 vW; varying float vTop;
        void main() {
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vN = normal; vW = w.xyz; vTop = instanceMatrix[1][1];
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `
        uniform vec3 haze; varying vec3 vN; varying vec3 vW; varying float vTop;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        void main() {
          float roof = step(0.5, vN.y);
          vec3 c = mix(mix(vec3(0.028, 0.034, 0.105), vec3(0.042, 0.052, 0.15), abs(vN.x)), vec3(0.06, 0.078, 0.2), roof);
          vec2 wall = vec2(abs(vN.x) > 0.5 ? vW.z : vW.x, vW.y) / vec2(0.9, 1.2);
          vec2 f = fract(wall);
          float pane = step(0.3, f.x) * step(f.x, 0.75) * step(0.3, f.y) * step(f.y, 0.75) * (1.0 - roof);
          float r = hash(floor(wall) + floor(vW.xz / 9.0) * 7.0);
          vec3 lamp = r > 0.95 ? vec3(0.75, 0.2, 0.5) : r > 0.88 ? vec3(0.15, 0.5, 0.65) : vec3(0.7, 0.45, 0.2);
          c = mix(c, lamp * 0.6, pane * step(0.78, r));
          c = mix(haze, c, smoothstep(-30.0, -11.0, vW.y));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const city = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat, (HALF * 2 + 1) ** 2);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let n = 0;
    for (let i = -HALF; i <= HALF; i++) {
      for (let j = -HALF; j <= HALF; j++) {
        // Tops stay well under the slab so no tower ever covers the board.
        const h = 4 + rnd() * rnd() * 20;
        _m.compose(_p.set(i * CELL + (rnd() - 0.5) * 2, -32, j * CELL + (rnd() - 0.5) * 2), _q.identity(), _s.set(4 + rnd() * 3, h, 4 + rnd() * 3));
        city.setMatrixAt(n++, _m);
      }
    }
    this.scene.add(city);
  }

  /** The slab under the battlefield: stacked decks, ribs and a neon band, like a cut-out diorama. */
  private buildSlab(W: number, H: number): void {
    const deck = (w: number, d: number, top: number, bottom: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, top - bottom, d), mat);
      m.position.y = (top + bottom) / 2;
      this.board.add(m);
    };
    const rock = hull(0x4c5680);
    deck(W + 1.6, H + 1.6, ROAD_Y - 0.02, -1.5, hull(0x65719c));
    deck(W + 1.1, H + 1.1, -1.5, -1.72, glow(0x35e0ff, 1.5));
    deck(W + 0.6, H + 0.6, -1.72, -3.6, rock);
    deck(W - 3, H - 3, -3.6, -4.8, hull(0x363e63));
    const rib = hull(0x7a87b3);
    const ribGeo = new THREE.BoxGeometry(0.7, 2.4, 0.7);
    const addRib = (x: number, z: number) => {
      const m = new THREE.Mesh(ribGeo, rib);
      m.position.set(x, -2.5, z);
      this.board.add(m);
    };
    for (let x = -W / 2 + 1; x <= W / 2 - 1; x += 5) for (const side of [-1, 1]) addRib(x, side * (H / 2 + 0.35));
    for (let z = -H / 2 + 1; z <= H / 2 - 1; z += 5) for (const side of [-1, 1]) addRib(side * (W / 2 + 0.35), z);
  }

  /** Build plates at ground level, roads sunk below them, and the kerb faces in between. */
  private buildFloor(world: World): void {
    const { grid } = world;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const kerbPos: number[] = [];
    const kerbNor: number[] = [];
    const kerbUv: number[] = [];
    const sunken = (x: number, y: number) => grid.inBounds(x, y) && grid.tile(x, y) === Tile.Road;
    const X = (x: number) => (x - grid.width / 2) * TILE;
    const Z = (y: number) => (y - grid.height / 2) * TILE;
    const kerb = (x0: number, z0: number, x1: number, z1: number, nx: number, nz: number) => {
      kerbPos.push(x0, ROAD_Y, z0, x1, ROAD_Y, z1, x1, 0, z1, x0, ROAD_Y, z0, x1, 0, z1, x0, 0, z0);
      for (let i = 0; i < 6; i++) {
        kerbNor.push(nx, 0, nz);
        kerbUv.push(0.1, 0.9);
      }
    };
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const low = sunken(x, y);
        const h = low ? ROAD_Y : 0;
        for (const [cx, cy] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const) {
          pos.push(X(x + cx), h, Z(y + cy));
          nor.push(0, 1, 0);
          uv.push((x + cx) / grid.width, 1 - (y + cy) / grid.height);
        }
        if (low) continue;
        if (sunken(x + 1, y)) kerb(X(x + 1), Z(y + 1), X(x + 1), Z(y), 1, 0);
        if (sunken(x - 1, y)) kerb(X(x), Z(y), X(x), Z(y + 1), -1, 0);
        if (sunken(x, y + 1)) kerb(X(x), Z(y + 1), X(x + 1), Z(y + 1), 0, 1);
        if (sunken(x, y - 1)) kerb(X(x + 1), Z(y), X(x), Z(y), 0, -1);
      }
    }
    const build = (p: number[], n: number[], u: number[], mat: THREE.Material) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      this.board.add(m);
    };
    build(pos, nor, uv, new THREE.MeshToonMaterial({ color: 0xc4c8dc, map: battlefieldTexture(grid, world.roads), gradientMap: toonGradient() }));
    build(kerbPos, kerbNor, kerbUv, hull(0x8a98c2));
  }

  /** Ground height under a sim position, eased across kerbs so units step rather than pop. */
  private groundAt(x: number, y: number): number {
    const { grid } = this.world;
    let low = 0;
    for (const [dx, dy] of [[-0.15, -0.15], [0.15, -0.15], [-0.15, 0.15], [0.15, 0.15]] as const) {
      const tx = Math.floor(x + dx);
      const ty = Math.floor(y + dy);
      // Enemies enter from beyond the west edge, level with the road.
      if (tx < 0 || (grid.inBounds(tx, ty) && grid.tile(tx, ty) === Tile.Road)) low++;
    }
    return (low / 4) * ROAD_Y;
  }

  private buildSharedObjects(): void {
    // Enemy layers.
    for (const kind of ENEMY_ORDER) {
      const def = ENEMIES[kind];
      const g = enemyGeometry(kind);
      // Hull tint and accent colour are per-instance so bosses can carry their own livery.
      const bodyMat = hull(0xffffff).clone();
      const body = new THREE.InstancedMesh(g.body, bodyMat, MAX_PER_KIND);
      body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_KIND * 3), 3);
      const gl = new THREE.InstancedMesh(g.glow, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), MAX_PER_KIND);
      gl.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_KIND * 3), 3);
      body.castShadow = true;
      body.receiveShadow = true;
      body.count = gl.count = 0;
      body.frustumCulled = gl.frustumCulled = false;
      const trail = new THREE.InstancedMesh(
        g.body,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false }),
        TRAIL_LENGTH * 4,
      );
      trail.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(TRAIL_LENGTH * 4 * 3), 3);
      trail.count = 0;
      trail.frustumCulled = false;
      this.scene.add(trail);
      const layer: EnemyLayer = { body, glow: gl, trail, hover: g.hover };
      void def;
      {
        layer.cloak = new THREE.InstancedMesh(
          g.body,
          new THREE.MeshStandardMaterial({ color: 0x9ffcff, transparent: true, opacity: 0.12, roughness: 0.1, metalness: 1, depthWrite: false }),
          MAX_PER_KIND,
        );
        layer.cloak.count = 0;
        layer.cloak.frustumCulled = false;
        this.scene.add(layer.cloak);
      }
      this.scene.add(body, gl);
      this.enemyLayers.set(kind, layer);
    }
    const bar = new THREE.PlaneGeometry(1, 1);
    const barMat = () => new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true });
    this.hpBg = new THREE.InstancedMesh(bar, barMat(), 600);
    this.hpFill = new THREE.InstancedMesh(bar, barMat(), 600);
    this.shieldFill = new THREE.InstancedMesh(bar, barMat(), 600);
    for (const m of [this.hpBg, this.hpFill, this.shieldFill]) {
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = 10;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(600 * 3), 3);
      this.scene.add(m);
    }
    this.bullets = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.06, 0.5, 2, 6).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), 800);
    this.bullets.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(800 * 3), 3);
    this.shells = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }), 200);
    this.shells.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(200 * 3), 3);
    this.drones = new THREE.InstancedMesh(
      new THREE.ConeGeometry(0.18, 0.45, 3).rotateZ(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0x7dff6a, emissiveIntensity: 2.4 }),
      200,
    );
    this.fields = new THREE.InstancedMesh(
      new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13, depthWrite: false, blending: THREE.AdditiveBlending }),
      64,
    );
    this.fields.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(64 * 3), 3);
    for (const m of [this.bullets, this.shells, this.drones, this.fields]) {
      m.count = 0;
      m.frustumCulled = false;
      this.scene.add(m);
    }

    const linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4000 * 6), 3));
    linkGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(4000 * 6), 3));
    this.links = new THREE.LineSegments(linkGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false }));
    this.links.frustumCulled = false;
    this.scene.add(this.links);
    const pktGeo = new THREE.BufferGeometry();
    pktGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4000 * 3), 3));
    pktGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(4000 * 3), 3));
    const tex = glowTexture();
    this.packets = new THREE.Points(pktGeo, new THREE.PointsMaterial({ map: tex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.packets.frustumCulled = false;
    this.scene.add(this.packets);
    const flowGeo = new THREE.BufferGeometry();
    flowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(400 * 3), 3));
    this.flow = new THREE.Points(flowGeo, new THREE.PointsMaterial({ map: tex, color: 0xff3b3b, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flow.frustumCulled = false;
    this.scene.add(this.flow);

    this.hoverTile = new THREE.Mesh(
      new THREE.PlaneGeometry(TILE * 0.96, TILE * 0.96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.25, depthWrite: false }),
    );
    this.hoverTile.position.y = 0.04;
    this.scene.add(this.hoverTile);
    const ringMat = (c: number, o: number) => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false });
    this.ringWeapon = new THREE.LineLoop(circle(), ringMat(0xffffff, 1));
    this.ringSensor = new THREE.LineLoop(circle(), ringMat(0xffffff, 0.75));
    this.ringComm = new THREE.LineLoop(circle(), ringMat(0x4d8bff, 1));
    for (const r of [this.ringWeapon, this.ringSensor, this.ringComm]) {
      r.position.y = 0.12;
      this.scene.add(r);
    }
    const plGeo = new THREE.BufferGeometry();
    plGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(200 * 6), 3));
    this.previewLinks = new THREE.LineSegments(plGeo, new THREE.LineDashedMaterial({ color: 0x7df9ff, dashSize: 0.5, gapSize: 0.35, transparent: true, opacity: 0.9 }));
    this.previewLinks.frustumCulled = false;
    this.scene.add(this.previewLinks);
    this.selectMarker = new THREE.Mesh(
      new THREE.RingGeometry(1.05, 1.25, 6).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.selectMarker.position.y = 0.08;
    this.scene.add(this.selectMarker);
    // Pulsing ground sigils beneath bosses.
    this.bossMarkers = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.8, 1, 6, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      32,
    );
    this.bossMarkers.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(32 * 3), 3);
    // A glowing ground ring in each enemy's colour so contacts read against dark asphalt.
    this.enemyRings = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.62, 1, 24, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      600,
    );
    this.enemyRings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(600 * 3), 3);
    this.enemyRings.count = 0;
    this.enemyRings.frustumCulled = false;
    this.enemyRings.renderOrder = 1;
    this.scene.add(this.enemyRings);
    // Network view power overlay: a disc under every structure, coloured by its sector's power state.
    this.powerDiscs = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.55, 0.95, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      400,
    );
    this.powerDiscs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(400 * 3), 3);
    this.powerDiscs.count = 0;
    this.powerDiscs.frustumCulled = false;
    this.scene.add(this.powerDiscs);
    this.bossMarkers.count = 0;
    this.bossMarkers.frustumCulled = false;
    this.scene.add(this.bossMarkers);
  }

  /** Builds the board for a new world (called on every new game). */
  load(world: World): void {
    this.world = world;
    for (const v of this.towers.values()) this.dynamic.remove(v.model.root);
    this.towers.clear();
    this.board.clear();
    this.dynamic.clear();
    const { grid } = world;
    const W = grid.width * TILE;
    const H = grid.height * TILE;
    this.rig.bounds.set(new THREE.Vector2(-W / 2, -H / 2), new THREE.Vector2(W / 2, H / 2));
    this.rig.focus(0, 0);

    this.buildSlab(W, H);
    this.buildFloor(world);
    // Low perimeter kerb with a neon strip: tall walls would hide the front row of tiles.
    const wallMat = hull(0x8592bd);
    const strip = glow(0x35e0ff, 1.2);
    const wall = (x: number, z: number, w: number, d: number) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, 0.5, d, 2, 0.08), wallMat);
      m.position.set(x, 0.05, z);
      m.castShadow = m.receiveShadow = true;
      this.board.add(m);
      const s = new THREE.Mesh(new THREE.BoxGeometry(w * 0.995, 0.04, 0.12), strip);
      if (d > w) s.scale.set(0.12 / w, 1, d / 0.12);
      s.position.set(x, 0.31, z);
      this.board.add(s);
    };
    wall(0, -H / 2 - 0.4, W + 1.6, 0.8);
    wall(0, H / 2 + 0.4, W + 1.6, 0.8);
    wall(W / 2 + 0.4, 0, 0.8, H);
    // West wall leaves gaps at the spawn gates.
    const gates = world.map.spawns.map((s) => s.y);
    let start = 0;
    for (let y = 0; y <= grid.height; y++) {
      if (y === grid.height || gates.includes(y)) {
        if (y > start) wall(-W / 2 - 0.4, ((start + y) / 2 - grid.height / 2) * TILE, 0.8, (y - start) * TILE);
        start = y + 1;
      }
    }
    // Spawn gates.
    for (const s of world.map.spawns) {
      const p = this.toWorld(0, s.y + 0.5);
      const g = new THREE.Group();
      g.position.set(p.x - 0.6, 0, p.z);
      for (const dz of [-1.1, 1.1]) {
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3.2, 0.5), wallMat);
        pylon.position.set(0, 1.6, dz);
        pylon.castShadow = true;
        g.add(pylon);
      }
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 2.8), wallMat);
      top.position.y = 3.2;
      g.add(top);
      const field = new THREE.Mesh(
        new THREE.PlaneGeometry(1.8, 2.8),
        new THREE.MeshBasicMaterial({ color: 0xff2040, transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      field.rotation.y = Math.PI / 2;
      field.position.y = 1.5;
      g.add(field);
      const light = new THREE.PointLight(0xff2040, 6, 9, 2);
      light.position.set(1, 2, 0);
      g.add(light);
      this.board.add(g);
    }
    // Blocked terrain: research blocks, containers and bunkers.
    const blockMat = hull(0xff8a5c);
    const winTex = windowTexture();
    winTex.repeat.set(0.5, 0.35);
    const labMat = new THREE.MeshToonMaterial({ color: 0x7f8dc4, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 1.3, gradientMap: toonGradient() });
    const pipeMat = hull(0x9aa6c8);
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (grid.tile(x, y) !== Tile.Blocked) continue;
        const p = this.toWorld(x + 0.5, y + 0.5);
        const r = rnd();
        if (r < 0.55) {
          // Kept low: at this angle a block hides about 1.4 times its height of ground behind it.
          const h = 0.9 + rnd() * 1.2;
          const m = new THREE.Mesh(new RoundedBoxGeometry(TILE * 0.92, h, TILE * 0.92, 2, 0.1), labMat);
          m.position.set(p.x, h / 2, p.z);
          m.castShadow = m.receiveShadow = true;
          this.board.add(m);
          const roof = new THREE.Mesh(new RoundedBoxGeometry(TILE * 0.5, 0.3, TILE * 0.4, 2, 0.06), blockMat);
          roof.position.set(p.x, h + 0.15, p.z);
          roof.castShadow = true;
          this.board.add(roof);
        } else if (r < 0.8) {
          for (let i = 0; i < 2; i++) {
            const c = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.75, 0.8, 2, 0.05), hull([0xe0584a, 0x3f95d6, 0x7dbb4a][Math.floor(rnd() * 3)]!));
            c.position.set(p.x, 0.375 + i * 0.75, p.z + (i ? 0.1 : -0.1));
            c.rotation.y = rnd() * 0.3;
            c.castShadow = c.receiveShadow = true;
            this.board.add(c);
          }
        } else {
          const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.72, 0.35, 6, 20), pipeMat);
          tank.position.set(p.x, 0.75, p.z);
          tank.castShadow = true;
          this.board.add(tank);
          const band = new THREE.Mesh(new THREE.CylinderGeometry(0.77, 0.77, 0.08, 16), glow(0xffd040, 1.2));
          band.position.set(p.x, 0.85, p.z);
          this.board.add(band);
        }
      }
    }
    // Street lamps along the roads.
    const lampMat = glow(0xffc070, 2);
    for (let y = 0; y < grid.height; y += 3) {
      for (let x = 1; x < grid.width; x += 4) {
        if (grid.isRoad(x, y) || grid.tile(x, y) !== Tile.Build) continue;
        if (!grid.isRoad(x, y + 1) && !grid.isRoad(x, y - 1) && !grid.isRoad(x + 1, y) && !grid.isRoad(x - 1, y)) continue;
        const p = this.toWorld(x + 0.15, y + 0.15);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.6, 6), pipeMat);
        pole.position.set(p.x, 0.8, p.z);
        this.board.add(pole);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), lampMat);
        bulb.position.set(p.x, 1.62, p.z);
        this.board.add(bulb);
      }
    }
    this.mergeStatic(this.board);
    // Command core.
    this.core = buildCoreModel();
    this.toWorld(world.core.x, world.core.y, 0, this.core.root.position);
    this.board.add(this.core.root);
    this.effects.setHome(this.toWorld(world.core.x, world.core.y, 2.4));
    this.cloakState.clear();
    this.trails.clear();
    const coreLight = new THREE.PointLight(0x35e0ff, 18, 16, 2);
    coreLight.position.set(this.core.root.position.x, 4, this.core.root.position.z);
    this.board.add(coreLight);

    // Enemy route flow particles.
    this.flowPaths = world.roads.map((r) => {
      const pts = r.map((p) => this.toWorld(p.x, p.y, 0.15));
      const len = [0];
      for (let i = 1; i < pts.length; i++) len.push(len[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
      return { pts, len, total: len[len.length - 1]! };
    });
    this.clearPreview();
  }

  /**
   * Bakes static scenery into one mesh per material: hundreds of props become a handful of draw
   * calls, which matters twice over because the shadow pass draws them again.
   */
  private mergeStatic(group: THREE.Group): void {
    group.updateMatrixWorld(true);
    const byMat = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean }>();
    const remove: THREE.Object3D[] = [];
    for (const child of group.children) {
      const m = child as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) continue;
      const mat = m.material as THREE.Material;
      if (mat.transparent) continue;
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) continue;
      g = g.applyMatrix4(m.matrixWorld);
      const entry = byMat.get(mat) ?? { geos: [], cast: false };
      entry.geos.push(g);
      entry.cast ||= m.castShadow;
      byMat.set(mat, entry);
      remove.push(m);
    }
    for (const o of remove) group.remove(o);
    for (const [mat, { geos, cast }] of byMat) {
      const merged = mergeGeometries(geos);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  // ------------------------------------------------------------------ events

  handleEvents(events: GameEvent[]): void {
    const v = new THREE.Vector3();
    for (const e of events) {
      switch (e.t) {
        case 'impact':
          if (e.kind === 'shell') this.effects.explosion(this.toWorld(e.x, e.y, 0.4, v), e.radius * TILE * 0.6, 0xff8a2a, this.groundAt(e.x, e.y), true);
          else if (e.kind === 'siege') this.effects.explosion(this.toWorld(e.x, e.y, 0.6, v), 1.2, 0xff3a30, 0, true);
          else {
            // The sim reports where a hit landed; the enemy standing there decides how it looks.
            const hit = this.enemyNear(e.x, e.y);
            const color = e.kind === 'drone' ? 0x7dff6a : hit && hit.shield > 0 ? 0x40c8ff : hit?.boss ? hit.boss.color : (hit?.def.color ?? 0x9ff2ff);
            const height = hit?.flying ? this.enemyLayers.get(hit.kind)!.hover : 0.7;
            const armored = e.kind === 'bullet' && !!hit && hit.shield <= 0 && hit.def.armor >= 3;
            this.effects.impact(this.toWorld(e.x, e.y, height, v), color, armored, this.groundAt(e.x, e.y));
          }
          break;
        case 'kill': {
          const def = ENEMIES[e.enemy];
          const big = e.boss || def.kind === 'overmind';
          const hover = this.enemyLayers.get(e.enemy)!.hover;
          const floor = this.groundAt(e.x, e.y);
          this.toWorld(e.x, e.y, hover || 0.6, v);
          if (big) this.effects.bigExplosion(v, 3.6, 0xffa030, floor);
          else this.effects.explosion(v, 0.5 + def.radius * 1.3, def.color, floor, !hover && def.radius >= 0.4);
          if (e.reward > 0) this.effects.popup(this.toWorld(e.x, e.y, big ? 3 : 1.6, v), `+${e.reward}`, '#ffd84d', big ? 1.8 : 0.75, big ? 2 : 1);
          if (e.reward > 0) this.effects.dropCoins(this.toWorld(e.x, e.y, hover || 0.6, v), big ? 14 : Math.min(6, Math.max(1, Math.round(e.reward / 5))), floor);
          if (big) {
            this.rig.shake = 2;
            this.effects.shockwave(this.toWorld(e.x, e.y, 0, v), 12, 0xffb040, 0.9);
          }
          break;
        }
        case 'bossSpawn':
          this.rig.shake = Math.max(this.rig.shake, 0.8);
          break;
        case 'emp':
          this.effects.shockwave(this.toWorld(e.x, e.y, 0, v), e.radius * TILE, 0x7df9ff, 0.6);
          this.effects.ring(this.toWorld(e.x, e.y, 0, v), e.radius * TILE, 0xffffff, 0.4);
          this.effects.sparks(this.toWorld(e.x, e.y, 1, v), 24, 0x7df9ff, 8);
          this.discharge(e.x, e.y, 1.8, e.radius, 0x7df9ff, [...this.world.structures.values()], 14, 0.4);
          break;
        case 'earlyCall':
          this.effects.popup(this.toWorld(this.world.core.x, this.world.core.y, 6, v), `+${e.bonus} EARLY`, '#7df9ff', 1.6, 1.8);
          break;
        case 'pulse':
          this.effects.ring(this.toWorld(e.x, e.y, 0, v), e.radius * TILE, 0xb066ff, 0.55);
          this.discharge(e.x, e.y, 2, e.radius, 0xb066ff, this.world.enemies, 7, 0.28);
          break;
        case 'shot': {
          if (e.source === 'siege') {
            this.effects.flash(this.toWorld(e.x, e.y, 1.1, v), 1.4, 0xff4040);
            break;
          }
          const view = [...this.world.structures.values()].find((s) => s.x === e.x && s.y === e.y);
          if (view) {
            const tv = this.towers.get(view.id);
            if (tv) tv.recoilT = 0.12;
          }
          const ang = Math.atan2(e.ty - e.y, e.tx - e.x);
          const heavy = e.source === 'longshot';
          const reach = heavy ? 2 : 1.2;
          const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
          this.toWorld(e.x, e.y, heavy ? 1.45 : 0.92, v).addScaledVector(dir, reach);
          this.effects.muzzle(v, dir, heavy, heavy ? 0xff9a3a : 0x5fe0ff, 0);
          break;
        }
        case 'destroyed':
          this.effects.explosion(this.toWorld(e.x, e.y, 0.8, v), 2.2, 0xff6a20, 0, true);
          this.effects.puff(this.toWorld(e.x, e.y, 0.5, v), 6, 2.2);
          this.rig.shake = Math.max(this.rig.shake, 0.6);
          break;
        case 'built':
          this.effects.shockwave(this.toWorld(e.x, e.y, 0, v), TILE * 1.3, TOWERS[e.kind].color, 0.6);
          this.effects.sparks(this.toWorld(e.x, e.y, 0.5, v), 20, TOWERS[e.kind].color, 4);
          this.effects.puff(this.toWorld(e.x, e.y, 0.2, v), 4, 1);
          break;
        case 'upgraded': {
          const st = [...this.world.structures.values()].find((s) => s.x === e.x && s.y === e.y);
          const tier = st?.level ?? 1;
          this.effects.upgradeBeam(this.toWorld(e.x, e.y, 0, v), TOWERS[e.kind].color, tier);
          this.effects.floorShock(this.toWorld(e.x, e.y, 0, v), TOWERS[e.kind].color, tier);
          this.effects.popup(this.toWorld(e.x, e.y, 3.2, v), `TIER ${tier}`, tier >= 3 ? '#ffd36b' : '#ffffff', 1.1, 1.6);
          this.rig.shake = Math.max(this.rig.shake, 0.25);
          break;
        }
        case 'sold':
          this.effects.ring(this.toWorld(e.x, e.y, 0, v), TILE, 0xffffff, 0.5);
          break;
        case 'shieldHit':
          this.shieldHit(e.x, e.y);
          break;
        case 'leak':
          this.rig.shake = Math.max(this.rig.shake, 0.5);
          this.effects.explosion(this.toWorld(this.world.core.x, this.world.core.y, 2, v), 2, 0xff2050);
          break;
        default:
          break;
      }
    }
  }

  private enemyNear(x: number, y: number): Enemy | undefined {
    let best: Enemy | undefined;
    let bestD = 0.8 * 0.8;
    for (const e of this.world.enemies) {
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  /** Lightning from a source to everything it reached, or loose arcs if nothing was in range. */
  private discharge(x: number, y: number, height: number, radius: number, color: number, targets: Iterable<{ x: number; y: number; flying?: boolean }>, max: number, life: number): void {
    const from = this.toWorld(x, y, height);
    const to = new THREE.Vector3();
    let n = 0;
    for (const t of targets) {
      if (n >= max) break;
      if (Math.hypot(t.x - x, t.y - y) > radius) continue;
      this.toWorld(t.x, t.y, t.flying ? 2.2 : 0.8, to);
      this.effects.lightning(from, to, color, 0.09, life);
      this.effects.zap(to, color);
      n++;
    }
    for (; n < 3; n++) {
      const a = Math.random() * Math.PI * 2;
      const r = radius * (0.35 + Math.random() * 0.3);
      this.effects.lightning(from, this.toWorld(x + Math.cos(a) * r, y + Math.sin(a) * r, 0.1, to), color, 0.06, life * 0.7);
    }
  }

  /** Ripples the dome covering a protected structure, on the side facing the nearest attacker. */
  private shieldHit(x: number, y: number): void {
    for (const s of this.world.structures.values()) {
      const dome = this.towers.get(s.id)?.dome;
      if (!dome || Math.hypot(s.x - x, s.y - y) > s.stats.shieldRadius) continue;
      let near: Enemy | undefined;
      let best = Infinity;
      for (const e of this.world.enemies) {
        const d = Math.hypot(e.x - x, e.y - y);
        if (d < best) {
          best = d;
          near = e;
        }
      }
      const dir = new THREE.Vector3((near?.x ?? x) - s.x, 1.2, (near?.y ?? y) - s.y).normalize();
      dome.hit(dir);
      this.effects.impact(this.toWorld(s.x, s.y, 0).addScaledVector(dir, s.stats.shieldRadius * TILE), 0x3dffd2, false, 0);
      return;
    }
  }

  // ------------------------------------------------------------------ per-frame

  render(dt: number, alpha: number, view: ViewState): void {
    this.time += dt;
    this.frameDt = dt;
    const w = this.world;
    this.syncTowers(view);
    this.syncEnemies(alpha);
    this.syncStealth();
    this.syncProjectiles(alpha);
    this.syncNetwork(view);
    this.syncOverlays(view);
    this.syncFlow(view.showPaths);
    this.core.rings[0]!.rotation.y += dt * 0.6;
    this.core.rings[1]!.rotation.y -= dt * 0.9;
    const integrity = w.coreHp / w.coreMaxHp;
    this.core.beacon.emissive.setHex(integrity > 0.5 ? 0x35e0ff : integrity > 0.25 ? 0xffb030 : 0xff2040);
    this.core.beacon.emissiveIntensity = 2 + Math.sin(this.time * (integrity > 0.25 ? 3 : 10)) * 1.2;
    this.syncAmbience(view.weather, integrity);
    this.effects.update(dt);
    this.rig.update(dt);
    this.syncView();
    // Shadows refresh at ~20 Hz; motion at this camera distance hides the difference.
    this.shadowClock += dt;
    if (this.shadowClock >= 0.05 || this.rig.turning) {
      this.shadowClock = 0;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.useBloom) this.composer.render(dt);
    else this.renderer.render(this.scene, this.rig.camera);
  }

  /** Rain on some waves, and embers while the core is in danger. */
  private syncAmbience(weather: boolean, integrity: number): void {
    const dt = this.frameDt;
    const { grid } = this.world;
    const { visibleHeight, camera } = this.rig;
    const width = camera.right - camera.left;
    this.rain.update(dt, weather && isRainy(this.world.waveIndex), this.rig.target, visibleHeight, width, this.container.clientHeight / visibleHeight);
    this.sun.intensity = SUN_INTENSITY * (1 - this.rain.intensity * 0.22);
    const landing = () => {
      const x = Math.random() * grid.width;
      const y = Math.random() * grid.height;
      return this.toWorld(x, y, this.groundAt(x, y) + 0.05);
    };
    if (Math.random() < this.rain.intensity * 45 * dt) this.effects.splash(landing());
    if (integrity < EMBERS_BELOW && Math.random() < (1 - integrity / EMBERS_BELOW) * 30 * dt + 8 * dt) {
      this.effects.motes(landing(), 1, 0xff6a30, 1, 1.8, 2.4);
    }
  }

  /** Cloak and reveal bursts, and afterimages behind sprinting bosses. */
  private syncStealth(): void {
    const seen = new Set<number>();
    for (const l of this.enemyLayers.values()) l.trail.count = 0;
    for (const e of this.world.enemies) {
      if (e.def.cloaked || e.boss?.cloak) {
        seen.add(e.id);
        const st = this.cloakState.get(e.id);
        if (!st) this.cloakState.set(e.id, { revealed: e.revealed, cooldown: 0 });
        else {
          st.cooldown -= this.frameDt;
          if (st.revealed !== e.revealed && st.cooldown <= 0) {
            st.revealed = e.revealed;
            st.cooldown = CLOAK_FX_COOLDOWN;
            this.effects.dissolve(this.toWorld(e.x, e.y, this.groundAt(e.x, e.y)), 1.6 * e.scale, e.def.radius * 2 * e.scale, e.boss?.color ?? e.def.color, e.revealed);
          }
        }
      }
      if (e.boss && e.hasteTimer > 0 && e.revealed) {
        let t = this.trails.get(e.id);
        if (!t) this.trails.set(e.id, (t = { kind: e.kind, color: e.boss.color, clock: 0, poses: [] }));
      }
    }
    for (const id of this.cloakState.keys()) if (!seen.has(id)) this.cloakState.delete(id);
    for (const [id, t] of this.trails) {
      const e = this.world.enemies.find((o) => o.id === id);
      t.clock += this.frameDt;
      while (t.clock >= TRAIL_STEP) {
        t.clock -= TRAIL_STEP;
        if (e && e.hasteTimer > 0 && e.revealed) t.poses.push(this.enemyMatrix(e, 1, new THREE.Matrix4()));
        // Once the sprint ends the oldest images keep dropping off until none are left.
        if (t.poses.length > TRAIL_LENGTH || !e || e.hasteTimer <= 0) t.poses.shift();
      }
      if (!t.poses.length && (!e || e.hasteTimer <= 0)) {
        this.trails.delete(id);
        continue;
      }
      const { trail } = this.enemyLayers.get(t.kind)!;
      for (const [i, pose] of t.poses.entries()) {
        if (trail.count >= TRAIL_LENGTH * 4) break;
        trail.setMatrixAt(trail.count, pose);
        trail.setColorAt(trail.count++, _c.setHex(t.color).multiplyScalar(0.5 + (0.9 * i) / TRAIL_LENGTH));
      }
      trail.instanceMatrix.needsUpdate = true;
      trail.instanceColor!.needsUpdate = true;
    }
  }

  /** Keeps lighting and point sizes locked to the camera, as pre-drawn isometric sprites would be. */
  private syncView(): void {
    const { heading, visibleHeight } = this.rig;
    // Upper-left key light: tops brightest, left faces mid, right faces in shade, from all four headings.
    const place = (light: THREE.DirectionalLight, turn: number, flat: number, height: number) =>
      light.position.set(Math.sin(heading + turn) * flat, height, Math.cos(heading + turn) * flat);
    place(this.sun, -1.2, 40, 57);
    place(this.rim, 1.1, 50, 22);
    const pixelsPerUnit = this.container.clientHeight / visibleHeight;
    (this.packets.material as THREE.PointsMaterial).size = 0.45 * pixelsPerUnit;
    (this.flow.material as THREE.PointsMaterial).size = 0.5 * pixelsPerUnit;
    this.effects.setPointScale(pixelsPerUnit);
    this.effects.setView(this.rig.camera.getWorldDirection(new THREE.Vector3()).negate());
  }

  private syncTowers(view: ViewState): void {
    const w = this.world;
    for (const [id, tv] of this.towers) {
      if (!w.structures.has(id)) {
        this.dynamic.remove(tv.model.root);
        this.towers.delete(id);
      }
    }
    for (const s of w.structures.values()) {
      let tv = this.towers.get(s.id);
      if (!tv) tv = this.createTowerView(s);
      if (tv.level !== s.level) this.setLevel(tv, s);
      const m = tv.model;
      // Aim (sim y maps to world z, so yaw is -aim).
      const targetYaw = -s.aim;
      if (s.kind === 'sentinel' || s.kind === 'longshot') {
        let d = targetYaw - m.head.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        m.head.rotation.y += d * Math.min(1, 0.25 * (s.kind === 'sentinel' ? 2 : 1));
      }
      const active = s.efficiency > 0.45;
      const stunned = s.stun > 0;
      for (const sp of m.spinners) sp.rotation.y += (s.kind === 'overwatch' ? 0.03 : s.kind === 'fabricator' ? 0.02 : 0.05) * (active && !stunned ? 1 : 0.2);
      if (m.rotor) m.rotor.rotation.x += s.targetId >= 0 && !stunned ? 0.6 : 0.02;
      if (stunned && Math.random() < this.frameDt * 9) this.effects.crackle(this.toWorld(s.x, s.y, 0.2), 0.75, 0x7df9ff);
      const hint = this.upgradeAffordable(s);
      tv.upgradeHint.visible = hint;
      if (hint) tv.upgradeHint.position.y = 2.6 + (s.kind === 'overwatch' ? 1.6 : 0) + Math.sin(this.time * 4 + s.id) * 0.15;
      if (m.recoil) {
        tv.recoilT = Math.max(0, tv.recoilT - 1 / 60);
        m.recoil.position.x = -tv.recoilT * (s.kind === 'longshot' ? 2.2 : 1.2);
      }
      // Status lighting: trim reflects network state; accents flash on fire / damage.
      const trim = m.accents[0]!;
      const base = TOWERS[s.kind].color;
      if (s.hitFlash > 0) trim.emissive.setHex(0xff2020);
      else if (stunned) trim.emissive.setHex(Math.sin(this.time * 30) > 0 ? 0x7df9ff : 0x001018);
      else if (s.jammed) trim.emissive.setHex(Math.sin(this.time * 20) > 0 ? 0xb040ff : 0x200030);
      else if (!s.coreLinked) trim.emissive.setHex(s.uplink ? 0x4d8bff : 0xff8c1a);
      else trim.emissive.setHex(base);
      // Power feedback. Brownout: lights stutter and a warning icon appears. Overcharge: hotter
      // lights and electrical crackle. Jamming has its own purple strobe, so it is excluded here.
      const draws = s.stats.power > 0;
      const brown = draws && !s.jammed && s.efficiency < 0.99;
      const over = draws && s.efficiency > 1.01;
      const acc = m.accents[1]!;
      let glowK = 0.35 + 0.65 * Math.min(1, s.efficiency);
      if (brown) glowK *= Math.random() < (1 - s.efficiency) * 0.5 ? 0.1 : 1;
      if (over) glowK *= 1 + (s.efficiency - 1) * 2.4;
      acc.emissiveIntensity = (s.fireFlash > 0 ? 5 : 2.2) * glowK;
      // A brownout warning outranks the upgrade chevron.
      tv.powerIcon.visible = brown;
      if (brown) tv.upgradeHint.visible = false;
      if (brown) {
        const battery = s.efficiency <= 0.41;
        tv.powerIcon.material.map = battery ? this.batteryTex : this.lowPowerTex;
        tv.powerIcon.position.y = 2.7 + (s.kind === 'overwatch' ? 1.6 : 0);
        tv.powerIcon.material.opacity = 0.65 + 0.35 * Math.sin(this.time * 6 + s.id);
      }
      // Rates are per second, so effects look the same at any frame rate.
      if (over && Math.random() < (s.efficiency - 1) * 18 * this.frameDt) this.effects.aura(this.toWorld(s.x, s.y, 0), 0x7fe6ff);
      const health = s.hp / s.maxHp;
      if (health < SMOKE_BELOW) {
        const severity = Math.max(0, 1 - health / BURN_BELOW);
        if (Math.random() < (7 + severity * 26) * this.frameDt) this.effects.burn(this.toWorld(s.x, s.y, s.kind === 'overwatch' ? 1.6 : 0.5), severity > 0 ? 0.35 + severity * 0.65 : 0);
      }
      tv.commRing.visible = view.showNetwork;
      if (tv.dome) {
        const k = s.stats.shieldCapacity > 0 ? s.shieldPool / s.stats.shieldCapacity : 0;
        const radius = s.stats.shieldRadius * TILE;
        if (tv.dome.update(this.frameDt, this.time, k, radius)) {
          this.effects.shatter(this.toWorld(s.x, s.y, 0), radius, 0x3dffd2);
          this.rig.shake = Math.max(this.rig.shake, 0.4);
        }
      }
    }
  }

  private createTowerView(s: Structure): TowerView {
    const model = buildTowerModel(s.kind, s.level);
    this.toWorld(s.x, s.y, 0, model.root.position);
    model.head.rotation.y = -s.aim;
    const pips = new THREE.Group();
    model.root.add(pips);
    const upgradeHint = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.hintTex, transparent: true, depthTest: false, depthWrite: false }));
    upgradeHint.scale.set(1.5, 0.56, 1);
    upgradeHint.renderOrder = 15;
    upgradeHint.visible = false;
    model.root.add(upgradeHint);
    const powerIcon = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.lowPowerTex, transparent: true, depthTest: false, depthWrite: false }));
    powerIcon.scale.set(2.2, 0.82, 1);
    powerIcon.renderOrder = 15;
    powerIcon.visible = false;
    model.root.add(powerIcon);
    const commRing = new THREE.LineLoop(circle(), new THREE.LineBasicMaterial({ color: 0x4d8bff, transparent: true, opacity: 0.35 }));
    commRing.position.y = 0.1;
    commRing.scale.setScalar(s.stats.commRange * TILE);
    commRing.visible = false;
    model.root.add(commRing);
    const tv: TowerView = { model, level: s.level, pips, commRing, recoilT: 0, upgradeHint, powerIcon };
    if (s.kind === 'bastion') {
      tv.dome = new ShieldDome();
      model.root.add(tv.dome.mesh);
    }
    this.dynamic.add(model.root);
    this.towers.set(s.id, tv);
    return tv;
  }

  /** Swaps in the upgraded model: each tier adds armour, weapons and trim, and scales the turret up. */
  private setLevel(tv: TowerView, s: Structure): void {
    tv.level = s.level;
    const old = tv.model;
    const next = buildTowerModel(s.kind, s.level);
    next.root.position.copy(old.root.position);
    next.head.rotation.y = old.head.rotation.y;
    for (const child of [tv.pips, tv.commRing, tv.upgradeHint, tv.powerIcon, ...(tv.dome ? [tv.dome.mesh] : [])]) next.root.add(child);
    this.dynamic.remove(old.root);
    this.dynamic.add(next.root);
    tv.model = next;
    tv.pips.clear();
    const mat = glow(s.level >= 3 ? 0xffd36b : 0xffe14d, 2.5);
    for (let i = 0; i < s.level; i++) {
      const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), mat);
      pip.position.set(-0.3 + i * 0.3, 0.3, 0.95);
      tv.pips.add(pip);
    }
    next.head.scale.setScalar(1 + s.level * 0.08);
    tv.commRing.scale.setScalar(s.stats.commRange * TILE);
  }

  /** World transform of an enemy's model, interpolated between sim steps. */
  private enemyMatrix(e: Enemy, alpha: number, out: THREE.Matrix4): THREE.Matrix4 {
    const { hover } = this.enemyLayers.get(e.kind)!;
    const x = e.px + (e.x - e.px) * alpha;
    const y = e.py + (e.y - e.py) * alpha;
    const bob = hover > 0 ? hover + Math.sin(this.time * 3 + e.phase) * 0.15 : this.groundAt(x, y) + Math.abs(Math.sin(this.time * 9 + e.phase)) * 0.05;
    // Small chassis get a size boost so they stay readable at strategy zoom.
    const small = 1 + Math.max(0, 0.32 - e.def.radius) * 2;
    const scale = (e.kind === 'overmind' ? 1.6 : ENEMY_SCALE * small) * e.scale;
    return out.compose(this.toWorld(x, y, bob, _p), _q.setFromAxisAngle(UP, -e.heading), _s.setScalar(scale));
  }

  private syncEnemies(alpha: number): void {
    const counts = new Map<EnemyKind, number>();
    const cloakCounts = new Map<EnemyKind, number>();
    for (const l of this.enemyLayers.values()) {
      l.body.count = l.glow.count = 0;
      if (l.cloak) l.cloak.count = 0;
    }
    let bars = 0;
    let nm = 0;
    let nr = 0;
    const camQ = this.rig.camera.quaternion;
    const pos = new THREE.Vector3();
    for (const e of this.world.enemies) {
      const layer = this.enemyLayers.get(e.kind)!;
      const x = e.px + (e.x - e.px) * alpha;
      const y = e.py + (e.y - e.py) * alpha;
      this.enemyMatrix(e, alpha, _m);
      pos.setFromMatrixPosition(_m);
      const accent = e.boss ? e.boss.color : e.def.color;
      if (e.revealed) {
        const i = counts.get(e.kind) ?? 0;
        if (i >= MAX_PER_KIND) continue;
        layer.body.setMatrixAt(i, _m);
        layer.glow.setMatrixAt(i, _m);
        // Bosses wear a darker, accent-tinted hull; hasted bosses glow hotter.
        if (e.boss) _c.setHex(accent).lerp(_tmpC.setHex(0x3a3f58), 0.4);
        else _c.setHex(0xe6eaf5).lerp(_tmpC.setHex(accent), 0.78);
        layer.body.setColorAt(i, _c);
        const hot = e.hasteTimer > 0 ? 6 : 3;
        layer.glow.setColorAt(i, _c.setHex(accent).multiplyScalar(hot));
        counts.set(e.kind, i + 1);
        if (!e.boss && nr < 600) {
          this.toWorld(x, y, 0.06, _p);
          _m.compose(_p, _q.identity(), _s.setScalar(Math.max(0.34, e.def.radius * TILE * 1.9) * e.scale));
          this.enemyRings.setMatrixAt(nr, _m);
          this.enemyRings.setColorAt(nr++, _c.setHex(accent).multiplyScalar(1.6));
        }
        if (e.boss && nm < 32) {
          this.toWorld(x, y, 0.07, _p);
          _m.compose(_p, _q.setFromAxisAngle(UP, this.time * 1.5), _s.setScalar(e.def.radius * TILE * 2.4 * (1 + Math.sin(this.time * 5) * 0.06)));
          this.bossMarkers.setMatrixAt(nm, _m);
          this.bossMarkers.setColorAt(nm++, _c.setHex(accent).multiplyScalar(2));
        }
      } else if (layer.cloak) {
        const i = cloakCounts.get(e.kind) ?? 0;
        layer.cloak.setMatrixAt(i, _m);
        cloakCounts.set(e.kind, i + 1);
        continue;
      }
      // Health / shield bars for damaged contacts.
      const hpK = Math.max(0, e.hp / e.maxHp);
      const shK = e.maxShield > 0 ? e.shield / e.maxShield : 0;
      const big = !!e.boss;
      if ((hpK < 0.999 || (e.maxShield > 0 && shK < 0.999) || big) && bars < 600) {
        const wBar = big ? 3.4 : 0.6 + e.def.radius * 1.2;
        const hBar = big ? 0.18 : 0.09;
        const top = (layer.hover || 0) + 0.8 + e.def.radius * (big ? 2.6 : 3.6);
        _p.set(pos.x, top, pos.z);
        _m.compose(_p, camQ, _s.set(wBar + 0.06, hBar + 0.05, 1));
        this.hpBg.setMatrixAt(bars, _m);
        this.hpBg.setColorAt(bars, _c.setHex(0x05080d));
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camQ);
        const off = (-wBar / 2) * (1 - hpK);
        _m.compose(_p.clone().addScaledVector(right, off), camQ, _s.set(Math.max(0.001, wBar * hpK), hBar, 1));
        this.hpFill.setMatrixAt(bars, _m);
        this.hpFill.setColorAt(bars, _c.setHSL(hpK * 0.33, 1, 0.5));
        if (shK > 0) {
          const offS = (-wBar / 2) * (1 - shK);
          const upv = new THREE.Vector3(0, 1, 0).applyQuaternion(camQ);
          _m.compose(_p.clone().addScaledVector(right, offS).addScaledVector(upv, hBar * 1.3), camQ, _s.set(wBar * shK, hBar * 0.7, 1));
        } else _m.makeScale(0, 0, 0);
        this.shieldFill.setMatrixAt(bars, _m);
        this.shieldFill.setColorAt(bars, _c.setHex(0x40c8ff));
        bars++;
      }
    }
    for (const [kind, l] of this.enemyLayers) {
      l.body.count = l.glow.count = counts.get(kind) ?? 0;
      l.body.instanceMatrix.needsUpdate = l.glow.instanceMatrix.needsUpdate = true;
      if (l.cloak) {
        l.cloak.count = cloakCounts.get(kind) ?? 0;
        l.cloak.instanceMatrix.needsUpdate = true;
      }
    }
    for (const [, l] of this.enemyLayers) {
      if (l.body.instanceColor) l.body.instanceColor.needsUpdate = true;
      if (l.glow.instanceColor) l.glow.instanceColor.needsUpdate = true;
    }
    this.bossMarkers.count = nm;
    this.bossMarkers.instanceMatrix.needsUpdate = true;
    if (this.bossMarkers.instanceColor) this.bossMarkers.instanceColor.needsUpdate = true;
    this.enemyRings.count = nr;
    this.enemyRings.instanceMatrix.needsUpdate = true;
    if (this.enemyRings.instanceColor) this.enemyRings.instanceColor.needsUpdate = true;
    for (const m of [this.hpBg, this.hpFill, this.shieldFill]) {
      m.count = bars;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  private syncProjectiles(alpha: number): void {
    let nb = 0;
    let ns = 0;
    const pos = new THREE.Vector3();
    const flyers = new Set<number>();
    for (const e of this.world.enemies) if (e.flying) flyers.add(e.id);
    for (const p of this.world.projectiles) {
      const x = p.px + (p.x - p.px) * alpha;
      const y = p.py + (p.y - p.py) * alpha;
      if (p.kind === 'bullet' && nb < 800) {
        // Rounds climb to meet flying targets, so hits land where the flyer is drawn.
        const done = Math.hypot(x - p.sx, y - p.sy);
        const climb = flyers.has(p.targetId) ? 1.3 * (done / Math.max(0.01, done + Math.hypot(p.tx - x, p.ty - y))) : 0;
        this.toWorld(x, y, 0.9 + climb, pos);
        _q.setFromAxisAngle(UP, -Math.atan2(p.ty - p.y, p.tx - p.x));
        _m.compose(pos, _q, _s.set(1, 1, 1));
        this.bullets.setMatrixAt(nb, _m);
        const src = this.world.structures.get(p.sourceId);
        this.bullets.setColorAt(nb, _c.setHex(src?.kind === 'sentinel' && src.level >= 2 ? 0xffd27a : 0x9ff2ff));
        nb++;
      } else if (ns < 200) {
        const k = Math.min(1, (p.t + alpha / 30) / Math.max(0.01, p.duration));
        const arc = Math.sin(k * Math.PI) * (p.kind === 'shell' ? 4 : 2.5);
        this.toWorld(x, y, 0.8 + arc, pos);
        _m.compose(pos, _q.identity(), _s.setScalar(p.kind === 'shell' ? 1 : 0.8));
        this.shells.setMatrixAt(ns, _m);
        this.shells.setColorAt(ns, _c.setHex(p.kind === 'shell' ? 0xffb050 : 0xff3030));
        ns++;
      }
    }
    this.bullets.count = nb;
    this.shells.count = ns;
    let nd = 0;
    for (const s of this.world.structures.values()) {
      for (const d of s.drones) {
        if (nd >= 200) break;
        const x = d.px + (d.x - d.px) * alpha;
        const y = d.py + (d.y - d.py) * alpha;
        const docked = Math.hypot(d.x - s.x, d.y - s.y) < 0.05;
        this.toWorld(x, y, docked ? 1.25 : 1.6 + Math.sin(this.time * 6 + nd) * 0.15, pos);
        _q.setFromAxisAngle(UP, -d.heading + (d.attacking ? this.time * 8 : 0));
        _m.compose(pos, _q, _s.setScalar(docked ? 0.6 : 1));
        this.drones.setMatrixAt(nd++, _m);
      }
    }
    this.drones.count = nd;
    for (const m of [this.bullets, this.shells, this.drones]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    // Enemy field effects (jamming, comm severing).
    let nf = 0;
    for (const e of this.world.enemies) {
      if (!e.revealed || nf >= 64) continue;
      const r = e.def.jamRadius > 0 ? e.def.jamRadius : e.def.cutRadius;
      if (r <= 0) continue;
      this.toWorld(e.x, e.y, 0.06, pos);
      const pulse = 1 + Math.sin(this.time * 4 + e.phase) * 0.03;
      _m.compose(pos, _q.identity(), _s.set(r * TILE * pulse, 1, r * TILE * pulse));
      this.fields.setMatrixAt(nf, _m);
      this.fields.setColorAt(nf, _c.setHex(e.def.jamRadius > 0 ? (e.suppressed > 0 ? 0x333344 : 0xb040ff) : 0xff40c0));
      nf++;
    }
    this.fields.count = nf;
    this.fields.instanceMatrix.needsUpdate = true;
    if (this.fields.instanceColor) this.fields.instanceColor.needsUpdate = true;
  }

  private syncNetwork(view: ViewState): void {
    const w = this.world;
    const net = w.network;
    const posAttr = this.links.geometry.attributes.position as THREE.BufferAttribute;
    const colAttr = this.links.geometry.attributes.color as THREE.BufferAttribute;
    const pktPos = this.packets.geometry.attributes.position as THREE.BufferAttribute;
    const pktCol = this.packets.geometry.attributes.color as THREE.BufferAttribute;
    const nodePos = (id: number, out: THREE.Vector3) => {
      if (id === CORE_ID) return this.toWorld(w.core.x, w.core.y, 2.6, out);
      const s = w.structures.get(id)!;
      return this.toWorld(s.x, s.y, s.kind === 'overwatch' ? 2.6 : 1.3, out);
    };
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    let n = 0;
    let np = 0;
    const coreComp = net.componentOf.get(CORE_ID);
    const brightness = view.showNetwork ? 1 : 0.55;
    for (const e of net.edges) {
      if (n >= 4000) break;
      if (!w.structures.has(e.a) && e.a !== CORE_ID) continue;
      if (!w.structures.has(e.b) && e.b !== CORE_ID) continue;
      nodePos(e.a, a);
      nodePos(e.b, b);
      const comp = net.componentOf.get(e.a);
      if (e.cut) {
        const f = Math.sin(this.time * 25 + n) > 0 ? 1 : 0.2;
        _c.setRGB(1 * f, 0.1 * f, 0.2 * f);
      } else if (comp === coreComp) _c.setRGB(0.2 * brightness, 0.85 * brightness, 1 * brightness);
      else {
        const c = net.components[comp!];
        if (c?.hasCommander) _c.setRGB(0.3 * brightness, 0.5 * brightness, 1 * brightness);
        else _c.setRGB(1 * brightness, 0.55 * brightness, 0.1 * brightness);
      }
      posAttr.setXYZ(n * 2, a.x, a.y, a.z);
      posAttr.setXYZ(n * 2 + 1, b.x, b.y, b.z);
      colAttr.setXYZ(n * 2, _c.r, _c.g, _c.b);
      colAttr.setXYZ(n * 2 + 1, _c.r, _c.g, _c.b);
      if (!e.cut && np < 4000) {
        const len = a.distanceTo(b);
        const t = ((this.time * 6) / Math.max(1, len) + n * 0.37) % 1;
        const dir = n % 2 === 0 ? t : 1 - t;
        pktPos.setXYZ(np, a.x + (b.x - a.x) * dir, a.y + (b.y - a.y) * dir, a.z + (b.z - a.z) * dir);
        pktCol.setXYZ(np, _c.r * 1.5, _c.g * 1.5, _c.b * 1.5);
        np++;
      }
      n++;
    }
    this.syncPowerDiscs(view.showNetwork);
    this.links.geometry.setDrawRange(0, n * 2);
    this.packets.geometry.setDrawRange(0, np);
    posAttr.needsUpdate = colAttr.needsUpdate = pktPos.needsUpdate = pktCol.needsUpdate = true;
  }

  /** Network view overlay: red = brownout, amber = battery, green = nominal, cyan = overcharged. */
  private syncPowerDiscs(show: boolean): void {
    let n = 0;
    if (show) {
      const pos = new THREE.Vector3();
      for (const s of this.world.structures.values()) {
        if (n >= 400) break;
        const comp = this.world.network.components[s.component];
        const eff = comp ? comp.efficiency : 1;
        const supplyOnly = comp ? comp.demand === 0 : true;
        const col = eff <= 0.41 && !supplyOnly ? 0xffb030 : eff < 0.99 ? 0xff3a2a : eff > 1.01 ? 0x5fe6ff : 0x4dff8a;
        this.toWorld(s.x, s.y, 0.09, pos);
        const pulse = eff < 0.99 ? 1 + Math.sin(this.time * 8) * 0.08 : 1;
        _m.compose(pos, _q.identity(), _s.setScalar(TILE * 0.95 * pulse));
        this.powerDiscs.setMatrixAt(n, _m);
        this.powerDiscs.setColorAt(n++, _c.setHex(col).multiplyScalar(1.6));
      }
    }
    this.powerDiscs.count = n;
    this.powerDiscs.instanceMatrix.needsUpdate = true;
    if (this.powerDiscs.instanceColor) this.powerDiscs.instanceColor.needsUpdate = true;
  }

  private setRing(ring: THREE.LineLoop, x: number, y: number, r: number, color: number): void {
    ring.visible = r > 0;
    this.toWorld(x, y, 0.12, ring.position);
    ring.scale.setScalar(Math.max(0.001, r * TILE));
    (ring.material as THREE.LineBasicMaterial).color.setHex(color);
  }

  private clearPreview(): void {
    if (this.preview) this.scene.remove(this.preview.model.root);
    this.preview = null;
  }

  private syncOverlays(view: ViewState): void {
    const w = this.world;
    this.ringWeapon.visible = this.ringSensor.visible = this.ringComm.visible = false;
    this.previewLinks.visible = false;
    this.selectMarker.visible = false;
    const sel = view.selectedId >= 0 ? w.structures.get(view.selectedId) : undefined;
    if (sel) {
      const range = sel.kind === 'hive' ? (sel.networked ? sel.stats.leash : sel.stats.sensorRange) : sel.kind === 'bastion' ? sel.stats.shieldRadius : sel.stats.weaponRange;
      this.setRing(this.ringWeapon, sel.x, sel.y, range, TOWERS[sel.kind].color);
      this.setRing(this.ringSensor, sel.x, sel.y, sel.stats.sensorRange, 0xffffff);
      this.setRing(this.ringComm, sel.x, sel.y, sel.stats.commRange, 0x2f5cff);
      this.selectMarker.visible = true;
      this.toWorld(sel.x, sel.y, 0.08, this.selectMarker.position);
      this.selectMarker.rotation.y = this.time * 0.8;
    } else if (view.selectedId === CORE_ID) {
      this.setRing(this.ringComm, w.core.x, w.core.y, CORE_STATS.commRange, 0x2f5cff);
      this.setRing(this.ringSensor, w.core.x, w.core.y, CORE_STATS.sensorRange, 0xffffff);
    }
    const ht = view.hoverTile;
    this.hoverTile.visible = !!ht;
    if (view.buildKind !== this.preview?.kind) {
      this.clearPreview();
      if (view.buildKind) {
        const model = buildTowerModel(view.buildKind);
        model.root.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            const mm = (mesh.material as THREE.MeshStandardMaterial).clone();
            mm.transparent = true;
            mm.opacity = 0.8;
            mm.depthWrite = false;
            mesh.material = mm;
            mesh.castShadow = false;
          }
        });
        this.preview = { kind: view.buildKind, model };
        this.scene.add(model.root);
      }
    }
    if (this.preview) this.preview.model.root.visible = false;
    if (!ht) return;
    this.toWorld(ht.x + 0.5, ht.y + 0.5, 0.04, this.hoverTile.position);
    const mat = this.hoverTile.material as THREE.MeshBasicMaterial;
    if (view.buildKind) {
      const ok = w.canBuild(view.buildKind, ht.x, ht.y).ok;
      mat.color.setHex(ok ? 0x35e0ff : 0xff3040);
      mat.opacity = 0.65;
      const def = TOWERS[view.buildKind];
      const st = def.base;
      const x = ht.x + 0.5;
      const y = ht.y + 0.5;
      const range = view.buildKind === 'hive' ? st.leash : view.buildKind === 'bastion' ? st.shieldRadius : st.weaponRange;
      this.setRing(this.ringWeapon, x, y, range, def.color);
      this.setRing(this.ringSensor, x, y, st.sensorRange, 0xffffff);
      this.setRing(this.ringComm, x, y, st.commRange, 0x2f5cff);
      if (this.preview) {
        this.preview.model.root.visible = true;
        this.toWorld(x, y, 0, this.preview.model.root.position);
        this.preview.model.head.rotation.y = this.time * 0.5;
      }
      if (ok) {
        const targets = w.previewLinks(view.buildKind, ht.x, ht.y);
        const attr = this.previewLinks.geometry.attributes.position as THREE.BufferAttribute;
        const from = this.toWorld(x, y, 1.3);
        const to = new THREE.Vector3();
        let n = 0;
        for (const t of targets.slice(0, 200)) {
          const isCore = t.x === w.core.x && t.y === w.core.y;
          this.toWorld(t.x, t.y, isCore ? 2.6 : 1.3, to);
          attr.setXYZ(n * 2, from.x, from.y, from.z);
          attr.setXYZ(n * 2 + 1, to.x, to.y, to.z);
          n++;
        }
        attr.needsUpdate = true;
        this.previewLinks.geometry.setDrawRange(0, n * 2);
        this.previewLinks.computeLineDistances();
        this.previewLinks.visible = n > 0;
      }
    } else {
      const occupied = w.grid.occupant(ht.x, ht.y) >= 0;
      mat.color.setHex(occupied ? 0xffffff : 0x35e0ff);
      mat.opacity = occupied ? 0.4 : 0.3;
    }
  }

  private syncFlow(show: boolean): void {
    this.flow.visible = show;
    if (!show) return;
    const attr = this.flow.geometry.attributes.position as THREE.BufferAttribute;
    let n = 0;
    for (const fp of this.flowPaths) {
      const count = Math.floor(fp.total / 2.2);
      for (let i = 0; i < count && n < 400; i++) {
        const d = (i * 2.2 + this.time * 3) % fp.total;
        let k = 1;
        while (k < fp.len.length - 1 && fp.len[k]! < d) k++;
        const a = fp.pts[k - 1]!;
        const b = fp.pts[k]!;
        const seg = fp.len[k]! - fp.len[k - 1]!;
        const t = seg > 0 ? (d - fp.len[k - 1]!) / seg : 0;
        attr.setXYZ(n++, a.x + (b.x - a.x) * t, 0.15, a.z + (b.z - a.z) * t);
      }
    }
    attr.needsUpdate = true;
    this.flow.geometry.setDrawRange(0, n);
  }
}
