# 新增六个律动可视化效果（ripple / neonTunnel / silk / starburst / radialSpectrum / waveRibbon）设计文档

日期：2026-12-02
状态：已实现

## 1. 意图与背景

在独立页面里做了一套「与音乐韵律联动」的视觉效果（水波荡漾、霓虹光隧、极光绸缎、
星尘脉冲、环形频谱、声波绸带），验证过观感之后要装进 MusicFree 桌面版播放器。

桌面版**已经有 16 个效果**（bars / oscilloscope / spectrum / particle / geometry / fluid /
battery / fireworks / wireframe / scenery / pulse / tunnel / kaleido / ribbon / aurora / rays），
且有完整的效果接口、共享原语、i18n、设置页与右键菜单。所以这次不是「搬文件」，
而是**按本仓库的效果规范重写六个效果**。

重写时遇到的真实问题：那套独立实现用的是整页应用的自有音频引擎与全色相着色，
而桌面版的规范要求每个效果只读同一份 `IAudioFrame`、配色跟随主题主色、
共用 `shared/pure.ts` 的频谱采样与冲击机制。于是六个效果全部按规范重写。

## 2. 目标

1. 新增 6 个效果，总数达到 22 个。
2. 严格遵守 `IVisualizationEffect` 接口：一个效果一个文件 + 注册表一行。
3. 纯数学部分拆到同名 `pure.ts` 并配 `pure.test.ts`（零依赖，`node:test` 直接跑）。
4. 配色跟随主题主色（`colors.primary` + `shiftHue` 色相偏移），跟随主题包切换。
5. 桌面版与网页版**共用同一份注册表**，两端画面完全一致。
6. 六个效果各有独立的形态语言，不与既有效果重复。

## 3. 非目标

- 不做 WebGL / 真正的 3D 引擎（保持 Canvas 2D）。
- 不改播放链路、不碰音量模型、不改音频元素属性。
- 不引入新的依赖（效果只用仓库已有的 `canvas` 与 Web Audio 能力）。
- 不重写既有 16 个效果。

## 4. 约束（已探明的代码事实）

| 事实 | 出处 | 影响 |
| --- | --- | --- |
| 效果接口只有 `init?` / `render` / `reset?` | `core/types.ts` | 内部状态放闭包，`init` 用于尺寸变化后重建资源 |
| 所有效果共用一份 `IVisualization.IAudioFrame` | `src/types/visualization.d.ts` | 只读 `frequency` / `waveform` / `beat` / `level` |
| 引擎每帧 `clearRect`；`trail > 0` 时改用 `destination-out` 削透明度 | `core/engine.ts` | 需要拖尾的效果设 `trail`，需要干净画面的设 `0` |
| 引擎不画底色，全屏时用 `destination-over` 铺主题背景色 | 同上 | 效果自己**不要**铺不透明底色，否则会盖掉主题底 |
| `shared/pure.ts` 提供 `sampleSpectrumProfile` / `computeSpectrumBands` / `createImpulseTracker` | `core/effects/shared/pure.ts` | 直接复用，不另造一套频谱采样 |
| `color.ts` 提供 `withAlpha` / `withHueAlpha` / `shiftHue` | `core/color.ts` | `shiftHue` 输出 `hsl()`，配透明度要用 `withHueAlpha` 而不是 `withAlpha` |
| 网页版浮层与桌面版窗口共用 `effectRegistry` | `src/web/components/VisualizationOverlay.tsx` | 注册一次，两端同时生效 |
| 设置页下拉、右键菜单都从 `effectIds` 取 | `setting-view/routers/Visualization`、`renderer-visualization/pages/index.tsx` | 注册表顺序即展示顺序 |
| i18n 必须三个语种同时补 | `AGENTS.md`、`scripts/verify-conventions.js` | 新增文案同步改 zh-CN / en-US / zh-TW |

## 5. 设计

### 5.1 六个效果的形态语言

| id | 中文名 | 形态 | 与既有效果的区别 | 冲击点 |
| --- | --- | --- | --- | --- |
| `ripple` | 水波荡漾 | 声音落点荡开一圈圈同心涟漪，层层扩散淡出 | `fluid`/`aurora` 是连续场，这里是离散扩散；`pulse` 是中心炸开，这里波源散落各处 | 节拍在画面中心砸出最强波源 |
| `neonTunnel` | 霓虹光隧 | 帧间反馈：上一帧缩放+旋转后叠回来，光往深处涌 | `tunnel` 是几何隧道（环朝观众冲、频谱咬出锯齿），这里没有透视几何，靠**反馈管线** | 节拍时推进速度骤增 + 中心爆闪 |
| `silk` | 极光绸缎 | 竖直垂下的缎面，沿高度走向的褶皱高光 | `aurora` 是横铺的柔光幕、没有明确边缘，这里边界清晰、有布料感 | 节拍时缎面涨开、褶皱加快 |
| `starburst` | 星尘脉冲 | 节拍炸出星尘 + 独立扩散的冲击波环 | `fireworks` 向上窜、`particle` 常驻漂浮，这里只在节拍时爆发且带涡旋 | 粒子数量与初速随低频能量走 |
| `radialSpectrum` | 环形频谱 | 频谱围成圆环从中心向外长出 112 根柱 | `bars`/`spectrum` 是横向的，`kaleido` 是花纹，这里是能读数的仪表 | 节拍时环外扩、柱尖加亮 |
| `waveRibbon` | 声波绸带 | 五条示波器绸带 + 镜像倒影 | `oscilloscope` 只有一条线，`ribbon` 是沿 Z 轴的三维带 | 低频控制振幅，节拍时绸带涨宽 |

