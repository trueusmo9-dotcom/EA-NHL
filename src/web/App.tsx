import { useEffect, useMemo, useRef, useState } from "react";
import {
  playerStats, seasonDone, simDay, standings,
  type Player, type Season, type StoredGame, type Team,
} from "../engine/index.js";
import { freshSeason, loadSeason, saveSeason } from "./store";
import { BoxScore, Home, Leaders, Roster, Schedule, Standings } from "./views";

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
  ["roster", "Roster"], ["leaders", "Leaders"],
] as const;

function readHash() {
  return location.hash.replace(/^#/, "") || "home";
}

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

  const teams = useMemo(() => new Map(season.teams.map((t) => [t.id, t])), [season]);
  const players = useMemo(() => {
    const m = new Map<string, Player & { teamId: string }>();
    for (const t of season.teams) for (const p of t.players) m.set(p.id, { ...p, teamId: t.id });
    return m;
  }, [season]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const table = useMemo(() => standings(season), [season, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stats = useMemo(() => playerStats(season), [season, version]);

  const go = (h: string) => { location.hash = h; };
  const ctx: Ctx = { season, teams, players, table, stats, go };

  /** Sim `days` days, yielding to the browser between days so the page stays responsive. */
  async function sim(days: number) {
    if (busy) return;
    setBusy(true);
    stop.current = false;
    for (let i = 0; i < days && !seasonDone(season) && !stop.current; i++) {
      simDay(season);
      if (i % 3 === 2 || i === days - 1) {
        setVersion((v) => v + 1);
        await new Promise((r) => setTimeout(r, 0));
      }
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

  const done = seasonDone(season);
  const user = teams.get(season.userTeamId)!;
  const tab = route.startsWith("game-") ? "schedule" : route;

  let view;
  if (route.startsWith("game-")) {
    const g: StoredGame | undefined = season.results[route.slice(5)];
    view = g ? <BoxScore ctx={ctx} game={g} /> : <p>That game hasn't been played yet.</p>;
  } else if (route === "standings") view = <Standings ctx={ctx} />;
  else if (route === "schedule") view = <Schedule ctx={ctx} />;
  else if (route === "roster") view = <Roster ctx={ctx} />;
  else if (route === "leaders") view = <Leaders ctx={ctx} />;
  else view = <Home ctx={ctx} />;

  return (
    <>
      <header className="top">
        <div className="in">
          <div className="brand">EA-NHL<small>{season.year - 1}–{String(season.year).slice(2)} · {user.name}</small></div>
          <div className="sim">
            <span className="day">{done ? "Regular season final" : `Day ${season.currentDay + 1} of ${season.dayCount}`}</span>
            {busy
              ? <button onClick={() => { stop.current = true; }}>Stop</button>
              : <>
                  <button disabled={done} onClick={() => sim(1)}>Sim day</button>
                  <button disabled={done} onClick={() => sim(7)}>Sim week</button>
                  <button disabled={done} onClick={() => sim(season.dayCount)}>Sim to end</button>
                </>}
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
  // team ids/names are fixed; ratings are regenerated for every new league
  return (
    <div className="dlg" role="dialog" aria-modal="true" aria-label="New league" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <h2>New league</h2>
        <p className="note">Starts a fresh season with newly generated players. Your current season will be replaced.</p>
        <div className="teams">
          {current.teams.map((t) => (
            <button key={t.id} className={pick === t.id ? "on" : ""} onClick={() => setPick(t.id)}>
              <b>{t.abbrev}</b>{t.name}
            </button>
          ))}
        </div>
        <div className="bar">
          <button className="go" onClick={() => onStart(freshSeason(pick))}>Start as {current.teams.find((t) => t.id === pick)!.abbrev}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

