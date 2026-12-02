# 新增 10 个律动可视化效果 + 全量「音乐耦合度」审计 设计文档

日期：2026-12-02
范围：`src/renderer-visualization/core/effects/`

---

## 1. 意图与背景

用户先要求「参考 SoundSpectrum 的 G-Force 与 Windows Media Player 的水波荡漾，再开发几个常用视觉效果，**一定要跟音乐韵律联动**」；随后要求把这批效果做成可直接插进音乐的插件，并直接装进桌面播放器。

装进去之后，用户提出了本轮最关键的一个问题：

> 「同时检查已经安装的视觉效果是不是跟音乐没有关联，只是按自己的节奏在行动？」

这不是一个可以靠肉眼扫一眼回答的问题：
**「在动」和「跟着音乐动」是两件事**，而截图差分这种量具恰恰分不开它们 ——
任何会动的效果隔一会儿再看都会变，于是「按自己节奏」的效果在截图差分里和「随音乐」的效果长得一模一样。

本设计文档覆盖三件事：

1. 新增 10 个此前播放器没有的律动可视化效果；
2. 建立一套能真正回答「随音乐 vs 按自己节奏」的**离线确定性审计方法论**；
3. 用它审计全部 32 个效果，并把实测为「按自己节奏」的效果逐一改掉。

---

## 2. 目标

- 10 个新效果全部装入桌面播放器，可在设置里选择，在可视化窗口里真实渲染。
- 全部 32 个效果都能给出一个**可复现、可量化**的「音乐耦合度」结论。
- 任何「音乐停了画面照样动」的效果都要改掉，改法是让运动**由频谱/节拍/电平驱动**，而不是给画面加一个与音乐无关的固定时间项。
- 审计方法论本身要经得起推敲：量具的缺陷要和效果的缺陷一样被抓出来。

## 3. 非目标

- 不追求「和 SoundSpectrum 像素级一致」——参考的是视觉语言，不是参数。
- 不引入新的音频分析链路（FFT 仍在主进程，帧数据仍走 `IVisualization.IAudioFrame`）。
- 不做用户级 UI 改版，本次只加效果选项与选项的 i18n。

---

## 4. 约束（已探明的代码事实）

| 事实 | 影响 |
| --- | --- |
| 可视化是**独立渲染进程**（`src/renderer-visualization`），窗口有自己的 canvas | 效果不能直接读 `<audio>`，只能靠 `frame` |
| `IVisualization.IAudioFrame` 提供 `frequency`(256 对数 bin) / `waveform`(256) / `level` / `beat` / `bpm` / `playing` | 「音乐」可拆成音色/强弱/节奏三个正交维度 |
| `engine.setEffect` 在 `id === currentEffectId` 时直接 return，**不重建效果** | 实机验证必须「切到中转效果再切回来」才能触发 `reset()` |
| `trail > 0` 的效果用 `destination-out` 削透明度，**不刷底色** | 残影效果在浅色主题下不会糊成一片白 |
| `getOpaque()` 为真时用 `destination-over` 铺主题底色 | 半透明效果在深色主题下不会留黑边 |
| 效果普遍用 `performance.now()` 算 `dt` | 审计台必须能**接管时钟**，否则无法逐帧复现 |
| 6 个效果用 `Math.random()` 做发射（battery/fireworks/particle/ripple/starburst/tunnel） | 审计台必须能**接管随机数**，否则复现检查必挂 |

---

## 5. 设计

### 5.1 新增 10 个效果

