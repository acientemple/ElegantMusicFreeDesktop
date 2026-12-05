# 设计文档：歌单随机 / 智能子集播放（P1-3）

> 日期：2026-12-05
> 范围：桌面播放器；网络播放器不在此轮范围
> 前置：P1-1（托盘桌面歌词）、P1-2（睡眠定时）已完成并推送
> 护栏：依 `docs/architecture/feature-guardrails.md` 三层防线执行

## 一、问题定义：为什么不是「再做一个 Shuffle」

本项目**已经有完整的随机播放**：`RepeatMode.Shuffle` =

- `setRepeatMode()` 切换到 Shuffle 时 `setMusicQueue(shuffle(this.musicQueue))`；
- `playMusicWithReplaceQueue()` 在 Shuffle 模式下对入参 `shuffle(musicList)`。

但这两条路径打乱的都是**整张歌单**——队列长度不变，仍是全部歌曲。
用户面对一张几百上千首的歌单时，缺的不是「换个顺序听全部」，
而是「只听其中一小部分」。现有能力无法表达这个意图。

因此本功能的定位是**补「子集」维度，不是补「顺序」维度**：

| | 队列内容 | 队列长度 | 现有？ |
| --- | --- | --- | --- |
| 播放全部 | 全量 | N | ✅「播放」按钮 |
| 随机顺序播放全部 | 全量（打乱） | N | ✅ `RepeatMode.Shuffle` |
| **随机子集播放** | **抽样出的子集** | **min(K, N)** | ❌ 本功能 |

## 二、需求边界

### 做什么

在歌单类页面的「播放」按钮旁新增「随机子集」入口，提供三种**选歌策略**：

| 策略 | 含义 | 数据来源 |
| --- | --- | --- |
| `random` | 从当前列表纯随机抽 K 首 | 无额外依赖 |
| `byArtist` | 按歌手分层轮转抽取，使选中的 K 首覆盖尽量多不同歌手，避免同一歌手扎堆 | `IMusicItem.artist` |
| `favorite` | 先从当前列表过滤出已收藏歌曲，再随机抽 K 首 | `MusicSheet.frontend.isFavoriteMusic()` |

K 由设置项 `playMusic.randomSubsetSize` 配置，默认 20，钳制到 1–999。

### 「智能」落在哪里 —— 一个关键决策

**智能体现在「选哪些歌」，不体现在「按什么顺序播」。**

`byArtist` 的价值是分层抽样（选中集合覆盖多歌手），而不是精心排好播放次序。
这个区分很重要：若当前 `repeatMode === Shuffle`，`playMusicWithReplaceQueue()`
会对传入队列再执行一次 `shuffle()`。若把智能做成排序，这一步会把成果洗掉；
而做成**选集**，二次洗牌只改变播放顺序，「覆盖多歌手」的性质完全不变。

由此得到第二个结论：**本功能零侵入 `track-player` 核心**。
不改 `onEnded`、不改 `setAutoNextInterceptor`（P1-2 刚加的钩子）、不改任何
音频链路（`captureStream` / 全局音量 × 本地增益 / `crossOrigin`），
只调用既有的 `playMusicWithReplaceQueue(subset)` 这一纯调度 API。
严守 `AGENTS.md`「绝不动播放器音频路径」的硬约束。

### 不做什么

- 不做「按播放次数 / 评分 / 最近添加」筛选：`IMusicItem` 只有
  `artist` / `title` / `album` / `duration` / `platform` / `url` / `lrc` 等字段，
  **没有单曲级播放统计或评分**。`playCount` / `createAt` 是歌单、专辑、艺术家
  的元数据（`MusicSheetlikeItem`、`ArtistItem` 用），不是单曲属性。
  凭空造数据层超出 P1「小、低风险」定位，本轮不做。
- 不新建持久化歌单：子集是**临时播放队列**，替换当前队列，无任何写盘副作用。
- 不改 `RepeatMode` 语义、不新增第四种循环模式。
- 不碰网络播放器。

## 三、数据与可用信号

| 信号 | 位置 | 本功能是否使用 |
| --- | --- | --- |
| `artist` / `album` / `duration` / `platform` | `IMusicItem` | `artist` 用于分层 |
| `isFavoriteMusic(item)` | `MusicSheet.frontend`（渲染进程可达，`commands.ts` 已用） | `favorite` 策略 |
| `applyMusicMeta(item)` | `@renderer/core/music-meta` | 抽样前统一取用户改过的元数据，保证分层用 effective artist |
| `getTrackableSheetId` / `markMusicOriginSheet` | `@renderer/core/music-locate` | 子集同样标记来源歌单 |
| `playMusicWithReplaceQueue` | `trackPlayer` | 播放子集 |

