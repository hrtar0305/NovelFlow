import unittest
from datetime import datetime, timedelta, timezone

from deploy_gate import blackout_end

KST = timezone(timedelta(hours=9))


def t(h, m, d=10):
    return datetime(2026, 12, d, h, m, tzinfo=KST)


class BlackoutTest(unittest.TestCase):
    def test_windows(self):
        self.assertIsNone(blackout_end(t(20, 44)))
        self.assertEqual(blackout_end(t(20, 45)), t(21, 20))
        self.assertIsNone(blackout_end(t(21, 20)))
        self.assertEqual(blackout_end(t(23, 45)), t(1, 0, d=11))
        self.assertEqual(blackout_end(t(0, 0, d=11)), t(1, 0, d=11))
        self.assertEqual(blackout_end(t(0, 59, d=11)), t(1, 0, d=11))
        self.assertIsNone(blackout_end(t(1, 0, d=11)))

    def test_utc_input(self):  # 2026-12-10 12:00Z == 21:00 KST
        self.assertEqual(blackout_end(datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)), t(21, 20))

    def test_month_end(self):  # 12-31 23:50 KST → 다음 해 01-01 01:00
        self.assertEqual(blackout_end(datetime(2026, 12, 31, 23, 50, tzinfo=KST)), datetime(2027, 1, 1, 1, 0, tzinfo=KST))


if __name__ == "__main__":
    unittest.main()
