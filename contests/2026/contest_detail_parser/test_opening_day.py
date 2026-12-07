import os, sys, unittest
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
os.environ.setdefault('DYNAMODB_TABLE_NAME', 'test-table')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import consolidate_contest_data as C


class OpeningDay(unittest.TestCase):
    def test_opening_day_ranks_everyone_by_view_as_new(self):
        # 개막일(10/01 12:00 개막)은 직전 수집이 없지만 참가작이 모두 0 에서 출발했다 — 누적 조회가 곧 그날 조회다.
        items = [{'ID': '1', 'View': 50}, {'ID': '2', 'View': 900}, {'ID': '3', 'View': -1}]
        C.daily_rank(items, {}, C.opening_day_ids(None, '2026-10-01', items))
        self.assertEqual([(i['ID'], i.get('DailyRank'), i.get('ViewDelta'), i.get('IsNew')) for i in items],
                         [('1', 2, 50, True), ('2', 1, 900, True), ('3', None, None, None)])

    def test_zero_view_is_ranked_with_zero_delta(self):
        # 누적 조회 0 은 값이다(-1 만 '값 없음') — 그날 0 늘어난 작품도 순위 모수에 든다.
        items = [{'ID': '1', 'View': 0}, {'ID': '2', 'View': 10}]
        C.daily_rank(items, {'1': 0, '2': 5})
        self.assertEqual([(i['ID'], i.get('DailyRank'), i.get('ViewDelta')) for i in items], [('1', 2, 0), ('2', 1, 5)])

    def test_tie_breaks_by_total_view_then_id(self):
        # 증가가 같으면 누적 조회 많은 순 → 번호 작은 순(동점이 수천 건이라 결정적이어야 순위선이 요동치지 않는다).
        items = [{'ID': '1', 'View': 150}, {'ID': '3', 'View': 200}, {'ID': '2', 'View': 200}]
        C.daily_rank(items, {'1': 50, '3': 100, '2': 100})
        self.assertEqual({i['ID']: i['DailyRank'] for i in items}, {'2': 1, '3': 2, '1': 3})

    def test_other_days_without_previous_collection_stay_empty(self):
        items = [{'ID': '1', 'View': 50}]
        self.assertEqual(C.opening_day_ids(None, '2026-10-02', items), set())
        self.assertEqual(C.opening_day_ids('2026-09-30', '2026-10-01', items), set())


class DailyTagScore(unittest.TestCase):
    # 태그마다 단 작품이 달라 태그별 합이 갈리고, 순위 없는 행은 ViewDelta 가 있어도 빠져야 c 가 1회로 남는다.
    ITEMS = [{'ID': '1', 'DailyRank': 1, 'ViewDelta': 900, 'Tags': ['a', 'b']},
             {'ID': '2', 'DailyRank': 2, 'ViewDelta': 100, 'Tags': ['a', 'c']},
             {'ID': '3', 'DailyRank': 3, 'ViewDelta': 10, 'Tags': ['b']},
             {'ID': '4', 'ViewDelta': 5000, 'Tags': ['a', 'c']}]              # 일간 순위 없음 → 빠짐

    def test_view_delta_sum_and_total(self):
        # 공모전 태그의 인기 점수 재료 = 일간 순위가 있는 작품의 그날 조회 증가 합(데일리의 랭킹 점수 자리).
        s = C.daily_tag_stats(self.ITEMS)
        self.assertEqual(s['TagScoreSum'], {'a': 1000, 'b': 910})
        self.assertEqual((s['ScoreTotal'], s['RankedTotal']), (1010, 3))     # 전체 합은 가지치기와 무관

    def test_tag_seen_once_is_dropped_from_every_map(self):
        # 등장 2회 미만 태그는 노이즈라 뺀다(데일리와 같은 규칙) — 네 맵 모두에서.
        s = C.daily_tag_stats(self.ITEMS)
        self.assertEqual(s['TagCounts'], {'a': 2, 'b': 2})
        for k in ('TagCountsTop100', 'TagWeightedScoresLogarithmic', 'TagScoreSum'):
            self.assertEqual(set(s[k]), {'a', 'b'}, k)


if __name__ == '__main__':
    unittest.main()
