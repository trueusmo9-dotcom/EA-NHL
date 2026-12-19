import { useMemo, useState, type ReactNode } from "react";
import {
  dateToDay, dayDate, dayToDate, overall, playerStats, playoffSeeds, ROUND_NAMES,
  type Series, type StandingRow, type StoredGame, type TeamBox, secondaryPos } from "../engine/index.js";
import type { Ctx } from "./App";
import { seasonLabel } from "./App";
import { recordWatch } from "./history";
import { Offers } from "./office";
import { AWARD_INFO } from "../engine/index.js";

// ------------------------------------------------------------------ helpers

export const toi = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
export const pct = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d).replace(/^0/, "") : "–");
export const ord = (n: number) => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] ?? ["th", "st", "nd", "rd"][n % 100] ?? "th");
export const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function Rating({ v }: { v: number }) {
  const hue = Math.max(0, Math.min(130, ((v - 35) / 45) * 130));
  return <span className="rating" style={{ background: `hsl(${hue} 65% 45% / .22)` }}>{v}</span>;
}

/** "East" -> "Eastern Conference"; "Eastern" stays "Eastern Conference". */
export const confName = (c: string) => `${c.endsWith("ern") ? c : `${c}ern`} Conference`;

/** Player name that opens the player's profile. */
export function PLink({ id, name }: { id: string; name: string }) {
  return <a className="plink" href={`#player-${id}`} onClick={(e) => e.stopPropagation()}>{name}</a>;
}

export interface Col<T> { key: string; label: string; get: (r: T) => number | string; show?: (r: T) => ReactNode; l?: boolean; asc?: boolean }

