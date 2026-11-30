# 顶栏空白处：双击跳到当前歌单的开头 / 结尾

> 日期：2026-12-01
> 目标：桌面版顶栏「搜索框右边的空白处」双击一下，
> 就在**当前浏览的歌单**的第一首与最后一首之间切换。

## 背景

顶栏（`src/renderer/components/Header/index.tsx`）是主窗口的标题栏。
桌面版窗口无边框（`frame: false`），整个 `.header-container` 挂着
`-webkit-app-region: drag`，靠它拖动窗口。

结构是：

```
[ logo | 导航 | 搜索框 ]              [ 星星 | 主题 | 设置 | 窗口按钮 ]
└──────────── .left-part ────────────┘   └──── .right-part ────┘
                    ↑ 中间这一段空白 = .left-part 与 .right-part 之间的空隙
```

用户想在这段空白上**双击**，快速跳到当前歌单的开头 / 结尾。

> 澄清：「当前歌单」指的是**正在浏览的那张歌单**（页面上正显示的歌曲列表），
> 不是「当前播放的那首歌所在的歌单」，也不是播放队列。

## 难点一：拖动区收不到鼠标事件

Electron 的 `-webkit-app-region: drag` 区域**不派发鼠标事件**，
所以空白处现在是拖窗口的，不能同时是点击目标。

要把这块变成点击目标，就得先把拖动能力搬走。

### 方案对比

| 方案 | 做法 | 结论 |
| --- | --- | --- |
| A | 空白处改成 `no-drag`，自己在渲染进程里判断「点击还是拖动」，拖动时用 IPC 移动窗口 | 采用 |
| B | 保留 drag，另找一块能点的地方 | 不符需求（用户指定的就是这块空白） |
| C | 用 `injectHandler` 那套全局拖动兜底 | Windows 上不生效（它只在非 win32 启用） |

## 难点二：双击与拖动要区分开

空白处同时承担两个职责：拖窗口、双击跳转。

- **拖动判定**：位移超过阈值（4px）就算拖动，按增量调 `moveWindow`；
  没超过才算一次「点击」。
- **双击判定**：浏览器自带的 `dblclick` 在拖动之后也可能补发，
  所以自己按「时间间隔（500ms）+ 位置差（8px）」判定。

拖动增量必须用 `screenX/screenY` 而不是 `clientX/clientY`：
窗口被自己移动之后 client 坐标会跟着变，拿它算增量会跟窗口位移「追着跑」，
窗口会飘。屏幕坐标不受窗口移动影响。

> 副作用：空白处不再是系统级拖动区，拖动手感比原生略逊；
> 但拖动能力没有丢 —— 在这块按住鼠标拖，照样能拖窗口。

## 方案

### 1. 主进程：按增量移动窗口

`src/shared/window-drag/main.ts` 新增 `move-window` IPC：

```ts
ipcMain.on("move-window", (_evt, delta) => {
    // 按增量移动当前窗口
});
```

`preload.ts` 暴露 `moveWindow(delta)`，
`renderer.ts` 导出同名函数（网页版没有这个能力，空操作）。

### 2. 跳转指令

新增 `src/renderer/core/sheet-jump/`：

- `pure.ts`（零依赖，可被 `node:test` 直接加载）
  - `SheetJumpPosition`：`"head" | "tail"`；
  - `INITIAL_SHEET_JUMP_POSITION`：初始是 `"tail"`，于是第一次双击跳到开头；
  - `nextJumpPosition(current)`：两头交替；
  - `isDragBeyondThreshold(dx, dy, threshold)`：拖动判定；
  - `isDoubleClick(prev, current, interval, distance)`：双击判定。
- `index.ts`
  - `Store` 存 `{ position, route, nonce }`，`nonce` 用来触发订阅方；
  - `requestSheetJump(route, position)`：下指令；
  - `getNextSheetJumpPosition()`：下一次该跳哪一头；
  - `useSheetJumpTarget()`：订阅。

**指令里带路由**：只有当前路由上的列表才响应 ——
同一个页面上可能挂着多个列表（比如下载页），别都跟着跳。

### 3. 列表响应

`src/renderer/components/MusicList/index.tsx` 订阅指令，
滚到队首（index 0）或队尾（index `length - 1`）。

两个序号把「只跳一次」卡住：

- `mountedNonceRef`（挂载时的指令序号）：挡住「下完指令又切走、切回来」的重复触发；
- `handledNonceRef`（已响应的序号）：挡住列表内容变化
  （远端歌单又翻了一页）时的重复触发。

滚动用 `behavior: "auto"`（瞬时），用户要的是「快速定位」。

长列表能一次滚到末尾，靠的是列表末尾那个
`.music-list--virtual-spacer` 占位块（`MusicList/index.tsx`）：
它把容器高度撑到整个列表的长度，所以 `scrollToIndex(n-1)` 不会被截断。

### 4. 单击不做事

单击空白处什么也不发生，只有双击才跳转 —— 免得误触。

## 影响面

- 网页版：移动端断点下搜索框已经占满，`.header-blank` 直接 `display: none`；
  桌面宽度下可双击、无拖动（网页没窗口可拖）。
- 语言包：`app_header.sheet_jump`（tooltip），三个语种同步补。
- 主题包不受影响：`.header-blank` 没有颜色，没有视觉变化。

## 已知边界

- **远端歌单只跳到「已加载部分」的末尾**：远端歌单是分页加载的
  （`usePluginSheetMusicList`），最后一页还没拉下来时，
  跳到的是当前已加载列表的末尾，底部仍有「加载更多」。
- **列表还在加载时双击无效**：首屏没加载完时 `MusicList` 还没挂载，
  指令没人接；等加载完再双击即可。

## 验证

- `src/renderer/core/sheet-jump/pure.test.ts`：七条单测
  （交替、第一次跳开头、拖动阈值 ×2、双击判定 ×3）；
- `npm test` / `npx tsc --noEmit` / `npx eslint ./src --fix`；
- 桌面版手动验收：双击空白处能在当前歌单的开头 / 结尾之间切换，
  拖空白处能拖窗口。
