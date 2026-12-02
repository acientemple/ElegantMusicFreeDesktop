# 用作 git filter-repo --message-callback 的回调体。
#
# 背景：
#   提交信息里也可能写着本机绝对路径（例如描述「清掉了哪些路径」的
#   提交本身就会把路径写进 commit message）。--replace-text 只作用于
#   blob，不处理 commit message，需要单独清理。
#
# 注意：
#   filter-repo 传给回调的 message 是 bytes，需按 bytes 处理并原样返回。
#
# 用法：
#   git filter-repo --force --message-callback scripts/privacy-message-callback.py ...

BS = chr(92)

# (原字符串, 替换字符串)
MESSAGE_REPLACEMENTS = [
    ("D:" + BS + "work" + BS + "OneDrive" + BS + "Desktop" + BS +
     "projects" + BS + "MusicFree", "<portable-dir>"),
    ("D:" + BS + "work" + BS + "OneDrive" + BS + "Desktop", "<desktop>"),
    ("D:" + BS + "work" + BS + "projects" + BS + "MusicFreeDesktop", "<repo-root>"),
    ("D:" + BS + "work" + BS + "MusicFreeDesktop", "<repo-root>"),
    ("C:" + BS + "Users" + BS + "Lenovo", "C:" + BS + "Users" + BS + "<user>"),
    ("C:" + BS + "Users" + BS + "15598", "C:" + BS + "Users" + BS + "<uid>"),
]

for _old, _new in MESSAGE_REPLACEMENTS:
    _old_b = _old.encode("utf-8")
    if _old_b in message:
        message = message.replace(_old_b, _new.encode("utf-8"))

return message
