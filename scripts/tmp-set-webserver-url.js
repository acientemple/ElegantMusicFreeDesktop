/**
 * 把网页版服务端地址写进桌面版的 config.json。
 *
 * 保持原文件的格式：2 空格缩进（JSON.stringify 默认）、原换行符、原结尾换行。
 * 只改 webServer.url 这一个键，其余键的顺序与内容原样保留。
 */
const fs = require("fs");
const path = require("path");

const url = process.argv[2];
if (!url) {
    console.error("用法：node tmp-set-webserver-url.js <服务端地址>");
    process.exit(2);
}

const repo = path.resolve(__dirname, "..");
const files = [
    path.join(repo, "release", "portable", "portable", "userData", "config.json"),
    path.join(process.env.APPDATA || "", "MusicFree", "config.json"),
];

for (const file of files) {
    if (!fs.existsSync(file)) {
        console.log(`[config] 跳过（不存在）：${file}`);
        continue;
    }
    const raw = fs.readFileSync(file, "utf8");
    const crlf = raw.includes("\r\n");
    const hadTrailingNewline = /\r?\n$/.test(raw);
    const obj = JSON.parse(raw);
    const before = obj["webServer.url"];
    obj["webServer.url"] = url;
    let out = JSON.stringify(obj, null, 2);
    if (crlf) out = out.replace(/\n/g, "\r\n");
    if (hadTrailingNewline) out += crlf ? "\r\n" : "\n";
    fs.writeFileSync(file, out, "utf8");
    console.log(
        `[config] ${file}\n         webServer.url: ${JSON.stringify(before)} → ${JSON.stringify(url)}`,
    );
}
