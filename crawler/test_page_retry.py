"""쓸 수 없는 페이지를 같은 호출 안에서 다시 받는지 — `cd crawler && python -m unittest test_page_retry`."""
import json, os, sys, unittest
from unittest import mock
os.environ.setdefault('SQS_QUEUE_URL', 'https://example.invalid/q')
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
os.environ.setdefault('RAW_HTML_BUCKET', 'raw-bucket')   # app 의 Config 는 import 때 굳는다 — 다른 테스트와 같은 값
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import app

EVENT = {'execution_id': 't', 'auth_cookies_version': '1', 'novel': {'id': '330363', 'ranking': 97, 'score': 1, 'date': '2026-10-08'}}
GOOD = {'ID': '330363', 'Title': '부캐 키우는 황태자님', 'Date': '2026-10-08', 'Ranking': 97}


def run(*outcomes, lists=()):
    """_collect_detail 이 차례로 내놓을 결과(예외 또는 항목). 시도마다 상세 한 쪽을 쌓고, 항목을 낸 시도는 그 뒤에
    회차 목록 쪽(`lists` 의 html)도 쌓는다 — 실제 `_collect_detail` 처럼 잔류율 목록이 상세 뒤에 붙는다."""
    seq = iter(outcomes)

    def collect(session, novel_info, raw_pages, execution_id):
        raw_pages.append({'kind': 'detail', 'html': '<html>'})
        o = next(seq)
        if isinstance(o, Exception):
            raise o
        raw_pages.extend({'kind': 'episode_list', 'html': h} for h in lists)
        return dict(o), None

    sqs = mock.Mock()
    with mock.patch.object(app, '_collect_detail', side_effect=collect), \
         mock.patch.object(app, '_load_auth_cookies', return_value=[]), \
         mock.patch.object(app, '_update_history', return_value={}), \
         mock.patch.object(app.time, 'sleep') as sleep, \
         mock.patch.object(app.boto3, 'client', return_value=sqs), \
         mock.patch.object(app.raw_store, 'build_message_payload', side_effect=lambda nid, d, pages, meta: (pages, {})):
        out = app.parse_novel_details(dict(EVENT), None)
    sent = json.loads(sqs.send_message.call_args.kwargs['MessageBody'])
    return out, sent, sleep


class PageRetry(unittest.TestCase):
    def test_truncated_page_recovers_on_retry(self):
        # 2026-10-08 330363: 200 인데 31KB 에서 잘린 쪽 — 필수 요소가 없어 ValueError. 다시 받으면 멀쩡했다.
        out, sent, sleep = run(ValueError('Missing required detail selectors: TITLE'), GOOD)
        self.assertEqual(out['status'], 'SUCCESS')
        self.assertEqual(sent['Title'], GOOD['Title'])
        self.assertEqual([p['kind'] for p in sent[app.raw_store.RAW_FIELD]], ['detail_failed', 'detail'])
        sleep.assert_called_once_with(2)

    def test_third_attempt_still_recovers(self):
        # 같은 호출 안에서 세 번까지 받는다(2·5초 쉬고) — 두 번 잘려도 세 번째가 멀쩡하면 산 값이다.
        out, sent, sleep = run(ValueError('cut'), ValueError('cut'), GOOD)
        self.assertEqual(out['status'], 'SUCCESS')
        self.assertEqual([c.args for c in sleep.call_args_list], [(2,), (5,)])
        self.assertEqual([p['kind'] for p in sent[app.raw_store.RAW_FIELD]], ['detail_failed', 'detail_failed', 'detail'])

    def test_no_novel_page_to_the_end_is_a_fetch_failure(self):
        # 2026-10-25 노벨피아 장애: 200 에 본문 0바이트. 세 번 다 그렇면 placeholder 로 굳히지 않고 받기 실패로 올려
        # Step Functions 가 5·10·20·40·80초 뒤 다시 받게 한다(상태 코드와 무관 — 사용자 결정 2026-10-26).
        # 실제 _collect_detail 이 던지는 NotNovelPage 로 — 가짜 예외를 넣으면 _collect_detail 이 그 예외를 안 던져도 통과한다.
        session = mock.Mock(get=mock.Mock(return_value=Resp('')))
        with mock.patch.object(app.requests, 'Session', return_value=session), \
             mock.patch.object(app, '_load_auth_cookies', return_value=[]), \
             mock.patch.object(app.time, 'sleep') as sleep:
            with self.assertRaises(app.UnusableResponse):
                app.parse_novel_details(dict(EVENT), None)
        self.assertEqual(session.get.call_count, 3)
        self.assertEqual([c.args for c in sleep.call_args_list], [(2,), (5,)])

    def test_empty_body_is_not_a_novel_page(self):
        resp = mock.Mock(status_code=200, text='')
        session = mock.Mock(get=mock.Mock(return_value=resp))
        with self.assertRaises(app.NotNovelPage):
            app._collect_detail(session, EVENT['novel'], [], 't')

    def test_placeholder_only_after_all_attempts_keeps_reason(self):
        out, sent, sleep = run(*[app.PageUnusable('Inaccessible')] * app.PAGE_ATTEMPTS)
        self.assertEqual(out['status'], 'PLACEHOLDER_CREATED')
        self.assertEqual(sent['Title'], 'N/A (Inaccessible)')
        self.assertEqual(sleep.call_count, app.PAGE_ATTEMPTS - 1)

    def test_missing_retention_is_retried_once_without_refetching_detail(self):
        partial = {**GOOD, 'RetentionFetchError': ['views'], 'FirstEpView': 7}
        cases = ((['views'], ['views'], -1, ['<html>', 'second']), (None, None, -1, ['<html>', 'second']),
                 (['views', 'recent'], ['views'], 7, ['<html>', 'first']))
        for again, expect, first_view, raw in cases:
            def retention(session, nid, item, raw_pages, eid, again=again):
                raw_pages.append({'kind': 'episode_list', 'html': 'second'})
                if again:
                    item['RetentionFetchError'] = again
            with mock.patch.object(app, '_collect_retention', side_effect=retention) as r:
                out, sent, _ = run(partial, lists=['first'])        # 상세는 한 번만 받았다(run 의 결과가 하나뿐)
            self.assertEqual(out['status'], 'SUCCESS')              # 행은 살린다 — 빠진 값만 표시
            self.assertEqual(sent.get('RetentionFetchError'), expect)
            self.assertEqual(r.call_count, 1)
            self.assertEqual(sent['FirstEpView'], first_view)       # 더 많이 빠진 재시도는 첫 결과로 되돌린다
            # 회차 목록은 한 벌만(SQS 256KB) — 다시 받은 목록, 더 나쁜 재시도면 첫 시도 목록으로 되돌린다
            self.assertEqual([p['html'] for p in sent[app.raw_store.RAW_FIELD]], raw)

