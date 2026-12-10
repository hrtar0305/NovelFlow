"""deadline_watch 판정 점검 — `python -m unittest utils/test_deadline_watch.py` (AWS 호출 없음)."""
import json
import os
import sys
import unittest
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import deadline_watch as D

AT_0030 = datetime(2026, 12, 11, 0, 30, tzinfo=D.KST)


def run(status, hhmm='00:00', **kw):
    h, m = map(int, hhmm.split(':'))
    return {'status': status, 'start': datetime(2026, 12, 11, h, m, tzinfo=D.KST), **kw}


class Notice(unittest.TestCase):
    def test_done_is_quiet(self):
        self.assertIsNone(D.build_notice('contest-2026', AT_0030, [run('SUCCEEDED')]))

    def test_running_reports_elapsed_and_stage(self):
        n = D.build_notice('contest-2026', AT_0030, [run('RUNNING', stage='ParseMap', detail='다시 받기 1라운드 · 남은 2,221편 / 5,439편')])
        self.assertEqual((n['level'], n['pipeline'], n['date']), ('warn', '2026 공모전', '2026-12-10'))   # 방금 끝난 날의 수집
        self.assertIn('**30분째**', n['lines'][0])
        self.assertIn('`ParseMap` — 다시 받기 1라운드', n['lines'][1])

    def test_duplicate_skip_is_not_done(self):
        # 중복 실행이라 건너뛴 실행도 '성공'으로 끝난다 — 잠금을 잡은 실행이 아직 돌면 진행 중으로 알린다
        n = D.build_notice('daily', datetime(2026, 12, 10, 21, 10, tzinfo=D.KST),
                           [run('SUCCEEDED', '21:01', skipped=True), run('RUNNING', '21:00', stage='GetRanking')])
        self.assertEqual((n['level'], n['date']), ('warn', '2026-12-10'))
        self.assertEqual(D.build_notice('daily', AT_0030, [run('SUCCEEDED', skipped=True)])['level'], 'fail')

    def test_failed_or_missing_run_fails(self):
        self.assertIn('시간 초과', D.build_notice('contest-2026', AT_0030, [run('TIMED_OUT')])['title'])
        self.assertIn('시작되지 않았습니다', D.build_notice('contest-2026', AT_0030, [])['title'])


class _Sfn:
    """list_executions · describe_execution · get_execution_history 만 흉내 낸다."""
    def __init__(self, execs, inputs, histories):
        self.execs, self.inputs, self.histories = execs, inputs, histories

    def list_executions(self, **kw):
        return {'executions': self.execs}

    def describe_execution(self, executionArn):
        return {'input': self.inputs.get(executionArn, '{}')}

    def get_execution_history(self, executionArn, **kw):
        return {'events': self.histories.get(executionArn, [])}


class Runs(unittest.TestCase):
    def test_reads_stage_retry_round_and_skips_tests_and_old_runs(self):
        t = lambda h, m: datetime(2026, 12, 11, h, m, tzinfo=D.KST)
        rec = {'Rec': {'round': 1, 'missing': 2221, 'expected': 5439}}
        sfn = _Sfn([{'executionArn': 'a', 'status': 'RUNNING', 'startDate': t(0, 0)},
                    {'executionArn': 'b', 'status': 'SUCCEEDED', 'startDate': t(0, 0)},
                    {'executionArn': 'c', 'status': 'SUCCEEDED', 'startDate': datetime(2026, 12, 10, 14, 0, tzinfo=D.KST)}],
                   {'b': json.dumps({'dry_run': True})},
                   {'a': [{'stateEnteredEventDetails': {'name': 'ParseMap'}},
                          {'stateExitedEventDetails': {'name': 'Reconcile', 'output': json.dumps(rec)}}]})
        got = D.runs_since(sfn, 'sm', AT_0030 - D.LOOKBACK)
        self.assertEqual([(r['status'], r['stage'], r['detail']) for r in got],
                         [('RUNNING', 'ParseMap', '다시 받기 1라운드 · 남은 2,221편 / 5,439편')])

    def test_duplicate_skip_is_detected_from_last_state(self):
        sfn = _Sfn([{'executionArn': 'a', 'status': 'SUCCEEDED', 'startDate': AT_0030}], {},
                   {'a': [{'stateEnteredEventDetails': {'name': 'DuplicateSkipped'}}, {'stateEnteredEventDetails': {'name': 'TakeLock'}}]})
        self.assertTrue(D.runs_since(sfn, 'sm', AT_0030 - D.LOOKBACK)[0]['skipped'])


if __name__ == '__main__':
    unittest.main()
