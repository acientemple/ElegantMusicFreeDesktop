"""扫描整个 git 历史里的 blob，找出个人身份信息（本机路径、用户名、邮箱）。

用法：python scripts/scan-privacy-history.py [--json] [--max-size N]

用单个 git cat-file --batch 进程流式读取所有 blob，避免逐个 spawn。
输出：按「文件路径 | 命中类型 | 具体命中内容」列出，便于逐条净化。

注意：
  * 二进制 blob 同样扫描（PE/PDB 内部会嵌入编译期绝对路径）；
  * 同一 blob 可能对应多个历史路径，全部记录，不因首个路径而漏报。
"""

from __future__ import annotations

import json
import re
import subprocess
import sys

PATTERNS = [
    (re.compile(rb"C:\\Users\\[A-Za-z0-9._-]+"), "win-user-path"),
    (re.compile(rb"[A-Za-z]:\\(?:work|Users|home)\\[A-Za-z0-9._\\-]+"), "abs-drive-path"),
    (re.compile(rb"/home/[a-z][a-z0-9-]{2,}"), "linux-home"),
    (re.compile(rb"/Users/[A-Za-z][A-Za-z0-9._-]{2,}"), "mac-home"),
    (
        # 用非捕获组包裹域名，保证 findall 返回完整邮箱而不是域名片段
        re.compile(
            rb"[A-Za-z0-9._%+-]+@(?:gmail|qq|163|126|outlook|hotmail|foxmail)\.com"
        ),
        "personal-email",
    ),
]

# 第三方依赖目录噪音极大，默认跳过（可用 --no-skip 关闭）
SKIP_PREFIX = ("release/portable/resources/app/node_modules",)

DEFAULT_MAX_SIZE = 20_000_000


def collect_blobs() -> dict[str, list[str]]:
    listing = subprocess.run(
        ["git", "rev-list", "--objects", "--all"], capture_output=True
    ).stdout.decode("utf-8", "replace")
    blobs: dict[str, list[str]] = {}
    for line in listing.splitlines():
        parts = line.split(" ", 1)
        if len(parts) == 2:
            blobs.setdefault(parts[0], []).append(parts[1])
    return blobs


def scan(blobs: dict[str, list[str]], max_size: int, do_skip: bool) -> list[dict]:
    proc = subprocess.Popen(
        ["git", "cat-file", "--batch"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    assert proc.stdin and proc.stdout

    hits: dict[tuple[str, str, str], int] = {}

    for sha, paths in blobs.items():
        if do_skip and any(p.startswith(SKIP_PREFIX) for p in paths):
            continue
        proc.stdin.write(sha.encode() + b"\n")
        proc.stdin.flush()
        header = proc.stdout.readline().decode("utf-8", "replace").strip()
        parts = header.split()
        if len(parts) < 3:
            continue
        size = int(parts[2])
        if size == 0:
            proc.stdout.read(1)
            continue
        data = proc.stdout.read(size)
        proc.stdout.read(1)  # 尾随换行
        if size > max_size:
            continue
        matched: set[tuple[str, str]] = set()
        for pattern, label in PATTERNS:
            for match in pattern.findall(data):
                matched.add((label, match.decode("utf-8", "replace")))
        for label, value in matched:
            for path in paths:
                key = (path, label, value)
                hits[key] = hits.get(key, 0) + 1

    proc.stdin.close()
    proc.wait()
    return [
        {"path": p, "kind": k, "match": m, "count": n}
        for (p, k, m), n in sorted(hits.items())
    ]


def main() -> int:
    argv = sys.argv[1:]
    max_size = DEFAULT_MAX_SIZE
    if "--max-size" in argv:
        max_size = int(argv[argv.index("--max-size") + 1])
    do_skip = "--no-skip" not in argv

    blobs = collect_blobs()
    rows = scan(blobs, max_size, do_skip)

    if "--json" in argv:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    else:
        print(f"扫描 blob 数: {len(blobs)}  命中条目: {len(rows)}")
        for row in rows:
            print(
                f"{row['kind']:16} | {row['match']:52} | x{row['count']:<4} | {row['path']}"
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
