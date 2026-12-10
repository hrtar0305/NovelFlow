"""쓸 수 없는 결과 다시 받기와 적재 게이트 — `cd contests/2026/contest_detail_parser && python -m unittest test_retry_gate`."""
import os, sys, threading, unittest
from unittest import mock
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
os.environ.setdefault('DYNAMODB_TABLE_NAME', 't')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import requests
import parser as P
import consolidate_contest_data as C

DATE = '2026-10-08'


def real(nid):
    return {'ID': nid, 'Title': f't{nid}', 'View': 10, 'CrawledAt': 'x'}


def holder(nid, reason):
    return {'ID': nid, 'Title': f'N/A ({reason})', 'View': -1}


class BatchRetry(unittest.TestCase):
    def run_batch(self, outcomes, bi=None, hook=None):
        """outcomes[id] = 차례로 낼 (item, ok). bi = BatchInput 에 더할 것, hook(nid) = 받기마다 부를 것(동시 시험용)."""
        seq = {k: iter(v) for k, v in outcomes.items()}
        def parse_one(s, nid, d, e):
            if hook:
                hook(nid)
            r = next(seq[nid])
            if isinstance(r, Exception):
                raise r
            return r[0], [{'kind': 'detail', 'n': nid}], r[1]
        with mock.patch.object(P, '_parse_one', side_effect=parse_one), \
             mock.patch.object(P.time, 'sleep') as sleep, mock.patch.object(P, '_upload_raw_batch', return_value=True) as up:
            out = P.parse_dmap_batch({'Items': list(outcomes), 'BatchInput': {'date': DATE, **(bi or {})}}, None)
        self.raw = [r for c in up.call_args_list for r in c.args[1]]   # 원본 조각(RAW_CHUNK)을 이어 붙인 것, 없으면 []
        return {i['ID']: i['Title'] for i in out['items']}, out, sleep

    def test_transient_alert_recovers_at_batch_end(self):
        titles, out, sleep = self.run_batch({'1': [(holder('1', 'Inaccessible'), False), (real('1'), True)],
                                            '2': [(real('2'), True)]})
        self.assertEqual(titles, {'1': 't1', '2': 't2'})
        self.assertEqual(out['failed'], [])
        sleep.assert_called_once_with(2)
        # 원본은 작품마다 마지막(성공한) 시도의 쪽·시각만 — 원본 재계산이 그 결과를 그대로 되풀이한다
        self.assertEqual(sorted((k, at) for k, _, at in self.raw), [('1', 'x'), ('2', 'x')])

    def test_still_unusable_keeps_last_placeholder(self):
        titles, _, sleep = self.run_batch({'1': [(holder('1', 'Inaccessible'), False)] * 3})
        self.assertEqual(titles, {'1': 'N/A (Inaccessible)'})
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [2, 5])   # 묶음 끝에서 두 번 더(데일리와 같은 2·5초)

    def test_retention_parse_failure_is_retried(self):
        partial = {**real('1'), 'RetentionFetchError': ['parse']}
        titles, out, _ = self.run_batch({'1': [(partial, True), (real('1'), True)]})
        self.assertNotIn('RetentionFetchError', out['items'][0])


    def test_unusable_response_is_retried_like_a_network_error(self):
        bad = P.UnusableResponse('empty page')
        titles, out, sleep = self.run_batch({'1': [bad, bad, (real('1'), True)]})
        self.assertEqual(titles, {'1': 't1'})
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [2, 4])

    def test_unusable_to_the_end_goes_to_reconcile_not_placeholder(self):
        # 2026-10-25: 장애 중 묶음 안 재시도(약 1분)가 모두 빈 페이지 → 예전엔 ParsingFailed 로 굳었다. 이제 '받지 못함'으로 넘겨
        # reconcile 라운드(자정 + 60분까지)가 다시 받는다.
        bad = P.UnusableResponse('empty page')
        titles, out, _ = self.run_batch({'1': [bad] * P.Config.MAX_INTERNAL_RETRIES})
        self.assertEqual(titles, {})
        self.assertEqual([f['id'] for f in out['failed']], ['1'])
        self.assertIn('UnusableResponse', out['failed'][0]['error'])


class _Resp:
    def __init__(self, text, status=200):
        self.text, self.status_code = text, status

    def raise_for_status(self):
        pass


