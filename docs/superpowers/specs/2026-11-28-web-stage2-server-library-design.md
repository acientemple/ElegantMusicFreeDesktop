# Web 化阶段 2：服务端歌单存储与 Dexie 数据迁移

## 背景

阶段 1 已经把 MusicFree 跑成了 Web 站点（服务端跑插件 + 浏览器当前端），
但**歌单数据仍然存在浏览器的 IndexedDB 里**：

- 清浏览器数据 / 换浏览器 / 换设备 → 歌单全没
- 服务端是无状态的，备份也只能靠手动导出的 JSON

阶段 2 要做两件事：

1. **服务端歌单存储**：歌单、歌曲、歌曲信息覆盖、MV 绑定、时长校正都存到服务端，
   浏览器只当客户端。
2. **自动迁移现有 Dexie 数据**：把已有的歌单数据自动搬到服务端，不丢一条。

## 已确认的决策（2026-11-28）

| 决策 | 内容 |
| --- | --- |
| 桌面版与存储的关系 | **桌面版继续用本地 Dexie**，不改成读写服务端 —— 桌面版离线照用，不依赖服务端在线 |
| 桌面版→服务端 | 桌面版**启动时自动推送**本地数据到服务端（一次性迁移） |
| Web 端→服务端 | Web 版启动时发现服务端为空且浏览器有数据 → 自动上传 |
| 登录鉴权 | 仍然不做（单用户自用），服务端接口无鉴权 |

## 现状盘点

### Dexie 数据模型（`src/renderer/core/db/music-sheet-db.ts`，版本 1.4）

| 表 | 内容 | 主键 |
| --- | --- | --- |
| `sheets` | 歌单元数据 + `musicList`（只存 platform + id 的引用） | `id` |
| `musicStore` | 歌单里所有歌曲的详细信息 | `[platform+id]` |
| `localMusicStore` | 本地文件音乐 | `[platform+id]` |
| `musicMeta` | 用户手动改过的标题/作者/专辑 | `[platform+id]` |
| `musicMv` | 用户挑定的 MV | `[platform+id]` |
| `musicDuration` | 校正过的时长 | `[platform+id]` |

### 渲染进程里直接碰 Dexie 的地方（共 5 处）

| 位置 | 用途 | 阶段 2 处理 |
| --- | --- | --- |
| `music-sheet/backend/index.ts` | 歌单与歌曲的全部读写（17 个函数） | 换成 HTTP 实现 |
| `music-meta/index.ts` | 覆盖信息的读/写/删 | 换成 song-store |
| `music-duration/index.ts` | 校正时长的读/写/删 | 换成 song-store |
| `music-mv/index.ts` | MV 绑定的读/写/删 | 换成 song-store |
| `link-lyric/index.ts` | 关联歌词存在 musicStore 条目的内部数据里 | 换成 song-store |

另有 `local-music`、`downloader/downloaded-sheet`、`components/MusicList` 三处碰 Dexie，
都是**桌面专属**（本地文件、下载），阶段 2 不迁。

### 一个必须知道的坑：Symbol 键不会被持久化

`sortIndexSymbol` / `timeStampSymbol` / `musicRefSymbol` 都是 `Symbol.for(...)`，
而 Dexie 的克隆实现（`dexie.js` 的 `innerDeepClone`）用的是 `for (var prop in any)` ——
**只复制字符串键，Symbol 键直接丢**。IndexedDB 的结构化克隆同样如此。

后果（现状 bug，本次一并修掉）：

- 歌单里歌曲的排序序号、加入时间**根本没存下来**，重启后靠数组顺序兜底
- `musicStore` 的**引用计数根本没存下来**：`addMusicToSheet` 里 `mi[musicRefSymbol] += 1`
  读到 `undefined` 会算出 `NaN`，`NaN === 0` 永远不成立 → 歌曲从所有歌单删掉后
  **永远残留在 musicStore 里**，musicStore 越用越大

所以服务端存储**必须用普通字符串键**（`$sortIndex` / `$timeStamp` / `$ref`），
迁移时**按歌单重算引用计数**，不能相信客户端传过来的计数。

## 存储选型：为什么是单文件 JSON，不是 SQLite

先试了 `better-sqlite3`（仓库里已有依赖），在纯 Node 下加载失败：

