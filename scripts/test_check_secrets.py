import unittest

from check_secrets import scan_file

# 검사가 이 파일 자체를 잡지 않게 가짜 값은 이어 붙여 만든다.
KEY = 'AK' + 'IA' + 'Q' * 16
ACCOUNT = '3141' + '59265358'


class ScanFileTest(unittest.TestCase):
    def test_secrets_are_found_without_printing_the_value(self):
        out = scan_file('crawler/app.py', f'k = "{KEY}"\narn = "arn:aws:iam::{ACCOUNT}:role/x"\n')
        self.assertEqual(out, ['crawler/app.py:1 AWS 액세스 키', 'crawler/app.py:2 AWS 계정 번호'])
        self.assertFalse(any(KEY in p or ACCOUNT in p for p in out))

    def test_fake_accounts_uuid_tails_and_timestamps_pass(self):
        text = 'a = "123456789012"\nb = "111122223333"\nc = "Policy-9ebb732f-2dab-4fbf-b8d1-' + '4' * 6 + '0' * 6 + '"\nd = 1765432109876\n'
        self.assertEqual(scan_file('utils/test_x.py', text), [])

    def test_env_files_except_examples(self):
        self.assertEqual(scan_file('webapp/backend/.env', ''), ['webapp/backend/.env 커밋된 .env 파일'])
        self.assertEqual(scan_file('webapp/backend/.env.example', ''), [])

    def test_html_sinks_only_in_frontend_src(self):
        sink = '<div dangerously' + 'SetInnerHTML={{ __html: x }} />'
        self.assertEqual(scan_file('webapp/frontend/src/A.tsx', sink), ['webapp/frontend/src/A.tsx:1 화면 HTML 주입 지점'])
        self.assertEqual(scan_file('docs/notes.md', sink), [])


if __name__ == '__main__':
    unittest.main()