class _Session:
    def __init__(self, text):
        self.text = text

    def get(self, url, **_kw):
        return _Resp(self.text)


class Unusable(unittest.TestCase):
    def test_empty_200_is_a_fetch_failure(self):
        # 노벨피아 장애(2026-10-25): 상태 200 에 본문 0바이트. 상태 코드와 무관하게 받기 실패다.
        with self.assertRaises(requests.exceptions.RequestException):
            P._parse_one(_Session(''), '1', DATE, 'e')

    def test_alert_page_is_an_answer(self):
        # 경고창(삭제·비공개)은 제대로 된 응답이다 — 받기 실패가 아니라 Inaccessible.
        html = '<div id="alert_modal"><div class="modal-body"><p>잘못된 접근입니다.</p></div></div>'
        item, _, ok = P._parse_one(_Session(html), '1', DATE, 'e')
        self.assertFalse(ok)
        self.assertEqual(item['Title'], 'N/A (Inaccessible)')


def kst(s):
    from datetime import datetime
    return datetime.fromisoformat(s + '+09:00')


class Rounds(unittest.TestCase):
    """빠진 작품만 다시 받는 라운드는 횟수가 아니라 시각으로 끝난다 — 다음 라운드가 자정 + 60분 전에 시작할 수 있는 동안 계속(사용자 2026-10-27)."""
    def reconcile(self, rnd, at, dry_run=False):
        store = {f'runs/{DATE}/e/expected.json': ['1', '2'],
                 f'runs/{DATE}/e/collected.json': {'items': [real('1')], 'errors': {}, 'raw_failed': 0, 'children_failed': 0}}
        with mock.patch.object(C, '_run_prefix', return_value=f'runs/{DATE}/e'), \
             mock.patch.object(C, '_get_json', side_effect=lambda k, d=None: store.get(k, d)), \
             mock.patch.object(C, '_put_json'), mock.patch.object(C, '_now', return_value=kst(at)), \
             mock.patch.object(C, '_dmap_rows', return_value=([], [{'id': '2', 'error': 'UnusableResponse: empty'}], 0, 0)):
            return C.reconcile_dmap({'execution_id': 'e', 'date': DATE, 'round': rnd, 'manifest': {}, 'dry_run': dry_run})

    def test_waits_grow_then_stay_at_ten_minutes(self):
        # 0 라운드(첫 받기 뒤)는 기대 목록을 S3 에서 읽어 여기서 빼고, 대기는 RETRY_WAITS[0] = 30초다.
        self.assertEqual(C.RETRY_WAITS[0], 30)
        self.assertEqual([self.reconcile(r, '2026-10-09T00:05:00')['wait_seconds'] for r in range(1, 6)], [120, 300, 600, 600, 600])

    def test_keeps_retrying_until_an_hour_after_midnight(self):
        # 장애가 길면 노벨피아가 살아날 때까지 기다린다 — 늦게 받는 값은 빠졌던 작품에만 생긴다.
        self.assertTrue(self.reconcile(4, '2026-10-09T00:40:00')['retry'])     # 10분 뒤 00:50 — 상한 안
        self.assertFalse(self.reconcile(4, '2026-10-09T00:51:00')['retry'])    # 10분 뒤 01:01 — 상한 밖

    def test_shadow_runs_keep_fixed_rounds(self):
        # 그림자 실행은 마감과 무관한 시각에 돈다 — 대기 목록 길이만큼만.
        self.assertTrue(self.reconcile(3, '2026-10-20T15:00:00', dry_run=True)['retry'])
        self.assertFalse(self.reconcile(4, '2026-10-20T15:00:00', dry_run=True)['retry'])