**抽样源**：`filterMusicList ?? musicList`，即当前界面可见的列表。
用户在歌单内搜索后点「随机子集」，应基于搜索结果抽样，而不是无视搜索框
从全歌单抽。这与「播放」按钮（用全量 `musicList`）的语义差异是有意的，
见第六节取舍。

## 四、架构设计

```
┌─ UI 层：MusicSheetlikeView/components/Body/index.tsx ────────────┐
│  「随机子集」按钮 → showContextMenu(三项策略)                     │
│  只负责收集事件、读配置、调服务层，不含判定逻辑                  │
└───────────────────────┬──────────────────────────────────────────┘
                        │ playSubset(source, sheet, strategy)
┌───────────────────────▼──────────────────────────────────────────┐
│  服务层：core/playlist-subset/index.ts（薄）                      │
│  · 读 AppConfig 取 K                                              │
│  · favorite 策略：MusicSheet.frontend.isFavoriteMusic 过滤         │
│  · applyMusicMeta 取 effective artist                             │
│  · 调纯模块生成子集                                               │
│  · 空结果 → toast 提示，不替换队列                                │
│  · markMusicOriginSheet + playMusicWithReplaceQueue                 │
└───────────────────────┬──────────────────────────────────────────┘
                        │
┌───────────────────────▼──────────────────────────────────────────┐
│  纯模块：core/playlist-subset/pure.ts（零依赖）                   │
│  clampSubsetSize / shuffleWithRandom / pickByArtist / buildSubset   │
│  · 泛型 + 结构化接口，不引用全局 namespace、不 import 别名         │
│  · 随机源由调用方注入（random: () => number），单测可完全确定性     │
│  · 不修改入参数组，返回新数组                                     │
│  · 配套 pure.test.ts（node:test 直接加载）                         │
└──────────────────────────────────────────────────────────────────┘
```

### 纯模块接口

```ts
export type SubsetStrategy = "random" | "byArtist" | "favorite";

export interface ISubsetItem {
    artist?: string;
    [k: string]: unknown;   // IMusicItem 的结构化子集，避免 import 类型
}

export const MIN_SUBSET_SIZE = 1;
export const MAX_SUBSET_SIZE = 999;
export const DEFAULT_SUBSET_SIZE = 20;

/** 钳制数量：null/undefined/空串/NaN/Infinity 回退默认，越界钳到边界并取整 */
export function clampSubsetSize(raw: unknown): number;

/** 注入随机源的 Fisher–Yates，返回新数组，不改入参 */
export function shuffleWithRandom<T>(items: T[], random: () => number): T[];

/** 分层抽样：按 artist 分组 → 组内随机排序 → 组间轮转各取 1 首，直到凑够 limit */
export function pickByArtist<T extends ISubsetItem>(
    items: T[], limit: number, random: () => number,
): T[];

/** 统一入口 */
export function buildSubset<T extends ISubsetItem>(
    items: T[],
    options: {
        strategy: SubsetStrategy;
        size: number;
        isFavorite?: (item: T) => boolean;
        random: () => number;
    },
): T[];
```

`buildSubset` 的语义约定：

- `size` 先过 `clampSubsetSize`；`items` 为空返回 `[]`；
- 实际返回长度 `min(size, 可用条目数)`，不做补齐、不重复；
- `favorite` 未提供 `isFavorite` 时返回 `[]`（服务层必须提供，纯模块不偷偷退化成全量）；
- `random` / `byArtist` 忽略 `isFavorite`；
- 结果中的对象**保持原引用**（不 clone），以便 `markMusicOriginSheet`
  与播放器的 `indexMap` 用同一主键定位。

### `pickByArtist` 的算法

1. 以 `artist`（`toLocaleLowerCase()` 归一，空值归入同一「未知」组）分组；
2. 各组内用注入随机源洗牌；
3. 组间轮转：第 1 轮每组取第 1 首、第 2 轮每组取第 2 首……直到凑够 `limit`；
4. 分组顺序本身也随机化，避免固定按原列表首个歌手优先。

这样在 K 远小于歌手数时，选中的 K 首来自 K 个不同歌手；K 较大时各歌手
被均匀覆盖，而不是纯随机下可能出现的某一歌手独占多数。

## 五、配置与文案

