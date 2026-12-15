import type { Vec2 } from './types';

/**
 * A* over a tile grid. Returns tile coordinates from start to goal inclusive, or null.
 * `diagonal` enables 8-way movement without cutting blocked corners.
 */
export function astar(
  width: number,
  height: number,
  passable: (x: number, y: number) => boolean,
  start: Vec2,
  goal: Vec2,
  diagonal = false,
): Vec2[] | null {
  const n = width * height;
  const idx = (x: number, y: number) => y * width + x;
  const g = new Float64Array(n).fill(Infinity);
  const f = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const s = idx(start.x, start.y);
  const goalI = idx(goal.x, goal.y);
  const h = (x: number, y: number) => {
    const dx = Math.abs(x - goal.x);
    const dy = Math.abs(y - goal.y);
    return diagonal ? Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy) : dx + dy;
  };
  g[s] = 0;
  f[s] = h(start.x, start.y);
  // Binary heap of indices keyed by f.
  const heap: number[] = [s];
  const push = (i: number) => {
    heap.push(i);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (f[heap[p]!]! <= f[heap[c]!]!) break;
      [heap[p], heap[c]] = [heap[c]!, heap[p]!];
      c = p;
    }
  };
  const pop = (): number => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let m = c;
        if (l < heap.length && f[heap[l]!]! < f[heap[m]!]!) m = l;
        if (r < heap.length && f[heap[r]!]! < f[heap[m]!]!) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c]!, heap[m]!];
        c = m;
      }
    }
    return top;
  };
  const dirs = diagonal
    ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1]];

  while (heap.length) {
    const cur = pop();
    if (closed[cur]) continue;
    if (cur === goalI) {
      const out: Vec2[] = [];
      for (let c = cur; c !== -1; c = came[c]!) out.push({ x: c % width, y: Math.floor(c / width) });
      return out.reverse();
    }
    closed[cur] = 1;
    const cx = cur % width;
    const cy = Math.floor(cur / width);
    for (const [dx, dy] of dirs) {
      const nx = cx + dx!;
      const ny = cy + dy!;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const ni = idx(nx, ny);
      if (closed[ni]) continue;
      if (ni !== goalI && !passable(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (!passable(cx + dx!, cy) || !passable(cx, cy + dy!))) continue;
      const cost = g[cur]! + (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1);
      if (cost < g[ni]!) {
        g[ni] = cost;
        f[ni] = cost + h(nx, ny);
        came[ni] = cur;
        push(ni);
      }
    }
  }
  return null;
}

/** Converts tile path to world-space waypoints at tile centres. */
export function toWaypoints(tiles: Vec2[]): Vec2[] {
  return tiles.map((t) => ({ x: t.x + 0.5, y: t.y + 0.5 }));
}

/** suffix[i] = path length from waypoint i to the end. */
export function suffixLengths(points: Vec2[]): number[] {
  const out = new Array<number>(points.length).fill(0);
  for (let i = points.length - 2; i >= 0; i--) {
    const a = points[i]!;
    const b = points[i + 1]!;
    out[i] = out[i + 1]! + Math.hypot(b.x - a.x, b.y - a.y);
  }
  return out;
}
