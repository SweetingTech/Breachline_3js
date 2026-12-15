import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TOWERS } from '../data/towers';
import type { EnemyKind, TowerKind } from '../sim/types';
import { hullMaps } from './textures';

/** Procedural, original models for every structure and enemy, built from bevelled PBR parts. */

const matCache = new Map<string, THREE.Material>();

/** Painted, panelled hull metal with normal/roughness detail. */
export function hull(color = 0x59606c, metalness = 0.7, roughness = 0.55, repeat = 1): THREE.MeshStandardMaterial {
  const key = `hull|${color}|${metalness}|${roughness}|${repeat}`;
  const hit = matCache.get(key);
  if (hit) return hit as THREE.MeshStandardMaterial;
  const maps = hullMaps();
  // Standard (not physical) shading keeps the per-pixel cost low on integrated GPUs.
  const m = new THREE.MeshStandardMaterial({
    color,
    metalness,
    roughness,
    map: maps.map,
    normalMap: maps.normalMap,
    roughnessMap: maps.roughnessMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
  });
  if (repeat !== 1) {
    m.map = maps.map.clone();
    m.normalMap = maps.normalMap.clone();
    m.roughnessMap = maps.roughnessMap.clone();
    for (const t of [m.map, m.normalMap, m.roughnessMap]) {
      t.repeat.set(repeat, repeat);
      t.needsUpdate = true;
    }
  }
  matCache.set(key, m);
  return m;
}
export const gunmetal = () => hull(0x2c3038, 0.85, 0.42);
export const darkSteel = () => hull(0x1b1e24, 0.9, 0.5);
export const gold = () => hull(0xc9973a, 1, 0.3);
export const rubber = () => {
  const hit = matCache.get('rubber');
  if (hit) return hit as THREE.MeshStandardMaterial;
  const m = new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.9, metalness: 0 });
  matCache.set('rubber', m);
  return m;
};
/** Emissive accent. A fresh instance is returned because towers animate their accents. */
export const glow = (color: number, intensity = 2.2) =>
  new THREE.MeshStandardMaterial({ color: 0x050505, emissive: color, emissiveIntensity: intensity, roughness: 0.3, metalness: 0 });
export const glass = (color: number) =>
  new THREE.MeshStandardMaterial({ color, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.55, emissive: color, emissiveIntensity: 0.6 });

/** Back-compat helper used by scene props. */
export const metal = (color = 0x3a3f4a, rough = 0.45, metalness = 0.75) => hull(color, metalness, rough);

export interface TowerModel {
  root: THREE.Group;
  /** Rotates toward the current target (yaw). */
  head: THREE.Object3D;
  /** Continuously spinning parts. */
  spinners: THREE.Object3D[];
  /** Emissive materials: [0] status trim, [1] weapon accent. */
  accents: THREE.MeshStandardMaterial[];
  /** Optional recoil part (moves along local -X on fire). */
  recoil?: THREE.Object3D;
  /** Fast-spinning barrel cluster (rotary cannons). */
  rotor?: THREE.Object3D;
}

// ------------------------------------------------------------------ geometry helpers

const rbox = (w: number, h: number, d: number, r = 0.05) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2));
const cyl = (rt: number, rb: number, h: number, seg = 20) => new THREE.CylinderGeometry(rt, rb, h, seg);
/** Lathe from (radius, height) pairs; produces turned shapes like domes, muzzles, tanks. */
const lathe = (pts: [number, number][], seg = 24) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);

