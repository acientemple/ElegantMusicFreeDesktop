# 用作 git filter-repo --blob-callback 的回调体。
#
# 背景：
#   filter-repo 的 --replace-text 只处理文本 blob（源码里用
#   `not b"\0" in blob.data[0:8192]` 判定并跳过二进制），
#   因此 PE / PDB 等二进制里的绝对路径无法用替换表清理。
#   本回调对所有 blob 生效（含二进制），按等长原则做字节级替换。
#
# 约束：
#   PE 的 debug directory 里 PDB 路径是定长记录，改长度会破坏结构。
#   因此所有替换必须等长；等长检查不通过时直接报错，不做静默截断。
#
# 用法：
#   git filter-repo --force --blob-callback scripts/privacy-blob-callback.py ...

BS = chr(92)

# (原字节, 替换字节) —— 必须等长
#   C:\Users\<uid> (14 字节) -> C:\Users\<uid>  (14 字节)
#   C:\Users\<user> (15 字节) -> C:\Users\<user> (15 字节)
# 占位符长度需与原用户名长度匹配：15598 是 5 字符、Lenovo 是 6 字符。
BINARY_REPLACEMENTS = [
    (
        ("C:" + BS + "Users" + BS + "15598").encode(),
        ("C:" + BS + "Users" + BS + "<uid>").encode(),
    ),
    (
        ("C:" + BS + "Users" + BS + "Lenovo").encode(),
        ("C:" + BS + "Users" + BS + "<user>").encode(),
    ),
]

for _old, _new in BINARY_REPLACEMENTS:
    if len(_old) != len(_new):
        raise SystemExit(
            "blob-callback: 替换长度不一致（%d vs %d），会破坏二进制结构"
            % (len(_old), len(_new))
        )

for _old, _new in BINARY_REPLACEMENTS:
    if _old in blob.data:
        blob.data = blob.data.replace(_old, _new)
