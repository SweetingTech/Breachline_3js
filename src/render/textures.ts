import * as THREE from 'three';
import { Tile, type Grid } from '../sim/grid';
import type { Vec2 } from '../sim/types';

/** World units per sim tile. */
export const TILE = 2;

/** Procedural texture generation in a flat, tile-art style. No external assets. */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Deterministic per-tile hash in 0..1. */
function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
let toonRamp: THREE.DataTexture | null = null;
/** Stepped light ramp shared by every cel-shaded material: shade, side, front and top tones. */
export function toonGradient(): THREE.DataTexture {
  if (toonRamp) return toonRamp;
  // Indexed by N.L * 0.5 + 0.5, so the first half is surfaces facing away from the light.
  const steps = new Uint8Array([40, 40, 50, 60, 120, 150, 185, 255]);
  toonRamp = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
  toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
  toonRamp.needsUpdate = true;
  return toonRamp;
}

/**
 * The battlefield floor as isometric tile art: a two-tone checker of bevelled plates (the build
 * grid), dark roads with hazard trim and lane markings, and gravel under blocked terrain.
 */
export function battlefieldTexture(grid: Grid, roads: Vec2[][]): THREE.CanvasTexture {
  const px = 64;
  const [c, g] = canvas(grid.width * px, grid.height * px);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const X = x * px;
      const Y = y * px;
      const t = grid.tile(x, y);
      const speckle = (n: number, color: string, size: number) => {
        g.fillStyle = color;
        for (let i = 0; i < n; i++) g.fillRect(X + hash(x, y, 50 + i) * (px - size), Y + hash(x, y, 90 + i) * (px - size), size, size);
      };
      if (t === Tile.Road || t === Tile.Core) {
        g.fillStyle = '#2b2f45';
        g.fillRect(X, Y, px, px);
        speckle(5, '#343a54', 5);
        speckle(3, '#242840', 6);
      } else if (t === Tile.Blocked) {
        g.fillStyle = '#4a4f63';
        g.fillRect(X, Y, px, px);
        speckle(8, '#5b6178', 6);
        speckle(6, '#3b4053', 5);
      } else {
        const light = (x + y) % 2 === 0;
        g.fillStyle = '#3d4a6b';
        g.fillRect(X, Y, px, px);
        g.fillStyle = light ? '#7f8fb3' : '#7181a6';
        g.fillRect(X + 1, Y + 1, px - 2, px - 2);
        // Lit and shaded bevel lines make each plate read as a raised block.
        g.fillStyle = light ? '#98a8cb' : '#8b9bc0';
        g.fillRect(X + 1, Y + 1, px - 2, 3);
        g.fillRect(X + 1, Y + 1, 3, px - 2);
        g.fillStyle = '#5c6b90';
        g.fillRect(X + 1, Y + px - 4, px - 2, 3);
        g.fillRect(X + px - 4, Y + 1, 3, px - 2);
        const deco = hash(x, y, 8);
        if (deco > 0.86) {
          // Vent grille.
          g.fillStyle = '#53618a';
          for (let k = 0; k < 4; k++) g.fillRect(X + 18, Y + 19 + k * 7, 28, 3);
        } else if (deco > 0.74) {
          // Service hatch.
          g.strokeStyle = '#5c6b90';
          g.lineWidth = 2;
          g.strokeRect(X + 17, Y + 17, 30, 30);
        }
      }
    }
  }
  // Paint: hazard trim along road edges and lane markings.
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (!grid.isRoad(x, y)) continue;
      const X = x * px;
      const Y = y * px;
      const e = 6;
      const stripes = (sx: number, sy: number, w: number, h: number) => {
        g.fillStyle = '#ffb52e';
        g.fillRect(sx, sy, w, h);
        g.fillStyle = '#23243a';
        const horiz = w > h;
        for (let k = 0; k < px; k += 16) {
          if (horiz) g.fillRect(sx + k, sy, 7, h);
          else g.fillRect(sx, sy + k, w, 7);
        }
      };
      if (!grid.isRoad(x, y - 1)) stripes(X, Y, px, e);
      if (!grid.isRoad(x, y + 1)) stripes(X, Y + px - e, px, e);
      if (!grid.isRoad(x - 1, y) && x > 0) stripes(X, Y, e, px);
      if (!grid.isRoad(x + 1, y)) stripes(X + px - e, Y, e, px);
    }
  }
  g.strokeStyle = 'rgba(214,224,255,0.6)';
  g.lineWidth = 4;
  g.setLineDash([16, 16]);
  for (const r of roads) {
    g.beginPath();
    r.forEach((p, i) => (i === 0 ? g.moveTo(Math.max(0, p.x) * px, p.y * px) : g.lineTo(p.x * px, p.y * px)));
    g.stroke();
  }
  g.setLineDash([]);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

let hullCache: THREE.CanvasTexture | null = null;
/** Tileable hull plating: flat panels separated by thin seams. */
export function hullTexture(): THREE.CanvasTexture {
  if (hullCache) return hullCache;
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#a9adb8';
  g.fillRect(0, 0, 256, 256);
  const panels: [number, number, number, number, string][] = [
    [0, 0, 128, 128, '#ffffff'],
    [128, 0, 128, 64, '#eceef4'],
    [128, 64, 128, 64, '#f8f9fc'],
    [0, 128, 96, 128, '#f1f2f7'],
    [96, 128, 160, 128, '#ffffff'],
  ];
  for (const [x, y, w, h, color] of panels) {
    g.fillStyle = color;
    g.fillRect(x + 2, y + 2, w - 4, h - 4);
  }
  hullCache = new THREE.CanvasTexture(c);
  hullCache.colorSpace = THREE.SRGBColorSpace;
  hullCache.wrapS = hullCache.wrapT = THREE.RepeatWrapping;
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
