import * as THREE from 'three';
import { Tile, type Grid } from '../sim/grid';
import type { Vec2 } from '../sim/types';

/** World units per sim tile. */
export const TILE = 2;

/** Procedural PBR texture generation (albedo / normal / roughness) — no external assets. */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

/** Deterministic hash-based value noise. */
function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let amp = 0.5;
  let f = 1;
  let sum = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f, y * f, seed + i * 17);
    f *= 2;
    amp *= 0.5;
  }
  return sum;
}

/** Converts a height field (0..1) to a tangent-space normal map. */
function normalFromHeight(height: Float32Array, w: number, h: number, strength: number, wrap: boolean): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  const at = (x: number, y: number) => {
    if (wrap) {
      x = (x + w) % w;
      y = (y + h) % h;
    } else {
      x = Math.max(0, Math.min(w - 1, x));
      y = Math.max(0, Math.min(h - 1, y));
    }
    return height[y * w + x]!;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function greyTexture(values: Float32Array, w: number, h: number, wrap: boolean): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.max(0, Math.min(255, values[i]! * 255));
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

/**
 * The battlefield floor: bevelled concrete plates (the build grid), wet asphalt roads with puddles,
 * hazard trim, lane markings, gravel on blocked ground.
 */
export function battlefieldMaps(grid: Grid, roads: Vec2[][]): PbrSet {
  const px = 64;
  const W = grid.width * px;
  const H = grid.height * px;
  const [c, g] = canvas(W, H);
  const img = g.createImageData(W, H);
  const height = new Float32Array(W * H);
  const rough = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const tx = Math.floor(x / px);
      const ty = Math.floor(y / px);
      const lx = x - tx * px;
      const ly = y - ty * px;
      const t = grid.tile(tx, ty);
      const i = y * W + x;
      const n = fbm(x / 22, y / 22, 3);
      const fine = valueNoise(x / 2.5, y / 2.5, 9);
      let r: number;
      let gC: number;
      let b: number;
      let hgt: number;
      let ro: number;
      if (t === Tile.Road || t === Tile.Core) {
        // Asphalt with aggregate and wet puddles.
        const base = 26 + n * 18 + fine * 10;
        r = base;
        gC = base + 2;
        b = base + 6;
        hgt = 0.3 + fine * 0.15 + n * 0.1;
        const puddle = fbm(x / 70 + 13, y / 70 + 7, 21, 3);
        ro = puddle > 0.58 ? 0.08 : 0.72 - fine * 0.1;
        if (puddle > 0.58) {
          r *= 0.7;
          gC *= 0.7;
          b *= 0.75;
          hgt = 0.3;
        }
      } else if (t === Tile.Blocked) {
        const base = 30 + fine * 30 + n * 14;
        r = base;
        gC = base;
        b = base + 2;
        hgt = fine * 0.6 + n * 0.3;
        ro = 0.95;
      } else {
        // Concrete plate with bevelled edges and a seam — this is the visible build grid.
        const edge = Math.min(lx, ly, px - 1 - lx, px - 1 - ly);
        const bevel = Math.min(1, edge / 5);
        const stain = fbm(x / 40 + tx, y / 40 + ty, 5, 3);
        const base = 72 + n * 26 + fine * 10 - stain * 18 + (hash(tx, ty, 2) - 0.5) * 14;
        r = base;
        gC = base + 3;
        b = base + 8;
        hgt = 0.55 * bevel + 0.45 + fine * 0.05;
        if (edge < 2) {
          r = gC = b = 18;
          hgt = 0;
        }
        // Bolts in the plate corners.
        for (const [cx, cy] of [[8, 8], [px - 9, 8], [8, px - 9], [px - 9, px - 9]]) {
          const d = Math.hypot(lx - cx!, ly - cy!);
          if (d < 3) {
            hgt = 1;
            r = gC = b = 95;
          }
        }
        // Inset service panel on some plates.
        if (hash(tx, ty, 8) > 0.7 && lx > 20 && lx < 44 && ly > 20 && ly < 44) {
          const e2 = Math.min(lx - 20, ly - 20, 44 - lx, 44 - ly);
          if (e2 < 1.5) hgt -= 0.25;
        }
        ro = 0.62 + fine * 0.2 - (stain > 0.6 ? 0.2 : 0);
      }
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = gC;
      img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = 255;
      height[i] = hgt;
      rough[i] = ro;
    }
  }
  g.putImageData(img, 0, 0);
  // Paint: hazard trim along road edges and lane markings.
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (!grid.isRoad(x, y)) continue;
      const X = x * px;
      const Y = y * px;
      const e = 5;
      const stripes = (sx: number, sy: number, w: number, h: number) => {
        g.fillStyle = '#c99312';
        g.fillRect(sx, sy, w, h);
        g.fillStyle = '#111';
        const horiz = w > h;
        for (let k = 0; k < (horiz ? w : h); k += 12) {
          if (horiz) g.fillRect(sx + k, sy, 5, h);
          else g.fillRect(sx, sy + k, w, 5);
        }
      };
      if (!grid.isRoad(x, y - 1)) stripes(X, Y, px, e);
      if (!grid.isRoad(x, y + 1)) stripes(X, Y + px - e, px, e);
      if (!grid.isRoad(x - 1, y) && x > 0) stripes(X, Y, e, px);
      if (!grid.isRoad(x + 1, y)) stripes(X + px - e, Y, e, px);
    }
  }
  g.strokeStyle = 'rgba(230,230,220,0.55)';
  g.lineWidth = 3;
  g.setLineDash([16, 18]);
  for (const r of roads) {
    g.beginPath();
    r.forEach((p, i) => (i === 0 ? g.moveTo(Math.max(0, p.x) * px, p.y * px) : g.lineTo(p.x * px, p.y * px)));
    g.stroke();
  }
  g.setLineDash([]);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return { map, normalMap: normalFromHeight(height, W, H, 3.5, false), roughnessMap: greyTexture(rough, W, H, false) };
}

