# 顶栏空白处：跳到播放列表的开头 / 结尾

> 日期：2026-12-01
> 目标：桌面版顶栏「搜索框右边的空白处」变成可点击区，
> 点一下就在播放队列的开头与结尾之间切换。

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

用户想在**这段空白**上点一下，快速把播放队列定位到开头 / 结尾。

## 难点：拖动区收不到鼠标事件

Electron 的 `-webkit-app-region: drag` 区域**不派发鼠标事件**，
所以空白处现在是拖窗口的，不能同时是点击目标。

要把这块变成点击目标，就得先把拖动能力搬走。

### 方案对比

| 方案 | 做法 | 结论 |
| --- | --- | --- |
| A | 空白处改成 `no-drag`，自己在渲染进程里判断「点击还是拖动」，拖动时用 IPC 移动窗口 | 采用 |
| B | 保留 drag，另找一块能点的地方 | 不符需求（用户指定的就是这块空白） |
| C | 用 `injectHandler` 那套全局拖动兜底 | Windows 上不生效（它只在非 win32 启用） |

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

### 2. 渲染进程：自己区分「点击」与「拖动」

顶栏空白处（新增 `.header-blank`）改成 `-webkit-app-region: no-drag`，
用指针事件自己判定：

- `pointerdown`：记下起始的**屏幕坐标**，捕获指针；
- `pointermove`：位移超过阈值（4px）就算拖动，按增量调 `moveWindow`；
- `pointerup`：没拖过才算点击。

**必须用 `screenX/screenY` 而不是 `clientX/clientY`**：
窗口被自己移动之后 client 坐标会跟着变，拿它算增量会跟窗口位移「追着跑」，
窗口会飘。屏幕坐标不受窗口移动影响。

> 副作用：空白处不再是系统级拖动区，拖动手感比原生略逊；
> 但拖动能力没有丢 —— 在这块按住鼠标拖，照样能拖窗口。

### 3. 跳转指令

新增 `src/renderer/core/play-list-jump/`：

- `pure.ts`（零依赖，可被 `node:test` 直接加载）
  - `PlayListJumpPosition`：`"head" | "tail"`；
  - `INITIAL_JUMP_POSITION`：初始是 `"tail"`，于是第一次点击跳到开头；
  - `nextJumpPosition(current)`：两头交替；
  - `isDragBeyondThreshold(dx, dy, threshold)`：拖动判定。
- `index.ts`
  - `Store` 存 `{ position, nonce }`，`nonce` 用来触发订阅方；
  - `requestPlayListJump(position)`：下指令；
  - `getNextPlayListJumpPosition()`：下一次该跳哪一头；
  - `usePlayListJumpTarget()`：订阅。

顶栏点击时：先 `requestPlayListJump()`，队列面板没开着就 `showPanel("PlayList")`。

### 4. 队列面板响应

`src/renderer/components/Panel/templates/PlayList/index.tsx` 订阅指令，
滚到队首（index 0）或队尾（index `length - 1`）。

两个细节：

- **跳转指令优先于「滚到当前歌曲」**。面板常常就是为了响应那次跳转才打开的，
  挂载时再滚到当前歌曲会把用户要的起点顶掉 —— 所以挂载时若已有指令，
  就不抢位置。
- **用 `nonce` 去重**。队列长度变化时 effect 会重跑，
  但不该重复跳 —— 记录已响应的 `nonce`，跳过一次就不再跳。

滚动用 `behavior: "auto"`（瞬时），用户要的是「快速定位」。

## 影响面

- 网页版：移动端断点下搜索框已经占满，`.header-blank` 直接 `display: none`；
  桌面宽度下可点、无拖动（网页没窗口可拖）。
- 语言包：`app_header.play_list_jump`（tooltip），三个语种同步补。
- 主题包不受影响：`.header-blank` 没有颜色，没有视觉变化。

## 验证

- `src/renderer/core/play-list-jump/pure.test.ts`：四条单测
  （交替、第一次跳开头、阈值以下算点击、达到阈值算拖动）；
- `npm test` / `npx tsc --noEmit` / `npx eslint ./src --fix`；
- 桌面版手动验收：点空白处能切换开头 / 结尾，拖空白处能拖窗口。
