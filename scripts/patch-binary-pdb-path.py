# -*- coding: utf-8 -*-
"""对 .node 二进制内嵌的 PDB 构建路径做等长字节补丁。

背景：
  上游作者构建 TaskbarThumbnailManager 原生模块时，MSVC 会把 PDB 绝对路径
  （含本机用户名）写进 PE 的 debug directory 字符串。filter-repo 的
  --replace-text 只处理文本 blob（会跳过含 NUL 的二进制），无法清理它。

做法：
  用等长占位串替换，保证 PE 结构偏移不变、模块仍可正常加载。
  （PDB 路径仅在需要符号调试时使用，替换不影响运行。）

注意：
  PDB 路径在 PE 中是定长记录，等长替换不会破坏 debug directory 结构。
  替换串长度必须与原串完全一致，脚本会强制校验。
"""
import pathlib
import sys

BACKSLASH = chr(92)

# (原路径, 占位路径) —— 两者字节长度必须一致
# 占位串沿用仓库既有约定 C:\Users\<user>
PDB_OLD = ("C:" + BACKSLASH + "Users" + BACKSLASH + "15598" + BACKSLASH +
           "TaskbarThumbnailManager" + BACKSLASH + "build" + BACKSLASH +
           "Release" + BACKSLASH + "TaskbarThumbnailManager.pdb")
# 占位符必须与原串等长：PE 的 PDB 路径是定长记录，改长度会破坏 debug directory。
# 这里用 <uid>（5 字符，对应原用户名 15598 的 5 字符）。
PDB_NEW = ("C:" + BACKSLASH + "Users" + BACKSLASH + "<uid>" + BACKSLASH +
           "TaskbarThumbnailManager" + BACKSLASH + "build" + BACKSLASH +
           "Release" + BACKSLASH + "TaskbarThumbnailManager.pdb")

PATCHES = [(PDB_OLD, PDB_NEW)]
TARGETS = [
    "src/main/native_modules/TaskbarThumbnailManager/TaskbarThumbnailManager.node",
    "release/portable/resources/app/.webpack/main/341734c4112df1e08df6cdb98d72f646.node",
]


def patch_bytes(data: bytes) -> tuple:
    total = 0
    for old, new in PATCHES:
        ob, nb = old.encode("utf-8"), new.encode("utf-8")
        if len(ob) != len(nb):
            raise SystemExit("长度不一致，拒绝补丁: %d vs %d" % (len(ob), len(nb)))
        cnt = data.count(ob)
        if cnt:
            data = data.replace(ob, nb)
            total += cnt
            print("    替换 %d 处: %s" % (cnt, old))
    return data, total


def main() -> None:
    changed = 0
    for t in TARGETS:
        p = pathlib.Path(t)
        if not p.exists():
            print("SKIP (不存在):", t)
            continue
        raw = p.read_bytes()
        if b"15598" not in raw:
            print("SKIP (无待清理路径):", t)
            continue
        out, n = patch_bytes(raw)
        p.write_bytes(out)
        changed += 1
        print("PATCHED:", t, "(%d bytes, %d 处)" % (len(out), n))
    print("共处理文件:", changed)


if __name__ == "__main__":
    main()
