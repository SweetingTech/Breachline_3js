import type { MapDef, Vec2 } from './types';

export enum Tile {
  Build = 0,
  Road = 1,
  Blocked = 2,
  Core = 3,
}

/** Tile grid for one battlefield. Tile (x, y) has its centre at (x + 0.5, y + 0.5) in sim units. */
export class Grid {
  readonly width: number;
  readonly height: number;
  readonly tiles: Uint8Array;
  /** Structure id occupying each tile, or -1. */
  readonly occupied: Int32Array;

  constructor(def: MapDef) {
    this.width = def.width;
    this.height = def.height;
    this.tiles = new Uint8Array(def.width * def.height);
    this.occupied = new Int32Array(def.width * def.height).fill(-1);
    if (def.layout.length !== def.height) throw new Error(`Map ${def.id}: expected ${def.height} rows`);
    def.layout.forEach((row, y) => {
      if (row.length !== def.width) throw new Error(`Map ${def.id}: row ${y} has ${row.length} columns`);
      for (let x = 0; x < row.length; x++) {
        const c = row[x];
        this.tiles[y * def.width + x] =
          c === '#' || c === 'S' ? Tile.Road : c === 'X' ? Tile.Blocked : c === 'C' ? Tile.Core : Tile.Build;
      }
    });
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  tile(x: number, y: number): Tile {
    return this.tiles[y * this.width + x] as Tile;
  }
  isRoad(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    const t = this.tile(x, y);
    return t === Tile.Road || t === Tile.Core;
  }
  isBuildable(x: number, y: number): boolean {
    return this.inBounds(x, y) && this.tile(x, y) === Tile.Build && this.occupied[y * this.width + x] === -1;
  }
  /** Walkable on foot (infiltrators): anything except blocked terrain. */
  isOpen(x: number, y: number): boolean {
    return this.inBounds(x, y) && this.tile(x, y) !== Tile.Blocked;
  }
  occupant(x: number, y: number): number {
    return this.inBounds(x, y) ? this.occupied[y * this.width + x]! : -1;
  }
  setOccupant(x: number, y: number, id: number): void {
    this.occupied[y * this.width + x] = id;
  }
}

export const tileCenter = (x: number, y: number): Vec2 => ({ x: x + 0.5, y: y + 0.5 });
