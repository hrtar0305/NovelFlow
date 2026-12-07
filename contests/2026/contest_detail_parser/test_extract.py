"""추출 규칙(데일리 크롤러 규칙의 사본) — `cd contests/2026/contest_detail_parser && python -m unittest test_extract`.
extract.py 는 파일째 사본이 아니라 함수를 옮겨 쓴 것이라 scripts/check_copies.sh 가 보지 못한다 — 규칙은 여기서 직접 본다.
잔류율 픽스처는 crawler/test_page_retry.py 의 CollectDetail 과 같은 입력·같은 기대값이다(같은 규칙이어야 한다)."""
import json, os, sys, unittest
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
os.environ.setdefault('DYNAMODB_TABLE_NAME', 't')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bs4 import BeautifulSoup
import extract as E
import parser as P


def soup(html):
    return BeautifulSoup(html, 'html.parser')


def detail(badges='', extra=''):
    return ('<html><div class="epnew-novel-title">제목</div><a class="writer-name" href="/user/42">작가</a>'
            '<div class="counter-line-a"><span>1,000</span><span>10</span></div>'
            '<div class="info-count2"><span class="gray-txt">5</span><span class="gray-txt">6</span><span class="gray-txt">35회차</span></div>'
            f'<div class="synopsis-story">소개</div><p class="in-badge">{badges}</p>{extra}</html>')


# 회차 목록의 회차 배지 — 상세의 등급 배지와 같은 class 를 쓴다
EPISODE_BADGE = '<div class="ep_style2"><span class="b_19">19</span><span class="b_free">무료</span></div>'
# 상세 페이지 <script> 안 템플릿 문자열 — 정규식으로 HTML 을 훑으면 일반작이 전부 성인작으로 잡혔다
SCRIPT_TEMPLATE = '<script>var t = \'<p class="in-badge"><span class="b_19">19</span></p>\';</script>'


class Badges(unittest.TestCase):
    def test_adult_is_rating_badge_only(self):
        # 성인작 = 등급 배지 `p.in-badge span.b_19` 만. 회차 배지·스크립트 안 문자열로 넓히면 일반작이 오판된다.
        adult = lambda html: P._parse_detail(html, '1', '2026-10-08', 'e', 'x')[0]['IsAdult']
        self.assertTrue(adult(detail('<span class="b_19">19</span>')))
        self.assertFalse(adult(detail('<span class="b_free">무료</span>', EPISODE_BADGE + SCRIPT_TEMPLATE)))

    def test_badge_spans_keep_every_span_inside_in_badge_only(self):
        html = detail('<span class="b_19">19</span><span class="s_inv" style="background-color: #ea4a4a;">연재중단</span>', EPISODE_BADGE)
        self.assertEqual(E.badge_spans(soup(html)), [{'class': ['b_19'], 'text': '19', 'color': None},
                                                     {'class': None, 'text': '연재중단', 'color': '#ea4a4a'}])
        self.assertIsNone(E.badge_spans(soup('<html></html>')))          # 배지 칸이 없으면 판정 불가(None)

    def test_serial_status_is_textual_badge_without_b_class(self):
        # 연재중단·연재지연은 class 가 s_inv 하나뿐이다 — `b_*` class 만 걷으면 사라진다. 아는 값으로 좁히지도 않는다.
        status = lambda badges: E.serial_status(E.badge_spans(soup(detail(badges))))
        self.assertEqual(status('<span class="b_19">19</span><span class="s_inv">연재지연</span>'), '연재지연')
        self.assertEqual(status('<span class="s_inv">처음 보는 상태</span>'), '처음 보는 상태')
        self.assertIsNone(status('<span class="b_free">무료</span><span class="s_inv"></span>'))   # 상태 배지 없음(정상 연재)
        self.assertIsNone(E.serial_status(None))
        item, ok = P._parse_detail(detail('<span class="s_inv">연재중단</span>'), '1', '2026-10-08', 'e', 'x')
        self.assertEqual((ok, item['SerialStatus']), (True, '연재중단'))


class InfoValue(unittest.TestCase):
    def test_reads_only_inside_novel_info(self):
        html = ('<span class="category-title">인생픽</span><span>3위</span>'          # 영역 밖(후원 순위 등) — 보지 않는다
                '<div class="epnew-novel-info"><span class="category-title">인생픽</span><span>9위</span>'
                '<span class="category-title">연재</span><span>월/화</span>'
                '<span class="category-title">빈칸</span><span> </span></div>')
        s = soup(html)
        self.assertEqual((E.info_value(s, '인생픽'), E.info_value(s, '연재')), ('9위', '월/화'))
        self.assertIsNone(E.info_value(s, '빈칸'))
        self.assertIsNone(E.info_value(s, '없는칸'))
        self.assertIsNone(E.info_value(soup(html.split('<div')[0]), '인생픽'))


