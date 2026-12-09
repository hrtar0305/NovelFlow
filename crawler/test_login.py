"""requests 로그인 · 성인 모드 — `cd crawler && python -m unittest test_login`. 네트워크 없이 가짜 세션으로 본다."""
import os, sys, unittest
from unittest import mock
os.environ.setdefault('SQS_QUEUE_URL', 'https://example.invalid/q')
os.environ.setdefault('AWS_DEFAULT_REGION', 'ap-northeast-2')
os.environ.setdefault('RAW_HTML_BUCKET', 'raw-bucket')   # app 의 Config 는 import 때 굳는다 — 다른 테스트와 같은 값
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import requests
import app

HOME = ('<form action="/proc/login" id="login_box" method="post"><input type="hidden" name="redirectrurl" value="">'
        '<input type="email" name="email"><input type="password" name="wd"></form>')
LOGIN = 'https://novelpia.com/proc/login'
MYBOOK = 'https://novelpia.com/mybook'
ADT = 'https://novelpia.com/proc/member_adt_mode'


def page(alt):
    return f'<div id="pc-sidemenu"><img class="switch-adult" alt="{alt}"></div>'


class Resp:
    def __init__(self, text, status=200):
        self.text, self.status_code = text, status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))


class FakeSession:
    """URL 마다 준비한 응답을 차례로 돌려준다(마지막 것은 되풀이). 호출은 `calls` 에 남는다."""
    def __init__(self, routes):
        self.routes = {k: list(v) for k, v in routes.items()}
        self.calls, self.headers, self.cookies = [], {}, requests.cookies.RequestsCookieJar()

    def _next(self, url):
        q = self.routes[url]
        return Resp(q.pop(0) if len(q) > 1 else q[0])

    def get(self, url, **kw):
        self.calls.append(('GET', url, kw))
        return self._next(url)

    def post(self, url, data=None, headers=None, **kw):
        self.calls.append(('POST', url, {'data': data, 'headers': headers}))
        return self._next(url)

    def posts(self, url):
        return [c[2] for c in self.calls if c[0] == 'POST' and c[1] == url]


class LoginTest(unittest.TestCase):
    def test_login_posts_form_fields(self):
        s = FakeSession({'https://novelpia.com/': [HOME], LOGIN: [''], MYBOOK: [page('성인')]})
        self.assertIs(app._login_session('u', 'p', 't', session=s), s)
        [post] = s.posts(LOGIN)
        self.assertEqual(post['data'], {'redirectrurl': '', 'email': 'u', 'wd': 'p'})
        self.assertEqual(post['headers']['Referer'], 'https://novelpia.com/')
        self.assertEqual(post['headers']['Origin'], 'https://novelpia.com')

    def test_login_without_form_raises(self):
        s = FakeSession({'https://novelpia.com/': ['<html></html>']})
        with self.assertRaises(app.LoginFailed):
            app._login_session('u', 'p', 't', session=s)
        self.assertEqual(s.posts(LOGIN), [])

    def test_adult_on_makes_no_toggle(self):
        s = FakeSession({MYBOOK: [page('성인')]})
        app._ensure_adult_mode(s, 't')
        self.assertEqual(s.posts(ADT), [])

    def test_adult_off_is_turned_on(self):
        s = FakeSession({MYBOOK: [page('일반'), page('성인')], ADT: ['OK']})
        app._ensure_adult_mode(s, 't')
        self.assertEqual([p['data'] for p in s.posts(ADT)], [{'option': 'on'}])

    def test_adult_toggle_rejected_raises(self):
        s = FakeSession({MYBOOK: [page('일반')], ADT: ['login']})
        with self.assertRaisesRegex(app.LoginFailed, 'login'):
            app._ensure_adult_mode(s, 't')

    def test_adult_still_off_raises(self):
        s = FakeSession({MYBOOK: [page('일반'), page('일반')], ADT: ['OK']})
        with self.assertRaises(app.LoginFailed):
            app._ensure_adult_mode(s, 't')

    def test_unknown_switch_raises(self):
        s = FakeSession({MYBOOK: ['<html></html>']})
        with self.assertRaises(app.LoginFailed):
            app._ensure_adult_mode(s, 't')

    def test_alert_text(self):
        self.assertEqual(app._alert_text("<script>alert('비밀번호가 일치하지 않습니다.');</script>"), '비밀번호가 일치하지 않습니다.')
        self.assertIsNone(app._alert_text('<html></html>'))


class CookieTest(unittest.TestCase):
    def setUp(self):
        self.s = requests.Session()
        self.s.cookies.set('LOGINKEY', 'k1', domain='.novelpia.com', path='/')
        self.s.cookies.set('ad', 'x', domain='.example.com', path='/')

    def test_jar_cookies_keep_novelpia_only(self):
        self.assertEqual([c['name'] for c in app._serialize_auth_cookies(app._jar_cookies(self.s))], ['LOGINKEY'])

    def test_cookie_round_trip(self):
        fresh = FakeSession({MYBOOK: [page('성인')]})
        with mock.patch.object(app.requests, 'Session', return_value=fresh):
            out = app._authed_session(app._serialize_auth_cookies(app._jar_cookies(self.s)), 't')
        self.assertIs(out, fresh)
        self.assertEqual(fresh.cookies.get('LOGINKEY', domain='.novelpia.com'), 'k1')

    def test_cookies_not_effective_raises(self):
        fresh = FakeSession({MYBOOK: [page('일반')]})
        with mock.patch.object(app.requests, 'Session', return_value=fresh), self.assertRaises(app.LoginFailed):
            app._authed_session(app._serialize_auth_cookies(app._jar_cookies(self.s)), 't')

    def test_empty_cookies_raise(self):
        with self.assertRaises(app.LoginFailed):
            app._authed_session([], 't')


class FallbackHookTest(unittest.TestCase):
    def test_fail_login_hook_raises_before_any_call(self):
        with mock.patch.object(app, 'get_credentials') as creds, self.assertRaises(app.LoginFailed):
            app.get_ranking_list({'execution_id': 't', 'input': {'test_mode': True, 'fail_login': True}}, None)
        creds.assert_not_called()

    def test_fail_login_ignored_outside_test_mode(self):
        with mock.patch.object(app, 'get_credentials', side_effect=RuntimeError('stop')), \
                self.assertRaisesRegex(RuntimeError, 'stop'):
            app.get_ranking_list({'execution_id': 't', 'input': {'fail_login': True}}, None)


if __name__ == '__main__':
    unittest.main()
