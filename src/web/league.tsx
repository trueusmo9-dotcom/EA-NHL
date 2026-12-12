// League screens: the settings sliders (cap growth and randomness, injuries, AI trading) and
// the player market rankings (rating + last two seasons' value + fame).

import { useMemo, useState } from "react";
import { applyTuning, capFor, contractYear, drawCap, overall, Rng, type LeagueSettings, type Player } from "../engine/index.js";
import type { Ctx } from "./App";
import { seasonLabel } from "./App";
import { Seg } from "./stats";
import { PLink, Rating, SortTable, type Col } from "./views";

const money = (m: number) => `$${m.toFixed(2)}M`;

type NumKey = Exclude<keyof LeagueSettings, "simLeagues">;
interface Slider { key: NumKey; label: string; min: number; max: number; step: number; fmt: (v: number) => string; help: string }

const SLIDERS: Slider[] = [
  { key: "capGrowth", label: "Average cap growth", min: 0, max: 12, step: 0.5, fmt: (v) => `${v.toFixed(1)}% a year`, help: "Where the cap heads on average once the real 2026-27 and 2027-28 figures run out." },
  {
    key: "capVolatility", label: "Cap randomness", min: 0, max: 100, step: 1,
    fmt: (v) => (v < 10 ? `${v} · steady` : v < 40 ? `${v} · mild` : v < 70 ? `${v} · swingy` : `${v} · wild`),
    help: "0 keeps every year close to the average. At 100 a year can jump 20%+ or, rarely, drop.",
  },
  { key: "injuryRate", label: "Injury frequency", min: 0, max: 2.5, step: 0.1, fmt: (v) => (v === 0 ? "Off" : `${v.toFixed(1)}×`), help: "1.0 is NHL-like." },
  { key: "aiTradeRate", label: "AI-to-AI trades", min: 0, max: 3, step: 0.1, fmt: (v) => (v === 0 ? "Off" : `${v.toFixed(1)}×`), help: "1.0 is about one deal a week in season (none after the deadline) and two a week in the summer." },
  { key: "aiOfferRate", label: "Offers sent to you", min: 0, max: 3, step: 0.1, fmt: (v) => (v === 0 ? "Off" : `${v.toFixed(1)}×`), help: "1.0 is a couple of calls a week in season." },
];

const x = (v: number) => `${v.toFixed(2)}×${Math.abs(v - 1) < 0.001 ? " · NHL-like" : ""}`;
/** Sim tuning: multipliers on the engine's calibrated values (1 = today's NHL). Missing = 1. */
const TUNE: Slider[] = [
  { key: "tScoring", label: "Scoring", min: 0.6, max: 1.6, step: 0.05, fmt: x, help: "How often a shot on goal goes in. 1.25× is roughly 1980s scoring." },
  { key: "tShots", label: "Shot volume", min: 0.7, max: 1.3, step: 0.05, fmt: x, help: "Shot attempts per game (more shots also means more goals)." },
  { key: "tGoalies", label: "Goalie impact", min: 0.5, max: 1.5, step: 0.05, fmt: x, help: "How much a great or weak goalie changes his save percentage." },
  { key: "tPenalties", label: "Penalties", min: 0.5, max: 1.8, step: 0.05, fmt: x, help: "Minor penalties per game, so also power plays." },
  { key: "tHits", label: "Hits", min: 0.5, max: 1.8, step: 0.05, fmt: x, help: "Hits per game." },
  { key: "tGrowth", label: "Young player development", min: 0.5, max: 1.6, step: 0.05, fmt: x, help: "How fast players grow toward their potential each summer." },
  { key: "tDecline", label: "Aging decline", min: 0.5, max: 1.6, step: 0.05, fmt: x, help: "How fast veterans lose ratings each summer." },
];
const val = (st: LeagueSettings, k: NumKey) => (st[k] as number | undefined) ?? (k.startsWith("t") ? 1 : 0);
const same = (a: LeagueSettings, b: LeagueSettings) =>
  [...SLIDERS, ...TUNE].every((sl) => val(a, sl.key) === val(b, sl.key)) && (a.simLeagues !== false) === (b.simLeagues !== false);