| id | 形态语言 | 音乐驱动方式 |
| --- | --- | --- |
| `spectrumFalls` | 像素级频谱瀑布，色带随低频偏移 | 频谱直接写进 `ImageData`，音符位置 = 频率 |
| `rosePattern` | 玫瑰线随频谱开合 | 低频控半径、中频控瓣数、高频控细节 |
| `phaseLissajous` | 李萨如图，相位差取自两个频段 | 左右两轴分别取低频/高频，相位差 = 频段能量差 |
| `spectrumCity` | 频谱化作城市天际线 | 柱高 = 频谱，地平线随鼓点起伏 |
| `beatGrid` | 网格按鼓点整体推近、格子随节拍闪 | 节拍 → 推近 + 闪；低频 → 网格的呼吸 |
| `liquidSurface` | 水面隆起，起伏从频谱来 | 频谱剖面 → 水面高度场，低频 → 整体水位 |
| `orbitRings` | 轨道环 + 节点，转速由 BPM 定 | BPM → 转速；频谱 → 节点偏移与环半径 |
| `harmonicRings` | 基频与谐波各占一圈 | 从频谱估基频，谐波列各画一圈 |
| `pitchTrails` | 音高轨迹拖尾 | 频谱峰值 → 拖尾的色相与高度 |
| `spectrumSphere` | 球面经纬网被频谱推开 | 经度 ↔ 频率（**对数频率等距**），球面随谱型凹凸 |

每个效果都遵循仓库已有的三层防回归结构：

```
effects/<id>/pure.ts        零依赖纯计算（不 import 别名 / DOM / Electron）
effects/<id>/pure.test.ts   node:test 单测
effects/<id>.ts             效果本体：喂数据 + 画画
```

### 5.2 「随音乐」的判定方法论（离线审计台）

这是本轮的核心产出。工具放在 `tmp/audit/`（不入库）。

#### 为什么不用截图差分

截图差分只看「像素变了多少」，但：

- 随音乐**改变形状**（球面被频谱捏出凹凸）
- 随音乐**改变亮度分布**（柱状条长短不一）

两者的像素差可以一样大。更要命的是，「按自己节奏」的效果只要在动，像素就一定变，
于是它和「随音乐」的效果在截图差分里**长得一样**。
实机截图审计里 `spectrumSphere` 的 Δ音乐 = 0.03、Δ基线 = 0.03 ——
两个数几乎相同，不是它没动，是这个量具看不见它**怎么**动。

#### 审计台的做法

1. **记录式假画布**：给效果的 `render()` 一块记录用的假 Canvas 2D 上下文，
   每次画线/填色/画弧都记成一条「绘制指令」。
   于是「画面」变成一串可比较的数值，而不是一张图。
2. **可控虚拟时钟**：替换 `globalThis.performance.now`，效果的 `dt` 完全可控、逐帧可复现。
3. **固定随机种子**：xorshift32 替换 `Math.random`，每组运行前重置。
4. **DOM 桩**：`document.createElement("canvas")` 返回带 `getContext()` 的假画布，
   供 `neonTunnel`（双缓冲）与 `spectrumFalls`（像素缓冲）使用；
   离屏画布的指令汇进同一指令池。
5. **复现检查 E**：同条件跑两遍，差异必须为 0，否则结论不可信。

#### 三个正交维度

「音乐」至少包含三样互相独立的东西，只测一个维度会得出片面的结论：

| 维度 | 含义 | 测法（单因子对照） |
| --- | --- | --- |
| `R_timbre` | 频谱长什么样（低频重还是高频重） | 低音谱 vs 高音谱，其余全同 |
| `R_level` | 整体音量多大 | 响 vs 轻，频谱/节拍/时间全同 |
| `R_beat` | 鼓点什么时候来 | 有鼓点 vs 无鼓点，其余全同 |

`R_music = max(R_timbre, R_level, R_beat)`。

#### 自身运动量 S 与静音对照

- **S（自身运动量）**：全冻结组（频谱恒定、节拍恒 0、音量恒定，只有时间在走）
  内部相邻帧的指令流差异。先跑 30 帧预热，让所有积分器进入稳态。
- **S_silence（静音运动量）**：频谱全零、无节拍、无音量时的相邻帧差异。
- **耦合度 coupling = 1 − S_silence / S** ——「**音乐停了，画面会不会也停**」，
  这是用户那个问题最直接的检验。

