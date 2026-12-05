# 睡眠定时（Sleep Timer）设计说明

> 日期：2026-12-05
> 范围：桌面播放器优先；网络播放器共用渲染层代码，随之生效但不新增端专属能力。
> 护栏：遵循 `docs/architecture/feature-guardrails.md` 三层防线；严守 `AGENTS.md`「绝不动播放器音频路径」。

## 目标

提供两种睡眠定时模式，到点后**暂停播放**（不是停止、不清空队列）：

1. **指定时长**（duration）：启动后倒计时 N 分钟，到点暂停。
2. **播完当前歌单**（endOfQueue）：当前循环轮次播到队列最后一首结束时暂停。

非目标：不关机、不退出应用、不改音量、不介入音频链路（不加 `crossOrigin`、不动 `captureStream`、不动「全局音量 × 本地增益」模型）。

## 关键约束与调研结论

### 1. 播放器没有「歌单播完」事件

`audioController.onEnded`（`track-player/index.ts:278`）是唯一可靠的「一首播完」捕获点，其调度逻辑是：

```ts
switch (this.repeatMode) {
    case RepeatMode.Queue:
    case RepeatMode.Shuffle:
        this.skipToNext();   // playIndex(currentIndex + 1)，取模循环
        break;
    case RepeatMode.Loop:
        this.playIndex(this.currentIndex, { restartOnSameMedia: true });
}
```

`playIndex` 用 `(index + length) % length` 归一，队列是**无限循环**的，最后一首之后自然回到第一首。所以没有现成的「一轮结束」信号可用。

### 2. 判定「最后一首」的落点

在 `onEnded` 里可拿到 `currentIndex` 与 `musicQueue.length`。判定「当前这一轮是否播完」= `currentIndex === musicQueue.length - 1`。

- Queue 模式：顺序播放，判定成立。
- Shuffle 模式：进入时已 shuffle 队列，播放的是打乱后的队列，判定同样成立。
- Loop 模式：`onEnded` 走的是重播当前曲分支，不触发拦截——单曲循环语义下「歌单播完」不适用，符合直觉。

### 3. 不碰音频路径

到点动作只用 `trackPlayer.pause()`——这是纯调度 API，`audioController.pause()` → `audio.pause()`，不触碰任何音频处理链路。

`audio.onended` 已先把 `playerState` 置为 `Paused`，此时再调 `pause()` 幂等，不会破坏状态机。

## 设计

### 配置（`IAppConfig`）

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `sleepTimer.mode` | `"off" \| "duration" \| "endOfQueue"` | `"off"` | 定时模式 |
| `sleepTimer.durationMinutes` | number | `30` | 指定时长的分钟数 |

倒计时运行时状态**不持久化**（放内存 Store），重启应用后不保留——与「一次性睡眠定时」的语义一致。持久化只有用户的模式偏好与常用时长。

### 纯模块（`src/renderer/core/sleep-timer/pure.ts`）

零依赖，承载全部判定逻辑：

- `isQueueFinished(index, queueLength, repeatMode): boolean` —— 是否播完一轮（Loop 恒 false；空队列 false；最后一首 true）
- `clampMinutes(raw): number` —— 时长钳制到 [1, 600]，过滤 NaN/非法值
- `formatRemaining(seconds): string` —— 剩余秒数格式化为 `mm:ss` / `h:mm:ss`
- `isExpired(endAt, now): boolean` —— 到点判定

配 `pure.test.ts`，覆盖：最后一首/非最后一首、Loop 排除、空队列、时长边界、格式化、到点边界。

### 运行时服务（`src/renderer/core/sleep-timer/index.ts`）

