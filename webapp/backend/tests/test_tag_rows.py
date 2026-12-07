"""태그 랭킹 하루 판정(DECISIONS 2026-10-06) — `cd webapp/backend && ../../venv/bin/python -m unittest discover tests`."""
import math, os, sys, unittest
from unittest import mock
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'api'))
import main as M


class OneDayRows(unittest.TestCase):
    def test_share_and_order(self):
        rows = M._one_day_tag_rows({'a': 10, 'b': 5}, {'a': 2, 'b': 3}, {'a': 300, 'b': 700}, 1000, 500)
        self.assertEqual([(r['tag'], r['Rank'], r['score_share'], r['top100'], r['ranked_total']) for r in rows],
                         [('b', 1, 0.7, 3, 500), ('a', 2, 0.3, 2, 500)])

    def test_ties_sorted_by_name(self):
        rows = M._one_day_tag_rows({'나': 3, '가': 3}, {}, {'나': 100, '가': 100}, 1000, 500)
        self.assertEqual([r['tag'] for r in rows], ['가', '나'])

    def test_missing_score_fields(self):
        # 새 필드가 없는 날(소급 전 · 적재 실패): 점유율 없이 작품 수 순으로 낸다(터지지 않는다).
        rows = M._one_day_tag_rows({'a': 3, 'b': 9}, {'a': 1}, None, None, None)
        self.assertEqual([(r['tag'], r['score_share'], r['top100']) for r in rows], [('b', None, 0), ('a', None, 1)])

    def test_no_top100_map_means_unknown_not_zero(self):
        # 2026-04-13 이전 STATS 에는 100위 안 집계가 없다 — 0 으로 내면 화면이 흔한 태그를 전부 '100위 안 0편 · 과포화'로 판정한다.
        for top in (None, {}):
            rows = M._one_day_tag_rows({'a': 30}, top, {'a': 100}, 1000, 300)
            self.assertIsNone(rows[0]['top100'])

    def test_missing_tag_in_score_sum(self):
        rows = M._one_day_tag_rows({'a': 3}, {}, {}, 1000, 500)
        self.assertEqual(rows[0]['score_share'], 0.0)


class BlockedSubtraction(unittest.TestCase):
    """`_tag_stats_without_blocked` — 목적은 점수 정확도가 아니라 목록에서 성인작 태그 이름을 없애는 것(CLAUDE.md)."""
    def subtract(self, blocked, rows, scores, counts, top, ssum=None, stot=None):
        with mock.patch.multiple(M, HIDE_ADULT_CONTENT=True, _adult_blocklist=mock.Mock(return_value=frozenset(blocked))):
            return M._tag_stats_without_blocked('2026-10-05', scores, counts, top, rows, ssum, stot)

    def test_blocked_subtraction_includes_total(self):
        rows = [{'ID': '1', 'Ranking': 5, 'Score': 400, 'Tags': ['a'], 'IsAdult': True}]
        _, counts, top, ssum, stot, hidden = self.subtract((), rows, {'a': 2.0}, {'a': 3}, {'a': 1}, {'a': 900}, 2000)
        self.assertEqual((counts['a'], top['a'], ssum['a'], stot), (2, 0, 500, 1600))
        self.assertEqual(hidden, (1, 1))   # 뺀 작품 수 · 그중 100위 안 — 구역 평균선 재료(2026-12-06)

    def test_blocklist_union_is_adult(self):
        # 판정은 ADULT_BLOCKLIST ∪ IsAdult — 목록에만 있는 작품(IsAdult 없음)도, 그날 관측만 있는 작품도 뺀다.
        rows = [{'ID': '7', 'Ranking': 5, 'Score': 400, 'Tags': ['a']},                    # 차단 목록에만 있음
                {'ID': '8', 'Ranking': 10, 'Score': 100, 'Tags': ['a'], 'IsAdult': True},  # 그날 관측만
                {'ID': '9', 'Ranking': 3, 'Score': 1000, 'Tags': ['a']}]                   # 일반작 — 빼지 않는다
        scores, counts, top, ssum, stot, hidden = self.subtract({'7'}, rows, {'a': 2.0}, {'a': 5}, {'a': 3}, {'a': 2000}, 3000)
        self.assertEqual((counts['a'], top['a'], ssum['a'], stot, hidden), (3, 1, 1500, 2500, (2, 2)))
        self.assertAlmostEqual(scores['a'], 2.0 - 1 / math.log(6) - 1 / math.log(11))

    def test_adult_only_tag_disappears_everywhere(self):
        # 성인작에만 달린 태그(개수 1 → 0)는 모든 맵에서 지운다 — 기간 집계는 scores 키를 그대로 돈다.
        rows = [{'ID': '1', 'Ranking': 5, 'Score': 400, 'Tags': ['a', 'x'], 'IsAdult': True}]
        out = self.subtract((), rows, {'a': 2.0, 'x': 0.5}, {'a': 3, 'x': 1}, {'a': 1, 'x': 1}, {'a': 900, 'x': 400}, 2000)
        for m in out[:4]:
            self.assertNotIn('x', m)
            self.assertIn('a', m)

    def test_rank_outside_top100_keeps_top100(self):
        rows = [{'ID': '1', 'Ranking': 150, 'Score': 10, 'Tags': ['a'], 'IsAdult': True}]
        _, counts, top, _, _, hidden = self.subtract((), rows, {'a': 2.0}, {'a': 3}, {'a': 2})
        self.assertEqual((counts['a'], top['a'], hidden), (2, 2, (1, 0)))