### 配置

- `playMusic.randomSubsetSize: number`（`IAppConfig` + `default-app-config.ts`，默认 20）
- 设置页「播放音乐」新增 `InputSettingItem`（`type="number"`），
  `onChange` 用 `clampSubsetSize` 钳制后写回，保证 config 类型是 number。

### i18n（三语同步，`verify:conventions` 会校验 key 集合一致）

`music_sheet_like_view` 下新增：

- `random_subset`（按钮文案）
- `subset_random`、`subset_by_artist`、`subset_favorite`（菜单项，含 `{{size}}` 插值）
- `subset_empty`（空结果提示，含 favorite 无收藏等情况）
- `subset_toast`（播放成功提示，含 `{{count}}`）

`settings.play_music` 下新增：`random_subset_size`。

项目现有文案已大量使用 `{{...}}` 插值（如「共 {{number}} 首」），沿用即可。

## 六、边界与取舍

| 取舍 | 理由 |
| --- | --- |
| 抽样源取当前可见列表而非全量 | 搜索后点「随机子集」应符合用户所见；与「播放」按钮的全量语义差异是有意的 |
| 策略只决定选集、不决定顺序 | 使其在 Shuffle 模式下依然成立，且零侵入播放器核心 |
| 不 clone 歌曲对象 | 保留原引用，`markMusicOriginSheet` / `indexMap` 才能用同一主键定位 |
| 子集为空时不替换队列 | 避免把用户的播放队列清成空队列；给 toast 说明 |
| 不补 K 首（不足时按实际数量） | 歌单本身只有 5 首时不该杜撰重复条目 |
| 来源标记沿用 `markMusicOriginSheet` | 子集中的歌仍能「定位回原歌单」；非本地歌单 `getTrackableSheetId` 返回空串，安全 no-op |
| 数量放设置项而非菜单子菜单 | 单层菜单更轻，`ContextMenu` 的 `subMenu` 依赖 hover 展开，层级交互反而更绕 |

### 共享组件影响面（护栏第 3 条）

`MusicSheetlikeView` 被 6 个页面复用：`album-view`、`music-sheet-view/local-sheet`、
`music-sheet-view/remote-sheet`、`recently-play-view`、`toplist-detail-view`，
以及 `MusicSheetlikeView/index.tsx` 自身。`Body` 只在 index 一处渲染，
新增按钮位于 `buttons` 容器内、「播放」之后、`options` 之前：

- 不改动 `options` prop，不覆盖任何使用方传入的自定义按钮；
- 所有使用方都提供 `musicList` 与 `musicSheet`（Body 必需 props），可直接用；
- `recently-play-view` 等非本地歌单的 `getTrackableSheetId` 返回空串，
  来源标记自动跳过，无副作用。

## 七、验证计划

1. `pure.test.ts`：钳制边界（null / 空串 / NaN / Infinity / 0 / 10000 / 小数）、
   洗牌不改入参、确定性随机源下结果可复现、分层抽样覆盖多歌手、
   `favorite` 缺 `isFavorite` 返回空、三种策略返回长度不超上限且不重复。
2. `npm test`（基线 821）、`npx tsc --noEmit`、`npm run verify:conventions`
   （pure 模块 53→54、三语 key 一致）、`npx eslint ./src --no-fix`（0 error）。
3. 静态验收：确认 `track-player` 零改动、无 `captureStream` / 增益 / `crossOrigin`
   触碰、ContextMenu 三项策略齐备、配置闭合。
4. `npm run package`（后台跑，约 5–8 分钟）→ 产物含新逻辑 →
   `npm run deploy:portable` → 隐私扫描（无本机路径）、`productName` / AppId 未改 →
   `npm run verify:desktop` 冒烟 7 项。
5. 提交（源码 + 设计文档 + 三语 + 产物，一件事一个 commit），推送 GitHub，
   Gitee 按约定不动；记录日志。

## 八、已知限制

- 菜单点击后的实际播放链路（ContextMenu → 队列替换）不在 CDP 冒烟覆盖范围
  （冒烟只测顶栏双击），需人工确认三种策略各点一次。
- `favorite` 策略依赖 `favoriteMusicListIds` 已由后端初始化；若应用刚启动、
  收藏集合尚未加载完，可能返回空。此时按「空结果不替换队列」处理并提示。
- 「智能」当前只有 `byArtist` 一种分散维度；`duration` / `platform` 等维度
  以及基于听歌历史的推荐，需先有数据层支撑，留待后续。
