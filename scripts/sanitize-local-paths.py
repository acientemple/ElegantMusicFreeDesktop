r"""把仓库里的本机绝对路径换成占位符。

隐私问题：磁盘绝对路径（形如 ``<盘符>:\work\...``、``C:\Users\<账号名>\...``）
会暴露使用者的磁盘布局与 Windows 账号名。仓库是公开的，这些字符串在
任何一个提交里都不该出现。

用法：python scripts/sanitize-local-paths.py            # 只改工作树
      python scripts/sanitize-local-paths.py --emit     # 同时输出 filter-repo 的替换表

实现要点：
  * 待替换的路径用 chr(92) 拼接反斜杠后逐段组装，不在源码里写死字面量，
    否则本脚本会在自我净化时把替换规则一起改掉（历史教训）。
  * 长路径排在前面，先替换更具体的路径，避免被短的前缀吃掉。
"""

from __future__ import annotations

import pathlib
import sys

BS = chr(92)


def win(*parts: str) -> str:
    """按 Windows 路径分段拼一条路径（反斜杠分隔）。"""
    return BS.join(parts)


# 长的放前面：先替换更具体的路径，避免被短的前缀吃掉
REPLACEMENTS: list[tuple[str, str]] = [
    (win("D:", "work", "OneDrive", "Desktop", "MusicFree-0.0.8-win32-x64-portable"),
     "<portable-dir>"),
    (win("D:", "work", "OneDrive", "Desktop", "projects", "MusicFree"),
     "<portable-dir>"),
    (win("D:", "work", "OneDrive", "Desktop"), "<desktop>"),
    (win("D:", "work", "projects", "MusicFreeDesktop"), "<repo-root>"),
    (win("D:", "work", "MusicFreeDesktop"), "<repo-root>"),
    (win("C:", "Users", "Lenovo"), win("C:", "Users", "<user>")),
    (win("C:", "Users", "15598"), win("C:", "Users", "<uid>")),
]

SKIP_DIRS = {
    ".git",
    "node_modules",
    "out",
    "release",
    "tmp",
    ".workbuddy",
    "dist",
    "build",
}

TEXT_SUFFIXES = {
    ".md",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    ".cjs",
    ".json",
    ".yml",
    ".yaml",
    ".iss",
    ".txt",
    ".scss",
    ".css",
    ".html",
    ".sh",
    ".ps1",
    ".py",
}


def iter_text_files(root: pathlib.Path):
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        yield path


def main() -> int:
    root = pathlib.Path(__file__).resolve().parent.parent
    changed: list[str] = []
    for path in iter_text_files(root):
        try:
            original = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        content = original
        for needle, replacement in REPLACEMENTS:
            content = content.replace(needle, replacement)
        if content != original:
            path.write_text(content, encoding="utf-8")
            changed.append(str(path.relative_to(root)).replace("\\", "/"))

    print(f"已净化 {len(changed)} 个文件：")
    for name in changed:
        print(f"  {name}")

    if "--emit" in sys.argv:
        out = root / "tmp" / "privacy-replacements.txt"
        out.parent.mkdir(parents=True, exist_ok=True)
        lines = [f"literal:{needle}==>{replacement}" for needle, replacement in REPLACEMENTS]
        out.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"\nfilter-repo 替换表已写入：{out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
