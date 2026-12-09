"""Lambda zip · 이미지 빌드와 입력 해시 (Terraform 이 읽는 infra/build/packages.tfvars.json).

  python3 scripts/build.py hashes   # 해시만 (pip · docker · AWS 불필요, CI 용)
  python3 scripts/build.py zips     # 해시 + zip (pip 필요)
  python3 scripts/build.py images   # 이미지 빌드 · ECR 푸시 (docker · AWS 필요)

해시는 소스 파일 경로 · 내용과 의존성 판 · 플랫폼 · 파이썬 판의 sha256 이다.
같은 입력이면 같은 해시이므로 입력이 안 바뀐 PR 의 terraform plan 에는 Lambda 변경이 없다.
"""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / "infra" / "build"
PYTHON_VERSION = "3.13"
REGION = "ap-northeast-2"
X86, ARM = "manylinux2014_x86_64", "manylinux2014_aarch64"


@dataclass
class Package:
    files: dict  # zip 안 경로(arcname) -> 리포 기준 소스 경로
    req: str = ""  # requirements 파일 (리포 기준)
    pins: tuple = ()  # 직접 적은 pip 패키지
    platform: str = ""


def _files(*srcs):
    return {Path(s).name: s for s in srcs}


_api = sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / "webapp/backend/api").glob("*.py"))
PACKAGES = {
    "daily-consolidate": Package(_files("crawler/consolidate_data.py", "crawler/raw_store.py"),
                                 pins=("zstandard==0.23.0",), platform=X86),
    "daily-ingest": Package(_files("data-pipeline/data_ingestion.py", "data-pipeline/tag_stats.py")),
    "search-sync": Package(_files("data-pipeline/update_search_index.py"),
                           req="data-pipeline/requirements.txt", platform=X86),
    "web-api": Package({"api/" + Path(s).name: s for s in _api},
                       req="webapp/backend/requirements.lambda.txt", platform=ARM),
    "web-warmer": Package(_files("utils/lambda_warmer.py")),
    "notify": Package(_files("utils/discord_notify.py")),
    "usage-watch": Package(_files("utils/usage_watch.py")),
    "contest-2026-id-collector": Package(_files("contests/2026/contest_id_collector/app.py"),
                                         req="contests/2026/contest_id_collector/requirements.txt",
                                         platform=X86),
    "contest-2026-resolve-date": Package(_files("contests/2026/contest_detail_parser/app.py")),
    "contest-2026-consolidate": Package(_files("contests/2026/contest_detail_parser/consolidate_contest_data.py")),
}
IMAGES = {
    "crawler": Path("crawler"),
    "contest-2026-parser": Path("contests/2026/contest_detail_parser"),
}


def _skip(p: Path) -> bool:
    return p.name.startswith("test_") or p.suffix == ".pyc" or "__pycache__" in p.parts


def input_hash(paths, extra: str = "", root: Path = ROOT) -> str:
    def rel(p):
        p = Path(p)
        return (p.relative_to(root) if p.is_absolute() else p).as_posix()

    h = hashlib.sha256(extra.encode() + b"\0")
    for r, p in sorted((rel(p), p) for p in paths if not _skip(Path(p))):
        data = (p if Path(p).is_absolute() else root / p).read_bytes()
        h.update(r.encode() + b"\0" + hashlib.sha256(data).digest())
    return h.hexdigest()


def _pins(pkg: Package) -> list:
    return list(pkg.pins) + (
        (ROOT / pkg.req).read_text().split() if pkg.req and pkg.platform else []
    )


def package_hash(pkg: Package) -> str:
    layout = ",".join(f"{a}={s}" for a, s in sorted(pkg.files.items()))
    extra = f"{layout}|{pkg.platform}|py{PYTHON_VERSION}|{' '.join(_pins(pkg))}"
    return input_hash([ROOT / s for s in pkg.files.values()] + ([ROOT / pkg.req] if pkg.req else []), extra)


def image_files(d: Path) -> list:
    out = subprocess.run(["git", "ls-files", d.as_posix()], cwd=ROOT, check=True,
                         capture_output=True, text=True).stdout.split("\n")
    return [ROOT / f for f in out if f and not _skip(Path(f))]