/** Barrel with muzzle brake along +X, starting at x=0. */
function barrelGeo(length: number, radius: number): THREE.BufferGeometry {
  const r = radius;
  return lathe(
    [
      [0, 0],
      [r * 1.25, 0],
      [r * 1.25, length * 0.12],
      [r, length * 0.14],
      [r * 0.9, length * 0.84],
      [r * 1.35, length * 0.86],
      [r * 1.35, length * 0.98],
      [r * 0.7, length],
      [r * 0.6, length * 0.97],
      [0, length * 0.97],
    ],
    16,
  ).rotateZ(-Math.PI / 2);
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Bevelled hex foundation with bolt ring and status trim. Grows armour with tiers. */
function foundation(color: number, level: number, accents: THREE.MeshStandardMaterial[]): THREE.Group {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const p = [Math.cos(a) * 0.86, Math.sin(a) * 0.86] as const;
    if (i === 0) shape.moveTo(...p);
    else shape.lineTo(...p);
  }
  shape.closePath();
  const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.06, bevelSegments: 3 });
  slab.rotateX(-Math.PI / 2);
  g.add(mesh(slab, gunmetal(), 0, 0.02, 0));
  const trim = glow(color, 1.6);
  accents.push(trim);
  const ring = mesh(new THREE.TorusGeometry(0.78, 0.028, 8, 6), trim, 0, 0.27, 0);
  ring.rotation.x = Math.PI / 2;
  ring.rotation.z = Math.PI / 6;
  g.add(ring);
  g.add(mesh(lathe([[0, 0], [0.66, 0], [0.7, 0.05], [0.64, 0.14], [0, 0.14]], 6), hull(0x4b525e), 0, 0.25, 0));
  // Bolts.
  const boltGeo = cyl(0.035, 0.035, 0.05, 6);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.add(mesh(boltGeo, darkSteel(), Math.cos(a) * 0.72, 0.25, Math.sin(a) * 0.72));
  }
  // Tier 1+: armoured skirt plates.
  if (level >= 1) {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const plate = mesh(rbox(0.5, 0.26, 0.08, 0.03), level >= 3 ? gold() : hull(0x6a717c), Math.cos(a) * 0.86, 0.15, Math.sin(a) * 0.86);
      plate.rotation.y = -a + Math.PI / 2;
      plate.rotation.x = 0.18;
      g.add(plate);
    }
  }
  // Tier 2+: side radiators and an antenna.
  if (level >= 2) {
    for (const s of [-1, 1]) {
      const rad = new THREE.Group();
      for (let k = 0; k < 4; k++) rad.add(mesh(rbox(0.04, 0.22, 0.3, 0.01), darkSteel(), k * 0.06, 0, 0));
      rad.position.set(-0.1, 0.42, s * 0.62);
      g.add(rad);
    }
    g.add(mesh(cyl(0.012, 0.018, 0.9, 6), darkSteel(), -0.55, 0.75, -0.3));
    g.add(mesh(new THREE.SphereGeometry(0.035, 8, 8), glow(0xff3030, 3), -0.55, 1.2, -0.3));
  }
  // Tier 3: gold crown ring with emissive inlay.
  if (level >= 3) {
    const crown = mesh(new THREE.TorusGeometry(0.9, 0.05, 10, 48), gold(), 0, 0.34, 0);
    crown.rotation.x = Math.PI / 2;
    g.add(crown);
    const inlay = mesh(new THREE.TorusGeometry(0.9, 0.018, 6, 48), glow(0xffd36b, 3), 0, 0.39, 0);
    inlay.rotation.x = Math.PI / 2;
    g.add(inlay);
  }
  return g;
}

/**
 * Merges every static mesh under `group` (skipping animated sub-trees in `keep`) into one mesh per
 * material, in the group's local space. Cuts tower draw calls several-fold.
 */
export function mergeStatic(group: THREE.Object3D, keep: Set<THREE.Object3D> = new Set()): void {
  group.updateMatrixWorld(true);
  const inv = group.matrixWorld.clone().invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const remove: THREE.Object3D[] = [];
  const visit = (o: THREE.Object3D) => {
    for (const child of o.children) {
      if (keep.has(child)) continue;
      const m = child as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material)) {
        let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
        if (g.attributes.uv && g.attributes.normal) {
          g = g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
          const list = byMat.get(m.material as THREE.Material) ?? [];
          list.push(g);
          byMat.set(m.material as THREE.Material, list);
          remove.push(m);
        }
      }
      visit(child);
    }
  };
  visit(group);
  for (const o of remove) {
    // Keep any animated descendants by re-parenting them before removal.
    for (const c of [...o.children]) group.attach(c);
    o.parent?.remove(o);
  }
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

// ------------------------------------------------------------------ towers

