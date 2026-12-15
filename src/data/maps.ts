import type { MapDef } from '../sim/types';

/**
 * Meridian Research Annex — the vertical-slice battlefield.
 * '.' buildable  '#' road  'X' blocked terrain  'S' spawn gate  'C' command core
 */
export const MERIDIAN: MapDef = {
  id: 'meridian',
  name: 'Meridian Research Annex',
  width: 26,
  height: 18,
  layout: [
    '..........................',
    '..........................',
    'S########..XX...........XX',
    '........#..XX...........XX',
    '........#..XX....#####....',
    '........#........#...#....',
    '...XX...#........#...#....',
    '...XX...#........#...#....',
    '...XX...##########...#....',
    'XX...........#.......##C..',
    'XX...........#............',
    '.............#............',
    '......########.XX.........',
    '......#........XX..XX.....',
    '......#........XX..XX.....',
    'S######..XXX..............',
    '.........XXX..............',
    '..........................',
  ],
  core: { x: 23, y: 9 },
  spawns: [
    { x: 0, y: 2 },
    { x: 0, y: 15 },
  ],
};

export const MAPS: Record<string, MapDef> = { meridian: MERIDIAN };
