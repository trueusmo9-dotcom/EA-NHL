import { useEffect, useMemo, useRef, useState } from "react";
import {
  dayDate, playerStats, ROUND_NAMES, simDay, standings,
  type Player, type Season, type StoredGame, type Team,
} from "../engine/index.js";
import { freshSeason, loadSeason, saveSeason } from "./store";
import { BoxScore, Home, Leaders, Playoffs, Roster, Schedule, Standings } from "./views";

export interface Ctx {
  season: Season;
  teams: Map<string, Team>;
  players: Map<string, Player & { teamId: string }>;
  table: ReturnType<typeof standings>;
  stats: ReturnType<typeof playerStats>;
  go: (hash: string) => void;
}

const TABS = [
  ["home", "Home"], ["standings", "Standings"], ["schedule", "Schedule"],
  ["playoffs", "Playoffs"], ["roster", "Roster"], ["leaders", "Leaders"],
] as const;

const readHash = () => location.hash.replace(/^#/, "") || "home";
const tick = () => new Promise((r) => setTimeout(r, 0));

export function App() {
  const [season, setSeason] = useState<Season>(() => loadSeason() ?? freshSeason());
  const [version, setVersion] = useState(0);
  const [route, setRoute] = useState(readHash);
  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const stop = useRef(false);

  useEffect(() => {
    const on = () => { setRoute(readHash()); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  /* eslint-disable react-hooks/exhaustive-deps */
  const teams = useMemo(() => new Map(season.teams.map((t) => [t.id, t])), [season]);
  const players = useMemo(() => {
    const m = new Map<string, Player & { teamId: string }>();
    for (const t of season.teams) for (const p of t.players) m.set(p.id, { ...p, teamId: t.id });
    return m;
  }, [season, version]); // call-ups join rosters mid-season
  const table = useMemo(() => standings(season), [season, version]);
  const stats = useMemo(() => playerStats(season), [season, version]);
  /* eslint-enable react-hooks/exhaustive-deps */

  const go = (h: string) => { location.hash = h; };
  const ctx: Ctx = { season, teams, players, table, stats, go };

  /** Sim day by day until `done` says stop, keeping the page responsive. */
  async function simUntil(done: (s: Season, days: number) => boolean) {
    if (busy) return;
    setBusy(true);
    stop.current = false;
    for (let n = 0; season.phase !== "done" && !stop.current && !done(season, n); n++) {
      simDay(season);
      if (n % 3 === 2) { setVersion((v) => v + 1); await tick(); }
    }
    setVersion((v) => v + 1);
    setSaveFailed(!saveSeason(season));
    setBusy(false);
  }

  function startNew(s: Season) {
    saveSeason(s);
    setSeason(s);
    setVersion(0);
    setNewOpen(false);
    go("home");
  }

  const phase = season.phase;
  const user = teams.get(season.userTeamId)!;
  const tab = route.startsWith("game-") ? "schedule" : route;
  const roundNo = season.playoffs.length;

  let status: string;
  if (phase === "regular") status = `${dayDate(season, season.currentDay)} · Day ${season.currentDay + 1} of ${season.dayCount}`;
  else if (phase === "playoffs") status = `Playoffs · ${ROUND_NAMES[roundNo - 1]}`;
  else status = `Champions: ${teams.get(season.champion!)!.abbrev}`;

  let view;
  if (route.startsWith("game-")) {
    const g: StoredGame | undefined = season.results[route.slice(5)];
    view = g ? <BoxScore ctx={ctx} game={g} /> : <p>That game hasn't been played yet.</p>;
  } else if (route === "standings") view = <Standings ctx={ctx} />;
  else if (route === "schedule") view = <Schedule ctx={ctx} />;
  else if (route === "playoffs") view = <Playoffs ctx={ctx} />;
  else if (route === "roster") view = <Roster ctx={ctx} />;
  else if (route === "leaders") view = <Leaders ctx={ctx} />;
  else view = <Home ctx={ctx} />;

  return (
    <>
      <header className="top">
        <div className="in">
          <div className="brand">EA-NHL<small>{season.year - 1}–{String(season.year).slice(2)} · {user.name}</small></div>
          <div className="sim">
            <span className="day">{status}</span>
            {busy ? <button onClick={() => { stop.current = true; }}>Stop</button>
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
              : null}
            <button className="ghost" disabled={busy} onClick={() => setNewOpen(true)}>New league</button>
          </div>
          <nav>
            {TABS.map(([id, label]) => (
              <a key={id} href={`#${id}`} className={tab === id ? "on" : ""}>{label}</a>
            ))}
          </nav>
        </div>
      </header>
      <main>
        {saveFailed && <div className="banner">This browser isn't saving the league, so it will reset if you reload the page.</div>}
        {view}
      </main>
      {newOpen && <NewLeague current={season} onStart={startNew} onClose={() => setNewOpen(false)} />}
    </>
  );
}

function NewLeague({ current, onStart, onClose }: { current: Season; onStart: (s: Season) => void; onClose: () => void }) {
  const [pick, setPick] = useState(current.userTeamId);
  const divisions = [...new Set(current.teams.map((t) => t.division))];
  return (
    <div className="dlg" role="dialog" aria-modal="true" aria-label="New league" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <h2>New league</h2>
        <p className="note">Starts a fresh season with newly generated players. Your current season will be replaced.</p>
        {divisions.map((d) => (
          <div key={d}>
            <h3 style={{ marginTop: 12 }}>{d}</h3>
            <div className="teams">
              {current.teams.filter((t) => t.division === d).map((t) => (
                <button key={t.id} className={pick === t.id ? "on" : ""} onClick={() => setPick(t.id)}>
                  <b>{t.abbrev}</b>{t.name}
                </button>
              ))}
            </div>
          </div>
        ))}
        <div className="bar" style={{ position: "sticky", bottom: 0, background: "var(--bg)", paddingTop: 8 }}>
          <button className="go" onClick={() => onStart(freshSeason(pick))}>Start as {current.teams.find((t) => t.id === pick)!.abbrev}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
