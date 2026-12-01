# 远端歌单分页补齐：双击跳到整张歌单真正的最后一首

> 日期：2026-12-01
> 目标：双击顶栏空白处时，把远端歌单剩余分页全部加载完，
> 再跳到**整张歌单真正的最后一首**（而不是「已加载部分的最后一首」）。

## 背景

上一版（`2026-12-01-header-sheet-jump-design.md`）做的是：
双击顶栏空白处，在当前浏览歌单的开头 / 结尾之间切换。

那版的设计文档里写明了两个已知边界：

- **远端歌单只跳到「已加载部分」的末尾** —— 远端歌单是分页加载的，
  最后一页还没拉下来时，跳到的是当前已加载列表的末尾，底部仍有「加载更多」；
- **列表还在加载时双击无效**。

第一个边界正是这次要补的：**「最后一首」必须是真的最后一首**。

## 三个层面的问题

「跳到最后一首」看起来是一行代码的事，实际有三层独立的障碍叠在一起。
只解决最外面一层，功能仍然是坏的。

### 第一层：判定逻辑 —— 什么时候才该滚

远端歌单的状态不是「有 / 没有」，而是三态：

| 状态 | 含义 | 跳到结尾该做什么 |
| --- | --- | --- |
| `loading` | 正在请求某页 | 等着，别动 |
| `partial` | 还有下一页没拉 | **先把剩下的页补齐** |
| `complete` | 全部拉完 | 滚到 `length - 1` |

跳到开头（`head`）永远不需要等 —— 第一首一定是加载好的。

这个判定抽成纯函数 `decideSheetJump(position, loadState, totalCount)`，
返回 `{ shouldLoadMore, targetIndex }`，零依赖、可被 `node:test` 直接加载。

### 第二层：数据 —— 怎么把剩下的页拉下来

`MusicList` 拿得到 `onPageChange`（触发「加载更多」），但拉页是**异步**的：
调一次 `onPageChange` 只是发起请求，数据要等下一轮才到。

所以补齐是个「等—看—再等」的循环：

```
shouldLoadMore → 调 onPageChange() → 列表长度变了 → 重算判定 → …
```

**怎么判断「这一页没加载出来」？**
用一个 ref 记住上次补加载时列表有多长（`loadRequestCountRef`）。
如果这次补加载之后长度**没变**，说明请求多半失败了（接口挂了、token 过期），
此时不能再重试 —— 否则会一直打接口。
这时就按已经加载出来的内容跳到末尾（退一步也比卡死好），
并把 `handledNonceRef` 置上，让这次跳转收尾。

### 第三层：滚动 —— 为什么滚不到底

这一层是本次调试里最花时间的：**数据都加载完了，滚到底还是停在半路。**

根因在 `src/hooks/useVirtualList.ts`：

```ts
// 改之前
const [totalHeight, setTotalHeight] = useState<number>(data.length * estimateItemHeight);
useEffect(() => {
    setTotalHeight(data.length * estimateItemHeight);
    scrollHandler();
}, [data]);
```

`totalHeight` 是 `useState` + `useEffect` 写的，
**比数据晚一轮提交**：数据涨到 177 首的那一帧，容器高度还是旧的 150 首。
这时去滚到底，会被按旧高度截断。

实测差值：913px = 末页 27 首 × 33.8px/行 —— 正好是「最后一页没算进去」。

改成派生量：

```ts
const totalHeight = useMemo(() => data.length * estimateItemHeight, [data.length, estimateItemHeight]);
```

effect 里只留 `scrollHandler()`。

> 这个问题不只影响歌单跳转 —— **播放队列面板**用的是同一个 `useVirtualList`，
> 同样会被按旧高度截断。改成派生量之后两边一起好了。

## 顺带修掉的两个历史 bug

新功能把远端歌单的代码路径照亮了，照出两个**早就存在**的 bug
（跟这次需求没关系，但会让补分页根本不可能成功）：

### bug 1：用链接打开远端歌单会崩

`src/renderer/pages/main-page/views/music-sheet-view/remote-sheet/hooks/usePluginSheetMusicList.ts`：

```ts
platform: originalSheetItem.platform,   // originalSheetItem 可能是空的
```

`originalSheetItem` 是「从搜索结果点进去」时才带的；
直接用 URL 打开远端歌单时它是空的 → 整页崩。
改为 `originalSheetItem?.platform ?? platform`。

### bug 2：翻页永远停在第 1 页

同一文件里判断「是不是换了一张歌单」：

```ts
if (!isSameMedia(currentSheetItemRef.current, originalSheetItem)) { /* 重置到第 1 页 */ }
```

同样拿 `originalSheetItem` 比。URL 打开时它是空的 → 每次翻页都判定成
「换了歌单」→ 每次都重置回第 1 页 → **列表永远长不大**。

改为拿「当前这张」跟**路由上的** platform/id 比：

```ts
const isNewSheet =
    currentSheetItemRef.current?.platform !== platform ||
    currentSheetItemRef.current?.id !== id;
```

## 状态翻译放在哪一层

`pure.ts` 不能 import 别名（`node:test` 解析不了 `@/`），
而 `RequestStateCode` 在 `@/common/constant` 里。

所以：

- `pure.ts` 用字符串字面量 `"loading" | "partial" | "complete"`；
- `index.ts` 提供 `toSheetLoadState(state?: RequestStateCode): SheetLoadState` 做翻译。

翻译层和纯判定层分开，纯判定层保持零依赖。

## 判定逻辑放哪：MusicList 里

判定放在 `MusicList`（而不是 Header）里：

- 列表才知道自己的加载状态和长度；
- 指令里带 `location.pathname`，只有当前路由上的这个列表响应 ——
  同一页面上可能挂着多个列表，别都跟着跳。

## 影响面

- **本地歌单**：不分页，`state` 恒为 `complete`，行为与上一版一致（直接滚到末行）。
- **网页版**：共用渲染层代码，自动生效。
- **超大歌单**：补齐会产生连续请求（每页 50 首，1000 首 ≈ 20 次）——
  这是「跳到真正的最后一首」的必然代价，是用户明确要求的行为。
- **接口失败**：按已加载内容跳到末尾，不卡死、不无限重试。

## 验证

- `src/renderer/core/sheet-jump/pure.test.ts`：12 条单测
  （新增 5 条覆盖 `decideSheetJump`：跳开头不等 / 结尾未加载完先补齐 /
  加载中等待 / 已完整滚末行 / 空列表落第一行）；
- 线上实测：酷我远端歌单 2867496601（177 首 / 每页 50）
  - 第一次双击 → 队首；
  - 第二次双击 → 自动补齐全部 4 页（列表 50 → 177，底部变「到底啦」）
    → `scrollTop` = 5925 = maxScroll，末行 index 176「反方向的钟」= 真正的最后一首；
- 回归：本地歌单双击（队首 246 / 队尾 28233 = max，末行「7 Years」）✓；
  播放队列面板（`innerHeight` 19671.6px = 582 × 33.8，滚到底末行「Pompeii」）✓。

## 顺带产出的东西

调试过程中发现「加新功能会引入回归」是个结构性问题，
这次一并做了三层防线（约定校验脚本 + 桌面版冒烟 + 护栏文档），
详见 `docs/architecture/feature-guardrails.md`。
