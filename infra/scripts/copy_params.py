"""옛 SSM · Lambda 환경 변수 · SNS 구독의 값을 /readerboard/... SSM 파라미터로 한 번 복사한다.

사용: python copy_params.py [--only 대상이름 ...] [--overwrite] [--dry-run]   (--dry-run 먼저)
값은 메모리에서만 다룬다. 반환 · 출력에는 대상 이름과 상태만 나온다 — 공개 저장소의 로그에 값이 남지 않게.
"""
import argparse
import json

import boto3
from botocore.exceptions import ClientError

REGION = "ap-northeast-2"
WEBHOOK = "novelflow-discord-notify"
SNS_TOPIC = "np-trend-crawler-failure-notifications"
SECURE, PLAIN = "SecureString", "String"

# (종류, 출처, 대상, 대상 형식) — ssm 은 출처 형식을 그대로 따른다.
COPIES = [
    ("ssm", "/NP-Trend/NOVELPIA_ID", "/readerboard/novelpia/id", None),
    ("ssm", "/NP-Trend/NOVELPIA_PASS", "/readerboard/novelpia/password", None),
    ("ssm", "/NP-Trend/AUTH_COOKIES", "/readerboard/daily/auth-cookies", None),
    ("ssm", "/NovelFlow/ALGOLIA_USAGE_API_KEY", "/readerboard/algolia/usage-key", None),
    ("env", f"{WEBHOOK}:DISCORD_WEBHOOK_URL", "/readerboard/discord/webhook-url", SECURE),
    ("env", "np-trend-algolia-updater:ALGOLIA_ADMIN_API_KEY", "/readerboard/algolia/admin-key", SECURE),
    ("env", "np-trend-utils-lambda-warmer:API_KEY", "/readerboard/web/warmer-key", SECURE),
    ("env", f"{WEBHOOK}:DISCORD_MENTION_USER_ID", "/readerboard/discord/mention-user-id", PLAIN),
    ("awards", "np-trend-webapp-api", "/readerboard/web/award-ids", PLAIN),
    ("sns", SNS_TOPIC, "/readerboard/alerts/email", PLAIN),
]
MISSING = {"ParameterNotFound", "ResourceNotFoundException"}
OK = ("copied", "exists", "dry-run")


class TooLarge(Exception):
    pass


def _env(lam, function):
    return lam.get_function_configuration(FunctionName=function).get("Environment", {}).get("Variables", {})


def _read(kind, source, ssm, lam, sns):
    """(값, 형식) 또는 None(출처 없음). 형식이 None 이면 호출자가 정한다."""
    if kind == "ssm":
        p = ssm.get_parameter(Name=source, WithDecryption=True)["Parameter"]
        return p["Value"], p["Type"]
    if kind == "env":
        function, var = source.split(":")
        value = _env(lam, function).get(var)
        return (value, None) if value else None  # SSM 은 빈 문자열을 못 담는다
    if kind == "awards":
        found = {k: v for k, v in _env(lam, source).items() if k.endswith(("_IDS_2025", "_IDS_2026"))}
        if not found:
            return None
        value = json.dumps(found, sort_keys=True, separators=(",", ":"))
        if len(value.encode("utf-8")) > 4096:  # String 표준 파라미터 상한
            raise TooLarge  # 값은 출력하지 않는다
        return value, None
    arn = next((t["TopicArn"] for page in sns.get_paginator("list_topics").paginate()
                for t in page["Topics"] if t["TopicArn"].endswith(":" + source)), None)
    if arn is None:
        return None
    for page in sns.get_paginator("list_subscriptions_by_topic").paginate(TopicArn=arn):
        for s in page["Subscriptions"]:
            # 미확인 구독은 SubscriptionArn 이 "PendingConfirmation" 이고 Endpoint 에 실제 주소가 있다.
            if s["Protocol"] == "email" and s["SubscriptionArn"].startswith("arn:") and s["Endpoint"]:
                return s["Endpoint"], None
    return None


def _exists(ssm, name):
    # describe_parameters 는 값을 복호화하지 않는다.
    res = ssm.describe_parameters(ParameterFilters=[{"Key": "Name", "Option": "Equals", "Values": [name]}])
    return bool(res["Parameters"])


def _copy_one(ssm, lam, sns, kind, source, target, type_, overwrite, dry_run):
    if not overwrite and _exists(ssm, target):
        return "exists"
    got = _read(kind, source, ssm, lam, sns)
    if got is None:
        return "missing-source"
    if dry_run:
        return "dry-run"
    value, src_type = got
    kw = dict(Name=target, Value=value, Type=type_ or src_type, Overwrite=overwrite)
    if target.endswith("/daily/auth-cookies"):
        kw["Tier"] = "Intelligent-Tiering"  # 크롤러가 쓰는 방식과 같게(4KB 초과 대비)
    ssm.put_parameter(**kw)
    return "copied"


def run(ssm, lam, sns, only, overwrite, dry_run):
    lines = []
    for kind, source, target, type_ in COPIES:
        if only and target not in only:
            continue
        try:
            status = _copy_one(ssm, lam, sns, kind, source, target, type_, overwrite, dry_run)
        except Exception as e:  # 메시지에 값이 실릴 수 있어 코드 · 클래스 이름만 남긴다
            code = e.response.get("Error", {}).get("Code", "unknown") if isinstance(e, ClientError) else type(e).__name__
            status = "missing-source" if code in MISSING else f"error:{code}"
        lines.append(f"{target} {status}")
    return lines


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", action="append", metavar="NAME", help="대상 파라미터 이름(반복 가능)")
    ap.add_argument("--overwrite", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    targets = [c[2] for c in COPIES]
    bad = [n for n in a.only or [] if n not in targets]
    if bad:
        ap.error("알 수 없는 대상 이름 %s (가능: %s)" % (bad, ", ".join(targets)))
    ssm, lam, sns = (boto3.client(s, region_name=REGION) for s in ("ssm", "lambda", "sns"))
    lines = run(ssm, lam, sns, set(a.only) if a.only else None, a.overwrite, a.dry_run)
    print("\n".join(lines))
    return 0 if all(l.rsplit(" ", 1)[1] in OK for l in lines) else 1


if __name__ == "__main__":
    raise SystemExit(main())