export function buildTowerModel(kind: TowerKind, level = 0): TowerModel {
  const color = TOWERS[kind].color;
  const accents: THREE.MeshStandardMaterial[] = [];
  const root = new THREE.Group();
  root.add(foundation(color, level, accents));
  const head = new THREE.Group();
  head.position.y = 0.4;
  root.add(head);
  const spinners: THREE.Object3D[] = [];
  const body = level >= 3 ? hull(0x7a6a4a, 0.85, 0.38) : hull(0x5d6470);
  const dark = darkSteel();
  const accent = glow(color);
  accents.push(accent);
  let recoil: THREE.Object3D | undefined;
  let rotor: THREE.Object3D | undefined;

  switch (kind) {
    case 'sentinel': {
      head.add(mesh(lathe([[0, 0], [0.42, 0], [0.4, 0.2], [0.3, 0.32], [0, 0.32]], 20), body, 0, 0, 0));
      const turret = new THREE.Group();
      turret.position.y = 0.52;
      turret.add(mesh(rbox(0.72, 0.36, 0.6, 0.08), body));
      turret.add(mesh(rbox(0.3, 0.2, 0.64, 0.05), dark, -0.3, 0.12, 0));
      turret.add(mesh(rbox(0.05, 0.06, 0.4, 0.02), accent, 0.05, 0.19, 0));
      turret.add(mesh(new THREE.SphereGeometry(0.07, 12, 12), glass(color), 0.33, 0.08, 0.22));
      const barrels = new THREE.Group();
      barrels.position.x = 0.32;
      if (level >= 3) {
        // Rotary cannon: six barrels around a spinning hub.
        const hub = new THREE.Group();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          hub.add(mesh(barrelGeo(0.95, 0.04), dark, 0, Math.cos(a) * 0.09, Math.sin(a) * 0.09));
        }
        hub.add(mesh(cyl(0.13, 0.13, 0.1, 16).rotateZ(Math.PI / 2), gold(), 0.75, 0, 0));
        barrels.add(hub);
        rotor = hub;
      } else {
        const count = level >= 1 ? 2 : 1;
        for (let i = 0; i < count; i++) {
          const z = count === 1 ? 0 : i === 0 ? -0.12 : 0.12;
          barrels.add(mesh(barrelGeo(0.85, 0.055), dark, 0, 0, z));
        }
      }
      if (level >= 2) turret.add(mesh(rbox(0.3, 0.25, 0.14, 0.04), hull(0x4a5a4a), -0.05, 0, -0.36)); // ammo drum
      turret.add(barrels);
      recoil = barrels;
      head.add(turret);
      break;
    }
    case 'longshot': {
      head.add(mesh(lathe([[0, 0], [0.55, 0], [0.52, 0.18], [0.44, 0.3], [0, 0.3]], 8), body, 0, 0, 0));
      const turret = new THREE.Group();
      turret.position.y = 0.6;
      turret.add(mesh(rbox(1.0, 0.48, 0.78, 0.1), body));
      turret.add(mesh(rbox(0.55, 0.22, 0.82, 0.06), dark, -0.32, 0.22, 0));
      turret.add(mesh(rbox(0.06, 0.05, 0.6, 0.02), accent, 0.22, 0.25, 0));
      for (const z of [-0.41, 0.41]) turret.add(mesh(cyl(0.16, 0.16, 0.06, 20).rotateX(Math.PI / 2), dark, 0.1, 0, z));
      const barrel = new THREE.Group();
      barrel.rotation.z = 0.26;
      barrel.position.x = 0.35;
      const len = level >= 1 ? 2.0 : 1.7;
      barrel.add(mesh(barrelGeo(len, 0.1 + level * 0.012), dark));
      if (level >= 3) {
        // Rail coils.
        for (let k = 0; k < 5; k++) {
          const coil = mesh(new THREE.TorusGeometry(0.17, 0.03, 8, 20), glow(0x7df9ff, 2.5), 0.4 + k * 0.28, 0, 0);
          coil.rotation.y = Math.PI / 2;
          barrel.add(coil);
        }
      }
      turret.add(barrel);
      recoil = barrel;
      head.add(turret);
      break;
    }
    case 'blackout': {
      head.add(mesh(lathe([[0, 0], [0.48, 0], [0.4, 0.25], [0.22, 0.45], [0, 0.45]], 10), body, 0, 0, 0));
      const mastH = 1.2 + level * 0.15;
      head.add(mesh(cyl(0.07, 0.1, mastH, 10), dark, 0, 0.4 + mastH / 2, 0));
      const ring = new THREE.Group();
      ring.position.y = 1.0;
      const rings = 3 + Math.min(level, 2);
      for (let i = 0; i < rings; i++) {
        const t = mesh(new THREE.TorusGeometry(0.45 - i * 0.07, 0.03, 8, 40), accent, 0, i * 0.2, 0);
        t.rotation.x = Math.PI / 2;
        ring.add(t);
      }
      spinners.push(ring);
      head.add(ring);
      head.add(mesh(new THREE.IcosahedronGeometry(0.17, 1), glass(color), 0, 0.5 + mastH, 0));
      if (level >= 2) for (const s of [-1, 1]) head.add(mesh(rbox(0.12, 0.5, 0.12, 0.03), dark, s * 0.35, 0.55, 0));
      break;
    }
    case 'hive': {
      head.add(mesh(lathe([[0, 0], [0.66, 0], [0.62, 0.55], [0.52, 0.66], [0, 0.66]], 6), body, 0, 0, 0));
      const bays = level >= 2 ? 6 : level >= 1 ? 4 : 3;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const lit = i < bays;
        const bay = mesh(rbox(0.08, 0.3, 0.34, 0.02), lit ? accent : dark, Math.cos(a) * 0.6, 0.32, Math.sin(a) * 0.6);
        bay.rotation.y = -a;
        head.add(bay);
      }
      const pad = mesh(new THREE.TorusGeometry(0.34, 0.03, 8, 32), accent, 0, 0.7, 0);
      pad.rotation.x = Math.PI / 2;
      head.add(pad);
      head.add(mesh(cyl(0.05, 0.05, 0.4, 8), dark, 0.4, 0.85, 0.2));
      if (level >= 3) {
        const top = new THREE.Group();
        top.position.y = 0.9;
        for (let i = 0; i < 3; i++) {
          const arm = mesh(rbox(0.7, 0.05, 0.1, 0.02), gold(), 0, 0, 0);
          arm.rotation.y = (i / 3) * Math.PI;
          top.add(arm);
        }
        spinners.push(top);
        head.add(top);
      }
      break;
    }
    case 'overwatch': {
      const legs = new THREE.Group();
      const H = 2.2 + level * 0.25;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const leg = mesh(cyl(0.035, 0.06, H, 8), dark, Math.cos(a) * 0.3, H / 2, Math.sin(a) * 0.3);
        leg.rotation.z = Math.cos(a) * 0.1;
        leg.rotation.x = -Math.sin(a) * 0.1;
        legs.add(leg);
      }
      for (let k = 1; k <= 3 + level; k++) {
        const y = (k / (4 + level)) * H;
        const t = mesh(new THREE.TorusGeometry(0.33 - y * 0.05, 0.02, 4, 4), body, 0, y, 0);
        t.rotation.x = Math.PI / 2;
        legs.add(t);
      }
      head.add(legs);
      head.add(mesh(rbox(0.55, 0.28, 0.55, 0.06), body, 0, H + 0.1, 0));
      const radar = new THREE.Group();
      radar.position.y = H + 0.38;
      const dishMat = body.clone();
      dishMat.side = THREE.DoubleSide;
      const dish = mesh(new THREE.SphereGeometry(0.55 + level * 0.06, 24, 12, 0, Math.PI * 2, 0, Math.PI / 3.2), dishMat, 0.05, 0, 0);
      dish.rotation.z = -Math.PI / 2;
      radar.add(dish);
      radar.add(mesh(cyl(0.02, 0.02, 0.5, 6).rotateZ(Math.PI / 2), dark, 0.25, 0, 0));
      radar.add(mesh(new THREE.SphereGeometry(0.06, 10, 10), accent, 0.5, 0, 0));
      if (level >= 3) {
        const d2 = mesh(new THREE.SphereGeometry(0.35, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3), gold(), -0.05, 0, 0);
        d2.rotation.z = Math.PI / 2;
        radar.add(d2);
      }
      spinners.push(radar);
      head.add(radar);
      head.add(mesh(new THREE.SphereGeometry(0.08, 8, 8), glow(0xff3030, 3), 0, H + 0.85, 0));
      break;
    }
    case 'bastion': {
      head.add(mesh(lathe([[0, 0], [0.55, 0], [0.6, 0.2], [0.5, 0.5], [0, 0.5]], 8), body, 0, 0, 0));
      const pylonH = 0.7 + level * 0.15;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        head.add(mesh(rbox(0.15, pylonH, 0.15, 0.04), dark, Math.cos(a) * 0.52, 0.25 + pylonH / 2, Math.sin(a) * 0.52));
        head.add(mesh(new THREE.OctahedronGeometry(0.08), accent, Math.cos(a) * 0.52, 0.3 + pylonH, Math.sin(a) * 0.52));
      }
      head.add(mesh(new THREE.SphereGeometry(0.36, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass(color), 0, 0.5, 0));
      break;
    }
    case 'reactor': {
      head.add(mesh(lathe([[0, 0], [0.5, 0], [0.5, 1.05], [0.42, 1.15], [0, 1.15]], 20), body, 0, 0, 0));
      head.add(mesh(cyl(0.24, 0.24, 1.25, 20), glass(color), 0, 0.62, 0));
      const rings = new THREE.Group();
      for (let k = 0; k < 3 + Math.min(level, 2); k++) {
        const r = mesh(new THREE.TorusGeometry(0.53, 0.04, 8, 32), k % 2 ? dark : accent, 0, 0.18 + k * (0.9 / (2 + Math.min(level, 2))), 0);
        r.rotation.x = Math.PI / 2;
        rings.add(r);
      }
      head.add(rings);
      for (const [x, z] of [[0.6, 0.45], [-0.6, -0.45], ...(level >= 2 ? [[0.6, -0.45], [-0.6, 0.45]] : [])]) {
        head.add(mesh(lathe([[0, 0], [0.24, 0], [0.18, 0.4], [0.2, 0.62], [0, 0.62]], 16), hull(0x8a8f98), x!, -0.2, z!));
      }
      head.add(mesh(cyl(0.32, 0.46, 0.15, 20), dark, 0, 1.2, 0));
      if (level >= 3) {
        const halo = mesh(new THREE.TorusGeometry(0.7, 0.04, 8, 40), glow(0xfff2a0, 3), 0, 1.5, 0);
        halo.rotation.x = Math.PI / 2;
        spinners.push(halo);
        head.add(halo);
      }
      break;
    }
    case 'fabricator': {
      head.add(mesh(rbox(1.25, 0.58, 1.05, 0.08), body, 0, 0.29, 0));
      head.add(mesh(rbox(1.27, 0.05, 1.07, 0.02), accent, 0, 0.48, 0));
      head.add(mesh(rbox(0.42, 0.62, 0.42, 0.06), dark, -0.38, 0.86, -0.22));
      head.add(mesh(lathe([[0.1, 0], [0.12, 0.6], [0.16, 0.7], [0, 0.7]], 10), dark, 0.42, 0.55, 0.3));
      const arms = level >= 3 ? 2 : 1;
      for (let k = 0; k < arms; k++) {
        const arm = new THREE.Group();
        arm.position.set(0.25 - k * 0.5, 0.62, k * 0.2);
        const seg = mesh(rbox(0.6, 0.09, 0.09, 0.03), hull(0xd2a23a, 0.6, 0.4), 0.3, 0.2, 0);
        seg.rotation.z = 0.5;
        arm.add(seg);
        arm.add(mesh(new THREE.SphereGeometry(0.07, 10, 10), accent, 0.55, 0.36, 0));
        spinners.push(arm);
        head.add(arm);
      }
      if (level >= 1) head.add(mesh(rbox(0.5, 0.3, 0.5, 0.05), hull(0x3d6a8a), 0.3, 0.75, -0.25)); // crate
      break;
    }
  }
  const animated = new Set<THREE.Object3D>([...spinners, ...(recoil ? [recoil] : []), ...(rotor ? [rotor] : [])]);
  mergeStatic(root.children[0]!);
  // The head yaws as a unit; turret sub-groups inside it are static relative to it except animated parts.
  mergeStatic(head, animated);
  for (const a of animated) mergeStatic(a, new Set([...animated].filter((x) => x !== a)));
  return { root, head, spinners, accents, recoil, rotor };
}

