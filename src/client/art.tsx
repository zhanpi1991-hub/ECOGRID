// Original SVG illustrations for the 12 species and the three resources (no third-party assets).
import type { ReactNode } from 'react';
import { speciesOf } from '../shared/engine/species.ts';
import type { ResourceKey, SpeciesId } from '../shared/engine/types.ts';

const Petals = ({ a, b }: { a: string; b: string }) => (
  <g>
    <rect x="30" y="34" width="4" height="22" rx="2" fill="#4f9d3a" />
    {[0, 60, 120, 180, 240, 300].map((r) => (
      <ellipse key={r} cx="32" cy="18" rx="7" ry="11" fill={a} transform={`rotate(${r} 32 30)`} />
    ))}
    <circle cx="32" cy="30" r="6" fill={b} />
  </g>
);

function art(id: SpeciesId): ReactNode {
  const { primary: a, secondary: b } = speciesOf(id).art;
  switch (id) {
    case 'moonflower':
      return <Petals a={a} b={b} />;
    case 'sunberry':
      return (
        <g>
          <circle cx="22" cy="38" r="14" fill={b} /><circle cx="40" cy="36" r="15" fill="#5fb347" /><circle cx="31" cy="26" r="13" fill="#46913a" />
          {[[20, 36], [31, 24], [42, 34], [28, 42], [38, 44]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4.2" fill={a} stroke="#fff" strokeWidth="1" />)}
        </g>
      );
    case 'silvergrass':
      return (
        <g fill="none" strokeLinecap="round" strokeWidth="4">
          <path d="M32 56 C30 40 22 28 16 14" stroke={a} /><path d="M32 56 C32 38 32 24 32 8" stroke={b} />
          <path d="M32 56 C34 40 42 28 48 14" stroke={a} /><path d="M32 56 C24 44 14 40 8 30" stroke={b} /><path d="M32 56 C40 44 50 40 56 30" stroke={b} />
        </g>
      );
    case 'oak':
      return (
        <g>
          <rect x="28" y="36" width="8" height="22" rx="3" fill={b} />
          <circle cx="20" cy="30" r="13" fill="#3b9a58" /><circle cx="44" cy="30" r="13" fill="#3b9a58" /><circle cx="32" cy="18" r="15" fill={a} />
          <circle cx="32" cy="32" r="12" fill="#2f8449" />
        </g>
      );
    case 'glowwing':
      return (
        <g>
          <ellipse cx="20" cy="26" rx="15" ry="11" fill={a} transform="rotate(-20 20 26)" /><ellipse cx="44" cy="26" rx="15" ry="11" fill={a} transform="rotate(20 44 26)" />
          <ellipse cx="22" cy="40" rx="10" ry="8" fill={b} transform="rotate(20 22 40)" /><ellipse cx="42" cy="40" rx="10" ry="8" fill={b} transform="rotate(-20 42 40)" />
          <ellipse cx="32" cy="33" rx="4" ry="13" fill="#5b4a2e" />
        </g>
      );
    case 'dewbee':
      return (
        <g>
          <ellipse cx="22" cy="22" rx="11" ry="7" fill={a} opacity="0.55" transform="rotate(-25 22 22)" /><ellipse cx="42" cy="22" rx="11" ry="7" fill={a} opacity="0.55" transform="rotate(25 42 22)" />
          <ellipse cx="32" cy="36" rx="13" ry="15" fill={b} />
          <rect x="19" y="32" width="26" height="4" fill="#4a3b1e" /><rect x="20" y="41" width="24" height="4" fill="#4a3b1e" />
          <circle cx="27" cy="26" r="2" fill="#222" /><circle cx="37" cy="26" r="2" fill="#222" />
        </g>
      );
    case 'mossrabbit':
      return (
        <g>
          <ellipse cx="24" cy="14" rx="5" ry="13" fill={a} /><ellipse cx="40" cy="14" rx="5" ry="13" fill={a} />
          <ellipse cx="32" cy="42" rx="20" ry="16" fill={a} /><circle cx="32" cy="34" r="14" fill={a} />
          <circle cx="26" cy="33" r="2.4" fill="#222" /><circle cx="38" cy="33" r="2.4" fill="#222" />
          <ellipse cx="32" cy="39" rx="4" ry="3" fill={b} /><circle cx="49" cy="46" r="5" fill={b} />
        </g>
      );
    case 'ferndeer':
      return (
        <g>
          <path d="M22 22 C14 14 14 8 10 4 M22 22 C20 14 22 10 26 6 M42 22 C50 14 50 8 54 4 M42 22 C44 14 42 10 38 6" fill="none" stroke={b} strokeWidth="3.5" strokeLinecap="round" />
          <ellipse cx="32" cy="38" rx="15" ry="19" fill={a} />
          <ellipse cx="32" cy="50" rx="8" ry="6" fill="#f6e3c4" />
          <circle cx="25" cy="34" r="2.4" fill="#222" /><circle cx="39" cy="34" r="2.4" fill="#222" /><circle cx="32" cy="48" r="2.4" fill="#4a2c18" />
        </g>
      );
    case 'emberfox':
      return (
        <g>
          <path d="M10 8 L26 22 L14 34 Z" fill={a} /><path d="M54 8 L38 22 L50 34 Z" fill={a} />
          <path d="M8 30 C8 18 20 14 32 14 C44 14 56 18 56 30 C56 46 44 58 32 58 C20 58 8 46 8 30 Z" fill={a} />
          <path d="M20 42 C26 38 38 38 44 42 C40 52 36 56 32 56 C28 56 24 52 20 42 Z" fill={b} />
          <circle cx="23" cy="32" r="2.6" fill="#222" /><circle cx="41" cy="32" r="2.6" fill="#222" /><circle cx="32" cy="46" r="3" fill="#2a1a12" />
        </g>
      );
    case 'moonowl':
      return (
        <g>
          <ellipse cx="32" cy="36" rx="20" ry="22" fill={a} />
          <path d="M16 14 L24 22 L14 26 Z M48 14 L40 22 L50 26 Z" fill={a} />
          <circle cx="23" cy="30" r="9" fill={b} /><circle cx="41" cy="30" r="9" fill={b} />
          <circle cx="23" cy="30" r="4" fill="#222" /><circle cx="41" cy="30" r="4" fill="#222" />
          <path d="M28 38 L32 46 L36 38 Z" fill="#e9a23b" />
        </g>
      );
    case 'glowcap':
      return (
        <g>
          <rect x="26" y="34" width="12" height="22" rx="5" fill="#e6f6ee" />
          <path d="M6 38 C6 18 18 8 32 8 C46 8 58 18 58 38 Z" fill={a} />
          <circle cx="20" cy="26" r="4" fill="#fff" opacity="0.8" /><circle cx="36" cy="20" r="3.4" fill="#fff" opacity="0.8" /><circle cx="46" cy="30" r="3" fill="#fff" opacity="0.8" />
        </g>
      );
    case 'rootkeeper':
      return (
        <g fill="none" strokeLinecap="round" strokeWidth="5">
          <path d="M32 22 C30 34 22 40 14 54" stroke={a} /><path d="M32 22 C32 36 32 46 32 58" stroke={a} /><path d="M32 22 C34 34 42 40 50 54" stroke={a} />
          <path d="M22 44 C16 44 10 40 8 36" stroke={b} strokeWidth="3.5" /><path d="M42 44 C48 44 54 40 56 36" stroke={b} strokeWidth="3.5" />
          <circle cx="32" cy="16" r="12" fill={b} stroke="none" />
          <circle cx="27" cy="15" r="2" fill="#3b2b17" stroke="none" /><circle cx="37" cy="15" r="2" fill="#3b2b17" stroke="none" />
        </g>
      );
  }
}

export function SpeciesArt({ id, size = 56, title }: { id: SpeciesId; size?: number; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label={title ?? speciesOf(id).name}>
      {art(id)}
    </svg>
  );
}

export function ResIcon({ k, size = 18 }: { k: ResourceKey; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true } as const;
  if (k === 'water') return <svg {...common}><path d="M12 2 C8 8 5 11 5 15 a7 7 0 0 0 14 0 C19 11 16 8 12 2 Z" fill="#3aa6e8" /><path d="M9 15 a3 3 0 0 0 3 3" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" /></svg>;
  if (k === 'nutrients') return <svg {...common}><path d="M4 18 C4 9 10 4 20 4 C20 14 15 20 6 20 Z" fill="#7bbf3f" /><path d="M5 19 C9 14 12 11 17 8" stroke="#2f6f2a" strokeWidth="1.6" fill="none" strokeLinecap="round" /></svg>;
  return <svg {...common}><path d="M13 2 L5 13 h6 l-1 9 8-12 h-6 Z" fill="#f2b21a" /></svg>;
}

export function TerrainMarks({ t }: { t: string }) {
  const c = { fill: 'none', strokeWidth: 1.2, strokeLinecap: 'round' as const, opacity: 0.45 };
  if (t === 'MEADOW') return <g stroke="#4c8a2b" {...c}><path d="M-9 8 l1 -5 M-6 9 l0 -6 M7 8 l1 -5 M10 7 l1 -4" /></g>;
  if (t === 'FOREST') return <g fill="#1f6b3d" opacity="0.4"><path d="M-10 9 l3 -7 l3 7 Z M7 9 l3 -7 l3 7 Z" /></g>;
  if (t === 'WETLAND') return <g stroke="#1b7f95" {...c}><path d="M-11 8 q2 -3 4 0 t4 0 M5 9 q2 -3 4 0 t4 0" /></g>;
  if (t === 'ROCKY') return <g fill="#6f6259" opacity="0.4"><ellipse cx="-9" cy="8" rx="3" ry="2" /><ellipse cx="9" cy="9" rx="3.4" ry="2.2" /></g>;
  return <g fill="#ffe9ff" opacity="0.9"><path d="M-10 -2 l1 3 l3 1 l-3 1 l-1 3 l-1 -3 l-3 -1 l3 -1 Z M9 7 l.8 2.2 l2.2 .8 l-2.2 .8 l-.8 2.2 l-.8 -2.2 l-2.2 -.8 l2.2 -.8 Z" /></g>;
}
