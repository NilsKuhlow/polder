#!/usr/bin/env python3
"""Wendet Audit-Patches (content/audit_*.json) auf die Karten-Pakete an.

Patch: { "id": "c1234", "field": "de|nl|exNl|exDe|plural|note|article|forms", "new": ..., "reason": "..." }
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
FIELDS = {"de", "nl", "exNl", "exDe", "plural", "note", "article", "forms"}


def main():
    patches = []
    for f in sorted(CONTENT.glob("audit_*.json")):
        data = json.loads(f.read_text(encoding="utf-8"))
        for p in data.get("patches", []):
            patches.append((f.name, p))
    if not patches:
        print("Keine Patches gefunden.")
        return

    files = {}
    by_id = {}
    for f in sorted(CONTENT.glob("*.json")):
        if f.name in ("plan.json", "immersion.json") or f.name.startswith("audit_"):
            continue
        data = json.loads(f.read_text(encoding="utf-8"))
        files[f] = data
        for c in data.get("cards", []):
            by_id[c["id"]] = c

    applied = 0
    for src, p in patches:
        cid, field = p.get("id"), p.get("field")
        if field not in FIELDS:
            print(f"ÜBERSPRUNGEN ({src}): {cid} unbekanntes Feld {field!r}")
            continue
        card = by_id.get(cid)
        if not card:
            print(f"ÜBERSPRUNGEN ({src}): {cid} nicht gefunden")
            continue
        old = card.get(field)
        card[field] = p.get("new")
        applied += 1
        print(f"{cid}.{field}: {old!r} -> {p.get('new')!r}  ({p.get('reason', '')})")

    for f, data in files.items():
        f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\nOK: {applied} von {len(patches)} Patches angewendet.")


if __name__ == "__main__":
    main()
