import re
import unittest

import raw_store as R

# 미리보기 없는 옛 첫 패턴 — 새 패턴과 결과가 같아야 한다.
_OLD_FIRST = re.compile(rf'(["\']?{R._SECRET_KEYS}["\']?\s*[:=]\s*)(["\'])(?:(?!\2).){{4,}}\2', re.I)

SAMPLES = [
    '<script>var cfg = {"csrf": "abcd1234", csrf_token: \'zzzz9999\'};</script>',
    "x={'Secret':'hunter22', ACCESS_TOKEN = \"tok_live_1\", api_key:'k3y!'}",
    'ſecret: "longsval", İd_token="dotted-i", Id_Token = \'mixedcase\'',
    '"csrf": "", csrf: \'\', apikey: "abc"',                       # 비었거나 짧은 값은 그대로
    "$('#STPG_payForm [name=\"chainUserId\"]').val(); refresh_token:'r-tok-9'",
    '<input type="hidden" name="_csrf" value="hidden-val"><meta name="csrf-token" content="meta-val">',
    '"authenticity_token" :  "a" "authenticity_token":"long-enough"',
]


class Redact(unittest.TestCase):
    def test_lookahead_admits_every_possible_start(self):
        look = re.compile(R._START, re.I)
        first = re.compile('|'.join(['["\']'] + [re.escape(k[0]) for k in R._KEYS]), re.I)
        for cp in range(0x10000):
            ch = chr(cp)
            if first.match(ch):
                self.assertTrue(look.match(ch), f'U+{cp:04X}')

    def test_same_output_as_without_lookahead(self):
        new_first = R._SECRET_PATTERNS[0]
        try:
            for s in SAMPLES + [''.join(SAMPLES) * 3]:
                new = R.redact(s)
                R._SECRET_PATTERNS[0] = (_OLD_FIRST, new_first[1])
                old = R.redact(s)
                R._SECRET_PATTERNS[0] = new_first
                self.assertEqual(new, old, s)
        finally:
            R._SECRET_PATTERNS[0] = new_first

    def test_values_are_redacted(self):
        html, n = R.redact(SAMPLES[0])
        self.assertEqual(n, 2)
        self.assertNotIn('abcd1234', html)
        self.assertNotIn('zzzz9999', html)
        self.assertIn(f'"csrf": "{R.REDACTED}"', html)


if __name__ == '__main__':
    unittest.main()