```
Error: The module '...better_sqlite3.node' was compiled against a different Node.js version
using NODE_MODULE_VERSION 116. This version of Node.js requires NODE_MODULE_VERSION 141.
```

那个 `.node` 是给 Electron 25（ABI 116）编译的。仓库的 `forge.config.ts` 设了
`rebuildConfig.onlyModules: []`（不重编译原生模块），所以**不能为了服务端去 rebuild** ——
一 rebuild 桌面版就坏了。

`node:sqlite`（Node 内置）在 Node 25 上能用，但还是实验特性（启动有 ExperimentalWarning），
而且 Node 22 需要 `--experimental-sqlite` 旗标。

最后选**单文件 JSON**：

| 理由 | 说明 |
| --- | --- |
| 零依赖零原生模块 | 任何 Node 版本都能跑，不用管 ABI |
| **跨表原子性** | 整个库是一个文件：写临时文件 → `rename` 覆盖，rename 在同一文件系统上是原子的 → 不会出现「歌单写了、歌曲没写」的半截状态。这正好补上阶段 1 设计文档里担心的「事务语义降级」 |
| 数据量小 | 单用户 2329 首歌 ≈ 1MB，一次全量写几毫秒 |
| 好备份 | 整个库就是一个文件，复制即备份 |

代价：并发写要自己排队（写队列），没有索引查询。两者都不成问题（单用户、低频写、数据量小）。

存储层做成独立模块（`src/server/library/store.ts`），将来换 SQLite 只动这一个文件。

## 数据模型

### 服务端落盘结构（`~/.musicfree-web/library.json`）

```jsonc
{
  "version": 1,
  "updatedAt": 1795880000000,
  "sheets": [
    {
      "id": "favorite",
      "title": "我喜欢",
      "artist": "",
      "platform": "本地",
      "artwork": "https://...",
      "createAt": 1795880000000,
      "$sortIndex": -1,
      "musicList": [
        { "platform": "QQ音乐", "id": "004YZMGx1EXDgl", "$sortIndex": 0, "$timeStamp": 1795880000000 }
      ]
    }
  ],
  "musicStore": [
    { "platform": "QQ音乐", "id": "004YZMGx1EXDgl", "title": "童年", "artist": "罗大佑",
      "album": "之乎者也", "artwork": "https://...", "duration": 233, "$ref": 2 }
  ],
  "musicMeta":    [ { "platform": "QQ音乐", "id": "004YZ...", "title": "童年（改）" } ],
  "musicMv":      [ { "platform": "QQ音乐", "id": "004YZ...", "mv": { ... } } ],
  "musicDuration":[ { "platform": "QQ音乐", "id": "004YZ...", "duration": 233 } ],
  "starredMusicSheets": [ { "platform": "网易云", "id": "12345", "title": "...", "artist": "..." } ]
}
```

`$sortIndex` / `$timeStamp` / `$ref` 是**普通字符串键**（JSON 不能带 Symbol）。

### 线上格式与内存格式的转换

内存里应用认的是 Symbol 键（`sortIndexSymbol` 等），线上只能传字符串键。
转换集中在 `src/common/library-format.ts`（服务端与前端共用）：

| 内存（Symbol） | 线上（字符串） |
| --- | --- |
| `[sortIndexSymbol]` | `$sortIndex` |
| `[timeStampSymbol]` | `$timeStamp` |
| `[musicRefSymbol]` | `$ref`（只有服务端用，客户端不需要） |

## 服务端接口

