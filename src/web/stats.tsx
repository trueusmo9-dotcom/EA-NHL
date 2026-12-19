// Stats tab (skaters, goalies, teams) and player profile pages.

import { formLabel, secondaryPos, styleOf, STYLE_HELP, tendOf, TENDENCY_HELP, TENDENCY_KEYS, TENDENCY_LABEL } from "../engine/index.js";
import { useMemo, useState, type ReactNode } from "react";
import {
  bonusText, CLAUSE_LABEL, clauseText, dayDate, ratingKeys, ratingsOf, RATING_LABEL, scoutedRatingPot, gameLog, isUFA, maxBonuses, leagueCA60, waiverExempt, overall, valueMetrics, playerStats, scoutedPotential, teamTotals,
  type GoalieSeason, type Player, type SkaterSeason, type TeamTotals,
} from "../engine/index.js";
import { seasonLabel } from "./App";
import type { Ctx } from "./App";
import { PLink, Rating, SortTable, pct, resultFor, sessionGet, sessionSet, signed, toi, type Col } from "./views";

// ------------------------------------------------------------- formatting

const per = (n: number, d: number, digits = 1) => (d > 0 ? (n / d).toFixed(digits) : "–");
const per60 = (n: number, sec: number) => (sec > 0 ? (n * 3600 / sec).toFixed(2) : "–");
const pctOf = (a: number, b: number, digits = 1) => (a + b > 0 ? (100 * a / (a + b)).toFixed(digits) : "–");
const num = (x: number, digits = 1) => x.toFixed(digits);

type Group = "skaters" | "goalies" | "teams";
type SkView = "scoring" | "advanced" | "physical" | "icetime";

export function Seg<T extends string>({ value, set, opts }: { value: T; set: (v: T) => void; opts: [T, string][] }) {
  return (
    <span className="seg">
      {opts.map(([v, label]) => <button key={v} className={value === v ? "on" : ""} onClick={() => set(v)}>{label}</button>)}
    </span>
  );
}

function useSaved<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (sessionGet(key) as T) || initial);
  return [v, (x: T) => { setV(x); sessionSet(key, x); }];
}

// ------------------------------------------------------------------ Stats tab

export function Stats({ ctx }: { ctx: Ctx }) {
  const { season, version } = ctx;
  const [group, setGroup] = useSaved<Group>("st.group", "skaters");
  const [po, setPo] = useSaved<"reg" | "po">("st.po", "reg");
  const playoff = po === "po" && season.phase !== "regular";
  /* eslint-disable react-hooks/exhaustive-deps */
  const stats = useMemo(() => (playoff ? playerStats(season, true) : ctx.stats), [playoff, ctx.stats, version]);
  const totals = useMemo(() => teamTotals(season, playoff), [playoff, version]);
  /* eslint-enable react-hooks/exhaustive-deps */

  return (
    <>
      <h2>Stats</h2>
      <div className="bar">
        <Seg value={group} set={setGroup} opts={[["skaters", "Skaters"], ["goalies", "Goalies"], ["teams", "Teams"]]} />
        <Seg value={playoff ? "po" : "reg"} set={setPo} opts={[["reg", "Regular season"], ...(season.phase !== "regular" ? [["po", "Playoffs"] as ["po", string]] : [])]} />
      </div>
      {group === "skaters" && <SkaterStats ctx={ctx} rows={[...stats.skaters.values()]} />}
      {group === "goalies" && <GoalieStats ctx={ctx} rows={[...stats.goalies.values()]} />}
      {group === "teams" && <TeamStats ctx={ctx} rows={[...totals.values()]} />}
    </>
  );
}

