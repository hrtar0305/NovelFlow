import unittest

from plan_summary import summarize


def rc(addr, actions, importing=False, mode="managed", secret="SECRET-VALUE"):
    change = {"actions": actions, "before": {"p": secret}, "after": {"p": secret},
              "after_unknown": {}, "after_sensitive": {"p": True}}
    if importing:
        change["importing"] = {"id": secret}
    return {"address": addr, "mode": mode, "change": change}


class SummarizeTest(unittest.TestCase):
    def test_counts_and_addresses(self):
        plan = {"resource_changes": [rc("a.x", ["create"]), rc("a.y", ["create"]), rc("a.z", ["update"])]}
        out = summarize(plan, "app")
        self.assertIn("생성 2 · 변경 1", out)
        for a in ("a.x", "a.y", "a.z"):
            self.assertIn(a, out)

    def test_replace_and_delete_flagged_first(self):
        plan = {"resource_changes": [rc("a.x", ["create"]), rc("a.r", ["delete", "create"])]}
        out = summarize(plan, "app")
        self.assertEqual(out.splitlines()[0], "**주의: 교체 · 삭제 1건**")
        self.assertIn("교체 1", out)
        plan = {"resource_changes": [rc("a.r", ["create", "delete"]), rc("a.d", ["delete"])]}
        self.assertEqual(summarize(plan, "app").splitlines()[0], "**주의: 교체 · 삭제 2건**")

    def test_import_listed(self):
        out = summarize({"resource_changes": [rc("a.i", ["no-op"], importing=True)]}, "data")
        self.assertIn("가져오기 1", out)
        self.assertIn("a.i", out)

    def test_import_with_update_counted(self):
        out = summarize({"resource_changes": [rc("a.i", ["update"], importing=True)]}, "data")
        self.assertIn("a.i", out)
        self.assertIn("변경 1", out)
        self.assertIn("가져오기 1", out)

    def test_unknown_action_shown(self):
        out = summarize({"resource_changes": [rc("a.f", ["forget"])]}, "data")
        self.assertIn("a.f", out)
        self.assertIn("forget", out)

    def test_no_changes(self):
        plan = {"resource_changes": [rc("a.n", ["no-op"]), rc("d.x", ["create"], mode="data")]}
        self.assertIn("변경 없음", summarize(plan, "app"))
        self.assertIn("변경 없음", summarize({}, "app"))

    def test_summary_never_contains_values(self):
        plan = {"resource_changes": [rc("a.x", ["update"]), rc("a.i", ["no-op"], importing=True)]}
        self.assertNotIn("SECRET-VALUE", summarize(plan, "app"))

    def test_account_id_in_address_masked(self):
        plan = {"resource_changes": [rc('aws_s3_bucket.b["readerboard-daily-123456789012"]', ["create"])]}
        out = summarize(plan, "data")
        self.assertIn("<acct>", out)
        self.assertNotIn("123456789012", out)


if __name__ == "__main__":
    unittest.main()