/** The sliders, for a league in progress or as the defaults for new leagues. */
export function SettingsForm({ value, onSave, busy, showLeagues, savedNote }: {
  value: LeagueSettings; onSave: (st: LeagueSettings) => Promise<void>; busy?: boolean; showLeagues: boolean; savedNote: string;
}) {
  const [draft, setDraft] = useState<LeagueSettings>({ ...value });
  const [saved, setSaved] = useState(false);
  const dirty = !same(draft, value);
  const slider = (sl: Slider) => (
    <div key={sl.key} className="slider">
      <label htmlFor={`set-${sl.key}`}><b>{sl.label}</b> <span>{sl.fmt(val(draft, sl.key))}</span></label>
      <input id={`set-${sl.key}`} type="range" min={sl.min} max={sl.max} step={sl.step} value={val(draft, sl.key)}
        onChange={(e) => { setDraft({ ...draft, [sl.key]: Number(e.target.value) }); setSaved(false); }} />
      <p className="note">{sl.help}</p>
    </div>
  );
  return (
    <section className="card setlist">
      {SLIDERS.map(slider)}
      {showLeagues && <label className="chk" style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}>
        <input type="checkbox" checked={draft.simLeagues !== false} onChange={(e) => { setDraft({ ...draft, simLeagues: e.target.checked }); setSaved(false); }} />
        <span><b>Play the AHL, CHL and NCAA game by game</b> <span className="note">Full schedules, standings and box-score stats. Off: about 3× faster sims, and their stats are estimated at season's end.</span></span>
      </label>}
      <h3 style={{ marginTop: 18 }}>Sim tuning</h3>
      <p className="note">Multipliers on the engine's calibration. 1.00 everywhere reproduces today's NHL; they also apply to the minor leagues.</p>
      {TUNE.map(slider)}
      <div className="bar" style={{ marginTop: 8 }}>
        <button className="go" disabled={!dirty || busy} onClick={async () => { await onSave({ ...draft }); setSaved(true); }}>Save settings</button>
        {dirty && <button onClick={() => setDraft({ ...value })}>Undo</button>}
        <button onClick={() => { setDraft({ ...draft, ...Object.fromEntries(TUNE.map((t) => [t.key, 1])) }); setSaved(false); }}>Reset tuning</button>
        <span className="note" role="status">{saved && !dirty ? savedNote : dirty ? "Unsaved changes." : ""}</span>
      </div>
    </section>
  );
}

/** Ten sample futures for the cap under the current sliders, as yearly % changes. */
function preview(settings: LeagueSettings, seed: number) {
  const rows: number[][] = [];
  for (let k = 0; k < 6; k++) {
    const rng = new Rng(seed * 31 + k * 7919);
    let prev = { ceiling: 113.5, floor: 83.9, growth: 9.1 };
    const row: number[] = [];
    for (let y = 0; y < 10; y++) { prev = drawCap(prev, settings, rng); row.push(prev.growth); }
    rows.push(row);
  }
  return rows;
}