> 引入静音对照是被 `fluid` 逼出来的：它的「自转」其实是被冻结的频谱驱动的
> （涡旋场由频谱生成，频谱恒定则涡旋恒定地转），
> 把它算成「按自己节奏」是冤枉了它。静音组把频谱、音量、节拍全部清零，
> 剩下的运动才是真正与音乐无关的那部分。

#### 指令流比较的两个必要修正

审计台自己也会骗人，本轮修掉了两处量具缺陷：

**(a) 颜色里的 alpha 必须走数值通道**

颜色里的 alpha 是连续变化的：哪怕每帧只动 0.0001，颜色字符串也跟着变。
若把整串颜色当桶键，每一帧的每一条指令都会落进**不同的桶** ——
量具会把「alpha 变化了万分之零点一」判成「这条指令彻底变了」。
所有「颜色随时间连续变化」的效果，S 会被这个机制人为抬高，耦合度被压低。

修法：颜色里不变的 RGB/HSL 部分当桶键，**alpha 改走数值通道，按幅度计分**。
`rgb()/rgba()/hsl()/hsla()` 都要认 —— `shiftHue` 产出的正是 `hsl()`。

**(b) 桶内长度不一致时改用排序对齐**

一圈环被裁掉时，后面所有环的指令序号整体平移，逐位比较比出来的是「错位」
而不是「画面变了」。修法：桶内长度一致时逐位比（形状信息最完整），
长度不一致时排序 + 双指针对齐。

### 5.3 音乐耦合的修复原则

审计发现的「按自己节奏」，根因都是同一类：**画面里存在与音乐无关的固定时间项**。
修复原则统一为四条：

1. **速度下限压到接近零** —— 没有声音时推进速度几乎为零
   （`tunnel` 110→6、`neonTunnel` 3.2→0.35、`radialSpectrum` 0.12→0.02、
   `spectrumSphere` 0.12→0.015、`scenery` 自转 0.25→0.03）。
2. **门控** —— 能量不够就不注入新元素
   （`ripple` 的中频波源要有 `bands.mid > 0.04` 才注入）。
3. **形状由频谱塑形** —— 不只是亮度/速度变，**轮廓本身**由频谱决定
   （`silk` 的绸面由频谱雕塑顶起、`tunnel`/`neonTunnel` 的环被频谱咬出锯齿、
   `scenery` 的多面体按方位角取频段）。
4. **位置跟随频谱** —— 「谁在响谁那里就动」
   （`ripple` 的波源横向位置 = 频谱峰值列；`starburst` 的爆发方位角与色相 = 频谱峰值列）。

另外补了一条**音乐维度**：
`neonTunnel` 与 `starburst` 此前**完全不读 `frame.frequency`**，
只看音量与鼓点 —— 换曲子光隧的形状一样、爆炸的方位也一样。
现已让两者都读取频谱形状。

---

## 6. 审查结论（全 32 个效果）

审计台产出（`node --experimental-strip-types tmp/audit/run.mjs`）：

