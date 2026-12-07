"""analysis_report 순수 계산 점검 — `cd webapp/backend && ../../venv/bin/python -m unittest discover tests`."""
import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'api'))
import analysis_report as AR


def snap(date, eps):
    return {'date': date, 'ids': ['1'], 'rank': [5], 'eps': [eps], 'view': [1000], 'like': [10]}


class Pace(unittest.TestCase):
    def test_added_eps_and_growing_flat(self):
        works = AR.per_work([
            {'date': '2026-09-01', 'ids': ['1', '2'], 'rank': [5, 6], 'eps': [10, 20], 'view': [1000, 900], 'like': [10, 9]},
            {'date': '2026-09-08', 'ids': ['1', '2'], 'rank': [5, 6], 'eps': [17, 20], 'view': [1500, 950], 'like': [15, 9]},
        ])
        self.assertEqual((works['1']['added_eps'], works['1']['per_week']), (7, 7.0))
        self.assertEqual(AR.pace_distribution(works, {'1', '2'}), {'growing': 1, 'flat': 1})

    def test_placeholder_first_day_is_skipped(self):
        # 첫날이 자리표시(조회 0 · 회차 0)면 그날 값을 관측으로 쓰지 않는다 — 쓰면 added_eps 가 전체 회차(12)가 된다.
        works = AR.per_work([
            {'date': '2026-09-01', 'ids': ['1'], 'rank': [5], 'eps': [0], 'view': [0], 'like': [0]},
            {'date': '2026-09-02', 'ids': ['1'], 'rank': [4], 'eps': [10], 'view': [1000], 'like': [10]},
            {'date': '2026-09-03', 'ids': ['1'], 'rank': [3], 'eps': [12], 'view': [1500], 'like': [15]},
        ])
        w = works['1']
        self.assertEqual((w['added_eps'], w['value_obs'], w['first_date'], w['observations']), (2, 2, '2026-09-02', 3))


class Combinations(unittest.TestCase):
    def test_near_subset_pair_is_dropped(self):
        # 버튜버 21편 중 20편이 인터넷방송 — Jaccard 는 0.5 미만이어도 사실상 같은 묶음이라 조합이 아니다.
        rows = [{'Tags': ['버튜버', '인터넷방송']}] * 20 + [{'Tags': ['버튜버']}] \
            + [{'Tags': ['인터넷방송']}] * 30 + [{'Tags': ['기타']}] * 200
        self.assertEqual(AR.tag_combinations(rows, 2, 10, 15), [])

    def test_partial_overlap_pair_stays(self):
        rows = [{'Tags': ['a', 'b']}] * 10 + [{'Tags': ['a']}] * 20 + [{'Tags': ['b']}] * 20 + [{'Tags': ['기타']}] * 200
        self.assertEqual([c['tags'] for c in AR.tag_combinations(rows, 2, 10, 15)], [['a', 'b']])

    def test_sorted_by_lift_desc(self):
        # N = 340: a·b 는 10 ÷ (30·30/340) ≈ 3.8배, c·d 는 10 ÷ (50·50/340) ≈ 1.4배 — 배수 큰 조합이 먼저.
        rows = [{'Tags': ['a', 'b']}] * 10 + [{'Tags': ['a']}] * 20 + [{'Tags': ['b']}] * 20 \
            + [{'Tags': ['c', 'd']}] * 10 + [{'Tags': ['c']}] * 40 + [{'Tags': ['d']}] * 40 + [{'Tags': ['기타']}] * 200
        got = AR.tag_combinations(rows, 2, 10, 15)
        self.assertEqual([c['tags'] for c in got], [['a', 'b'], ['c', 'd']])
        self.assertAlmostEqual(got[0]['lift'], 10 / (30 * 30 / 340))
        self.assertAlmostEqual(got[1]['lift'], 10 / (50 * 50 / 340))


if __name__ == '__main__':
    unittest.main()
