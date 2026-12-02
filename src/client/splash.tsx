import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import type { LeaderboardView, RunView } from '../shared/api.ts';
import { EVENTS } from '../shared/engine/config.ts';
import { fetchLeaderboard, fetchRun } from './net.ts';
import { SpeciesArt } from './art.tsx';

export function Splash() {
  const [run, setRun] = useState<RunView | null>(null);
  const [lb, setLb] = useState<LeaderboardView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchRun().then(setRun).catch(() => setFailed(true));
    fetchLeaderboard().then(setLb).catch(() => undefined);
  }, []);

  const label = !run ? 'PLAY' : run.status === 'playing' ? (run.moves.length > 0 ? 'CONTINUE' : 'PLAY') : 'VIEW RESULT';
  return (
    <div className="splash">
      <div className="minihex" aria-hidden="true" style={{ display: 'flex', gap: 2 }}>
        <SpeciesArt id="sunberry" size={44} /><SpeciesArt id="emberfox" size={44} /><SpeciesArt id="glowcap" size={44} />
      </div>
      <div>
        <h1>ECO<i>GRID</i></h1>
        <div className="tag">Survive the seasons. Build a world worth saving.</div>
      </div>
      <div className="q">
        {run
          ? `Today’s forecast: ${run.challenge.events.slice(1).map((e) => EVENTS[e].name).join(' then ')}. Place 8 organisms on 19 hexes and keep your ecosystem alive.`
          : failed ? 'Today’s world is out of reach. Open the game to retry.' : 'Growing today’s world…'}
      </div>
      <div className="meta"><span>{lb ? `${lb.total} finished today` : ' '}</span><span>{run && run.status !== 'playing' && run.rank ? `You: #${run.rank.position}` : ''}</span></div>
      <button className="cta" onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}>{label}</button>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
