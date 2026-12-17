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
import type { GameEvent, Structure } from '../sim/entities';
import { Tile } from '../sim/grid';
import type { EnemyKind, TowerKind } from '../sim/types';
import { CORE_ID, type World } from '../sim/world';
import { CameraRig } from './camera';
import { Effects } from './effects';
import { buildCoreModel, buildTowerModel, enemyGeometry, glow, hull, metal, type TowerModel } from './models';
import { TILE, battlefieldMaps, glowTexture, textTexture, windowTexture } from './textures';

export type Quality = 'low' | 'medium' | 'high';

export interface ViewState {
  hoverTile: { x: number; y: number } | null;
  buildKind: TowerKind | null;
  selectedId: number;
  showNetwork: boolean;
  showPaths: boolean;
}

interface TowerView {
  model: TowerModel;
  level: number;
  pips: THREE.Group;
  commRing: THREE.LineLoop;
  bubble?: THREE.Mesh;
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
  hover: number;
}

/** Lets the renderer show which structures the player can currently afford to upgrade. */
export type UpgradeAffordable = (s: Structure) => boolean;

const MAX_PER_KIND = 220;
/** Enemy models are authored in tile units; scale them up to read clearly at tactical zoom. */
const ENEMY_SCALE = 1.7;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();
const _tmpC = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