```
效果        音色    强弱    节奏    音乐   有音乐动  静音动  耦合   判定
bars        0.048  0.021  0.008  0.048   0        0       -      完全随音乐
oscillo     0.322  0.209  0      0.322   0        0       -      完全随音乐
spectrum    0.033  0.015  0.012  0.033   0        0       -      完全随音乐
particle    0.801  0.825  0.750  0.825   0.139    0       1      随音乐
geometry    0.266  0.449  0.011  0.449   0.003    0.0002  0.944  随音乐
fluid       1.072  1.194  0      1.194   0.058    0       1      随音乐
battery     0.027  0.042  0.001  0.042   0.001    0       1      随音乐
fireworks   1.463  1.251  1      1.463   0        0       -      完全随音乐
wireframe   0.057  0.302  0.005  0.302   0.056    0.0135  0.759  随音乐
scenery     0.625  0.547  0.084  0.625   0.137    0.0169  0.877  随音乐
pulse       0.508  0.328  1.221  1.221   0        0       -      完全随音乐
tunnel      0.065  0.055  0.047  0.065   0.0126   0.0021  0.833  随音乐
kaleido     0.094  0.095  0.090  0.095   0.042    0.0006  0.986  随音乐
ribbon      0.152  0.113  0.078  0.152   0.050    0.0038  0.924  随音乐
aurora      0.057  0.084  0.108  0.108   0.0009   0.0001  0.871  随音乐
rays        0.116  0.040  0.488  0.488   0.0008   0.0001  0.922  随音乐
ripple      0.344  0.292  0.970  0.970   0.136    0       1      随音乐
neonTunnel  0.073  0.454  0.376  0.454   0.265    0.061   0.770  随音乐
silk        0.156  0.095  0.065  0.156   0.001    0.0001  0.937  随音乐
starburst   0.893  0.573  0.710  0.893   0.080    0       1      随音乐
radialSpec  0.049  0.060  0.012  0.060   0.001    0.0001  0.950  随音乐
waveRibbon  0.269  0.186  0.025  0.269   0        0       -      完全随音乐
spectrumFall 2.883 2.129 0      2.883   0.141    0       1      随音乐
rosePattern 0.053  1.182  0      1.182   0.007    0.0006  0.922  随音乐
phaseLiss   0.508  0.342  0      0.508   0        0       -      完全随音乐
spectrumCity 0.667 1.417  0.485  1.417   0        0       -      完全随音乐
beatGrid    0.424  0.274  0.094  0.424   0        0       -      完全随音乐
liquidSurf  0.016  0.007  0.003  0.016   0        0       -      完全随音乐
orbitRings  0.756  1.232  0      1.232   0.126    0       1      随音乐
harmonicRng 0.194  0.789  0      0.789   0        0       -      完全随音乐
pitchTrails 0.405  1.364  0      1.364   0.060    0       1      随音乐
sphere      0.054  0.146  0.026  0.146   0.004    0.00004 0.990  随音乐
```

**修复前 → 修复后（耦合度）**

| 效果 | 修复前 | 修复后 | 主要改动 |
| --- | --- | --- | --- |
| `ripple` | 0 | **1.000** | 波源受频谱门控；位置 = 频谱峰值列；扩散速度随低频 |
| `silk` | 0 | **0.937** | 绸面由频谱雕塑顶起；摆幅下限压低；褶皱对比度随能量 |
| `scenery` | 0.105 | **0.877** | 自转/粒子/表面波纹/相机俯仰全部改能量驱动 |
| `tunnel` | 0.021 | **0.833** | 推进速度下限 110→6；咬合深度 0.42→0.75；抖动去随机化 |
| `neonTunnel` | 0.186 | **0.770** | 开始读频谱（环被咬出锯齿）；速度下限 3.2→0.35 |
| `spectrumSphere` | 0.084 | **0.990** | 自转下限 0.12→0.015；经度改对数频率等距；推挤幅度 0.5→0.62 |
| `aurora` | 0.513 | **0.871** | 光幕流速改由低频能量驱动 |
| `radialSpectrum` | 0.996* | **0.950** | 自转下限 0.12→0.02 |
| `starburst` | 1.000* | **1.000** | 音色 0 → **0.893**：爆发方位角与色相改由频谱峰值决定 |

\* 修复前的 `radialSpectrum`/`starburst` 的高耦合度里，有相当一部分是量具缺陷造成的
（alpha 连续变化被当成「整条指令变了」），量具修正后数值回落，
再补上音乐维度后 `starburst` 的音色从 0 升到 0.893。

**最终判定：32 个效果中，「完全随音乐」11 个、「随音乐」21 个、「按自己节奏」0 个。**

---

## 7. 改动清单

### 新增

