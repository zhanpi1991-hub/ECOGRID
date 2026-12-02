import './index.css';

import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { showLoginPrompt, showToast } from '@devvit/web/client';
import type { ClaimResult, GameState } from '../shared/api.ts';
import { MAX_STRIKES } from '../shared/api.ts';
import type { ClueView } from '../shared/puzzle.ts';
import { ApiFailure, buyClue, claimLink, claimSource, fetchState } from './net.ts';
import { Network } from './Network.tsx';

type Tab = 'clues' | 'community' | 'you';
type Flash = { kind: 'ok' | 'bad'; text: string } | null;

const ONBOARD_KEY = 'aftersignal:onboarded:v1';

const BADGES: Record<string, [string, string]> = {
  'first-contact': ['FIRST CONTACT', 'Verified the first link of the day'],
  closer: ['CLOSER', 'Verified the final link'],
  hunter: ['SOURCE HUNTER', 'Named the Source'],
  sharp: ['SHARP', '3+ links with zero strikes'],
  'streak-3': ['3-DAY STREAK', 'Contributed three days running'],
  'streak-7': ['7-DAY STREAK', 'A full week of signal'],
};

function fmt(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function shareText(s: GameState): string {
  const total = s.edgesTotal;
  const found = s.community.verifiedEdges;
  const bar = Array.from({ length: total }, (_, i) => (i < found ? '▰' : '▱')).join('');
  const lines = [
    `AFTERSIGNAL ${s.dayId}`,
    `Network ${bar} ${found}/${total}${s.complete ? ' · SIGNAL RECONSTRUCTED' : ''}`,
    `${s.me.edgesFound} link${s.me.edgesFound === 1 ? '' : 's'} verified by me${s.me.sourceSolved ? ' · named the Source' : ''} · ${s.me.points} pts`,
  ];
  if (s.me.streak > 0) lines.push(`Streak: ${s.me.streak} day${s.me.streak === 1 ? '' : 's'}`);
  lines.push('Every signal hides a story. Every player sees only a part.');
  return lines.join('\n');
}

function Onboarding({ onDone }: { onDone: () => void }) {
  const steps = [
    { h: 'A network is hiding.', p: 'Nine nodes, and only about a third of the possible pairs are really linked. Today’s signal is one hidden network and nobody has the whole picture.' },
    { h: 'You hold part of the truth.', p: 'Your dossier holds clues only you can see. Deduce which two nodes are linked, tap them, and verify. A wrong guess costs a strike and you only get three, so reason first. You can also trade a strike for extra intel.' },
    { h: 'Verified links help everyone.', p: 'Every link you confirm joins the shared board, and every player can use it. Find all the links, then name the Source: the node with the most links.' },
  ];
  const [i, setI] = useState(0);
  const s = steps[i]!;
  return (
    <div className="overlay" role="dialog" aria-label="How to play">
      <div className="brand mono">AFTER<i>SIGNAL</i></div>
      <h1>{s.h}</h1>
      <p>{s.p}</p>
      <div className="dots">{steps.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</div>
      <button className="btn" onClick={() => (i < steps.length - 1 ? setI(i + 1) : onDone())}>
        {i < steps.length - 1 ? 'NEXT' : 'START INVESTIGATING'}
      </button>
    </div>
  );
}

function ClueRow({ c, tag, onTap }: { c: ClueView; tag: 'mine' | 'pub' | 'leak'; onTap: () => void }) {
  const label = tag === 'mine' ? 'YOURS' : tag === 'pub' ? 'OPEN' : 'DECAYED';
  return (
    <div className="clue" onClick={onTap} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onTap()}>
      <span className={`tag mono ${tag}`}>{label}</span>
      <span>{c.text}</span>
    </div>
  );
}

function App() {
  const [s, setS] = useState<GameState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<number[]>([]);
  const [hl, setHl] = useState<number[]>([]);
  const [tab, setTab] = useState<Tab>('clues');
  const [flash, setFlash] = useState<Flash>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [onboard, setOnboard] = useState(() => {
    try {
      return !localStorage.getItem(ONBOARD_KEY);
    } catch {
      return false;
    }
  });
  const [showReveal, setShowReveal] = useState(false);
  const flashTimer = useRef<number | undefined>(undefined);
  const wasComplete = useRef(false);

  const receive = useCallback((st: GameState) => {
    setS(st);
    if (st.complete && !wasComplete.current && st.board.length > 0) setShowReveal(true);
    wasComplete.current = st.complete;
  }, []);

  const load = useCallback(async () => {
    try {
      receive(await fetchState());
      setErr(null);
    } catch (e) {
      setErr(e instanceof ApiFailure ? e.message : 'Could not load today’s signal.');
    }
  }, [receive]);

  useEffect(() => {
    // Initial fetch resolves asynchronously; state is set in the promise callback.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = window.setInterval(() => void load(), 20000); // light community refresh
    return () => window.clearInterval(t);
  }, [load]);

  const say = (kind: 'ok' | 'bad', text: string) => {
    setFlash({ kind, text });
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 3200);
  };

  const apply = (r: ClaimResult, onVerified: string, key?: string) => {
    receive(r.state);
    setSel([]);
    switch (r.result) {
      case 'verified':
        say('ok', `+${r.points} · ${onVerified}`);
        if (key) setFresh(key);
        break;
      case 'miss':
        say('bad', `Not a match. Strike ${r.state.me.strikes}/${MAX_STRIKES}.`);
        break;
      case 'known':
        say('ok', 'Already confirmed by the community. No penalty.');
        break;
      case 'repeat':
        say('bad', 'You already tried that one. No extra strike.');
        break;
      case 'bought':
        say('ok', 'Intel acquired: a new classified clue is in your dossier. (−1 strike)');
        break;
      case 'denied':
        say('bad', 'No intel available. You must keep at least one strike.');
        break;
      case 'locked':
        say('bad', 'Out of strikes. You can still read the board and share your result.');
        break;
    }
  };

  const run = async (fn: () => Promise<ClaimResult>, ok: string, key?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      apply(await fn(), ok, key);
    } catch (e) {
      say('bad', e instanceof ApiFailure ? e.message : 'Request failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const pick = (i: number) => setSel((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : cur.length >= 2 ? [cur[1]!, i] : [...cur, i]));

  const share = async () => {
    if (!s) return;
    const text = shareText(s);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Result copied. Paste it in the comments!');
    } catch {
      say('bad', 'Copy failed. Long-press to copy the result below.');
    }
  };

  const board = useMemo(() => s?.board ?? [], [s]);
  const pairKnown = useMemo(() => {
    if (sel.length !== 2) return false;
    const [a, b] = [Math.min(...sel), Math.max(...sel)];
    return board.some((e) => e.a === a && e.b === b);
  }, [sel, board]);

  if (err && !s) {
    return (
      <div className="center">
        <div>{err}</div>
        <button className="btn" onClick={() => void load()}>TRY AGAIN</button>
      </div>
    );
  }
  if (!s) {
    return (
      <div className="center" role="status">
        <div className="spinner" />
        <div className="mono">TUNING SIGNAL…</div>
      </div>
    );
  }

  const me = s.me;
  const locked = me.strikes >= MAX_STRIKES;
  const canAct = me.signedIn && !locked && !busy && !s.complete;
  const name = (i: number) => s.nodes[i] ?? '?';
  const sourceNode = s.reveal ? s.reveal.source : s.sourceKnown ? s.sourceKnown.node : null;

  let action;
  if (!me.signedIn) {
    action = (
      <div className="row">
        <div className="hint" style={{ flex: 2, alignSelf: 'center' }}>Log in to get your private dossier and add to the shared board.</div>
        <button className="btn" onClick={() => showLoginPrompt()}>LOG IN</button>
      </div>
    );
  } else if (s.complete) {
    action = <button className="btn gold" onClick={() => setShowReveal(true)}>VIEW THE REVEAL</button>;
  } else if (locked) {
    action = <div className="hint"><b>Out of strikes.</b> The board is still live. Come back tomorrow, or watch the community finish it.</div>;
  } else if (sel.length === 2) {
    action = (
      <div className="row">
        <button className="btn" disabled={!canAct || pairKnown} onClick={() => {
          const [a, b] = [Math.min(...sel), Math.max(...sel)] as [number, number];
          void run(() => claimLink(a, b), `${name(a)} — ${name(b)} confirmed`, `${a}-${b}`);
        }}>
          {pairKnown ? 'ALREADY ON THE BOARD' : `VERIFY ${name(sel[0]!)} — ${name(sel[1]!)}`}
        </button>
        <button className="btn ghosty" style={{ flex: '0 0 76px' }} onClick={() => setSel([])}>CLEAR</button>
      </div>
    );
  } else if (sel.length === 1 && !me.sourceSolved && !s.sourceKnown) {
    action = (
      <div className="row">
        <div className="hint" style={{ flex: 2, alignSelf: 'center' }}>Tap another node to propose a link, or…</div>
        <button className="btn gold" disabled={!canAct} onClick={() => void run(() => claimSource(sel[0]!), `${name(sel[0]!)} is the Source`)}>
          NAME SOURCE
        </button>
      </div>
    );
  } else if (sel.length === 1) {
    action = <div className="hint">Selected <b>{name(sel[0]!)}</b>. Tap a second node to propose a link.</div>;
  } else {
    action = (
      <div className="hint">
        Tap <b>two nodes</b> you believe are linked.
        {!s.sourceKnown && <> The <b>Source</b> has the most links of all.</>}
        {s.sourceKnown && <> <b>{name(s.sourceKnown.node)}</b> was named the Source by u/{s.sourceKnown.by}.</>}
      </div>
    );
  }

  return (
    <div className="app" style={{ position: 'relative' }}>
      <div className="top">
        <div>
          <div className="brand mono">AFTER<i>SIGNAL</i></div>
          <div className="sub mono">{s.dayId} · {s.theme.title.toUpperCase()} · NEW IN {fmt(s.rolloverInMs)}</div>
        </div>
        <div className="pips" aria-label={`${me.strikes} of ${MAX_STRIKES} strikes used`}>
          {Array.from({ length: MAX_STRIKES }, (_, i) => <span key={i} className={`pip${i < MAX_STRIKES - me.strikes ? ' on' : ''}`} />)}
        </div>
        <div className="pts mono">{me.points} PTS</div>
      </div>

      {flash && <div className={`toast ${flash.kind}`} role="status">{flash.text}</div>}

      <div className="stage">
        <Network nodes={s.nodes} board={board} source={sourceNode} selected={sel} highlight={hl} freshKey={fresh}
          reveal={s.reveal?.edges ?? null} onPick={pick} />
      </div>
      <div className="action">{action}</div>

      <div className="tabs" role="tablist">
        {(['clues', 'community', 'you'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab mono${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>
            {t === 'clues' ? 'DOSSIER' : t === 'community' ? `NETWORK ${s.community.progressPct}%` : 'YOU'}
          </button>
        ))}
      </div>

      <div className="panel">
        {tab === 'clues' && (
          <>
            <div className="sec mono">YOUR CLASSIFIED CLUES · ONLY YOU CAN SEE THESE</div>
            {me.dossier.length === 0 && <div className="empty">{me.signedIn ? 'No clues assigned.' : 'Log in to receive your dossier.'}</div>}
            {me.dossier.map((c) => <ClueRow key={c.id} c={c} tag="mine" onTap={() => setHl(c.nodes)} />)}
            {me.canBuyClue && !s.complete && (
              <button className="btn ghosty" style={{ width: '100%' }} disabled={busy} onClick={() => void run(() => buyClue(), '')}>
                TRADE 1 STRIKE FOR EXTRA INTEL
              </button>
            )}
            <div className="sec mono">OPEN INTEL · SHARED WITH EVERYONE</div>
            {s.publicClues.map((c) => <ClueRow key={c.id} c={c} tag="pub" onTap={() => setHl(c.nodes)} />)}
            {s.leakedClues.length > 0 && <div className="sec mono">DECAYED SIGNAL · LEAKED BY TIME, NOT BY PLAYERS</div>}
            {s.leakedClues.map((c) => <ClueRow key={c.id} c={c} tag="leak" onTap={() => setHl(c.nodes)} />)}
            {s.nextLeakInMs !== null && <div className="empty mono">Next classified clue decays open in {fmt(s.nextLeakInMs)}.</div>}
          </>
        )}
        {tab === 'community' && (
          <>
            <div className="sec mono">NETWORK RECONSTRUCTED · {s.community.verifiedEdges}/{s.edgesTotal} LINKS</div>
            <div className="bar" role="progressbar" aria-valuenow={s.community.progressPct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${s.community.progressPct}%` }} /></div>
            <div className="empty">
              {s.community.players === 0 ? 'Nobody has investigated yet. Be the first.' : `${s.community.players} investigator${s.community.players === 1 ? '' : 's'} · ${s.community.claims} claims made`}
            </div>
            <div className="sec mono">MILESTONES</div>
            {s.community.milestones.map((m) => (
              <div key={m.id} className={`ms${m.reached ? ' on' : ''}`}><span className="dot" />{m.label}</div>
            ))}
            <div className="sec mono">TOP CONTRIBUTORS TODAY</div>
            {s.leaderboard.length === 0 && <div className="empty">No verified discoveries yet.</div>}
            {s.leaderboard.map((r, i) => (
              <div key={r.name + i} className="lb"><span>{i + 1}. u/{r.name}</span><span className="mono" style={{ color: 'var(--gold)' }}>{r.points}</span></div>
            ))}
            {s.yesterday && (
              <>
                <div className="sec mono">YESTERDAY · {s.yesterday.dayId}</div>
                <div className="empty">
                  {s.yesterday.complete ? 'Signal reconstructed.' : `${s.yesterday.found}/${s.yesterday.total} links found.`} The Source was <b>{s.yesterday.sourceName}</b>. {s.yesterday.players} investigator{s.yesterday.players === 1 ? '' : 's'}.
                </div>
              </>
            )}
          </>
        )}
        {tab === 'you' && (
          <>
            <div className="stats">
              <div className="stat"><b>{me.streak}</b><span className="mono">STREAK</span></div>
              <div className="stat"><b>{me.bestStreak}</b><span className="mono">BEST</span></div>
              <div className="stat"><b>{me.daysPlayed}</b><span className="mono">DAYS</span></div>
              <div className="stat"><b>{me.edgesFound}</b><span className="mono">LINKS TODAY</span></div>
              <div className="stat"><b>{me.totalEdges}</b><span className="mono">LINKS EVER</span></div>
              <div className="stat"><b>{me.points}</b><span className="mono">/ {s.maxScore} PTS</span></div>
            </div>
            {me.badges.length > 0 && (
              <>
                <div className="sec mono">TODAY’S BADGES</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {me.badges.map((b) => <span key={b} className="tag mono mine" title={BADGES[b]?.[1]}>{BADGES[b]?.[0] ?? b}</span>)}
                </div>
              </>
            )}
            <div className="sec mono">DAILY RESULT</div>
            <pre className="clue" style={{ whiteSpace: 'pre-wrap', margin: 0, cursor: 'text' }}>{shareText(s)}</pre>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={() => void share()}>COPY RESULT</button>
              <button className="btn ghosty" onClick={() => setOnboard(true)}>HOW TO PLAY</button>
            </div>
          </>
        )}
      </div>

      {onboard && <Onboarding onDone={() => { setOnboard(false); try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* ignore */ } }} />}
      {showReveal && s.reveal && !onboard && (
        <div className="overlay reveal" role="dialog" aria-label="Signal reconstructed">
          <div className="brand mono">SIGNAL RECONSTRUCTED</div>
          <h1>{name(s.reveal.source)} was the Source.</h1>
          <p>{s.reveal.headline}</p>
          {s.reveal.closedBy && <p className="sub">The final link was confirmed by u/{s.reveal.closedBy}. First contact: u/{s.firstBy}.</p>}
          <div className="sec mono">HOW IT UNFOLDED</div>
          <div style={{ maxHeight: 96, overflowY: 'auto' }}>
            {s.reveal.timeline.map((e, i) => (
              <div key={i} className="sub">{i + 1}. {name(e.a)} — {name(e.b)} <span style={{ color: 'var(--muted)' }}>by u/{e.by}</span></div>
            ))}
          </div>
          <div>
            {s.reveal.contributors.map((r, i) => (
              <div key={r.name + i} className="lb"><span>{i + 1}. u/{r.name}</span><span className="mono" style={{ color: 'var(--gold)' }}>{r.points}</span></div>
            ))}
          </div>
          <p className="sub">You verified {me.edgesFound} of {s.edgesTotal} links today.{me.streak > 1 ? ` ${me.streak}-day streak.` : ''}</p>
          <div className="row">
            <button className="btn gold" onClick={() => void share()}>SHARE RESULT</button>
            <button className="btn ghosty" onClick={() => setShowReveal(false)}>BACK TO NETWORK</button>
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
