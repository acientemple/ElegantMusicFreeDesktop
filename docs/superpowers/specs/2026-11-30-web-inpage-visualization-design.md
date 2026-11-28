# 网页版页内音乐可视化 设计

> 日期：2026-11-30
> 目标：把桌面版的「音乐可视化」搬进网页播放器，保持两端行为一致。

## 背景

桌面版把音乐可视化做成一个**独立窗口**（`src/renderer-visualization/`）：
无边框、置顶、480×300，只有一块 canvas，没有任何交互控件。
开关与效果选择都在主窗口的播放条和设置页里做。

浏览器没有多窗口能力，这套「独立窗口」在网页端无法成立。
批次 1 索性把播放条上的可视化按钮在网页端整个隐藏了 —— 功能缺失。

本设计把它改成**页内浮层**：覆盖在播放器上方的一层 canvas，
开关仍然在播放条和设置页里，效果仍然用同一份 `visualization.effect`。

## 复用边界

页内浮层与桌面版独立窗口**共用同一份渲染代码**，只有「帧从哪来」不同：

| 部件 | 位置 | Web 端处理 |
| --- | --- | --- |
| 效果引擎 | `src/renderer-visualization/core/engine.ts` | 原样复用 |
| 8 个效果 | `src/renderer-visualization/core/effects/*` | 原样复用 |
| 主题色解析 | `src/renderer/core/visualization/theme-colors.ts` | 原样复用 |
| 音频分析器 | `src/renderer/core/visualization/analyzer.ts` | 原样复用 |
| 启动服务 | `src/renderer/core/visualization/index.ts` | 原样复用 |
| 取帧通道 | 桌面版走 IPC，网页版走页内 message-bus | 形状已兼容 |

`src/web/message-bus.ts` 早就实现了 `setFrameProvider` / `requestFrame` /
`pushVisualizationFrame` / `subscribeVisualizationFrame`，
形状与 `src/shared/message-bus/renderer/main.ts` 期待的完全一致，
所以 `startVisualizationService()` 在网页端**一行都不用改**。

## 数据流

```
trackPlayer.mediaElement (HTMLAudioElement)
   │  captureStream()                      ← 策略 A，不介入播放链路
   ▼
audioAnalyzer (AnalyserNode)
   │  readFrame()
   ▼
messageBus.setFrameProvider → requestFrame() → pushVisualizationFrame(frame)
   ▼
VisualizationOverlay → subscribeVisualizationFrame → engine.render()
```

与桌面版唯一的差别是最后一段：桌面版跨越进程边界（IPC），
网页版在同一页面内直接派发。

### 为什么网页端能用 captureStream

网页版的音源地址是 `/api/proxy?url=...`，**与页面同源**，
`captureStream()` 不会被跨域策略拦下。
桌面版直连 CDN 时是跨域的，策略 A 会抛 `SecurityError`，
落到策略 B（仅同源 `blob:` 可用），最后判定 `unsupported`。
这是两端本来就存在的差异，不在本次范围内。

### 降级提示

`frame.state === "unsupported"` 时暂停绘制并显示「此音源无法可视化」。
`idle`（还没开始播 / 换歌中）不提示 —— 否则每首歌加载时都会闪一次错误。

## 新增

- `src/web/components/VisualizationOverlay.tsx` —— 页内浮层
- `src/web/components/visualization-store.ts` —— 浮层显示状态（跨组件共享）
- `config/webpack.web.config.ts` —— 加 `@renderer-visualization` 别名

## 改动

- `src/web/bootstrap.ts` —— 调用 `startVisualizationService()`
- `src/web/app.tsx` —— 挂载 `<VisualizationOverlay/>`
- `src/renderer/components/MusicBar/widgets/Extra/index.tsx`
  —— 网页端显示可视化按钮，改为切换页内浮层
- `src/renderer/pages/main-page/views/setting-view/routers/Visualization/index.tsx`
  —— 网页端开关改为控制页内浮层
- `src/common/constant.ts` —— `zIndexLevels` 增加 `visualization`

## 交互

- 播放条上的「可视化」按钮：切换浮层显隐，状态写回 `visualization.enabled`
- 设置页的「启用可视化」勾选框：同样控制浮层显隐（两端共用同一个配置键）
- 效果下拉框：共用 `visualization.effect`，`random` 表示每首歌随机轮换

## 层级

浮层必须盖住播放条（4000），但不能盖住播放队列面板（10000）与操作弹窗（10010），
否则在 karaoke / 编辑信息弹窗打开时会被浮层糊住。

取 `zIndexLevels.visualization = 5000`。

## 样式

浮层是全屏的半透明遮罩 + 一块居中的 canvas：

```
┌──────────────────────────────┐
│  [关闭]                       │
│      ┌────────────────┐      │
│      │                │      │
│      │    canvas      │      │
│      │                │      │
│      └────────────────┘      │
└──────────────────────────────┘
```

canvas 尺寸按窗口比例自适应（16:9，最大 960×540），高斯背景模糊衬底。

## 验证

- 单元测试：引擎与效果已有测试，页内浮层不需要新增
- 浏览器实测：
  1. 播放条出现「可视化」按钮
  2. 点击后浮层出现，canvas 随音乐起伏
  3. 效果下拉切到 `bars` / `particle` 等，画面随之改变
  4. `random` 模式换歌后效果轮换
  5. 关闭浮层后播放条按钮高亮状态同步
  6. 设置页勾选/取消勾选与浮层显隐同步