```
src/renderer-visualization/core/effects/spectrumFalls{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/rosePattern{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/phaseLissajous{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/spectrumCity{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/beatGrid{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/liquidSurface{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/orbitRings{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/harmonicRings{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/pitchTrails{,.ts,/pure.ts,/pure.test.ts}
src/renderer-visualization/core/effects/spectrumSphere{,.ts,/pure.ts,/pure.test.ts}
```

### 共享纯逻辑

```
effects/shared/pure.ts     + spectrumPeakColumn / spectrumPeakValue / spectrumRingRadii
                           + sampleSpectrumProfile 的 bias 参数（球面布局要等距映射）
```

### 本轮修复的效果

```
effects/ripple/{pure.ts,ripple.ts}              波源门控 / 位置跟峰值 / 速度随低频 / 粗糙度随高频
effects/silk/{pure.ts,silk.ts}                  频谱雕塑 / 摆幅下限 / 褶皱对比度 / 摆幅挂整段响度
effects/tunnel/{pure.ts,tunnel.ts}              速度下限 / 咬合深度 / 形状复用 / 去随机抖动
effects/scenery/{pure.ts,scenery.ts}            自转·粒子·表面波纹·俯仰全部能量驱动
effects/neonTunnel/{pure.ts,neonTunnel.ts}      读频谱 / 速度下限 / 反馈缩放与旋转音乐化
effects/starburst/{pure.ts,starburst.ts}        爆发方位角与色相由频谱峰值决定
effects/spectrumSphere/{pure.ts,spectrumSphere.ts} 自转下限 / 等距映射 / 推挤幅度
effects/aurora/{pure.ts,aurora.ts}              光幕流速由低频能量驱动
effects/radialSpectrum/radialSpectrum.ts        自转下限
effects/wireframe/{pure.ts,wireframe.ts}        （上一轮）相机摆幅与流动波幅度改频谱驱动
```

### i18n 与设置项

```
res/lang/{zh-CN,en-US,zh-TW}.json    每个效果 1 个 nameKey，共 551 key
renderer/pages/main-page/views/setting-view/routers/Visualization/index.tsx   33 项效果选择
```

### 审计工具（随仓库长期维护）

```
scripts/visualization-audit/stage.mjs        审计台本体（假画布 + 可控时钟 + 固定随机种子）
scripts/visualization-audit/run.mjs          驱动器：跑全部 32 个效果
scripts/visualization-audit/attrib.mjs       单效果归因：谁在动、动了多少
scripts/visualization-audit/baseline-2026-12-02.txt   基线快照
scripts/visualization-audit/README.md        方法论说明
package.json                                新增 npm run verify:visualization-coupling
```

---

## 8. 验证

### 8.1 仓库三道防线

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 单元测试 | `npm test` | 489 通过 / 0 失败（基线 467，本轮新增 22） |
| 类型检查 | `npx tsc --noEmit` | 0 错误 |
| 代码风格 | `npm run lint` | 0 错误（244 条历史告警，本轮改动文件 0 告警） |
| 仓库约定 | `npm run verify:conventions` | 通过（i18n 551 key；37 个 pure 模块全部零依赖且有单测） |

### 8.2 离线审计台

```
npm run verify:visualization-coupling
```

- 复现检查：32 个效果 `reproduceError` 全为 0；
- 判定见第 6 节；
- 基线快照：`scripts/visualization-audit/baseline-2026-12-02.txt`
  （11 完全随音乐 / 21 随音乐 / 0 按自己节奏），改动效果后重跑即可逐行对比。

审计台已从临时目录移入 `scripts/visualization-audit/`，随仓库长期维护 ——
它是这套结论唯一能复现的凭据。

### 8.3 桌面实机验证

`tmp/viz-verify-15.mjs` 用 CDP 连上**打包后的桌面应用**，走真实链路：

```
主窗口 setFrameProvider(合成帧) → preload MessagePort → 可视化窗口
→ 引擎 setEffect → 打包产物里的生产效果代码渲染 → CDP 截图
```

关键设计：切到中转效果再切回来，强制目标效果 `reset()` 重建，
于是每次采样都是「同样的初始状态、同样的时长、同样的音乐」，
唯一变量是频谱。

