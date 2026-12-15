import * as THREE from 'three';
import { Tile, type Grid } from '../sim/grid';
import type { Vec2 } from '../sim/types';

/** World units per sim tile. */
export const TILE = 2;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Paints the battlefield floor: concrete plates, road surfaces with lane markings, hazard edges. */
export function battlefieldTexture(grid: Grid, roads: Vec2[][]): THREE.CanvasTexture {
  const px = 64;
  const [c, g] = canvas(grid.width * px, grid.height * px);
  // Seeded noise for concrete variation.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const t = grid.tile(x, y);
      const X = x * px;
      const Y = y * px;
      if (t === Tile.Road || t === Tile.Core) {
        g.fillStyle = '#1c2029';
        g.fillRect(X, Y, px, px);
        for (let i = 0; i < 40; i++) {
          g.fillStyle = `rgba(255,255,255,${rnd() * 0.035})`;
          g.fillRect(X + rnd() * px, Y + rnd() * px, 2, 2);
        }
      } else {
        const v = 58 + Math.floor(rnd() * 10);
        g.fillStyle = t === Tile.Blocked ? '#24272e' : `rgb(${v},${v + 4},${v + 10})`;
        g.fillRect(X, Y, px, px);
        g.strokeStyle = 'rgba(120,200,255,0.22)';
        g.lineWidth = 2;
        g.strokeRect(X + 3, Y + 3, px - 6, px - 6);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        for (const [cx, cy] of [[8, 8], [px - 8, 8], [8, px - 8], [px - 8, px - 8]]) {
          g.beginPath();
          g.arc(X + cx!, Y + cy!, 2, 0, Math.PI * 2);
          g.fill();
        }
        for (let i = 0; i < 20; i++) {
          g.fillStyle = `rgba(0,0,0,${rnd() * 0.12})`;
          g.fillRect(X + rnd() * px, Y + rnd() * px, 3 + rnd() * 6, 2);
        }
      }
    }
  }
  // Road edges with hazard trim.
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (!grid.isRoad(x, y)) continue;
      const X = x * px;
      const Y = y * px;
      g.fillStyle = '#d8a21e';
      const edge = 4;
      if (!grid.isRoad(x, y - 1)) g.fillRect(X, Y, px, edge);
      if (!grid.isRoad(x, y + 1)) g.fillRect(X, Y + px - edge, px, edge);
      if (!grid.isRoad(x - 1, y) && x > 0) g.fillRect(X, Y, edge, px);
      if (!grid.isRoad(x + 1, y)) g.fillRect(X + px - edge, Y, edge, px);
    }
  }
  // Centre lane dashes along each road path.
  g.strokeStyle = 'rgba(255,80,60,0.55)';
  g.lineWidth = 3;
  g.setLineDash([14, 14]);
  for (const r of roads) {
    g.beginPath();
    r.forEach((p, i) => (i === 0 ? g.moveTo(Math.max(0, p.x) * px, p.y * px) : g.lineTo(p.x * px, p.y * px)));
    g.stroke();
  }
  g.setLineDash([]);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Window-grid texture for city buildings: emissive map with scattered lit windows. */
export function windowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 256);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 256);
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 6; y < 256; y += 12) {
    for (let x = 6; x < 128; x += 10) {
      const r = rnd();
      if (r < 0.35) {
        const hue = r < 0.05 ? '#ff4fa0' : r < 0.12 ? '#4fd8ff' : '#ffd9a0';
        g.fillStyle = hue;
        g.globalAlpha = 0.4 + rnd() * 0.6;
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

/** Panel-line texture used as a subtle roughness/detail map on structures. */
export function panelTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#8a8f99';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#5a5e66';
  g.lineWidth = 2;
  for (const [x, y, w, h] of [[4, 4, 56, 56], [68, 4, 56, 28], [68, 36, 56, 24], [4, 68, 120, 56]]) g.strokeRect(x!, y!, w!, h!);
  g.fillStyle = '#6a6e76';
  for (let i = 0; i < 16; i++) g.fillRect(10 + (i % 4) * 30, 74 + Math.floor(i / 4) * 12, 18, 3);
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