function SkaterStats({ ctx, rows }: { ctx: Ctx; rows: SkaterSeason[] }) {
  const { players, teams, season } = ctx;
  const [view, setView] = useSaved<SkView>("st.view", "scoring");
  const [team, setTeam] = useState("all");
  const [pos, setPos] = useState("all");
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const maxGp = Math.max(0, ...rows.map((r) => r.gp));
  const [minGp, setMinGp] = useState(-1);
  const min = minGp < 0 ? Math.floor(maxGp / 4) : minGp;

  const P = (r: SkaterSeason) => players.get(r.playerId)!;
  const filtered = rows.filter((r) => {
    const p = P(r);
    if (r.gp < min) return false;
    if (team !== "all" && r.teamId !== team) return false;
    if (pos === "F" && p.position === "D") return false;
    if (pos !== "all" && pos !== "F" && p.position !== pos) return false;
    if (q && !p.name.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  const base: Col<SkaterSeason>[] = [
    { key: "name", label: "Player", l: true, get: (r) => P(r).name, show: (r) => <PLink id={r.playerId} name={P(r).name} /> },
    { key: "team", label: "Team", l: true, get: (r) => teams.get(r.teamId)!.abbrev },
    { key: "pos", label: "Pos", l: true, get: (r) => P(r).position },
    { key: "gp", label: "GP", get: (r) => r.gp },
  ];
  const icf = (r: SkaterSeason) => r.sog + r.missed + r.blockedShots;
  const lgCA = useMemo(() => leagueCA60(rows), [rows]);
  const vcache = useMemo(() => new Map<string, { off: number; def: number }>(), [rows]);
  const val = (r: SkaterSeason) => { let v = vcache.get(r.playerId); if (!v) { v = valueMetrics(r, lgCA); vcache.set(r.playerId, v); } return v; };
  const views: Record<SkView, Col<SkaterSeason>[]> = {
    scoring: [
      { key: "g", label: "G", get: (r) => r.g },
      { key: "a", label: "A", get: (r) => r.a },
      { key: "pts", label: "P", get: (r) => r.pts, show: (r) => <b>{r.pts}</b> },
      { key: "pm", label: "+/-", get: (r) => r.pm, show: (r) => signed(r.pm) },
      { key: "pim", label: "PIM", get: (r) => r.pim },
      { key: "ppg", label: "PPG", get: (r) => r.ppg },
      { key: "ppp", label: "PPP", get: (r) => r.ppg + r.ppa },
      { key: "shg", label: "SHG", get: (r) => r.shg },
      { key: "shp", label: "SHP", get: (r) => r.shg + r.sha },
      { key: "gwg", label: "GWG", get: (r) => r.gwg },
      { key: "eng", label: "ENG", get: (r) => r.eng },
      { key: "sog", label: "SOG", get: (r) => r.sog },
      { key: "shp2", label: "SH%", get: (r) => (r.sog ? r.g / r.sog : 0), show: (r) => (r.sog ? (100 * r.g / r.sog).toFixed(1) : "–") },
      { key: "ppgp", label: "P/GP", get: (r) => r.pts / r.gp, show: (r) => per(r.pts, r.gp, 2) },
    ],
    advanced: [
      { key: "off", label: "OFF", get: (r) => val(r).off, show: (r) => num(val(r).off) },
      { key: "def", label: "DEF", get: (r) => val(r).def, show: (r) => signed(Number(num(val(r).def))) },
      { key: "cf", label: "CF", get: (r) => r.cf },
      { key: "ca", label: "CA", get: (r) => r.ca },
      { key: "cfp", label: "CF%", get: (r) => (r.cf + r.ca ? r.cf / (r.cf + r.ca) : 0), show: (r) => pctOf(r.cf, r.ca) },
      { key: "icf", label: "iCF", get: icf },
      { key: "ixg", label: "ixG", get: (r) => r.ixg, show: (r) => num(r.ixg) },
      { key: "gax", label: "G−ixG", get: (r) => r.g - r.ixg, show: (r) => signed(Number(num(r.g - r.ixg))) },
      { key: "ixg60", label: "ixG/60", get: (r) => (r.toi ? r.ixg * 3600 / r.toi : 0), show: (r) => per60(r.ixg, r.toi) },
      { key: "p60", label: "P/60", get: (r) => (r.toi ? r.pts * 3600 / r.toi : 0), show: (r) => per60(r.pts, r.toi) },
      { key: "s60", label: "SOG/60", get: (r) => (r.toi ? r.sog * 3600 / r.toi : 0), show: (r) => per60(r.sog, r.toi) },
      { key: "fow", label: "FOW", get: (r) => r.fow },
      { key: "fol", label: "FOL", get: (r) => r.fol },
      { key: "fop", label: "FO%", get: (r) => (r.fow + r.fol >= 20 ? r.fow / (r.fow + r.fol) : 0), show: (r) => (r.fow + r.fol >= 20 ? pctOf(r.fow, r.fol) : "–") },
    ],
    physical: [
      { key: "hits", label: "HIT", get: (r) => r.hits },
      { key: "blk", label: "BLK", get: (r) => r.blocks },
      { key: "tk", label: "TK", get: (r) => r.takeaways },
      { key: "gv", label: "GV", get: (r) => r.giveaways },
      { key: "tkgv", label: "TK−GV", get: (r) => r.takeaways - r.giveaways, show: (r) => signed(r.takeaways - r.giveaways) },
      { key: "h60", label: "HIT/60", get: (r) => (r.toi ? r.hits * 3600 / r.toi : 0), show: (r) => per60(r.hits, r.toi) },
      { key: "b60", label: "BLK/60", get: (r) => (r.toi ? r.blocks * 3600 / r.toi : 0), show: (r) => per60(r.blocks, r.toi) },
      { key: "pim", label: "PIM", get: (r) => r.pim },
      { key: "miss", label: "Missed", get: (r) => r.missed },
      { key: "bs", label: "Shots blocked", get: (r) => r.blockedShots },
    ],
    icetime: [
      { key: "toi", label: "TOI/GP", get: (r) => r.toi / r.gp, show: (r) => toi(r.toi / r.gp) },
      { key: "ev", label: "EV/GP", get: (r) => r.evToi / r.gp, show: (r) => toi(r.evToi / r.gp) },
      { key: "pp", label: "PP/GP", get: (r) => r.ppToi / r.gp, show: (r) => toi(r.ppToi / r.gp) },
      { key: "sh", label: "SH/GP", get: (r) => r.shToi / r.gp, show: (r) => toi(r.shToi / r.gp) },
      { key: "shifts", label: "Shifts/GP", get: (r) => r.shifts / r.gp, show: (r) => per(r.shifts, r.gp) },
      { key: "sps", label: "Sec/shift", get: (r) => (r.shifts ? r.toi / r.shifts : 0), show: (r) => per(r.toi, r.shifts, 0) },
      { key: "tot", label: "Total TOI", get: (r) => r.toi, show: (r) => toi(r.toi) },
    ],
  };
  const initial: Record<SkView, string> = { scoring: "pts", advanced: "cfp", physical: "hits", icetime: "toi" };

  return (
    <>
      <div className="bar">
        <Seg value={view} set={setView} opts={[["scoring", "Scoring"], ["advanced", "Advanced"], ["physical", "Physical"], ["icetime", "Ice time"]]} />
      </div>
      <div className="bar">
        <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team">
          <option value="all">All teams</option>
          {season.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select value={pos} onChange={(e) => setPos(e.target.value)} aria-label="Position">
          {[["all", "All skaters"], ["F", "Forwards"], ["C", "Centres"], ["LW", "Left wings"], ["RW", "Right wings"], ["D", "Defence"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={min} onChange={(e) => setMinGp(Number(e.target.value))} aria-label="Minimum games">
          {[...new Set([0, 1, 10, 20, 41, 60, Math.floor(maxGp / 4)])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>Min {v} GP</option>)}
        </select>
        <input className="search" type="search" placeholder="Search players" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search players" />
      </div>
      <p className="note">{filtered.length} skaters. {view === "advanced" ? "OFF and DEF are offensive and defensive value in rough goals added (they drive player rankings and salary asks). CF/CA are on-ice shot attempts at 5-on-5. ixG = expected goals from the player's own shots on goal, so G−ixG shows finishing above or below expectation." : view === "icetime" ? "EV, PP and SH are even-strength, power-play and shorthanded ice time per game." : "Click a column to sort, a name for the player's profile."}</p>
      <SortTable key={view} rows={filtered} cols={[...base, ...views[view]]} initial={initial[view]} rowKey={(r) => r.playerId}
        rowClass={(r) => (r.teamId === season.userTeamId ? "you" : "")} limit={all ? undefined : 100} />
      {!all && filtered.length > 100 && <button style={{ marginTop: 10 }} onClick={() => setAll(true)}>Show all {filtered.length}</button>}
    </>
  );
}

function GoalieStats({ ctx, rows }: { ctx: Ctx; rows: GoalieSeason[] }) {
  const { players, teams, season } = ctx;
  const maxGp = Math.max(0, ...rows.map((r) => r.gp));
  const [qual, setQual] = useState(true);
  const filtered = rows.filter((r) => !qual || r.gp >= Math.max(1, Math.floor(maxGp / 4)));
  const P = (r: GoalieSeason) => players.get(r.playerId)!;
  const svp = (sv: number, sa: number) => (sa ? pct(sv / sa) : "–");
  const cols: Col<GoalieSeason>[] = [
    { key: "name", label: "Goalie", l: true, get: (r) => P(r).name, show: (r) => <PLink id={r.playerId} name={P(r).name} /> },
    { key: "team", label: "Team", l: true, get: (r) => teams.get(r.teamId)!.abbrev },
    { key: "gp", label: "GP", get: (r) => r.gp },
    { key: "gs", label: "GS", get: (r) => r.gs },
    { key: "w", label: "W", get: (r) => r.w },
    { key: "l", label: "L", get: (r) => r.l },
    { key: "otl", label: "OTL", get: (r) => r.otl },
    { key: "sa", label: "SA", get: (r) => r.sa },
    { key: "sv", label: "SV", get: (r) => r.sv },
    { key: "ga", label: "GA", get: (r) => r.ga },
    { key: "svp", label: "SV%", get: (r) => (r.sa ? r.sv / r.sa : 0), show: (r) => <b>{svp(r.sv, r.sa)}</b> },
    { key: "gaa", label: "GAA", get: (r) => (r.toi ? r.ga * 3600 / r.toi : 99), show: (r) => per60(r.ga, r.toi), asc: true },
    { key: "so", label: "SO", get: (r) => r.so },
    { key: "xga", label: "xGA", get: (r) => r.xga, show: (r) => num(r.xga) },
    { key: "gsax", label: "GSAx", get: (r) => r.xga - r.ga, show: (r) => <b>{signed(Number(num(r.xga - r.ga)))}</b> },
    { key: "ev", label: "EV SV%", get: (r) => (r.evSa ? r.evSv / r.evSa : 0), show: (r) => svp(r.evSv, r.evSa) },
    { key: "pk", label: "PK SV%", get: (r) => (r.ppSa ? r.ppSv / r.ppSa : 0), show: (r) => svp(r.ppSv, r.ppSa) },
    { key: "pp", label: "PP SV%", get: (r) => (r.shSa ? r.shSv / r.shSa : 0), show: (r) => svp(r.shSv, r.shSa) },
    { key: "toi", label: "TOI", get: (r) => r.toi, show: (r) => toi(r.toi) },
  ];
  return (
    <>
      <div className="bar"><label className="chk"><input type="checkbox" checked={qual} onChange={(e) => setQual(e.target.checked)} /> Qualified only ({Math.max(1, Math.floor(maxGp / 4))}+ GP)</label></div>
      <p className="note">GSAx = goals saved above expected: expected goals against (from shot quality) minus goals allowed. PK SV% is while his team is shorthanded, PP SV% while his team is on the power play.</p>
      <SortTable rows={filtered} cols={cols} initial="gsax" rowKey={(r) => r.playerId} rowClass={(r) => (r.teamId === season.userTeamId ? "you" : "")} />
    </>
  );
}

function TeamStats({ ctx, rows }: { ctx: Ctx; rows: TeamTotals[] }) {
  const { teams, season } = ctx;
  const T = (r: TeamTotals) => teams.get(r.teamId)!;
  const cols: Col<TeamTotals>[] = [
    { key: "team", label: "Team", l: true, get: (r) => T(r).name, show: (r) => <a href="#roster" onClick={() => sessionSet("roster", r.teamId)}>{T(r).name}</a> },
    { key: "gp", label: "GP", get: (r) => r.gp },
    { key: "gf", label: "GF/GP", get: (r) => (r.gp ? r.gf / r.gp : 0), show: (r) => per(r.gf, r.gp, 2) },
    { key: "ga", label: "GA/GP", get: (r) => (r.gp ? r.ga / r.gp : 99), show: (r) => per(r.ga, r.gp, 2), asc: true },
    { key: "sf", label: "SF/GP", get: (r) => (r.gp ? r.sf / r.gp : 0), show: (r) => per(r.sf, r.gp) },
    { key: "sa", label: "SA/GP", get: (r) => (r.gp ? r.sa / r.gp : 99), show: (r) => per(r.sa, r.gp), asc: true },
    { key: "cfp", label: "CF%", get: (r) => (r.cf + r.ca ? r.cf / (r.cf + r.ca) : 0), show: (r) => pctOf(r.cf, r.ca) },
    { key: "xgf", label: "xGF", get: (r) => r.xgf, show: (r) => num(r.xgf) },
    { key: "xga", label: "xGA", get: (r) => r.xga, show: (r) => num(r.xga), asc: true },
    { key: "xgfp", label: "xGF%", get: (r) => (r.xgf + r.xga ? r.xgf / (r.xgf + r.xga) : 0), show: (r) => pctOf(r.xgf, r.xga) },
    { key: "pdo", label: "PDO", get: (r) => (r.sf && r.sa ? r.gf / r.sf + 1 - r.ga / r.sa : 0), show: (r) => (r.sf && r.sa ? (100 * (r.gf / r.sf + 1 - r.ga / r.sa)).toFixed(1) : "–") },
    { key: "fop", label: "FO%", get: (r) => (r.fow + r.fol ? r.fow / (r.fow + r.fol) : 0), show: (r) => pctOf(r.fow, r.fol) },
    { key: "pp", label: "PP%", get: (r) => (r.ppo ? r.ppg / r.ppo : 0), show: (r) => pctOf(r.ppg, r.ppo - r.ppg) },
    { key: "pk", label: "PK%", get: (r) => (r.pko ? 1 - r.pkga / r.pko : 0), show: (r) => pctOf(r.pko - r.pkga, r.pkga) },
    { key: "hits", label: "HIT/GP", get: (r) => (r.gp ? r.hits / r.gp : 0), show: (r) => per(r.hits, r.gp) },
    { key: "blk", label: "BLK/GP", get: (r) => (r.gp ? r.blocks / r.gp : 0), show: (r) => per(r.blocks, r.gp) },
    { key: "tk", label: "TK/GP", get: (r) => (r.gp ? r.takeaways / r.gp : 0), show: (r) => per(r.takeaways, r.gp) },
    { key: "gv", label: "GV/GP", get: (r) => (r.gp ? r.giveaways / r.gp : 0), show: (r) => per(r.giveaways, r.gp), asc: true },
    { key: "pim", label: "PIM/GP", get: (r) => (r.gp ? r.pim / r.gp : 0), show: (r) => per(r.pim, r.gp) },
  ];
  return (
    <>
      <p className="note">CF% and xGF% are each team's share of shot attempts and expected goals. PDO is shooting % plus save % (×100); far above or below 100 usually means luck.</p>
      <SortTable rows={rows.filter((r) => r.gp > 0)} cols={cols} initial="xgfp" rowKey={(r) => r.teamId} rowClass={(r) => (r.teamId === season.userTeamId ? "you" : "")} />
    </>
  );
}

// --------------------------------------------------------------- player page

const SK_RATINGS: [keyof NonNullable<import("../engine/index.js").Player["skater"]>, string][] = [
  ["shooting", "Shooting"], ["passing", "Passing"], ["skating", "Skating"], ["defense", "Defence"],
  ["physical", "Physical"], ["faceoffs", "Faceoffs"], ["discipline", "Discipline"], ["endurance", "Endurance"],
];

export function PlayerPage({ ctx, id }: { ctx: Ctx; id: string }) {
  const { players, teams, season, version } = ctx;
  const p = players.get(id)!;
  const team = teams.get(p.teamId);
  const user = teams.get(season.userTeamId)!;
  const pot = scoutedPotential(p, user.id, user.staff?.scout.rating ?? 50);
  const lgClub = p.club ? season.leagues?.[p.club.league] : undefined;
  const clubT = lgClub?.teams.find((t) => t.id === p.club!.team);
  const clubLink = clubT ? <><a href={`#club-${clubT.id}`}>{clubT.name}</a> ({lgClub!.short})</> : null;
  const where = team ? <>{clubLink && <>{clubLink} · </>}<a href="#roster" onClick={() => sessionSet("roster", team.id)}>{team.name}</a>{clubLink ? (p.contract ? " prospect" : " rights") : ""}</>
    : p.teamId === "club" ? clubLink
    : p.teamId === "fa" ? "Free agent" : p.teamId === "draft" ? <>{season.year} draft prospect{clubLink && <> · {clubLink}</>}</> : `Retired${p.retiredYear ? ` (${p.retiredYear})` : ""}`;
  const minors = team && !p.club && (team.reserves ?? []).some((x) => x.id === id);
  /* eslint-disable react-hooks/exhaustive-deps */
  const log = useMemo(() => gameLog(season, id), [id, version]);
  const po = useMemo(() => (season.phase !== "regular" ? playerStats(season, true) : null), [version]);
  /* eslint-enable react-hooks/exhaustive-deps */
  const inj = season.injuries[id];
  const scoutPots = scoutedRatingPot(p, user.id, user.staff?.scout.rating ?? 50);

  return (
    <>
      <div className="phead">
        <div>
          <h2 style={{ marginBottom: 4 }}>{p.name}</h2>
          <p style={{ margin: 0 }}>
            {p.position}{secondaryPos(p) ? <span title="Secondary position: he can play it with only a small penalty"> / {secondaryPos(p)}</span> : null}{p.skater ? <> · <span title={STYLE_HELP[styleOf(p)]}>{styleOf(p)}</span></> : null} · Age {p.age} · {where}{minors ? " (minors)" : ""}
            {p.form && <span className={`tag form ${p.form.kind}`} title={`${p.form.kind === "hot" ? "Playing above his ratings" : "Playing below his ratings"} (${p.form.v > 0 ? "+" : ""}${Math.round(p.form.v * 6)}%)${p.form.why ? ` since ${p.form.why}` : ""}. Streaks last a few games to a few weeks.`}>{formLabel(p.form)}{p.form.why ? ` · ${p.form.why}` : ""}</span>}
            {p.callup && <span className="tag">Call-up</span>}
            {inj && <span className="tag bad">INJ · {inj.kind} · {inj.daysLeft}d</span>}
          </p>
        </div>
        <div className="ovrs">
          <div className="ovr"><span>OVR</span>{overall(p)}</div>
          <div className="ovr pot" title="Potential, as your scouts see it"><span>POT</span>{pot}</div>
        </div>
      </div>

      <div className="grid" style={{ marginBottom: 20 }}>
        <div className="card">
          <h3>Ratings</h3>
          <div className="rlegend note"><span className="sw cur" /> Now <span className="sw potsw" /> Potential (your scouts)</div>
          {ratingKeys(p).map((k) => {
            const v = ratingsOf(p)[k]!, cap = scoutPots[k] ?? v;
            const hue = (x: number) => `hsl(${Math.max(0, Math.min(130, ((x - 35) / 45) * 130))} 60% 45%)`;
            return (
              <div key={k} className="rbar">
                <span>{RATING_LABEL[k]}</span>
                <span className="track">
                  <span className="potbar" style={{ width: `${cap}%`, background: hue(cap) }} />
                  <span style={{ width: `${v}%`, background: hue(v) }} />
                </span>
                <b>{v}{cap > v && <small className="potnum"> ▸ {cap}</small>}</b>
              </div>
            );
          })}
          <p className="note" style={{ marginBottom: 0 }}>50 is an average NHL regular. The faded part of each bar is how far your scouts think that rating can grow; their accuracy depends on your scout and the player's age.</p>
          {!p.goalie && <>
            <h4 style={{ margin: "14px 0 6px" }}>Tendencies</h4>
            {TENDENCY_KEYS.map((k) => {
              const v = tendOf(p)[k];
              return (
                <div key={k} className="rbar" title={TENDENCY_HELP[k]}>
                  <span>{TENDENCY_LABEL[k]}</span>
                  <span className="track tend"><span style={{ width: `${v}%` }} /></span>
                  <b>{v}</b>
                </div>
              );
            })}
            <p className="note" style={{ marginBottom: 0 }}>How he chooses to play, apart from his ratings (50 is typical). Hover for details.</p>
          </>}
        </div>
        {p.goalie ? <GoalieSummary ctx={ctx} id={id} po={po} /> : <SkaterSummary ctx={ctx} id={id} po={po} />}
      </div>

      <div className="grid" style={{ marginBottom: 20 }}>
        <div className="card">
          <h3>Contract</h3>
          <dl className="info">
            <dt>Cap hit</dt><dd>{p.contract ? <><b>${p.contract.salary.toFixed(2)}M</b> × {p.contract.years} yr{p.contract.years === 1 ? "" : "s"} left{p.contract.elc ? " · entry-level" : ""}</> : "No contract"}</dd>
            {p.contract?.next && <><dt>Extension</dt><dd>${p.contract.next.salary.toFixed(2)}M × {p.contract.next.years} yrs, starts when this deal ends</dd></>}
            <dt>Status</dt><dd>{p.contract?.next ? "Signed through his extension" : season.rfa?.[id] ? `Restricted free agent${season.rfa[id]!.qualified ? ` · qualified at $${season.rfa[id]!.qo.toFixed(2)}M` : ""}` : !p.contract ? (p.teamId === "fa" ? "Free agent" : "–") : `${isUFA(season, p) ? "Unrestricted" : "Restricted"} free agent when it expires`}</dd>
            <dt>Clause</dt><dd>{p.contract?.clause ? <>{CLAUSE_LABEL[p.contract.clause.kind]}{p.contract.clause.from ? ` (starts ${p.contract.clause.from - 1}-${String(p.contract.clause.from).slice(2)})` : ""}{p.contract.clause.kind === "MNTC" && <div className="note">Can block: {(p.contract.clause.list ?? []).map((t) => teams.get(t)?.abbrev).filter(Boolean).join(", ")}</div>}</> : "None"}</dd>
            <dt>Bonuses</dt><dd>{p.contract?.bonuses?.length ? <>Up to ${maxBonuses(p.contract).toFixed(2)}M<ul className="blist note">{p.contract.bonuses.map((b, i) => <li key={i}>{bonusText(b)}</li>)}</ul>{p.contract.earned ? <div className="note">Earned ${p.contract.earned.toFixed(2)}M last season</div> : null}</> : "None"}</dd>
            {(p.careerBonuses ?? 0) > 0 && <><dt>Career bonuses</dt><dd>${p.careerBonuses!.toFixed(2)}M earned</dd></>}
            <dt>Waivers</dt><dd>{waiverExempt(season, p, ctx.stats.skaters.get(id)?.gp ?? ctx.stats.goalies.get(id)?.gp ?? 0) ? "Exempt" : "Must clear waivers to go to the minors"}</dd>
            {season.ltir?.[id] && <><dt>LTIR relief</dt><dd>${season.ltir[id]!.relief.toFixed(2)}M</dd></>}
          </dl>
        </div>
        <div className="card">
          <h3>Market value</h3>
          <dl className="info">
            <dt>League rank</dt><dd>{p.market?.rank ? <b>#{p.market.rank}</b> : "Unranked"}{p.market?.rank ? <span className="note"> of all NHL players</span> : null}</dd>
            <dt>Fame</dt><dd><span className="meter fame"><span style={{ width: `${p.fame ?? 0}%` }} /></span> {Math.round(p.fame ?? 0)} / 100</dd>
            {season.history.length === 0 && <><dt>Performance</dt><dd className="note">No completed seasons yet: value and performance fill in after the first off-season.</dd></>}
            {p.market && season.history.length > 0 && (p.goalie
              ? <><dt>Goals saved above expected</dt><dd>{p.market.def.toFixed(1)} <span className="note">(last 2 seasons)</span></dd></>
              : <><dt>Offensive value</dt><dd>{p.market.off.toFixed(1)} <span className="note">goals added (last 2 seasons)</span></dd>
                <dt>Defensive value</dt><dd>{p.market.def.toFixed(1)} <span className="note">goals saved (last 2 seasons)</span></dd></>)}
          </dl>
          {p.market && (
            <div className="zrows">
              {([["Rating", p.market.ratingZ, "50%"], ["Performance", p.market.perfZ, "30%"], ["Fame", p.market.fameZ, "20%"]] as const).map(([l, z, w]) => (
                <div key={l} className="zrow">
                  <span>{l} <small className="note">{w}</small></span>
                  <span className="ztrack"><i /><span className={z < 0 ? "neg" : ""} style={{ left: `${50 + Math.min(0, z) * 16}%`, width: `${Math.abs(z) * 16}%` }} /></span>
                  <b>{z > 0 ? "+" : ""}{z.toFixed(2)}</b>
                </div>
              ))}
              <p className="note" style={{ margin: "6px 0 0" }}>How he compares with the league (0 = average, +1 very good, +2 elite). The weighted mix sets his rank and asking salary.</p>
            </div>
          )}
        </div>
      </div>

      <ClubCareer ctx={ctx} p={p} />
      <Career ctx={ctx} id={id} />
      <GameLog ctx={ctx} log={log} goalie={!!p.goalie} />
    </>
  );
}

/** Contract, draft, awards and season-by-season career stats. */
/** This season and past seasons outside the NHL (AHL, junior, college, Europe). */
function ClubCareer({ ctx, p }: { ctx: Ctx; p: Player }) {
  const { season } = ctx;
  const lgs = season.leagues ?? {};
  const cur = p.club ? lgs[p.club.league] : undefined;
  const now = cur ? (p.goalie ? cur.goalies[p.id] : cur.skaters[p.id]) : undefined;
  const rows = [...(p.clubCareer ?? [])];
  if (!rows.length && !now) return null;
  const nm = (lid: string, tid: string) => lgs[lid]?.teams.find((t) => t.id === tid)?.name ?? tid;
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h3>Outside the NHL</h3>
      <div className="scroll"><table>
        <thead><tr><th className="l">Season</th><th className="l">League</th><th className="l">Team</th><th>GP</th>{p.goalie ? <><th>SV%</th><th>GAA</th></> : <><th>G</th><th>A</th><th>P</th><th>PIM</th></>}</tr></thead>
        <tbody>
          {rows.map((r, k) => (
            <tr key={k}><td className="l">{seasonLabel(r.year)}</td><td className="l">{lgs[r.league]?.short ?? r.league}</td><td className="l">{nm(r.league, r.team)}</td><td>{r.gp}</td>
              {p.goalie ? <><td>{r.sv !== undefined ? r.sv.toFixed(3).replace(/^0/, "") : "–"}</td><td>{r.gaa !== undefined ? r.gaa.toFixed(2) : "–"}</td></> : <><td>{r.g}</td><td>{r.a}</td><td><b>{r.pts}</b></td><td>{r.pim}</td></>}</tr>
          ))}
          {now && cur && (
            <tr className="you"><td className="l">{seasonLabel(season.year)} (now)</td><td className="l">{cur.short}</td><td className="l">{nm(cur.id, now.team)}</td><td>{now.gp}</td>
              {"sa" in now ? <><td>{now.sa ? (1 - now.ga / now.sa).toFixed(3).replace(/^0/, "") : "–"}</td><td>{now.toi ? ((now.ga * 3600) / now.toi).toFixed(2) : "–"}</td></>
                : <><td>{now.g}</td><td>{now.a}</td><td><b>{now.pts}</b></td><td>{now.pim}</td></>}</tr>
          )}
        </tbody>
      </table></div>
    </div>
  );
}

/** A player from imported NHL history who isn't in the league (retired before it began). */
export function HistoricPlayer({ ctx, id }: { ctx: Ctx; id: string }) {
  const rows = ctx.season.history.flatMap((h) => [...h.skaters, ...h.goalies].filter((x) => x.playerId === id));
  if (!rows.length) return <p>Player not found.</p>;
  const last = rows[rows.length - 1]!, first = rows[0]!;
  const goalie = !("pos" in last);
  const yrs = ctx.season.history.filter((h) => [...h.skaters, ...h.goalies].some((x) => x.playerId === id)).map((h) => h.year);
  return (
    <>
      <div className="phead"><div>
        <h2 style={{ marginBottom: 4 }}>{last.name}</h2>
        <p style={{ margin: 0 }}>{goalie ? "G" : (last as { pos: string }).pos} · NHL {seasonLabel(yrs[0]!)} to {seasonLabel(yrs[yrs.length - 1]!)} · {ctx.teams.get(first.teamId)?.name ?? first.teamId}{first.teamId !== last.teamId ? ` … ${ctx.teams.get(last.teamId)?.name ?? last.teamId}` : ""}</p>
      </div></div>
      <Career ctx={ctx} id={id} />
    </>
  );
}

function Career({ ctx, id }: { ctx: Ctx; id: string }) {
  const { season, players, teams, stats } = ctx;
  const known = players.get(id);
  const ab = (t: string) => teams.get(t)?.abbrev ?? "";
  const sk = season.history.flatMap((h) => h.skaters.filter((x) => x.playerId === id).map((x) => ({ ...x, year: h.year, cur: false })));
  const gl = season.history.flatMap((h) => h.goalies.filter((x) => x.playerId === id).map((x) => ({ ...x, year: h.year, cur: false })));
  const archived = season.history.some((h) => h.year === season.year);
  const curS = stats.skaters.get(id), curG = stats.goalies.get(id);
  if (!archived && curS) sk.push({ playerId: id, name: known!.name, pos: known!.position, teamId: curS.teamId, age: known!.age, gp: curS.gp, g: curS.g, a: curS.a, pts: curS.pts, pm: curS.pm, pim: curS.pim, sog: curS.sog, ppg: curS.ppg, shg: curS.shg, gwg: curS.gwg, hits: curS.hits, blocks: curS.blocks, toi: curS.toi, year: season.year, cur: true });
  if (!archived && curG) gl.push({ playerId: id, name: known!.name, teamId: curG.teamId, age: known!.age, gp: curG.gp, gs: curG.gs, w: curG.w, l: curG.l, otl: curG.otl, sa: curG.sa, sv: curG.sv, ga: curG.ga, so: curG.so, toi: curG.toi, year: season.year, cur: true });
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const p = known ?? ({ name: (sk[0] ?? gl[0])?.name ?? "", position: sk[0]?.pos ?? "G", age: 0, goalie: sk.length ? undefined : {} } as unknown as typeof known & object);
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h3>Career</h3>
      {known && <p style={{ margin: "0 0 10px" }}>
        {p.contract ? <>Contract: <b>${p.contract.salary.toFixed(2)}M</b> × {Math.max(0, p.contract.years)} more season{p.contract.years === 1 ? "" : "s"}{p.contract.elc ? " (entry-level)" : ""}</> : <span className="note">No contract</span>}
        {p.contract?.next && <> · <b>Extension</b> starts after: ${p.contract.next.salary.toFixed(2)}M × {p.contract.next.years}</>}
        {" · "}{p.draft ? <>Drafted {p.draft.year}, round {p.draft.round}, #{p.draft.pick} by {ab(p.draft.teamId)}</> : <span className="note">Undrafted</span>}
      </p>}
      {(p.awards ?? []).length > 0 && <p style={{ margin: "0 0 10px" }}>{p.awards!.map((a) => <span key={a} className="tag award">{a}</span>)}</p>}
      {!p.goalie && sk.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th className="l">Season</th><th className="l">Team</th><th>Age</th><th>GP</th><th>G</th><th>A</th><th>P</th><th>+/-</th><th>PIM</th><th>PPG</th><th>GWG</th><th>SOG</th><th>Playoffs G-A-P</th></tr></thead>
          <tbody>
            {sk.map((r) => (
              <tr key={r.year} className={r.cur ? "you" : ""}>
                <td className="l">{seasonLabel(r.year)}{r.cur ? " (now)" : ""}</td><td className="l">{ab(r.teamId)}</td><td>{r.age || "–"}</td><td>{r.gp}</td><td>{r.g}</td><td>{r.a}</td><td><b>{r.pts}</b></td><td>{r.pm > 0 ? `+${r.pm}` : r.pm}</td><td>{r.pim}</td><td>{r.ppg}</td><td>{r.gwg}</td><td>{r.sog}</td>
                <td>{"po" in r && r.po ? `${r.po.g}-${r.po.a}-${r.po.pts}` : "–"}</td>
              </tr>
            ))}
            {sk.length > 1 && <tr><td className="l"><b>Career</b></td><td /><td /><td>{sum(sk.map((r) => r.gp))}</td><td>{sum(sk.map((r) => r.g))}</td><td>{sum(sk.map((r) => r.a))}</td><td><b>{sum(sk.map((r) => r.pts))}</b></td><td>{sum(sk.map((r) => r.pm))}</td><td>{sum(sk.map((r) => r.pim))}</td><td>{sum(sk.map((r) => r.ppg))}</td><td>{sum(sk.map((r) => r.gwg))}</td><td>{sum(sk.map((r) => r.sog))}</td><td /></tr>}
          </tbody>
        </table></div>
      )}
      {p.goalie && gl.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th className="l">Season</th><th className="l">Team</th><th>Age</th><th>GP</th><th>W-L-OTL</th><th>SA</th><th>SV%</th><th>GAA</th><th>SO</th></tr></thead>
          <tbody>
            {gl.map((r) => (
              <tr key={r.year} className={r.cur ? "you" : ""}>
                <td className="l">{seasonLabel(r.year)}{r.cur ? " (now)" : ""}</td><td className="l">{ab(r.teamId)}</td><td>{r.age || "–"}</td><td>{r.gp}</td><td>{r.w}-{r.l}-{r.otl}</td><td>{r.sa}</td><td><b>{pct(r.sv / Math.max(1, r.sa))}</b></td><td>{per60(r.ga, r.toi)}</td><td>{r.so}</td>
              </tr>
            ))}
            {gl.length > 1 && <tr><td className="l"><b>Career</b></td><td /><td /><td>{sum(gl.map((r) => r.gp))}</td><td>{sum(gl.map((r) => r.w))}-{sum(gl.map((r) => r.l))}-{sum(gl.map((r) => r.otl))}</td><td>{sum(gl.map((r) => r.sa))}</td><td><b>{pct(sum(gl.map((r) => r.sv)) / Math.max(1, sum(gl.map((r) => r.sa))))}</b></td><td>{per60(sum(gl.map((r) => r.ga)), sum(gl.map((r) => r.toi)))}</td><td>{sum(gl.map((r) => r.so))}</td></tr>}
          </tbody>
        </table></div>
      )}
      {!sk.length && !gl.length && <p className="note">No NHL games played yet.</p>}
    </div>
  );
}

function KeyFigures({ items }: { items: [string, ReactNode][] }) {
  return <div className="kf">{items.map(([l, v]) => <div key={l}><b>{v}</b><span>{l}</span></div>)}</div>;
}

function SkaterSummary({ ctx, id, po }: { ctx: Ctx; id: string; po: ReturnType<typeof playerStats> | null }) {
  const reg = ctx.stats.skaters.get(id);
  const pos = po?.skaters.get(id);
  if (!reg) return <div className="card"><h3>This season</h3><p className="note">Hasn't played yet.</p></div>;
  const line = (label: string, r?: SkaterSeason) => r && (
    <tr key={label}><td className="l">{label}</td><td>{r.gp}</td><td>{r.g}</td><td>{r.a}</td><td><b>{r.pts}</b></td><td>{signed(r.pm)}</td><td>{r.pim}</td><td>{r.ppg + r.ppa}</td><td>{r.sog}</td><td>{toi(r.toi / r.gp)}</td></tr>
  );
  return (
    <div className="card">
      <h3>This season</h3>
      <KeyFigures items={[
        ["Points", reg.pts], ["Goals", reg.g], ["CF%", pctOf(reg.cf, reg.ca)], ["ixG", num(reg.ixg)],
        ["G − ixG", signed(Number(num(reg.g - reg.ixg)))], ["TOI/GP", toi(reg.toi / reg.gp)],
        ["Hits", reg.hits], ["Blocks", reg.blocks], ...(reg.fow + reg.fol >= 20 ? [["FO%", pctOf(reg.fow, reg.fol)] as [string, ReactNode]] : []),
      ]} />
      <div className="scroll">
        <table style={{ marginTop: 12 }}>
          <thead><tr><th className="l"></th><th>GP</th><th>G</th><th>A</th><th>P</th><th>+/-</th><th>PIM</th><th>PPP</th><th>SOG</th><th>TOI/GP</th></tr></thead>
          <tbody>{line("Regular season", reg)}{line("Playoffs", pos)}</tbody>
        </table>
      </div>
      <p className="note" style={{ marginBottom: 0 }}>
        EV {toi(reg.evToi / reg.gp)} · PP {toi(reg.ppToi / reg.gp)} · SH {toi(reg.shToi / reg.gp)} per game · {per(reg.shifts, reg.gp)} shifts/GP ·
        {" "}{reg.takeaways} takeaways, {reg.giveaways} giveaways · {reg.gwg} GWG
      </p>
    </div>
  );
}

function GoalieSummary({ ctx, id, po }: { ctx: Ctx; id: string; po: ReturnType<typeof playerStats> | null }) {
  const reg = ctx.stats.goalies.get(id);
  const pos = po?.goalies.get(id);
  if (!reg) return <div className="card"><h3>This season</h3><p className="note">Hasn't played yet.</p></div>;
  const line = (label: string, r?: GoalieSeason) => r && (
    <tr key={label}><td className="l">{label}</td><td>{r.gp}</td><td>{r.w}-{r.l}-{r.otl}</td><td>{r.sa}</td><td><b>{pct(r.sv / r.sa)}</b></td><td>{per60(r.ga, r.toi)}</td><td>{r.so}</td><td>{signed(Number(num(r.xga - r.ga)))}</td></tr>
  );
  return (
    <div className="card">
      <h3>This season</h3>
      <KeyFigures items={[
        ["SV%", pct(reg.sv / reg.sa)], ["GAA", per60(reg.ga, reg.toi)], ["GSAx", signed(Number(num(reg.xga - reg.ga)))],
        ["Record", `${reg.w}-${reg.l}-${reg.otl}`], ["Starts", reg.gs], ["Shutouts", reg.so],
        ["EV SV%", reg.evSa ? pct(reg.evSv / reg.evSa) : "–"], ["PK SV%", reg.ppSa ? pct(reg.ppSv / reg.ppSa) : "–"],
      ]} />
      <div className="scroll">
        <table style={{ marginTop: 12 }}>
          <thead><tr><th className="l"></th><th>GP</th><th>W-L-OTL</th><th>SA</th><th>SV%</th><th>GAA</th><th>SO</th><th>GSAx</th></tr></thead>
          <tbody>{line("Regular season", reg)}{line("Playoffs", pos)}</tbody>
        </table>
      </div>
    </div>
  );
}

type LogRow = ReturnType<typeof gameLog>[number];

function GameLog({ ctx, log, goalie }: { ctx: Ctx; log: LogRow[]; goalie: boolean }) {
  const { season, teams } = ctx;
  if (!log.length) return null;
  const res = (r: LogRow) => {
    const x = resultFor(r.game, r.teamId);
    return <span className={`chip ${x.res}`}>{x.res === "O" ? "OTL" : x.res} {x.me.goals}-{x.opp.goals}{r.game.decidedIn !== "REG" ? ` ${r.game.decidedIn}` : ""}</span>;
  };
  const common: Col<LogRow>[] = [
    { key: "date", label: "Date", l: true, get: (r) => r.game.day, show: (r) => <a href={`#game-${r.game.id}`}>{dayDate(season, r.game.day)}{r.game.playoff ? " · PO" : ""}</a>, asc: true },
    { key: "opp", label: "Opp", l: true, get: (r) => teams.get(r.oppId)!.abbrev, show: (r) => `${r.home ? "vs" : "@"} ${teams.get(r.oppId)!.abbrev}` },
    { key: "res", label: "Result", l: true, get: (r) => r.game.day, show: res },
  ];
  const cols: Col<LogRow>[] = goalie ? [
    ...common,
    { key: "sa", label: "SA", get: (r) => r.goalie?.shotsAgainst ?? 0 },
    { key: "sv", label: "SV", get: (r) => r.goalie?.saves ?? 0 },
    { key: "ga", label: "GA", get: (r) => r.goalie?.goalsAgainst ?? 0 },
    { key: "svp", label: "SV%", get: (r) => (r.goalie?.shotsAgainst ? r.goalie.saves / r.goalie.shotsAgainst : 0), show: (r) => (r.goalie?.shotsAgainst ? pct(r.goalie.saves / r.goalie.shotsAgainst) : "–") },
    { key: "xga", label: "xGA", get: (r) => r.goalie?.xga ?? 0, show: (r) => num(r.goalie?.xga ?? 0, 2) },
    { key: "toi", label: "TOI", get: (r) => r.goalie?.toi ?? 0, show: (r) => toi(r.goalie?.toi ?? 0) },
  ] : [
    ...common,
    { key: "g", label: "G", get: (r) => r.skater!.goals },
    { key: "a", label: "A", get: (r) => r.skater!.assists },
    { key: "p", label: "P", get: (r) => r.skater!.goals + r.skater!.assists, show: (r) => <b>{r.skater!.goals + r.skater!.assists}</b> },
    { key: "pm", label: "+/-", get: (r) => r.skater!.plusMinus, show: (r) => signed(r.skater!.plusMinus) },
    { key: "sog", label: "SOG", get: (r) => r.skater!.shots },
    { key: "ixg", label: "ixG", get: (r) => r.skater!.ixg, show: (r) => num(r.skater!.ixg, 2) },
    { key: "hit", label: "HIT", get: (r) => r.skater!.hits },
    { key: "blk", label: "BLK", get: (r) => r.skater!.blocks },
    { key: "fo", label: "FO", get: (r) => r.skater!.fow, show: (r) => (r.skater!.fow + r.skater!.fol ? `${r.skater!.fow}-${r.skater!.fol}` : "–") },
    { key: "pim", label: "PIM", get: (r) => r.skater!.pim },
    { key: "toi", label: "TOI", get: (r) => r.skater!.toi, show: (r) => toi(r.skater!.toi) },
  ];

  // points (or saves %) per game as a strip of bars, most recent at the right
  const bars = log.slice(-60);
  const val = (r: LogRow) => (goalie ? (r.goalie?.shotsAgainst ? r.goalie.saves / r.goalie.shotsAgainst : 0) : r.skater!.goals + r.skater!.assists);
  const max = goalie ? 1 : Math.max(3, ...bars.map(val));
  return (
    <div className="card">
      <h3>Game log</h3>
      <div className="strip" aria-label={goalie ? "Save percentage by game" : "Points by game"}>
        {bars.map((r) => {
          const v = val(r);
          const h = goalie ? Math.max(4, ((v - 0.8) / 0.2) * 100) : (v / max) * 100;
          return <a key={r.game.id} href={`#game-${r.game.id}`} title={`${dayDate(season, r.game.day)}: ${goalie ? pct(v) : `${v} pts`}`}
                    style={{ height: `${Math.max(goalie ? 4 : v ? 8 : 3, Math.min(100, h))}%`, background: goalie ? (v >= 0.9 ? "var(--win)" : "var(--red)") : v ? "var(--blue)" : "var(--line)" }} />;
        })}
      </div>
      <p className="note">{goalie ? "Save % by game (green = .900 or better)" : "Points by game"}, last {bars.length} games. Click a bar or a date for the box score.</p>
      <SortTable rows={[...log].reverse()} cols={cols} rowKey={(r) => r.game.id} />
    </div>
  );
}