class RetryPace(unittest.TestCase):
    """다시 받기의 동시 수 — 빠진 작품이 거의 다 시간 예산에 밀려 시도도 못 한 것이면 첫 라운드 동시 수로(2026-12-11 자정: 2,201편을 동시 3으로 약 50분)."""
    def reconcile(self, failed, concurrency=20):
        ids = [str(i) for i in range(1, 21)]
        store = {f'runs/{DATE}/e/expected.json': ids,
                 f'runs/{DATE}/e/collected.json': {'items': [], 'errors': {}, 'raw_failed': 0, 'children_failed': 0}}
        with mock.patch.object(C, '_run_prefix', return_value=f'runs/{DATE}/e'), \
             mock.patch.object(C, '_get_json', side_effect=lambda k, d=None: store.get(k, d)), \
             mock.patch.object(C, '_put_json'), mock.patch.object(C, '_now', return_value=kst('2026-10-09T00:05:00')), \
             mock.patch.object(C, '_dmap_rows', return_value=([], failed, 0, 0)):
            return C.reconcile_dmap({'execution_id': 'e', 'date': DATE, 'round': 1, 'manifest': {}, 'concurrency': concurrency})

    def test_untried_for_budget_goes_at_first_round_pace(self):
        # 19편은 시도도 못 함, 1편만 실제 실패(5%) — 서버가 거부한 게 아니라 느린 것이다
        failed = [{'id': str(i), 'error': 'TimeBudget'} for i in range(1, 20)] + [{'id': '20', 'error': 'ReadTimeout: x'}]
        self.assertEqual((lambda o: (o['batch'], o['concurrency']))(self.reconcile(failed)), (10, 20))

    def test_real_failures_keep_the_slow_pace(self):
        # 실제 실패(빈 페이지 · 연결 오류 · 시도 뒤 예산 초과 · 묶음 통째 실패)가 10%를 넘으면 과부하일 수 있다 — 동시 3
        failed = [{'id': str(i), 'error': 'TimeBudget'} for i in range(1, 17)] + \
                 [{'id': '17', 'error': 'UnusableResponse: empty'}, {'id': '18', 'error': 'TimeBudget (after ReadTimeout: x)'}]
        self.assertEqual(self.reconcile(failed)['concurrency'], 3)   # 17 · 18 실패 + 19 · 20 묶음 실패 = 4/20

    def test_without_first_round_pace_stays_slow(self):
        # 상태 머신이 첫 라운드 동시 수를 넘기지 않으면(배포 순서가 어긋난 옛 판) 예전처럼 3
        failed = [{'id': str(i), 'error': 'TimeBudget'} for i in range(1, 21)]
        self.assertEqual(self.reconcile(failed, concurrency=None)['concurrency'], 3)


class Budget(unittest.TestCase):
    def test_unretried_for_budget_goes_back_to_reconcile(self):
        # 재시도 라운드에서 예산을 넘기면 placeholder 로 굳히지 않고 '받지 못함'으로 돌려 reconcile 이 다시 받게 한다.
        clock = iter([0, 0])   # 시작·첫 확인까지는 여유, 재시도 라운드에서 예산 초과
        with mock.patch.object(P.time, 'monotonic', side_effect=lambda: next(clock, 1000)):
            titles, out, sleep = BatchRetry.run_batch(BatchRetry(), {'1': [(holder('1', 'ParsingFailed: X'), False)]})
        self.assertEqual(titles, {})
        self.assertEqual([f['id'] for f in out['failed']], ['1'])
        self.assertTrue(out['failed'][0]['error'].startswith('TimeBudget'))


class Workers(unittest.TestCase):
    """묶음 안 동시 받기(R3, 2026-12-09) — 스레드 수가 달라도 결과 · 실패 · 원본의 순서와 내용이 같아야 한다."""

    def outcomes(self):
        bad, net = P.UnusableResponse('empty page'), requests.exceptions.ConnectionError('reset')
        return {'1': [(real('1'), True)],
                '2': [(holder('2', 'Inaccessible'), False), (real('2'), True)],
                '3': [net] * P.Config.MAX_INTERNAL_RETRIES,
                '4': [bad, bad, bad],
                '5': [({**real('5'), 'RetentionFetchError': ['parse']}, True), (real('5'), True)],
                '6': [net, (real('6'), True)],
                '7': [(holder('7', 'Inaccessible'), False)] * 3,
                '8': [(real('8'), True)]}

    def test_same_output_as_sequential(self):
        slow = lambda nid: threading.Event().wait(0.002 * (9 - int(nid)))   # 앞 번호가 늦게 끝나게 — 순서를 메인 스레드가 지키는지
        runs = []
        for w in (1, 4):
            t = BatchRetry()
            _, out, _ = t.run_batch(self.outcomes(), bi={'workers': w}, hook=slow)
            runs.append((out, [(k, at) for k, _, at in t.raw]))
        self.assertEqual(runs[0], runs[1])
        self.assertEqual([f['id'] for f in runs[1][0]['failed']], ['3', '4'])

    def test_inflight_capped_by_workers_and_round(self):
        def peak(bi):
            lock, now, top = threading.Lock(), [0], [0]
            def hook(nid):
                with lock:
                    now[0] += 1
                    top[0] = max(top[0], now[0])
                threading.Event().wait(0.01)
                with lock:
                    now[0] -= 1
            BatchRetry().run_batch({str(i): [(real(str(i)), True)] for i in range(1, 13)}, bi=bi, hook=hook)
            return top[0]
        self.assertTrue(2 <= peak({'workers': 4}) <= 4)
        self.assertEqual(peak({'workers': 4, 'round': 1}), 1)   # 다시 받는 라운드는 하나씩

    def test_session_and_table_per_thread(self):
        with mock.patch.object(P.boto3, 'resource', side_effect=lambda *a, **k: mock.MagicMock()):
            def grab():
                return P._session(), P._session(), P._history_table(), P._history_table()
            a = P._pool_map(lambda _: grab(), [0], 1)[0]
            b = P._pool_map(lambda _: grab(), [0], 1)[0]   # 호출마다 새 스레드 — 새 세션
        self.assertIs(a[0], a[1])
        self.assertIs(a[2], a[3])
        self.assertIsNot(a[0], b[0])
        self.assertIsNot(a[2], b[2])


