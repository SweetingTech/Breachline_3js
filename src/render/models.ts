import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TOWERS } from '../data/towers';
import type { EnemyKind, TowerKind } from '../sim/types';
import { panelTexture } from './textures';

/** Procedural, original models for every structure and enemy. */

let panel: THREE.Texture | null = null;
const panelTex = () => (panel ??= panelTexture());

export const metal = (color = 0x3a3f4a, rough = 0.45, metalness = 0.75) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness, map: panelTex() });
export const glow = (color: number, intensity = 2.2) =>
  new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity, roughness: 1, metalness: 0 });

export interface TowerModel {
  root: THREE.Group;
  /** Rotates toward the current target (yaw). */
  head: THREE.Object3D;
  /** Continuously spinning parts. */
  spinners: THREE.Object3D[];
  /** Emissive materials pulsed for muzzle flash / status. */
  accents: THREE.MeshStandardMaterial[];
  /** Optional recoil part (moves along local -X on fire). */
  recoil?: THREE.Object3D;
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function basePlate(color: number, accents: THREE.MeshStandardMaterial[]): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(cyl(0.88, 0.95, 0.22, 6), metal(0x2a2e36, 0.6, 0.6), 0, 0.11, 0));
  const trim = glow(color, 1.4);
  accents.push(trim);
  const ring = mesh(new THREE.TorusGeometry(0.8, 0.035, 6, 6), trim, 0, 0.23, 0);
  ring.rotation.x = Math.PI / 2;
  ring.rotation.z = Math.PI / 6;
  g.add(ring);
  g.add(mesh(cyl(0.62, 0.7, 0.16, 6), metal(0x454b57), 0, 0.3, 0));
  return g;
}

