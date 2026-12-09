import unittest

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
        self.deleted, self.exports, self.updates = [], [], []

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


if __name__ == "__main__":
    unittest.main()
