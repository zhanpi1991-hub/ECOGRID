import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import type { GameState } from '../shared/api.ts';
import { fetchState } from './net.ts';

function Splash() {
  const [s, setS] = useState<GameState | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchState(true).then(setS).catch(() => setFailed(true));
  }, []);

  const pct = s?.community.progressPct ?? 0;
  return (
    <div className="splash">
      <div>
        <h1 className="mono">AFTER<i>SIGNAL</i></h1>
        <div className="tag">Every signal hides a story. Every player sees only a part.</div>
      </div>
      <div className="q">
        {s
          ? `${s.theme.title}: nine nodes, ${s.edgesTotal} hidden links, one Source. Your dossier holds clues no one else has.`
          : failed
            ? 'Today’s signal is out of range. Open the game to retry.'
            : 'Tuning today’s signal…'}
      </div>
      {s && (
        <>
          <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
          <div className="meta mono">
            <span>{s.community.verifiedEdges}/{s.edgesTotal} LINKS FOUND</span>
            <span>{s.community.players} INVESTIGATOR{s.community.players === 1 ? '' : 'S'}</span>
          </div>
        </>
      )}
      <button className="btn play mono" onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}>
        PLAY
      </button>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
