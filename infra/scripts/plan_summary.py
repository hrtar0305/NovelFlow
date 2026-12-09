"""`terraform show -json` 의 plan 을 값 없는 요약(주소와 동작)으로 줄인다.

사용: terraform show -json tfplan | python plan_summary.py <stack> [--fail-on-replace-delete]
--fail-on-replace-delete: 요약은 그대로 내고, 교체 · 삭제가 있으면 종료 코드 3(배포 잡의 data 스택 — 사람이 본다).
before/after 등 값은 읽지 않는다 — 공개 PR 댓글에 올라간다.
"""
import json
import re
import sys

ORDER = ["생성", "변경", "교체", "삭제", "가져오기"]
LABELS = {
    ("create",): "생성",
    ("update",): "변경",
    ("delete", "create"): "교체",
    ("create", "delete"): "교체",
    ("delete",): "삭제",
}


# PR 댓글에는 GitHub 의 계정 ID 가림이 적용되지 않는다.
ACCT = re.compile(r"(?<!\d)\d{12}(?!\d)")


def _labels(change):
    actions = tuple(change.get("actions", []))
    importing = bool(change.get("importing"))
    if actions == ("no-op",):
        return ["가져오기"] if importing else []
    label = LABELS.get(actions, "/".join(actions))
    return [label] + (["가져오기"] if importing else [])


def summarize(plan, stack):
    items = []  # (address, 표시 문구, 분류 목록)
    for rc in plan.get("resource_changes") or []:
        if rc.get("mode") != "managed":
            continue
        labels = _labels(rc.get("change") or {})
        if labels:
            items.append((rc["address"], " + ".join(labels), labels))
    if not items:
        return f"`{stack}` — 변경 없음\n"
    counts = {}
    for _, _, labels in items:
        for lb in labels:
            counts[lb] = counts.get(lb, 0) + 1
    # 모르는 동작(forget 등)은 이름 그대로 뒤에 붙인다.
    keys = [k for k in ORDER if k in counts] + sorted(k for k in counts if k not in ORDER)
    head = f"`{stack}` — " + " · ".join(f"{k} {counts[k]}" for k in keys)
    risky = sum(1 for _, _, labels in items if "교체" in labels or "삭제" in labels)
    lines = []
    if risky:
        lines.append(f"**주의: 교체 · 삭제 {risky}건**")
    lines.append(head)
    lines.append("")
    lines += [f"- `{ACCT.sub('<acct>', addr)}` — {text}" for addr, text, _ in items]
    return "\n".join(lines) + "\n"


def main(argv):
    stack = argv[0]
    plan = json.load(sys.stdin)
    print(f"<!-- tf-plan:{stack} -->")
    sys.stdout.write(summarize(plan, stack))
    risky = any({"교체", "삭제"} & set(_labels(rc.get("change") or {}))
                for rc in plan.get("resource_changes") or [] if rc.get("mode") == "managed")
    return 3 if risky and "--fail-on-replace-delete" in argv[1:] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
