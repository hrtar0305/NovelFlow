"""옛 DynamoDB 테이블 4개를 readerboard-* 새 테이블로 복사한다 (PITR 내보내기 -> S3 -> 가져오기).

사용(순서대로): python migrate_tables.py prepare
               python migrate_tables.py export --table NovelRanks      (테이블마다)
               python migrate_tables.py wait
               python migrate_tables.py import --table NovelRanks [--rehearsal]
               python migrate_tables.py count --table NovelRanks
               python migrate_tables.py drop-rehearsal --table readerboard-daily-ranks
--rehearsal 복사본은 태그 Rehearsal=true 가 붙고, drop-rehearsal 은 그 태그가 있고 삭제 방지가 꺼진 테이블만 지운다.
가져오기는 새 테이블을 만들 뿐 옛 테이블은 읽기만 한다. 계정 ID 는 STS 로 얻고 출력에 싣지 않는다.
"""
import argparse
import datetime
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

REGION = "ap-northeast-2"
TABLES = {
    "NovelRanks": "readerboard-daily-ranks",
    "NovelFlowEpisodeHistory": "readerboard-episode-history",
    "NovelFlowContest2026": "readerboard-contest-2026",
    "ContestStats2025": "readerboard-contest-2025",
}
DAILY = "NovelRanks"  # 스트림(update_search_index 입력)이 필요한 테이블
EXPORTS = Path(__file__).resolve().parent.parent / "build" / "exports.json"
SEGMENTS = 8
MAX_EXPORT_AGE = datetime.timedelta(hours=6)


def bucket_name(acct):
    return f"readerboard-migration-{acct}"


def import_request(describe, bucket, export_arn, export_prefix, new_name):
    """describe_table 결과 -> import_table 인자. 스트림 · 태그 · 용량은 가져오기가 못 받아 뺀다."""
    t = describe["Table"]
    params = {"TableName": new_name, "KeySchema": t["KeySchema"], "BillingMode": "PAY_PER_REQUEST"}
    gsis = [{k: g[k] for k in ("IndexName", "KeySchema", "Projection")} for g in t.get("GlobalSecondaryIndexes") or []]
    used = {k["AttributeName"] for k in t["KeySchema"]} | {k["AttributeName"] for g in gsis for k in g["KeySchema"]}
    params["AttributeDefinitions"] = [a for a in t["AttributeDefinitions"] if a["AttributeName"] in used]
    if gsis:
        params["GlobalSecondaryIndexes"] = gsis
    export_id = export_arn.rsplit("/", 1)[-1]
    return {
        "S3BucketSource": {"S3Bucket": bucket, "S3KeyPrefix": f"{export_prefix}/AWSDynamoDB/{export_id}/data/"},
        "InputFormat": "DYNAMODB_JSON",
        "InputCompressionType": "GZIP",
        "TableCreationParameters": params,
    }