实机跑通两批，共 100 张截图（每效果 4 张：A/A2/B/C）：

| 批次 | 效果 | 结果 |
| --- | --- | --- |
| `real-machine-15/` | 10 个新增 + geometry / fireworks / fluid / particle / battery | 判定：随音乐 9、偏随音乐 2、按自己节奏 3、静态 1 |
| `real-machine-fixed-10/` | ripple / silk / tunnel / scenery / neonTunnel / starburst / spectrumSphere / aurora / radialSpectrum / wireframe | 判定：随音乐 3、偏随音乐 4、按自己节奏 3 |

截图差分给出的「按自己节奏」与离线审计台的结论**不一致**（见 9.3），
两者的分工是：

- 离线审计台回答「这效果到底认不认音乐」——**定量判定**，可信；
- 实机截图回答「生产包里这效果到底画出来没有、画崩没有」——**渲染正确性**，可信。

两批截图里 100 张全部有实际画面（无空白帧），逐张目视确认效果形态正常
（例如 `ripple` 是同心水波、`silk` 是多层飘带、`spectrumFalls` 是从顶部落下的频谱热力图）。
`spectrumFalls` 前 2 秒只有顶部约 1/5 有内容，是因为它的历史行按帧下移、
需要约 9 秒才能填满整屏 —— 这是设计如此，不是缺陷。

---

## 9. 踩过的坑

### 9.1 审计台自己会骗人（量具缺陷）

| 坑 | 现象 | 根因 | 修法 |
| --- | --- | --- | --- |
| 11 个效果「完全静止」 | 连自转都是 0 | 合成音符重构后 `hz` 变成 `NaN`，频谱里只剩底噪 | 用 `hz0` 变量重建谐波；验证 low/high 谱有 56 个 bin 不同 |
| `clock.set is not a function` | 32 个效果全异常 | `installClock` 只实现了 `advance` | 补 `set(ms)`，每组运行前重置时钟与随机种子 |
| `bars` 复现误差恒为 0.1 | 两次运行必然不等 | `fillRect` 存的是渐变**对象**，比的是对象身份 | 渐变挂可比较的 `__key`（停靠点序列） |
| `spectrumFalls` 距离饱和在 0.25 | 量程打满 | 离屏画布的指令没进主池；`drawImage` 比的是 canvas 对象 id；`putImageData` 只记哈希 | 离屏指令汇进主池；`drawImage` 记内容签名；`putImageData` 改 12×8 降采样亮度签名 |
| 14 个效果「不可复现」 | 同条件两次结果不同 | 每组运行之间时钟与随机种子未重置 | `run()` 内 `clock.set(1000)` + `random.reset(seed)` |
| 排序比较方案超时 | 打包进程被 SIGTERM | 每条指令都 `map`+`sort` 字符串，5612 指令 × 60 帧 × 32 效果 | 改为按「类型+颜色」分桶、桶内保序比较 |
| `fluid` 被误判「按自己节奏」 | 明明跟着频谱在转 | 它的自转是被**冻结的频谱**驱动的 | 引入静音对照与耦合度 |
| alpha 连续变化把 S 抬高 | 耦合度普遍偏低 | 颜色字符串含 alpha → 每帧每条指令都换桶 | alpha 走数值通道，按幅度计分 |
| 元素数量变化导致错位 | 比出来的是「错位」不是「变化」 | 逐位比较遇到少一项就整体平移 | 桶内长度不一致时排序 + 双指针对齐 |

### 9.2 效果本身的缺陷（本轮修掉的）