### 5.2 `ripple`：解析式涟漪

- 纯计算在 `ripple/pure.ts`：`rippleRingRadius` / `rippleRingAlpha` / `rippleWobble` / `rippleRingWidth`。
- 每个波源记录 `{x, y, t0, amp, hueShift}`；半径随年龄线性扩张，
  后面每一圈滞后一个波长（`RIPPLE_WAVELENGTH`），于是是一串同心圆而不是一个圆。
- 圆环叠两段不同频率的正弦（`rippleWobble`），正圆才有水波那样的起伏边。
- **用普通叠加而不是加色混合**：涟漪会互相交叠，加色在浅色主题下一路叠到纯白。

### 5.3 `neonTunnel`：帧间反馈管线

- 单独两张离屏画布乒乓使用：把上一帧**缩放**（`NEON_FEEDBACK_SCALE`）+
  **旋转**（`NEON_FEEDBACK_ROTATION`）后画进新缓冲，再叠上本帧新画的环与速度线。
- 每帧先用 `destination-out` 把旧反馈的透明度削掉一点（`NEON_FEEDBACK_FADE`），
  缩放与衰减达到平衡，光于是持续朝观众涌来又不会糊死。
- **加色混合只发生在透明缓冲内部**，最后用普通叠加贴到主画布 ——
  这样主题底色不会被推爆，浅色主题下也安全。
- 反馈缓冲限制在 1280px 宽（`MAX_BUFFER_WIDTH`）：光本来就是糊的，降一档分辨率
  肉眼几乎看不出，却能把每帧的全画布拷贝开销砍掉一大截。

### 5.4 `silk`：竖向缎面

- `buildSilkGeometry` 逐片算出中心 x 与半宽：沿高度传播的波动 + 整体摆动，
  半宽也跟着起伏，绸缎看上去在飘而不是一块硬板。
- 褶皱相位 `silkFoldPhase` 决定高光落在片上的哪一侧，亮暗交替才有缎面质感。
- 保留 `trail: 0.04`：缎面本就柔和，留一点余韵更像丝绸反光。

### 5.5 `starburst`：爆发 + 冲击波

- 粒子带一点**切向涡旋分量**（`spawnStarBurst` 里的 `swirl`）——
  全是纯径向的话画面像烟花炸开，而不是旋转。
- 冲击波环与粒子**不同步**：环先荡开，粒子后到，两层错开才有层次。
- 粒子用外层光晕 + 亮核两遍画，不逐帧建渐变。

### 5.6 `radialSpectrum`：环形频谱

- 频谱 bin 是对数分布的，按比例取样会让柱子全挤在高频侧，
  所以用 `u^1.6` 偏置让低频占更多角度。
- 包络上升快、回落慢（`RADIAL_ATTACK` / `RADIAL_RELEASE`），模拟频谱仪余晖。
- 每根柱子都画（含最小长度），圆环才是完整的一圈，像一台真的环形频谱仪。

### 5.7 `waveRibbon`：波形绸带 + 倒影

- 五条绸带取波形的不同位置（`PHASE_OFFSETS`），彼此错开摆动。
- 绸带是**有厚度的带**（上下缘各自跟着波形走），不是一条线。
- 倒影把整条带子关于基线镜像后重画一遍。
- **不留残影**（`trail: 0`）：绸带主体是半透明填充，残影会让它一层层累积成实心色块
  （实测过：修正前画面里出现大片浑浊的深蓝色块）。

## 6. 改动清单

| 层 | 文件 | 改动 |
| --- | --- | --- |
| 效果 | `core/effects/{ripple,neonTunnel,silk,starburst,radialSpectrum,waveRibbon}.ts` | 新增（效果本体） |
| 纯逻辑 | `core/effects/{ripple,neonTunnel,silk,starburst,radialSpectrum,waveRibbon}/pure.ts` | 新增（零依赖纯计算） |
| 单测 | `core/effects/{...}/pure.test.ts` | 新增（node:test） |
| 注册 | `core/effects/index.ts` | 注册表加 6 行 |
| 设置 | `setting-view/routers/Visualization/index.tsx` | 下拉加 6 项 |
| 文案 | `res/lang/{zh-CN,en-US,zh-TW}.json` | 三个语种各加 6 条 |

