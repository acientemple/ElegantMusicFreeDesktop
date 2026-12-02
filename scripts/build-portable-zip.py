"""按 CI（.github/workflows/release.yml）的口径打便携版 zip。

CI 用 vimtor/action-zip 把 out/MusicFree-win32-x64 整个目录压成
MusicFree-<版本>-win32-x64-portable.zip。应用内更新器只认这个命名，
名字对不上就找不到可安装包。

两处必须与 CI 对齐：
1. 压缩包内多一层 MusicFree-win32-x64/ 目录；
2. 里面要带一个空的 portable 目录 —— 它是便携模式的开关，
   少了它，解压出来的副本会退回安装版模式，userData 换地方。

用法：python scripts/build-portable-zip.py [版本号]
"""

from __future__ import annotations

import pathlib
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "out" / "MusicFree-win32-x64"
ROOT_NAME = SRC.name


def main() -> int:
    version = sys.argv[1] if len(sys.argv) > 1 else "1.0.0-beta.6"
    if not SRC.is_dir():
        print(f"找不到构建产物：{SRC}\n请先运行 npm run package")
        return 1

    # 便携模式开关：空的 portable 目录
    (SRC / "portable").mkdir(exist_ok=True)

    out = ROOT / "out" / f"MusicFree-{version}-win32-x64-portable.zip"
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        out.unlink()

    count = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for path in sorted(SRC.rglob("*")):
            if path.is_dir():
                continue
            rel = path.relative_to(SRC)
            # Chromium 运行时日志不入包
            if rel.name == "debug.log":
                continue
            zf.write(path, f"{ROOT_NAME}/{rel.as_posix()}")
            count += 1
        # 空目录要显式写一条，否则压缩包里就没有 portable 这一层
        zf.writestr(f"{ROOT_NAME}/portable/", "")

    size_mb = out.stat().st_size / 1048576
    print(f"已生成 {out.name}（{count} 个文件，{size_mb:.1f} MB）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