DETAIL = ('<html><div class="epnew-novel-title">제목</div><a class="writer-name" href="/user/42">작가</a>'
          '<div class="counter-line-a"><span>1,000</span><span>10</span></div>'
          '<div class="info-count2"><span class="gray-txt">5</span><span class="gray-txt">6</span><span class="gray-txt">35회차</span></div>'
          '<div class="synopsis-story">소개</div></html>')


def ep_list(ids):
    return ''.join(f'<div class="ep_style2"><span>EP.{i}</span><span class="episode_count_view novel_count_view_{i}">1</span>'
                   f'<b>26.10.0{1 + i % 7}</b></div>' for i in ids)


class Resp:
    status_code = 200

    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        pass


class DetailSession:
    def get(self, url, timeout=None):
        return Resp(DETAIL)


class CollectDetail(unittest.TestCase):
    """_collect_detail·_collect_retention 을 실제 셀렉터로 — 통째로 mock 하면 들여쓰기 실수가 숨는다(리뷰 2026-10-08)."""

    def collect(self, views, n=35):
        lists = lambda s, nid, sort, page=0, pages=None: ep_list(range(1, n + 1) if sort == 'DOWN' else range(n, 0, -1)) if page == 0 else ''
        with mock.patch.object(app, '_get_episode_list_html', side_effect=lists), \
             mock.patch.object(app, '_get_episode_view_counts', side_effect=lambda s, nid, ids, e: views(ids)):
            item, _ = app._collect_detail(DetailSession(), EVENT['novel'], [], 't')
        return item

    def test_all_retention_values_filled(self):
        item = self.collect(lambda ids: {int(i): 100 + int(i) for i in ids})
        self.assertEqual((item['FirstEpNum'], item['Ep30Num'], item['TargetLatestEpNum'], item['RecentBaseNum']), (1, 30, 35, 6))
        self.assertEqual(item['FirstEpView'], 101)
        self.assertNotIn('RetentionFetchError', item)

    def test_missing_view_count_is_marked(self):
        item = self.collect(lambda ids: {int(i): 1 for i in ids if i != '30'})
        self.assertEqual(item['RetentionFetchError'], ['views'])
        self.assertEqual(item['FirstEpView'], 1)          # 받은 값은 그대로 채운다

    def test_exactly_thirty_valid_episodes_fill_ep30(self):
        # 30화 기준은 유효 회차 30개 '이상'이다 — 정확히 30개면 30화·최근 기준 값이 있다.
        item = self.collect(lambda ids: {int(i): 100 + int(i) for i in ids}, n=30)
        self.assertEqual((item['Ep30Num'], item['Ep30View'], item['RecentBaseNum'], item['RecentBaseView']), (30, 130, 1, 101))

    def test_under_thirty_valid_episodes_leave_ep30_empty(self):
        # 30개 미만이면 30화·최근 기준은 -1(계산 안 함 → 화면 '-'). 최신화/1화 같은 대체 값으로 채우지 않는다(CLAUDE.md).
        item = self.collect(lambda ids: {int(i): 100 + int(i) for i in ids}, n=29)
        self.assertEqual((item['Ep30View'], item['Ep30Num'], item['RecentBaseView'], item['RecentBaseNum']), (-1, -1, -1, -1))
        self.assertEqual((item['FirstEpNum'], item['TargetLatestEpNum']), (1, 29))
        self.assertNotIn('RetentionFetchError', item)     # 못 받은 값이 아니라 정의상 없는 값