/** Table with click-to-sort column headers. */
export function SortTable<T>({ rows, cols, initial, rowKey, rowClass, onRow, limit }: {
  rows: T[]; cols: Col<T>[]; initial?: string; rowKey: (r: T) => string;
  rowClass?: (r: T, i: number) => string; onRow?: (r: T) => void; limit?: number;
}) {
  const [sort, setSort] = useState(initial ?? "");
  const col = cols.find((c) => c.key === sort);
  const sorted = col
    ? [...rows].sort((a, b) => {
        const x = col.get(a), y = col.get(b);
        return typeof x === "number" && typeof y === "number" ? (col.asc ? x - y : y - x) : String(x).localeCompare(String(y));
      })
    : rows;
  return (
    <div className="scroll">
      <table>
        <thead><tr>{cols.map((c) => (
          <th key={c.key} className={(c.l ? "l " : "") + (c.key === sort ? "sorted" : "")} data-sort tabIndex={0}
              onClick={() => setSort(c.key)} onKeyDown={(e) => e.key === "Enter" && setSort(c.key)}>{c.label}</th>
        ))}</tr></thead>
        <tbody>{sorted.slice(0, limit ?? sorted.length).map((r, i) => (
          <tr key={rowKey(r)} className={(rowClass?.(r, i) ?? "") + (onRow ? " click" : "")} onClick={onRow ? () => onRow(r) : undefined}>
            {cols.map((c) => <td key={c.key} className={c.l ? "l" : ""}>{c.show ? c.show(r) : c.get(r)}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function resultFor(g: StoredGame, teamId: string) {
  const me = g.home.teamId === teamId ? g.home : g.away;
  const opp = me === g.home ? g.away : g.home;
  const res = g.winner === teamId ? "W" : g.decidedIn === "REG" || g.playoff ? "L" : "O";
  return { me, opp, res, home: me === g.home };
}

export function sessionSet(k: string, v: string) {
  try { sessionStorage.setItem(k, v); } catch { /* storage unavailable */ }
}
export function sessionGet(k: string) {
  try { return sessionStorage.getItem(k); } catch { return null; }
}

function seriesStatus(ctx: Ctx, s: Series) {
  const ab = (id: string) => ctx.teams.get(id)!.abbrev;
  const hw = s.highWins, lw = s.lowWins;
  if (s.winner) return `${ab(s.winner)} wins ${Math.max(hw, lw)}-${Math.min(hw, lw)}`;
  if (hw === lw) return hw === 0 ? "Series starts" : `Series tied ${hw}-${lw}`;
  return hw > lw ? `${ab(s.high)} leads ${hw}-${lw}` : `${ab(s.low)} leads ${lw}-${hw}`;
}

function findSeries(ctx: Ctx, id?: string) {
  if (!id) return undefined;
  for (const round of ctx.season.playoffs) for (const s of round) if (s.id === id) return s;
  return undefined;
}

/** Where a team stands in the playoff race right now. */
function raceLine(ctx: Ctx, teamId: string): string {
  const seeds = playoffSeeds(ctx.season);
  const team = ctx.teams.get(teamId)!;
  const mine = seeds[team.conference]!.find((s) => s.teamId === teamId);
  const done = ctx.season.phase !== "regular";
  if (mine) return done ? `Made the playoffs as ${mine.seed}` : `Currently holds ${mine.seed}`;
  const wc2 = seeds[team.conference]!.find((s) => s.seed === "WC2")!;
  const pts = (id: string) => ctx.table.find((r) => r.team.id === id)!.pts;
  const back = pts(wc2.teamId) - pts(teamId);
  return done ? "Missed the playoffs" : `Out of a playoff spot, ${back} pt${back === 1 ? "" : "s"} back of WC2`;
}

// --------------------------------------------------------------------- home

export function Home({ ctx }: { ctx: Ctx }) {
  const { season, teams, table, stats, players, go } = ctx;
  const uid = season.userTeamId;
  const user = teams.get(uid)!;
  const row = table.find((r) => r.team.id === uid)!;
  const divRank = table.filter((r) => r.team.division === user.division).indexOf(row) + 1;
  const myGames = Object.values(season.results).filter((g) => g.home.teamId === uid || g.away.teamId === uid).sort((a, b) => a.day - b.day);
  const last = myGames[myGames.length - 1];
  const next = season.phase === "regular" ? season.schedule.find((g) => g.day >= season.currentDay && (g.home === uid || g.away === uid)) : undefined;
  const recordOf = (id: string) => { const r = table.find((x) => x.team.id === id)!; return `${r.w}-${r.l}-${r.otl}`; };
  const teamLeaders = [...stats.skaters.values()].filter((s) => s.teamId === uid).sort((a, b) => b.pts - a.pts || b.g - a.g).slice(0, 6);
  const lastDay = season.currentDay - 1;
  const scores = Object.values(season.results).filter((g) => g.day === lastDay);
  const injuries = Object.values(season.injuries).filter((i) => i.teamId === uid).sort((a, b) => b.daysLeft - a.daysLeft);
  const mySeries = season.playoffs.flat().filter((s) => s.high === uid || s.low === uid).pop();

  const off = !["regular", "playoffs"].includes(season.phase);
  const watch = recordWatch(ctx);
  const news = [...season.news].reverse().slice(0, 14);
  return (
    <>
      {season.phase === "done" && (
        <div className="banner">{teams.get(season.champion!)!.name} are the champions! {season.champion === uid ? "That's your team." : ""}</div>
      )}
      {off && <OffseasonPanel ctx={ctx} />}
      {(season.offerSheets ?? []).some((x) => x.teamId === uid) && <div className="banner">One of your RFAs signed an offer sheet. <a href="#contracts" style={{ color: "#fff" }}>Match it or take the picks</a></div>}
      {Object.entries(season.ltir ?? {}).some(([id, x]) => x.teamId === uid && !season.injuries[id]) && <div className="banner">A player on LTIR is healthy but you need cap room to activate him. <a href="#contracts" style={{ color: "#fff" }}>Contracts</a></div>}
      {(season.offers ?? []).length > 0 && <section className="card" style={{ marginBottom: 20 }}><h3>Trade offers</h3><Offers ctx={ctx} compact /></section>}
      {season.phase === "done" && season.awards && (
        <section className="card" style={{ marginBottom: 20 }}>
          <h3>{seasonLabel(season.year)} awards</h3>
          <div className="awards">{season.awards.map((a) => (
            <div key={a.award}><b>{a.award}</b><span className="note">{AWARD_INFO[a.award]}</span>
              <span>{a.playerId ? <PLink id={a.playerId} name={a.name} /> : a.name} <span className="note">{teams.get(a.teamId)?.abbrev} · {a.value}</span></span></div>
          ))}</div>
        </section>
      )}
      {season.phase === "preseason" && season.camp && (
        <section className="card" style={{ marginBottom: 20 }}>
          <h3>Training camp: {user.abbrev} rating changes</h3>
          <p className="note">Everyone is a year older. Young players grew toward their potential; veterans may have slipped. Your development coach ({user.staff?.dev.rating}) and goalie coach ({user.staff?.goalie.rating}) shaped this.</p>
          <div className="camp">{season.camp.filter((c) => c.teamId === uid).slice(0, 16).map((c) => (
            <span key={c.playerId} className={c.delta > 0 ? "up" : "down"}><PLink id={c.playerId} name={c.name} /> {c.delta > 0 ? `+${c.delta}` : c.delta} → {c.ovr}</span>
          ))}</div>
        </section>
      )}
      <section className="hero">
        <div className="card">
          <h2>{user.name}</h2>
          <div className="rec">
            <div><div className="big">{row.w}-{row.l}-{row.otl}</div><div className="lbl">Record</div></div>
            <div><div className="big">{row.pts}</div><div className="lbl">Points · {ord(divRank)} in {user.division}</div></div>
          </div>
          <p style={{ margin: "0 0 6px", fontWeight: 600 }}>{raceLine(ctx, uid)}</p>
          <p className="note">Goals {row.gf} for, {row.ga} against · PP {pct(row.ppg / row.ppo * 100, 1)}% · PK {pct(100 - row.pkga / row.pko * 100, 1)}% · Streak {row.streak}</p>
          <h3>Last 10</h3>
          <div className="form">
            {myGames.slice(-10).map((g) => {
              const r = resultFor(g, uid);
              return <a key={g.id} href={`#game-${g.id}`} className={`chip ${r.res}`} title={`${r.home ? "vs" : "@"} ${teams.get(r.opp.teamId)!.abbrev}`}>{r.res === "O" ? "OTL" : r.res} {r.me.goals}-{r.opp.goals}</a>;
            })}
            {!myGames.length && <span className="note">No games played yet. Use Sim day to start the season.</span>}
          </div>
        </div>
        <div className="card">
          {next ? (
            <>
              <h3>Next game · {dayDate(season, next.day)}</h3>
              <div className="match">
                <div><div className="tm">{teams.get(next.away)!.name}</div><div className="lbl">{recordOf(next.away)}</div></div>
                <div className="sc">@</div>
                <div><div className="tm">{teams.get(next.home)!.name}</div><div className="lbl">{recordOf(next.home)}</div></div>
              </div>
            </>
          ) : mySeries ? (
            <>
              <h3>{ROUND_NAMES[mySeries.round - 1]}</h3>
              <div className="match">
                <div><div className="tm">{teams.get(mySeries.high)!.name}</div><div className="sc">{mySeries.highWins}</div></div>
                <div className="lbl">vs</div>
                <div><div className="tm">{teams.get(mySeries.low)!.name}</div><div className="sc">{mySeries.lowWins}</div></div>
              </div>
              <p style={{ textAlign: "center", fontWeight: 600 }}>{seriesStatus(ctx, mySeries)}</p>
            </>
          ) : <h3>{season.phase === "regular" ? "No games left" : "Your season is over"}</h3>}
          {last && (() => {
            const r = resultFor(last, uid);
            const how = r.res === "W" ? "Won" : last.decidedIn === "REG" ? "Lost" : `Lost in ${last.decidedIn}`;
            return (
              <p style={{ marginTop: 20 }}>Last game: <a href={`#game-${last.id}`}><b>{how} {r.me.goals}-{r.opp.goals}</b> {r.home ? "vs" : "at"} {teams.get(r.opp.teamId)!.name}{last.decidedIn !== "REG" && r.res === "W" ? ` (${last.decidedIn})` : ""}</a></p>
            );
          })()}
          <h3 style={{ marginTop: 16 }}>Injuries</h3>
          {injuries.length ? injuries.map((i) => (
            <p key={i.playerId} style={{ margin: "4px 0" }}>
              <PLink id={i.playerId} name={players.get(i.playerId)!.name} /> <span className="note">{players.get(i.playerId)!.position} · {i.kind} · out {i.daysLeft} more day{i.daysLeft === 1 ? "" : "s"}</span>
            </p>
          )) : <p className="note">Everyone's healthy.</p>}
        </div>
      </section>

      {(watch.length > 0 || news.length > 0) && (
        <section className="grid" style={{ marginBottom: 20 }}>
          {watch.length > 0 && <div className="card"><h3>Record watch</h3>{watch.map((w) => <p key={w.text} style={{ margin: "6px 0" }}>{w.text}</p>)}</div>}
          {news.length > 0 && <div className="card"><h3>League news</h3>
            <div className="news">{news.map((n, i) => <p key={i} className={n.teamId === uid ? "mine" : ""}><span className="note">{n.year !== season.year ? seasonLabel(n.year) + " · " : ""}{n.off ? "Off-season" : dayDate(season, n.day)}</span> {n.text}</p>)}</div>
          </div>}
        </section>
      )}
      <section className="grid">
        <div className="card">
          <h3>{user.division} division</h3>
          <table>
            <thead><tr><th className="l">Team</th><th>GP</th><th>W-L-OTL</th><th>PTS</th></tr></thead>
            <tbody>{table.filter((r) => r.team.division === user.division).map((r) => (
              <tr key={r.team.id} className={r.team.id === uid ? "you" : ""}>
                <td className="l">{r.team.name}</td><td>{r.gp}</td><td>{r.w}-{r.l}-{r.otl}</td><td className="pts">{r.pts}</td>
              </tr>
            ))}</tbody>
          </table>
          <button style={{ marginTop: 8 }} onClick={() => go("standings")}>Full standings</button>
        </div>
        <div className="card">
          <h3>{user.abbrev} scoring leaders</h3>
          {teamLeaders.length ? (
            <table>
              <thead><tr><th className="l">Player</th><th>GP</th><th>G</th><th>A</th><th>P</th><th>+/-</th></tr></thead>
              <tbody>{teamLeaders.map((s) => (
                <tr key={s.playerId}><td className="l"><PLink id={s.playerId} name={players.get(s.playerId)!.name} /></td><td>{s.gp}</td><td>{s.g}</td><td>{s.a}</td><td className="pts">{s.pts}</td><td>{signed(s.pm)}</td></tr>
              ))}</tbody>
            </table>
          ) : <p className="note">Stats appear once games are played.</p>}
          <h3 style={{ marginTop: 20 }}>{lastDay >= 0 ? `Scores · ${dayDate(season, lastDay)}` : "Scores"}</h3>
          {scores.length ? scores.map((g) => <ScoreLine key={g.id} ctx={ctx} g={g} />) : <p className="note">No games that day.</p>}
          {lastDay >= 0 && <button style={{ marginTop: 8 }} onClick={() => go("schedule")}>Full schedule</button>}
        </div>
      </section>
    </>
  );
}

const STEPS: [string, string, string][] = [
  ["done", "Season review", "Awards are in. Start the off-season to archive the year and set up the draft."],
  ["draft", "Draft", "Lottery, then 7 rounds. Pick when you're on the clock, or sim to your pick."],
  ["resign", "Re-sign players", "Your expiring contracts are on the Contracts screen."],
  ["freeagency", "Free agency", "Make offers on the Free agents screen. Trades are open too."],
  ["preseason", "Training camp", "Players develop and age. Set your lines, then start the season."],
];

function OffseasonPanel({ ctx }: { ctx: Ctx }) {
  const at = STEPS.findIndex(([k]) => k === ctx.season.phase);
  const links: Record<string, string> = { draft: "draft", resign: "contracts", freeagency: "freeagents", preseason: "lines", done: "history" };
  return (
    <section className="card steps" style={{ marginBottom: 20 }}>
      <h3>Off-season</h3>
      <ol>{STEPS.map(([k, title, text], i) => (
        <li key={k} className={i < at ? "past" : i === at ? "now" : ""}>
          <b>{title}</b>{i === at && <><span>{text}</span><a href={`#${links[k]}`}>Go there</a></>}
        </li>
      ))}</ol>
      <p className="note" style={{ margin: 0 }}>Use the button at the top right to move to the next step.</p>
    </section>
  );
}

function ScoreLine({ ctx, g }: { ctx: Ctx; g: StoredGame }) {
  const a = ctx.teams.get(g.away.teamId)!, h = ctx.teams.get(g.home.teamId)!;
  const w = (id: string) => (g.winner === id ? { fontWeight: 700 } : { color: "var(--muted)" });
  return (
    <a href={`#game-${g.id}`} style={{ display: "flex", gap: 10, padding: "6px 0", borderBottom: "1px solid var(--line)", textDecoration: "none" }}>
      <span style={{ flex: 1, ...w(a.id) }}>{a.abbrev} {g.away.goals}</span>
      <span style={{ flex: 1, ...w(h.id) }}>{h.abbrev} {g.home.goals}</span>
      <span className="note">{g.decidedIn === "REG" ? "Final" : `Final/${g.decidedIn}`}</span>
    </a>
  );
}

// ---------------------------------------------------------------- standings

type View = "division" | "wildcard" | "conference" | "league";

export function Standings({ ctx }: { ctx: Ctx }) {
  const { table, season } = ctx;
  const [view, setView] = useState<View>(() => (sessionGet("standView") as View) ?? "division");
  const pick = (v: View) => { setView(v); sessionSet("standView", v); };
  const seeds = playoffSeeds(season);
  const seedOf = new Map(Object.values(seeds).flat().map((s) => [s.teamId, s.seed]));
  const clinched = season.phase !== "regular";

  const cols: Col<StandingRow>[] = [
    { key: "team", label: "Team", l: true, get: (r) => r.team.name, show: (r) => <>{clinched && seedOf.has(r.team.id) ? <b className="note">x – </b> : null}{r.team.name}</> },
    { key: "gp", label: "GP", get: (r) => r.gp },
    { key: "w", label: "W", get: (r) => r.w },
    { key: "l", label: "L", get: (r) => r.l },
    { key: "otl", label: "OTL", get: (r) => r.otl },
    { key: "pts", label: "PTS", get: (r) => r.pts, show: (r) => <b>{r.pts}</b> },
    { key: "ppct", label: "P%", get: (r) => (r.gp ? r.pts / (2 * r.gp) : 0), show: (r) => (r.gp ? pct(r.pts / (2 * r.gp)) : "–") },
    { key: "rw", label: "RW", get: (r) => r.rw },
    { key: "row", label: "ROW", get: (r) => r.row },
    { key: "gf", label: "GF", get: (r) => r.gf },
    { key: "ga", label: "GA", get: (r) => r.ga, asc: true },
    { key: "diff", label: "DIFF", get: (r) => r.gf - r.ga, show: (r) => signed(r.gf - r.ga) },
    { key: "home", label: "HOME", get: (r) => r.home },
    { key: "away", label: "AWAY", get: (r) => r.away },
    { key: "pp", label: "PP%", get: (r) => (r.ppo ? r.ppg / r.ppo : 0), show: (r) => (r.ppo ? (100 * r.ppg / r.ppo).toFixed(1) : "–") },
    { key: "pk", label: "PK%", get: (r) => (r.pko ? 1 - r.pkga / r.pko : 0), show: (r) => (r.pko ? (100 - 100 * r.pkga / r.pko).toFixed(1) : "–") },
    { key: "l10", label: "L10", get: (r) => r.last10 },
    { key: "strk", label: "STRK", get: (r) => r.streak },
  ];
  const you = (r: StandingRow) => (r.team.id === season.userTeamId ? "you" : "");
  const open = (r: StandingRow) => { sessionSet("roster", r.team.id); ctx.go("roster"); };
  const tableOf = (rows: StandingRow[], cutAfter?: number, key = "") => (
    <SortTable key={key} rows={rows} cols={cols} rowKey={(r) => r.team.id} onRow={open}
      rowClass={(r, i) => `${you(r)} ${cutAfter !== undefined && i === cutAfter ? "cut" : ""}`} />
  );
  const confs = [...new Set(season.teams.map((t) => t.conference))];
  const divsOf = (c: string) => [...new Set(season.teams.filter((t) => t.conference === c).map((t) => t.division))];

  let body: ReactNode;
  if (view === "league") body = tableOf(table, undefined, "league");
  else if (view === "conference") body = confs.map((c) => (
    <div key={c} style={{ marginBottom: 24 }}><h3>{confName(c)}</h3>{tableOf(table.filter((r) => r.team.conference === c), undefined, c)}</div>
  ));
  else if (view === "division") body = confs.flatMap((c) => divsOf(c)).map((d) => (
    <div key={d} style={{ marginBottom: 24 }}><h3>{d}</h3>{tableOf(table.filter((r) => r.team.division === d), 2, d)}</div>
  ));
  else body = confs.map((c) => {
    const conf = table.filter((r) => r.team.conference === c);
    const top = new Set(seeds[c]!.filter((s) => !s.seed.startsWith("WC")).map((s) => s.teamId));
    return (
      <div key={c} style={{ marginBottom: 32 }}>
        <h2 style={{ fontSize: 28 }}>{confName(c)}</h2>
        {divsOf(c).map((d) => (
          <div key={d} style={{ marginBottom: 16 }}><h3>{d}</h3>{tableOf(conf.filter((r) => r.team.division === d && top.has(r.team.id)), undefined, d)}</div>
        ))}
        <h3>Wild card</h3>
        {tableOf(conf.filter((r) => !top.has(r.team.id)), 1, c + "wc")}
      </div>
    );
  });

  return (
    <>
      <h2>Standings</h2>
      <div className="bar seg">
        {(["division", "wildcard", "conference", "league"] as View[]).map((v) => (
          <button key={v} className={view === v ? "on" : ""} onClick={() => pick(v)}>{v === "wildcard" ? "Wild card" : v[0]!.toUpperCase() + v.slice(1)}</button>
        ))}
      </div>
      <p className="note">Top 3 in each division plus 2 wild cards per conference make the playoffs; the red line marks the cutoff in the Division and Wild card views. Click a column to sort, or a team to see its roster.{clinched ? " x = made the playoffs." : ""}</p>
      {body}
    </>
  );
}

// ----------------------------------------------------------------- schedule

export function Schedule({ ctx }: { ctx: Ctx }) {
  const { season, teams } = ctx;
  const uid = season.userTeamId;
  const lastDay = Math.max(season.dayCount, season.currentDay) - 1;
  const focus = Math.max(0, Math.min(lastDay, season.currentDay - 1));
  const [mode, setMode] = useState<"mine" | "league">(() => (sessionGet("calMode") === "league" ? "league" : "mine"));
  const [sel, setSel] = useState(focus);
  const first = dayToDate(season, 0), end = dayToDate(season, lastDay);
  const months: [number, number][] = [];
  for (let y = first.getFullYear(), m = first.getMonth(); y < end.getFullYear() || (y === end.getFullYear() && m <= end.getMonth()); m === 11 ? (y++, m = 0) : m++) months.push([y, m]);
  const focusDate = dayToDate(season, sel);
  const [mi, setMi] = useState(() => Math.max(0, months.findIndex(([y, m]) => y === focusDate.getFullYear() && m === focusDate.getMonth())));
  const [year, month] = months[Math.min(mi, months.length - 1)]!;
  const setModeSaved = (v: "mine" | "league") => { setMode(v); sessionSet("calMode", v); };

  // every game, scheduled or played, indexed by day
  type G = { id: string; day: number; home: string; away: string };
  const byDay = useMemo(() => {
    const m = new Map<number, G[]>();
    const add = (g: G) => (m.get(g.day) ?? m.set(g.day, []).get(g.day)!).push(g);
    season.schedule.forEach(add);
    Object.values(season.results).filter((r) => r.playoff).forEach((r) => add({ id: r.id, day: r.day, home: r.home.teamId, away: r.away.teamId }));
    return m;
  }, [season, season.currentDay]);

  // calendar grid: leading blanks, then each date of the month
  const startDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(startDow).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const monthName = new Date(year, month, 1).toLocaleDateString("en-CA", { month: "long", year: "numeric" });

  const cell = (date: number) => {
    const day = dateToDay(season, new Date(year, month, date));
    const games = byDay.get(day) ?? [];
    const isToday = day === season.currentDay && season.phase !== "done";
    const cls = ["cd", isToday ? "today" : "", day === sel ? "sel" : "", day < 0 || day > lastDay ? "off" : ""].join(" ");
    let body: ReactNode = null;
    if (mode === "mine") {
      const g = games.find((x) => x.home === uid || x.away === uid);
      if (g) {
        const r = season.results[g.id];
        const opp = teams.get(g.home === uid ? g.away : g.home)!;
        const x = r ? resultFor(r, uid) : null;
        body = (
          <>
            <span className="opp">{g.home === uid ? "vs" : "@"} {opp.abbrev}</span>
            {x ? <span className={`res ${x.res}`}>{x.res === "O" ? "OTL" : x.res} {x.me.goals}-{x.opp.goals}{r!.decidedIn !== "REG" ? <small> {r!.decidedIn}</small> : null}</span>
               : <span className="note">{g.home === uid ? "Home" : "Away"}</span>}
            {r?.playoff && <span className="po">Playoffs</span>}
          </>
        );
      }
    } else if (games.length) {
      const played = games.filter((g) => season.results[g.id]).length;
      body = <span className="cnt">{played ? `${played}/${games.length} played` : `${games.length} game${games.length === 1 ? "" : "s"}`}</span>;
    }
    const clickable = day >= 0 && day <= lastDay;
    const mine = mode === "mine" ? games.find((x) => x.home === uid || x.away === uid) : undefined;
    const onClick = () => {
      if (!clickable) return;
      if (mine && season.results[mine.id]) ctx.go(`game-${mine.id}`);
      else setSel(day);
    };
    return (
      <button key={date} className={cls} onClick={onClick} disabled={!clickable} aria-label={dayDate(season, Math.max(0, day))}>
        <span className="dn">{date}</span>{body}
      </button>
    );
  };

  const selGames = byDay.get(sel) ?? [];
  const record = ctx.table.find((r) => r.team.id === uid)!;

  return (
    <>
      <h2>Schedule</h2>
      <div className="bar">
        <span className="seg">
          <button className={mode === "mine" ? "on" : ""} onClick={() => setModeSaved("mine")}>{teams.get(uid)!.abbrev} games</button>{" "}
          <button className={mode === "league" ? "on" : ""} onClick={() => setModeSaved("league")}>Whole league</button>
        </span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          <button onClick={() => setMi(Math.max(0, mi - 1))} disabled={mi === 0} aria-label="Previous month">‹</button>
          <b className="mon">{monthName}</b>
          <button onClick={() => setMi(Math.min(months.length - 1, mi + 1))} disabled={mi >= months.length - 1} aria-label="Next month">›</button>
        </span>
      </div>
      <div className="cal">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <span key={d} className="dow">{d}</span>)}
        {cells.map((c, i) => (c === null ? <span key={`b${i}`} /> : cell(c)))}
      </div>
      <p className="note">
        {mode === "mine"
          ? `Record ${record.w}-${record.l}-${record.otl}. Click a played game for its box score, or any day to see the league's games below. Today is outlined in red.`
          : "Click a day to see its games. Today is outlined in red."}
        {season.phase === "playoffs" ? " Playoff games appear as they're scheduled each day." : ""}
      </p>

      <h3 style={{ marginTop: 20 }}>{dayDate(season, sel)}{sel >= season.dayCount ? " · Playoffs" : ""}</h3>
      {!selGames.length && <p className="note">No games on this day.</p>}
      <div className="grid">
        {selGames.map((g) => {
          const r = season.results[g.id];
          const a = teams.get(g.away)!, h = teams.get(g.home)!;
          const you = g.home === uid || g.away === uid;
          return (
            <div key={g.id} className="card" style={you ? { background: "var(--you)" } : undefined}>
              <div className="match">
                <div><div className="tm">{a.abbrev}</div><div className="lbl">{a.name}</div></div>
                <div className="sc" style={{ fontSize: 40 }}>{r ? `${r.away.goals}–${r.home.goals}` : "@"}</div>
                <div><div className="tm">{h.abbrev}</div><div className="lbl">{h.name}</div></div>
              </div>
              <p className="note" style={{ textAlign: "center", margin: "10px 0 0" }}>
                {r ? <a href={`#game-${g.id}`}>{r.decidedIn === "REG" ? "Final" : `Final/${r.decidedIn}`} · box score</a> : "Not played yet"}
              </p>
            </div>
          );
        })}
      </div>
    </>
  );
}

// ----------------------------------------------------------------- playoffs

export function Playoffs({ ctx }: { ctx: Ctx }) {
  const { season, teams } = ctx;
  const [open, setOpen] = useState<string | null>(null);
  const name = (id: string) => teams.get(id)!.name;

  if (season.phase === "regular") {
    const seeds = playoffSeeds(season);
    const pts = (id: string) => ctx.table.find((r) => r.team.id === id)!.pts;
    return (
      <>
        <h2>Playoff picture</h2>
        <p className="note">If the season ended today. Top 3 in each division plus 2 wild cards per conference; best-of-7 series.</p>
        <div className="grid">
          {Object.entries(seeds).map(([conf, list]) => (
            <div key={conf} className="card">
              <h3>{confName(conf)}</h3>
              <table><tbody>{list.map((s) => (
                <tr key={s.teamId} className={s.teamId === season.userTeamId ? "you" : ""}>
                  <td className="l" style={{ width: 60 }}><b>{s.seed}</b></td><td className="l">{name(s.teamId)}</td><td className="pts">{pts(s.teamId)} pts</td>
                </tr>
              ))}</tbody></table>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      {season.champion && <div className="banner">{name(season.champion)} win the championship!</div>}
      <h2>Playoffs</h2>
      <div className="bracket">
        {season.playoffs.map((round, i) => (
          <div key={i}>
            <h3>{ROUND_NAMES[i]}</h3>
            {round.map((s) => {
              const isOpen = open === s.id;
              const you = s.high === season.userTeamId || s.low === season.userTeamId;
              const line = (id: string, seed: string, wins: number) => (
                <div className={`sr ${s.winner === id ? "won" : s.winner ? "lost" : ""}`}>
                  <span className="sd">{seed}</span><span>{teams.get(id)!.name}</span><b>{wins}</b>
                </div>
              );
              return (
                <div key={s.id} className="series" style={you ? { background: "var(--you)" } : undefined}>
                  <button className="sbtn" onClick={() => setOpen(isOpen ? null : s.id)} aria-expanded={isOpen}>
                    {line(s.high, s.highSeed, s.highWins)}
                    {line(s.low, s.lowSeed, s.lowWins)}
                    <span className="note">{seriesStatus(ctx, s)}</span>
                  </button>
                  {isOpen && s.games.map((gid, k) => {
                    const g = season.results[gid]!;
                    return (
                      <a key={gid} href={`#game-${gid}`} className="sg">
                        Game {k + 1}: {teams.get(g.away.teamId)!.abbrev} {g.away.goals} @ {teams.get(g.home.teamId)!.abbrev} {g.home.goals}{g.decidedIn !== "REG" ? " (OT)" : ""}
                      </a>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="note">Click a series to see its games. Playoff stats are under Leaders.</p>
    </>
  );
}

// ------------------------------------------------------------------- roster

export function Roster({ ctx }: { ctx: Ctx }) {
  const { season, teams, stats } = ctx;
  const [tid, setTid] = useState(() => {
    const s = sessionGet("roster");
    return s && teams.has(s) ? s : season.userTeamId;
  });
  const team = teams.get(tid)!;
  const name = (id: string) => [...team.players, ...(team.reserves ?? [])].find((p) => p.id === id)?.name ?? "—";
  const lu = team.lineup;
  const skaters = team.players.filter((p) => p.skater);
  const goalies = team.players.filter((p) => p.goalie);
  type P = (typeof skaters)[number];
  const st = (p: P) => stats.skaters.get(p.id);
  const n = (p: P, f: "gp" | "g" | "a" | "pts" | "pm" | "pim" | "sog" | "ppg") => st(p)?.[f] ?? 0;
  const status = (p: P) => {
    const inj = season.injuries[p.id];
    if (inj) return <span className="tag bad" title={`${inj.kind}, out ${inj.daysLeft} more days`}>INJ {inj.daysLeft}d</span>;
    if (p.callup) return <span className="tag">Call-up</span>;
    return null;
  };

  const cols: Col<P>[] = [
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <><PLink id={p.id} name={p.name} /> {status(p)}{p.form && <span className={`tag form ${p.form.kind}`} title={p.form.why ? `Since ${p.form.why}` : undefined}>{p.form.kind === "hot" ? "HOT" : "COLD"}</span>}</> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position, show: (p) => <>{p.position}{secondaryPos(p) ? <span className="note">/{secondaryPos(p)}</span> : null}</> },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: (p) => overall(p), show: (p) => <Rating v={overall(p)} /> },
    { key: "sht", label: "SHT", get: (p) => p.skater!.shooting, show: (p) => <Rating v={p.skater!.shooting} /> },
    { key: "pas", label: "PAS", get: (p) => p.skater!.passing, show: (p) => <Rating v={p.skater!.passing} /> },
    { key: "ska", label: "SKA", get: (p) => p.skater!.skating, show: (p) => <Rating v={p.skater!.skating} /> },
    { key: "def", label: "DEF", get: (p) => p.skater!.defense, show: (p) => <Rating v={p.skater!.defense} /> },
    { key: "phy", label: "PHY", get: (p) => p.skater!.physical, show: (p) => <Rating v={p.skater!.physical} /> },
    { key: "fo", label: "FO", get: (p) => p.skater!.faceoffs ?? 0, show: (p) => <Rating v={p.skater!.faceoffs ?? 0} /> },
    { key: "dis", label: "DIS", get: (p) => p.skater!.discipline, show: (p) => <Rating v={p.skater!.discipline} /> },
    { key: "end", label: "END", get: (p) => p.skater!.endurance, show: (p) => <Rating v={p.skater!.endurance} /> },
    { key: "gp", label: "GP", get: (p) => n(p, "gp") },
    { key: "g", label: "G", get: (p) => n(p, "g") },
    { key: "a", label: "A", get: (p) => n(p, "a") },
    { key: "pts", label: "P", get: (p) => n(p, "pts"), show: (p) => <b>{n(p, "pts")}</b> },
    { key: "pm", label: "+/-", get: (p) => n(p, "pm"), show: (p) => signed(n(p, "pm")) },
    { key: "pim", label: "PIM", get: (p) => n(p, "pim") },
    { key: "sog", label: "SOG", get: (p) => n(p, "sog") },
    { key: "toi", label: "TOI/GP", get: (p) => (st(p)?.gp ? st(p)!.toi / st(p)!.gp : 0), show: (p) => (st(p)?.gp ? toi(st(p)!.toi / st(p)!.gp) : "–") },
    { key: "sal", label: "Salary", get: (p) => p.contract?.salary ?? 0, show: (p) => (p.contract ? `$${p.contract.salary.toFixed(2)}M×${Math.max(0, p.contract.years)}` : "–") },
  ];

  type G = (typeof goalies)[number];
  const gs = (p: G) => stats.goalies.get(p.id);
  const gcols: Col<G>[] = [
    { key: "name", label: "Goalie", l: true, get: (p) => p.name, show: (p) => <><PLink id={p.id} name={p.name} /> {status(p)}</> },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: (p) => overall(p), show: (p) => <Rating v={overall(p)} /> },
    { key: "gt", label: "GTD", get: (p) => p.goalie!.goaltending, show: (p) => <Rating v={p.goalie!.goaltending} /> },
    { key: "reb", label: "REB", get: (p) => p.goalie!.rebound, show: (p) => <Rating v={p.goalie!.rebound} /> },
    { key: "gp", label: "GP", get: (p) => gs(p)?.gp ?? 0 },
    { key: "gs", label: "GS", get: (p) => gs(p)?.gs ?? 0 },
    { key: "rec", label: "W-L-OTL", get: (p) => gs(p)?.w ?? 0, show: (p) => (gs(p) ? `${gs(p)!.w}-${gs(p)!.l}-${gs(p)!.otl}` : "–") },
    { key: "sv", label: "SV%", get: (p) => (gs(p)?.sa ? gs(p)!.sv / gs(p)!.sa : 0), show: (p) => (gs(p)?.sa ? pct(gs(p)!.sv / gs(p)!.sa) : "–") },
    { key: "gaa", label: "GAA", get: (p) => (gs(p)?.toi ? gs(p)!.ga * 3600 / gs(p)!.toi : 99), show: (p) => (gs(p)?.toi ? (gs(p)!.ga * 3600 / gs(p)!.toi).toFixed(2) : "–"), asc: true },
    { key: "so", label: "SO", get: (p) => gs(p)?.so ?? 0 },
  ];

  return (
    <>
      <div className="bar">
        <h2 style={{ margin: 0, marginRight: "auto" }}>{team.name}</h2>
        <select value={tid} onChange={(e) => { setTid(e.target.value); sessionSet("roster", e.target.value); }} aria-label="Team">
          {season.teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.id === season.userTeamId ? " (you)" : ""}</option>)}
        </select>
      </div>
      <p className="note" style={{ marginTop: -8 }}>{confName(team.conference)} · {team.division} division</p>
      <div className="grid" style={{ marginBottom: 20 }}>
        <div className="card lines">
          <h3>Forward lines</h3>
          {lu.forwardLines.map((l, i) => <div key={i}><span>Line {i + 1}</span>{l.map((id) => <span key={id}>{name(id)}</span>)}</div>)}
        </div>
        <div className="card lines">
          <h3>Defence &amp; goalies</h3>
          {lu.defencePairs.map((p, i) => <div key={i}><span>Pair {i + 1}</span>{p.map((id) => <span key={id}>{name(id)}</span>)}<span /></div>)}
          <div><span>Goalies</span><span>{name(lu.startingGoalie)}</span><span className="note">{name(lu.backupGoalie)} (backup)</span><span /></div>
          <p className="note" style={{ margin: 0 }}>Lines from the last game. Change them on the Lines tab.</p>
        </div>
      </div>
      <h3>Skaters</h3>
      <SortTable rows={skaters} cols={cols} initial="ovr" rowKey={(p) => p.id} />
      <h3 style={{ marginTop: 24 }}>Goalies</h3>
      <SortTable rows={goalies} cols={gcols} initial="ovr" rowKey={(p) => p.id} />
      <h3 style={{ marginTop: 24 }}>Minors &amp; prospects</h3>
      {(team.reserves ?? []).length ? (
        <SortTable rows={team.reserves ?? []} initial="ovr" rowKey={(p) => p.id} cols={[
          { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
          { key: "pos", label: "Pos", l: true, get: (p) => p.position },
          { key: "age", label: "Age", get: (p) => p.age },
          { key: "ovr", label: "OVR", get: (p) => overall(p), show: (p) => <Rating v={overall(p)} /> },
          { key: "draft", label: "Drafted", l: true, get: (p) => p.draft?.year ?? 0, show: (p) => (p.draft ? `${p.draft.year} R${p.draft.round} #${p.draft.pick}` : "–") },
          { key: "con", label: "Contract", l: true, get: (p) => p.contract?.salary ?? 0, show: (p) => (p.contract ? `$${p.contract.salary.toFixed(2)}M×${Math.max(0, p.contract.years)}` : "Unsigned") },
        ]} />
      ) : <p className="note">Nobody in the minors.</p>}
      <p className="note">Ratings: SHT shooting · PAS passing · SKA skating · DEF defence · PHY physical · DIS discipline · END endurance · GTD goaltending · REB rebound control. 50 is an average NHL regular.</p>
    </>
  );
}

// ------------------------------------------------------------------ leaders

export function Leaders({ ctx }: { ctx: Ctx }) {
  const { players, teams, season } = ctx;
  const [po, setPo] = useState(season.phase !== "regular" && sessionGet("leadersPo") === "1");
  const stats = useMemo(() => (po ? playerStats(season, true) : ctx.stats), [po, season, ctx.stats]);
  const sk = [...stats.skaters.values()];
  const maxGp = Math.max(0, ...sk.map((s) => s.gp));
  const gl = [...stats.goalies.values()].filter((g) => g.gp >= Math.max(1, Math.floor(maxGp / 3)));
  const who = (id: string) => {
    const p = players.get(id)!;
    return <><PLink id={id} name={p.name} /> <span className="note">{teams.get(p.teamId)!.abbrev} · {p.position}</span></>;
  };
  const board = (title: string, rows: { id: string; v: ReactNode; team: string }[]) => (
    <div className="card" key={title}>
      <h3>{title}</h3>
      {rows.length ? (
        <table><tbody>{rows.map((r, i) => (
          <tr key={r.id} className={r.team === season.userTeamId ? "you" : ""}>
            <td className="l" style={{ width: 28 }}>{i + 1}</td><td className="l">{who(r.id)}</td><td className="pts">{r.v}</td>
          </tr>
        ))}</tbody></table>
      ) : <p className="note">No games played yet.</p>}
    </div>
  );
  const top = <T,>(arr: T[], f: (x: T) => number, asc = false) => [...arr].sort((a, b) => (asc ? f(a) - f(b) : f(b) - f(a))).slice(0, 10);
  const set = (v: boolean) => { setPo(v); sessionSet("leadersPo", v ? "1" : "0"); };

  return (
    <>
      <h2>League leaders</h2>
      <div className="bar seg">
        <button className={po ? "" : "on"} onClick={() => set(false)}>Regular season</button>
        <button className={po ? "on" : ""} disabled={season.phase === "regular"} onClick={() => set(true)}>Playoffs</button>
      </div>
      <div className="grid">
        {board("Points", top(sk, (s) => s.pts + s.g / 1000).map((s) => ({ id: s.playerId, team: s.teamId, v: s.pts })))}
        {board("Goals", top(sk, (s) => s.g).map((s) => ({ id: s.playerId, team: s.teamId, v: s.g })))}
        {board("Assists", top(sk, (s) => s.a).map((s) => ({ id: s.playerId, team: s.teamId, v: s.a })))}
        {board("Plus/minus", top(sk, (s) => s.pm).map((s) => ({ id: s.playerId, team: s.teamId, v: signed(s.pm) })))}
        {board("Power-play goals", top(sk, (s) => s.ppg).map((s) => ({ id: s.playerId, team: s.teamId, v: s.ppg })))}
        {board("Game-winning goals", top(sk, (s) => s.gwg).map((s) => ({ id: s.playerId, team: s.teamId, v: s.gwg })))}
        {board("Save %", top(gl, (g) => (g.sa ? g.sv / g.sa : 0)).map((g) => ({ id: g.playerId, team: g.teamId, v: pct(g.sv / g.sa) })))}
        {board("Goals-against average", top(gl, (g) => g.ga * 3600 / g.toi, true).map((g) => ({ id: g.playerId, team: g.teamId, v: (g.ga * 3600 / g.toi).toFixed(2) })))}
        {board("Wins", top(gl, (g) => g.w).map((g) => ({ id: g.playerId, team: g.teamId, v: g.w })))}
        {board("Shutouts", top(gl, (g) => g.so).map((g) => ({ id: g.playerId, team: g.teamId, v: g.so })))}
        {board("Goals saved above expected", top(gl, (g) => g.xga - g.ga).map((g) => ({ id: g.playerId, team: g.teamId, v: signed(Number((g.xga - g.ga).toFixed(1))) })))}
        {board("Expected goals (ixG)", top(sk, (s) => s.ixg).map((s) => ({ id: s.playerId, team: s.teamId, v: s.ixg.toFixed(1) })))}
        {board("Shot attempt share (CF%)", top(sk.filter((s) => s.gp >= maxGp / 2), (s) => s.cf / Math.max(1, s.cf + s.ca)).map((s) => ({ id: s.playerId, team: s.teamId, v: (100 * s.cf / Math.max(1, s.cf + s.ca)).toFixed(1) })))}
        {board("Hits", top(sk, (s) => s.hits).map((s) => ({ id: s.playerId, team: s.teamId, v: s.hits })))}
        {board("Blocked shots", top(sk, (s) => s.blocks).map((s) => ({ id: s.playerId, team: s.teamId, v: s.blocks })))}
        {board("Faceoff % (min. 10 per game)", top(sk.filter((s) => s.fow + s.fol >= 10 * s.gp), (s) => s.fow / (s.fow + s.fol)).map((s) => ({ id: s.playerId, team: s.teamId, v: (100 * s.fow / (s.fow + s.fol)).toFixed(1) })))}
        {board("Takeaways", top(sk, (s) => s.takeaways).map((s) => ({ id: s.playerId, team: s.teamId, v: s.takeaways })))}
        {board("Time on ice per game", top(sk.filter((s) => s.gp >= maxGp / 2), (s) => s.toi / s.gp).map((s) => ({ id: s.playerId, team: s.teamId, v: toi(s.toi / s.gp) })))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- box score

export function BoxScore({ ctx, game }: { ctx: Ctx; game: StoredGame }) {
  const { teams, players, season } = ctx;
  const home = teams.get(game.home.teamId)!, away = teams.get(game.away.teamId)!;
  const nm = (id: string) => players.get(id)?.name ?? id;
  const periodName = (p: number) => (p <= 3 ? `${ord(p)} period` : game.playoff ? `Overtime ${p - 3 > 1 ? p - 3 : ""}` : p === 4 ? "Overtime" : "Shootout");
  const byPeriod = new Map<number, typeof game.events>();
  for (const e of game.events) if (e.type !== "period_end") (byPeriod.get(e.period) ?? byPeriod.set(e.period, []).get(e.period)!).push(e);
  const series = findSeries(ctx, game.seriesId);
  const gameNo = series ? series.games.indexOf(game.id) + 1 : 0;

  const periods = Math.max(3, ...game.events.map((e) => e.period));
  const colName = (i: number) => (i < 3 ? String(i + 1) : game.playoff ? `OT${i - 2 > 1 ? i - 2 : ""}` : i === 3 ? "OT" : "SO");
  const line = (tid: string) => Array.from({ length: periods }, (_, i) =>
    game.events.filter((e) => e.type === "goal" && e.team === tid && e.period === i + 1).length + (i === 4 && !game.playoff && game.winner === tid ? 1 : 0));

  const skTable = (box: TeamBox) => {
    const rows = Object.values(box.skaters);
    type S = (typeof rows)[number];
    const cols: Col<S>[] = [
      { key: "n", label: "Player", l: true, get: (s) => nm(s.playerId), show: (s) => <PLink id={s.playerId} name={nm(s.playerId)} /> },
      { key: "pos", label: "Pos", l: true, get: (s) => players.get(s.playerId)?.position ?? "" },
      { key: "g", label: "G", get: (s) => s.goals },
      { key: "a", label: "A", get: (s) => s.assists },
      { key: "p", label: "P", get: (s) => s.goals + s.assists, show: (s) => <b>{s.goals + s.assists}</b> },
      { key: "pm", label: "+/-", get: (s) => s.plusMinus, show: (s) => signed(s.plusMinus) },
      { key: "sog", label: "SOG", get: (s) => s.shots },
      { key: "pim", label: "PIM", get: (s) => s.pim },
      { key: "hit", label: "HIT", get: (s) => s.hits ?? 0 },
      { key: "blk", label: "BLK", get: (s) => s.blocks ?? 0 },
      { key: "fo", label: "FO", get: (s) => s.fow ?? 0, show: (s) => ((s.fow ?? 0) + (s.fol ?? 0) ? `${s.fow}-${s.fol}` : "–") },
      { key: "ixg", label: "ixG", get: (s) => s.ixg ?? 0, show: (s) => (s.ixg ?? 0).toFixed(2) },
      { key: "pp", label: "PP", get: (s) => s.ppToi ?? 0, show: (s) => toi(s.ppToi ?? 0) },
      { key: "sh", label: "SH", get: (s) => s.shToi ?? 0, show: (s) => toi(s.shToi ?? 0) },
      { key: "toi", label: "TOI", get: (s) => s.toi, show: (s) => toi(s.toi) },
    ];
    return <SortTable rows={rows} cols={cols} initial="toi" rowKey={(s) => s.playerId} />;
  };
  const gLine = (box: TeamBox) => Object.values(box.goalies).filter((g) => g.toi > 0).map((g) => (
    <p key={g.playerId} style={{ margin: "8px 0 0" }}>
      <PLink id={g.playerId} name={nm(g.playerId)} /> — {g.saves} saves on {g.shotsAgainst} shots ({g.shotsAgainst ? pct(g.saves / g.shotsAgainst) : "–"}), {(g.xga ?? 0).toFixed(2)} xGA, {toi(g.toi)}
    </p>
  ));

  return (
    <>
      <div className="score">
        <div><div className="t">{away.name}</div><div className="n">{game.away.goals}</div></div>
        <div className="t">{game.decidedIn === "REG" ? "Final" : `Final/${game.decidedIn}`}
          <div style={{ fontSize: 16, fontWeight: 500 }}>{dayDate(season, game.day)}{series ? ` · ${ROUND_NAMES[series.round - 1]}, game ${gameNo}` : ""}</div>
        </div>
        <div><div className="t">{home.name}</div><div className="n">{game.home.goals}</div></div>
      </div>

      <div className="grid" style={{ marginBottom: 20 }}>
        <div className="card">
          <h3>Game summary</h3>
          <div className="scroll">
            <table>
              <thead><tr><th className="l">Team</th>{line(away.id).map((_, i) => <th key={i}>{colName(i)}</th>)}<th>T</th></tr></thead>
              <tbody>{([[away, game.away], [home, game.home]] as const).map(([t, b]) => (
                <tr key={t.id}><td className="l">{t.abbrev}</td>{line(t.id).map((g, i) => <td key={i}>{g}</td>)}<td className="pts">{b.goals}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <table style={{ marginTop: 16 }}>
            <thead><tr><th className="l"></th><th>{away.abbrev}</th><th>{home.abbrev}</th></tr></thead>
            <tbody>
              <tr><td className="l">Shots</td><td>{game.away.shots}</td><td>{game.home.shots}</td></tr>
              <tr><td className="l">Power play</td><td>{game.away.ppGoals}/{game.away.ppOpportunities}</td><td>{game.home.ppGoals}/{game.home.ppOpportunities}</td></tr>
              <tr><td className="l">Penalty minutes</td><td>{game.away.pim}</td><td>{game.home.pim}</td></tr>
              <tr><td className="l">Shot attempts</td><td>{game.away.attempts}</td><td>{game.home.attempts}</td></tr>
              <tr><td className="l">Expected goals</td><td>{game.away.xg.toFixed(2)}</td><td>{game.home.xg.toFixed(2)}</td></tr>
              <tr><td className="l">Faceoffs won</td><td>{game.away.fow} ({Math.round(100 * game.away.fow / Math.max(1, game.away.fow + game.home.fow))}%)</td><td>{game.home.fow} ({Math.round(100 * game.home.fow / Math.max(1, game.away.fow + game.home.fow))}%)</td></tr>
              <tr><td className="l">Hits</td><td>{game.away.hits}</td><td>{game.home.hits}</td></tr>
              <tr><td className="l">Blocked shots</td><td>{game.away.blocks}</td><td>{game.home.blocks}</td></tr>
              <tr><td className="l">Takeaways</td><td>{game.away.takeaways}</td><td>{game.home.takeaways}</td></tr>
              <tr><td className="l">Giveaways</td><td>{game.away.giveaways}</td><td>{game.home.giveaways}</td></tr>
              <tr><td className="l">Power-play time</td><td>{toi(game.away.ppToi)}</td><td>{toi(game.home.ppToi)}</td></tr>
            </tbody>
          </table>
          {series && <p style={{ marginTop: 12 }}><a href="#playoffs">{seriesStatus(ctx, series)}</a></p>}
        </div>
        <div className="card">
          <h3>Scoring &amp; penalties</h3>
          {[...byPeriod.entries()].map(([p, evs]) => (
            <div key={p} style={{ marginBottom: 10 }}>
              <b style={{ fontFamily: "var(--head)", fontSize: 18 }}>{periodName(p)}</b>
              {evs.map((e, i) => (
                <div key={i} className={`ev ${e.type}`}>
                  <span className="tm">{e.type === "shootout" ? "SO" : toi(e.time)}</span>
                  <span>{e.type === "goal" ? <><b>{teams.get(e.team)!.abbrev} goal{e.strength && e.strength !== "EV" ? ` (${e.strength})` : ""}</b> — <PLink id={e.playerId!} name={nm(e.playerId!)} />{e.assists?.length ? <span className="note"> from {e.assists.map(nm).join(", ")}</span> : <span className="note"> unassisted</span>}</>
                    : e.type === "penalty" ? <span className="note">{teams.get(e.team)!.abbrev} penalty — {nm(e.playerId!)}, 2 min</span>
                    : <span>{teams.get(e.team)!.abbrev} — {e.text.replace(/^SO: /, "")}</span>}</span>
                </div>
              ))}
            </div>
          ))}
          {!byPeriod.size && <p className="note">No scoring.</p>}
        </div>
      </div>

      {([[away, game.away], [home, game.home]] as const).map(([t, b]) => (
        <div key={t.id} className="card" style={{ marginBottom: 20 }}>
          <h3>{t.name}</h3>
          {skTable(b)}
          {gLine(b)}
        </div>
      ))}
    </>
  );
}
