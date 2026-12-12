import { useEffect, useMemo, useRef, useState } from "react";
import {
  dayDate, finishDraft, finishFreeAgency, finishResigning, offseasonTrading, playerStats, ROUND_NAMES, simDay, simDraft,
  newRealSeason, standings, startNewSeason, startOffseason,
  type Player, type Season, type StoredGame, type Team,
} from "../engine/index.js";
import { loadRealData } from "./realData";
import { compressOldGames, freshSeason, loadGame, loadSeason, saveArchive, saveSeason, startLeague, storageUsed } from "./store";
import { BoxScore, Home, Leaders, Playoffs, Roster, Schedule, Standings } from "./views";
import { HistoricPlayer, PlayerPage, Stats } from "./stats";
import { Lines } from "./lines";
import { Contracts, Draft, FreeAgents, Staff, Trades } from "./office";
import { History, Records, SeasonPage } from "./history";
import { Rankings, Settings } from "./league";
import { Glossary } from "./glossary";
import { Editor } from "./editor";
import { Affiliate, ClubPage, LeaguePage, LeaguesHome, Prospects } from "./leaguesUI";

export interface Ctx {
  season: Season;
  teams: Map<string, Team>;
  /** Everyone the league knows: rostered (teamId), minors, free agents ("fa"), draft class ("draft"), retired ("ret"). */
  players: Map<string, Player & { teamId: string }>;
  table: ReturnType<typeof standings>;
  stats: ReturnType<typeof playerStats>;
  version: number;
  go: (hash: string) => void;
  /** Save after an edit and refresh the screens. */
  commit: () => Promise<void>;
  busy: boolean;
}

const NAV: [string, string, string[]][] = [
  ["home", "Home", ["home"]],
  ["standings", "Standings", ["standings"]],
  ["schedule", "Schedule", ["schedule"]],
  ["playoffs", "Playoffs", ["playoffs"]],
  ["lines", "Team", ["lines", "roster", "contracts", "affiliate", "staff"]],
  ["stats", "Stats", ["stats", "leaders", "rankings", "glossary"]],
  ["trades", "Front office", ["trades", "freeagents", "draft"]],
  ["leagues", "Leagues", ["leagues", "prospects"]],
  ["history", "League", ["history", "records", "settings", "editor"]],
];
const SUB: Record<string, string> = {
  lines: "Lines", roster: "Roster", contracts: "Contracts", staff: "Staff", stats: "Stats", leaders: "Leaders",
  trades: "Trades", freeagents: "Free agents", draft: "Draft", history: "Seasons", records: "Records",
  settings: "Settings", rankings: "Rankings", glossary: "How it's calculated", editor: "Editor", leagues: "All leagues", prospects: "Draft prospects", affiliate: "Affiliate",
};

