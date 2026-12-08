from datetime import datetime, timedelta, timezone
import unittest

from mosul_ai.collections import registry, resolve


class CollectionTests(unittest.TestCase):
    def test_legacy_and_explicit_assignment(self):
        self.assertEqual(resolve()["id"], "mosul")
        self.assertEqual(resolve("ancient-egypt")["id"], "ancient-egypt")
        for value in ("unknown", "", ["mosul"]):
            with self.subTest(value=value), self.assertRaises(ValueError):
                resolve(value)

    def test_hourly_rotation_visits_every_active_collection(self):
        active = {r["id"] for r in registry()["collections"] if r["generation_enabled"]}
        start = datetime(2026, 12, 8, tzinfo=timezone.utc)
        chosen = {resolve(now=start+timedelta(hours=i))["id"] for i in range(len(active))}
        self.assertEqual(chosen, active)

    def test_every_collection_has_bilingual_discovery_metadata(self):
        for row in registry()["collections"]:
            self.assertTrue(all(row[key] for key in ("en", "ar", "description_en", "description_ar")))
            if row["id"] != "mosul" and row["generation_enabled"]:
                self.assertTrue(row["directions"])
