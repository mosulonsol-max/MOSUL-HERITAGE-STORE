"""Public collection registry shared by generation and catalog import."""
import json
import re
from pathlib import Path

REGISTRY_PATH = Path(__file__).resolve().parents[2] / "collections.json"
KEY = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*", re.ASCII)


def registry():
    data = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    entries = data["collections"]
    ids = [row["id"] for row in entries]
    if (type(data.get("version")) is not int or data.get("version") != 1 or not ids or len(ids) != len(set(ids))
            or any(not KEY.fullmatch(key) for key in ids)
            or data.get("legacy_collection") not in ids):
        raise ValueError("Invalid collection registry")
    return data


def resolve(requested=None, now=None):
    data = registry()
    entries = {row["id"]: row for row in data["collections"]}
    if requested is not None:
        if not isinstance(requested, str) or requested not in entries:
            raise ValueError("Unknown Heritage collection")
        return entries[requested]
    if now is None:
        return entries[data["legacy_collection"]]
    hour = int(now.timestamp()) // 3600
    enabled = [row for row in entries.values() if row.get("generation_enabled") is True]
    if not enabled:
        raise ValueError("No collection is enabled for preview generation")
    return enabled[hour % len(enabled)]