let hullCache: PbrSet | null = null;
/** Tileable hull plating: panel seams, rivets, wear. */
export function hullMaps(): PbrSet {
  if (hullCache) return hullCache;
  const S = 256;
  const [c, g] = canvas(S, S);
  const img = g.createImageData(S, S);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  const panels = [
    [0, 0, 128, 128],
    [128, 0, 128, 64],
    [128, 64, 128, 64],
    [0, 128, 96, 128],
    [96, 128, 160, 128],
  ];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      let edge = 99;
      for (const [px, py, pw, ph] of panels) {
        if (x >= px! && x < px! + pw! && y >= py! && y < py! + ph!) edge = Math.min(x - px!, y - py!, px! + pw! - 1 - x, py! + ph! - 1 - y);
      }
      const n = fbm(x / 18, y / 18, 41, 4);
      const scratch = valueNoise(x / 1.2, y / 30, 77) > 0.93 ? 1 : 0;
      let h = edge < 1.5 ? 0 : Math.min(1, 0.6 + edge / 10);
      // Rivets along panel borders.
      if (edge > 3 && edge < 6 && (x + y) % 14 < 2) h = 1;
      const v = 150 + n * 60 - (edge < 1.5 ? 90 : 0) + scratch * 40;
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
      height[i] = h + n * 0.08;
      rough[i] = 0.35 + n * 0.35 - scratch * 0.2 + (edge < 1.5 ? 0.3 : 0);
    }
  }
  g.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  hullCache = { map, normalMap: normalFromHeight(height, S, S, 2.2, true), roughnessMap: greyTexture(rough, S, S, true) };
  return hullCache;
}

/** Window-grid emissive map for city facades. */
export function windowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 256);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 256);
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 6; y < 256; y += 12) {
    for (let x = 6; x < 128; x += 10) {
      const r = rnd();
      if (r < 0.3) {
        g.fillStyle = r < 0.04 ? '#ff4fa0' : r < 0.1 ? '#4fd8ff' : '#ffcf8a';
        g.globalAlpha = 0.35 + rnd() * 0.65;
        g.fillRect(x, y, 6, 7);
      }
    }
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Soft radial sprite for particles and glows. */
export function glowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.3, 'rgba(255,255,255,0.6)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Vertical fade used by light columns (upgrade beams, spawn gates). */
export function beamTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(4, 128);
  const grd = g.createLinearGradient(0, 128, 0, 0);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}

const textCache = new Map<string, THREE.CanvasTexture>();
/** Text sprite texture (credit popups, indicators), cached per string. */
export function textTexture(text: string, color: string, size = 48): THREE.CanvasTexture {
  const key = `${text}|${color}|${size}`;
  const hit = textCache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(256, 96);
  g.font = `700 ${size}px "Bahnschrift", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 8;
  g.strokeStyle = 'rgba(0,0,0,0.85)';
  g.strokeText(text, 128, 48);
  g.fillStyle = color;
  g.fillText(text, 128, 48);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  textCache.set(key, t);
  return t;
}
