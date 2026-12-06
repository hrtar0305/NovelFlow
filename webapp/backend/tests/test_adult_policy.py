"""성인작 제외의 빈틈 — `cd webapp/backend && ../../venv/bin/python -m unittest discover tests`."""
import math, os, sys, unittest
from decimal import Decimal
from unittest import mock
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'api'))
from fastapi import HTTPException
import main as M


class RejectNonNovelIds(unittest.TestCase):
    def test_special_items_are_404(self):
        # 추이 API 는 ID 를 그대로 키로 써서 Date 가 날짜인 특수 항목(RSNAP# · STATS# …)이 통째로 나왔다.
        for bad in ('RSNAP#2026-12-01', 'STATS#2026-12-01', 'DAILY_TAG_STATS#2026-12-01', 'AVAILABLE_DATES', '', '１２３'):
            with self.assertRaises(HTTPException) as ctx:
                M._reject_if_blocked(bad)
            self.assertEqual(ctx.exception.status_code, 404, bad)

    def test_novel_ids_pass(self):
        for ok in ('378108', 'NOVEL#378108'):
            M._reject_if_blocked(ok)


def tag_stats(rows, n):
    """2025 공모전 적재 식(consolidate_contest_data._calculate_and_store_tag_stats)으로 집계한다."""
    out = {k: {} for k in M._CONTEST_TAG_WEIGHTS}
    for r in rows:
        for tag in r['Tags']:
            for key, weight in M._CONTEST_TAG_WEIGHTS.items():
                out[key][tag] = out[key].get(tag, 0) + weight(r['Rank'], n)
    return out


class ContestTagStatsWithoutAdult(unittest.TestCase):
    rows = [
        {'ID': '1', 'Rank': 1, 'Tags': ['a', 'b']},
        {'ID': '2', 'Rank': 2, 'Tags': ['b', 'c']},                    # 차단 목록
        {'ID': '3', 'Rank': 3, 'Tags': ['a', 'd'], 'IsAdult': True},   # 그날 관측
        {'ID': '4', 'Rank': 4, 'Tags': ['b']},
    ]

    def test_equals_stats_without_adult_rows(self):
        stored = {k: {t: Decimal(str(v)) for t, v in m.items()} for k, m in tag_stats(self.rows, 4).items()}
        with mock.patch.object(M, 'HIDE_ADULT_CONTENT', True), \
             mock.patch.object(M, '_adult_blocklist', return_value=frozenset({'2'})):
            got = M._contest_tag_stats_without_adult(stored, self.rows)
        want = tag_stats([r for r in self.rows if r['ID'] in ('1', '4')], 4)   # n 은 적재 때처럼 전체 항목 수
        self.assertEqual(set(got['TagCounts']), {'a', 'b'})                  # 성인작에만 달린 c · d 는 사라진다
        for key in M._CONTEST_TAG_WEIGHTS:
            for tag in ('a', 'b'):
                self.assertTrue(math.isclose(got[key][tag], want[key][tag], abs_tol=1e-9), (key, tag))

    def test_policy_off_keeps_everything(self):
        stored = tag_stats(self.rows, 4)
        with mock.patch.object(M, 'HIDE_ADULT_CONTENT', False):
            got = M._contest_tag_stats_without_adult(stored, self.rows)
        self.assertEqual(got, stored)


if __name__ == '__main__':
    unittest.main()