/** The command core: tiered spire with counter-rotating rings. */
export function buildCoreModel(): { root: THREE.Group; rings: THREE.Object3D[]; beacon: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  const body = hull(0x4a515d);
  const dark = darkSteel();
  const cyan = glow(0x35e0ff, 2.5);
  root.add(mesh(lathe([[0, 0], [1.9, 0], [1.85, 0.3], [1.5, 0.45], [1.45, 1.3], [1.05, 1.45], [0.95, 2.9], [0.55, 3.1], [0.45, 4.2], [0, 4.3]], 8), body));
  root.add(mesh(new THREE.OctahedronGeometry(0.45, 0), glass(0x35e0ff), 0, 4.75, 0));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const fin = mesh(rbox(0.08, 1.1, 0.3, 0.03), cyan, Math.cos(a) * 1.5, 0.9, Math.sin(a) * 1.5);
    fin.rotation.y = -a;
    root.add(fin);
    const strut = mesh(rbox(0.16, 2.2, 0.16, 0.05), dark, Math.cos(a) * 1.08, 2.2, Math.sin(a) * 1.08);
    strut.rotation.y = -a;
    strut.rotation.z = Math.cos(a) * -0.08;
    strut.rotation.x = Math.sin(a) * 0.08;
    root.add(strut);
  }
  const rings: THREE.Object3D[] = [];
  for (const [r, y] of [[1.5, 2.4], [1.05, 3.4]]) {
    const g = new THREE.Group();
    g.position.y = y!;
    const t = mesh(new THREE.TorusGeometry(r!, 0.05, 8, 64), cyan);
    t.rotation.x = Math.PI / 2 + 0.25;
    g.add(t);
    rings.push(g);
    root.add(g);
  }
  const beacon = glow(0x35e0ff, 3);
  root.add(mesh(new THREE.SphereGeometry(0.12, 10, 10), beacon, 0, 5.4, 0));
  return { root, rings, beacon };
}

