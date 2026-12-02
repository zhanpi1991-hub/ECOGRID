import type { BoardEdge } from '../shared/api.ts';

type Props = {
  nodes: string[];
  board: BoardEdge[];
  source: number | null;
  selected: number[];
  highlight: number[];
  freshKey: string | null;
  reveal: [number, number][] | null;
  onPick: (i: number) => void;
};

export function position(i: number, n: number): { x: number; y: number } {
  const ang = (-90 + (360 / n) * i) * (Math.PI / 180);
  return { x: 50 + 36 * Math.cos(ang), y: 50 + 38 * Math.sin(ang) };
}

export function Network(p: Props) {
  const n = p.nodes.length;
  const pos = p.nodes.map((_, i) => position(i, n));
  const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const known = new Set(p.board.map((e) => key(e.a, e.b)));
  const ghosts: [number, number][] = [];
  if (p.reveal) for (const [a, b] of p.reveal) if (!known.has(key(a, b))) ghosts.push([a, b]);

  return (
    <svg viewBox="0 0 100 100" role="img" aria-label="Network of nine nodes">
      <defs>
        <radialGradient id="halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#4da3ff" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#4da3ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="46" fill="url(#halo)" />
      {ghosts.map(([a, b]) => (
        <line key={`g${a}-${b}`} className="ghost" x1={pos[a]!.x} y1={pos[a]!.y} x2={pos[b]!.x} y2={pos[b]!.y} />
      ))}
      {p.board.map((e) => {
        const k = key(e.a, e.b);
        return (
          <g key={k}>
            <line className={`edge${p.freshKey === k ? ' fresh' : ''}`} x1={pos[e.a]!.x} y1={pos[e.a]!.y} x2={pos[e.b]!.x} y2={pos[e.b]!.y} />
            <line className="flow" x1={pos[e.a]!.x} y1={pos[e.a]!.y} x2={pos[e.b]!.x} y2={pos[e.b]!.y} />
          </g>
        );
      })}
      {p.nodes.map((name, i) => {
        const { x, y } = pos[i]!;
        const cls = ['nodeg'];
        if (p.selected.includes(i)) cls.push('sel');
        if (p.highlight.includes(i)) cls.push('hl');
        if (p.source === i) cls.push('src');
        return (
          <g
            key={name}
            className={cls.join(' ')}
            role="button"
            tabIndex={0}
            aria-label={`Node ${name}${p.source === i ? ', the Source' : ''}`}
            aria-pressed={p.selected.includes(i)}
            onClick={() => p.onPick(i)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && p.onPick(i)}
          >
            {p.source === i && <circle className="ring" cx={x} cy={y} r="7.4" />}
            <circle cx={x} cy={y} r="9" fill="transparent" />
            <circle className="core" cx={x} cy={y} r="5.4" />
            <text x={x} y={y + 1.1}>{name.slice(0, 2)}</text>
            <text x={x} y={y + (y > 50 ? 10.6 : -7.6)} style={{ fontSize: '2.7px', fill: '#9fb2da' }}>{name}</text>
          </g>
        );
      })}
    </svg>
  );
}
