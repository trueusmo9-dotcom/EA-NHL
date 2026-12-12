// Other leagues: the hub, each league (standings, leaders, goalies, past champions), each club,
// the next draft's prospects, and your AHL affiliate (roster, stats, lines and tactics).

import { useMemo, useState } from "react";
import {
  affiliateOf, autoLineup, clubRosters, clubStandings, draftEligible, overall, scoutedPotential,
  type ClubTeam, type LeagueState, type Player, type Team,
} from "../engine/index.js";
import type { Ctx } from "./App";
import { seasonLabel } from "./App";
import { Lines } from "./lines";
import { PLink, Rating, SortTable, type Col } from "./views";

const ORDER = ["ahl", "ohl", "whl", "qmjhl", "ncaa", "ushl", "khl", "shl", "liiga", "nl", "del", "czech"];
const leaguesOf = (ctx: Ctx) => ORDER.map((id) => ctx.season.leagues?.[id]).filter((l): l is LeagueState => !!l);
const scoutOf = (ctx: Ctx) => ctx.teams.get(ctx.season.userTeamId)?.staff?.scout.rating ?? 50;

/** All players at clubs, with who owns their NHL rights. */
function useClubPlayers(ctx: Ctx) {
  return useMemo(() => {
    const owner = new Map<string, string>();
    for (const t of ctx.season.teams) for (const p of t.reserves ?? []) owner.set(p.id, t.id);
    return { rosters: clubRosters(ctx.season), owner };
  }, [ctx.season, ctx.version]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function LeaguesHome({ ctx }: { ctx: Ctx }) {
  const list = leaguesOf(ctx);
  if (!list.length) return <><h2>Leagues</h2><p className="note">This league has no other leagues. Start a new Real NHL league to get the AHL, junior, college and European leagues.</p></>;
  const sim = list.filter((l) => l.level === "sim"), lite = list.filter((l) => l.level === "lite");
  const card = (lg: LeagueState) => {
    const st = lg.level === "sim" ? clubStandings(lg) : [];
    const lead = Object.entries(lg.skaters).sort((a, b) => b[1].pts - a[1].pts)[0];
    const last = lg.history[lg.history.length - 1];
    return (
      <a key={lg.id} className="card lgcard" href={`#lg-${lg.id}`}>
        <b>{lg.short}</b><span>{lg.name}</span>
        <span className="note">{lg.teams.length} teams · {lg.country}</span>
        {st[0] && st[0].gp > 0 ? <span className="note">1st: {st[0].name} ({st[0].pts} pts){lead ? ` · leader: ${ctx.players.get(lead[0])?.name ?? "?"} ${lead[1].pts}` : ""}</span>
          : last ? <span className="note">{seasonLabel(last.year)} leader: {last.leaders[0]?.name} ({last.leaders[0]?.pts} pts)</span> : null}
      </a>
    );
  };
  return (
    <>
      <h2>Leagues</h2>
      <p className="note">Simulated game by game on the same days as the NHL (switch this off in Settings for faster sims):</p>
      <div className="lggrid">{sim.map(card)}</div>
      <p className="note" style={{ marginTop: 20 }}>Season-level leagues: rosters and ratings are real where data exists; stats are produced at the end of each season.</p>
      <div className="lggrid">{lite.map(card)}</div>
      <p className="note" style={{ marginTop: 24 }}>Data: AHL, OHL, WHL, QMJHL and USHL league stats (HockeyTech LeagueStat), College Hockey News, Liiga, PENNY DEL, QuantHockey.com (KHL, CC BY-NC), and Tankathon's big board (draft rankings). Rosters and ratings start from the 2026-27 season; missing roster spots are filled with generated players.</p>
    </>
  );
}

interface Row { p: Player; team: string; gp: number; g: number; a: number; pts: number; pm: number; pim: number; sog: number }
interface GRow { p: Player; team: string; gp: number; w: number; l: number; otl: number; sv: number; gaa: number; so: number }

export function LeaguePage({ ctx, id }: { ctx: Ctx; id: string }) {
  const lg = ctx.season.leagues?.[id];
  const { owner } = useClubPlayers(ctx);
  const [tab, setTab] = useState<"skaters" | "goalies">("skaters");
  if (!lg) return <p>League not found.</p>;
  const teamName = (t: string) => lg.teams.find((x) => x.id === t)?.abbrev ?? "";
  const pl = (pid: string) => ctx.players.get(pid);
  const sk: Row[] = Object.entries(lg.skaters).map(([pid, l]) => ({ p: pl(pid)!, ...l })).filter((r) => r.p);
  const gl: GRow[] = Object.entries(lg.goalies).map(([pid, l]) => ({ p: pl(pid)!, team: l.team, gp: l.gp, w: l.w, l: l.l, otl: l.otl, so: l.so, sv: l.sa ? 1 - l.ga / l.sa : 0, gaa: l.toi ? (l.ga * 3600) / l.toi : 0 })).filter((r) => r.p);
  const rights = (p: Player) => { const o = owner.get(p.id); return o ? <span className="tag">{ctx.teams.get(o)?.abbrev}</span> : null; };
  const skCols: Col<Row>[] = [
    { key: "name", label: "Player", l: true, get: (r) => r.p.name, show: (r) => <><PLink id={r.p.id} name={r.p.name} />{rights(r.p)}</> },
    { key: "team", label: "Team", l: true, get: (r) => teamName(r.team) },
    { key: "pos", label: "Pos", l: true, get: (r) => r.p.position },
    { key: "age", label: "Age", get: (r) => r.p.age },
    { key: "gp", label: "GP", get: (r) => r.gp }, { key: "g", label: "G", get: (r) => r.g }, { key: "a", label: "A", get: (r) => r.a },
    { key: "pts", label: "P", get: (r) => r.pts, show: (r) => <b>{r.pts}</b> }, { key: "pm", label: "+/-", get: (r) => r.pm }, { key: "pim", label: "PIM", get: (r) => r.pim },
    { key: "sog", label: "SOG", get: (r) => r.sog },
    { key: "ovr", label: "OVR", get: (r) => overall(r.p), show: (r) => <Rating v={overall(r.p)} /> },
  ];
  const glCols: Col<GRow>[] = [
    { key: "name", label: "Goalie", l: true, get: (r) => r.p.name, show: (r) => <><PLink id={r.p.id} name={r.p.name} />{rights(r.p)}</> },
    { key: "team", label: "Team", l: true, get: (r) => teamName(r.team) },
    { key: "age", label: "Age", get: (r) => r.p.age }, { key: "gp", label: "GP", get: (r) => r.gp },
    { key: "w", label: "W-L-OTL", get: (r) => r.w, show: (r) => `${r.w}-${r.l}-${r.otl}` },
    { key: "sv", label: "SV%", get: (r) => r.sv, show: (r) => r.sv.toFixed(3).replace(/^0/, "") },
    { key: "gaa", label: "GAA", get: (r) => -r.gaa, show: (r) => r.gaa.toFixed(2) }, { key: "so", label: "SO", get: (r) => r.so },
    { key: "ovr", label: "OVR", get: (r) => overall(r.p), show: (r) => <Rating v={overall(r.p)} /> },
  ];
  const st = lg.level === "sim" ? clubStandings(lg) : [];
  const divisions = [...new Set(lg.teams.map((t) => t.division).filter(Boolean))] as string[];
  return (
    <>
      <p className="note"><a href="#leagues">← Leagues</a></p>
      <h2>{lg.name}</h2>
      <p className="note">{lg.level === "sim" ? `${lg.gamesPerTeam}-game season played alongside the NHL.` : "Season-level league: stats are produced at the end of each season."} An average regular here would rate about {lg.strength.mean} on the NHL scale.</p>
      <div className="grid" style={{ marginBottom: 20 }}>
        <div className="card">
          <h3>{lg.level === "sim" ? "Standings" : "Teams"}</h3>
          {lg.level === "sim" ? (divisions.length > 1 ? divisions : [""]).map((d) => (
            <div key={d}>{d && <h4 style={{ margin: "10px 0 4px" }}>{d}</h4>}
              <table><thead><tr><th className="l">Team</th><th>GP</th><th>W-L-OTL</th><th>PTS</th><th>GF</th><th>GA</th></tr></thead>
                <tbody>{st.filter((r) => !d || lg.teams.find((t) => t.id === r.teamId)?.division === d).map((r) => (
                  <tr key={r.teamId} className={lg.teams.find((t) => t.id === r.teamId)?.affiliate === ctx.season.userTeamId ? "you" : ""}>
                    <td className="l"><a href={`#club-${r.teamId}`}>{r.name}</a></td><td>{r.gp}</td><td>{r.w}-{r.l}-{r.otl}</td><td className="pts">{r.pts}</td><td>{r.gf}</td><td>{r.ga}</td>
                  </tr>))}</tbody></table>
            </div>
          )) : <ul className="clublist">{lg.teams.map((t) => <li key={t.id}><a href={`#club-${t.id}`}>{t.name}</a></li>)}</ul>}
        </div>
        <div className="card">
          <h3>Past seasons</h3>
          {lg.history.length ? <table><tbody>{[...lg.history].reverse().slice(0, 12).map((h) => (
            <tr key={h.year}><td className="l">{seasonLabel(h.year)}</td>
              <td className="l">{h.champion ? <>1st: {lg.teams.find((t) => t.id === h.champion)?.name}</> : null}{h.leaders[0] ? <span className="note"> · top scorer {h.leaders[0].name} ({h.leaders[0].pts})</span> : null}</td></tr>
          ))}</tbody></table> : <p className="note">No completed seasons yet.</p>}
        </div>
      </div>
      <div className="bar"><span className="seg">
        <button className={tab === "skaters" ? "on" : ""} onClick={() => setTab("skaters")}>Skaters</button>
        <button className={tab === "goalies" ? "on" : ""} onClick={() => setTab("goalies")}>Goalies</button>
      </span><span className="note">{lg.level === "lite" && !sk.length ? "Stats appear when this season ends." : "This season"}</span></div>
      {tab === "skaters" ? <SortTable rows={sk} cols={skCols} initial="pts" rowKey={(r) => r.p.id} limit={200} /> : <SortTable rows={gl} cols={glCols} initial="gp" rowKey={(r) => r.p.id} limit={100} />}
    </>
  );
}

export function ClubPage({ ctx, id }: { ctx: Ctx; id: string }) {
  const { rosters, owner } = useClubPlayers(ctx);
  const lg = Object.values(ctx.season.leagues ?? {}).find((l) => l.teams.some((t) => t.id === id));
  if (!lg) return <p>Team not found.</p>;
  const ct = lg.teams.find((t) => t.id === id)!;
  return (
    <>
      <p className="note"><a href={`#lg-${lg.id}`}>← {lg.short}</a></p>
      <h2>{ct.name}</h2>
      <p className="note">{lg.name}{ct.division ? ` · ${ct.division}` : ""}{ct.affiliate ? ` · affiliate of the ${ctx.teams.get(ct.affiliate)?.name}` : ""}</p>
      <ClubRoster ctx={ctx} lg={lg} roster={rosters.get(id) ?? []} owner={owner} />
    </>
  );
}

function ClubRoster({ ctx, lg, roster, owner }: { ctx: Ctx; lg: LeagueState; roster: Player[]; owner: Map<string, string> }) {
  const scout = scoutOf(ctx), uid = ctx.season.userTeamId;
  const pot = (p: Player) => scoutedPotential(p, uid, scout);
  const cols: Col<Player>[] = [
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <><PLink id={p.id} name={p.name} />{owner.get(p.id) && <span className={`tag ${owner.get(p.id) === uid ? "mine" : ""}`}>{ctx.teams.get(owner.get(p.id)!)?.abbrev}{p.contract ? "" : " rights"}</span>}</> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
    { key: "gp", label: "GP", get: (p) => (lg.skaters[p.id] ?? lg.goalies[p.id])?.gp ?? 0 },
    { key: "pts", label: "P / SV%", get: (p) => (p.goalie ? (lg.goalies[p.id]?.sa ? 1 - lg.goalies[p.id]!.ga / lg.goalies[p.id]!.sa : 0) : lg.skaters[p.id]?.pts ?? 0),
      show: (p) => (p.goalie ? (lg.goalies[p.id]?.sa ? (1 - lg.goalies[p.id]!.ga / lg.goalies[p.id]!.sa).toFixed(3).replace(/^0/, "") : "–") : lg.skaters[p.id] ? `${lg.skaters[p.id]!.g}-${lg.skaters[p.id]!.a}-${lg.skaters[p.id]!.pts}` : "–") },
    { key: "elig", label: "Draft", l: true, get: (p) => (draftEligible(p, ctx.season.year + (ctx.season.phase === "regular" || ctx.season.phase === "playoffs" ? 0 : 1)) ? 1 : 0),
      show: (p) => (p.draft ? <span className="note">{p.draft.year} #{p.draft.pick}</span> : draftEligible(p, ctx.season.year) ? <span className="tag">{ctx.season.year} eligible</span> : null) },
  ];
  return <SortTable rows={roster} cols={cols} initial="ovr" rowKey={(p) => p.id} />;
}

/** The next draft's eligible players from every league, as your scouts see them. */
export function Prospects({ ctx }: { ctx: Ctx }) {
  const { season } = ctx;
  const scout = scoutOf(ctx), uid = season.userTeamId;
  const draftYear = season.phase === "regular" || season.phase === "playoffs" || season.phase === "done" ? season.year : season.year + 1;
  const [lgf, setLgf] = useState("all");
  const rows = useMemo(() => (season.pool ?? []).filter((p) => p.club && draftEligible(p, draftYear) && (lgf === "all" || p.club.league === lgf)),
    [season, ctx.version, lgf, draftYear]); // eslint-disable-line react-hooks/exhaustive-deps
  const pot = (p: Player) => scoutedPotential(p, uid, scout);
  // your scouts' board: rank across every league, so the number stays the same when you filter
  const rank = useMemo(() => {
    const score = (p: Player) => pot(p) * 0.8 + overall(p) * 0.2;
    const all = (season.pool ?? []).filter((p) => p.club && draftEligible(p, draftYear)).sort((a, b) => score(b) - score(a));
    return new Map(all.map((p, k) => [p.id, k + 1]));
  }, [season, ctx.version, draftYear, scout]); // eslint-disable-line react-hooks/exhaustive-deps
  const lgOf = (p: Player) => season.leagues?.[p.club!.league];
  const st = (p: Player) => { const l = lgOf(p); return p.goalie ? l?.goalies[p.id] : l?.skaters[p.id]; };
  const cols: Col<Player>[] = [
    { key: "rank", label: "#", asc: true, get: (p) => rank.get(p.id) ?? 9999 },
    { key: "name", label: "Prospect", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "born", label: "Born", l: true, get: (p) => p.birth ?? "", show: (p) => <span className="note">{p.birth ?? `age ${p.age}`}</span> },
    { key: "lg", label: "League", l: true, get: (p) => lgOf(p)?.short ?? "" },
    { key: "club", label: "Team", l: true, get: (p) => lgOf(p)?.teams.find((t) => t.id === p.club!.team)?.name ?? "", show: (p) => <a href={`#club-${p.club!.team}`}>{lgOf(p)?.teams.find((t) => t.id === p.club!.team)?.name}</a> },
    { key: "gp", label: "GP", get: (p) => st(p)?.gp ?? 0 },
    { key: "pts", label: "P", get: (p) => (st(p) as { pts?: number } | undefined)?.pts ?? 0 },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
  ];
  return (
    <>
      <h2>{draftYear} draft prospects</h2>
      <p className="note">Players eligible for the {draftYear} draft (18 by Sept. 15, or passed over before), ranked by your scouts' view of potential (80%) and current ability (20%). Your scout's rating decides how accurate POT is.</p>
      <div className="bar">
        <select value={lgf} onChange={(e) => setLgf(e.target.value)} aria-label="League">
          <option value="all">All leagues</option>
          {leaguesOf(ctx).map((l) => <option key={l.id} value={l.id}>{l.short}</option>)}
        </select>
        <span className="note">{rows.length} eligible</span>
      </div>
      <SortTable rows={rows} cols={cols} initial="rank" rowKey={(p) => p.id} limit={150} />
    </>
  );
}

/** Your AHL affiliate: standing, roster, lines and tactics, and your prospects elsewhere. */
export function Affiliate({ ctx, commit }: { ctx: Ctx; commit: () => void }) {
  const { season } = ctx;
  const { rosters, owner } = useClubPlayers(ctx);
  const ct = affiliateOf(season, season.userTeamId);
  const lg = season.leagues?.ahl;
  const [view, setView] = useState<"roster" | "lines">("roster");
  const roster = ct ? rosters.get(ct.id) ?? [] : [];
  // a Team-shaped view of the club so the NHL line editor can edit its lines and tactics
  const team = useMemo(() => (ct ? affiliateTeam(ct, roster) : null), [ct, roster]);
  if (!ct || !lg || !team) return <><h2>Affiliate</h2><p className="note">This league has no AHL. Start a new Real NHL league to get your affiliate.</p></>;
  const row = clubStandings(lg).find((r) => r.teamId === ct.id);
  const mine = (season.teams.find((t) => t.id === season.userTeamId)!.reserves ?? []).filter((p) => p.club && p.club.team !== ct.id);
  const actx: Ctx = { ...ctx, teams: new Map(ctx.teams).set(season.userTeamId, team) };
  return (
    <>
      <h2>{ct.name} <span className="note" style={{ fontSize: 16 }}>AHL affiliate</span></h2>
      <p className="note">{row && row.gp ? `${row.w}-${row.l}-${row.otl}, ${row.pts} points · ` : ""}<a href={`#lg-ahl`}>AHL standings</a> · Your signed minor-leaguers play here (players under 20 drafted from the CHL go back to junior). Call players up or send them down on the Contracts page.</p>
      <div className="bar"><span className="seg">
        <button className={view === "roster" ? "on" : ""} onClick={() => setView("roster")}>Roster</button>
        <button className={view === "lines" ? "on" : ""} onClick={() => setView("lines")}>Lines &amp; tactics</button>
      </span></div>
      {view === "roster" ? <>
        <ClubRoster ctx={ctx} lg={lg} roster={roster} owner={owner} />
        <h3 style={{ marginTop: 24 }}>Your prospects elsewhere</h3>
        {mine.length ? <ProspectList ctx={ctx} list={mine} /> : <p className="note">None.</p>}
      </> : <Lines ctx={actx} commit={commit} team={team} />}
    </>
  );
}

function ProspectList({ ctx, list }: { ctx: Ctx; list: Player[] }) {
  const scout = scoutOf(ctx), uid = ctx.season.userTeamId;
  const lgOf = (p: Player) => ctx.season.leagues?.[p.club!.league];
  const cols: Col<Player>[] = [
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position }, { key: "age", label: "Age", get: (p) => p.age },
    { key: "lg", label: "League", l: true, get: (p) => lgOf(p)?.short ?? "" },
    { key: "club", label: "Team", l: true, get: (p) => lgOf(p)?.teams.find((t) => t.id === p.club!.team)?.name ?? "", show: (p) => <a href={`#club-${p.club!.team}`}>{lgOf(p)?.teams.find((t) => t.id === p.club!.team)?.name}</a> },
    { key: "pts", label: "GP / P", get: (p) => lgOf(p)?.skaters[p.id]?.pts ?? 0, show: (p) => { const l = lgOf(p)?.skaters[p.id] ?? lgOf(p)?.goalies[p.id]; return l ? `${l.gp} GP${"pts" in l ? ` · ${l.pts} P` : ""}` : "–"; } },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "pot", label: "POT", get: (p) => scoutedPotential(p, uid, scout), show: (p) => <Rating v={scoutedPotential(p, uid, scout)} /> },
    { key: "c", label: "Status", l: true, get: (p) => (p.contract ? 1 : 0), show: (p) => (p.contract ? "Signed" : <span className="note">Unsigned rights</span>) },
  ];
  return <SortTable rows={list} cols={cols} initial="pot" rowKey={(p) => p.id} />;
}

function affiliateTeam(ct: ClubTeam, roster: Player[]): Team {
  const t = {
    id: `aff-${ct.id}`, name: ct.name, abbrev: ct.abbrev, conference: "", division: ct.division ?? "", players: roster,
    get lineup() {
      const ids = new Set(roster.map((p) => p.id));
      const l = ct.lineup;
      const ok = l && [...l.forwardLines.flat(), ...l.defencePairs.flat(), l.startingGoalie, l.backupGoalie].every((id) => ids.has(id));
      if (!ok) ct.lineup = autoLineup(roster);
      return ct.lineup!;
    },
    set lineup(v) { ct.lineup = v; },
    get settings() { return ct.settings; },
    set settings(v) { ct.settings = v; },
  };
  return t as unknown as Team;
}