全部挂在 `/api/library` 下，都是语义操作而不是裸表 CRUD ——
**引用计数、跨表一致性的逻辑放在服务端**，客户端只管发意图。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/library/status` | 库里有多少歌单/歌曲、最后更新时间、来源标记 |
| GET | `/api/library/sheets` | 全部歌单（不含歌曲详情，musicList 只有引用） |
| POST | `/api/library/sheets` | 新建歌单 `{title}`；可带 `{id, sortIndex}`（默认歌单用，id 重复时幂等返回） |
| PATCH | `/api/library/sheets/:id` | 改歌单 `{title?, artwork?, musicList?}` |
| DELETE | `/api/library/sheets/:id` | 删歌单（并回收引用计数） |
| POST | `/api/library/sheets/:id/clear` | 清空歌单 |
| GET | `/api/library/sheets/:id` | 歌单详情（含完整歌曲信息） |
| POST | `/api/library/sheets/:id/music` | 加歌 `{musicItems:[...]}` |
| DELETE | `/api/library/sheets/:id/music` | 删歌 `{musicItems:[{platform,id}]}` |
| POST | `/api/library/sheets/:id/music/replace` | 原地换歌 `{oldItem,newItem}` |
| GET | `/api/library/music?platform=&id=` | 单曲详情 |
| POST | `/api/library/music/batch` | 批量取歌 `{refs:[{platform,id}]}` |
| PUT | `/api/library/music` | 写入单曲详情 |
| GET/PUT/DELETE | `/api/library/meta` \| `/mv` \| `/duration` | 三张附属表的增删改查 |
| GET/PUT | `/api/library/starred` | 收藏的在线歌单 |
| POST | `/api/library/import` | **导入/迁移** `{sheets,musicStore,meta,mv,duration,starred,mode}` |
| GET | `/api/library/export` | 全量导出（备份用） |

`mode` 两种：

- `merge`（默认，迁移语义）：**按 id upsert，服务端已有的歌单保留服务端版本**，只补缺失的
- `overwrite`：全量替换（用户明确要求「以桌面版为准」时用）

## 前端改造

### 1. 仓储层：backend 换成可切换实现

```
src/renderer/core/music-sheet/backend/
├── index.ts     → export * from "./dexie"      （桌面版默认）
├── dexie.ts     → 现在的实现（原样搬，不改逻辑）
└── http.ts      → 新增：同样 17 个函数，走 HTTP
```

`frontend/index.old.ts` 的导入从相对路径改成别名：

```ts
import * as backend from "@renderer/core/music-sheet/backend";
```

- 桌面版构建：没有这个 alias → 解析到 `backend/index.ts` → `dexie.ts`，行为不变
- Web 版构建：alias 指向 `backend/http.ts`

> **踩坑：`resolve.alias` 是按对象的键顺序匹配的。**
> `"@renderer"` 是前缀匹配，一旦它排在 `"@renderer/core/music-sheet/backend$"` 前面，
> 请求就会被前缀先吃掉，后面的精确别名**永远不生效** ——
> 表现是 Web 版照样用 Dexie，看起来「接口都通了但数据没进服务端」。
> 所以带 `$` 的精确别名必须排在所有前缀别名**前面**。

### 1.1 默认歌单：id 要固定，标题要懒加载

两个跟「默认歌单」有关的坑：

- **id 必须是 `favorite`**：服务端默认会生成随机 id，客户端就再也认不出哪个是默认歌单，
  每次进页面都会新建一个重复的。`POST /api/library/sheets` 因此支持传 `{id, sortIndex}`，
  传了已存在的 id 就直接返回那个歌单（幂等）。
- **标题不能是普通属性**：`default-sheet.ts` 是**静态 import** 的，
  模块求值发生在 `setupI18n()` **之前**，那一刻 `i18n.t()` 返回 `undefined`
  → 歌单标题永远是空的。改成 **getter** 之后，读取时 i18n 早就绪了。
  桌面版的 `MySheets` 本来就有「默认歌单没名字就显示本地化名字」的兜底，Web 版照做。

同理，老 Dexie 数据里的默认歌单**本来就没有标题**（存的时候 i18n 还没就绪），
迁移时要用 `fillDefaultSheetTitle()` 补上，免得服务端存着一个空标题的歌单。

### 2. 附属表：song-store 抽象

`music-meta` / `music-duration` / `music-mv` / `link-lyric` 各只要「全量读 / 单条写 / 单条删」，
抽成一个薄接口：

```ts
interface ISongCollection<T> {
    getAll(): Promise<T[]>;
    put(item: T): Promise<void>;
    remove(platform: string, id: string): Promise<void>;
}

