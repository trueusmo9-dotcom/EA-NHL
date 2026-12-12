"""Download AHL, OHL, WHL, QMJHL and USHL teams, rosters (with birthdates) and player stats
(current and previous regular season) from HockeyTech's LeagueStat feed, which the leagues'
own websites use. Output: <out>/<league>.json"""
import json, os, subprocess, sys, time

OUT = sys.argv[1] if len(sys.argv) > 1 else "data/raw/minor"
os.makedirs(OUT, exist_ok=True)
B = "https://lscluster.hockeytech.com/feed/"
LEAGUES = {"ahl": "50c2cd9b5e18e390", "ohl": "f1aa699db3d81487", "whl": "f1aa699db3d81487",
           "lhjmq": "f1aa699db3d81487", "ushl": "e828f89b243dc43f"}

def get(params):
    q = "&".join(f"{k}={v}" for k, v in params.items())
    for i in range(4):
        try:
            out = subprocess.run(["curl", "-sf", "--max-time", "60", f"{B}?{q}"], capture_output=True, check=True).stdout.decode("utf-8", "replace").strip()
            if out.startswith("(") and out.endswith(")"):
                out = out[1:-1]
            return json.loads(out)
        except Exception:
            time.sleep(2 + 3 * i)
    raise RuntimeError(q)

for code, key in LEAGUES.items():
    base = {"key": key, "client_code": code, "fmt": "json", "lang": "en"}
    seasons = get({"feed": "modulekit", "view": "seasons", **base})["SiteKit"]["Seasons"]
    regular = [s for s in seasons if s.get("playoff") == "0" and s.get("career") == "1"
               and "all-star" not in s["season_name"].lower() and "pre" not in s["season_name"].lower()
               and "exhibition" not in s["season_name"].lower() and "showcase" not in s["season_name"].lower()][:2]
    data = {"league": code, "seasons": [], "teams": [], "roster": []}
    league_id = None
    for si, s in enumerate(regular):
        sid = s["season_id"]
        tb = get({"feed": "modulekit", "view": "teamsbyseason", "season_id": sid, **base})
        league_id = tb["SiteKit"]["Parameters"].get("league_id", league_id)
        teams = tb["SiteKit"]["Teamsbyseason"]
        stats = {}
        for pos in ("skaters", "goalies"):
            d = get({"feed": "statviewfeed", "view": "players", "season": sid, "team": "all", "position": pos, "rookies": 0,
                     "statsType": "standard" if pos == "skaters" else "expanded", "rosterstatus": "undefined", "site_id": 0, "first": 0,
                     "limit": 3000, "sort": "points" if pos == "skaters" else "gp", "league_id": league_id, "division": -1, **base})
            rows = [r["row"] for sec in d[0]["sections"] for r in sec["data"]]
            stats[pos] = rows
            time.sleep(0.2)
        data["seasons"].append({"id": sid, "name": s["season_name"], "stats": stats})
        if si == 0:
            data["teams"] = teams
            for t in teams:
                r = get({"feed": "modulekit", "view": "roster", "team_id": t["id"], "season_id": sid, **base})["SiteKit"]["Roster"]
                data["roster"] += [p for p in r if isinstance(p, dict) and p.get("person_id")]
                time.sleep(0.15)
    json.dump(data, open(f"{OUT}/{code}.json", "w"))
    print(code, len(data["teams"]), "teams", len(data["roster"]), "roster", [len(s["stats"]["skaters"]) for s in data["seasons"]], flush=True)
