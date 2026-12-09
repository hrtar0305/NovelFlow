import datetime
import json
import tempfile
import unittest
from pathlib import Path

import migrate_tables as m

ARN = "arn:aws:dynamodb:ap-northeast-2:111111111111:table/NovelRanks/export/01234567890123-abcdef12"
RANKS = {"Table": {
    "KeySchema": [{"AttributeName": "ID", "KeyType": "HASH"}, {"AttributeName": "Date", "KeyType": "RANGE"}],
    "AttributeDefinitions": [{"AttributeName": n, "AttributeType": t} for n, t in
                             [("AuthorID", "S"), ("Date", "S"), ("ID", "S"), ("Ranking", "N"), ("Unused", "S")]],
    "GlobalSecondaryIndexes": [
        {"IndexName": "DateRankIndex", "IndexStatus": "ACTIVE", "ProvisionedThroughput": {},
         "KeySchema": [{"AttributeName": "Date", "KeyType": "HASH"}, {"AttributeName": "Ranking", "KeyType": "RANGE"}],
         "Projection": {"ProjectionType": "ALL"}},
        {"IndexName": "AuthorIDIndex",
         "KeySchema": [{"AttributeName": "AuthorID", "KeyType": "HASH"}, {"AttributeName": "ID", "KeyType": "RANGE"}],
         "Projection": {"ProjectionType": "KEYS_ONLY"}}],
    "StreamSpecification": {"StreamEnabled": True, "StreamViewType": "NEW_AND_OLD_IMAGES"},
    "ProvisionedThroughput": {"ReadCapacityUnits": 0}}}
HISTORY = {"Table": {"KeySchema": [{"AttributeName": "NovelId", "KeyType": "HASH"}],
                     "AttributeDefinitions": [{"AttributeName": "NovelId", "AttributeType": "S"}]}}


class FakeDDB:
    def __init__(self, states=("ENABLED",), protected=False, tags=()):
        self.states = list(states)
        self.describes = 0
        self.protected, self.tags = protected, list(tags)
        self.deleted, self.exports, self.updates, self.calls = [], [], [], []

    def update_continuous_backups(self, **kw):
        pass

    def describe_continuous_backups(self, TableName):
        self.describes += 1
        s = self.states.pop(0) if len(self.states) > 1 else self.states[0]
        return {"ContinuousBackupsDescription": {"PointInTimeRecoveryDescription": {"PointInTimeRecoveryStatus": s}}}

    def create_backup(self, **kw):
        pass

    def export_table_to_point_in_time(self, **kw):
        self.exports.append(kw)

    def describe_table(self, TableName):
        return {"Table": {"TableArn": "arn:x:" + TableName, "DeletionProtectionEnabled": self.protected}}

    def list_tags_of_resource(self, ResourceArn):
        return {"Tags": self.tags}

    def delete_table(self, **kw):
        self.deleted.append(kw)

    def get_waiter(self, name):
        ddb = self

        class W:
            def wait(self, **kw):
                ddb.waited = (name, kw)
                ddb.calls.append(name)
        return W()

    # import_ 용
    export_status, export_time = "COMPLETED", None

    def describe_export(self, ExportArn):
        return {"ExportDescription": {"ExportStatus": self.export_status, "ExportTime": self.export_time}}

    def import_table(self, **kw):
        self.imported = kw
        return {"ImportTableDescription": {"ImportArn": "imp"}}

    def describe_import(self, ImportArn):
        return {"ImportTableDescription": {"ImportStatus": "COMPLETED"}}

    def update_table(self, **kw):
        self.calls.append("update_table")

    def tag_resource(self, **kw):
        self.calls.append("tag_resource")


class FakeS3:
    def __getattr__(self, name):
        return lambda **kw: {}


