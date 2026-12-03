"""Fetch the OSRS Wiki pages of every Achievement Diary (wikitext) into scripts/cache/diaries/ (no parsing here).

Run by hand or by the "Fetch diary sources" workflow: python scripts/fetch_diary_sources.py
About 15 requests, one at a time.
"""
import json, os, time, urllib.parse, urllib.request

print("Diary source fetch started...", flush=True)
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "cache", "diaries")
os.makedirs(OUT, exist_ok=True)
UA = "OSRS Planner - diary import (github.com/HarveyMahon/OSRS-Planner; Discord: Adamolf#7451)"
PAGES = ["Ardougne Diary", "Desert Diary", "Falador Diary", "Fremennik Diary", "Kandarin Diary", "Karamja Diary",
         "Kourend & Kebos Diary", "Lumbridge & Draynor Diary", "Morytania Diary", "Varrock Diary", "Western Provinces Diary",
         "Wilderness Diary", "Achievement Diary", "Achievement diary cape", "Achievement Diary/All achievements"]

def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8")

def slug(s): return "".join(c if c.isalnum() else "_" for c in s).strip("_").lower()

for page in PAGES:
    url = "https://oldschool.runescape.wiki/api.php?" + urllib.parse.urlencode(
        {"action": "parse", "page": page, "prop": "wikitext", "format": "json", "redirects": 1})
    try:
        data = json.loads(get(url))
        text = data.get("parse", {}).get("wikitext", {}).get("*", "")
    except Exception as e:
        text = ""; print(f"  {page}: failed ({e})", flush=True)
    open(os.path.join(OUT, f"wiki_{slug(page)}.txt"), "w", encoding="utf-8").write(text)
    print(f"  wiki {page}: {len(text):,} chars", flush=True)
    time.sleep(1)
print("Done.")