export function Settings({ ctx }: { ctx: Ctx }) {
  const { season } = ctx;
  const futures = useMemo(() => preview(season.settings, season.seed), [season.settings, season.seed]);
  const caps = Object.entries(season.caps).map(([y, c]) => ({ year: Number(y), ...c })).sort((a, b) => a.year - b.year);
  const now = contractYear(season);


  return (
    <>
      <h2>League settings</h2>
      <SettingsForm value={season.settings} busy={ctx.busy} showLeagues={!!season.leagues} savedNote="Saved. Cap changes apply from the next off-season."
        onSave={async (st) => { season.settings = st; applyTuning(st); await ctx.commit(); }} />

      <h3>What the cap could do</h3>
      <p className="note">Six sample futures with the saved settings: the yearly change for ten seasons after 2027-28.</p>
      <div className="scroll"><table className="capfut">
        <thead><tr><th className="l">Sample</th>{futures[0]!.map((_, i) => <th key={i}>Yr {i + 1}</th>)}</tr></thead>
        <tbody>{futures.map((row, k) => (
          <tr key={k}><td className="l">{k + 1}</td>{row.map((g, i) => <td key={i} className={g < 0 ? "neg" : g >= 12 ? "hot" : ""}>{g > 0 ? "+" : ""}{g.toFixed(1)}%</td>)}</tr>
        ))}</tbody>
      </table></div>

      <h3>Cap history</h3>
      <div className="scroll"><table>
        <thead><tr><th className="l">Season</th><th>Ceiling</th><th>Floor</th><th>Change</th><th>Min salary</th><th>Max salary</th></tr></thead>
        <tbody>{caps.map((c) => {
          const info = capFor(c.year);
          return (
            <tr key={c.year} className={c.year === now ? "me" : ""}>
              <td className="l">{seasonLabel(c.year)}{c.year <= 2028 ? <span className="tag">Real</span> : null}</td>
              <td>{money(c.ceiling)}</td><td>{money(c.floor)}</td>
              <td className={c.growth < 0 ? "neg" : ""}>{c.growth > 0 ? "+" : ""}{c.growth.toFixed(1)}%</td>
              <td>{money(info.min)}</td><td>{money(info.max)}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </>
  );
}

// ------------------------------------------------------------------ rankings

type Grp = "all" | "F" | "D" | "G";
const grpOf = (p: Player): Grp => (p.position === "G" ? "G" : p.position === "D" ? "D" : "F");
const z = (v: number | undefined) => (v === undefined ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`);

export function Rankings({ ctx }: { ctx: Ctx }) {
  const [grp, setGrp] = useState<Grp>("all");
  const rows = useMemo(
    () => [...ctx.players.values()].filter((p) => (p.market?.rank ?? 0) > 0 && !["fa", "draft", "ret"].includes(p.teamId)),
    [ctx.players, ctx.version],
  );
  const list = rows.filter((p) => grp === "all" || grpOf(p) === grp);
  const team = (id: string) => ctx.teams.get(id)?.abbrev ?? "";
  type R = (typeof rows)[number];
  const cols: Col<R>[] = [
    { key: "rank", label: "#", get: (p) => p.market!.rank, asc: true },
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
    { key: "team", label: "Team", l: true, get: (p) => team(p.teamId) },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "rz", label: "Rating", get: (p) => p.market!.ratingZ, show: (p) => z(p.market!.ratingZ) },
    { key: "pz", label: "Perf", get: (p) => p.market!.perfZ, show: (p) => z(p.market!.perfZ) },
    { key: "fz", label: "Fame", get: (p) => p.fame ?? 0, show: (p) => Math.round(p.fame ?? 0) },
    { key: "off", label: "OFF", get: (p) => p.market!.off, show: (p) => (grpOf(p) === "G" ? "–" : p.market!.off.toFixed(1)) },
    { key: "def", label: "DEF", get: (p) => p.market!.def, show: (p) => (grpOf(p) === "G" ? `${p.market!.def.toFixed(1)} GSAx` : p.market!.def.toFixed(1)) },
    { key: "sc", label: "Score", get: (p) => p.market!.score, show: (p) => <b>{p.market!.score.toFixed(2)}</b> },
    { key: "sal", label: "Salary", get: (p) => p.contract?.salary ?? 0, show: (p) => (p.contract ? money(p.contract.salary) : "–") },
  ];
  return (
    <>
      <h2>Player rankings</h2>
      <p className="note">
        The market score is 50% rating, 30% performance over the last two seasons (60% last season, 40% the one before) and 20% fame.
        Performance is value to the team, not raw stats: forwards are weighted 70% offence / 30% defence, defencemen 45% / 55%, goalies on goals saved above expected.
        It drives salary asks. Columns are standard scores against the league (0 = average).
      </p>
      {ctx.season.history.length === 0 && <p className="note"><b>No completed seasons yet, so performance, OFF and DEF are blank and rankings use rating and fame only.</b> They fill in after the first off-season.</p>}
      <div className="bar"><Seg value={grp} set={setGrp} opts={[["all", "All"], ["F", "Forwards"], ["D", "Defence"], ["G", "Goalies"]]} /><span className="note">{list.length} players</span></div>
      <SortTable rows={list} cols={cols} initial="rank" rowKey={(p) => p.id} limit={200} />
    </>
  );
}