class RawChunks(unittest.TestCase):
    def test_upload_split_by_chunk(self):
        raw = [(str(i), [], 'x') for i in range(120)]
        with mock.patch.object(P, '_upload_raw_batch', side_effect=[True, False, True]) as up:
            failed = P._upload_raw('e', raw, DATE, None)
        self.assertEqual([len(c.args[1]) for c in up.call_args_list], [50, 50, 20])
        self.assertEqual([c.kwargs['part'] for c in up.call_args_list], [0, 1, 2])
        self.assertEqual(failed, 50)

    def test_part_suffix_only_after_first(self):
        ctx = mock.Mock(aws_request_id='rid')
        with mock.patch.object(P.Config, 'RAW_BUCKET', 'b'), mock.patch.object(P.raw_store, 'build_json_payload', return_value=(b'{}', None)), \
             mock.patch.object(P.boto3, 'client') as cl:
            P._upload_raw_batch('e', [('1', [])], DATE, ctx)
            P._upload_raw_batch('e', [('1', [])], DATE, ctx, part=2)
        keys = [c.kwargs['Key'] for c in cl.return_value.put_object.call_args_list]
        self.assertEqual([k.rsplit('/', 1)[1] for k in keys], ['rid.jsonl.zst', 'rid-2.jsonl.zst'])