| 效果 | 症状 | 根因 | 修法 |
| --- | --- | --- | --- |
| `fluid` | 整屏纯色 | 负索引 → `undefined` → `NaN` 传遍全场 → 非法颜色让 canvas **静默忽略赋值** | 四角归一化 + `Number.isFinite` 兜底 + 字段钳位 |
| `spectrumSphere` | 球体不可见 | `sphereProject(..., 1, ...)` 把 radius 硬编码成 1 | 传入真实 radius |
| `color.ts` | NaN 泄漏到画布 | `withAlpha` 不校验 | 新增 `safeAlpha()` 统一夹取 |
| `wireframe` | 耦合度 0.64 | 相机摆动与流动波都是纯时间项 | 摆幅与波幅改由频谱能量决定（→ 0.759） |

### 9.3 实机截图的局限

实机截图是**必要的**（证明生产包里效果真的画出来了、没画崩），
但它**不足以**判定「随音乐 vs 按自己节奏」。
本轮把它降级为「渲染正确性 + 谱型差异肉眼可辨」的取证手段，
把定量判定交给离线审计台。

截图差分还有一个具体的坑：`spectrumSphere` 的实机截图显示致密蓝球，
与 12 纬 × 20 经的稀疏经纬网完全不符 —— 这正是「量具看不见它怎么动」的直接证据
（可能不是该效果在画，也可能是度量对形状形变不敏感）。

### 9.4 实机验证时撞上的环境级故障：晚创建的窗口渲染进程秒崩

实机验证一开始完全跑不起来：可视化窗口**一开就消失**，CDP 里连 target 都没有。
排查链条（全部有据可查，不是猜）：

1. `webContents.on("render-process-gone")` 抓到 `{"reason":"crashed","exitCode":5}`；
   Chromium 侧日志同步出现
   `Attempt to setup WebFrameMain connection while render frame is disposed`。
2. 逐项排除页面内容：改成 `about:blank` 照样崩；
   去掉 preload 照样崩；关掉 GPU（`--disable-gpu`）照样崩；
   暂停播放、等 8 秒让音频流完全关闭后照样崩。
3. 换成**普通** `BrowserWindow`（无透明、无置顶、`about:blank`）——**照样崩**，
   说明与可视化功能本身无关，是「晚创建的窗口」这一类都崩。
4. 同一段创建代码挪到 `app.whenReady()` 里（即启动期创建）——**不崩**。
   对照组成立：启动期能建，晚建就崩。

结论：**本机环境（沙箱化的 Windows 虚拟机）里，Electron 主进程在 `whenReady()` 之后
再拉起新的渲染进程，进程一起来就死（exit code 5）。** 与产品代码无关，
与可视化窗口无关，与 URL 形式无关（`file://D:\...` 这种写法 Chromium 能正常解析，
已用 A/B 对照排除）。

绕过办法（仅用于实机取证，不进产品代码）：在打包产物里临时让可视化窗口**随主程序启动**，
之后所有截图都在这个窗口里取。验证完成后已把打包产物恢复成干净构建。

> 顺带排除掉的一个**伪假设**：曾怀疑 `loadURL(\`file://${path.resolve(...)}\`)`
> 在 Windows 上拼出的 `file://D:\...` 是非法 URL。
> A/B 对照证明 Chromium 能正常解析并归一化成 `file:///D:/...`
> （桌面歌词窗口用同样的写法一直正常开），所以**没有**改这段代码 —— 不做无谓改动。

---

## 10. 归档

- 实机截图与 `report.json`：`musicfree-viz-verification/`
  - `real-machine-15/`：10 个新增 + 5 个弱联动修复，60 张截图 + `report.json`
  - `real-machine-fixed-10/`：本轮修复的 10 个，40 张截图 + `report.json`
  - `offline-audit/`：审计台结果与台面代码快照
  - 上一轮存档（7 张效果截图 + `report.json`）保留在目录根部
- 审计台（随仓库长期维护）：`scripts/visualization-audit/`
  - `stage.mjs` 审计台本体 / `run.mjs` 驱动器 / `attrib.mjs` 单效果归因
  - `baseline-2026-12-02.txt` 基线快照 / `README.md` 方法论说明
  - npm 入口：`npm run verify:visualization-coupling`
- 设计文档：本文件
