# 网络播放器性能审视报告

审视日期：2026-12-05
约束：**不付费**（继续使用 Render 免费层）
审视范围：传输链路、播放器、服务端代理、缓存策略、前端资源

---

## 一、实测基线

| 指标 | 实测值 | 测量方法 |
| --- | --- | --- |
| DNS + TCP 连接 | 1–2 ms | `curl -w` 分阶段计时 |
| TTFB（首字节） | 1.4–2.0 秒 | 同上，静态与代理路径均如此 |
| 吞吐 | 61–180 KB/s（3 倍波动） | 1.5 MB 静态文件连续 3 次下载 |
| 6 路并发 TTFB | 1.2–4.1 秒 | 并发拉流模拟 |
| 静态资源压缩 | Brotli，1.5 MB → 419 KB | 响应头 `Content-Encoding: br` |
| Cloudflare 缓存 | 全部 `DYNAMIC` | `cf-cache-status` |
| 实际部署区域 | 美国西部（`gcp-us-west1-1`） | CNAME 解析 |
| 线上 bundle | `index.33e8cdf7.js` | 首页 HTML |

**结论**：瓶颈是 Render 免费层的 0.1 CPU + 跨境链路，不是前端代码。

### 关于 bundle 文件名的说明（2026-12-05 更正）

最初看到线上 bundle 名 `index.33e8cdf7.js` 与本机构建的
`index.7c1d4ad5.js` 不同，误判为「线上是旧版」。**这是错的。**

逐项验证线上 bundle 的实际内容：

| 改动 | 特征串 | 线上命中 |
| --- | --- | --- |
| 音源预热 | `bytes=0-1` | ✓ |
| HLS buffer 60s | `maxBufferLength:60` | ✓ |
| 品牌改名 | `BaiduDock` | ✓ |

服务端同样已是最新：`/api/health` 返回 `ready: true`（F4 改动），
`/api/proxy` 已无 `set-cookie`（本轮修复）。

**hash 不同的原因**：bundle 的 contenthash 由 webpack 基于文件路径等输入计算，
Docker 构建在 Linux 容器内、本机构建在 Windows 上，路径分隔符差异导致 hash 不同，
但**产物内容一致**。

教训：**不要用文件名 hash 判断部署版本，要核对内容特征串**。

---

## 二、已确认做得好的地方

| 项 | 状态 | 说明 |
| --- | --- | --- |
| Brotli 压缩 | 已启用 | 由边缘层完成，1.5 MB 压到 419 KB，无浪费 |
| 静态资源缓存头 | 正确 | `max-age=31536000, immutable` + contenthash 文件名 |
| Service Worker | 已覆盖 | 静态资源缓存优先，重复访问不回源 |
| 流式播放 | 本来就是 | 网页版走 `audio.src = 代理URL`，不存在「下完才播」 |
| 音源探测 | 不阻塞播放 | 取源只调插件，探测在后台用错峰发起 |
| 连接复用 | 已启用 | Node 22 的 `globalAgent.keepAlive = true` |
| 预取衔接 | 已做完 | `prewarm.ts` 发 2 字节预热，省 TTFB |
| HLS buffer | 已调大 | 30s → 60s，吸收吞吐抖动 |

---

## 三、本轮发现并修复的问题

### 3.1 代理响应透传第三方 Cookie

**现象**：实测 `/api/proxy` 响应带：

```
Set-Cookie: Hm_Iuvt_xxx=...; path=/; expires=...
```

来源：上游 kuwo.cn 的百度统计 cookie，经代理原样透传。

**问题**：
- 对播放无任何功能价值
- 每个音频分段响应都多带一个 header
- 在播放器域名下写入属于第三方统计的 cookie，属不必要的隐私暴露

**修复**：新增 `filterProxyResponseHeaders()`，剥离 `set-cookie` 与全部逐跳头
（`connection`、`keep-alive`、`transfer-encoding` 等），保留
`content-range`、`accept-ranges`、`cache-control` 等流式必需头。

**验证**：本地服务端响应已无 `set-cookie`，线上（旧版）仍有。对照成立。

**改动**：`src/server/proxy/pure.ts`、`index.ts`、`pure.test.ts`（+2 项测试）

---

## 四、评估后否决的方案（附理由）

### 4.1 Cloudflare Cache Rules

**不可行**：
- 域名 `musicfree-web.onrender.com` 归 Render 所有，其 CF 配置无权修改
- 本机无 CF 凭据、无自定义域名、无 wrangler 配置
- 需先有自有域名接入 CF 并 CNAME 到 Render

**收益也被高估**：现有 SW 已对静态资源缓存优先，`cf-cache-status: DYNAMIC`
只影响首次访问，之后浏览器不再回源。

### 4.2 Service Worker 缓存音频

**硬约束**：Cache API 拒绝存储 206 响应（`cache.put()` 抛 TypeError），
而 `<audio>` 播放发的全是带 Range 的请求。

| 尝试路径 | 否决理由 |
| --- | --- |
| 缓存 Range 分段（206） | Cache API 直接拒绝，优化完全失效 |
| 缓存完整文件（200）+ 自建 206 | 要么退化成「下完才播」，要么后台补缓存导致双倍下载；在 61–180 KB/s 链路上负收益 |

这是 HTTP 缓存语义与媒体分段请求的根本矛盾。Workbox 的
`workbox-range-requests` 也要靠预缓存完整媒体文件绕开，不适合动态音源。

**结论**：已实现的代码全部回滚，未留半成品。

### 4.3 限制代理并发连接数

**评估**：Node `globalAgent.maxSockets = Infinity`，在 0.1 CPU 容器里理论上
有「无限建连耗尽资源」风险。但：
- 播放器是单音频流，并发请求很少
- 已有两段超时（建连 15s + 首字节 10s）兜底悬挂请求
- 加限制可能反而降低多首歌快速切换的体验

**结论**：收益不确定，风险（引入新的排队延迟）实在，暂不做。

---

## 五、剩余可改进项（按性价比排序）

| 项 | 预期收益 | 成本 | 状态 |
| --- | --- | --- | --- |
| **部署最新代码到 Render** | 让已在仓库的预热/HLS buffer/Cookie 修复真正生效 | 免费，手动触发部署 | **待办，优先级最高** |
| 把 `render.yaml` 区域改成实际可用的近端区域 | 降低跨境延迟 | 免费，但需重建服务、会丢免费层 /data | 需评估 |
| 首屏拆包（vendor 1.5 MB → 按需加载） | 首次打开更快 | 中，需改构建配置 | 可选 |
| Render 免费层额度监控 | 750 h/月，常驻服务约 744 h，几乎满额 | 免费 | 建议加 |

---

## 六、部署状态（2026-12-05 核实）

**线上已经跑着最新代码，无需重新部署。**

误判经过：最初因 bundle 文件名 hash 与本机不同，以为线上是旧版。
逐项核对内容特征串后确认——预热、HLS buffer、品牌改名、服务端
`ready: true` 与 `set-cookie` 剥离全都已生效。

详见第一节「关于 bundle 文件名的说明」。

## 七、结论

在「不付费」的约束下，前端与代理层可做的优化已基本做完。
剩余瓶颈是 Render 免费层的 0.1 CPU 与跨境链路——这是平台规格问题，
代码层面无法绕过。若将来接受付费，`starter` 实例（$7/月）是唯一的根治路径。