class Gate(unittest.TestCase):
    def consolidate(self, items, expected, gone=(), errors=None):
        store = {f'runs/{DATE}/e/expected.json': expected,
                 f'runs/{DATE}/e/collected.json': {'items': items, 'errors': errors or {}, 'raw_failed': 0, 'children_failed': 0},
                 'state/gone_ids.json': list(gone)}
        written = {}
        with mock.patch.object(C, '_run_prefix', return_value=f'runs/{DATE}/e'), \
             mock.patch.object(C, '_get_json', side_effect=lambda k, d=None: store.get(k, d)), \
             mock.patch.object(C, '_put_json', side_effect=lambda k, o: written.__setitem__(k, o)), \
             mock.patch.object(C.boto3, 'resource') as res, mock.patch.object(C, '_process_and_upload_data'):
            self.table = res.return_value.Table.return_value
            return C.handler_dmap({'execution_id': 'e', 'date': DATE}, None), written

    def test_late_note_goes_to_the_dates_item(self):
        # 늦게 받은 작품이 1% 이상이면 화면 안내를 날짜 목록 항목의 late 맵에 싣는다 — 새 특수 항목을 만들지 않는다(2026-12-11).
        ids = [str(i) for i in range(100)]
        items = [{**real(k), 'CrawledAt': '2026-10-08T15:05:00+00:00'} for k in ids[:97]] + \
                [{**real(k), 'CrawledAt': '2026-10-08T15:41:00+00:00'} for k in ids[97:]]
        errors = {'97': [{'round': 0, 'error': 'TimeBudget'}], '98': [{'round': 0, 'error': 'ReadTimeout: x'}],
                  '99': [{'round': 0, 'error': 'batch_failed'}]}
        out, written = self.consolidate(items, ids, errors=errors)
        last = self.table.update_item.call_args_list[-1].kwargs
        self.assertEqual((last['UpdateExpression'], last['ExpressionAttributeNames'], last['ExpressionAttributeValues']),
                         ('SET late.#d = :n', {'#d': DATE}, {':n': {'cause': 'novelpia', 'count': 3}}))
        self.assertEqual(written[f'failures/{DATE}.json']['late_note'], {'cause': 'novelpia', 'count': 3})
        self.assertTrue(any('다음 날 안내' in l for l in out['notice']['lines']))

    def test_reprocess_leaves_the_midnight_note(self):
        # 원본 재계산은 작품별 오류가 없어 원인을 가릴 수 없다 — 자정 수집이 남긴 안내를 그대로 둔다(리뷰 #37)
        ids = [str(i) for i in range(100)]
        items = [{**real(k), 'CrawledAt': '2026-10-08T15:41:00+00:00'} for k in ids]
        store = {f'runs/{DATE}/e/expected.json': ids,
                 f'runs/{DATE}/e/collected.json': {'items': items, 'errors': {}, 'raw_failed': 0, 'children_failed': 0}}
        with mock.patch.object(C, '_run_prefix', return_value=f'runs/{DATE}/e'), \
             mock.patch.object(C, '_get_json', side_effect=lambda k, d=None: store.get(k, d)), \
             mock.patch.object(C, '_put_json'), mock.patch.object(C, '_rows_for_date', return_value={}), \
             mock.patch.object(C.boto3, 'resource') as res, mock.patch.object(C, '_process_and_upload_data'):
            C.handler_dmap({'execution_id': 'e', 'date': DATE, 'reprocess': True}, None)
        res.return_value.Table.return_value.update_item.assert_not_called()

    def test_on_time_day_clears_a_stale_note(self):
        # 다시 적재해 늦은 작품이 기준 밑이면 예전 안내를 지운다
        ids = [str(i) for i in range(100)]
        self.consolidate([{**real(k), 'CrawledAt': '2026-10-08T15:05:00+00:00'} for k in ids], ids)
        self.assertEqual(self.table.update_item.call_args_list[-1].kwargs['UpdateExpression'], 'REMOVE late.#d')


    def test_unreadable_pages_count_toward_the_limit(self):
        # 예전엔 FetchFailed 만 세서, 셀렉터가 깨져 전부 ParsingFailed 인 날이 그대로 적재됐다.
        ids = [str(i) for i in range(100)]
        items = [real(k) for k in ids[:97]] + [holder(k, 'ParsingFailed: AttributeError') for k in ids[97:]]
        with self.assertRaises(C.TooManyMissing):
            self.consolidate(items, ids)
        out, _ = self.consolidate([real(k) for k in ids[:98]] + [holder(k, 'ParsingFailed: X') for k in ids[98:]], ids)
        self.assertTrue(out['degraded'])           # 2편 = 2% — 쓰되 알린다

    def test_works_without_contest_badge_stay_out_of_gone(self):
        # 본선 발표(2026-11-12) 뒤 공모전 배지는 본선 50편에만 남는다. 배지 없는 작품을 gone_ids 에 넣으면 '새 경고창' 기준선이
        # 5천여 편이 되어, 모든 쪽에 경고창이 뜨는 장애에도 새 경고창 상한이 걸리지 않는다.
        badge = lambda *cls: [{'class': list(c), 'text': 'x'} for c in cls]
        ids = [str(i) for i in range(100)]
        items = [{**real(k), 'Badges': badge(('b_contest2',))} for k in ids[:98]] + \
                [{**real('98'), 'Badges': badge(('b_free',))}, holder('99', 'Inaccessible')]
        _, written = self.consolidate(items, ids)
        self.assertEqual(written['state/gone_ids.json'], ['99'])

    def test_parsing_failed_placeholder_is_gone_too(self):
        # '지금 보이지 않는 참가작'은 경고창과 파싱 실패 자리표시 둘 다다(받지 못한 FetchFailed 만 뺀다).
        ids = [str(i) for i in range(100)]
        items = [real(k) for k in ids[:98]] + [holder('98', 'ParsingFailed: X'), holder('99', 'Inaccessible')]
        _, written = self.consolidate(items, ids)
        self.assertEqual(written['state/gone_ids.json'], ['98', '99'])

    def test_ledger_counts_values_taken_after_half_past_midnight(self):
        # 늦게 받은 값을 화면에 밝힐지는 운영하며 빈도를 보고 정한다(사용자 2026-10-27) — 장부에 남긴다.
        ids = [str(i) for i in range(100)]
        items = [{**real(k), 'CrawledAt': '2026-10-08T15:05:00+00:00'} for k in ids[:99]] + [{**real('99'), 'CrawledAt': '2026-10-08T15:41:00+00:00'}]
        out, written = self.consolidate(items, ids)
        self.assertEqual(written[f'failures/{DATE}.json']['late_items'], ['99'])
        # 알림에도 싣는다(2026-12-11 — 장부에만 있어 늦게 받은 2,000여 편이 카드에 보이지 않았다)
        self.assertEqual(out['notice']['level'], 'warn')
        self.assertTrue(any('30분 뒤에 받은 작품 **1편**' in l for l in out['notice']['lines']))

    def test_history_items_carry_day_episode_counts(self):
        # 연재 기록 단계는 이 목록을 읽는다 — 그날 행의 회차 수(받지 못한 작품은 자리표시 -1)를 같이 넘겨 테이블을 다시 읽지 않는다.
        ids = [str(i) for i in range(100)]
        items = [{**real(k), 'Eps': 3} for k in ids[:98]] + [{**real('98'), 'Eps': 0}]
        _, written = self.consolidate(items, ids)
        got = {x['id']: x['eps'] for x in written[f'runs/{DATE}/e/history-items.json']}
        self.assertEqual(set(got), set(ids))
        self.assertEqual((got['0'], got['98'], got['99']), (3, 0, -1))

    def test_old_inaccessible_is_not_new(self):
        ids = [str(i) for i in range(2000)]
        items = [real(k) for k in ids[:400]] + [holder(k, 'Inaccessible') for k in ids[400:]]
        out, written = self.consolidate(items, ids, gone=ids[400:])
        self.assertEqual(written[f'failures/{DATE}.json']['new_inaccessible'], [])
        with self.assertRaises(C.TooManyMissing):
            self.consolidate(items, ids)            # 1,600편이 하루 사이 경고창 — 장애

    def test_finalist_announcement_deletions_are_written(self):
        # 본선 발표(2026-11-12) 뒤 탈락작이 하루 292편까지 내려갔다(2025 최대 237). 500편 상한이면 실제 삭제 몰림에도
        # 그날을 쓰지 못하고, reprocess 도 어제 gone_ids 와 견줘 같이 실패한다 — 1,000편까지는 쓰고 알린다.
        ids = [str(i) for i in range(5000)]
        items = [real(k) for k in ids[:4400]] + [holder(k, 'Inaccessible') for k in ids[4400:]]
        out, written = self.consolidate(items, ids)
        self.assertTrue(written[f'failures/{DATE}.json']['written'])
        self.assertEqual(len(written[f'failures/{DATE}.json']['new_inaccessible']), 600)
        self.assertTrue(out['degraded'])           # 50편 초과 — 쓰되 알린다


