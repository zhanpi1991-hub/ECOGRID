import { useState, type ReactNode } from 'react';
import { showToast } from '@devvit/web/client';
import type { LeaderboardView, RunView } from '../shared/api.ts';
import { EVENTS, PHASES, TERRAINS } from '../shared/engine/config.ts';
import { RES_NAME, describeSpecies, RESOURCE_HELP } from '../shared/engine/explain.ts';
import type { PhaseResult, State, TickAnalysis } from '../shared/engine/sim.ts';
import { RESOURCE_KEYS, type Challenge, type SpeciesId } from '../shared/engine/types.ts';
import { speciesOf } from '../shared/engine/species.ts';
import { ResIcon, SpeciesArt } from './art.tsx';

export function Meter({ label, value, max, hint }: { label: string; value: number; max: number; hint?: string }) {
  return (
    <div className="meter" title={hint}>
      <div className="meter-top"><span>{label}</span><b>{value}<small>/{max}</small></b></div>
      <div className="bar"><i style={{ width: `${Math.round((100 * value) / max)}%` }} /></div>
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-wrap" role="dialog" aria-label={title}>
      <div className="sheet">
        <div className="sheet-head"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="Close">×</button></div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function SpeciesGuideCard({ id }: { id: SpeciesId }) {
  const g = describeSpecies(id);
  return (
    <div className="guide">
      <div className="guide-head">
        <SpeciesArt id={id} size={64} />
        <div><h3>{g.name}</h3><span className="role">{g.role}</span></div>
      </div>
      <p>{g.description}</p>
      <dl>
        <dt>Cost</dt><dd>{g.cost.join(', ') || 'Free'}</dd>
        <dt>Each turn</dt><dd>{[...g.produces, ...g.upkeep].join(', ') || 'No direct output'}</dd>
        {g.needs && <><dt>Needs</dt><dd>{g.needs} next to it</dd></>}
        <dt>Lives on</dt><dd>{g.habitats.join(', ')} <em>(thrives on {g.preferred.join(', ')})</em></dd>
        {g.maturity && <><dt>Growth</dt><dd>{g.maturity}</dd></>}
        {g.regulates && <><dt>Role</dt><dd>{g.regulates}</dd></>}
        {g.supports.length > 0 && <><dt>Helps</dt><dd>{g.supports.map((t) => <div key={t}>{t}</div>)}</dd></>}
        {g.supportedBy.length > 0 && <><dt>Helped by</dt><dd>{g.supportedBy.map((t) => <div key={t}>{t}</div>)}</dd></>}
        {g.resilience.length > 0 && <><dt>Hardy against</dt><dd>{g.resilience.map((r) => `${r.key} ${'●'.repeat(r.level)}`).join('  ')}</dd></>}
        {g.notes.length > 0 && <><dt>Rules</dt><dd>{g.notes.map((t) => <div key={t}>{t}</div>)}</dd></>}
      </dl>
    </div>
  );
}

export function HelpSheet({ onClose, ch }: { onClose: () => void; ch: Challenge }) {
  return (
    <Sheet title="How to play" onClose={onClose}>
      <ol className="steps">
        <li><b>Choose</b> one of three organisms each turn. The other two are gone.</li>
        <li><b>Place</b> it on a hex it can live on. Glowing hexes are valid.</li>
        <li><b>Connect</b> neighbours: gold lines are food-web links that boost each other.</li>
        <li><b>Manage</b> Water, Nutrients and Energy. If one hits 0, organisms that need it starve.</li>
        <li><b>Survive</b> three seasons. Each season ends with a health check against its announced event.</li>
      </ol>
      <h3>Today’s forecast</h3>
      {PHASES.map((p, i) => (
        <div className="forecast-row" key={p.id}><b>{p.name}</b> · {p.turns} placements<br /><span>{EVENTS[ch.events[i]!].name}: {EVENTS[ch.events[i]!].warning}</span><br /><small>Needs health {p.threshold}+ and {p.minLiving}+ thriving organisms.</small></div>
      ))}
      <h3>Resources</h3>
      {RESOURCE_KEYS.map((k) => <p key={k} className="res-help"><ResIcon k={k} /> <b>{RES_NAME[k]}</b> {RESOURCE_HELP[k]}</p>)}
      <h3>Terrain</h3>
      {Object.values(TERRAINS).map((t) => <p key={t.id} className="res-help"><i className="swatch" style={{ background: t.color }} /> <b>{t.name}</b> {t.description}</p>)}
    </Sheet>
  );
}

export function PhaseReport({ r, index, onClose, last }: { r: PhaseResult; index: number; onClose: () => void; last: boolean }) {
  const ev = EVENTS[r.event];
  const h = r.health;
  const rows: [string, number, string][] = [
    ['Resources', h.resources, 'Lowest of Water, Nutrients and Energy'],
    ['Population', h.population, `${h.living} of ${h.targets.living} target organisms thriving`],
    ['Food web', h.foodWeb, `${h.links} of ${h.targets.links} target links`],
    ['Resilience', h.resilience, `${h.resilienceSum} of ${h.targets.resilience} against ${ev.stressKey ?? 'nothing'}`],
    ['Biodiversity', h.biodiversity, `${h.species} of ${h.targets.species} target species`],
  ];
  return (
    <div className="overlay" role="dialog" aria-label={`${PHASES[index]!.name} report`}>
      <div className={`report ${r.survived ? 'ok' : 'bad'}`}>
        <div className="eyebrow">{PHASES[index]!.name.toUpperCase()} · {ev.name.toUpperCase()}</div>
        <h2>{r.survived ? (last ? 'Your world survived the winter!' : `${PHASES[index]!.name} survived`) : 'The ecosystem collapsed'}</h2>
        <p className="muted">
          {Object.values(r.hit).some((v) => v !== 0)
            ? `The event hit: ${RESOURCE_KEYS.filter((k) => r.hit[k] !== 0).map((k) => `${r.hit[k]} ${RES_NAME[k]}`).join(', ')}${r.mitigation > 0 ? ` (Silvergrass softened it by ${r.mitigation})` : ''}.`
            : 'No lasting damage from this season.'}
        </p>
        <div className="healthbig"><b>{h.total}</b><small>/100 health · needed {r.threshold}</small></div>
        {rows.map(([n, v, hint]) => <Meter key={n} label={n} value={v} max={20} hint={hint} />)}
        <ul className="reasons">{rows.map(([n, v, hint]) => <li key={n} className={v >= 16 ? 'good' : v <= 8 ? 'weak' : ''}>{n}: {hint}</li>)}</ul>
        {r.reasons.map((x) => <p key={x} className="bad-line">{x}</p>)}
        <button className="cta" onClick={onClose}>{r.survived && !last ? `Continue` : 'See results'}</button>
      </div>
    </div>
  );
}

export function buildShare(run: RunView, state: State): string {
  const r = run.result;
  if (!r) return '';
  const marks = PHASES.map((p, i) => `${p.name} ${state.phaseResults[i]?.survived ? '✓' : state.phaseResults[i] ? '✗' : '–'}`).join('  ');
  const ids = Object.values(state.cells).map((c) => speciesOf(c.species).name);
  return [
    `ECOGRID ${run.dayId}`,
    marks,
    `Health ${r.finalHealth} · Biodiversity ${r.biodiversity} · Links ${r.links}`,
    run.rank ? `Rank #${run.rank.position} of ${run.rank.total}` : '',
    `Species: ${[...new Set(ids)].slice(0, 6).join(', ')}`,
    'Survive the seasons. Build a world worth saving.',
  ].filter(Boolean).join('\n');
}

export function Results(p: {
  run: RunView; state: State; analysis: TickAnalysis; ch: Challenge; board: LeaderboardView | null; onBoard: () => void; onClose: () => void;
}) {
  const { run, state, analysis, ch } = p;
  const [fallback, setFallback] = useState(false);
  const text = buildShare(run, state);
  const r = run.result!;
  const last = state.phaseResults[state.phaseResults.length - 1];
  const b = r.breakdown;
  const contrib = analysis.cells
    .map((c) => ({ c, v: c.production.water + c.production.nutrients + c.production.energy, links: analysis.links.filter((l) => l.provider === c.cell || l.receiver === c.cell).length }))
    .sort((x, y) => y.v + y.links - (x.v + x.links));
  const weak = last ? ([['Resources', last.health.resources], ['Population', last.health.population], ['Food web', last.health.foodWeb], ['Resilience', last.health.resilience], ['Biodiversity', last.health.biodiversity]] as [string, number][]).filter(([, v]) => v < 14) : [];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Result copied. Paste it in the comments!');
    } catch {
      setFallback(true);
    }
  };
  return (
    <div className="results">
      <div className="eyebrow">{run.dayId} · DAILY RESULT</div>
      <h1>{r.phasesSurvived === 3 ? 'Your world thrives.' : r.phasesSurvived === 0 ? 'It never took root.' : `It fell during ${PHASES[r.phasesSurvived]!.name}.`}</h1>
      <div className="phase-chips">{PHASES.map((ph, i) => <span key={ph.id} className={`chip ${state.phaseResults[i]?.survived ? 'ok' : state.phaseResults[i] ? 'bad' : ''}`}>{ph.name}</span>)}</div>
      {run.rank && <p className="rank">Rank <b>#{run.rank.position}</b> of {run.rank.total} today</p>}
      <div className="stats3">
        <div><b>{r.finalHealth}</b><span>Health</span></div><div><b>{r.biodiversity}</b><span>Biodiversity</span></div><div><b>{r.links}</b><span>Food-web links</span></div>
      </div>
      <h3>How your score was made</h3>
      <p className="muted">Ranked by seasons survived, then final health (0–100: five parts of 20), then biodiversity, then links.</p>
      {b && (
        <>
          <Meter label="Resources" value={b.resources} max={20} /><Meter label="Population" value={b.population} max={20} />
          <Meter label="Food web" value={b.foodWeb} max={20} /><Meter label="Resilience" value={b.resilience} max={20} /><Meter label="Biodiversity" value={b.biodiversity} max={20} />
        </>
      )}
      {weak.length > 0 && <p className="bad-line">Weak spots: {weak.map(([n]) => n).join(', ')}.</p>}
      <h3>Who carried your ecosystem</h3>
      <div className="contrib">
        {contrib.slice(0, 4).map(({ c, v, links }) => (
          <div key={c.cell} className="contrib-row"><SpeciesArt id={c.species} size={34} /><span><b>{speciesOf(c.species).name}</b><small>{c.living ? `${v > 0 ? `+${v} resources/turn` : 'support role'}, ${links} link${links === 1 ? '' : 's'}` : 'struggling'}</small></span></div>
        ))}
      </div>
      {ch.objectives.length > 0 && (
        <>
          <h3>Daily objectives</h3>
          <ul className="objs">{ch.objectives.map((o, i) => <li key={o.id} className={run.objectives[i] ? 'done' : ''}>{run.objectives[i] ? '✓' : '○'} {o.text}</li>)}</ul>
        </>
      )}
      <div className="stats3 small">
        <div><b>{run.stats.streak}</b><span>Day streak</span></div><div><b>{run.stats.wins}</b><span>Wins</span></div><div><b>{run.stats.played}</b><span>Days played</span></div>
      </div>
      <div className="actions"><button className="cta" onClick={() => void copy()}>Share result</button><button className="ghost" onClick={p.onBoard}>Leaderboard</button></div>
      {fallback && <textarea className="sharebox" readOnly value={text} rows={6} onFocus={(e) => e.currentTarget.select()} aria-label="Result text to copy" />}
      <p className="muted">A new world grows at 00:00 UTC.</p>
      <button className="ghost" onClick={p.onClose}>Review my ecosystem</button>
    </div>
  );
}

export function Leaderboard({ data, onClose }: { data: LeaderboardView | null; onClose: () => void }) {
  return (
    <Sheet title="Today’s leaderboard" onClose={onClose}>
      {!data && <p className="muted">Loading…</p>}
      {data && data.rows.length === 0 && <p className="muted">No finished ecosystems yet. Be the first to complete today’s run.</p>}
      {data && data.rows.length > 0 && (
        <table className="lb">
          <thead><tr><th>#</th><th>Player</th><th>Seasons</th><th>Health</th><th>Bio</th><th>Links</th></tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.rank} className={r.mine ? 'me' : ''}><td>{r.rank}</td><td>u/{r.name}</td><td>{r.phasesSurvived}/3</td><td>{r.finalHealth}</td><td>{r.biodiversity}</td><td>{r.links}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {data?.me && !data.rows.some((r) => r.mine) && <p className="muted">You: #{data.me.rank} · {data.me.phasesSurvived}/3 seasons · health {data.me.finalHealth}</p>}
      {data && <p className="muted">{data.total} finished run{data.total === 1 ? '' : 's'} today. Real players only.</p>}
    </Sheet>
  );
}
