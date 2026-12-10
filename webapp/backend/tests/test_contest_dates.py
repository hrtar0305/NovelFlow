"""`/api/contests/{year}/available-dates` 의 늦은 날 안내(`late`, 2026-12-11).
`cd webapp/backend && ../../venv/bin/python -m unittest discover tests`."""
import os, sys, unittest
from decimal import Decimal
from unittest import mock
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'api'))
from fastapi import Response
import main as M


def dates(item):
    tbl = mock.Mock()
    tbl.get_item.return_value = {'Item': item}
    with mock.patch.object(M, '_contest_table_for', return_value=tbl):
        return M.get_contest_available_dates(2026, Response())


class ContestDates(unittest.TestCase):
    def test_late_notes_come_with_the_dates(self):
        out = dates({'dates': {'2026-12-09', '2026-12-10'}, 'late': {'2026-12-10': {'cause': 'novelpia', 'count': Decimal(1971)}}})
        self.assertEqual(out.available_dates, ['2026-12-10', '2026-12-09'])
        self.assertEqual(out.late['2026-12-10'].model_dump(), {'cause': 'novelpia', 'count': 1971})

    def test_no_late_map_is_empty(self):
        # 2025 테이블 · 안내가 한 번도 없던 날 — 빈 맵
        self.assertEqual(dates({'dates': {'2025-10-01'}}).late, {})


if __name__ == '__main__':
    unittest.main()
