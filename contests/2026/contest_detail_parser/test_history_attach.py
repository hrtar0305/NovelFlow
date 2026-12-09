import os, sys, unittest
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import parser as P

def row(eid, label, date_txt):
    return (f'<div class="ep_style2"><span>{label}</span><span class="episode_count_view novel_count_view_{eid}">1</span>'
            f'<b>{date_txt}</b></div>')

class Resp:
    def __init__(self, text): self.text, self.status_code = text, 200
    def raise_for_status(self): pass

class Session:
    def __init__(self, pages): self.pages, self.calls, self.headers = pages, [], {}
    def post(self, url, data=None, **kw):
        self.calls.append(data['page'])
        return Resp(self.pages[min(int(data['page']), len(self.pages) - 1)])

class Table:
    class Conflict(Exception): pass
    def __init__(self, item=None): self.item, self.puts = item, 0
    def get_item(self, Key, ConsistentRead=False): return {'Item': dict(self.item)} if self.item else {}
    def put_item(self, Item, **kw): self.item, self.puts = Item, self.puts + 1

class Marks:
    """확인 표지 테이블 흉내(R4)."""
    def __init__(self): self.items = {}
    def put_item(self, Item): self.items[Item['NovelId']] = Item

from types import SimpleNamespace
Table.meta = SimpleNamespace(client=SimpleNamespace(exceptions=SimpleNamespace(ConditionalCheckFailedException=Table.Conflict)))   # boto3 Table 처럼


class T(unittest.TestCase):
    def test_new_work_full_list_written_with_crawl_time(self):
        s, t = Session([row(2, 'EP.2', '26.10.04') + row(1, 'EP.1', '26.10.03')]), Table()
        pages = []
        r = P._attach_history(s, '455999', pages, '2026-10-04T15:01:00+00:00', write=True, execution_id='t', table=t, conflict=Table.Conflict)
        self.assertEqual(r, {'new': 2, 'gone': 0, 'pages': 1, 'complete': True, 'written': True})
        self.assertEqual(t.item['Episodes']['2'], ['2026-10-04', '2026-10-05T00:01:00+09:00', None])   # 처음 본 시각 = 상세 받은 시각(KST)
        self.assertEqual(len(pages), 1)            # 받은 목록 쪽은 원본 묶음에 들어간다

    def test_dry_run_does_not_write(self):
        s, t = Session([row(1, 'EP.1', '26.10.03')]), Table()
        r = P._attach_history(s, '455999', [], '2026-10-04T15:01:00+00:00', write=False, execution_id='t', table=t, conflict=Table.Conflict)
        self.assertEqual(r['new'], 1)
        self.assertEqual(t.puts, 0)

class NoEpisodes(unittest.TestCase):
    def test_zero_episode_work_without_record_is_not_fetched(self):
        # 상세의 회차 수가 0 이고 기록에도 회차가 없으면(첫 회차 전 — 하루 약 400편) 목록을 받지 않는다. 기록도 쓰지 않는다.
        s, t = Session(['']), Table({'NovelId': '455999', 'Episodes': {}, 'CheckedAt': '2026-10-04T00:05:00+09:00', 'Complete': True, 'Version': 1})
        r = P._attach_history(s, '455999', [], '2026-10-04T15:01:00+00:00', write=True, execution_id='t', table=t, conflict=Table.Conflict, eps=0)
        self.assertEqual((s.calls, t.puts, r['pages']), ([], 0, 0))

    def test_zero_episode_work_with_known_episodes_is_still_checked(self):
        # 회차를 다 지운 작품은 받아야 사라진 시각을 적는다.
        s, t = Session(['']), Table({'NovelId': '455999', 'Episodes': {'1': ['2026-10-02', None, None]}, 'CheckedAt': '2026-10-04T00:05:00+09:00', 'Complete': True, 'Version': 1})
        r = P._attach_history(s, '455999', [], '2026-10-04T15:01:00+00:00', write=True, execution_id='t', table=t, conflict=Table.Conflict, eps=0)
        self.assertEqual((s.calls, r['gone']), ([0], 1))


