"""수집 시간이면 끝날 때까지 기다린다 — 배포 잡이 apply 전에 부른다.

수집 시간(KST): 데일리 20:45~21:20(실행 21:00, 마감 21:15), 공모전 23:45~01:00(실행 00:00, 마감 00:30).
그 사이 함수 교체 · 상태 머신 변경이 끼면 그날 값을 잃는다(CLAUDE.md 「하루의 값은 제시간 값」).
사용: python3 deploy_gate.py
"""
import time
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))


def blackout_end(now: datetime) -> datetime | None:
    """`now` 가 수집 시간 안이면 그 끝(KST), 아니면 None."""
    k = now.astimezone(KST)
    day = k.replace(hour=0, minute=0, second=0, microsecond=0)
    hm = (k.hour, k.minute)
    if (20, 45) <= hm < (21, 20):
        return day.replace(hour=21, minute=20)
    if hm >= (23, 45):
        return day + timedelta(days=1, hours=1)
    if hm < (1, 0):
        return day.replace(hour=1)
    return None


if __name__ == "__main__":
    end = blackout_end(datetime.now(timezone.utc))
    if end:
        wait = (end - datetime.now(timezone.utc)).total_seconds()
        print(f"수집 시간이라 {int(wait)}초 기다립니다(KST {end:%H:%M} 까지).", flush=True)
        time.sleep(max(0, wait))
