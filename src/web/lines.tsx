// Line editor for the user's team: lines, pairs, goalies, PP/PK units and coaching settings.
// Click a player then another slot (or bench player) to swap them; on desktop you can also drag.

import { activateFromLtir, chemistryLabel, fitCount, ltirInfo, placeOnLtir, secondaryPos, slotFit, fitLabel, lineChemistry, pairChemistry, PK_INFO, PP_INFO, specialTeamsMods, styleOf, STYLE_HELP } from "../engine/index.js";
import { useEffect, useRef, useState } from "react";
import {
  autoLineup, DEFAULT_SETTINGS, repairLineup, offenceRating, defenceRating, overall,
  type Deployment, type Lineup, type Player, type Team, type TeamSettings,
} from "../engine/index.js";
import type { Ctx } from "./App";
import { Rating } from "./views";

type Slot = string; // f{line}-{0..2} | d{pair}-{0..1} | g{0|1} | pp{1|2}-{0..4} | pk{1|2}-{0..3}
type Pick = { slot: Slot } | { bench: string };

const F_POS = ["LW", "C", "RW"] as const;

function getSlot(lu: Lineup, s: Slot): string | undefined {
  if (s[0] === "f") { const [l, j] = s.slice(1).split("-").map(Number); return lu.forwardLines[l!]?.[j!]; }
  if (s[0] === "d") { const [l, j] = s.slice(1).split("-").map(Number); return lu.defencePairs[l!]?.[j!]; }
  if (s === "g0") return lu.startingGoalie;
  if (s === "g1") return lu.backupGoalie;
  const [unit, j] = [s.slice(0, 3), Number(s.split("-")[1])];
  return unitOf(lu, unit)[j];
}

function setSlot(lu: Lineup, s: Slot, id: string) {
  if (s[0] === "f") { const [l, j] = s.slice(1).split("-").map(Number); lu.forwardLines[l!]![j!] = id; return; }
  if (s[0] === "d") { const [l, j] = s.slice(1).split("-").map(Number); lu.defencePairs[l!]![j!] = id; return; }
  if (s === "g0") { lu.startingGoalie = id; return; }
  if (s === "g1") { lu.backupGoalie = id; return; }
  unitOf(lu, s.slice(0, 3))[Number(s.split("-")[1])] = id;
}

function unitOf(lu: Lineup, unit: string): string[] {
  if (unit === "pp1") return lu.ppUnit;
  if (unit === "pp2") return (lu.ppUnit2 ??= [...lu.ppUnit]);
  if (unit === "pk1") return lu.pkUnit;
  return (lu.pkUnit2 ??= [...lu.pkUnit]);
}

const isST = (s: Slot) => s.startsWith("pp") || s.startsWith("pk");
const isG = (s: Slot) => s === "g0" || s === "g1";
const dressedIds = (lu: Lineup) => new Set([...lu.forwardLines.flat(), ...lu.defencePairs.flat()]);