export function buildTowerModel(kind: TowerKind): TowerModel {
  const color = TOWERS[kind].color;
  const accents: THREE.MeshStandardMaterial[] = [];
  const root = new THREE.Group();
  root.add(basePlate(color, accents));
  const head = new THREE.Group();
  head.position.y = 0.38;
  root.add(head);
  const spinners: THREE.Object3D[] = [];
  const hull = metal(0x4a505c);
  const dark = metal(0x23262d, 0.5, 0.8);
  const accent = glow(color);
  accents.push(accent);
  let recoil: THREE.Object3D | undefined;

  switch (kind) {
    case 'sentinel': {
      head.add(mesh(cyl(0.38, 0.45, 0.35, 8), hull, 0, 0.18, 0));
      const turret = new THREE.Group();
      turret.position.y = 0.5;
      turret.add(mesh(box(0.7, 0.32, 0.55), hull));
      turret.add(mesh(box(0.08, 0.1, 0.5), accent, -0.1, 0.17, 0));
      const barrels = new THREE.Group();
      for (const z of [-0.13, 0.13]) {
        const b = mesh(cyl(0.055, 0.065, 0.85, 8), dark, 0.62, 0, z);
        b.rotation.z = Math.PI / 2;
        barrels.add(b);
        barrels.add(mesh(cyl(0.08, 0.08, 0.12, 8).rotateZ(Math.PI / 2), accent, 1.02, 0, z));
      }
      turret.add(barrels);
      recoil = barrels;
      head.add(turret);
      break;
    }
    case 'longshot': {
      head.add(mesh(cyl(0.5, 0.58, 0.3, 8), hull, 0, 0.15, 0));
      const turret = new THREE.Group();
      turret.position.y = 0.55;
      turret.add(mesh(box(0.9, 0.45, 0.7), hull));
      turret.add(mesh(box(0.5, 0.2, 0.74), dark, -0.3, 0.2, 0));
      turret.add(mesh(box(0.06, 0.06, 0.76), accent, 0.2, 0.24, 0));
      const barrel = new THREE.Group();
      barrel.rotation.z = 0.28;
      const b = mesh(cyl(0.09, 0.13, 1.7, 10), dark, 0.95, 0, 0);
      b.rotation.z = Math.PI / 2;
      barrel.add(b);
      barrel.add(mesh(cyl(0.16, 0.16, 0.22, 10).rotateZ(Math.PI / 2), hull, 1.75, 0, 0));
      barrel.add(mesh(cyl(0.12, 0.12, 0.05, 10).rotateZ(Math.PI / 2), accent, 1.87, 0, 0));
      turret.add(barrel);
      recoil = barrel;
      head.add(turret);
      break;
    }
    case 'blackout': {
      head.add(mesh(cyl(0.3, 0.45, 0.4, 8), hull, 0, 0.2, 0));
      head.add(mesh(cyl(0.08, 0.1, 1.3, 8), dark, 0, 1.0, 0));
      const ring = new THREE.Group();
      ring.position.y = 1.1;
      for (let i = 0; i < 3; i++) {
        const t = mesh(new THREE.TorusGeometry(0.42 - i * 0.1, 0.035, 8, 32), accent, 0, i * 0.22, 0);
        t.rotation.x = Math.PI / 2;
        ring.add(t);
      }
      spinners.push(ring);
      head.add(ring);
      head.add(mesh(new THREE.SphereGeometry(0.16, 16, 12), accent, 0, 1.75, 0));
      break;
    }
    case 'hive': {
      head.add(mesh(cyl(0.6, 0.68, 0.6, 6), hull, 0, 0.3, 0));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const bay = mesh(box(0.08, 0.32, 0.36), accent, Math.cos(a) * 0.6, 0.32, Math.sin(a) * 0.6);
        bay.rotation.y = -a;
        head.add(bay);
      }
      head.add(mesh(cyl(0.45, 0.55, 0.12, 6), dark, 0, 0.66, 0));
      const pad = mesh(new THREE.TorusGeometry(0.32, 0.03, 6, 24), accent, 0, 0.74, 0);
      pad.rotation.x = Math.PI / 2;
      head.add(pad);
      break;
    }
    case 'overwatch': {
      const legs = new THREE.Group();
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const leg = mesh(cyl(0.04, 0.06, 2.2, 6), dark, Math.cos(a) * 0.3, 1.1, Math.sin(a) * 0.3);
        leg.rotation.z = Math.cos(a) * 0.12;
        leg.rotation.x = -Math.sin(a) * 0.12;
        legs.add(leg);
      }
      for (const y of [0.6, 1.2, 1.8]) {
        const t = mesh(new THREE.TorusGeometry(0.3 - y * 0.05, 0.025, 4, 4), hull, 0, y, 0);
        t.rotation.x = Math.PI / 2;
        legs.add(t);
      }
      head.add(legs);
      head.add(mesh(box(0.5, 0.25, 0.5), hull, 0, 2.3, 0));
      const radar = new THREE.Group();
      radar.position.y = 2.55;
      const dish = mesh(new THREE.SphereGeometry(0.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3.2), hull, 0.05, 0, 0);
      dish.rotation.z = -Math.PI / 2;
      radar.add(dish);
      radar.add(mesh(cyl(0.02, 0.02, 0.5, 4).rotateZ(Math.PI / 2), dark, 0.25, 0, 0));
      radar.add(mesh(new THREE.SphereGeometry(0.06, 8, 8), accent, 0.5, 0, 0));
      spinners.push(radar);
      head.add(radar);
      head.add(mesh(new THREE.SphereGeometry(0.09, 8, 8), glow(0xff3030, 3), 0, 2.95, 0));
      break;
    }
    case 'bastion': {
      head.add(mesh(cyl(0.5, 0.62, 0.5, 8), hull, 0, 0.25, 0));
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const pylon = mesh(box(0.14, 0.7, 0.14), dark, Math.cos(a) * 0.5, 0.6, Math.sin(a) * 0.5);
        head.add(pylon);
        head.add(mesh(new THREE.SphereGeometry(0.07, 8, 8), accent, Math.cos(a) * 0.5, 1.0, Math.sin(a) * 0.5));
      }
      head.add(mesh(new THREE.SphereGeometry(0.34, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), accent, 0, 0.5, 0));
      break;
    }
    case 'reactor': {
      head.add(mesh(cyl(0.45, 0.5, 1.1, 12), hull, 0, 0.55, 0));
      const core = mesh(cyl(0.22, 0.22, 1.25, 12), accent, 0, 0.62, 0);
      head.add(core);
      const rings = new THREE.Group();
      for (const y of [0.25, 0.6, 0.95]) {
        const r = mesh(new THREE.TorusGeometry(0.5, 0.045, 6, 24), accent, 0, y, 0);
        r.rotation.x = Math.PI / 2;
        rings.add(r);
      }
      head.add(rings);
      for (const [x, z] of [[0.55, 0.45], [-0.55, -0.45]]) {
        head.add(mesh(cyl(0.18, 0.24, 0.6, 10), dark, x!, 0.3, z!));
      }
      head.add(mesh(cyl(0.3, 0.45, 0.15, 12), dark, 0, 1.18, 0));
      break;
    }
    case 'fabricator': {
      head.add(mesh(box(1.2, 0.55, 1.0), hull, 0, 0.28, 0));
      head.add(mesh(box(1.22, 0.06, 1.02), accent, 0, 0.45, 0));
      head.add(mesh(box(0.4, 0.6, 0.4), dark, -0.35, 0.85, -0.2));
      head.add(mesh(cyl(0.08, 0.1, 0.6, 8), dark, 0.4, 0.85, 0.3));
      const arm = new THREE.Group();
      arm.position.set(0.25, 0.6, 0);
      const seg = mesh(box(0.6, 0.08, 0.08), hull, 0.3, 0.2, 0);
      seg.rotation.z = 0.5;
      arm.add(seg);
      arm.add(mesh(new THREE.SphereGeometry(0.07, 8, 8), accent, 0.55, 0.36, 0));
      spinners.push(arm);
      head.add(arm);
      break;
    }
  }
  return { root, head, spinners, accents, recoil };
}

