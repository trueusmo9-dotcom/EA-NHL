import { useState, type ReactNode } from "react";
import { overall, type StoredGame, type TeamBox } from "../engine/index.js";
import type { Ctx } from "./App";

// ------------------------------------------------------------------ helpers

const toi = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
const pct = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d).replace(/^0/, "") : "–");
const ord = (n: number) => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] ?? ["th", "st", "nd", "rd"][n % 100] ?? "th");
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

function Rating({ v }: { v: number }) {
  const hue = Math.max(0, Math.min(130, ((v - 35) / 45) * 130));
  return <span className="rating" style={{ background: `hsl(${hue} 65% 45% / .22)` }}>{v}</span>;
}

interface Col<T> { key: string; label: string; get: (r: T) => number | string; show?: (r: T) => ReactNode; l?: boolean; asc?: boolean }

/** Table with click-to-sort column headers. */
function SortTable<T>({ rows, cols, initial, rowKey, rowClass, onRow, limit }: {
  rows: T[]; cols: Col<T>[]; initial?: string; rowKey: (r: T) => string;
  rowClass?: (r: T) => string; onRow?: (r: T) => void; limit?: number;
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
        <tbody>{sorted.slice(0, limit ?? sorted.length).map((r) => (
          <tr key={rowKey(r)} className={(rowClass?.(r) ?? "") + (onRow ? " click" : "")} onClick={onRow ? () => onRow(r) : undefined}>
            {cols.map((c) => <td key={c.key} className={c.l ? "l" : ""}>{c.show ? c.show(r) : c.get(r)}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function resultFor(g: StoredGame, teamId: string) {
  const me = g.home.teamId === teamId ? g.home : g.away;
  const opp = me === g.home ? g.away : g.home;
  const res = g.winner === teamId ? "W" : g.decidedIn === "REG" ? "L" : "O";
  return { me, opp, res, home: me === g.home };
}

// --------------------------------------------------------------------- home

export function Home({ ctx }: { ctx: Ctx }) {
  const { season, teams, table, stats, players, go } = ctx;
  const uid = season.userTeamId;
  const user = teams.get(uid)!;
  const rank = table.findIndex((r) => r.team.id === uid) + 1;
  const row = table[rank - 1]!;
  const myGames = Object.values(season.results).filter((g) => g.home.teamId === uid || g.away.teamId === uid).sort((a, b) => a.day - b.day);
  const last = myGames[myGames.length - 1];
  const next = season.schedule.find((g) => g.day >= season.currentDay && (g.home === uid || g.away === uid));
  const recordOf = (id: string) => { const r = table.find((x) => x.team.id === id)!; return `${r.w}-${r.l}-${r.otl}`; };
  const teamLeaders = [...stats.skaters.values()].filter((s) => s.teamId === uid).sort((a, b) => b.pts - a.pts || b.g - a.g).slice(0, 6);
  const lastDay = season.currentDay - 1;
  const scores = Object.values(season.results).filter((g) => g.day === lastDay);

  return (
    <>
      <section className="hero">
        <div className="card">
          <h2>{user.name}</h2>
          <div className="rec">
            <div><div className="big">{row.w}-{row.l}-{row.otl}</div><div className="lbl">Record</div></div>
            <div><div className="big">{row.pts}</div><div className="lbl">Points · {ord(rank)} of {table.length}</div></div>
          </div>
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
              <h3>Next game · Day {next.day + 1}</h3>
              <div className="match">
                <div><div className="tm">{teams.get(next.away)!.name}</div><div className="lbl">{recordOf(next.away)}</div></div>
                <div className="sc">@</div>
                <div><div className="tm">{teams.get(next.home)!.name}</div><div className="lbl">{recordOf(next.home)}</div></div>
              </div>
            </>
          ) : <h3>Your regular season is complete</h3>}
          {last && (() => {
            const r = resultFor(last, uid);
            return (
              <p style={{ marginTop: 20 }}>Last game: <a href={`#game-${last.id}`}><b>{r.res === "W" ? "Won" : r.res === "L" ? "Lost" : "Lost in " + last.decidedIn} {r.me.goals}-{r.opp.goals}</b> {r.home ? "vs" : "at"} {teams.get(r.opp.teamId)!.name}{last.decidedIn !== "REG" && r.res === "W" ? ` (${last.decidedIn})` : ""}</a></p>
            );
          })()}
        </div>
      </section>

      <section className="grid">
        <div className="card">
          <h3>Standings</h3>
          <table>
            <thead><tr><th className="l">#</th><th className="l">Team</th><th>GP</th><th>W-L-OTL</th><th>PTS</th></tr></thead>
            <tbody>{table.map((r, i) => (
              <tr key={r.team.id} className={r.team.id === uid ? "you" : ""}>
                <td className="l">{i + 1}</td><td className="l">{r.team.abbrev}</td><td>{r.gp}</td>
                <td>{r.w}-{r.l}-{r.otl}</td><td className="pts">{r.pts}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="card">
          <h3>{user.abbrev} scoring leaders</h3>
          {teamLeaders.length ? (
            <table>
              <thead><tr><th className="l">Player</th><th>GP</th><th>G</th><th>A</th><th>P</th><th>+/-</th></tr></thead>
              <tbody>{teamLeaders.map((s) => (
                <tr key={s.playerId}><td className="l">{players.get(s.playerId)!.name}</td><td>{s.gp}</td><td>{s.g}</td><td>{s.a}</td><td className="pts">{s.pts}</td><td>{signed(s.pm)}</td></tr>
              ))}</tbody>
            </table>
          ) : <p className="note">Stats appear once games are played.</p>}
          <h3 style={{ marginTop: 20 }}>{lastDay >= 0 ? `Scores · Day ${lastDay + 1}` : "Scores"}</h3>
          {scores.length ? scores.map((g) => <ScoreLine key={g.id} ctx={ctx} g={g} />) : <p className="note">No games yet.</p>}
          {lastDay >= 0 && <button style={{ marginTop: 8 }} onClick={() => go("schedule")}>Full schedule</button>}
        </div>
      </section>
    </>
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

export function Standings({ ctx }: { ctx: Ctx }) {
  const { table, season } = ctx;
  type R = (typeof table)[number];
  const cols: Col<R>[] = [
    { key: "rank", label: "#", l: true, get: (r) => table.indexOf(r) + 1, asc: true },
    { key: "team", label: "Team", l: true, get: (r) => r.team.name },
    { key: "gp", label: "GP", get: (r) => r.gp },
    { key: "w", label: "W", get: (r) => r.w },
    { key: "l", label: "L", get: (r) => r.l },
    { key: "otl", label: "OTL", get: (r) => r.otl },
    { key: "pts", label: "PTS", get: (r) => r.pts, show: (r) => <b>{r.pts}</b> },
    { key: "ppct", label: "P%", get: (r) => (r.gp ? r.pts / (2 * r.gp) : 0), show: (r) => pct(r.pts / (2 * r.gp)) },
    { key: "rw", label: "RW", get: (r) => r.rw },
    { key: "gf", label: "GF", get: (r) => r.gf },
    { key: "ga", label: "GA", get: (r) => r.ga },
    { key: "diff", label: "DIFF", get: (r) => r.gf - r.ga, show: (r) => signed(r.gf - r.ga) },
    { key: "sf", label: "SF/GP", get: (r) => (r.gp ? r.sf / r.gp : 0), show: (r) => (r.gp ? (r.sf / r.gp).toFixed(1) : "–") },
    { key: "sa", label: "SA/GP", get: (r) => (r.gp ? r.sa / r.gp : 0), show: (r) => (r.gp ? (r.sa / r.gp).toFixed(1) : "–") },
    { key: "pp", label: "PP%", get: (r) => (r.ppo ? r.ppg / r.ppo : 0), show: (r) => (r.ppo ? (100 * r.ppg / r.ppo).toFixed(1) : "–") },
    { key: "pk", label: "PK%", get: (r) => (r.pko ? 1 - r.pkga / r.pko : 0), show: (r) => (r.pko ? (100 - 100 * r.pkga / r.pko).toFixed(1) : "–") },
    { key: "l10", label: "L10", get: (r) => r.last10 },
    { key: "strk", label: "STRK", get: (r) => r.streak },
  ];
  return (
    <>
      <h2>Standings</h2>
      <p className="note">Click a column to sort. Top 8 make the playoffs (playoffs coming in a later version).</p>
      <SortTable rows={table} cols={cols} rowKey={(r) => r.team.id}
        rowClass={(r) => (r.team.id === season.userTeamId ? "you" : "")} onRow={(r) => { sessionStorageSet("roster", r.team.id); ctx.go("roster"); }} />
    </>
  );
}

function sessionStorageSet(k: string, v: string) {
  try { sessionStorage.setItem(k, v); } catch { /* storage unavailable */ }
}
function sessionStorageGet(k: string) {
  try { return sessionStorage.getItem(k); } catch { return null; }
}

// ----------------------------------------------------------------- schedule

export function Schedule({ ctx }: { ctx: Ctx }) {
  const { season, teams } = ctx;
  const [day, setDay] = useState(Math.max(0, Math.min(season.dayCount - 1, season.currentDay - 1)));
  const [mine, setMine] = useState(false);
  const uid = season.userTeamId;

  if (mine) {
    const games = season.schedule.filter((g) => g.home === uid || g.away === uid);
    return (
      <>
        <h2>{teams.get(uid)!.name} schedule</h2>
        <div className="bar seg"><button onClick={() => setMine(false)}>By day</button><button className="on">My team</button></div>
        <table>
          <thead><tr><th className="l">Day</th><th className="l">Opponent</th><th className="l">Result</th></tr></thead>
          <tbody>{games.map((g) => {
            const r = season.results[g.id];
            const home = g.home === uid;
            const opp = teams.get(home ? g.away : g.home)!;
            let res: ReactNode = <span className="note">—</span>;
            if (r) {
              const x = resultFor(r, uid);
              res = <span className={`chip ${x.res}`}>{x.res === "O" ? "OTL" : x.res} {x.me.goals}-{x.opp.goals}{r.decidedIn !== "REG" ? ` ${r.decidedIn}` : ""}</span>;
            }
            return (
              <tr key={g.id} className={r ? "click" : ""} onClick={r ? () => ctx.go(`game-${g.id}`) : undefined}>
                <td className="l">{g.day + 1}</td><td className="l">{home ? "vs" : "@"} {opp.name}</td><td className="l">{res}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </>
    );
  }

  const games = season.schedule.filter((g) => g.day === day);
  return (
    <>
      <h2>Schedule</h2>
      <div className="bar">
        <span className="seg"><button className="on">By day</button> <button onClick={() => setMine(true)}>My team</button></span>
        <button onClick={() => setDay(Math.max(0, day - 1))} disabled={day === 0} aria-label="Previous day">‹</button>
        <select value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="Day">
          {Array.from({ length: season.dayCount }, (_, i) => <option key={i} value={i}>Day {i + 1}{i === season.currentDay ? " (next)" : ""}</option>)}
        </select>
        <button onClick={() => setDay(Math.min(season.dayCount - 1, day + 1))} disabled={day === season.dayCount - 1} aria-label="Next day">›</button>
      </div>
      <div className="grid">
        {games.map((g) => {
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

// ------------------------------------------------------------------- roster

export function Roster({ ctx }: { ctx: Ctx }) {
  const { season, teams, stats } = ctx;
  const [tid, setTid] = useState(() => {
    const s = sessionStorageGet("roster");
    return s && teams.has(s) ? s : season.userTeamId;
  });
  const team = teams.get(tid)!;
  const name = (id: string) => team.players.find((p) => p.id === id)!.name;
  const lu = team.lineup;
  const skaters = team.players.filter((p) => p.skater);
  const goalies = team.players.filter((p) => p.goalie);
  type P = (typeof skaters)[number];
  const st = (p: P) => stats.skaters.get(p.id);
  const n = (p: P, f: "gp" | "g" | "a" | "pts" | "pm" | "pim" | "sog" | "ppg") => st(p)?.[f] ?? 0;

  const cols: Col<P>[] = [
    { key: "name", label: "Player", l: true, get: (p) => p.name },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: (p) => overall(p), show: (p) => <Rating v={overall(p)} /> },
    { key: "sht", label: "SHT", get: (p) => p.skater!.shooting, show: (p) => <Rating v={p.skater!.shooting} /> },
    { key: "pas", label: "PAS", get: (p) => p.skater!.passing, show: (p) => <Rating v={p.skater!.passing} /> },
    { key: "ska", label: "SKA", get: (p) => p.skater!.skating, show: (p) => <Rating v={p.skater!.skating} /> },
    { key: "def", label: "DEF", get: (p) => p.skater!.defense, show: (p) => <Rating v={p.skater!.defense} /> },
    { key: "phy", label: "PHY", get: (p) => p.skater!.physical, show: (p) => <Rating v={p.skater!.physical} /> },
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
  ];

  type G = (typeof goalies)[number];
  const gs = (p: G) => stats.goalies.get(p.id);
  const gcols: Col<G>[] = [
    { key: "name", label: "Goalie", l: true, get: (p) => p.name },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: (p) => overall(p), show: (p) => <Rating v={overall(p)} /> },
    { key: "gt", label: "GTD", get: (p) => p.goalie!.goaltending, show: (p) => <Rating v={p.goalie!.goaltending} /> },
    { key: "reb", label: "REB", get: (p) => p.goalie!.rebound, show: (p) => <Rating v={p.goalie!.rebound} /> },
    { key: "gp", label: "GP", get: (p) => gs(p)?.gp ?? 0 },
    { key: "rec", label: "W-L-OTL", get: (p) => gs(p)?.w ?? 0, show: (p) => (gs(p) ? `${gs(p)!.w}-${gs(p)!.l}-${gs(p)!.otl}` : "–") },
    { key: "sv", label: "SV%", get: (p) => (gs(p)?.sa ? gs(p)!.sv / gs(p)!.sa : 0), show: (p) => (gs(p)?.sa ? pct(gs(p)!.sv / gs(p)!.sa) : "–") },
    { key: "gaa", label: "GAA", get: (p) => (gs(p)?.toi ? gs(p)!.ga * 3600 / gs(p)!.toi : 0), show: (p) => (gs(p)?.toi ? (gs(p)!.ga * 3600 / gs(p)!.toi).toFixed(2) : "–"), asc: true },
    { key: "so", label: "SO", get: (p) => gs(p)?.so ?? 0 },
  ];

  return (
    <>
      <div className="bar">
        <h2 style={{ margin: 0, marginRight: "auto" }}>{team.name}</h2>
        <select value={tid} onChange={(e) => { setTid(e.target.value); sessionStorageSet("roster", e.target.value); }} aria-label="Team">
          {season.teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.id === season.userTeamId ? " (you)" : ""}</option>)}
        </select>
      </div>
      <div className="grid" style={{ marginBottom: 20 }}>
        <div className="card lines">
          <h3>Forward lines</h3>
          {lu.forwardLines.map((l, i) => <div key={i}><span>Line {i + 1}</span>{l.map((id) => <span key={id}>{name(id)}</span>)}</div>)}
        </div>
        <div className="card lines">
          <h3>Defence &amp; goalies</h3>
          {lu.defencePairs.map((p, i) => <div key={i}><span>Pair {i + 1}</span>{p.map((id) => <span key={id}>{name(id)}</span>)}<span /></div>)}
          <div><span>Goalies</span><span>{name(lu.startingGoalie)}</span><span className="note">{name(lu.backupGoalie)} (backup)</span><span /></div>
          <p className="note" style={{ margin: 0 }}>Lines are set automatically by overall for now; editing them is coming.</p>
        </div>
      </div>
      <h3>Skaters</h3>
      <SortTable rows={skaters} cols={cols} initial="ovr" rowKey={(p) => p.id} />
      <h3 style={{ marginTop: 24 }}>Goalies</h3>
      <SortTable rows={goalies} cols={gcols} initial="ovr" rowKey={(p) => p.id} />
      <p className="note">Ratings: SHT shooting · PAS passing · SKA skating · DEF defence · PHY physical · DIS discipline · END endurance · GTD goaltending · REB rebound control. 50 is an average NHL regular.</p>
    </>
  );
}

// ------------------------------------------------------------------ leaders

export function Leaders({ ctx }: { ctx: Ctx }) {
  const { stats, players, teams, season } = ctx;
  const sk = [...stats.skaters.values()];
  const maxGp = Math.max(0, ...sk.map((s) => s.gp));
  const gl = [...stats.goalies.values()].filter((g) => g.gp >= Math.max(1, Math.floor(maxGp / 3)));
  const who = (id: string) => {
    const p = players.get(id)!;
    return <>{p.name} <span className="note">{teams.get(p.teamId)!.abbrev} · {p.position}</span></>;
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

  return (
    <>
      <h2>League leaders</h2>
      <div className="grid">
        {board("Points", top(sk, (s) => s.pts + s.g / 1000).map((s) => ({ id: s.playerId, team: s.teamId, v: s.pts })))}
        {board("Goals", top(sk, (s) => s.g).map((s) => ({ id: s.playerId, team: s.teamId, v: s.g })))}
        {board("Assists", top(sk, (s) => s.a).map((s) => ({ id: s.playerId, team: s.teamId, v: s.a })))}
        {board("Plus/minus", top(sk, (s) => s.pm).map((s) => ({ id: s.playerId, team: s.teamId, v: signed(s.pm) })))}
        {board("Power-play goals", top(sk, (s) => s.ppg).map((s) => ({ id: s.playerId, team: s.teamId, v: s.ppg })))}
        {board("Penalty minutes", top(sk, (s) => s.pim).map((s) => ({ id: s.playerId, team: s.teamId, v: s.pim })))}
        {board("Save %", top(gl, (g) => (g.sa ? g.sv / g.sa : 0)).map((g) => ({ id: g.playerId, team: g.teamId, v: pct(g.sv / g.sa) })))}
        {board("Goals-against average", top(gl, (g) => g.ga * 3600 / g.toi, true).map((g) => ({ id: g.playerId, team: g.teamId, v: (g.ga * 3600 / g.toi).toFixed(2) })))}
        {board("Wins", top(gl, (g) => g.w).map((g) => ({ id: g.playerId, team: g.teamId, v: g.w })))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- box score

export function BoxScore({ ctx, game }: { ctx: Ctx; game: StoredGame }) {
  const { teams, players } = ctx;
  const home = teams.get(game.home.teamId)!, away = teams.get(game.away.teamId)!;
  const nm = (id: string) => players.get(id)?.name ?? id;
  const periodName = (p: number) => (p <= 3 ? `${ord(p)} period` : p === 4 ? "Overtime" : "Shootout");
  const byPeriod = new Map<number, typeof game.events>();
  for (const e of game.events) if (e.type !== "period_end") (byPeriod.get(e.period) ?? byPeriod.set(e.period, []).get(e.period)!).push(e);

  // goals per period line score
  const periods = Math.max(3, ...game.events.map((e) => e.period));
  const line = (tid: string) => Array.from({ length: periods }, (_, i) =>
    game.events.filter((e) => e.type === "goal" && e.team === tid && e.period === i + 1).length);

  const skTable = (box: TeamBox) => {
    const rows = Object.values(box.skaters);
    type S = (typeof rows)[number];
    const cols: Col<S>[] = [
      { key: "n", label: "Player", l: true, get: (s) => nm(s.playerId) },
      { key: "pos", label: "Pos", l: true, get: (s) => players.get(s.playerId)!.position },
      { key: "g", label: "G", get: (s) => s.goals },
      { key: "a", label: "A", get: (s) => s.assists },
      { key: "p", label: "P", get: (s) => s.goals + s.assists, show: (s) => <b>{s.goals + s.assists}</b> },
      { key: "pm", label: "+/-", get: (s) => s.plusMinus, show: (s) => signed(s.plusMinus) },
      { key: "sog", label: "SOG", get: (s) => s.shots },
      { key: "pim", label: "PIM", get: (s) => s.pim },
      { key: "toi", label: "TOI", get: (s) => s.toi, show: (s) => toi(s.toi) },
    ];
    return <SortTable rows={rows} cols={cols} initial="toi" rowKey={(s) => s.playerId} />;
  };
  const gLine = (box: TeamBox) => Object.values(box.goalies).filter((g) => g.toi > 0).map((g) => (
    <p key={g.playerId} style={{ margin: "8px 0 0" }}>
      <b>{nm(g.playerId)}</b> — {g.saves} saves on {g.shotsAgainst} shots ({g.shotsAgainst ? pct(g.saves / g.shotsAgainst) : "–"}), {toi(g.toi)}
    </p>
  ));

  return (
    <>
      <div className="score">
        <div><div className="t">{away.name}</div><div className="n">{game.away.goals}</div></div>
        <div className="t">{game.decidedIn === "REG" ? "Final" : `Final/${game.decidedIn}`}<div style={{ fontSize: 16, fontWeight: 500 }}>Day {game.day + 1}</div></div>
        <div><div className="t">{home.name}</div><div className="n">{game.home.goals}</div></div>
      </div>

      <div className="grid" style={{ marginBottom: 20 }}>
        <div className="card">
          <h3>Game summary</h3>
          <table>
            <thead><tr><th className="l">Team</th>{line(away.id).map((_, i) => <th key={i}>{i < 3 ? i + 1 : i === 3 ? "OT" : "SO"}</th>)}<th>T</th></tr></thead>
            <tbody>{[[away, game.away], [home, game.home]].map(([t, b]) => (
              <tr key={(t as typeof home).id}><td className="l">{(t as typeof home).abbrev}</td>{line((t as typeof home).id).map((g, i) => <td key={i}>{g}</td>)}<td className="pts">{(b as TeamBox).goals}</td></tr>
            ))}</tbody>
          </table>
          <table style={{ marginTop: 16 }}>
            <thead><tr><th className="l"></th><th>{away.abbrev}</th><th>{home.abbrev}</th></tr></thead>
            <tbody>
              <tr><td className="l">Shots</td><td>{game.away.shots}</td><td>{game.home.shots}</td></tr>
              <tr><td className="l">Power play</td><td>{game.away.ppGoals}/{game.away.ppOpportunities}</td><td>{game.home.ppGoals}/{game.home.ppOpportunities}</td></tr>
              <tr><td className="l">Penalty minutes</td><td>{game.away.pim}</td><td>{game.home.pim}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="card">
          <h3>Scoring &amp; penalties</h3>
          {[...byPeriod.entries()].map(([p, evs]) => (
            <div key={p} style={{ marginBottom: 10 }}>
              <b style={{ fontFamily: "var(--head)", fontSize: 18 }}>{periodName(p)}</b>
              {evs.map((e, i) => (
                <div key={i} className={`ev ${e.type}`}>
                  <span className="tm">{e.type === "shootout" ? "SO" : toi(e.time)}</span>
                  <span>{e.type === "goal" ? <><b>{teams.get(e.team)!.abbrev} goal{e.strength !== "EV" ? ` (${e.strength})` : ""}</b> — {nm(e.playerId!)}{e.assists?.length ? <span className="note"> from {e.assists.map(nm).join(", ")}</span> : <span className="note"> unassisted</span>}</>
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