export function Lines({ ctx, commit, team: teamProp }: { ctx: Ctx; commit: () => void; team?: Team }) {
  const { season, players } = ctx;
  const team = teamProp ?? ctx.teams.get(season.userTeamId)!;
  const settings: TeamSettings = { ...DEFAULT_SETTINGS, ...team.settings };
  // roster moves (trades, releases, off-season) can leave departed players in saved lines
  const onRoster = new Set(team.players.map((p) => p.id));
  const used = [...team.lineup.forwardLines.flat(), ...team.lineup.defencePairs.flat(), team.lineup.startingGoalie, team.lineup.backupGoalie];
  // injured players (and anyone on LTIR) go to injured reserve: out of the lines, best healthy extra in
  const out = new Set([...Object.keys(season.injuries), ...Object.keys(season.ltir ?? {})]);
  if (used.some((id) => !onRoster.has(id) || out.has(id))) {
    try { team.lineup = repairLineup(team.lineup, team.players, out); } catch { /* not enough healthy players */ }
  }
  const lu = team.lineup;
  // make sure second units exist so they can be edited
  lu.ppUnit2 ??= autoLineup(team.players, new Set(Object.keys(season.injuries))).ppUnit2;
  lu.pkUnit2 ??= autoLineup(team.players, new Set(Object.keys(season.injuries))).pkUnit2;

  const [sel, setSel] = useState<Pick | null>(null);
  const [msg, setMsg] = useState("");
  const P = (id: string) => players.get(id) as Player | undefined;
  const nm = (id: string) => P(id)?.name ?? "—";
  const dressed = dressedIds(lu);
  const injured = (id: string) => !!season.injuries[id];

  function save(next: Partial<TeamSettings> = {}, text = "") {
    team.settings = { ...settings, ...next };
    setMsg(text);
    commit();
  }

  function editLines(text: string) {
    team.settings = { ...settings, autoLines: false };
    setMsg(text);
    setSel(null);
    commit();
  }

  /** Apply the action for "source then target". */
  function act(a: Pick, b: Pick) {
    if ("bench" in a && "bench" in b) { setSel(b); return; }
    if ("bench" in a) return act(b, a); // always handle as slot first
    const sa = a.slot;
    const idA = getSlot(lu, sa)!;

    if ("bench" in b) {
      const pb = P(b.bench)!;
      if (injured(pb.id)) { setMsg(`${pb.name} is injured.`); setSel(null); return; }
      if (isST(sa)) {
        if (!dressed.has(pb.id)) { setMsg(`${pb.name} isn't dressed. Put him in a line first, then on a unit.`); setSel(null); return; }
      }
      if (isG(sa) !== !!pb.goalie) { setMsg(isG(sa) ? "Only goalies can go in net." : "Goalies can only go in the goalie slots."); setSel(null); return; }
      if (isST(sa)) {
        const unit = unitOf(lu, sa.slice(0, 3));
        if (unit.includes(pb.id)) { setMsg(`${pb.name} is already on that unit.`); setSel(null); return; }
        setSlot(lu, sa, pb.id);
        return editLines(`${pb.name} added to ${sa.slice(0, 3).toUpperCase()}.`);
      }
      // dressing a bench player: he also inherits the removed player's special-teams spots
      setSlot(lu, sa, pb.id);
      if (!isG(sa)) for (const u of ["pp1", "pp2", "pk1", "pk2"]) {
        const unit = unitOf(lu, u);
        const k = unit.indexOf(idA);
        if (k >= 0 && !unit.includes(pb.id)) unit[k] = pb.id;
      }
      return editLines(`${pb.name} in, ${nm(idA)} out.`);
    }

    const sb = b.slot;
    if (sa === sb) { setSel(null); return; }
    const idB = getSlot(lu, sb)!;
    if (isG(sa) !== isG(sb)) { setMsg("Goalies and skaters can't swap."); setSel(null); return; }

    if (isST(sa) && isST(sb)) {
      const ua = sa.slice(0, 3), ub = sb.slice(0, 3);
      if (ua !== ub && (unitOf(lu, ua).includes(idB) || unitOf(lu, ub).includes(idA))) {
        setMsg("That would put the same player on a unit twice."); setSel(null); return;
      }
      setSlot(lu, sa, idB); setSlot(lu, sb, idA);
      return editLines(`Swapped ${nm(idA)} and ${nm(idB)}.`);
    }
    if (isST(sa) !== isST(sb)) {
      // line player -> special-teams slot: assign him to the unit
      const [st, from] = isST(sa) ? [sa, idB] : [sb, idA];
      const unit = unitOf(lu, st.slice(0, 3));
      if (unit.includes(from)) { setMsg(`${nm(from)} is already on that unit.`); setSel(null); return; }
      setSlot(lu, st, from);
      return editLines(`${nm(from)} added to ${st.slice(0, 3).toUpperCase()}.`);
    }
    setSlot(lu, sa, idB); setSlot(lu, sb, idA);
    editLines(`Swapped ${nm(idA)} and ${nm(idB)}.`);
  }

  function click(p: Pick) {
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (!sel) { setSel(p); setMsg(""); return; }
    act(sel, p);
  }

  const isSel = (p: Pick) => !!sel && JSON.stringify(sel) === JSON.stringify(p);

  // drag with the mouse: press on a card, release over another card
  const dragging = useRef<{ from: Pick; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = dragging.current;
      if (d && !d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) { d.moved = true; setSel(d.from); }
    };
    const up = (e: PointerEvent) => {
      const d = dragging.current;
      dragging.current = null;
      if (!d?.moved) return;
      suppressClick.current = true;
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-pick]") as HTMLElement | null;
      if (el) actRef.current(d.from, JSON.parse(el.dataset.pick!)); else setSel(null);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    return () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
  }, []);
  const drag = (p: Pick) => ({
    "data-pick": JSON.stringify(p),
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType === "mouse") dragging.current = { from: p, x: e.clientX, y: e.clientY, moved: false }; },
  });

  const card = (slot: Slot, want?: string) => {
    const id = getSlot(lu, slot);
    const p = id ? P(id) : undefined;
    const pick = { slot };
    const off = p && want && (want === "D" ? p.position !== "D" : p.position === "D" || p.position === "G");
    return (
      <button key={slot} className={`pc ${isSel(pick) ? "sel" : ""} ${off ? "warn" : ""}`} onClick={() => click(pick)} {...drag(pick)}>
        {p ? <>
          <span className="pn">{p.name}</span>
          <span className="pm">
            <Rating v={overall(p)} /> {p.position}
            {want && p.position !== want && (secondaryPos(p) === want
              ? <span className="tag" title="His secondary position: only a small penalty">at {want} (2nd) {Math.round((slotFit(p, want) - 1) * 100)}%</span>
              : <span className="tag warnpos" title="Playing out of position lowers his effective ratings">at {want} {Math.round((slotFit(p, want) - 1) * 100)}%</span>)}
            {injured(p.id) && <span className="tag bad">INJ</span>}
            {p.skater && <span className="tag style" title={STYLE_HELP[styleOf(p)]}>{styleOf(p)}</span>}
            {p.form && <span className={`tag form ${p.form.kind}`} title={p.form.why ? `Since ${p.form.why}` : undefined}>{p.form.kind === "hot" ? "HOT" : "COLD"}</span>}
          </span>
          {p.skater && <span className="pr">SHT {p.skater.shooting} · PAS {p.skater.passing} · DEF {p.skater.defense}{want === "C" ? ` · FO ${p.skater.faceoffs}` : ""}</span>}
          {p.goalie && <span className="pr">GTD {p.goalie.goaltending} · REB {p.goalie.rebound}</span>}
        </> : <span className="pn">Empty</span>}
      </button>
    );
  };

  const avg = (ids: string[], f: (p: Player) => number) => Math.round(ids.reduce((s, id) => s + (P(id) ? f(P(id)!) : 0), 0) / ids.length);
  const lineStr = (ids: string[]) => avg(ids, overall);
  const chemTag = (ids: string[], pair: boolean) => {
    const ps = ids.map((id) => P(id)).filter((p): p is NonNullable<typeof p> => !!p && !!p.skater);
    if (ps.length !== ids.length) return null;
    const c = pair ? pairChemistry(ps) : lineChemistry(ps);
    const lbl = chemistryLabel(c.score);
    return <span className={`chem c${lbl}`} title={c.notes.length ? `Chemistry: ${c.notes.join("; ")}` : "No strong fit either way"}>
      {lbl} chemistry {c.bonus > 0 ? `+${c.bonus}` : c.bonus < 0 ? c.bonus : "±0"}
    </span>;
  };

  const bench = team.players.filter((p) => !dressed.has(p.id) && p.id !== lu.startingGoalie && p.id !== lu.backupGoalie && !out.has(p.id))
    .sort((a, b) => overall(b) - overall(a));
  const ir = team.players.filter((p) => out.has(p.id)).sort((a, b) => (season.injuries[b.id]?.daysLeft ?? 0) - (season.injuries[a.id]?.daysLeft ?? 0));
  const isUser = team.id === season.userTeamId;
  const ltirAct = (fn: () => string | null, ok: string) => { const err = fn(); setMsg(err ?? ok); commit(); };

  return (
    <>
      <div className="bar">
        <h2 style={{ margin: 0, marginRight: "auto" }}>{team.name} lines</h2>
        <button onClick={() => {
          team.lineup = autoLineup(team.players, new Set(Object.keys(season.injuries)));
          setSel(null);
          save({ autoLines: false }, "Lines reset to the best available players.");
        }}>Reset to best lines</button>
      </div>

      <div className="card settings">
        <label className="chk">
          <input type="checkbox" checked={settings.autoLines} onChange={(e) => save({ autoLines: e.target.checked }, e.target.checked ? "The coach will set lines before every game." : "Your lines will be used every game.")} />
          Let the coach set lines automatically
        </label>
        <label>Ice time
          <select value={settings.deployment} onChange={(e) => save({ deployment: e.target.value as Deployment }, "Ice-time plan updated.")}>
            <option value="top-heavy">Top-heavy: lean on line 1 and pair 1</option>
            <option value="standard">Standard</option>
            <option value="balanced">Balanced: roll four lines</option>
          </select>
        </label>
        <label>Goalies
          <select value={settings.goalies} onChange={(e) => save({ goalies: e.target.value as TeamSettings["goalies"] }, "Goalie plan updated.")}>
            <option value="rotate">Rotate: backup starts most back-to-backs</option>
            <option value="starter">Ride the starter unless injured</option>
          </select>
        </label>
        <label>Style
          <select value={settings.style ?? "balanced"} onChange={(e) => save({ style: e.target.value as TeamSettings["style"] }, "Team style updated.")}>
            <option value="defensive">Defensive: fewer chances both ways</option>
            <option value="balanced">Balanced</option>
            <option value="offensive">Offensive: more chances both ways</option>
          </select>
        </label>
        <label>Forecheck
          <select value={settings.forecheck ?? "normal"} onChange={(e) => save({ forecheck: e.target.value as TeamSettings["forecheck"] }, "Forecheck updated.")}>
            <option value="passive">Passive: sit back, fewer odd-man rushes, less tiring</option>
            <option value="normal">Normal</option>
            <option value="aggressive">Aggressive: more takeaways and pressure, more rushes against, more tiring</option>
          </select>
        </label>
        <label>Physicality
          <select value={settings.physicality ?? "normal"} onChange={(e) => save({ physicality: e.target.value as TeamSettings["physicality"] }, "Physicality updated.")}>
            <option value="low">Low: stay out of the box</option>
            <option value="normal">Normal</option>
            <option value="high">High: more hits and opponent turnovers, more penalties</option>
          </select>
        </label>
        <label className="chk">
          <input type="checkbox" checked={settings.matchLines ?? true} onChange={(e) => save({ matchLines: e.target.checked }, e.target.checked ? "Line matching on." : "Line matching off.")} />
          Match a line against their top line
        </label>
        {(settings.matchLines ?? true) && <label>Matching line
          <select value={settings.matchLine ?? 2} onChange={(e) => save({ matchLine: Number(e.target.value) }, "Matching line updated.")}>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n - 1}>Line {n}{n === 3 ? " (checking line)" : ""}</option>)}
          </select>
        </label>}
        <p className="note" style={{ margin: 0 }}>
          {settings.autoLines
            ? "Auto lines are on, so the coach rebuilds lines before each game. Editing any slot below turns this off."
            : "Your lines are used every game. Injured players are swapped out automatically for that night only."}
        </p>
      </div>

      <p className="note">Each player's style comes from his tendencies. Lines whose styles fit (a shooter with a playmaker, someone minding the defence; an attacking defenceman with a stay-at-home partner) get a ratings bonus while they're on the ice together; poor fits get a penalty. Hover a chemistry tag to see why.</p>
      <p className={`msg ${msg ? "" : "note"}`} role="status">{msg || (sel ? "Now click another player or slot to swap, or click again to cancel." : "Click a player, then another slot or a bench player to swap them. On a computer you can also drag.")}</p>

      <div className="lgrid">
        <section className="card">
          <h3>Forwards</h3>
          {lu.forwardLines.map((line, i) => (
            <div key={i} className="lrow">
              <span className="lh">Line {i + 1}<small>OVR {lineStr(line)} · {Math.round(100 * (({ "top-heavy": [36, 30, 21, 13], standard: [31, 28, 23, 18], balanced: [27, 26, 25, 22] })[settings.deployment][i]!) / 100)}% EV time</small>{chemTag(line, false)}</span>
              {F_POS.map((pos, j) => card(`f${i}-${j}`, pos))}
            </div>
          ))}
        </section>
        <section className="card">
          <h3>Defence</h3>
          {lu.defencePairs.map((pair, i) => (
            <div key={i} className="lrow two">
              <span className="lh">Pair {i + 1}<small>OVR {lineStr(pair)}</small>{chemTag(pair, true)}</span>
              {card(`d${i}-0`, "D")}{card(`d${i}-1`, "D")}
            </div>
          ))}
          <h3 style={{ marginTop: 16 }}>Goalies</h3>
          <div className="lrow two">
            <span className="lh">Net</span>
            {card("g0")}{card("g1")}
          </div>
          <p className="note" style={{ margin: 0 }}>Left: starter. Right: backup.</p>
        </section>
      </div>

      <section className="card" style={{ marginTop: 20 }}>
        <h3>Special teams</h3>
        <p className="note">Unit 1 starts every power play and penalty kill; unit 2 takes over after about 70 seconds.</p>
        <StrategyPicker lu={lu} P={P} settings={settings} save={save} />
        <div className="lgrid">
          {(["pp1", "pp2"] as const).map((u) => (
            <div key={u}>
              <b className="uh">Power play {u[2]}<small> · offence {avg(unitOf(lu, u), (p) => Math.round(p.skater ? offenceRating(p.skater) : 0))}</small></b>
              <div className="units five">{unitOf(lu, u).map((_, j) => card(`${u}-${j}`))}</div>
            </div>
          ))}
          {(["pk1", "pk2"] as const).map((u) => (
            <div key={u}>
              <b className="uh">Penalty kill {u[2]}<small> · defence {avg(unitOf(lu, u), (p) => Math.round(p.skater ? defenceRating(p.skater) : 0))}</small></b>
              <div className="units four">{unitOf(lu, u).map((_, j) => card(`${u}-${j}`))}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="card" style={{ marginTop: 20 }}>
        <h3>Scratches</h3>
        <div className="bench">
          {bench.map((p) => {
            const pick = { bench: p.id };
            return (
              <button key={p.id} className={`pc ${isSel(pick) ? "sel" : ""}`} onClick={() => click(pick)} {...drag(pick)}>
                <span className="pn">{p.name}</span>
                <span className="pm"><Rating v={overall(p)} /> {p.position}{p.callup && <span className="tag">Call-up</span>}</span>
                <span className="pr">{p.skater ? `SHT ${p.skater.shooting} · PAS ${p.skater.passing} · DEF ${p.skater.defense}` : `GTD ${p.goalie!.goaltending}`}</span>
              </button>
            );
          })}
          {!bench.length && <p className="note">Nobody is scratched.</p>}
        </div>

        <h3 style={{ marginTop: 18 }}>Injured reserve</h3>
        <p className="note">Injured players come out of your lines automatically and the best healthy extra fills in. When they heal they wait here on the bench until you put them back (or the coach does, with auto lines). Long injuries can go on LTIR for cap relief; that's your call, and a player on LTIR can't play until you activate him, which needs the cap space for his contract.</p>
        <div className="irlist">
          {ir.map((p) => {
            const inj = season.injuries[p.id];
            const lt = season.ltir?.[p.id];
            const info = isUser && !lt ? ltirInfo(season, p.id) : null;
            return (
              <div key={p.id} className="irrow">
                <span><b>{p.name}</b> <span className="note">{p.position} · OVR {overall(p)} · ${p.contract?.salary.toFixed(2) ?? "0.00"}M</span></span>
                <span>{inj ? `${inj.kind}, out about ${inj.daysLeft} days` : "Healthy"}</span>
                <span>{lt ? <span className="tag bad">LTIR{lt.relief > 0 ? ` · $${lt.relief.toFixed(2)}M relief` : ""}</span> : <span className="tag">IR</span>}</span>
                <span>
                  {isUser && !lt && info?.ok && <button onClick={() => ltirAct(() => placeOnLtir(season, p.id), `${p.name} is on LTIR.`)}>Place on LTIR{info.relief > 0 ? ` ($${info.relief.toFixed(2)}M relief)` : ""}</button>}
                  {isUser && !lt && info && !info.ok && inj && <span className="note">{info.why}</span>}
                  {isUser && lt && !inj && <button className="go" onClick={() => ltirAct(() => activateFromLtir(season, p.id), `${p.name} is activated and on your bench.`)}>Activate from LTIR</button>}
                  {isUser && lt && inj && <span className="note">Can be activated once he's healthy.</span>}
                </span>
              </div>
            );
          })}
          {!ir.length && <p className="note">Nobody is injured.</p>}
        </div>
      </section>
    </>
  );
}


/** Power-play and penalty-kill strategy: what each does, who it suits, and how well unit 1 fits. */
function StrategyPicker({ lu, P, settings, save }: {
  lu: Lineup; P: (id: string) => Player | undefined; settings: TeamSettings;
  save: (x: Partial<TeamSettings>, msg: string) => void;
}) {
  const m = specialTeamsMods(lu, P, settings.pp ?? "auto", settings.pk ?? "auto");
  const unit = (ids?: string[]) => (ids ?? []).map(P).filter((p): p is Player => !!p?.skater);
  const ppU = unit(lu.ppUnit), pkU = unit(lu.pkUnit);
  const row = (kind: "pp" | "pk") => {
    const info = kind === "pp" ? PP_INFO : PK_INFO;
    const cur = (kind === "pp" ? settings.pp : settings.pk) ?? "auto";
    const active = kind === "pp" ? m.ppK : m.pkK;
    const u = kind === "pp" ? ppU : pkU;
    return (
      <div className="strat">
        <label><b>{kind === "pp" ? "Power play" : "Penalty kill"}</b>
          <select value={cur} onChange={(e) => save(kind === "pp" ? { pp: e.target.value as TeamSettings["pp"] } : { pk: e.target.value as TeamSettings["pk"] }, "Special-teams strategy updated.")}>
            <option value="auto">Auto: coach picks the best fit ({info[active as keyof typeof info].label})</option>
            {Object.entries(info).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <div className="stratlist">{Object.entries(info).filter(([k]) => k !== "balanced").map(([k, v]) => {
          const n = fitCount(u, v.fits);
          return (
            <div key={k} className={`stratcard ${k === active ? "on" : ""}`}>
              <b>{v.label}</b>{k === active && <span className="tag">in use</span>}
              <p>{v.desc}</p>
              <p className="note">Unit 1 fit: <b>{fitLabel(n, u.length || 1)}</b> ({n} of {u.length}{n ? `: ${u.filter((p) => v.fits.includes(styleOf(p))).map((p) => p.name.split(" ").slice(-1)[0]).join(", ")}` : ""})</p>
            </div>
          );
        })}</div>
      </div>
    );
  };
  return (
    <div className="strategies">
      {row("pp")}
      {row("pk")}
      <p className="note">A strategy's effect grows with how many unit-1 players suit it, and a plan nobody suits costs you a little. Changing your units or a player's tendencies (which set his style) changes the fit.</p>
    </div>
  );
}
