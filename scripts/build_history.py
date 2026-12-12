"""
Convert downloaded NHL season totals (scripts/fetch_history.py) into EA-NHL season archives,
one per season from 1917-18 to 2025-26, so the game's History pages, record book and career
pages include real NHL history.

Champion = team with the most playoff wins (with fixes for 1919, when no Cup was awarded,
and 1925, when the Cup went to the WCHL's Victoria Cougars). Ages come from the MoneyPuck
player list where known. 2024-25 and 2025-26 also get offensive/defensive value and goalie
xGA/GSAx from MoneyPuck, which the game's market rankings use.

Output: data/real/history.json
"""
import csv, glob, json, os, sys
from collections import defaultdict
from datetime import date

RAW = sys.argv[1] if len(sys.argv) > 1 else "data/raw"
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "data", "real", "history.json")
LAST = 20252026   # the game starts in 2026-27

teams_now = {t["teamAbbrev"]["default"] for t in json.load(open(f"{RAW}/standings.json"))["standings"]}
team_list = {t["id"]: t for t in json.load(open(f"{RAW}/team_list.json"))["data"]}

def tid(tri):
    tri = (tri or "").split(",")[-1].strip()
    return tri.lower() if tri in teams_now else f"h-{tri.lower()}"

ghosts = {}   # historical team id -> name and abbreviation (latest name wins)
POS = {"C": "C", "L": "LW", "R": "RW", "D": "D"}

births = {}
for row in csv.DictReader(open(f"{RAW}/bios.csv")):
    births[int(row["playerId"])] = row["birthDate"]

