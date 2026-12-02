import './index.css';

import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { showLoginPrompt } from '@devvit/web/client';
import type { LeaderboardView, RunView } from '../shared/api.ts';
import { EVENTS, PHASES, RESOURCE_CAP, TOTAL_TURNS } from '../shared/engine/config.ts';
import { CELLS } from '../shared/engine/hex.ts';
import { RES_NAME, previewPlacement } from '../shared/engine/explain.ts';
import { analyzeBoard, newGame, phaseIndexForTurn, replay, validatePlacement, type State } from '../shared/engine/sim.ts';
import { speciesOf } from '../shared/engine/species.ts';
import { RESOURCE_KEYS, type Move, type SpeciesId } from '../shared/engine/types.ts';
import { ResIcon, SpeciesArt } from './art.tsx';
import { HexBoard } from './HexBoard.tsx';
import { ApiFailure, fetchLeaderboard, fetchRun, postMove } from './net.ts';
import { HelpSheet, Leaderboard, PhaseReport, Results, Sheet, SpeciesGuideCard } from './panels.tsx';

const TOUR_KEY = 'ecogrid:tour:v1';

function fmtTime(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

function safeReplay(run: RunView, moves: Move[]): State {
  try {
    return replay(run.challenge, moves);
  } catch {
    return newGame(run.challenge);
  }
}

function App() {
  const [run, setRun] = useState<RunView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [local, setLocal] = useState<Move[]>([]);
  const [pick, setPick] = useState<SpeciesId | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [inspect, setInspect] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [report, setReport] = useState<number | null>(null);
  const [help, setHelp] = useState(false);
  const [board, setBoard] = useState<LeaderboardView | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [lastPlaced, setLastPlaced] = useState<string | null>(null);
  const [tour, setTour] = useState(() => {
    try {
      return !localStorage.getItem(TOUR_KEY);
    } catch {
      return false;
    }
  });
  const seen = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const say = (ok: boolean, text: string) => {
    setFlash({ ok, text });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setFlash(null), 4200);
  };

  const load = useCallback(async () => {
    try {
      const r = await fetchRun();
      setRun(r);
      setErr(null);
      if (seen.current === null) {
        const st = safeReplay(r, r.moves);
        seen.current = st.phaseResults.length;
        if (st.status !== 'playing') setShowResults(true);
      }
    } catch (e) {
      setErr(e instanceof ApiFailure ? e.message : 'Could not load today’s world.');
    }
  }, []);

  useEffect(() => {
    // Initial fetch resolves asynchronously; state is set in the promise callback.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const openBoard = async () => {
    setBoardOpen(true);
    try {
      setBoard(await fetchLeaderboard());
    } catch {
      setBoard({ dayId: run?.dayId ?? '', total: 0, rows: [], me: null });
    }
  };

  const moves = useMemo(() => (run ? (run.signedIn ? run.moves : local) : []), [run, local]);
  const state = useMemo(() => (run ? safeReplay(run, moves) : null), [run, moves]);
  const analysis = useMemo(() => (run && state ? analyzeBoard(run.challenge, state) : null), [run, state]);
  const analysisMap = useMemo(() => new Map((analysis?.cells ?? []).map((c) => [c.cell, c])), [analysis]);

  const offered = run && state && state.status === 'playing' ? run.challenge.drafts[state.turn] : undefined;
  const targets = useMemo(() => {
    const out = new Set<string>();
    if (!run || !state || !pick) return out;
    for (const c of CELLS) if (validatePlacement(run.challenge, state, { species: pick, cell: c.id }).ok) out.add(c.id);
    return out;
  }, [run, state, pick]);

  const preview = useMemo(
    () => (run && state && pick && pending ? previewPlacement(run.challenge, state, { species: pick, cell: pending }) : null),
    [run, state, pick, pending],
  );

  if (err && !run) {
    return (
      <div className="center"><p>{err}</p><button className="cta" onClick={() => void load()}>Try again</button></div>
    );
  }
  if (!run || !state || !analysis) {
    return <div className="center" role="status"><div className="spinner" /><p>Growing today’s world…</p></div>;
  }

  const ch = run.challenge;
  const turn = state.turn;
  const phaseIdx = phaseIndexForTurn(Math.min(TOTAL_TURNS, turn + 1));
  const phase = PHASES[phaseIdx]!;
  const event = EVENTS[ch.events[phaseIdx]!];
  const playing = state.status === 'playing';
  const needLogin = !run.signedIn && turn >= 1 && playing;

  const cardIssue = (s: SpeciesId): string | null => {
    for (const c of CELLS) if (validatePlacement(ch, state, { species: s, cell: c.id }).ok) return null;
    const hab = speciesOf(s).habitats;
    const empty = CELLS.filter((c) => !state.cells[c.id]);
    const onTerrain = empty.find((c) => hab.includes(ch.terrain[c.id]!));
    if (!onTerrain) return 'No open hex it can live on';
    const r = validatePlacement(ch, state, { species: s, cell: onTerrain.id });
    return r.ok ? null : r.message;
  };

  const choose = (s: SpeciesId) => {
    const issue = cardIssue(s);
    if (issue) {
      say(false, `${speciesOf(s).name}: ${issue}`);
      return;
    }
    setPick(pick === s ? null : s);
    setPending(null);
    setInspect(null);
    setDetails(false);
  };

  const tapCell = (id: string) => {
    if (!playing) {
      if (state.cells[id]) setInspect(id);
      return;
    }
    if (pick) {
      if (targets.has(id)) {
        setPending(id);
        setInspect(null);
      } else {
        const r = validatePlacement(ch, state, { species: pick, cell: id });
        say(false, r.ok ? 'That hex works.' : r.message);
      }
      return;
    }
    if (state.cells[id]) setInspect(id === inspect ? null : id);
    else say(false, 'Choose one of the three organisms below first.');
  };

  const commit = (newMoves: Move[], serverRun: RunView | null, cell: string) => {
    if (serverRun) setRun(serverRun);
    else setLocal(newMoves);
    const st = safeReplay(serverRun ?? run, newMoves);
    setLastPlaced(cell);
    setPick(null);
    setPending(null);
    setInspect(null);
    const prev = seen.current ?? 0;
    if (st.phaseResults.length > prev) {
      seen.current = st.phaseResults.length;
      setReport(st.phaseResults.length - 1);
    }
    if (st.status !== 'playing' && st.phaseResults.length <= prev) setShowResults(true);
    if (tour && st.turn >= 2) {
      setTour(false);
      try {
        localStorage.setItem(TOUR_KEY, '1');
      } catch {
        /* storage unavailable */
      }
    }
  };

  const place = async () => {
    if (!pick || !pending || busy) return;
    const move: Move = { species: pick, cell: pending };
    setBusy(true);
    try {
      if (run.signedIn) {
        const r = await postMove(turn + 1, move.species, move.cell);
        commit(r.moves, r, move.cell);
      } else {
        commit([...local, move], null, move.cell);
      }
    } catch (e) {
      say(false, e instanceof ApiFailure ? e.message : 'Could not plant that. Try again.');
      if (e instanceof ApiFailure && (e.code === 'turn_taken' || e.code === 'out_of_order')) void load();
    } finally {
      setBusy(false);
    }
  };

  const coach = !tour || !playing ? null
    : turn === 0 && !pick ? 'Step 1 · Choose one of the three organisms below.'
    : turn === 0 && pick && !pending ? 'Step 2 · Tap a glowing hex to place it.'
    : turn === 0 && pending ? 'Step 3 · Check the preview, then press Place.'
    : turn === 1 ? 'Nice! Gold lines are food-web links: neighbours that help each other. Watch your three resources, then survive 3 seasons.' : null;

  const inspected = inspect ? state.cells[inspect] : null;
  const closeReport = () => {
    const st = state;
    setReport(null);
    if (st.status !== 'playing') setShowResults(true);
  };

  return (
    <div className="app">
      <header className="top">
        <div>
          <div className="brand">ECO<i>GRID</i></div>
          <div className="sub">{run.dayId} · new world in {fmtTime(run.rolloverInMs)}</div>
        </div>
        <div className="top-actions">
          <button className="ghost sm" onClick={() => void openBoard()}>Ranks</button>
          <button className="ghost sm" onClick={() => setHelp(true)} aria-label="How to play">?</button>
        </div>
      </header>

      <section className="forecast" aria-label="Season forecast">
        <div className="seasons">
          {PHASES.map((p, i) => (
            <div key={p.id} className={`season${i === phaseIdx && playing ? ' now' : ''}${state.phaseResults[i]?.survived ? ' done' : ''}${state.phaseResults[i] && !state.phaseResults[i]!.survived ? ' lost' : ''}`}>
              <b>{p.name}</b><span>{EVENTS[ch.events[i]!].name}</span>
            </div>
          ))}
        </div>
        {playing && <p className="warn"><b>{phase.name}:</b> {event.warning}</p>}
      </section>

      <section className="resbar" aria-label="Ecosystem resources">
        {RESOURCE_KEYS.map((k) => {
          const d = preview?.ok && preview.net ? preview.resourcesAfter![k] - state.res[k] : 0;
          return (
            <div key={k} className={`res${state.res[k] <= 1 ? ' low' : ''}`} title={RES_NAME[k]}>
              <ResIcon k={k} /><b>{state.res[k]}</b><small>/{RESOURCE_CAP}</small>
              {pick && pending && preview?.ok && <em className={d >= 0 ? 'up' : 'down'}>{d >= 0 ? `+${d}` : d}</em>}
              <span className="rname">{RES_NAME[k]}</span>
            </div>
          );
        })}
        <div className="turnchip">Turn <b>{Math.min(TOTAL_TURNS, turn + (playing ? 1 : 0))}</b>/{TOTAL_TURNS}</div>
      </section>

      {flash && <div className={`flash ${flash.ok ? 'ok' : 'bad'}`} role="status">{flash.text}</div>}

      <main className="stage">
        {coach && (
          <div className="coach" role="note">
            {coach}
            {turn === 1 && <button className="x" aria-label="Dismiss tip" onClick={() => { setTour(false); try { localStorage.setItem(TOUR_KEY, '1'); } catch { /* ignore */ } }}>×</button>}
          </div>
        )}
        <HexBoard terrain={ch.terrain} cells={state.cells} analysis={analysisMap} links={analysis.links} targets={targets}
          pending={pending} inspect={inspect} lastPlaced={lastPlaced} onTap={tapCell} />
        {!playing && !showResults && <button className="cta floating" onClick={() => setShowResults(true)}>See results</button>}
      </main>

      <section className="tray">
        {needLogin && (
          <div className="login">
            <p><b>Log in to keep going.</b> Your first planting shows how it works; your full run, streak and leaderboard rank need a Reddit account.</p>
            <button className="cta" onClick={() => showLoginPrompt()}>Log in to Reddit</button>
          </div>
        )}
        {!needLogin && playing && offered && !inspected && (
          <>
            <div className="cards" role="list" aria-label="Choose one organism">
              {offered.map((id) => {
                const s = speciesOf(id);
                const issue = cardIssue(id);
                return (
                  <button key={id} role="listitem" className={`card${pick === id ? ' sel' : ''}${issue ? ' dim' : ''}${tour && turn === 0 && !pick ? ' hint' : ''}`}
                    onClick={() => choose(id)} aria-pressed={pick === id}>
                    <SpeciesArt id={id} size={52} />
                    <b>{s.name}</b>
                    <span className="rolechip">{s.role}</span>
                    <span className="cost">
                      {RESOURCE_KEYS.filter((k) => s.cost[k] > 0).map((k) => <span key={k}><ResIcon k={k} size={13} />{s.cost[k]}</span>)}
                    </span>
                    {issue && <small className="issue">{issue}</small>}
                  </button>
                );
              })}
            </div>
            {pick && (
              <div className="detail">
                <div className="detail-line">
                  <b>{speciesOf(pick).name}</b>
                  <button className="link" onClick={() => setDetails(true)}>Full guide</button>
                </div>
                <p className="muted">{speciesOf(pick).description}</p>
                {!pending && <p className="hintline">Tap a glowing hex on the board.</p>}
                {pending && preview?.ok && (
                  <div className="previewbox">
                    <div>{preview.thriving ? <span className="good">Thriving here</span> : <span className="bad">Will struggle here</span>}
                      {' · cost '}{RESOURCE_KEYS.filter((k) => preview.cost[k] > 0).map((k) => `${preview.cost[k]} ${RES_NAME[k]}`).join(', ') || 'free'}</div>
                    {preview.newLinks.map((t) => <div key={t} className="link-line">+ {t}</div>)}
                    {preview.notes.filter((n) => !/^Unfed|Starving/.test(n) || !preview.thriving).slice(0, 3).map((n) => <div key={n} className="muted">{n}</div>)}
                    {preview.warnings.map((w) => <div key={w} className="bad">⚠ {w}</div>)}
                  </div>
                )}
                <button className="cta" disabled={!pending || busy} onClick={() => void place()}>{busy ? 'Planting…' : pending ? 'Place here' : 'Choose a hex'}</button>
              </div>
            )}
          </>
        )}
        {inspected && (
          <div className="detail">
            <div className="detail-line"><b>{speciesOf(inspected.species).name}</b><button className="link" onClick={() => setInspect(null)}>Close</button></div>
            {analysisMap.get(inspect!)?.notes.map((n) => <div key={n} className="muted">{n}</div>)}
            <button className="link" onClick={() => setDetails(true)}>Full guide</button>
          </div>
        )}
        {!playing && showResults === false && !inspected && <p className="muted center-text">Tap an organism to see how it fared.</p>}
      </section>

      {details && (pick || inspected) && (
        <Sheet title="Species guide" onClose={() => setDetails(false)}><SpeciesGuideCard id={(inspected?.species ?? pick)!} /></Sheet>
      )}
      {help && <HelpSheet ch={ch} onClose={() => setHelp(false)} />}
      {boardOpen && <Leaderboard data={board} onClose={() => setBoardOpen(false)} />}
      {report !== null && state.phaseResults[report] && (
        <PhaseReport r={state.phaseResults[report]!} index={report} last={report === PHASES.length - 1} onClose={closeReport} />
      )}
      {showResults && report === null && run.result && (
        <div className="overlay scroll">
          <Results run={run} state={state} analysis={analysis} ch={ch} board={board}
            onBoard={() => void openBoard()} onClose={() => setShowResults(false)} />
        </div>
      )}
      {showResults && report === null && !run.result && !playing && (
        <div className="overlay scroll"><div className="results"><h1>Run complete (practice)</h1><p>Log in to save results and join the leaderboard.</p><button className="cta" onClick={() => showLoginPrompt()}>Log in</button></div></div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