/** The command core: tiered spire with counter-rotating rings. */
export function buildCoreModel(): { root: THREE.Group; rings: THREE.Object3D[]; beacon: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  const hull = metal(0x3c424e);
  const dark = metal(0x20232a);
  const cyan = glow(0x35e0ff, 2.5);
  root.add(mesh(cyl(1.6, 1.8, 0.4, 8), dark, 0, 0.2, 0));
  root.add(mesh(cyl(1.2, 1.5, 0.9, 8), hull, 0, 0.85, 0));
  root.add(mesh(cyl(0.7, 1.0, 1.6, 8), hull, 0, 2.0, 0));
  root.add(mesh(cyl(0.35, 0.5, 1.6, 8), dark, 0, 3.4, 0));
  root.add(mesh(new THREE.OctahedronGeometry(0.45), cyan, 0, 4.6, 0));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    root.add(mesh(box(0.06, 1.2, 0.2), cyan, Math.cos(a) * 1.02, 1.0, Math.sin(a) * 1.02).rotateY(-a));
  }
  const rings: THREE.Object3D[] = [];
  for (const [r, y] of [[1.4, 2.4], [1.0, 3.3]]) {
    const g = new THREE.Group();
    g.position.y = y!;
    const t = mesh(new THREE.TorusGeometry(r!, 0.05, 6, 48), cyan);
    t.rotation.x = Math.PI / 2 + 0.25;
    g.add(t);
    rings.push(g);
    root.add(g);
  }
  const beacon = glow(0x35e0ff, 3);
  root.add(mesh(new THREE.SphereGeometry(0.12, 8, 8), beacon, 0, 5.2, 0));
  return { root, rings, beacon };
}

