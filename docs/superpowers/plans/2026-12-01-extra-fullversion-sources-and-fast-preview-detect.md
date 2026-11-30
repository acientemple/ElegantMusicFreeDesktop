# 完整版搜索扩容与试听片段提前判定 —— 实施计划

> 对应设计：`docs/superpowers/specs/2026-12-01-extra-fullversion-sources-and-fast-preview-detect-design.md`
> 日期：2026-12-01

## 步骤

| # | 步骤 | 状态 |
| --- | --- | --- |
| 1 | 实测备选源：酷我歌曲检索、酷狗歌曲检索、B 站歌曲检索 | ✅ 酷我被封、酷狗可用、B 站可用 |
| 2 | 写设计文档 | ✅ |
| 3 | `bilibili-music.js` 抽出 `searchVideos()`，新增 `getMusicAlternatives()` | ✅ 1.1 秒返回 39 个候选 |
| 4 | `IMediaSourceResult` 增加 `duration?: number` | ✅ |
| 5 | `plugin-methods.ts` 的 `getMediaSource` 透传 `duration` | ✅ |
| 6 | 各插件在取链时回传真实时长（网易云 size+br、酷狗 fileSize+bitRate、B 站视频时长） | ✅ |
| 7 | 渲染层用回传的时长在播放开始时判定试听片段 | ✅ |
| 8 | `full-track.js` 检索改为「多 query 并发 + 源并发」 | ✅ |
| 9 | `full-track.js` 取链改为「便宜层先试、够数就停」，聚合通道限量限时 | ✅ 99.7 秒 → 0.96 秒 |
| 10 | 修聚合通道覆盖官方数据的问题 | ✅ 候选 13 → 15 |
| 11 | `npx tsc --noEmit` / `npm test` | ✅ 0 错误 / 105 通过 |
| 12 | 同步插件到本地服务端目录与便携版运行时目录 | ✅ |
| 13 | 提交并推送 | ✅ |

## 关键实测数据

### 备选源

```
酷我  GET www.kuwo.cn/api/www/search/searchMusicByKeyWord
      → {"success":false,"message":"The request is illegal!"}   （带 cookie + csrf 仍被挡）
酷狗  GET mobileservice.kugou.com/api/v3/search/song?keyword=反方向的钟
      → status=1  total=480  hash=a6049aab184a305caa906c6bbb8e8233
B 站  GET api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=反方向的钟
      → code=0    20 条/页  numResults=1000
      首条：【𝐇𝐢-𝐑𝐞𝐬无损音质】｜《反方向的钟》- 周杰伦 -'𝐌𝐕视听'
```

### B 站 getMusicAlternatives

```
耗时 1121ms   候选 39 条
  259s 原唱=true  【𝐇𝐢-𝐑𝐞𝐬无损音质】｜《反方向的钟》- 周杰伦 -'𝐌𝐕视听'
  266s 原唱=true  【4K&1080P】周杰伦-《反方向的钟》MV完整版
  259s 原唱=true  《反方向的钟》— 周杰伦
  260s 原唱=true  在专业录音棚听 周杰伦《反方向的钟》｜Hi-Res 无损
  257s 原唱=true  周杰伦《反方向的钟》｜杰伦
```

### 完整版检索耗时（优化前后）

| 检索词 | 优化前 | 优化后 | 候选数 |
| --- | --- | --- | --- |
| 反方向的钟 | 99,674 ms | **957 ms** | 13 → 15 |
| 七里香 | — | 681 ms | 11 |
| 晴天 | — | 631 ms | 8 |

### 试听片段提前判定

```
网易云取链 → duration=45   （条目声明 269s，实际只有 45 秒试听）
酷狗取链   → duration=221   （修正码率单位后）
B 站取链   → duration=245
```

## 踩过的坑

1. **码率单位** —— 网易云的 `br` 是比特/秒（128000），酷狗的 `bitRate` 是
   千比特/秒（128）。当成同一个单位，时长会差出一千倍（221 秒变成 221060 秒）。
2. **聚合通道会覆盖好数据** —— 官方接口给出的整轨被聚合通道返回的 45 秒试听
   覆盖掉，整轨判定反而过不了，候选从 15 条掉到 6 条。
3. **Meting 已经失效** —— 它以前用 302 重定向给直链，现在返回 200 + 空响应，
   代码里只认 302，所以这条通道一直静默失败。
4. **GD 音乐台的网易云通道也在 503** —— 实测并发 4 个全部 503，串行能通但
   每首 4~8 秒。
5. **lint-staged 里有 `git add .`** —— 设计文档会被卷进功能提交。
