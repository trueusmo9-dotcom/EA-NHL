// League history: past seasons, champions, awards, and the record book
// (single game top 10 with box scores, single season, career, team).

import { useMemo, useState, type ReactNode } from "react";
import { AWARD_INFO, GAMES_PER_TEAM, GAME_RECORDS, type ArchivedGoalie, type ArchivedSkater, type GameRecord, type Season } from "../engine/index.js";
import type { Ctx } from "./App";
import { seasonLabel } from "./App";
import { PLink, sessionGet, sessionSet } from "./views";

const pct3 = (x: number) => x.toFixed(3).replace(/^0/, "");

// --------------------------------------------------------------- season list

export function History({ ctx }: { ctx: Ctx }) {
  const { season, teams } = ctx;
  const h = [...season.history].reverse();
  const titles = new Map<string, number>();
  for (const a of season.history) titles.set(a.champion, (titles.get(a.champion) ?? 0) + 1);
  const name = (id: string) => teams.get(id)?.name ?? id;
  const award = (a: (typeof h)[number], key: string) => a.awards.find((x) => x.award === key);

  return (
    <>
      <h2>League history</h2>
      {!h.length && <p className="note">Nothing here yet. When a season ends and you start the off-season, it's archived here for good: champion, standings, awards and every player's stats.</p>}
      {h.length > 0 && <>
        <div className="grid" style={{ marginBottom: 20 }}>
          <div className="card">
            <h3>Most championships</h3>
            <table><tbody>{[...titles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n]) => (
              <tr key={id} className={id === season.userTeamId ? "you" : ""}><td className="l">{name(id)}</td><td className="pts">{n}</td></tr>
            ))}</tbody></table>
          </div>
        </div>
        <div className="scroll"><table>
          <thead><tr><th className="l">Season</th><th className="l">Champion</th><th className="l">Finalist</th><th className="l">Hart</th><th className="l">Art Ross</th><th className="l">Vezina</th><th className="l">Conn Smythe</th></tr></thead>
          <tbody>{h.map((a) => (
            <tr key={a.year} className="click" onClick={() => ctx.go(`season-${a.year}`)}>
              <td className="l"><a href={`#season-${a.year}`}>{seasonLabel(a.year)}</a></td>
              <td className="l"><b>{name(a.champion)}</b></td><td className="l">{name(a.finalist)}</td>
              {["Hart Trophy", "Art Ross Trophy", "Vezina Trophy", "Conn Smythe Trophy"].map((k) => {
                const w = award(a, k);
                return <td key={k} className="l">{w ? (w.playerId ? <PLink id={w.playerId} name={w.name} /> : w.name) : "–"}</td>;
              })}
            </tr>
          ))}</tbody>
        </table></div>
      </>}
    </>
  );
}