if __name__ == '__main__':
    unittest.main()


class LateNote(unittest.TestCase):
    """화면 안내의 기준(1%)과 원인(노벨피아 서버 · 수집 시스템, 다수결)."""
    def note(self, late, errors=None, prev=(), expected=1000):
        return C._late_note({'late_items': late, 'expected': expected, 'previous_errors': list(prev)}, errors or {})

    def test_below_one_percent_is_quiet(self):
        self.assertIsNone(self.note([str(i) for i in range(9)]))
        self.assertEqual(self.note([str(i) for i in range(10)], {str(i): [{'error': 'TimeBudget'}] for i in range(10)})['count'], 10)

    def test_cause_is_the_majority_of_first_errors(self):
        late = [str(i) for i in range(10)]
        mostly_ours = {k: [{'error': 'batch_failed'}] for k in late[:6]} | {k: [{'error': 'UnusableResponse: empty'}] for k in late[6:]}
        self.assertEqual(self.note(late, mostly_ours)['cause'], 'system')
        # 자동 재실행이면 작품별 오류가 없다 — 첫 시도의 오류로 본다
        self.assertEqual(self.note(late, prev=['States.TaskFailed: ReadTimeout ...'])['cause'], 'novelpia')
        self.assertEqual(self.note(late, prev=['Lambda.Unknown: out of memory'])['cause'], 'system')