const readHash = () => location.hash.replace(/^#/, "") || "home";
const tick = () => new Promise((r) => setTimeout(r, 0));
export const seasonLabel = (year: number) => `${year - 1}–${String(year).slice(2)}`;

export function App() {
  const [season, setSeason] = useState<Season | null>(null);
  const [status, setStatus] = useState("Loading the league…");
  useEffect(() => {
    loadSeason().then(async (s) => {
      if (s) return setSeason(s);
      // first visit: the real NHL (falls back to a fictional league if the data can't load)
      setStatus("Building the NHL: 32 teams, 1,300 players and every season since 1917…");
      let fresh: Season;
      try {
        const { league, history, leagues } = await loadRealData();
        fresh = newRealSeason(league, history, "tor", undefined, undefined, leagues);
      } catch {
        fresh = freshSeason();
      }
      await startLeague(fresh);
      setSeason(fresh);
    });
  }, []);
  if (!season) return <p style={{ padding: 24 }}>{status}</p>;
  return <Game key={season.seed} season={season} onNew={async (s) => { await startLeague(s); setSeason(s); location.hash = "home"; }} />;
}

function Game({ season, onNew }: { season: Season; onNew: (s: Season) => void }) {
  const [version, setVersion] = useState(0);
  const [route, setRoute] = useState(readHash);
  const [busy, setBusy] = useState(false);
  // leagues from before the real-NHL update are offered the switch once
  const [newOpen, setNewOpen] = useState(!season.real && !sessionStorage.getItem("eanhl-real-offered"));
  const [saveFailed, setSaveFailed] = useState(false);
  const [used, setUsed] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const stop = useRef(false);

  useEffect(() => {
    const on = () => { setRoute(readHash()); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => { storageUsed().then(setUsed); }, [version]);

  /* eslint-disable react-hooks/exhaustive-deps */
  // current teams, plus defunct / relocated franchises from imported history (name and abbreviation only)
  const teams = useMemo(() => new Map<string, Team>([
    ...Object.entries(season.oldTeams ?? {}).map(([id, t]) => [id, { id, name: t.name, abbrev: t.abbrev, conference: "", division: "", players: [], lineup: undefined } as unknown as Team] as const),
    ...season.teams.map((t) => [t.id, t] as const),
  ]), [season, version]);
  const players = useMemo(() => {
    const m = new Map<string, Player & { teamId: string }>();
    for (const p of season.retired) m.set(p.id, { ...p, teamId: "ret" });
    for (const p of season.pool ?? []) m.set(p.id, { ...p, teamId: "club" });
    for (const p of season.draft?.prospects ?? []) m.set(p.id, { ...p, teamId: "draft" });
    for (const p of season.freeAgents) m.set(p.id, { ...p, teamId: "fa" });
    for (const t of season.teams) for (const p of [...t.players, ...(t.reserves ?? [])]) m.set(p.id, { ...p, teamId: t.id });
    return m;
  }, [season, version]);
  const table = useMemo(() => standings(season), [season, version]);
  const stats = useMemo(() => playerStats(season), [season, version]);
  /* eslint-enable react-hooks/exhaustive-deps */

  const go = (h: string) => { location.hash = h; };
  const commit = async () => { setVersion((v) => v + 1); setSaveFailed(!(await saveSeason(season))); };
  const ctx: Ctx = { season, teams, players, table, stats, version, go, commit, busy };

  async function simUntil(done: (s: Season, days: number) => boolean) {
    if (busy) return;
    setBusy(true);
    stop.current = false;
    for (let n = 0; (season.phase === "regular" || season.phase === "playoffs") && !stop.current && !done(season, n); n++) {
      simDay(season);
      if (n % 3 === 2) { setVersion((v) => v + 1); await tick(); }
    }
    await commit();
    setBusy(false);
  }

  /** Run an off-season step, save, and optionally jump to a screen. */
  async function step(fn: () => void | Promise<void>, to?: string) {
    if (busy) return;
    setBusy(true);
    setErr("");
    await tick();
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
      return;
    }
    await commit();
    setBusy(false);
    if (to) go(to);
  }

  const phase = season.phase;
  const user = teams.get(season.userTeamId)!;
  const roundNo = season.playoffs.length;
  const d = season.draft;
  const userOnClock = phase === "draft" && d && d.current < d.order.length && d.order[d.current]!.teamId === season.userTeamId;
  const next = seasonLabel(season.year + 1);

  let status: string;
  if (phase === "regular") status = `${dayDate(season, season.currentDay)} · Day ${season.currentDay + 1} of ${season.dayCount}`;
  else if (phase === "playoffs") status = `Playoffs · ${ROUND_NAMES[roundNo - 1]}`;
  else if (phase === "done") status = `Champions: ${teams.get(season.champion!)!.abbrev}`;
  else if (phase === "draft") status = d && d.current < d.order.length ? `${season.year} draft · pick ${d.current + 1}` : `${season.year} draft complete`;
  else if (phase === "resign") status = "Off-season · re-signing";
  else if (phase === "freeagency") status = "Off-season · free agency";
  else status = `Training camp · ${next}`;

  const actions = busy ? <button onClick={() => { stop.current = true; }}>Stop</button>
    : phase === "regular" ? <>
        <button onClick={() => simUntil((_, n) => n >= 1)}>Sim day</button>
        <button onClick={() => simUntil((_, n) => n >= 7)}>Sim week</button>
        <button onClick={() => simUntil((s) => s.phase !== "regular")}>Sim to playoffs</button>
      </>
    : phase === "playoffs" ? <>
        <button onClick={() => simUntil((_, n) => n >= 1)}>Sim day</button>
        <button onClick={() => simUntil((s) => s.playoffs.length > roundNo)}>Sim round</button>
        <button onClick={() => simUntil(() => false)}>Sim to the Cup</button>
      </>
    : phase === "done" ? <button onClick={() => step(async () => {
        const archive = startOffseason(season);
        await saveArchive(season, archive);
        await compressOldGames(season);
        offseasonTrading(season, 1, 2);
      }, "draft")}>Start off-season</button>
    : phase === "draft" ? <>
        {d && d.current < d.order.length && !userOnClock && <button onClick={() => step(() => simDraft(season), "draft")}>Sim to my pick</button>}
        {userOnClock && <button onClick={() => go("draft")}>You're on the clock</button>}
        <button onClick={() => step(() => { finishDraft(season); offseasonTrading(season, 2, 1); }, "contracts")}>{d && d.current < d.order.length ? "Auto-finish draft" : "Continue to re-signing"}</button>
      </>
    : phase === "resign" ? <button onClick={() => step(() => { finishResigning(season); offseasonTrading(season, 3, 10); }, "freeagents")}>Continue to free agency</button>
    : phase === "freeagency" ? <button onClick={() => step(() => finishFreeAgency(season), "home")}>Finish free agency</button>
    : <button onClick={() => step(() => startNewSeason(season), "home")}>Start the {next} season</button>;

  const group = route.startsWith("game-") ? "schedule" : route.startsWith("player-") ? "stats" : route.startsWith("season-") ? "history"
    : route.startsWith("lg-") || route.startsWith("club-") ? "leagues"
    : NAV.find(([, , r]) => r.includes(route))?.[0] ?? "home";
  const subs = NAV.find(([id]) => id === group)?.[2] ?? [];

  let view;
  if (route.startsWith("game-")) view = <GameRoute key={route} ctx={ctx} id={route.slice(5)} />;
  else if (route.startsWith("player-")) {
    const id = route.slice(7);
    view = players.has(id) ? <PlayerPage key={id} ctx={ctx} id={id} /> : <HistoricPlayer key={id} ctx={ctx} id={id} />;
  } else if (route.startsWith("season-")) view = <SeasonPage ctx={ctx} year={Number(route.slice(7))} />;
  else if (route.startsWith("lg-")) view = <LeaguePage key={route} ctx={ctx} id={route.slice(3)} />;
  else if (route.startsWith("club-")) view = <ClubPage key={route} ctx={ctx} id={route.slice(5)} />;
  else view = ({
    standings: <Standings ctx={ctx} />, schedule: <Schedule ctx={ctx} />, playoffs: <Playoffs ctx={ctx} />,
    roster: <Roster ctx={ctx} />, lines: <Lines ctx={ctx} commit={commit} />, contracts: <Contracts ctx={ctx} />,
    staff: <Staff ctx={ctx} />, stats: <Stats ctx={ctx} />, leaders: <Leaders ctx={ctx} />, trades: <Trades ctx={ctx} />,
    freeagents: <FreeAgents ctx={ctx} />, draft: <Draft ctx={ctx} />, history: <History ctx={ctx} />, records: <Records ctx={ctx} />,
    settings: <Settings ctx={ctx} />, rankings: <Rankings ctx={ctx} />, glossary: <Glossary ctx={ctx} />, editor: <Editor ctx={ctx} />,
    leagues: <LeaguesHome ctx={ctx} />, prospects: <Prospects ctx={ctx} />, affiliate: <Affiliate ctx={ctx} commit={commit} />,
  } as Record<string, JSX.Element>)[route] ?? <Home ctx={ctx} />;

  return (
    <>
      <header className="top">
        <div className="in">
          <div className="brand">EA-NHL<small>{seasonLabel(season.year)} · {user.name}</small></div>
          <div className="sim">
            <span className="day">{status}</span>
            {actions}
            <button className="ghost" disabled={busy} onClick={() => setNewOpen(true)}>New league</button>
          </div>
          <nav>
            {NAV.map(([id, label, r]) => (
              <a key={id} href={`#${r[0]}`} className={group === id ? "on" : ""}>{label}</a>
            ))}
          </nav>
        </div>
      </header>
      {subs.length > 1 && (
        <div className="subnav"><div className="in">
          {subs.map((r) => <a key={r} href={`#${r}`} className={route === r ? "on" : ""}>{SUB[r]}</a>)}
        </div></div>
      )}
      <main>
        {saveFailed && <div className="banner">This browser isn't saving the league, so it will reset if you reload the page.</div>}
        {err && <div className="banner">{err} <a href="#contracts" style={{ color: "#fff" }}>Go to Contracts</a></div>}
        {view}
        <p className="note foot">
          Saved in this browser{used !== null ? ` · ${(used / 1048576).toFixed(1)} MB used` : ""} · {season.history.length} past season{season.history.length === 1 ? "" : "s"} · box scores kept for 5 seasons (record games forever)
        </p>
      </main>
      {newOpen && <NewLeague current={season} onStart={(s) => { setNewOpen(false); onNew(s); }} onClose={() => setNewOpen(false)} />}
    </>
  );
}

/** Box score, loading it from storage if it's from a past season. */
function GameRoute({ ctx, id }: { ctx: Ctx; id: string }) {
  const [g, setG] = useState<StoredGame | null | undefined>(ctx.season.results[id]);
  useEffect(() => { if (!g) loadGame(ctx.season, id).then(setG); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (g === undefined) return <p>Loading box score…</p>;
  if (g === null) return <p>That box score isn't available. Box scores are kept for five seasons, plus every record-setting game.</p>;
  return <BoxScore ctx={ctx} game={g} />;
}

function NewLeague({ current, onStart, onClose }: { current: Season; onStart: (s: Season) => void; onClose: () => void }) {
  const [mode, setMode] = useState<"real" | "fictional">("real");
  const [real, setReal] = useState<Awaited<ReturnType<typeof loadRealData>> | null>(null);
  const [err, setErr] = useState("");
  const [starting, setStarting] = useState(false);
  useEffect(() => { if (mode === "real" && !real) loadRealData().then(setReal).catch((e) => setErr(String(e.message ?? e))); }, [mode, real]);
  const fictional = useMemo(() => freshSeason(undefined, 1), []);
  const teamList = mode === "real" ? (real?.league.teams ?? []) : fictional.teams;
  const [pick, setPick] = useState(current.real ? current.userTeamId : "tor");
  const chosen = teamList.find((t) => t.id === pick) ?? teamList[0];
  const divisions = [...new Set(teamList.map((t) => t.division))];
  const close = () => { sessionStorage.setItem("eanhl-real-offered", "1"); onClose(); };
  const start = async () => {
    if (!chosen) return;
    setStarting(true);
    await new Promise((r) => setTimeout(r, 30));
    sessionStorage.setItem("eanhl-real-offered", "1");
    onStart(mode === "real" && real ? newRealSeason(real.league, real.history, chosen.id, undefined, undefined, real.leagues) : freshSeason(chosen.id));
  };
  return (
    <div className="dlg" role="dialog" aria-modal="true" aria-label="New league" onClick={close}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <h2>New league</h2>
        <div className="bar">
          <span className="seg">
            <button className={mode === "real" ? "on" : ""} onClick={() => { setMode("real"); setPick("tor"); }}>Real NHL 2026-27</button>
            <button className={mode === "fictional" ? "on" : ""} onClick={() => { setMode("fictional"); setPick(fictional.teams[0]!.id); }}>Fictional league</button>
          </span>
        </div>
        <p className="note">
          {mode === "real"
            ? "Today's NHL: real teams, rosters, contracts and prospects, with ratings built from the last three seasons, and every NHL season since 1917-18 in the record book."
            : "A league of made-up teams and players."}
          {" "}Your current league and its history will be replaced.
        </p>
        {mode === "real" && !real && !err && <p>Loading NHL data…</p>}
        {err && <p className="msg">The NHL data couldn't load ({err}). You can still start a fictional league.</p>}
        {divisions.map((d) => (
          <div key={d}>
            <h3 style={{ marginTop: 12 }}>{d}</h3>
            <div className="teams">
              {teamList.filter((t) => t.division === d).map((t) => (
                <button key={t.id} className={chosen?.id === t.id ? "on" : ""} onClick={() => setPick(t.id)}>
                  <b>{t.abbrev}</b>{t.name}
                </button>
              ))}
            </div>
          </div>
        ))}
        <div className="bar" style={{ position: "sticky", bottom: 0, background: "var(--bg)", paddingTop: 8 }}>
          <button className="go" disabled={!chosen || starting} onClick={start}>{starting ? "Building the league…" : `Start as ${chosen?.abbrev ?? ""}`}</button>
          <button onClick={close}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