def ep_rows(nums, date=lambda i: f'26.10.0{1 + i % 7}'):
    """crawler/test_page_retry.py 의 ep_list 와 같은 줄."""
    return ''.join(f'<div class="ep_style2"><span>EP.{i}</span><span class="episode_count_view novel_count_view_{i}">1</span>'
                   f'<b>{date(i)}</b></div>' for i in nums)


class ValidEpisodes(unittest.TestCase):
    def test_only_numbered_dated_episodes_with_view_span(self):
        html = (ep_rows([1], lambda i: '26.10.03')
                + '<div class="ep_style2"><span>BONUS</span><span class="episode_count_view novel_count_view_90">1</span><b>26.10.03</b></div>'
                + '<div class="ep_style2"><span>EP.2</span><span class="episode_count_view novel_count_view_2">1</span><b>3시간전</b></div>'
                + ep_rows([3], lambda i: '26.10.04')
                + '<div class="ep_style2"><span>EP.4</span><b>26.10.02</b></div>')
        self.assertEqual(E._valid_episodes(soup(html)), [('1', 1), ('3', 3)])
        # 공모전 하루 오프셋: 기록 날짜 D(26.10.04)에 올린 회차는 뺀다 — 자정 직후 모아 그날 23:59 회차까지 날짜로 보인다
        self.assertEqual(E._valid_episodes(soup(html), before='26.10.04'), [('1', 1)])


class _Resp:
    status_code = 200

    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        pass

    def json(self):
        return json.loads(self.text)


class _ListSession:
    """회차 목록(오래된 순·최신순, 첫 쪽에 다 있다)과 회차 조회수 응답. `views(ids)` → {번호: 조회수}."""
    def __init__(self, n, views, date=lambda i: f'26.10.0{1 + i % 7}'):
        self.n, self.views, self.date = n, views, date

    def post(self, url, data=None, **_kw):
        if url == E.EPISODE_LIST_URL:
            nums = range(1, self.n + 1) if data['sort'] == 'DOWN' else range(self.n, 0, -1)
            return _Resp(ep_rows(nums, self.date) if data['page'] == 0 else '')
        ids = [v.rsplit('_', 1)[1] for k, v in data if k == 'episode_arr[]']
        return _Resp(json.dumps({'list': [{'episode_no': k, 'count_view': f'{v:,}'} for k, v in self.views(ids).items()]}))


class Retention(unittest.TestCase):
    def fields(self, n, views=lambda ids: {int(i): 100 + int(i) for i in ids}):
        pages = []
        return E.retention_fields(_ListSession(n, views), '1', pages, lambda *a: None), pages

    def test_all_values_filled_like_the_crawler(self):
        item, pages = self.fields(35)
        self.assertEqual((item['FirstEpNum'], item['Ep30Num'], item['TargetLatestEpNum'], item['RecentBaseNum']), (1, 30, 35, 6))
        self.assertEqual(item['FirstEpView'], 101)
        self.assertNotIn('RetentionFetchError', item)
        self.assertEqual(pages[-1]['kind'], 'episode_view_counts')         # 조회수 응답도 원본으로 남긴다(원본 재계산용)

    def test_exactly_thirty_fills_ep30_and_under_thirty_leaves_none(self):
        item, _ = self.fields(30)
        self.assertEqual((item['Ep30Num'], item['Ep30View'], item['RecentBaseNum'], item['RecentBaseView']), (30, 130, 1, 101))
        item, _ = self.fields(29)
        # 30개 미만이면 -1(값 없음 → 화면 '-'). 최신화/1화 같은 대체 값으로 채우지 않는다.
        self.assertEqual((item['Ep30View'], item['Ep30Num'], item['RecentBaseView'], item['RecentBaseNum']), (-1, -1, -1, -1))
        self.assertEqual((item['FirstEpNum'], item['TargetLatestEpNum']), (1, 29))
        self.assertNotIn('RetentionFetchError', item)

    def test_missing_view_count_is_marked(self):
        item, _ = self.fields(35, views=lambda ids: {int(i): 1 for i in ids if i != '30'})
        self.assertEqual(item['RetentionFetchError'], ['views'])
        self.assertEqual((item['FirstEpView'], item['Ep30View']), (1, -1))

    def test_episode_uploaded_on_the_record_date_is_not_latest(self):
        # 31화를 기록 날짜(10-08)에 올렸다 — 최신화는 30화이고 최근 기준(30화 전)도 그만큼 당겨진다.
        date = lambda i: '26.10.08' if i == 31 else '26.10.01'
        item = E.retention_fields(_ListSession(31, lambda ids: {int(i): int(i) for i in ids}, date), '1', [], lambda *a: None,
                                  before='26.10.08')
        self.assertEqual((item['TargetLatestEpNum'], item['RecentBaseNum'], item['Ep30Num']), (30, 1, 30))


if __name__ == '__main__':
    unittest.main()