class MigrateTablesTest(unittest.TestCase):
    def req(self, d, new="n"):
        return m.import_request(d, "b", ARN, "NovelRanks", new)

    def test_import_request_copies_keys_and_gsis(self):
        r = self.req(RANKS)
        p = r["TableCreationParameters"]
        self.assertEqual(p["TableName"], "n")
        self.assertEqual(p["BillingMode"], "PAY_PER_REQUEST")
        self.assertEqual(p["KeySchema"], RANKS["Table"]["KeySchema"])
        self.assertEqual({a["AttributeName"] for a in p["AttributeDefinitions"]}, {"AuthorID", "Date", "ID", "Ranking"})
        self.assertEqual([g["IndexName"] for g in p["GlobalSecondaryIndexes"]], ["DateRankIndex", "AuthorIDIndex"])
        self.assertEqual(p["GlobalSecondaryIndexes"][1]["Projection"], {"ProjectionType": "KEYS_ONLY"})
        self.assertEqual(set(p["GlobalSecondaryIndexes"][0]), {"IndexName", "KeySchema", "Projection"})
        self.assertNotIn("StreamSpecification", r)
        self.assertNotIn("StreamSpecification", p)
        self.assertEqual((r["InputFormat"], r["InputCompressionType"]), ("DYNAMODB_JSON", "GZIP"))

    def test_import_request_no_gsi(self):
        p = self.req(HISTORY)["TableCreationParameters"]
        self.assertNotIn("GlobalSecondaryIndexes", p)
        self.assertEqual(p["AttributeDefinitions"], HISTORY["Table"]["AttributeDefinitions"])

    def test_import_prefix_is_export_data_folder(self):
        src = self.req(HISTORY)["S3BucketSource"]
        self.assertEqual(src, {"S3Bucket": "b", "S3KeyPrefix": "NovelRanks/AWSDynamoDB/01234567890123-abcdef12/data/"})

    def test_prepare_waits_for_pitr(self):
        ddb = FakeDDB(states=("ENABLING", "ENABLING", "ENABLED"))
        sleeps = []
        m.prepare(ddb, FakeS3(), "acct", "2026-12-09", sleep=sleeps.append, tables=["NovelRanks"])
        self.assertEqual(ddb.describes, 3)
        self.assertEqual(len(sleeps), 2)
        self.assertEqual(ddb.exports, [])

    def test_drop_refuses_untagged_or_protected(self):
        tag = [{"Key": "Rehearsal", "Value": "true"}]
        for ddb in (FakeDDB(), FakeDDB(tags=[{"Key": "Rehearsal", "Value": "false"}]), FakeDDB(protected=True, tags=tag)):
            with self.assertRaises(SystemExit):
                m.drop_rehearsal(ddb, "readerboard-daily-ranks")
            self.assertEqual(ddb.deleted, [])

    def test_drop_rehearsal_copy(self):
        ddb = FakeDDB(tags=[{"Key": "Rehearsal", "Value": "true"}])
        m.drop_rehearsal(ddb, "readerboard-daily-ranks")
        self.assertEqual(ddb.deleted, [{"TableName": "readerboard-daily-ranks"}])
        self.assertEqual(ddb.waited, ("table_not_exists", {"TableName": "readerboard-daily-ranks"}))

    def run_import(self, status, age_hours, rehearsal=False, **kw):
        now = datetime.datetime(2026, 12, 20, 12, tzinfo=datetime.timezone.utc)
        ddb = FakeDDB()
        ddb.export_status, ddb.export_time = status, now - datetime.timedelta(hours=age_hours)
        ddb.describe_table = lambda TableName: {"Table": {**RANKS["Table"], "TableArn": "arn:x:" + TableName}}
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "exports.json"
            f.write_text(json.dumps({"NovelRanks": ARN}))
            old, m.EXPORTS = m.EXPORTS, f
            try:
                m.import_(ddb, "acct", "NovelRanks", rehearsal, now=now, **kw)
            finally:
                m.EXPORTS = old
        return ddb

    def test_import_refuses_in_progress_even_with_flag(self):
        for kw in ({}, {"allow_old_export": True}):
            with self.assertRaises(SystemExit) as c:
                self.run_import("IN_PROGRESS", 1, **kw)
            self.assertIn("NovelRanks", str(c.exception))

    def test_import_refuses_old_export_unless_flag(self):
        with self.assertRaises(SystemExit) as c:
            self.run_import("COMPLETED", 7)
        self.assertIn("NovelRanks", str(c.exception))
        self.assertTrue(self.run_import("COMPLETED", 7, allow_old_export=True).imported)

    def test_import_accepts_fresh_completed_export(self):
        self.assertTrue(self.run_import("COMPLETED", 5).imported)

    def test_rehearsal_daily_tags_before_stream_then_waits_active(self):
        # UPDATING 중 태그는 거절될 수 있다 — 태그가 빠진 사본은 drop-rehearsal 로 못 지운다
        ddb = self.run_import("COMPLETED", 1, rehearsal=True)
        self.assertEqual(ddb.calls, ["tag_resource", "update_table", "table_exists"])
        self.assertEqual(ddb.waited, ("table_exists", {"TableName": "readerboard-daily-ranks"}))


if __name__ == "__main__":
    unittest.main()