/** Enemy geometry split in two parts: armored body and emissive accents (both instanced). */
export function enemyGeometry(kind: EnemyKind): { body: THREE.BufferGeometry; glow: THREE.BufferGeometry; scale: number; hover: number } {
  const parts: THREE.BufferGeometry[] = [];
  const glows: THREE.BufferGeometry[] = [];
  const p = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0) => parts.push(g.translate(x, y, z));
  const q = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0) => glows.push(g.translate(x, y, z));
  let scale = 1;
  let hover = 0;
  switch (kind) {
    case 'mite':
      p(new THREE.SphereGeometry(0.28, 10, 8).scale(1.2, 0.6, 1), 0, 0.22, 0);
      for (const s of [-1, 1]) for (const x of [-0.15, 0.15]) p(box(0.05, 0.05, 0.25), x, 0.1, s * 0.28);
      q(new THREE.SphereGeometry(0.07, 6, 6), 0.3, 0.27, 0);
      break;
    case 'juggernaut':
      p(box(1.0, 0.6, 0.85), 0, 0.75, 0);
      p(box(0.7, 0.35, 0.7), 0.05, 1.2, 0);
      for (const z of [-0.45, 0.45]) {
        p(box(0.28, 0.5, 0.22), 0.2, 0.25, z);
        p(box(0.28, 0.5, 0.22), -0.25, 0.25, z);
      }
      p(cyl(0.07, 0.07, 0.6).rotateZ(Math.PI / 2), 0.55, 1.2, 0.22);
      q(box(0.08, 0.1, 0.5), 0.41, 1.25, 0);
      q(box(1.02, 0.05, 0.87), 0, 0.55, 0);
      break;
    case 'aegis':
      p(new THREE.OctahedronGeometry(0.42).scale(1, 0.8, 1), 0, 0.6, 0);
      p(cyl(0.1, 0.3, 0.4, 6), 0, 0.2, 0);
      q(new THREE.TorusGeometry(0.5, 0.03, 6, 24).rotateX(Math.PI / 2), 0, 0.6, 0);
      q(new THREE.SphereGeometry(0.1, 8, 8), 0.3, 0.65, 0);
      break;
    case 'wasp':
      p(new THREE.ConeGeometry(0.2, 0.9, 6).rotateZ(-Math.PI / 2), 0, 0, 0);
      p(box(0.25, 0.04, 1.0), -0.1, 0, 0);
      q(box(0.05, 0.05, 1.02), -0.05, 0.03, 0);
      q(new THREE.SphereGeometry(0.08, 6, 6), -0.48, 0, 0);
      hover = 2.2;
      break;
    case 'jammer':
      p(box(0.7, 0.4, 0.6), 0, 0.4, 0);
      p(cyl(0.04, 0.04, 1.0, 6), -0.1, 1.0, 0);
      p(cyl(0.04, 0.04, 0.7, 6), 0.15, 0.9, 0.15);
      for (const z of [-0.3, 0.3]) p(cyl(0.16, 0.16, 0.12, 10).rotateX(Math.PI / 2), 0, 0.18, z);
      q(new THREE.SphereGeometry(0.09, 8, 8), -0.1, 1.5, 0);
      q(new THREE.TorusGeometry(0.22, 0.025, 6, 20).rotateX(Math.PI / 2), -0.1, 1.2, 0);
      break;
    case 'severer':
      p(new THREE.ConeGeometry(0.32, 0.7, 4).rotateZ(-Math.PI / 2), 0, 0.4, 0);
      for (const z of [-0.25, 0.25]) p(box(0.6, 0.05, 0.05), 0.2, 0.42, z);
      q(box(0.65, 0.04, 0.04), 0.25, 0.46, -0.25);
      q(box(0.65, 0.04, 0.04), 0.25, 0.46, 0.25);
      break;
    case 'ghost':
      p(new THREE.CapsuleGeometry(0.16, 0.5, 4, 8), 0, 0.5, 0);
      p(box(0.1, 0.4, 0.5), -0.1, 0.6, 0);
      q(box(0.04, 0.05, 0.2), 0.16, 0.72, 0);
      break;
    case 'ram':
      p(box(1.1, 0.45, 0.8), 0, 0.4, 0);
      p(box(0.5, 0.4, 0.5), -0.1, 0.85, 0);
      p(cyl(0.1, 0.12, 1.1, 8).rotateZ(Math.PI / 2 - 0.5), 0.45, 1.15, 0);
      for (const z of [-0.45, 0.45]) p(box(1.15, 0.25, 0.15), 0, 0.15, z);
      q(box(0.05, 0.15, 0.52), 0.16, 0.85, 0);
      break;
    case 'overmind':
      p(cyl(1.4, 1.7, 0.8, 8), 0, 1.0, 0);
      p(new THREE.SphereGeometry(1.1, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), 0, 1.4, 0);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        p(box(1.2, 0.25, 0.25).rotateY(-a).rotateZ(-0.6), Math.cos(a) * 1.4, 0.5, Math.sin(a) * 1.4);
      }
      p(cyl(0.15, 0.2, 1.6, 8).rotateZ(Math.PI / 2), 1.2, 2.0, 0);
      q(new THREE.TorusGeometry(1.55, 0.06, 6, 48).rotateX(Math.PI / 2), 0, 1.2, 0);
      q(new THREE.SphereGeometry(0.35, 12, 12), 0.75, 2.1, 0);
      scale = 1;
      break;
  }
  return { body: mergeGeometries(parts.map((g) => g.toNonIndexed()))!, glow: mergeGeometries(glows.map((g) => g.toNonIndexed()))!, scale, hover };
}
