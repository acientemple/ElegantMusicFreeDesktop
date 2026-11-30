# 定位到「打开它的歌单」设计

> 日期：2026-12-01
> 目标：同一首歌在好几个歌单里时，「定位到歌曲所在的歌单」要回到
> 用户打开它的那一个，而不是每次都落到「我喜欢」。

## 背景

应用里有个「定位到当前歌曲所在的歌单」：

- 播放条中间的控制器上，点三个按钮之外的空白处就会触发
  （`src/renderer/components/MusicBar/widgets/Controller/index.tsx`）；
- 播放队列面板里点一首歌，也会跳到它所在的歌单并选中
  （`src/renderer/components/Panel/templates/PlayList/index.tsx`）。

跳转逻辑在 `src/renderer/core/music-locate/use-locate-music-in-sheet.ts`，
原来是这么挑歌单的：

```
在所有本地歌单里找装着这首歌的，取 timeStampSymbol（加入歌单的时间）最大的那个
```

问题出在这个规则上：

**「我喜欢」是「喜欢」这个动作顺手加的。** 用户在「周杰伦精选」里加了歌，
过一会儿又点了喜欢，这首歌就同时躺在两个歌单里，
而「我喜欢」里的那一份时间戳更新 —— 于是定位十有八九落到「我喜欢」。

「我喜欢」几乎装着用户听过的每一首歌，它抢在前面，
就意味着定位这个功能基本等于「跳到我喜欢」。

## 方案

### 1. 记下每首歌是从哪个歌单打开的

新增 `src/renderer/core/music-locate/index.ts` 里的一个登记表：

```ts
markMusicOriginSheet(sheetId, musicItems)   // 记下这些歌是从哪个歌单打开的
getMusicOriginSheet(musicItem)              // 查这首歌是从哪个歌单打开的
```

登记的时机是**在歌单里点歌播放的那一刻**：

- `src/renderer/components/MusicList/index.tsx` 的双击：
  - 行为是「替换队列」时，整个歌单都进了队列 —— 队列里的每一首
    都来自这个歌单，所以整批登记；
  - 行为是「追加」时，只登记双击的那一首；
- `src/renderer/components/MusicSheetlikeView/components/Body/index.tsx`
  的「播放全部」：整张歌单进队列，同样整批登记。

只登记**本地歌单**（`getTrackableSheetId()` 里判断 `platform === localPluginName`）：
定位是「在我的歌单里找这首歌」，远端歌单（网易云歌单、专辑页、排行榜）
不在这个范围里。

登记的是内存里的 `Map`，重启后清空 —— 这没关系，
没有记录时还有兜底规则。

### 2. 定位时的查找顺序

从「按时间挑一个」改成三步：

1. **从哪个歌单打开的就回哪个歌单**（查登记表）；
2. 没有记录时，在**别的**歌单里挑最近加入的那一个 ——
   「我喜欢」在这一步被排除在外；
3. 只有「我喜欢」装着它时，才定位到「我喜欢」。

第 2 步排除「我喜欢」是直接冲着用户那句「不要老是定位到我喜欢歌单」去的：
既然「我喜欢」几乎每首歌都有，让它当兜底而不是首选。

挑选逻辑抽成了零依赖的纯函数
`src/renderer/core/music-locate/pure.ts` 的 `pickLocateSheetId()`，
可以由 `node:test` 直接加载，覆盖六种情况。

### 3. 为什么不用「最近打开的歌单」这种全局状态

「最近打开的歌单」听起来更简单，但它是单值：

- 队列面板里点第 5 首，定位应该回第 5 首来的那个歌单，
  不是「最近打开的那个」；
- 用户在 A 歌单听了一会儿，又去 B 歌单听，
  再回来定位 A 里的歌，回到 B 就答非所问了。

按歌曲记，才对得上「打开**它**的歌单」这句话。

## 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/renderer/core/music-locate/index.ts` | 新增 `markMusicOriginSheet` / `getMusicOriginSheet` / `getTrackableSheetId` |
| `src/renderer/core/music-locate/pure.ts` | 新增：`pickLocateSheetId()`（零依赖纯函数） |
| `src/renderer/core/music-locate/pure.test.ts` | 新增：六条单测 |
| `src/renderer/core/music-locate/use-locate-music-in-sheet.ts` | 查找顺序改成「打开的歌单 → 别的歌单 → 我喜欢」 |
| `src/renderer/components/MusicList/index.tsx` | 双击播放时登记来源歌单 |
| `src/renderer/components/MusicSheetlikeView/components/Body/index.tsx` | 「播放全部」时登记来源歌单 |

## 验证

- `npm test` —— `pure.test.ts` 六条覆盖挑选顺序；
- `npx tsc --noEmit`；
- 手动：同一首歌分别加进「我喜欢」和另一个歌单，
  在另一个歌单里双击播放，再点定位，应当回到另一个歌单。