def image_tag(key: str) -> str:
    # 내용 해시는 떠 있는 베이스 이미지 · OS 패키지 · 전이 의존성 핀을 덮지 않는다 — 같은 태그를 다시 빌드하면 달라질 수 있다.
    return input_hash(image_files(IMAGES[key]), "image:" + key)[:16]


def tfvars(zips: bool) -> dict:
    out = {"packages": {}, "images": {k: image_tag(k) for k in IMAGES}}
    for k, pkg in PACKAGES.items():
        if zips:
            make_zip(k, pkg)
        # Terraform 이 app 폴더에서 돌므로 app 기준 상대 경로 (절대 경로는 실행 환경마다 달라 state 에 diff 가 생김)
        out["packages"][k] = {"zip": f"../build/{k}.zip", "hash": package_hash(pkg)}
    return out


def make_zip(key: str, pkg: Package):
    entries = {a: (ROOT / s).read_bytes() for a, s in pkg.files.items()}
    if pkg.platform and _pins(pkg):
        work = BUILD / ".work" / key
        shutil.rmtree(work, ignore_errors=True)
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--target", str(work),
                        "--platform", pkg.platform, "--python-version", PYTHON_VERSION,
                        "--only-binary=:all:", "--implementation", "cp", "--no-compile",
                        *(["-r", str(ROOT / pkg.req)] if pkg.req else []), *pkg.pins], check=True)
        for f in work.rglob("*"):
            if f.is_file():
                entries.setdefault(f.relative_to(work).as_posix(), f.read_bytes())
    BUILD.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(BUILD / f"{key}.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for arc in sorted(entries):
            zi = zipfile.ZipInfo(arc, (1980, 1, 1, 0, 0, 0))
            zi.external_attr = 0o644 << 16
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, entries[arc])


def require_clean(paths):
    out = subprocess.run(["git", "status", "--porcelain", "--", *map(str, paths)], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    if out:
        sys.exit("커밋 안 된 변경이 입력에 있습니다 (--allow-dirty 로 무시):\n" + out)


def push_image(key: str, tag: str, ecr=None):
    import boto3
    from botocore.exceptions import ClientError

    ecr = ecr or boto3.client("ecr", region_name=REGION)
    repo = f"readerboard/{key}"
    try:
        ecr.describe_images(repositoryName=repo, imageIds=[{"imageTag": tag}])
        print(f"{repo}:{tag} 이미 있음, 건너뜀")
        return
    except ClientError as e:
        code = e.response["Error"]["Code"]
        if code == "RepositoryNotFoundException":
            sys.exit(f"ECR 저장소 {repo} 가 없습니다 (data 스택을 먼저 apply)")
        if code != "ImageNotFoundException":
            raise
    acct = boto3.client("sts").get_caller_identity()["Account"]
    registry = f"{acct}.dkr.ecr.{REGION}.amazonaws.com"
    pw = subprocess.run(["aws", "ecr", "get-login-password", "--region", REGION], check=True,
                        capture_output=True, text=True).stdout
    subprocess.run(["docker", "login", "--username", "AWS", "--password-stdin", registry],
                   input=pw, text=True, check=True)
    subprocess.run(["docker", "buildx", "build", "--platform", "linux/amd64", "--provenance=false",
                    "--sbom=false", "--output",
                    f"type=image,name={registry}/{repo}:{tag},oci-mediatypes=false,push=true",
                    str(ROOT / IMAGES[key])], check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["hashes", "zips", "images"])
    ap.add_argument("--allow-dirty", action="store_true")
    a = ap.parse_args()
    if a.cmd == "zips" and not a.allow_dirty:
        require_clean([s for p in PACKAGES.values() for s in [*p.files.values(), p.req] if s])
    if a.cmd == "images" and not a.allow_dirty:
        require_clean(IMAGES.values())
    if a.cmd == "images":
        for k in IMAGES:
            push_image(k, image_tag(k))
        return
    out = tfvars(zips=a.cmd == "zips")
    BUILD.mkdir(parents=True, exist_ok=True)
    (BUILD / "packages.tfvars.json").write_text(json.dumps(out, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