class TagPerf(unittest.TestCase):
    """`_attach_tag_perf` — 태그 작품들의 잔류 · 추천비 중앙값, 값이 min_n 개 미만이면 None(2026-12-06)."""
    def test_medians_and_min_n(self):
        items = [{'Tags': ['a'], 'View': 100, 'Like': 10, 'FirstEpView': 100, 'Ep30View': 50},
                 {'Tags': ['a'], 'View': 100, 'Like': 20, 'FirstEpView': 100, 'Ep30View': 30},
                 {'Tags': ['a', 'b'], 'View': 0, 'Like': 5}]   # 조회 0 은 추천비 없음, 잔류 원본 없음
        rows = [{'tag': 'a'}, {'tag': 'b'}, {'tag': '없음'}]
        M._attach_tag_perf(rows, items, min_n=2)
        a, b, none = rows
        self.assertEqual((a['early_median'], a['recent_median'], a['like_median']), (0.4, None, 0.15))
        self.assertEqual((b['early_median'], b['like_median']), (None, None))   # 값 0 개 < min_n
        self.assertIsNone(none['like_median'])
        self.assertEqual(a['perf_all'], {'early': 0.4, 'recent': None, 'like': 0.15})
        self.assertIs(a['perf_all'], b['perf_all'])   # 비교 기준은 행마다 같은 값


class ContestPoolRows(unittest.TestCase):
    """2026 공모전 태그 = 일간 500위 안 작품만(데일리와 같은 모집단 · 같은 식, 2026-10-18)."""
    def items(self):
        return [
            {'ID': '1', 'Title': 'A', 'DailyRank': 1, 'ViewDelta': 900, 'Tags': ['하렘', '판타지']},
            {'ID': '2', 'Title': 'B', 'DailyRank': 150, 'ViewDelta': 100, 'Tags': ['하렘', '판타지', '단독']},
            {'ID': '3', 'Title': 'C', 'DailyRank': 501, 'ViewDelta': 5, 'Tags': ['하렘', '판타지']},   # 500위 밖 — 세지 않는다
            {'ID': '4', 'Title': 'D', 'DailyRank': None, 'ViewDelta': None, 'Tags': ['하렘']},          # 일간 순위 없음
        ]

    def test_pool_counts_and_share(self):
        rows = M._contest_pool_tag_rows(self.items(), pool=500)
        by = {r['tag']: r for r in rows}
        self.assertEqual(set(by), {'하렘', '판타지'})                     # '단독'(1편)은 2편 미만이라 뺀다
        self.assertEqual((by['하렘']['count'], by['하렘']['top100']), (2, 1))
        # N = 순위 범위(최대 순위 150), 보이는 작품 · 그중 100위 안은 따로 — 평균선은 보이는 것으로 낸다.
        self.assertEqual((by['하렘']['ranked_total'], by['하렘']['shown_total'], by['하렘']['shown_top100']), (150, 2, 1))
        self.assertAlmostEqual(by['하렘']['score_share'], 1.0)            # (900 + 100) ÷ 1000 — 500위 밖 5 는 분모에도 없다

    def test_rank_equal_to_pool_is_counted(self):
        items = [{'ID': '1', 'DailyRank': 1, 'ViewDelta': 10, 'Tags': ['a']},
                 {'ID': '2', 'DailyRank': 500, 'ViewDelta': 10, 'Tags': ['a']}]   # 정확히 500위도 '500위 안'
        rows = M._contest_pool_tag_rows(items, pool=500)
        self.assertEqual([(r['tag'], r['count'], r['ranked_total'], r['shown_total']) for r in rows], [('a', 2, 500, 2)])

    def test_no_ranked_items(self):
        self.assertEqual(M._contest_pool_tag_rows([{'ID': '1', 'DailyRank': None, 'Tags': ['a', 'b']}], pool=500), [])


class ContestEntryRows(unittest.TestCase):
    """2026 공모전 '전체 참여작' 태그 — 참여작 수 · 참여 비율 · 일간 500위 진입(2026-10-18)."""
    def test_counts_and_entry(self):
        items = [
            {'ID': '1', 'View': 900, 'DailyRank': 3, 'Tags': ['판타지', '하렘']},
            {'ID': '2', 'View': 10, 'DailyRank': 800, 'Tags': ['판타지', '하렘']},
            {'ID': '3', 'View': 5, 'DailyRank': None, 'Tags': ['판타지', '단독']},
            {'ID': '4', 'View': -1, 'DailyRank': None, 'Tags': ['판타지']},   # 삭제된 작품 — 참여작 수 · 분모에서 뺀다
        ]
        rows = M._contest_entry_tag_rows(items, pool=500)
        self.assertEqual([(r['tag'], r['count'], r['entered'], r['entrants']) for r in rows],
                         [('판타지', 3, 1, 3), ('하렘', 2, 1, 3)])   # 참여작 순, '단독'(1편)은 뺀다


if __name__ == '__main__':
    unittest.main()
