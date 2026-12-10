#!/usr/bin/env python3
"""커밋된 파일에서 비밀값과 화면 코드의 HTML 주입 지점을 찾는다. CI 의 secrets 잡이 PR 과 main 에서 돌린다.

- 비밀값: 추적 중인 모든 파일(+ `--range A..B` 면 그 커밋들이 더한 줄 — 중간 커밋에 들어갔다 지워진 것도 공개 저장소엔 남는다).
- 화면 코드: 보안 리뷰 봇이 `webapp/frontend/src` 만 바뀐 PR 은 보지 않으므로(.github/review-scope.json),
  그 아래의 HTML 주입 지점(dangerouslySetInnerHTML · innerHTML · eval · javascript: 따위)은 여기서 막는다.
  꼭 써야 하면 이 파일의 목록을 고치는 PR 로 — scripts/ 는 보안 봇이 본다.
찾은 값은 출력하지 않는다(CI 로그가 공개다). 파일:줄과 규칙 이름만 낸다.
"""
import re
import subprocess
import sys

SECRETS = {
    'AWS 액세스 키': re.compile(r'(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])'),
    'AWS 비밀 키': re.compile(r'aws_secret_access_key\s*[=:]\s*["\']?[A-Za-z0-9/+]{40}', re.I),
    '개인 키': re.compile(r'-----BEGIN [A-Z ]*PRIVATE KEY-----'),
    'GitHub 토큰': re.compile(r'\bgh[pousr]_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}'),
    'Discord 웹훅': re.compile(r'discord(?:app)?\.com/api/webhooks/\d+/[\w-]+'),
    'Slack 토큰': re.compile(r'\bxox[abprs]-[A-Za-z0-9-]{10,}'),
    'Google API 키': re.compile(r'\bAIza[0-9A-Za-z_-]{35}'),
    'API 키 값': re.compile(r'x-api-key["\']?\s*[:=]\s*["\'][A-Za-z0-9]{20,}["\']', re.I),
    # UUID 끝자리(-로 시작)와 13자리 시각은 빼고, 시험용 가짜 값(숫자 세 종류 이하 · 123456789012)은 넘긴다.
    'AWS 계정 번호': re.compile(r'(?<![0-9A-Za-z_.\-])\d{12}(?![0-9A-Za-z_])'),
}
FAKE_ACCOUNTS = {'123456789012'}
SINKS = re.compile(r'dangerouslySetInnerHTML|\.(?:inner|outer)HTML\b|insertAdjacentHTML|document\.write'
                   r'|\beval\(|\bnew Function\(|javascript:')
FRONT_SRC = 'webapp/frontend/src/'
ENV_FILE = re.compile(r'(^|/)\.env(\.[^/]*)?$')


def secret_hits(text):
    """text 안 비밀값의 (줄 번호, 규칙 이름)."""
    hits = []
    for n, line in enumerate(text.splitlines(), 1):
        for name, rx in SECRETS.items():
            for m in rx.finditer(line):
                v = m.group()
                if name == 'AWS 계정 번호' and (len(set(v)) <= 3 or v in FAKE_ACCOUNTS):
                    continue
                hits.append((n, name))
                break
    return hits


def scan_file(path, text):
    """한 파일의 문제를 '경로:줄 규칙' 문자열로."""
    out = [f'{path}:{n} {name}' for n, name in secret_hits(text)]
    if ENV_FILE.search(path) and not path.endswith('.example'):
        out.append(f'{path} 커밋된 .env 파일')
    if path.startswith(FRONT_SRC) and not re.search(r'\.test\.tsx?$', path):
        out += [f'{path}:{n} 화면 HTML 주입 지점' for n, line in enumerate(text.splitlines(), 1) if SINKS.search(line)]
    return out


def tracked():
    for path in subprocess.run(['git', 'ls-files', '-z'], capture_output=True, check=True).stdout.decode().split('\0'):
        if not path or path == 'scripts/check_secrets.py':
            continue
        try:
            with open(path, encoding='utf-8') as f:
                yield path, f.read()
        except (UnicodeDecodeError, IsADirectoryError, FileNotFoundError):
            continue  # 바이너리 · 하위 모듈 · 지운 파일


def added_lines(rev_range):
    """범위 안 커밋들이 더한 줄을 파일별로 모은다."""
    diff = subprocess.run(['git', 'log', '-p', '--no-merges', '--format=', '--unified=0', rev_range],
                          capture_output=True, check=True).stdout.decode('utf-8', 'replace')
    files, path = {}, None
    for line in diff.splitlines():
        if line.startswith('+++ '):
            path = line[6:] if line.startswith('+++ b/') else None
        elif path and line.startswith('+') and path != 'scripts/check_secrets.py':
            files.setdefault(path, []).append(line[1:])
    return files


def main(argv):
    problems = [p for path, text in tracked() for p in scan_file(path, text)]
    if len(argv) == 2 and argv[0] == '--range':
        for path, lines in added_lines(argv[1]).items():
            problems += [f'{path} (범위 {argv[1]} 의 커밋) {name}' for _, name in secret_hits('\n'.join(lines))]
    for p in sorted(set(problems)):
        print(p)
    if problems:
        print('비밀값이나 화면 HTML 주입 지점이 있습니다. 비밀값이면 지우는 것만으론 부족합니다 — 공개 저장소라 그 값을 폐기 · 교체하세요.')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