/** Fresnel energy dome with a scrolling hex lattice: transparent at the centre, bright at the rim. */
function shieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(0x3dffd2) }, strength: { value: 1 }, time: { value: 0 } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vP = position;
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 color; uniform float strength; uniform float time;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), vV)), 2.5);
        vec2 h = vec2(atan(vP.z, vP.x) * 6.0, vP.y * 10.0 - time * 0.6);
        vec2 g = abs(fract(h) - 0.5);
        float lattice = smoothstep(0.42, 0.5, max(g.x, g.y)) * 0.35;
        float a = (f * 0.85 + lattice * (0.3 + f)) * strength;
        gl_FragColor = vec4(color * (1.2 + f), a * 0.55);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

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
  private useBloom = true;
  private sun: THREE.DirectionalLight;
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    this.rig = new CameraRig(container.clientWidth / container.clientHeight);
    this.scene.background = new THREE.Color(0x0a0f1a);
    this.scene.fog = new THREE.FogExp2(0x0d1422, 0.0095);
    // Image-based lighting: a procedural studio environment gives metals real reflections.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0x9fb4ff, 0x2a1e12, 0.7));
    this.sun = new THREE.DirectionalLight(0xffe2c0, 3.2);
    this.sun.position.set(-30, 46, 24);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -34;
    sc.right = 34;
    sc.top = 26;
    sc.bottom = -26;
    sc.far = 140;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.scene.add(this.sun);
    const rim = new THREE.DirectionalLight(0x5f8cff, 1.1);
    rim.position.set(40, 22, -30);
    this.scene.add(rim);

    const w = container.clientWidth;
    const h = container.clientHeight;
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.rig.camera));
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
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.7, 0.5, 0.82);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);

    this.scene.add(this.board, this.dynamic, this.effects.group);
    this.buildCity();
    this.buildSharedObjects();
    window.addEventListener('resize', () => this.resize());
  }

  private *aoExcluded(): Iterable<THREE.Object3D> {
    yield this.effects.group;
    yield* [this.hpBg, this.hpFill, this.shieldFill, this.fields, this.links, this.packets, this.flow, this.bossMarkers, this.enemyRings, this.powerDiscs];
    yield* [this.hoverTile, this.ringWeapon, this.ringSensor, this.ringComm, this.previewLinks, this.selectMarker];
    for (const tv of this.towers.values()) {
      yield tv.upgradeHint;
      yield tv.powerIcon;
      yield tv.commRing;
      if (tv.bubble) yield tv.bubble;
    }
    if (this.preview) yield this.preview.model.root;
  }

  applyQuality(q: Quality): void {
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
    this.rig.camera.aspect = w / h;
    this.rig.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ coordinates

  toWorld(x: number, y: number, h = 0, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set((x - this.world.grid.width / 2) * TILE, h, (y - this.world.grid.height / 2) * TILE);
  }

  /** Converts a pointer position (client px) into a tile coordinate on the battlefield. */
  pick(clientX: number, clientY: number): { x: number; y: number } | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.rig.camera);
    const p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, p)) return null;
    const x = Math.floor(p.x / TILE + this.world.grid.width / 2);
    const y = Math.floor(p.z / TILE + this.world.grid.height / 2);
    return this.world.grid.inBounds(x, y) ? { x, y } : null;
  }

  // ------------------------------------------------------------------ setup

  private buildCity(): void {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x10141c, roughness: 0.9, metalness: 0.1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    ground.receiveShadow = true;
    this.scene.add(ground);
    // Megacity skyline surrounding the installation.
    const win = windowTexture();
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1d2433, roughness: 0.35, metalness: 0.7, emissive: 0xffffff, emissiveMap: win, emissiveIntensity: 1.1 });
    const count = 420;
    const city = new THREE.InstancedMesh(geo, mat, count);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let n = 0;
    while (n < count) {
      const x = (rnd() - 0.5) * 220;
      const z = (rnd() - 0.5) * 170;
      if (Math.abs(x) < 34 && Math.abs(z) < 25) continue;
      const far = Math.max(Math.abs(x) - 34, Math.abs(z) - 25);
      const h = 4 + rnd() * 10 + far * rnd() * 0.9;
      const w = 3 + rnd() * 5;
      _m.compose(_p.set(x, 0, z), _q.setFromAxisAngle(UP, Math.floor(rnd() * 4) * (Math.PI / 2)), _s.set(w, h, 3 + rnd() * 5));
      city.setMatrixAt(n++, _m);
    }
    city.castShadow = false;
    city.receiveShadow = true;
    this.scene.add(city);
    // Neon rooftop beacons.
    const beaconGeo = new THREE.SphereGeometry(0.4, 6, 6);
    const beacons = new THREE.InstancedMesh(beaconGeo, new THREE.MeshBasicMaterial({ color: 0xff2d6f }), 60);
    for (let i = 0; i < 60; i++) {
      city.getMatrixAt(i * 7, _m);
      _m.decompose(_p, _q, _s);
      _m.compose(_p.set(_p.x, _s.y + 0.6, _p.z), _q.identity(), _s.set(1, 1, 1));
      beacons.setMatrixAt(i, _m);
    }
    this.scene.add(beacons);
  }

  private buildSharedObjects(): void {
    // Enemy layers.
    for (const kind of ENEMY_ORDER) {
      const def = ENEMIES[kind];
      const g = enemyGeometry(kind);
      // Hull tint and accent colour are per-instance so bosses can carry their own livery.
      const bodyMat = hull(0xffffff, 0.75, 0.45).clone();
      const body = new THREE.InstancedMesh(g.body, bodyMat, MAX_PER_KIND);
      body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_KIND * 3), 3);
      const gl = new THREE.InstancedMesh(g.glow, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), MAX_PER_KIND);
      gl.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_KIND * 3), 3);
      body.castShadow = true;
      body.receiveShadow = true;
      body.count = gl.count = 0;
      body.frustumCulled = gl.frustumCulled = false;
      const layer: EnemyLayer = { body, glow: gl, hover: g.hover };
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
    this.links = new THREE.LineSegments(linkGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.links.frustumCulled = false;
    this.scene.add(this.links);
    const pktGeo = new THREE.BufferGeometry();
    pktGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4000 * 3), 3));
    pktGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(4000 * 3), 3));
    const tex = glowTexture();
    this.packets = new THREE.Points(pktGeo, new THREE.PointsMaterial({ size: 0.45, map: tex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.packets.frustumCulled = false;
    this.scene.add(this.packets);
    const flowGeo = new THREE.BufferGeometry();
    flowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(400 * 3), 3));
    this.flow = new THREE.Points(flowGeo, new THREE.PointsMaterial({ size: 0.5, map: tex, color: 0xff3b3b, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flow.frustumCulled = false;
    this.scene.add(this.flow);

    this.hoverTile = new THREE.Mesh(
      new THREE.PlaneGeometry(TILE * 0.96, TILE * 0.96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.25, depthWrite: false }),
    );
    this.hoverTile.position.y = 0.04;
    this.scene.add(this.hoverTile);
    const ringMat = (c: number, o: number) => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false });
    this.ringWeapon = new THREE.LineLoop(circle(), ringMat(0xffffff, 0.9));
    this.ringSensor = new THREE.LineLoop(circle(), ringMat(0xffffff, 0.3));
    this.ringComm = new THREE.LineLoop(circle(), ringMat(0x4d8bff, 0.6));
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
    this.rig.focus(4, 0);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      (() => {
        const maps = battlefieldMaps(grid, world.roads);
        return new THREE.MeshStandardMaterial({
          map: maps.map,
          normalMap: maps.normalMap,
          roughnessMap: maps.roughnessMap,
          normalScale: new THREE.Vector2(1.2, 1.2),
          roughness: 1,
          metalness: 0.15,
          envMapIntensity: 1.4,
        });
      })(),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.board.add(floor);
    // Perimeter wall with neon strip.
    const wallMat = hull(0x4a505c, 0.6, 0.55);
    const strip = glow(0x35e0ff, 1.2);
    const wall = (x: number, z: number, w: number, d: number) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, 0.8, d, 2, 0.12), wallMat);
      m.position.set(x, 0.4, z);
      m.castShadow = m.receiveShadow = true;
      this.board.add(m);
      const s = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d + 0.02), strip);
      s.position.set(x, 0.7, z);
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
    const blockMat = hull(0x3a404c, 0.7, 0.45);
    const winTex = windowTexture();
    winTex.repeat.set(0.5, 0.35);
    const labMat = new THREE.MeshStandardMaterial({ color: 0x4a5262, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.45, roughness: 0.3, metalness: 0.6 });
    const pipeMat = metal(0x59606c, 0.4, 0.8);
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (grid.tile(x, y) !== Tile.Blocked) continue;
        const p = this.toWorld(x + 0.5, y + 0.5);
        const r = rnd();
        if (r < 0.55) {
          const h = 1.5 + rnd() * 3.5;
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
            const c = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.75, 0.8, 2, 0.05), hull([0x8a3b2a, 0x2a5f8a, 0x5a7a2a][Math.floor(rnd() * 3)]!, 0.5, 0.6));
            c.position.set(p.x, 0.375 + i * 0.75, p.z + (i ? 0.1 : -0.1));
            c.rotation.y = rnd() * 0.3;
            c.castShadow = c.receiveShadow = true;
            this.board.add(c);
          }
        } else {
          const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.72, 0.6, 6, 20), pipeMat);
          tank.position.set(p.x, 0.9, p.z);
          tank.castShadow = true;
          this.board.add(tank);
          const band = new THREE.Mesh(new THREE.CylinderGeometry(0.77, 0.77, 0.08, 16), glow(0xffd040, 1.2));
          band.position.set(p.x, 1.4, p.z);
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
    const coreLight = new THREE.PointLight(0x35e0ff, 18, 16, 2);
    coreLight.position.set(this.core.root.position.x, 4, this.core.root.position.z);
    this.board.add(coreLight);

    // Enemy route flow particles.
    this.flowPaths = world.roads.map((r) => {
      const pts = r.map((p) => this.toWorld(p.x, p.y, 0.25));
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
          if (e.kind === 'shell') this.effects.explosion(this.toWorld(e.x, e.y, 0.4, v), e.radius * TILE * 0.7, 0xffa030);
          else if (e.kind === 'siege') this.effects.explosion(this.toWorld(e.x, e.y, 0.6, v), 1.2, 0xff3030);
          else if (e.kind === 'drone') this.effects.sparks(this.toWorld(e.x, e.y, 0.5, v), 3, 0x7dff6a, 3);
          else this.effects.sparks(this.toWorld(e.x, e.y, 0.5, v), 2, 0x9ff2ff, 3);
          break;
        case 'kill': {
          const def = ENEMIES[e.enemy];
          const big = e.boss || def.kind === 'overmind';
          this.effects.explosion(this.toWorld(e.x, e.y, 0.6, v), big ? 5 : 0.6 + def.radius * 1.6, big ? 0xffb040 : def.color);
          if (e.reward > 0) this.effects.popup(this.toWorld(e.x, e.y, big ? 3 : 1.6, v), `+${e.reward}`, '#ffd84d', big ? 1.8 : 0.75, big ? 2 : 1);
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
          this.effects.sparks(this.toWorld(e.x, e.y, 1, v), 40, 0x7df9ff, 8);
          break;
        case 'earlyCall':
          this.effects.popup(this.toWorld(this.world.core.x, this.world.core.y, 6, v), `+${e.bonus} EARLY`, '#7df9ff', 1.6, 1.8);
          break;
        case 'pulse':
          this.effects.ring(this.toWorld(e.x, e.y, 0, v), e.radius * TILE, 0xb066ff, 0.55);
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
          const reach = e.source === 'longshot' ? 1.75 : 1.0;
          const h = e.source === 'longshot' ? 1.4 : 0.9;
          this.toWorld(e.x + Math.cos(ang) * reach * 0.5, e.y + Math.sin(ang) * reach * 0.5, h, v);
          this.effects.flash(v, e.source === 'longshot' ? 2.2 : 0.8, e.source === 'longshot' ? 0xffb050 : 0x9ff2ff, 0.07);
          break;
        }
        case 'destroyed':
          this.effects.explosion(this.toWorld(e.x, e.y, 0.8, v), 3, 0xff6020);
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
          this.effects.popup(this.toWorld(e.x, e.y, 3.2, v), `TIER ${tier}`, tier >= 3 ? '#ffd36b' : '#ffffff', 1.1, 1.6);
          this.rig.shake = Math.max(this.rig.shake, 0.25);
          break;
        }
        case 'sold':
          this.effects.ring(this.toWorld(e.x, e.y, 0, v), TILE, 0xffffff, 0.5);
          break;
        case 'shieldHit':
          this.effects.flash(this.toWorld(e.x, e.y, 1, v), 2.5, 0x3dffd2, 0.15);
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

  // ------------------------------------------------------------------ per-frame

  render(dt: number, alpha: number, view: ViewState): void {
    this.time += dt;
    const w = this.world;
    this.syncTowers(view);
    this.syncEnemies(alpha);
    this.syncProjectiles(alpha);
    this.syncNetwork(view);
    this.syncOverlays(view);
    this.syncFlow(view.showPaths);
    this.core.rings[0]!.rotation.y += dt * 0.6;
    this.core.rings[1]!.rotation.y -= dt * 0.9;
    const integrity = w.coreHp / w.coreMaxHp;
    this.core.beacon.emissive.setHex(integrity > 0.5 ? 0x35e0ff : integrity > 0.25 ? 0xffb030 : 0xff2040);
    this.core.beacon.emissiveIntensity = 2 + Math.sin(this.time * (integrity > 0.25 ? 3 : 10)) * 1.2;
    this.effects.update(dt);
    this.rig.update(dt);
    // Shadows refresh at ~20 Hz; motion at this camera distance hides the difference.
    this.shadowClock += dt;
    if (this.shadowClock >= 0.05) {
      this.shadowClock = 0;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.useBloom) this.composer.render(dt);
    else this.renderer.render(this.scene, this.rig.camera);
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
      if (stunned && Math.random() < 0.08) this.effects.sparks(this.toWorld(s.x, s.y, 1.2), 3, 0x7df9ff, 3);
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
      if (over && Math.random() < (s.efficiency - 1) * 0.25) {
        this.effects.sparks(this.toWorld(s.x + (Math.random() - 0.5) * 0.6, s.y + (Math.random() - 0.5) * 0.6, 0.9 + Math.random() * 0.6), 2, 0x9fe8ff, 2.5);
      }
      tv.commRing.visible = view.showNetwork;
      if (tv.bubble) {
        const k = s.stats.shieldCapacity > 0 ? s.shieldPool / s.stats.shieldCapacity : 0;
        tv.bubble.scale.setScalar(s.stats.shieldRadius * TILE);
        const u = (tv.bubble.material as THREE.ShaderMaterial).uniforms;
        u.strength!.value = 0.35 + 0.65 * k + (s.hitFlash > 0 ? 0.8 : 0);
        u.time!.value = this.time;
        tv.bubble.visible = k > 0.02;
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
      tv.bubble = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), shieldMaterial());
      model.root.add(tv.bubble);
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
    for (const child of [tv.pips, tv.commRing, tv.upgradeHint, tv.powerIcon, ...(tv.bubble ? [tv.bubble] : [])]) next.root.add(child);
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
      const bob = layer.hover > 0 ? layer.hover + Math.sin(this.time * 3 + e.phase) * 0.15 : Math.abs(Math.sin(this.time * 9 + e.phase)) * 0.05;
      this.toWorld(x, y, bob, pos);
      _q.setFromAxisAngle(UP, -e.heading);
      // Small chassis get a size boost so they stay readable at strategy zoom.
      const small = 1 + Math.max(0, 0.32 - e.def.radius) * 2;
      const sc = (e.kind === 'overmind' ? 1.6 : ENEMY_SCALE * small) * e.scale;
      _m.compose(pos, _q, _s.set(sc, sc, sc));
      const accent = e.boss ? e.boss.color : e.def.color;
      if (e.revealed) {
        const i = counts.get(e.kind) ?? 0;
        if (i >= MAX_PER_KIND) continue;
        layer.body.setMatrixAt(i, _m);
        layer.glow.setMatrixAt(i, _m);
        // Bosses wear a darker, accent-tinted hull; hasted bosses glow hotter.
        if (e.boss) _c.setHex(accent).lerp(_tmpC.setHex(0x2a2d33), 0.55);
        else _c.setHex(0xb4bac4).lerp(_tmpC.setHex(accent), 0.42);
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
    for (const p of this.world.projectiles) {
      const x = p.px + (p.x - p.px) * alpha;
      const y = p.py + (p.y - p.py) * alpha;
      if (p.kind === 'bullet' && nb < 800) {
        this.toWorld(x, y, 0.9, pos);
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
      this.setRing(this.ringComm, sel.x, sel.y, sel.stats.commRange, 0x4d8bff);
      this.selectMarker.visible = true;
      this.toWorld(sel.x, sel.y, 0.08, this.selectMarker.position);
      this.selectMarker.rotation.y = this.time * 0.8;
    } else if (view.selectedId === CORE_ID) {
      this.setRing(this.ringComm, w.core.x, w.core.y, CORE_STATS.commRange, 0x4d8bff);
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
            mm.opacity = 0.55;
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
      const def = TOWERS[view.buildKind];
      const st = def.base;
      const x = ht.x + 0.5;
      const y = ht.y + 0.5;
      const range = view.buildKind === 'hive' ? st.leash : view.buildKind === 'bastion' ? st.shieldRadius : st.weaponRange;
      this.setRing(this.ringWeapon, x, y, range, def.color);
      this.setRing(this.ringSensor, x, y, st.sensorRange, 0xffffff);
      this.setRing(this.ringComm, x, y, st.commRange, 0x4d8bff);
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
      mat.opacity = occupied ? 0.15 : 0.1;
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
        attr.setXYZ(n++, a.x + (b.x - a.x) * t, 0.25, a.z + (b.z - a.z) * t);
      }
    }
    attr.needsUpdate = true;
    this.flow.geometry.setDrawRange(0, n);
  }
}
