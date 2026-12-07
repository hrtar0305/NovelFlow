"""성인작 제외의 빈틈 — `cd webapp/backend && ../../venv/bin/python -m unittest discover tests`."""
import math, os, sys, unittest
from decimal import Decimal
from unittest import mock
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'api'))
from fastapi import HTTPException
import main as M


def policy(hide, blocked=()):
    """정책 전역을 테스트 안에서 고정한다 — 로컬 환경 변수에 기대지 않고, 차단 목록 GetItem(실제 DynamoDB)도 하지 않는다."""
    return mock.patch.multiple(M, HIDE_ADULT_CONTENT=hide, _adult_blocklist=mock.Mock(return_value=frozenset(blocked)))


class RejectNonNovelIds(unittest.TestCase):
    def test_special_items_are_404(self):
        # 추이 API 는 ID 를 그대로 키로 써서 Date 가 날짜인 특수 항목(RSNAP# · STATS# …)이 통째로 나왔다.
        with policy(True):
            for bad in ('RSNAP#2026-12-01', 'STATS#2026-12-01', 'DAILY_TAG_STATS#2026-12-01', 'AVAILABLE_DATES', '', '１２３'):
                with self.assertRaises(HTTPException) as ctx:
                    M._reject_if_blocked(bad)
                self.assertEqual(ctx.exception.status_code, 404, bad)

    def test_novel_ids_pass(self):
        with policy(True):
            for ok in ('378108', 'NOVEL#378108'):
                M._reject_if_blocked(ok)

    def test_blocked_ids_are_404(self):
        # 숫자 ID 검사만 남고 차단 목록 검사가 빠지면 목록에서 지운 작품의 상세 · 추이 URL 이 열린다.
        with policy(True, {'378108'}):
            for bad in ('378108', 'NOVEL#378108'):
                with self.assertRaises(HTTPException) as ctx:
                    M._reject_if_blocked(bad)
                self.assertEqual(ctx.exception.status_code, 404, bad)
            M._reject_if_blocked('610')   # 목록에 없는 작품은 열린다


class ContentPolicyChokePoints(unittest.TestCase):
    """목록은 `_apply_content_policy_all`, 단건은 `_apply_content_policy` — 판정은 차단 목록 ∪ IsAdult."""
    def items(self):
        return [{'ID': '1'}, {'ID': '2'}, {'ID': '3', 'IsAdult': True}]   # 2 는 차단 목록, 3 은 그날 관측

    def test_list_drops_blocklist_and_is_adult(self):
        with policy(True, {'2'}):
            got = M._apply_content_policy_all(self.items())
        self.assertEqual([it['ID'] for it in got], ['1'])
        self.assertFalse(got[0]['is_adult'])

    def test_list_policy_off_keeps_everything(self):
        with policy(False, {'2'}):   # 목록이 남아 있어도 꺼져 있으면 판정하지 않는다
            got = M._apply_content_policy_all(self.items())
        self.assertEqual([it['ID'] for it in got], ['1', '2', '3'])

    def test_single_adult_is_404(self):
        with policy(True, {'2'}):
            for bad in self.items()[1:]:
                with self.assertRaises(HTTPException) as ctx:
                    M._apply_content_policy(bad)
                self.assertEqual(ctx.exception.status_code, 404, bad)
            self.assertFalse(M._apply_content_policy({'ID': '1'})['is_adult'])


ln = math.log
# 2025 공모전 적재 식(consolidate_contest_data._calculate_and_store_tag_stats, n = 그날 항목 수 4)을 손으로 계산한 값.
# 개수 1 · 역선형 n−rank+1(4 · 3 · 2 · 1) · 역순위 1/rank · 로그 1/ln(rank+1). 운영 코드 가중치로 만들면 식 오류가 상쇄된다.
STORED = {
    'TagCounts': {'a': 2, 'b': 3, 'c': 1, 'd': 1},
    'TagWeightedScoresInverseLinear': {'a': 4 + 2, 'b': 4 + 3 + 1, 'c': 3, 'd': 2},
    'TagWeightedScoresInverseRank': {'a': 1 + 1 / 3, 'b': 1 + 1 / 2 + 1 / 4, 'c': 1 / 2, 'd': 1 / 3},
    'TagWeightedScoresLogarithmic': {'a': 1 / ln(2) + 1 / ln(4), 'b': 1 / ln(2) + 1 / ln(3) + 1 / ln(5),
                                     'c': 1 / ln(3), 'd': 1 / ln(4)},
}
WANT = {   # 1 · 4 번만 남긴 값(n 은 그대로 4)
    'TagCounts': {'a': 1, 'b': 2},
    'TagWeightedScoresInverseLinear': {'a': 4, 'b': 4 + 1},
    'TagWeightedScoresInverseRank': {'a': 1, 'b': 1 + 1 / 4},
    'TagWeightedScoresLogarithmic': {'a': 1 / ln(2), 'b': 1 / ln(2) + 1 / ln(5)},
}


class ContestTagStatsWithoutAdult(unittest.TestCase):
    rows = [
        {'ID': '1', 'Rank': 1, 'Tags': ['a', 'b']},
        {'ID': '2', 'Rank': 2, 'Tags': ['b', 'c']},                    # 차단 목록
        {'ID': '3', 'Rank': 3, 'Tags': ['a', 'd'], 'IsAdult': True},   # 그날 관측
        {'ID': '4', 'Rank': 4, 'Tags': ['b']},
    ]

    def test_equals_stats_without_adult_rows(self):
        stored = {k: {t: Decimal(str(v)) for t, v in m.items()} for k, m in STORED.items()}
        with policy(True, {'2'}):
            got = M._contest_tag_stats_without_adult(stored, self.rows)
        for key, want in WANT.items():
            # 성인작에만 달린 c · d 는 모든 지표에서 사라진다 — API 는 TagWeightedScoresInverseLinear 의 키를 돈다.
            self.assertEqual(set(got[key]), {'a', 'b'}, key)
            for tag in want:
                self.assertTrue(math.isclose(got[key][tag], want[tag], abs_tol=1e-9), (key, tag, got[key][tag]))

    def test_policy_off_keeps_everything(self):
        with policy(False):
            got = M._contest_tag_stats_without_adult(STORED, self.rows)
        self.assertEqual(got, STORED)


if __name__ == '__main__':
    unittest.main()
