import contextlib, io, json, os, sys, tempfile, unittest
from decimal import Decimal
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e_shape as E

SECRET = 'SECRET-VALUE'
ACCT = '123456789012'


class FakeS3:
    def list_objects_v2(self, Bucket, Prefix, MaxKeys):
        return {'KeyCount': 1}

    def get_object(self, Bucket, Key):
        line = json.dumps({'ID': SECRET, 'Title': SECRET, 'Tags': [SECRET], 'View': 3})
        return {'Body': io.BytesIO(f'{line}\n{line}\n'.encode())}


class FakeTable:
    def __init__(self, name):
        self.name = name

    def query(self, **kw):
        return {'Items': [{'ID': SECRET, 'Date': SECRET, 'Ranking': Decimal(1), 'AuthorID': SECRET,
                           'TagCounts': {SECRET: Decimal(2), 'TS': Decimal(1)}}]}

    def get_item(self, Key):
        return {'Item': {'ID': SECRET, 'Date': Key['Date'], 'dates': [Key['Date'], SECRET], 'ExecutionArn': f'arn:{ACCT}:{SECRET}'}}


class FakeDdb:
    def Table(self, name):
        return FakeTable(name)

    def batch_get_item(self, RequestItems):
        (name, req), = RequestItems.items()
        return {'Responses': {name: [{'CheckedAt': '2999-01-01T00:00:00+09:00'} for _ in req['Keys']]}}


class FakeLambda:
    def invoke(self, FunctionName, Payload):
        body = [{'ID': SECRET, 'Ranking': 1, 'AuthorID': SECRET, 'View': 9, 'Title': SECRET}]
        return {'Payload': io.BytesIO(json.dumps({'statusCode': 200, 'body': json.dumps(body)}).encode())}


class Aws:
    acct = ACCT
    s3 = FakeS3()
    ddb = FakeDdb()
    lam = FakeLambda()


class T(unittest.TestCase):
    def test_old_targets_keep_old_names(self):
        # 옛 대상은 전환 전까지 옛 이름이어야 한다(접두 치환 실수로 리허설 사본을 읽으면 비교가 거짓 통과한다).
        self.assertFalse([v for v in E.TARGETS['old'].values() if 'readerboard' in v])
        self.assertEqual(E.TARGETS['mixed'], {**E.TARGETS['old'], 'web_api': E.TARGETS['new']['web_api']})

    def test_shape_of_nested_json(self):
        self.assertEqual(E.shape_of({'a': 1, 'b': [{'c': 'x'}]}),
                         {'$': ['dict'], '$.a': ['number'], '$.b': ['list'], '$.b[]': ['dict'], '$.b[].c': ['str']})

    def test_shape_merges_types_across_items(self):
        s = E.shape_of({'a': 1, 'n': None}, {'a': 'x', 'b': True})
        self.assertEqual(s['$.a'], ['number', 'str'])
        self.assertEqual(s['$.n'], ['null'])
        self.assertEqual(s['$.b'], ['bool'])

    def test_map_with_data_keys_is_folded(self):
        # 태그 이름 · 회차 번호 · 날짜가 키인 dict 는 키(값)를 남기지 않고 `.*` 로 접는다 — 날마다 키가 달라도 모양이 같다.
        s = E.shape_of({'TagCounts': {'판타지': Decimal(3), 'TS': 1}}, {'TagCounts': {'로맨스': 2}}, {'Episodes': {'6136739': ['x']}})
        self.assertEqual(s['$.TagCounts.*'], ['number'])
        self.assertEqual(s['$.Episodes.*[]'], ['str'])
        self.assertFalse([p for p in s if '판타지' in p or 'TS' in p or '6136739' in p])

    def test_compare_reports_missing_extra_and_type_change(self):
        base = {'target': 'old', 'daily': {'table': {'items': 500, 'shape': {'$.a': ['number'], '$.b': ['str']}}}}
        cur = {'target': 'new', 'daily': {'table': {'items': 500, 'shape': {'$.a': ['str'], '$.c': ['str']}}}}
        out = '\n'.join(E.compare(base, cur))
        self.assertIn('빠짐: daily > table > shape > $.b', out)
        self.assertIn('새로 생김: daily > table > shape > $.c', out)
        self.assertIn("바뀜: daily > table > shape > $.a: ['number'] → ['str']", out)
        self.assertNotIn('target', out)   # 대상 이름 · 날짜는 비교하지 않는다

    def test_compare_past_date_hash_mismatch_fails(self):
        base = {'web': {'/api/ranks/novels/{d}': {'status': 200, 'sha256': 'a' * 64}}}
        cur = {'web': {'/api/ranks/novels/{d}': {'status': 200, 'sha256': 'b' * 64}}}
        self.assertTrue(any('sha256' in line for line in E.compare(base, cur)))
        with tempfile.TemporaryDirectory() as d:
            paths = []
            for i, obj in enumerate((base, cur, base)):
                paths.append(os.path.join(d, f'{i}.json'))
                with open(paths[-1], 'w') as f:
                    json.dump(obj, f)
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(E.main(['compare', paths[0], paths[1]]), 1)
                self.assertEqual(E.main(['compare', paths[0], paths[2]]), 0)

    def test_body_hash_ignores_record_order_not_scalar_order(self):
        a, b = [{'ID': '1', 'v': 1}, {'ID': '2', 'v': 2}], [{'v': 2, 'ID': '2'}, {'ID': '1', 'v': 1}]
        self.assertEqual(E.body_hash(a), E.body_hash(b))
        self.assertNotEqual(E.body_hash({'s': [1, 2]}), E.body_hash({'s': [2, 1]}))

    def test_snapshot_never_contains_values(self):
        snap = E.snapshot('old', '2026-12-08', '2026-12-07', aws=Aws())
        text = json.dumps(snap, ensure_ascii=False)
        self.assertNotIn(SECRET, text)
        self.assertNotIn(ACCT, text)
        self.assertIn('<acct>', snap['resources']['raw_bucket'])
        self.assertEqual(snap['daily']['jsonl']['lines'], 2)
        self.assertTrue(snap['daily']['episode_history_updated'])
        self.assertEqual(snap['web']['/api/ranks/novels/{d}']['status'], 200)
        self.assertIn('sha256', snap['web']['/api/ranks/novels/{d}'])
        self.assertNotIn('sha256', snap['web']['/api/dates'])

    def test_missing_date_list_exits_with_hint(self):
        class NoDates(FakeTable):
            def get_item(self, Key):
                return {}

        class Empty(Aws):
            class ddb(FakeDdb):
                def Table(self, name):
                    return NoDates(name)
            ddb = ddb()
        with self.assertRaises(SystemExit) as e:
            E.snapshot('new', aws=Empty())
        self.assertIn('--daily-date', str(e.exception))


if __name__ == '__main__':
    unittest.main()