export function SeasonPage({ ctx, year }: { ctx: Ctx; year: number }) {
  const { season, teams } = ctx;
  const a = season.history.find((x) => x.year === year);
  if (!a) return <p>No archive for {year}.</p>;
  const name = (id: string) => teams.get(id)?.name ?? id;
  const top = [...a.skaters].sort((x, y) => y.pts - x.pts || y.g - x.g).slice(0, 15);
  const gl = [...a.goalies].filter((g) => g.gp >= 20).sort((x, y) => y.sv / y.sa - x.sv / x.sa).slice(0, 8);
  return (
    <>
      <p className="note"><a href="#history">← League history</a></p>
      <h2>{seasonLabel(year)} season</h2>
      <div className="banner">{a.champion === "h-none" ? `No Stanley Cup was awarded: the final against ${name(a.finalist)} was cancelled by the flu pandemic.` : <>{name(a.champion)} won the {a.real ? "Stanley Cup" : "championship"}, beating {name(a.finalist)} in the final.</>}</div>
      <div className="grid">
        {a.awards.length > 0 && <div className="card">
          <h3>Awards</h3>
          <table><tbody>{a.awards.map((w) => (
            <tr key={w.award}><td className="l"><b>{w.award}</b><br /><span className="note">{AWARD_INFO[w.award]}</span></td>
              <td className="l">{w.playerId ? <PLink id={w.playerId} name={w.name} /> : w.name}<br /><span className="note">{teams.get(w.teamId)?.abbrev} · {w.value}</span></td></tr>
          ))}</tbody></table>
        </div>}
        <div className="card">
          <h3>Final standings</h3>
          <div className="scroll"><table>
            <thead><tr><th className="l">Team</th><th>W-L-OTL</th><th>PTS</th><th className="l">Playoffs</th></tr></thead>
            <tbody>{a.standings.map((r) => (
              <tr key={r.teamId} className={r.teamId === season.userTeamId ? "you" : ""}><td className="l">{r.name}</td><td>{r.w}-{r.l}-{r.otl}</td><td className="pts">{r.pts}</td><td className="l note">{r.result}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
      </div>
      <div className="grid" style={{ marginTop: 20 }}>
        <div className="card">
          <h3>Scoring leaders</h3>
          <table><thead><tr><th className="l">Player</th><th>GP</th><th>G</th><th>A</th><th>P</th></tr></thead>
            <tbody>{top.map((s) => <tr key={s.playerId}><td className="l"><PLink id={s.playerId} name={s.name} /> <span className="note">{teams.get(s.teamId)?.abbrev}</span></td><td>{s.gp}</td><td>{s.g}</td><td>{s.a}</td><td className="pts">{s.pts}</td></tr>)}</tbody></table>
        </div>
        <div className="card">
          <h3>Top goalies</h3>
          <table><thead><tr><th className="l">Goalie</th><th>GP</th><th>W</th><th>SV%</th><th>SO</th></tr></thead>
            <tbody>{gl.map((g) => <tr key={g.playerId}><td className="l"><PLink id={g.playerId} name={g.name} /> <span className="note">{teams.get(g.teamId)?.abbrev}</span></td><td>{g.gp}</td><td>{g.w}</td><td className="pts">{pct3(g.sv / g.sa)}</td><td>{g.so}</td></tr>)}</tbody></table>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------- records

type Tab = "game" | "season" | "career" | "team";

/** Every completed season plus the season in progress, as archive-style lines. */
function allSeasons(ctx: Ctx): { year: number; current: boolean; skaters: ArchivedSkater[]; goalies: ArchivedGoalie[] }[] {
  const { season, stats, players } = ctx;
  const cur = {
    year: season.year, current: true,
    skaters: [...stats.skaters.values()].map((r) => ({
      playerId: r.playerId, name: players.get(r.playerId)?.name ?? "?", pos: players.get(r.playerId)?.position ?? "C", teamId: r.teamId, age: players.get(r.playerId)?.age ?? 0,
      gp: r.gp, g: r.g, a: r.a, pts: r.pts, pm: r.pm, pim: r.pim, sog: r.sog, ppg: r.ppg, shg: r.shg, gwg: r.gwg, hits: r.hits, blocks: r.blocks, toi: r.toi,
    })),
    goalies: [...stats.goalies.values()].map((r) => ({
      playerId: r.playerId, name: players.get(r.playerId)?.name ?? "?", teamId: r.teamId, age: players.get(r.playerId)?.age ?? 0,
      gp: r.gp, gs: r.gs, w: r.w, l: r.l, otl: r.otl, sa: r.sa, sv: r.sv, ga: r.ga, so: r.so, toi: r.toi,
    })),
  };
  const done = season.history.some((h) => h.year === season.year);
  return [...season.history.map((h) => ({ ...h, current: false })), ...(done ? [] : [cur])];
}

interface SeasonRow { key: string; title: string; unit: string; get: (s: ArchivedSkater) => number; min?: (s: ArchivedSkater) => boolean }
const SK_SEASON: SeasonRow[] = [
  { key: "g", title: "Goals", unit: "G", get: (s) => s.g },
  { key: "a", title: "Assists", unit: "A", get: (s) => s.a },
  { key: "pts", title: "Points", unit: "P", get: (s) => s.pts },
  { key: "ppg", title: "Power-play goals", unit: "PPG", get: (s) => s.ppg },
  { key: "pm", title: "Plus/minus", unit: "+/-", get: (s) => s.pm },
  { key: "pim", title: "Penalty minutes", unit: "PIM", get: (s) => s.pim },
  { key: "sog", title: "Shots on goal", unit: "SOG", get: (s) => s.sog },
  { key: "hits", title: "Hits", unit: "HIT", get: (s) => s.hits },
  { key: "blocks", title: "Blocked shots", unit: "BLK", get: (s) => s.blocks },
  { key: "dpts", title: "Points by a defenceman", unit: "P", get: (s) => (s.pos === "D" ? s.pts : 0) },
];
interface GoalieRow { key: string; title: string; get: (g: ArchivedGoalie) => number; show: (g: ArchivedGoalie) => string; min?: (g: ArchivedGoalie) => boolean; asc?: boolean }
const G_SEASON: GoalieRow[] = [
  { key: "w", title: "Wins", get: (g) => g.w, show: (g) => String(g.w) },
  { key: "so", title: "Shutouts", get: (g) => g.so, show: (g) => String(g.so) },
  { key: "svp", title: "Save % (25+ games)", get: (g) => (g.sa ? g.sv / g.sa : 0), show: (g) => pct3(g.sv / g.sa), min: (g) => g.gp >= 25 },
  { key: "gaa", title: "Goals-against average (25+ games)", get: (g) => (g.toi ? (g.ga * 3600) / g.toi : 99), show: (g) => ((g.ga * 3600) / g.toi).toFixed(2), min: (g) => g.gp >= 25, asc: true },
  { key: "sv", title: "Saves", get: (g) => g.sv, show: (g) => String(g.sv) },
];

function TopList({ title, rows }: { title: string; rows: { id: string; label: ReactNode; sub: string; value: ReactNode; hot?: boolean }[] }) {
  return (
    <div className="card">
      <h3>{title}</h3>
      {rows.length ? <table><tbody>{rows.map((r, i) => (
        <tr key={r.id + i} className={r.hot ? "you" : ""}><td className="l" style={{ width: 24 }}>{i + 1}</td><td className="l">{r.label}<br /><span className="note">{r.sub}</span></td><td className="pts">{r.value}</td></tr>
      ))}</tbody></table> : <p className="note">No data yet.</p>}
    </div>
  );
}

export function Records({ ctx }: { ctx: Ctx }) {
  const { season, teams } = ctx;
  const [tab, setTabRaw] = useState<Tab>(() => (sessionGet("rec.tab") as Tab) || "game");
  const setTab = (t: Tab) => { setTabRaw(t); sessionSet("rec.tab", t); };
  const seasons = useMemo(() => allSeasons(ctx), [ctx.version, season.history.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const ab = (id: string) => teams.get(id)?.abbrev ?? "";
  const yr = (y: number, cur: boolean) => `${seasonLabel(y)}${cur ? " (in progress)" : ""}`;

  let body: ReactNode;
  if (tab === "game") {
    body = (
      <div className="grid">
        {GAME_RECORDS.map((r) => (
          <TopList key={r.key} title={r.title} rows={(season.gameRecords[r.key] ?? []).map((g: GameRecord) => ({
            id: g.gameId,
            label: <a href={`#game-${g.gameId}`}>{g.label}</a>,
            sub: `${g.playerId || r.key === "teamGoals" || r.key === "teamShots" ? `vs ${ab(g.oppId)} · ` : ""}${seasonLabel(g.year)}${g.playoff ? " playoffs" : ""}`,
            value: g.value,
            hot: g.year === season.year,
          }))} />
        ))}
      </div>
    );
  } else if (tab === "season") {
    const sk = seasons.flatMap((x) => x.skaters.map((s) => ({ s, year: x.year, cur: x.current })));
    const gl = seasons.flatMap((x) => x.goalies.map((g) => ({ g, year: x.year, cur: x.current })));
    body = (
      <div className="grid">
        {SK_SEASON.map((r) => (
          <TopList key={r.key} title={r.title} rows={[...sk].sort((a, b) => r.get(b.s) - r.get(a.s)).slice(0, 10).map(({ s, year, cur }) => ({
            id: s.playerId + year, label: <PLink id={s.playerId} name={s.name} />, sub: `${ab(s.teamId)} · ${yr(year, cur)}`, value: r.get(s), hot: cur,
          }))} />
        ))}
        {G_SEASON.map((r) => (
          <TopList key={r.key} title={`Goalie: ${r.title}`} rows={gl.filter(({ g }) => !r.min || r.min(g)).sort((a, b) => (r.asc ? r.get(a.g) - r.get(b.g) : r.get(b.g) - r.get(a.g))).slice(0, 10).map(({ g, year, cur }) => ({
            id: g.playerId + year, label: <PLink id={g.playerId} name={g.name} />, sub: `${ab(g.teamId)} · ${yr(year, cur)}`, value: r.show(g), hot: cur,
          }))} />
        ))}
      </div>
    );
  } else if (tab === "career") {
    const car = new Map<string, { id: string; name: string; seasons: number; gp: number; g: number; a: number; pts: number; pim: number; ppg: number; gwg: number; hits: number; active: boolean }>();
    const gcar = new Map<string, { id: string; name: string; seasons: number; gp: number; w: number; so: number; sv: number; sa: number; active: boolean }>();
    const active = (id: string) => { const t = ctx.players.get(id)?.teamId; return !!t && t !== "ret"; };
    for (const x of seasons) {
      for (const s of x.skaters) {
        const c = car.get(s.playerId) ?? { id: s.playerId, name: s.name, seasons: 0, gp: 0, g: 0, a: 0, pts: 0, pim: 0, ppg: 0, gwg: 0, hits: 0, active: active(s.playerId) };
        c.seasons++; c.gp += s.gp; c.g += s.g; c.a += s.a; c.pts += s.pts; c.pim += s.pim; c.ppg += s.ppg; c.gwg += s.gwg; c.hits += s.hits;
        car.set(s.playerId, c);
      }
      for (const g of x.goalies) {
        const c = gcar.get(g.playerId) ?? { id: g.playerId, name: g.name, seasons: 0, gp: 0, w: 0, so: 0, sv: 0, sa: 0, active: active(g.playerId) };
        c.seasons++; c.gp += g.gp; c.w += g.w; c.so += g.so; c.sv += g.sv; c.sa += g.sa;
        gcar.set(g.playerId, c);
      }
    }
    const list = [...car.values()], glist = [...gcar.values()];
    const top = <T extends { id: string; name: string; seasons: number; active: boolean }>(arr: T[], f: (x: T) => number, title: string) => (
      <TopList key={title} title={title} rows={[...arr].sort((a, b) => f(b) - f(a)).slice(0, 10).map((c) => ({
        id: c.id, label: <PLink id={c.id} name={c.name} />, sub: `${c.seasons} season${c.seasons === 1 ? "" : "s"}${c.active ? " · active" : ""}`, value: f(c), hot: c.active,
      }))} />
    );
    body = (
      <div className="grid">
        {top(list, (c) => c.g, "Goals")}{top(list, (c) => c.a, "Assists")}{top(list, (c) => c.pts, "Points")}
        {top(list, (c) => c.gp, "Games played")}{top(list, (c) => c.ppg, "Power-play goals")}{top(list, (c) => c.gwg, "Game-winning goals")}
        {top(list, (c) => c.pim, "Penalty minutes")}{top(list, (c) => c.hits, "Hits")}
        {top(glist, (c) => c.w, "Goalie wins")}{top(glist, (c) => c.so, "Goalie shutouts")}{top(glist, (c) => c.gp, "Goalie games played")}
      </div>
    );
  } else {
    const rows = season.history.flatMap((h) => h.standings.map((r) => ({ ...r, year: h.year })));
    const t = (title: string, f: (r: (typeof rows)[number]) => number, asc = false) => (
      <TopList key={title} title={title} rows={[...rows].sort((a, b) => (asc ? f(a) - f(b) : f(b) - f(a))).slice(0, 10).map((r) => ({
        id: r.teamId + r.year, label: <a href={`#season-${r.year}`}>{r.name}</a>, sub: `${seasonLabel(r.year)} · ${r.w}-${r.l}-${r.otl}`, value: f(r),
      }))} />
    );
    body = rows.length ? (
      <div className="grid">
        {t("Most points", (r) => r.pts)}{t("Most wins", (r) => r.w)}{t("Most goals for", (r) => r.gf)}
        {t("Fewest goals against", (r) => r.ga, true)}{t("Fewest points", (r) => r.pts, true)}
      </div>
    ) : <p className="note">Team records start once a season is archived.</p>;
  }

  return (
    <>
      <h2>Record book</h2>
      <div className="bar seg">
        {([["game", "Single game"], ["season", "Single season"], ["career", "Career"], ["team", "Team"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <p className="note">
        {tab === "game" ? "Top 10 single-game performances in this league. Real NHL history only has season totals, so this list starts with your first season. Box scores of record games are kept forever; click one to open it. Highlighted = this season."
          : tab === "season" ? "Best single seasons in NHL history (since 1917-18) and in this league, including the season in progress (highlighted)."
          : tab === "career" ? "Career totals across every season played in this league. Highlighted = still active."
          : "Best and worst team seasons in league history."}
      </p>
      {body}
    </>
  );
}

/** Players on pace to break single-season records (for the home screen). */
export function recordWatch(ctx: Ctx): { text: string; id: string }[] {
  const { season, stats, players } = ctx;
  if (season.phase !== "regular" || !season.history.length) return [];
  const out: { text: string; id: string }[] = [];
  const past = season.history.flatMap((h) => h.skaters);
  for (const [key, label] of [["g", "goals"], ["pts", "points"], ["a", "assists"]] as const) {
    const rec = past.reduce((b, s) => (s[key] > b[key] ? s : b), past[0]!);
    for (const s of stats.skaters.values()) {
      if (s.gp < 20) continue;
      const pace = Math.round((s[key] / s.gp) * GAMES_PER_TEAM);
      if (pace > rec[key]) out.push({ id: s.playerId, text: `${players.get(s.playerId)?.name} is on pace for ${pace} ${label} (record: ${rec[key]}, ${rec.name}, ${seasonLabel(season.history.find((h) => h.skaters.includes(rec))!.year)})` });
    }
  }
  return out.slice(0, 4);
}