def age(pid, sid):
    b = births.get(pid)
    if not b:
        return 0
    y, m, d = map(int, b[:10].split("-"))
    start = date(sid // 10000, 10, 1)
    return start.year - y - ((start.month, start.day) < (m, d))

def load(kind, sid, gt):
    fn = f"{RAW}/history/{kind}_{sid}_{gt}.json"
    return json.load(open(fn)) if os.path.exists(fn) else []

# MoneyPuck value metrics for the two seasons the market uses
def mp_values(y):
    sk = defaultdict(dict)
    for row in csv.DictReader(open(f"{RAW}/mp_skaters_{y}.csv")):
        sk[int(row["playerId"])][row["situation"]] = row
    f = lambda x: float(x or 0)
    ca, toi = 0.0, 0.0
    for sits in sk.values():
        e = sits.get("5on5")
        if e:
            ca += f(e["OnIce_A_shotAttempts"]); toi += f(e["icetime"])
    lg = ca * 3600 / toi if toi else 50
    out = {}
    for pid, sits in sk.items():
        a, e, pk = sits.get("all"), sits.get("5on5"), sits.get("4on5")
        if not a:
            continue
        cf, cA, evs = (f(e["OnIce_F_shotAttempts"]), f(e["OnIce_A_shotAttempts"]), f(e["icetime"])) if e else (0, 0, 0)
        g, assists, ixg = f(a["I_F_goals"]), f(a["I_F_primaryAssists"]) + f(a["I_F_secondaryAssists"]), f(a["I_F_xGoals"])
        off = g + 0.7 * assists + 0.3 * ixg + 0.015 * (cf - cA)
        evh = evs / 3600
        ca60 = cA / evh if evh > 0 else lg
        de = 0.06 * (lg - ca60) * evh + 0.08 * f(a["shotsBlockedByPlayer"]) + 0.15 * f(a["I_F_takeaways"]) - 0.08 * f(a["I_F_giveaways"]) + 0.4 * (f(pk["icetime"]) / 3600 if pk else 0)
        out[pid] = {"off": round(off, 1), "def": round(de, 1), "hits": int(f(a["I_F_hits"])), "blocks": int(f(a["shotsBlockedByPlayer"]))}
    gl = {}
    for row in csv.DictReader(open(f"{RAW}/mp_goalies_{y}.csv")):
        if row["situation"] == "all":
            xga = float(row["xGoals"] or 0)
            gl[int(row["playerId"])] = {"xga": round(xga, 1), "gsax": round(xga - float(row["goals"] or 0), 1)}
    return out, gl

MP = {20242025: mp_values(2024), 20252026: mp_values(2025)}

seasons = sorted({int(os.path.basename(p).split("_")[1]) for p in glob.glob(f"{RAW}/history/skater_*_2.json")})
archives = []
for sid in seasons:
    if sid > LAST:
        continue
    year = sid % 10000
    # ---- standings and champion
    po_teams = load("team", sid, 3)
    po_wins = sorted(po_teams, key=lambda x: (-x["wins"], x["losses"]))
    champ_id = po_wins[0]["teamId"] if po_wins else None
    final_id = po_wins[1]["teamId"] if len(po_wins) > 1 else None
    reached = {x["teamId"] for x in po_teams}
    standings = []
    for t in sorted(load("team", sid, 2), key=lambda x: -x["points"]):
        info = team_list.get(t["teamId"], {})
        tri = info.get("triCode") or t["teamFullName"][:3].upper()
        i = tid(tri)
        if i.startswith("h-"):
            ghosts[i] = {"name": t["teamFullName"], "abbrev": tri}
        res = "Missed playoffs"
        if t["teamId"] == champ_id: res = "Won Stanley Cup"
        elif t["teamId"] == final_id: res = "Lost final"
        elif t["teamId"] in reached: res = "Playoffs"
        standings.append({"teamId": i, "name": t["teamFullName"], "abbrev": tri, "gp": t["gamesPlayed"], "w": t["wins"], "l": t["losses"],
                          "otl": (t.get("otLosses") or 0) + (t.get("ties") or 0), "pts": t["points"], "gf": t["goalsFor"], "ga": t["goalsAgainst"], "result": res})
    by_nhl = {team_list.get(x["teamId"], {}).get("id"): x for x in []}
    def team_of(nhl_id):
        info = team_list.get(nhl_id, {})
        return tid(info.get("triCode", ""))
    champion = team_of(champ_id) if champ_id else ""
    finalist = team_of(final_id) if final_id else ""
    if year == 1919:
        champion, finalist = "h-none", team_of(champ_id)
        ghosts["h-none"] = {"name": "No Cup awarded (flu pandemic)", "abbrev": "—"}
        for r in standings:
            if r["result"] == "Won Stanley Cup": r["result"] = "Final cancelled"
    if year == 1925:
        champion, finalist = "h-vic", team_of(champ_id)
        ghosts["h-vic"] = {"name": "Victoria Cougars (WCHL)", "abbrev": "VIC"}
        for r in standings:
            if r["result"] == "Won Stanley Cup": r["result"] = "Lost final"

    # ---- skaters
    po = {x["playerId"]: x for x in load("skater", sid, 3)}
    val, gval = MP.get(sid, ({}, {}))
    skaters = []
    for x in load("skater", sid, 2):
        if not x.get("gamesPlayed"):
            continue
        pid = x["playerId"]
        p = po.get(pid)
        toi = x.get("timeOnIcePerGame")
        rec = {
            "playerId": f"nhl{pid}", "name": x["skaterFullName"], "pos": POS.get(x["positionCode"], "C"), "teamId": tid(x["teamAbbrevs"]), "age": age(pid, sid),
            "gp": x["gamesPlayed"], "g": x["goals"] or 0, "a": x["assists"] or 0, "pts": x["points"] or 0, "pm": x.get("plusMinus") or 0,
            "pim": x.get("penaltyMinutes") or 0, "sog": x.get("shots") or 0, "ppg": x.get("ppGoals") or 0, "shg": x.get("shGoals") or 0,
            "gwg": x.get("gameWinningGoals") or 0, "hits": 0, "blocks": 0, "toi": int(round((toi or 0) * x["gamesPlayed"])),
        }
        v = val.get(pid)
        if v:
            rec.update(off=v["off"], **{"def": v["def"]}, hits=v["hits"], blocks=v["blocks"])
        if p and p.get("gamesPlayed"):
            rec["po"] = {"gp": p["gamesPlayed"], "g": p["goals"] or 0, "a": p["assists"] or 0, "pts": p["points"] or 0}
        skaters.append(rec)
    # ---- goalies
    gpo = {x["playerId"]: x for x in load("goalie", sid, 3)}
    goalies = []
    for x in load("goalie", sid, 2):
        if not x.get("gamesPlayed"):
            continue
        pid = x["playerId"]
        rec = {
            "playerId": f"nhl{pid}", "name": x["goalieFullName"], "teamId": tid(x["teamAbbrevs"]), "age": age(pid, sid),
            "gp": x["gamesPlayed"], "gs": x.get("gamesStarted") or x["gamesPlayed"], "w": x.get("wins") or 0, "l": x.get("losses") or 0,
            "otl": (x.get("otLosses") or 0) + (x.get("ties") or 0), "sa": x.get("shotsAgainst") or 0, "sv": x.get("saves") or 0,
            "ga": x.get("goalsAgainst") or 0, "so": x.get("shutouts") or 0, "toi": x.get("timeOnIce") or 0,
        }
        gv = gval.get(pid)
        if gv:
            rec.update(gv)
        p = gpo.get(pid)
        if p and p.get("gamesPlayed"):
            rec["po"] = {"gp": p["gamesPlayed"], "w": p.get("wins") or 0, "sa": p.get("shotsAgainst") or 0, "sv": p.get("saves") or 0, "ga": p.get("goalsAgainst") or 0, "so": p.get("shutouts") or 0}
        goalies.append(rec)
    archives.append({"year": year, "champion": champion, "finalist": finalist, "standings": standings, "awards": [],
                     "skaters": skaters, "goalies": goalies, "real": True})

for a in archives:
    for t in a["standings"]:
        if t["teamId"].startswith("h-") and t["teamId"] not in ghosts:
            ghosts[t["teamId"]] = {"name": t["name"], "abbrev": t["abbrev"]}
for a in archives:
    for x in a["skaters"] + a["goalies"]:
        if x["teamId"].startswith("h-") and x["teamId"] not in ghosts:
            ghosts[x["teamId"]] = {"name": x["teamId"][2:].upper(), "abbrev": x["teamId"][2:].upper()}

os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({"seasons": archives, "teams": ghosts}, open(OUT, "w"), separators=(",", ":"))
print(len(archives), "seasons", sum(len(a["skaters"]) + len(a["goalies"]) for a in archives), "player-seasons", len(ghosts), "old teams",
      f"{os.path.getsize(OUT) / 1e6:.1f} MB")
for a in archives[-3:] + archives[:2]:
    print(a["year"], a["champion"], a["finalist"], len(a["skaters"]), len(a["goalies"]))