- 内部 Store：`{ mode, endAt, remainingSeconds }`，导出 `useSleepTimer()` hook。
- `setupSleepTimer()`：在 `bootstrap.ts` 挂载，注册配置监听与播放器钩子。
- `startDuration(minutes)`：设置 `endAt = Date.now() + minutes*60_000`，启动 `setInterval`（1s）刷新剩余秒数；到点调 `pause()` 并把 `mode` 复位为 `off`。
- `startEndOfQueue()` / `cancel()`。
- 播完歌单的实现：向 `trackPlayer` 注册**自动切歌拦截钩子**（见下）。

### track-player 的最小改动

新增可选钩子（默认 `null`，不注入时行为逐字不变）：

```ts
type AutoNextInterceptor = (info: {
    currentIndex: number;
    queueLength: number;
    repeatMode: RepeatMode;
}) => boolean;  // true = 拦截，不再自动切歌

public setAutoNextInterceptor(fn: AutoNextInterceptor | null): void;
```

在 `onEnded` 的 Queue/Shuffle 分支：

```ts
case RepeatMode.Queue:
case RepeatMode.Shuffle: {
    const intercepted = this.autoNextInterceptor?.({
        currentIndex: this.currentIndex,
        queueLength: this.musicQueue.length,
        repeatMode: this.repeatMode,
    });
    if (!intercepted) {
        this.skipToNext();
    }
    break;
}
```

睡眠定时注册的拦截器：模式为 `endOfQueue` 且 `isQueueFinished(...)` 为真 → 调 `pause()`、复位配置、返回 `true`；否则返回 `false`。

**为什么用钩子而非改 `skipToNext`**：把「是否该停」的判定留给睡眠定时模块，播放器核心只提供扩展点，不感知睡眠定时的存在。未启用时零开销、零行为变化。钩子只作用于切歌调度，不进入音频处理路径。

### UI

1. **设置页**（`routers/PlayMusic/index.tsx`）：
   - `RadioGroupSettingItem` 选模式：关闭 / 指定时长 / 播完当前歌单
   - `InputSettingItem` 填时长（type=number，1–600），仅 duration 模式显示
2. **播放栏快捷按钮**（`MusicBar/widgets/Extra/index.tsx`）：
   - 复用 `clock` 图标，点击循环切换 `off → duration → endOfQueue → off`
   - 高亮态表示已启用；`title` 显示剩余时间或模式名
   - 桌面/网页两端都显示（共用渲染层，所见即所得）

### i18n

新增 key（三语同步，`settings.play_music.*` 与 `music_bar.*`）：
- `sleep_timer`、`sleep_timer_off`、`sleep_timer_duration`、`sleep_timer_end_of_queue`、`sleep_timer_minutes`
- `music_bar.sleep_timer`

## 边界与取舍

- **重启不续跑**：倒计时在内存，重启后 mode 配置虽然保留，但服务启动时会重新初始化——duration 模式按保存的分钟数**重新开始**计时；endOfQueue 模式重新武装。文档 honest 记录此行为。
- **Queue 模式判定依赖 currentIndex 准确**：`playIndex` 与 `setMusicQueue` 都会同步 `currentIndex`，判定链路已有保障；单测覆盖索引边界。
- **切歌/换源不影响**：只有 `onEnded` 会调钩子；用户手动切歌、播放失败换源都不经过，不会被误拦截。
- **多窗口**：定时器只在主窗口渲染进程跑（bootstrap 只在主窗口执行），歌词/迷你/可视化窗口不重复注册。
- **非 CDP 覆盖**：定时器到点暂停、播完歌单拦截属于播放链路，冒烟脚本覆盖不到，需人工确认；静态验收确认钩子接线与 pure 判定。

## 验证计划

1. `npm test`（pure 单测 + 全量）
2. `npx tsc --noEmit`
3. `npm run verify:conventions`（三语 key + pure 零依赖）
4. `npx eslint ./src --no-fix`（0 error）
5. `npm run package && npm run deploy:portable`（产物含新逻辑、隐私扫描、productName/AppId 未改）
6. `npm run verify:desktop`（7 项冒烟无回归）
7. 提交 + 推送 GitHub（Gitee 按约定不动）