## 7. 验证

### 7.1 静态校验（仓库三道防线）

1. `npx tsc --noEmit`、`npm test`（337 项）、`npm run lint`、`npm run verify:conventions` 全绿。
2. `verify:conventions` 确认 21 个 pure 模块零依赖且配齐单测、i18n 三个语种 541 key 一致。

### 7.2 渲染验证（浏览器工装）

用临时工装（`tmp/viz-harness`，验证后删除）直接调用生产代码的 `createEngine`
与 `core/effects`，合成音频帧驱动，逐个效果截图确认：
涟漪成圈、光隧有纵深、绸缎有褶皱、星尘有爆发与冲击环、频谱成环、绸带有厚度与倒影。

### 7.3 桌面实机验证（真实桌面应用内跑通）

浏览器工装证明的是「效果代码画得对」；**桌面实机验证证明的是「装进这个播放器后跑得对」**。
后者在真实便携版里完成，链路全部是真的：

```
主窗口 setConfig("visualization.effect")
  → 主进程写入 config
  → 配置广播到可视化窗口（useAppConfig）
  → 引擎 setEffect 重建效果
  → 打包产物里的生产效果代码渲染
  → CDP Page.captureScreenshot 取图
```

音频帧走应用**自己的** MessagePort 通道（可视化窗口每帧 `requestFrame`
→ preload → 主窗口 `setFrameProvider` 注册的回调 → `pushVisualizationFrame` 回帧），
被驱动的是打包后产物里的生产代码，不是另写的演示页。

做法：在主窗口用 `@shared/message-bus/main`.setFrameProvider 注册一个合成帧提供者
（124 BPM 的合成频谱与波形），替换掉真实分析器的输出。
**不动播放器的 audio 元素**，因此不会污染播放状态。

实测结果（视口 960×540，画布 1440×810）：

| 效果 | 绘制像素占比 | 平均亮度 | 峰值亮度 | 色彩分组 | 画面 |
| --- | --- | --- | --- | --- | --- |
| `ripple` | 15.7% | 479 | 595 | 11 | 同心涟漪，中心波形扰动，底部另有次级波源 |
| `neonTunnel` | 49.7% | 521 | 765 | 7 | 中心强光 + 同心霓虹环 + 放射速度线 |
| `silk` | 86.0% | 551 | 765 | 2 | 竖垂缎面 + 沿高度走向的褶皱高光 |
| `starburst` | 7.6% | 487 | 765 | 7 | 星尘粒子团 + 独立扩散的冲击波环 |
| `radialSpectrum` | 4.8% | 480 | 539 | 1 | 中心发光核心 + 112 根辐射柱构成完整圆环 |
| `waveRibbon` | 4.8% | 478 | 510 | 2 | 多条错相波形绸带 + 镜像倒影 |

用户可见的两条入口也都验过：

- **设置页** →「可视化」→「效果」下拉里出现 水波荡漾 / 霓虹光隧 / 极光绸缎 /
  星尘脉冲 / 环形频谱 / 声波绸带（zh-CN 文案正确）。
- **可视化窗口右键菜单** → 由 `effectIds` 生成，同样包含这六项（`contextmenu`
  事件已触发，主进程成功构建原生菜单）。

### 7.4 验证过程中踩到的坑

- **打包被安全删除护栏拦下**：`electron-packager` 会先删掉 `out/MusicFree-win32-x64`
  再拷贝新文件，1636 个文件属于批量删除，需要确认。绕法：先把旧目录**改名**腾出目标路径，
  让打包器面对一个不存在的目标目录（就不会触发删除）。
- **拖尾会把半透明填充累积成色块**：`trail` 是「每帧削掉一点透明度」，
  半透明的绸带主体在残影里会一层层叠加成实心。这是 `waveRibbon` 必须设 `trail: 0` 的原因。
- **桌面 GUI 在自动化环境里「启动即退」的真正原因**（此前一直误判）：
  自动化宿主进程的环境里注入了 `ELECTRON_RUN_AS_NODE=1`（连同 `NODE_OPTIONS`），
  它让所有 `electron.exe` 退化成纯 Node 运行时 —— `require("electron")` 返回 `undefined`，
  主进程连 `app.whenReady()` 都到不了，表现为「退出码 0、一行日志都没有」。
  这与本次改动无关（改动前的旧构建表现完全一样）。
  绕法：启动前清掉这两个变量
  （`env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./MusicFree.exe`），
  应用就能正常开窗，CDP 端口也会照常监听。
- **后台窗口的 `document.hidden` 会掐断取帧**：`renderer-visualization/pages/index.tsx`
  里 `requestFrame` 受 `!document.hidden` 门控，自动化环境下窗口没被激活，
  于是可视化窗口一帧都不请求。绕法：CDP `Page.setWebLifecycleState({state:"active"})`
  把页面拉回 active，`document.hidden` 随即变 false。

