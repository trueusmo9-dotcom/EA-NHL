// Main menu: continue, load, rename and delete saves; start a new league; edit the player
// database that every new real-NHL league starts from; default settings and sim tuning.

import { useEffect, useMemo, useState } from "react";
import { DEFAULT_LEAGUE_SETTINGS, playerStats, standings, type LeagueSettings, type Player, type Season, type Team } from "../engine/index.js";
import type { Ctx } from "./App";
import { seasonLabel } from "./App";
import { applyDb, buildReal, diff, syncSave, isGenerated, loadDb, loadDefaults, saveDb, saveDefaults, snapshot, type CustomDb, type PlayerEdit } from "./custom";
import { Editor } from "./editor";
import { SettingsForm } from "./league";
import { loadRealData } from "./realData";
import { createSave, deleteSave, freshSeason, listSaves, loadSave, renameSave, saveSeason, type SaveInfo } from "./store";

type Tab = "saves" | "new" | "db" | "defaults";
type RealData = Awaited<ReturnType<typeof loadRealData>>;
let realCache: Promise<RealData> | null = null;
const real = () => (realCache ??= loadRealData());
const tick = () => new Promise((r) => setTimeout(r, 30));

export function Menu({ onPlay }: { onPlay: (s: Season) => void }) {
  const [saves, setSaves] = useState<SaveInfo[] | null>(null);
  const [tab, setTab] = useState<Tab>("saves");
  const [msg, setMsg] = useState("");
  const refresh = () => listSaves().then((x) => { setSaves(x); return x; });
  useEffect(() => { refresh().then((x) => { if (!x.length) setTab("new"); }); }, []);

  const load = async (id: string) => {
    setMsg("Loading…");
    await tick();
    const s = await loadSave(id);
    if (!s) { setMsg("That save couldn't be loaded."); return; }
    // bring in player database edits made since this save last ran
    if (syncSave(s, await loadDb())) await saveSeason(s);
    onPlay(s);
  };

  const latest = saves?.[0];
  return (
    <div className="shell">
      <aside className="side open-always">
        <div className="sidehead"><span className="brand"><span>EA-NHL</span><small>Hockey manager</small></span></div>
        {latest && (
          <section className="gameclock">
            <div className="season">Last played</div>
            <div className="cdate">{latest.teamName}</div>
            <div className="csub">{latest.name} · {latest.status}</div>
            <div className="simbtns"><button className="go" onClick={() => load(latest.id)}>Continue</button></div>
          </section>
        )}
        <nav className="sidenav" aria-label="Main menu">
          {([["saves", "Saved leagues"], ["new", "New league"], ["db", "Player database"], ["defaults", "Default settings"]] as [Tab, string][]).map(([id, label]) => (
            <div key={id} className={`grp ${tab === id ? "on" : ""}`}>
              <a href="#" className={`gh ${tab === id ? "cur" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={(e) => { e.preventDefault(); setTab(id); setMsg(""); }}>{label}</a>
            </div>
          ))}
        </nav>
      </aside>
      <main>
        {msg && <p className="msg" role="status">{msg}</p>}
        {tab === "saves" && <Saves saves={saves} onLoad={load} onChange={refresh} onNew={() => setTab("new")} />}
        {tab === "new" && <NewGame onStart={async (s, name) => { await createSave(s, name); onPlay(s); }} />}
        {tab === "db" && <Database />}
        {tab === "defaults" && <Defaults />}
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ saves

function Saves({ saves, onLoad, onChange, onNew }: { saves: SaveInfo[] | null; onLoad: (id: string) => void; onChange: () => void; onNew: () => void }) {
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!saves) return <p>Loading saves…</p>;
  if (!saves.length) return <div className="card"><p>No saved leagues yet.</p><button className="go" onClick={onNew}>Start a new league</button></div>;
  const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      <h2>Saved leagues</h2>
      <div className="card">
        <table className="saves">
          <thead><tr><th className="l">Save</th><th className="l">Team</th><th className="l">Season</th><th className="l">Where</th><th className="l">Last played</th><th /></tr></thead>
          <tbody>{saves.map((x) => (
            <tr key={x.id}>
              <td className="l">{renaming?.id === x.id
                ? <form onSubmit={async (e) => { e.preventDefault(); await renameSave(x.id, renaming.name.trim() || x.name); setRenaming(null); onChange(); }}>
                    <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: x.id, name: e.target.value })} aria-label="Save name" />
                    <button type="submit">Save</button></form>
                : <b>{x.name}</b>}{!x.real && <span className="tag">Fictional</span>}</td>
              <td className="l">{x.teamName}</td>
              <td className="l">{seasonLabel(x.year)}</td>
              <td className="l note">{x.status}</td>
              <td className="l note">{when(x.updated)}</td>
              <td className="r nowrap">
                <button className="go" onClick={() => onLoad(x.id)}>Load</button>{" "}
                <button onClick={() => setRenaming({ id: x.id, name: x.name })}>Rename</button>{" "}
                {confirm === x.id
                  ? <><button className="danger" onClick={async () => { await deleteSave(x.id); setConfirm(null); onChange(); }}>Delete for good</button> <button onClick={() => setConfirm(null)}>Keep</button></>
                  : <button onClick={() => setConfirm(x.id)}>Delete</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ new league

function NewGame({ onStart }: { onStart: (s: Season, name: string) => Promise<void> }) {
  const [mode, setMode] = useState<"real" | "fictional">("real");
  const [data, setData] = useState<RealData | null>(null);
  const [err, setErr] = useState("");
  const [starting, setStarting] = useState(false);
  const [edits, setEdits] = useState(0);
  useEffect(() => { real().then(setData).catch((e) => setErr(String(e.message ?? e))); loadDb().then((d) => setEdits(Object.keys(d.players).length + Object.keys(d.teams).length)); }, []);
  const fictional = useMemo(() => freshSeason(undefined, 1), []);
  const teamList: { id: string; name: string; abbrev: string; division: string }[] = mode === "real" ? (data?.league.teams ?? []) : fictional.teams;
  const [pick, setPick] = useState("tor");
  const chosen = teamList.find((t) => t.id === pick) ?? teamList[0];
  const [name, setName] = useState("");
  const divisions = [...new Set(teamList.map((t) => t.division))];
  const start = async () => {
    if (!chosen) return;
    setStarting(true);
    await tick();
    const [db, defaults] = await Promise.all([loadDb(), loadDefaults()]);
    const s = mode === "real" && data ? buildReal(data, chosen.id, defaults, db) : freshSeason(chosen.id, undefined, defaults);
    await onStart(s, name.trim() || `${chosen.name} ${seasonLabel(s.year)}`);
  };
  return (
    <>
      <h2>New league</h2>
      <div className="card">
        <div className="bar">
          <span className="seg">
            <button className={mode === "real" ? "on" : ""} onClick={() => { setMode("real"); setPick("tor"); }}>Real NHL 2026-27</button>
            <button className={mode === "fictional" ? "on" : ""} onClick={() => { setMode("fictional"); setPick(fictional.teams[0]!.id); }}>Fictional league</button>
          </span>
          <label>Save name <input value={name} placeholder={chosen ? `${chosen.name} 2026–27` : ""} onChange={(e) => setName(e.target.value)} style={{ width: 240 }} /></label>
        </div>
        <p className="note">
          {mode === "real"
            ? `Today's NHL with its AHL, junior, college and European leagues, and every NHL season since 1917-18.${edits ? ` Your player database edits (${edits}) are included.` : ""}`
            : "A league of made-up teams and players (player database edits don't apply)."}
          {" "}Uses your default settings; your other saves are kept.
        </p>
        {mode === "real" && !data && !err && <p>Loading NHL data…</p>}
        {err && <p className="msg">The NHL data couldn't load ({err}). You can still start a fictional league.</p>}
        {divisions.map((d) => (
          <div key={d}>
            <h3 style={{ marginTop: 12 }}>{d}</h3>
            <div className="teams">
              {teamList.filter((t) => t.division === d).map((t) => (
                <button key={t.id} className={chosen?.id === t.id ? "on" : ""} onClick={() => setPick(t.id)}><b>{t.abbrev}</b>{t.name}</button>
              ))}
            </div>
          </div>
        ))}
        <div className="bar" style={{ position: "sticky", bottom: 0, background: "var(--bg)", paddingTop: 8 }}>
          <button className="go" disabled={!chosen || starting || (mode === "real" && !data)} onClick={start}>{starting ? "Building the league…" : `Start as ${chosen?.abbrev ?? ""}`}</button>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ player database

function Database() {
  const [state, setState] = useState<{ base: Map<string, PlayerEdit>; baseTeams: Map<string, string>; work: Season; db: CustomDb } | null>(null);
  const [version, setVersion] = useState(0);
  const [err, setErr] = useState("");
  const rebuild = async (db?: CustomDb) => {
    const data = await real();
    await tick();
    const d = db ?? await loadDb();
    const pristine = buildReal(data, "tor", DEFAULT_LEAGUE_SETTINGS, { players: {}, teams: {} }, 1);
    const work = buildReal(data, "tor", DEFAULT_LEAGUE_SETTINGS, { players: {}, teams: {} }, 1);
    applyDb(work, d);
    setState({ base: snapshot(pristine), baseTeams: new Map(pristine.teams.map((t) => [t.id, `${t.name}|${t.abbrev}`])), work, db: d });
    setVersion((v) => v + 1);
  };
  useEffect(() => { rebuild().catch((e) => setErr(String(e.message ?? e))); }, []);

  const ctx = useMemo<Ctx | null>(() => {
    if (!state) return null;
    const s = state.work;
    const teams = new Map<string, Team>(s.teams.map((t) => [t.id, t]));
    const players = new Map<string, Player & { teamId: string }>();
    for (const p of s.retired) players.set(p.id, { ...p, teamId: "ret" });
    for (const p of s.pool ?? []) if (!isGenerated(p.id)) players.set(p.id, { ...p, teamId: "club" });
    for (const p of s.freeAgents) players.set(p.id, { ...p, teamId: "fa" });
    for (const t of s.teams) for (const p of [...t.players, ...(t.reserves ?? [])]) players.set(p.id, { ...p, teamId: t.id });
    return {
      season: s, teams, players, table: standings(s), stats: playerStats(s), version, busy: false, go: () => {},
      commit: async () => {
        const db = diff(state.base, s, state.db);
        for (const t of s.teams) if (state.baseTeams.get(t.id) !== `${t.name}|${t.abbrev}`) db.teams[t.id] = { name: t.name, abbrev: t.abbrev };
        await saveDb(db);
        setState({ ...state, db });
        setVersion((v) => v + 1);
      },
    };
  }, [state, version]);

  if (err) return <p className="msg">The NHL data couldn't load ({err}).</p>;
  if (!state || !ctx) return <p>Loading the player database…</p>;
  const edited = Object.entries(state.db.players);
  const teamEdits = Object.keys(state.db.teams).length;
  return (
    <>
      <h2>Player database</h2>
      <Editor ctx={ctx} intro="Changes here go into every real-NHL league: new ones start with them, and saves in progress pick them up the next time you load them (ratings, potential and age change by the same amount there, so a prospect's development in that save is kept; contracts and teams only change in saves still in their first season). Use the filter to find the next three draft classes, or players in any league." />
      <h3>Your edits</h3>
      <div className="card">
        {!edited.length && !teamEdits ? <p className="note">Nothing changed yet. The database matches the real NHL import.</p> : (
          <>
            <ul className="edits">{edited.map(([id, e]) => (
              <li key={id}><b>{e.name}</b> <span className="note">{state.base.get(id)?.name !== e.name ? `(was ${state.base.get(id)?.name}) ` : ""}</span>
                <button onClick={async () => { const db = { ...state.db, players: { ...state.db.players } }; delete db.players[id]; await saveDb(db); await rebuild(db); }}>Undo</button></li>
            ))}</ul>
            {teamEdits > 0 && <p className="note">{teamEdits} team name change{teamEdits === 1 ? "" : "s"}.</p>}
            <button className="danger" onClick={async () => { const db = { players: {}, teams: {} }; await saveDb(db); await rebuild(db); }}>Undo all edits</button>
          </>
        )}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ defaults

function Defaults() {
  const [st, setSt] = useState<LeagueSettings | null>(null);
  useEffect(() => { loadDefaults().then(setSt); }, []);
  if (!st) return <p>Loading…</p>;
  return (
    <>
      <h2>Default settings</h2>
      <p className="note">Every new league starts with these. Each save keeps its own copy, which you can change in that league under League › Settings.</p>
      <SettingsForm key={JSON.stringify(st)} value={st} showLeagues savedNote="Saved. New leagues will use these."
        onSave={async (x) => { await saveDefaults(x); setSt(x); }} />
    </>
  );
}