interface ISongStore {
    meta: ISongCollection<IMusic.IMusicMetaItem>;
    mv: ISongCollection<IMusic.IMusicMvItem>;
    duration: ISongCollection<IMusic.IMusicDurationItem>;
    music: {
        get(platform: string, id: string): Promise<IMusic.IMusicItem | undefined>;
        getMany(refs: {platform,id}[]): Promise<(IMusic.IMusicItem|undefined)[]>;
        put(item: IMusic.IMusicItem): Promise<void>;
    };
}
```

同样两套实现（`song-store-dexie.ts` / `song-store-http.ts`），用同一个 alias 机制切换。
桌面版这些模块的逻辑一行不改，只是把 `musicSheetDB.xxx` 换成 `songStore.xxx`。

### 3. HTTP 实现要点

- `http.ts` 维持和 Dexie 版一样的内存缓存（`musicSheets` / `starredMusicSheets` /
  `favoriteMusicListIds`），这样 `getAllSheets()` 这种**同步**接口照样能用
- 写操作走完接口后刷新本地缓存，保证 UI 立刻反映
- 所有请求同源，走阶段 1 的 `/api/...` 约定

## 迁移设计

### Web 端（浏览器 Dexie → 服务端）

启动时（`src/web/migrate.ts`）：

1. 问服务端 `/api/library/status`：**服务端是不是空的？**
2. 读浏览器的旧 Dexie 库（`musicSheetDB`）：有没有歌单？
3. 两边都有数据 → 跳过（**服务端优先**，不覆盖）
4. 只有浏览器有 → 组装快照 → `POST /api/library/import`（mode=merge）
5. 迁移成功后**在浏览器侧记一个标记**（localStorage），不再重复上传

导入时服务端会**按歌单重算引用计数**（不信客户端传的 `$ref`，因为老 Dexie 数据里根本没有它）。

### 桌面端（桌面 Dexie → 服务端）

桌面版保持本地 Dexie，只在启动时推一次：

1. 配置项 `webServer.url`（扁平键，符合仓库约定）——为空就不推
2. 桌面渲染进程启动、歌单加载完之后，把本地库的原始表打包成快照
3. `POST {webServer.url}/api/library/import`（mode=merge）
4. 失败只打日志，**不影响桌面版正常使用**（推不出去不是错误，是配置问题）

推送用 `merge` 语义：服务端已有的歌单不被覆盖。所以「桌面版改了歌单 → 服务端没跟着变」
是预期行为 —— 这是**迁移**不是**双向同步**。要强制覆盖用 mode=overwrite。

### 快照格式

```ts
{
  sheets: [{ id, title, artist, platform, artwork, createAt, $sortIndex, musicList: [...] }],
  musicStore: [...],     // 原始条目（含 $ 内部数据，如关联歌词）
  musicMeta: [...],
  musicMv: [...],
  musicDuration: [...],
  starredMusicSheets: [...],
}
```

桌面端新增 `exportLibrarySnapshot()`（放在 Dexie backend 里，只读原始表），
Web 端迁移用同样的形状（直接读 Dexie）。

## 分步实施

1. `src/common/library-format.ts` —— 线上格式与内存格式互转
2. `src/server/library/store.ts` —— 单文件存储 + 原子写 + 写队列
3. `src/server/library/ops.ts` —— 领域操作（引用计数等）
4. `src/server/library/routes.ts` —— REST 路由，挂到 `src/server/index.ts`
5. 前端：`song-store` 抽象 + `backend/http.ts` + webpack alias
6. Web 端迁移 + 桌面端推送
7. 验证 + 提交

## 风险与取舍

1. **服务端无鉴权**：任何能访问端口的人都能读写你的歌单。自用没问题，
   对外暴露必须先加鉴权（阶段 3）。
2. **单文件写放大**：改一个歌单要重写整个库（~1MB）。单用户低频操作下无所谓；
   数据涨到几十 MB 或要多人用，就该换 SQLite。
3. **桌面→服务端是单向迁移**：桌面版之后的编辑不会自动同步到服务端。
4. **两套数据可能分叉**：桌面版 Dexie 与服务端库各自演化。要合并就用
   `mode=overwrite` 重新推一次（会覆盖服务端同名歌单）。
5. **崩溃安全**：写入用「临时文件 + rename」，rename 是原子的，最坏情况是丢最后一次写；
   另存一份 `.bak`，主文件损坏时自动回退。

## 验证方式

- 服务端：接口自测（建歌单 → 加歌 → 查详情 → 删歌 → 引用计数归零后歌曲被回收）
- 迁移：浏览器造一份 Dexie 数据 → 清空服务端 → 启动 Web 版 → 服务端出现该歌单
- 桌面推送：桌面版填好 `webServer.url` → 启动 → 服务端出现桌面歌单
- 前端：Web 版建歌单 → 加歌 → **刷新页面** → 数据还在（说明确实落到了服务端）
- 单测：引用计数与导入合并逻辑抽成纯函数，用 `node:test` 覆盖
