# syntax=docker/dockerfile:1

# ── 构建阶段 ───────────────────────────────────────────────
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# 只先拷依赖清单：改依赖时能命中 Docker 层缓存
COPY package.json package-lock.json ./
# --ignore-scripts 是故意的：
# - better-sqlite3 / sharp 要编译原生模块，网页版根本用不到
# - electron 的二进制有几百兆，网页版也不需要
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY . .

# 构建前端与服务端
RUN node scripts/build-web.js && node scripts/build-web-server.js

# 内置插件：deploy/plugins/ 是入库的副本（服务器上没有桌面版的插件目录，
# 镜像得自带插件）。拷成 /app/plugins，服务端启动时会再拷进数据目录。
COPY deploy/plugins ./plugins

# ── 运行阶段 ───────────────────────────────────────────────
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    MUSICFREE_WEB_ROOT=/app/web-dist \
    MUSICFREE_RES_PATH=/app/res \
    MUSICFREE_DATA_DIR=/data \
    MUSICFREE_BUILTIN_PLUGINS=/app/plugins

WORKDIR /app

# 运行期只需要生产依赖（服务端 bundle 把第三方包留在外部引用）
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

COPY --from=builder /app/out/web-server ./out/web-server
COPY --from=builder /app/web-dist ./web-dist
COPY --from=builder /app/res ./res
# 内置主题包：服务端启动时从这里拷进数据目录
COPY --from=builder /app/themepacks ./themepacks
# 内置插件：来自 deploy/plugins/（见构建阶段），服务端首次启动时拷进数据目录
COPY --from=builder /app/plugins ./plugins

# 歌单库 / 插件 / 配置都在这里，挂了卷才能跨重启保留
VOLUME ["/data"]

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "out/web-server/index.js"]