class HistoryPass(unittest.TestCase):
    """연재 기록은 자정 수집(작품 값)이 끝난 뒤 따로 돈다 — 값을 찍는 시각이 기록 요청만큼 퍼지지 않게(2026-10-06)."""

    def run_batch(self, eps, dry_run=False, tables=None, workers=1):
        sess = Session([row(2, 'EP.2', '26.10.04') + row(1, 'EP.1', '26.10.03')])
        tables = tables if tables is not None else {}
        orig = (P.requests.Session, P._history_table, P._upload_raw_batch, P._checks_table)
        P.requests.Session = lambda: sess
        P._history_table = lambda: tables.setdefault('t', Table())
        P._checks_table = lambda: tables.setdefault('marks', Marks())
        uploads = []
        P._upload_raw_batch = lambda *a, **k: uploads.append((a, k)) or True
        items = [{'id': k, 'eps': v} for k, v in eps.items()]   # 적재 단계가 쓴 history-items.json 꼴
        try:
            out = P.history_dmap_batch({'Items': items, 'BatchInput': {'execution_id': 't', 'date': '2026-10-04', 'history': True,
                                                                     'dry_run': dry_run, 'raw': True, 'workers': workers}}, None)
        finally:
            P.requests.Session, P._history_table, P._upload_raw_batch, P._checks_table = orig
        return out, sess, tables, uploads

    def test_writes_history_and_skips_zero_episode_works(self):
        out, sess, tables, uploads = self.run_batch({'455998': 0, '455999': 2})   # 가짜 테이블은 키를 가리지 않아 0편 작품을 먼저
        self.assertEqual(out['history']['new'], 2)
        self.assertEqual(out['history']['skipped'], 1)
        self.assertEqual(len(sess.calls), 1)                 # 회차 0 작품은 목록을 받지 않는다
        self.assertEqual(sorted(tables['t'].item['Episodes']), ['1', '2'])
        self.assertEqual(len(uploads), 1)                    # 받은 목록 쪽은 묶음 하나로 원본에 남긴다(재계산 접두어 밖)
        self.assertTrue(uploads[0][1]['prefix'].startswith('episode-history/'))

    def test_bare_ids_are_all_fetched(self):
        # 번호만 온 목록(회차 수 없음)이면 건너뛰지 못하고 전부 받는다 — 0편일지도 모르는 작품을 빠뜨리지 않는다.
        sess = Session([row(1, 'EP.1', '26.10.03')])
        orig = (P.requests.Session, P._history_table, P._upload_raw_batch, P._checks_table)
        P.requests.Session, P._history_table, P._upload_raw_batch, P._checks_table = (lambda: sess), (lambda: Table()), (lambda *a, **k: True), Marks
        try:
            out = P.history_dmap_batch({'Items': ['455998'], 'BatchInput': {'execution_id': 't', 'date': '2026-10-04', 'history': True}}, None)
        finally:
            P.requests.Session, P._history_table, P._upload_raw_batch, P._checks_table = orig
        self.assertEqual((len(sess.calls), out['history']['skipped']), (1, 0))

    def test_workers_same_totals(self):
        # 묶음 안 동시 받기(R3, 2026-12-09) — 스레드 수가 달라도 셈과 원본 묶음이 같다.
        class Keyed(Table):   # 작품마다 따로 — 공유 가짜 테이블이면 스레드 순서에 따라 셈이 달라진다
            def __init__(self): super().__init__(); self.rows = {}
            def get_item(self, Key, ConsistentRead=False): return {'Item': dict(self.rows[Key['NovelId']])} if Key['NovelId'] in self.rows else {}
            def put_item(self, Item, **kw): self.rows[Item['NovelId']], self.puts = Item, self.puts + 1
        eps = {'455996': 2, '455997': 0, '455998': 2, '455999': 2}
        one, four = (self.run_batch(eps, tables={'t': Keyed()}, workers=w) for w in (1, 4))
        self.assertEqual(one[0]['history']['new'], 6)
        self.assertEqual(one[0], four[0])
        self.assertEqual([u[0][1] for u in one[3]], [u[0][1] for u in four[3]])
        self.assertEqual(one[3][0][1]['prefix'], four[3][0][1]['prefix'])

    def test_dry_run_writes_nothing(self):
        out, sess, tables, uploads = self.run_batch({'455999': 2}, dry_run=True)
        self.assertEqual(out['history']['new'], 2)
        self.assertEqual((tables['t'].puts, uploads, tables['marks'].items), (0, [], {}))

    def test_second_night_writes_mark_not_record(self):
        # 같은 목록을 다시 보면 기록은 그대로, 확인 표지만(R4, DECISIONS 2026-12-09).
        tables = {}
        first, *_ = self.run_batch({'455999': 2}, tables=tables)
        second, *_ = self.run_batch({'455999': 2}, tables=tables)
        self.assertEqual((first['history']['written'], first['history']['unchanged']), (1, 0))
        self.assertEqual((second['history']['written'], second['history']['unchanged']), (0, 1))
        self.assertEqual(tables['t'].puts, 1)
        self.assertIn('455999', tables['marks'].items)


if __name__ == '__main__':
    unittest.main()
