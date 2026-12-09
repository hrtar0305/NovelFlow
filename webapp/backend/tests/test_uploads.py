"""`/api/uploads` 의 마지막 확인 — 기록과 확인 표지 중 늦은 것(R4, DECISIONS 2026-12-09).
`cd webapp/backend && ../../venv/bin/python -m unittest discover tests`."""
import os, sys, unittest
from unittest import mock
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'api'))
from fastapi import Response
import main as M

RECORD = {'NovelId': '455999', 'Episodes': {'1': ['2026-11-20', '2026-11-21T00:05:00+09:00', None]},
          'CheckedAt': '2026-12-01T00:05:00+09:00', 'Complete': True, 'OldestDate': '2026-11-20', 'Version': 3}


def uploads(record, mark=None, mark_error=None):
    hist, checks = mock.Mock(), mock.Mock()
    hist.get_item.return_value = {'Item': record} if record else {}
    checks.get_item.side_effect = mark_error
    checks.get_item.return_value = {'Item': mark} if mark else {}
    with mock.patch.multiple(M, HIDE_ADULT_CONTENT=False, _adult_blocklist=mock.Mock(return_value=frozenset()),
                             history_table=hist, checks_table=checks):
        return M.get_uploads('455999', '2026-11-30', '2026-12-08', Response()), checks


class Uploads(unittest.TestCase):
    def test_newer_mark_extends_known_days(self):
        out, _ = uploads(RECORD, {'NovelId': '455999', 'CheckedAt': '2026-12-08T00:05:00+09:00'})
        self.assertEqual(out['known_until'], '2026-12-08')
        self.assertEqual([out['days'][f'2026-12-0{d}'] for d in range(2, 8)], [0] * 6)   # 표지가 없으면 전부 모름(None)
        self.assertIsNone(out['days']['2026-12-08'])                                     # 본 시각이 든 날은 아직 모름

    def test_without_mark_stops_at_record(self):
        out, _ = uploads(RECORD)
        self.assertEqual(out['known_until'], '2026-12-01')
        self.assertIsNone(out['days']['2026-12-02'])

    def test_no_record_skips_mark_read(self):
        out, checks = uploads(None)
        checks.get_item.assert_not_called()
        self.assertFalse(out['tracked'])

    def test_mark_read_failure_falls_back_to_record(self):
        out, _ = uploads(RECORD, mark_error=RuntimeError('ResourceNotFoundException'))
        self.assertEqual(out['known_until'], '2026-12-01')


if __name__ == '__main__':
    unittest.main()
