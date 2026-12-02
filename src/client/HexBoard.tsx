import { TERRAINS } from '../shared/engine/config.ts';
import { CELLS, toPixel } from '../shared/engine/hex.ts';
import type { CellAnalysis, Link, Placed } from '../shared/engine/sim.ts';
import type { Terrain } from '../shared/engine/types.ts';
import { SpeciesArt, TerrainMarks } from './art.tsx';

const SIZE = 21;
const corners = (cx: number, cy: number, s: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = ((60 * i + 30) * Math.PI) / 180;
    return `${(cx + s * Math.cos(a)).toFixed(2)},${(cy + s * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

type Props = {
  terrain: Record<string, Terrain>;
  cells: Record<string, Placed>;
  analysis: Map<string, CellAnalysis>;
  links: Link[];
  targets: Set<string>;
  pending: string | null;
  inspect: string | null;
  lastPlaced: string | null;
  onTap: (id: string) => void;
};

export function HexBoard(p: Props) {
  const pos = new Map(CELLS.map((c) => [c.id, toPixel(c.q, c.r, SIZE)]));
  return (
    <svg className="board" viewBox="-92 -88 184 176" role="group" aria-label="Hexagonal ecosystem board, 19 cells">
      <defs>
        <radialGradient id="boardglow" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#fff7d6" stopOpacity="0.8" /><stop offset="100%" stopColor="#fff7d6" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="0" cy="0" r="86" fill="url(#boardglow)" />
      {CELLS.map((c) => {
        const { x, y } = pos.get(c.id)!;
        const t = p.terrain[c.id]!;
        const occ = p.cells[c.id];
        const target = p.targets.has(c.id);
        const cls = ['hex', target ? 'target' : '', p.pending === c.id ? 'pending' : '', p.inspect === c.id ? 'inspect' : ''].join(' ');
        const label = `${TERRAINS[t].name}${occ ? `, ${occ.species}` : ', empty'}${target ? ', valid placement' : ''}`;
        return (
          <g key={c.id} className={cls} onClick={() => p.onTap(c.id)} role="button" tabIndex={0} aria-label={label}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && p.onTap(c.id)}>
            <polygon points={corners(x, y, SIZE - 0.8)} fill={TERRAINS[t].color} className="tile" />
            <polygon points={corners(x, y, SIZE - 3.2)} fill="#fff" opacity="0.1" />
            <g transform={`translate(${x} ${y})`}><TerrainMarks t={t} /></g>
            {target && <polygon points={corners(x, y, SIZE - 1.6)} className="targetring" />}
          </g>
        );
      })}
      {p.links.map((l, i) => {
        const a = pos.get(l.provider)!, b = pos.get(l.receiver)!;
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="weblink" />;
      })}
      {CELLS.map((c) => {
        const occ = p.cells[c.id];
        if (!occ) return null;
        const { x, y } = pos.get(c.id)!;
        const an = p.analysis.get(c.id);
        const bad = an && !an.living;
        return (
          <g key={`o-${c.id}-${occ.species}`} className={`org${p.lastPlaced === c.id ? ' pop' : ''}${bad ? ' weak' : ''}`}
            transform={`translate(${x - 15} ${y - 17})`} style={{ pointerEvents: 'none' }}>
            <ellipse cx="15" cy="31" rx="11" ry="3" fill="#000" opacity="0.18" />
            <svg width="30" height="30" viewBox="0 0 64 64"><SpeciesArtInner id={occ.species} /></svg>
            {bad && <g transform="translate(20 -2)"><circle r="5.2" cx="5" cy="5" fill="#e5484d" stroke="#fff" strokeWidth="1" /><text x="5" y="8" textAnchor="middle" fontSize="8" fontWeight="800" fill="#fff">!</text></g>}
          </g>
        );
      })}
    </svg>
  );
}

// Inline the art group so it can be nested in the board SVG without a second <svg role="img">.
import type { SpeciesId } from '../shared/engine/types.ts';
function SpeciesArtInner({ id }: { id: SpeciesId }) {
  return <SpeciesArt id={id} size={64} />;
}