def prepare(ddb, s3, acct, today, sleep=time.sleep, tables=TABLES):
    bucket = bucket_name(acct)
    for old in tables:
        ddb.update_continuous_backups(TableName=old, PointInTimeRecoverySpecification={"PointInTimeRecoveryEnabled": True})
        while True:  # 내보내기는 ENABLED 여야 한다 (ENABLING 은 한동안 간다)
            d = ddb.describe_continuous_backups(TableName=old)["ContinuousBackupsDescription"]
            if d["PointInTimeRecoveryDescription"]["PointInTimeRecoveryStatus"] == "ENABLED":
                break
            sleep(10)
        ddb.create_backup(TableName=old, BackupName=f"pre-migration-{today}")
        print(f"{old} PITR ENABLED, backup pre-migration-{today}")
    try:
        s3.create_bucket(Bucket=bucket, CreateBucketConfiguration={"LocationConstraint": REGION})
    except ClientError as e:
        if e.response["Error"]["Code"] != "BucketAlreadyOwnedByYou":
            raise
    s3.put_public_access_block(Bucket=bucket, PublicAccessBlockConfiguration={
        k: True for k in ("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets")})
    s3.put_bucket_encryption(Bucket=bucket, ServerSideEncryptionConfiguration={
        "Rules": [{"ApplyServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}]})
    print("migration bucket ready")


def _load():
    return json.loads(EXPORTS.read_text()) if EXPORTS.exists() else {}


def export(ddb, acct, old):
    arn = ddb.describe_table(TableName=old)["Table"]["TableArn"]
    res = ddb.export_table_to_point_in_time(TableArn=arn, S3Bucket=bucket_name(acct), S3Prefix=old,
                                            ExportFormat="DYNAMODB_JSON")
    data = _load()
    data[old] = res["ExportDescription"]["ExportArn"]
    EXPORTS.parent.mkdir(parents=True, exist_ok=True)
    EXPORTS.write_text(json.dumps(data, indent=2))
    print(f"{old} export started")


def wait(ddb, sleep=time.sleep):
    for old, arn in _load().items():
        while (st := ddb.describe_export(ExportArn=arn)["ExportDescription"]["ExportStatus"]) == "IN_PROGRESS":
            sleep(15)
        print(f"{old} export {st}")
        if st != "COMPLETED":
            raise SystemExit(1)


def import_(ddb, acct, old, rehearsal, sleep=time.sleep, allow_old_export=False, now=None):
    arns = _load()
    if old not in arns:
        raise SystemExit(f"{old}: exports.json 에 내보내기가 없다 (export 먼저)")
    ex = ddb.describe_export(ExportArn=arns[old])["ExportDescription"]
    when = ex.get("ExportTime")
    if ex["ExportStatus"] != "COMPLETED":
        raise SystemExit(f"{old}: 내보내기가 아직 {ex['ExportStatus']} 이다 (시각 {when}) — wait 로 끝날 때까지 기다린 뒤 가져온다")
    age = (now or datetime.datetime.now(datetime.timezone.utc)) - when
    if age > MAX_EXPORT_AGE and not allow_old_export:
        raise SystemExit(f"{old}: 내보내기가 {when} 시각이라 6시간이 넘었다 — 다시 export 하거나, 일부러 옛 것을 쓰려면 --allow-old-export")
    new = TABLES[old]
    req = import_request(ddb.describe_table(TableName=old), bucket_name(acct), arns[old], old, new)
    arn = ddb.import_table(**req)["ImportTableDescription"]["ImportArn"]
    while (st := ddb.describe_import(ImportArn=arn)["ImportTableDescription"]["ImportStatus"]) == "IN_PROGRESS":
        sleep(15)
    print(f"{new} import {st}")
    if st != "COMPLETED":
        raise SystemExit(1)
    # 태그가 먼저: 갓 가져온 ACTIVE 테이블에 단다. UPDATING 중에는 거절될 수 있고, 태그가 빠지면 drop-rehearsal 로 못 지운다.
    if rehearsal:
        ddb.tag_resource(ResourceArn=ddb.describe_table(TableName=new)["Table"]["TableArn"],
                         Tags=[{"Key": "Rehearsal", "Value": "true"}])
    if old == DAILY:  # 가져오기는 스트림을 못 켠다. UpdateTable 은 비동기라 ACTIVE 로 돌아올 때까지 기다린다.
        ddb.update_table(TableName=new, StreamSpecification={"StreamEnabled": True, "StreamViewType": "NEW_AND_OLD_IMAGES"})
        ddb.get_waiter("table_exists").wait(TableName=new)


def _count(ddb, table):
    def seg(i):
        n, kw = 0, {}
        while True:
            r = ddb.scan(TableName=table, Select="COUNT", Segment=i, TotalSegments=SEGMENTS, **kw)
            n += r["Count"]
            if "LastEvaluatedKey" not in r:
                return n
            kw["ExclusiveStartKey"] = r["LastEvaluatedKey"]
    with ThreadPoolExecutor(SEGMENTS) as ex:
        return sum(ex.map(seg, range(SEGMENTS)))


def count(ddb, old):
    a, b = _count(ddb, old), _count(ddb, TABLES[old])
    print(f"{old} {a} {TABLES[old]} {b} {'OK' if a == b else 'DIFF'}")
    return a == b


def drop_rehearsal(ddb, name):
    t = ddb.describe_table(TableName=name)["Table"]
    tags = {x["Key"]: x["Value"] for x in ddb.list_tags_of_resource(ResourceArn=t["TableArn"])["Tags"]}
    if tags.get("Rehearsal") != "true":
        raise SystemExit(f"{name}: Rehearsal=true 태그가 없어 지우지 않는다")
    if t.get("DeletionProtectionEnabled"):
        raise SystemExit(f"{name}: 삭제 방지가 켜져 있어 지우지 않는다")
    ddb.delete_table(TableName=name)
    ddb.get_waiter("table_not_exists").wait(TableName=name)  # DELETING 중에 같은 이름으로 import 하면 실패한다
    print(f"{name} deleted")


def main(argv=None):
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for c in ("prepare", "wait"):
        sub.add_parser(c)
    for c in ("export", "import", "count"):
        p = sub.add_parser(c)
        p.add_argument("--table", required=True, choices=list(TABLES))
        if c == "import":
            p.add_argument("--rehearsal", action="store_true")
            p.add_argument("--allow-old-export", action="store_true", help="6시간이 넘은 내보내기를 일부러 쓴다(COMPLETED 확인은 건너뛰지 않음)")
    p = sub.add_parser("drop-rehearsal")
    p.add_argument("--table", required=True, choices=list(TABLES.values()))
    a = ap.parse_args(argv)
    ddb = boto3.client("dynamodb", region_name=REGION)
    if a.cmd == "drop-rehearsal":
        drop_rehearsal(ddb, a.table)
    elif a.cmd == "wait":
        wait(ddb)
    elif a.cmd == "count":
        return 0 if count(ddb, a.table) else 1
    else:
        acct = boto3.client("sts").get_caller_identity()["Account"]
        if a.cmd == "prepare":
            prepare(ddb, boto3.client("s3", region_name=REGION), acct, datetime.date.today().isoformat())
        elif a.cmd == "export":
            export(ddb, acct, a.table)
        else:
            import_(ddb, acct, a.table, a.rehearsal, allow_old_export=a.allow_old_export)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
