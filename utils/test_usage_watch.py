"""usage_watch 판정 점검 — `python -m unittest utils/test_usage_watch.py` (AWS 호출 없음)."""
import os
import sys
import unittest
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import usage_watch as U


class Judge(unittest.TestCase):
    def test_projection_is_linear_over_the_month(self):
        # 10월 18일까지 6,000건이면 31일 기준 약 10,333건 — 월 한도 1만 건을 넘을 전망
        self.assertAlmostEqual(U.project(6000, date(2026, 10, 18)), 6000 / 18 * 31)

    def test_levels(self):
        m = lambda used, limit, proj=None: U.Meter('x', used, limit, '건', projected=proj)
        self.assertIsNone(U.level_of(m(100, 10000, 300)))            # 1% · 전망 3%
        self.assertEqual(U.level_of(m(5000, 10000, 8000)), 'info')     # 50%
        self.assertEqual(U.level_of(m(8000, 10000, 9000)), 'warn')     # 80%
        self.assertEqual(U.level_of(m(10000, 10000)), 'fail')          # 100%
        self.assertEqual(U.level_of(m(3000, 10000, 12000)), 'warn')    # 지금은 30% 지만 월말 전망 120%
        self.assertEqual(U.level_of(m(3000, 10000, 10000)), 'warn')    # 전망 정확히 100% — 한도에 닿을 전망도 알린다
        # 프리 티어(넘으면 소액 청구될 뿐 멈추지 않음)는 그것만으로 알리지 않는다 — Step Functions 는 이미 매달 넘는다
        self.assertIsNone(U.level_of(U.Meter('sfn', 4000, 4000, '', projected=6889, soft=True)))

    def test_daily_report_always_sent_and_takes_worst_level(self):
        quiet = [U.Meter('a', 10, 100, '건', projected=20)]
        self.assertEqual(U.build_notice(quiet, date(2026, 10, 18))['level'], 'ok')   # 매일 보낸다 — 조용한 날은 초록
        loud = quiet + [U.Meter('b', 90, 100, '건', projected=150)]
        n = U.build_notice(loud, date(2026, 10, 18))
        self.assertEqual(n['level'], 'warn')
        self.assertTrue(any('b' in line for line in n['lines']))


    def test_money_format(self):
        self.assertEqual(U._fmt(1.072, '$'), '$1.07')


if __name__ == '__main__':
    unittest.main()
