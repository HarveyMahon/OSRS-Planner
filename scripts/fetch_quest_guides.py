"""Fetch each quest's Wiki quick guide (wikitext) and the Quest Speedrunning page into scripts/cache/quest_guides/
(no parsing here). Quests without a /Quick guide page fall back to the quest page itself (already cached).

Run by hand or by the "Fetch quest guides" workflow: python scripts/fetch_quest_guides.py
About 6 requests (50 pages each), one at a time.
"""
import json, os, time, urllib.parse, urllib.request

print("Quest guide fetch started...", flush=True)
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "cache", "quest_guides")
os.makedirs(OUT, exist_ok=True)
UA = "OSRS Planner - quest guide import (github.com/HarveyMahon/OSRS-Planner; Discord: Adamolf#7451)"
API = "https://oldschool.runescape.wiki/api.php"

def get(params):
    req = urllib.request.Request(API + "?" + urllib.parse.urlencode(params), headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))

quests = json.load(open(os.path.join(HERE, "..", "data", "quests.json"), encoding="utf-8"))["quests"]
titles = sorted(q["name"] + "/Quick guide" for q in quests.values())
pages = {}
for i in range(0, len(titles), 50):
    data = get({"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "format": "json",
                "formatversion": 2, "redirects": 1, "titles": "|".join(titles[i:i + 50])})
    for p in data.get("query", {}).get("pages", []):
        if p.get("revisions"):
            pages[p["title"]] = p["revisions"][0]["slots"]["main"]["content"]
    print(f"  {min(i + 50, len(titles))}/{len(titles)} titles, {len(pages)} guides", flush=True)
    time.sleep(1)
json.dump(pages, open(os.path.join(OUT, "quick_guides.json"), "w", encoding="utf-8"), ensure_ascii=False)
d = get({"action": "parse", "page": "Quest Speedrunning", "prop": "wikitext", "format": "json", "redirects": 1})
open(os.path.join(OUT, "quest_speedrunning.txt"), "w", encoding="utf-8").write(d.get("parse", {}).get("wikitext", {}).get("*", ""))
print(f"Done. {len(pages)} quick guides.")