/** Enemy geometry split in two parts: armored body and emissive accents (both instanced). */
export function enemyGeometry(kind: EnemyKind): { body: THREE.BufferGeometry; glow: THREE.BufferGeometry; hover: number } {
  const parts: THREE.BufferGeometry[] = [];
  const glows: THREE.BufferGeometry[] = [];
  const p = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0) => parts.push(g.translate(x, y, z));
  const q = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0) => glows.push(g.translate(x, y, z));
  let hover = 0;
  switch (kind) {
    case 'mite':
      p(new THREE.SphereGeometry(0.26, 16, 12).scale(1.25, 0.6, 1), 0, 0.22, 0);
      p(rbox(0.18, 0.1, 0.3, 0.04), -0.12, 0.33, 0);
      for (const s of [-1, 1]) {
        for (const x of [-0.16, 0, 0.16]) {
          p(cyl(0.02, 0.015, 0.3, 5).rotateX(s * 1.0), x, 0.14, s * 0.24);
        }
      }
      q(new THREE.SphereGeometry(0.06, 8, 8), 0.3, 0.27, -0.07);
      q(new THREE.SphereGeometry(0.06, 8, 8), 0.3, 0.27, 0.07);
      break;
    case 'juggernaut':
      p(rbox(1.0, 0.58, 0.86, 0.12), 0, 0.75, 0);
      p(rbox(0.72, 0.36, 0.7, 0.1), 0.05, 1.2, 0);
      p(rbox(0.3, 0.32, 1.1, 0.06), -0.25, 1.05, 0);
      for (const z of [-0.46, 0.46]) {
        p(rbox(0.3, 0.52, 0.22, 0.06), 0.22, 0.26, z);
        p(rbox(0.3, 0.52, 0.22, 0.06), -0.26, 0.26, z);
      }
      p(barrelGeo(0.7, 0.07), 0.3, 1.22, 0.24);
      p(barrelGeo(0.7, 0.07), 0.3, 1.22, -0.24);
      q(rbox(0.06, 0.1, 0.45, 0.02), 0.42, 1.25, 0);
      q(rbox(1.02, 0.04, 0.88, 0.02), 0, 0.5, 0);
      break;
    case 'aegis':
      p(new THREE.OctahedronGeometry(0.42, 1).scale(1, 0.8, 1), 0, 0.6, 0);
      p(lathe([[0, 0], [0.32, 0], [0.12, 0.4], [0, 0.4]], 8), 0, 0, 0);
      q(new THREE.TorusGeometry(0.52, 0.03, 8, 32).rotateX(Math.PI / 2), 0, 0.6, 0);
      q(new THREE.SphereGeometry(0.1, 10, 10), 0.32, 0.66, 0);
      break;
    case 'wasp':
      p(lathe([[0, 0], [0.16, 0.15], [0.2, 0.5], [0.1, 0.9], [0, 0.95]], 10).rotateZ(-Math.PI / 2), 0.45, 0, 0);
      p(rbox(0.28, 0.04, 1.1, 0.02), -0.1, 0, 0);
      p(rbox(0.18, 0.03, 0.5, 0.02), -0.4, 0.08, 0);
      q(rbox(0.05, 0.05, 1.12, 0.02), -0.05, 0.03, 0);
      q(new THREE.SphereGeometry(0.08, 8, 8), -0.52, 0, 0);
      hover = 2.2;
      break;
    case 'jammer':
      p(rbox(0.72, 0.4, 0.62, 0.08), 0, 0.42, 0);
      p(cyl(0.035, 0.035, 1.0, 6), -0.1, 1.05, 0);
      p(cyl(0.035, 0.035, 0.7, 6), 0.15, 0.9, 0.15);
      for (const z of [-0.32, 0.32]) for (const x of [-0.22, 0.22]) p(cyl(0.13, 0.13, 0.1, 14).rotateX(Math.PI / 2), x, 0.16, z);
      q(new THREE.SphereGeometry(0.09, 10, 10), -0.1, 1.55, 0);
      q(new THREE.TorusGeometry(0.22, 0.022, 6, 24).rotateX(Math.PI / 2), -0.1, 1.2, 0);
      break;
    case 'severer':
      p(new THREE.ConeGeometry(0.32, 0.7, 4).rotateZ(-Math.PI / 2), 0, 0.42, 0);
      p(rbox(0.3, 0.18, 0.4, 0.05), -0.25, 0.4, 0);
      for (const z of [-0.26, 0.26]) p(rbox(0.65, 0.05, 0.05, 0.02), 0.22, 0.42, z);
      q(rbox(0.67, 0.035, 0.035, 0.01), 0.26, 0.46, -0.26);
      q(rbox(0.67, 0.035, 0.035, 0.01), 0.26, 0.46, 0.26);
      break;
    case 'ghost':
      p(new THREE.CapsuleGeometry(0.15, 0.5, 6, 12), 0, 0.5, 0);
      p(rbox(0.1, 0.42, 0.52, 0.04), -0.1, 0.62, 0);
      q(rbox(0.04, 0.05, 0.22, 0.01), 0.16, 0.74, 0);
      break;
    case 'ram':
      p(rbox(1.15, 0.45, 0.82, 0.1), 0, 0.42, 0);
      p(rbox(0.5, 0.42, 0.52, 0.08), -0.1, 0.86, 0);
      p(barrelGeo(1.1, 0.1).rotateZ(0.5), 0.1, 1.0, 0);
      for (const z of [-0.46, 0.46]) p(rbox(1.2, 0.26, 0.17, 0.08), 0, 0.15, z);
      q(rbox(0.05, 0.14, 0.54, 0.02), 0.16, 0.86, 0);
      break;
    case 'overmind':
      p(lathe([[0, 0.4], [1.7, 0.4], [1.75, 0.7], [1.4, 1.4], [0, 1.4]], 8), 0, 0, 0);
      p(new THREE.SphereGeometry(1.1, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), 0, 1.4, 0);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        p(rbox(1.2, 0.25, 0.25, 0.08).rotateY(-a).rotateZ(-0.6), Math.cos(a) * 1.4, 0.5, Math.sin(a) * 1.4);
      }
      p(barrelGeo(1.7, 0.18), 0.5, 2.0, 0);
      q(new THREE.TorusGeometry(1.55, 0.06, 8, 64).rotateX(Math.PI / 2), 0, 1.2, 0);
      q(new THREE.SphereGeometry(0.35, 16, 16), 0.75, 2.1, 0);
      break;
  }
  const clean = (g: THREE.BufferGeometry) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
    return n;
  };
  return { body: mergeGeometries(parts.map(clean))!, glow: mergeGeometries(glows.map(clean))!, hover };
}
