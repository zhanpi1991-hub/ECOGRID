// Radius-2 hexagonal board in axial coordinates (q, r).
export const RADIUS = 2;

export type Axial = { q: number; r: number };
export type Cell = { id: string; q: number; r: number; neighbors: string[] };

export const cellId = (q: number, r: number): string => `${q},${r}`;

export const isValidAxial = (q: number, r: number): boolean =>
  Number.isInteger(q) && Number.isInteger(r) && Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= RADIUS;

/** Fixed neighbour order (E, NE, NW, W, SW, SE): part of the documented resolution order. */
export const DIRECTIONS: readonly Axial[] = [
  { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 },
];

function build(): Cell[] {
  const cells: Cell[] = [];
  for (let r = -RADIUS; r <= RADIUS; r++) {
    for (let q = -RADIUS; q <= RADIUS; q++) {
      if (!isValidAxial(q, r)) continue;
      const neighbors = DIRECTIONS.map((d) => ({ q: q + d.q, r: r + d.r }))
        .filter((n) => isValidAxial(n.q, n.r))
        .map((n) => cellId(n.q, n.r));
      cells.push({ id: cellId(q, r), q, r, neighbors });
    }
  }
  return cells; // row-major: stable order, also the stable cell-id order
}

export const CELLS: readonly Cell[] = build();
export const CELL_IDS: readonly string[] = CELLS.map((c) => c.id);
const BY_ID = new Map(CELLS.map((c) => [c.id, c]));

export const getCell = (id: string): Cell | undefined => BY_ID.get(id);
export const neighborsOf = (id: string): readonly string[] => BY_ID.get(id)?.neighbors ?? [];

/** Pixel centre for pointy-top hexes of the given size (used by the renderer). */
export function toPixel(q: number, r: number, size: number): { x: number; y: number } {
  return { x: size * Math.sqrt(3) * (q + r / 2), y: size * 1.5 * r };
}
