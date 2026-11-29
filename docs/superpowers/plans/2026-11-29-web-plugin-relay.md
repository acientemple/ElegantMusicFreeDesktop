# 网页版插件调用中继 —— 实施计划

> 对应设计：`docs/superpowers/specs/2026-11-29-web-plugin-relay-design.md`
> 日期：2026-11-29

## 步骤

### 1. 服务端：中继队列与路由

- [x] `src/server/relay.ts`（新）
  - `IRelayTask` 任务结构
  - `tasks: Map<string, IRelayTask>` 内存队列 + 过期清理（`TASK_TTL` 60s）
  - `CLIENT_TTL` 90s：桌面端多久没登记算离线
  - `authorized()`：`MUSICFREE_RELAY_TOKEN` 配了就必须带对
  - `isEmptyResult()`：判定「本地没拿到东西」（`null` / `[]` / `{data: []}`）
  - `relayPluginCall()`：入队 → 轮询等待 → 超时返回 `null`
  - `handleRelayRequest()`：三个路由
    - `POST /api/relay/register` → 登记
    - `GET  /api/relay/poll` → 领任务（无任务回 204）
    - `POST /api/relay/result` → 回传结果
- [x] `src/server/index.ts`
  - 挂载中继路由（在歌单库路由之前）
  - `/api/plugin/call`：本地结果为空或抛错 → 转中继 → 有结果就用中继的

### 2. 桌面端：中继客户端

- [x] `src/renderer/core/web-relay/index.ts`（新）
  - `setupWebRelay()`：启动（幂等）
  - 没配 `webServer.url` → 不启动
  - 登记 → 长轮询领任务 → `PluginManager.callPluginDelegateMethod` 执行 → 回传
  - 服务端不可达时每隔 5 秒重试，不影响应用本身
- [x] `src/renderer/document/bootstrap.ts`：启动时调用 `setupWebRelay()`
- [x] 配置项 `webServer.token`（类型 + 默认值）

### 3. 附带修的移动端 / iOS 问题

- [x] `src/web/styles.scss`
  - 播放模式按钮不再被窄屏样式隐藏
  - 歌单页「播放 / 添加」按钮与搜索框在窄屏下换行，按钮文字不再竖排
- [x] `src/renderer/core/track-player/controller/audio-controller.ts`
  - `<audio>` 挂到 `document.body` + `playsinline`（iOS 锁屏控制的前提）

### 4. 验证

- [ ] `npx tsc --noEmit`
- [ ] `npx eslint ./src --quiet`
- [ ] `npm test`
- [ ] 桌面端开着 → 服务端调网易云 `search` → 返回非空
- [ ] 桌面端关掉 → 服务端调网易云 `search` → 回到 `-462`（行为不变）
- [ ] 网页版「搜索完整播放版本」→ 来源标签不再只有「QQ音乐」
- [ ] 公网 14 项回归

## 风险

| 风险 | 处置 |
| --- | --- |
| 桌面端没开 → 中继不可用 | 行为退回现状，不报错；桌面端启动即自动登记 |
| Render 休眠导致轮询失败 | 客户端重试；服务端对无结果的任务直接放弃 |
| 中继任务泄漏到别的客户端 | `MUSICFREE_RELAY_TOKEN` 可选鉴权；自用部署建议配上 |
