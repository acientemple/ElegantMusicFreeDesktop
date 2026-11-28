import type { Configuration } from "webpack";
import path from "path";

import HtmlWebpackPlugin from "html-webpack-plugin";
import type IForkTsCheckerWebpackPlugin from "fork-ts-checker-webpack-plugin";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const ForkTsCheckerWebpackPlugin: typeof IForkTsCheckerWebpackPlugin = require("fork-ts-checker-webpack-plugin");

/**
 * Web 版前端构建。
 *
 * 目标：`target: "web"`，产物落在 `web-dist/`，
 * 由 Web 服务端（src/server/index.ts）静态托管。
 *
 * 与桌面版渲染进程共用 `src/renderer/core/**` 里的业务逻辑
 * （播放器控制器、完整版判定、歌单仓储等），
 * 平台相关的部分全部由 `src/web/bridge.ts` 提供，
 * 所以这里只需要处理资源与别名，不需要插件运行时那套配置。
 */
export const webConfig: Configuration = {
    mode: "production",
    target: "web",
    entry: {
        index: "./src/web/index.tsx",
    },
    module: {
        rules: [
            {
                test: /\.tsx?$/,
                exclude: /(node_modules|\.webpack)/,
                use: {
                    loader: "ts-loader",
                    options: {
                        transpileOnly: true,
                    },
                },
            },
            {
                test: /\.css$/,
                use: [{ loader: "style-loader" }, { loader: "css-loader" }],
            },
            {
                test: /\.scss$/,
                use: [
                    { loader: "style-loader" },
                    { loader: "css-loader" },
                    { loader: "sass-loader" },
                ],
            },
            {
                test: /\.(woff|woff2|eot|ttf|otf)$/i,
                type: "asset/resource",
            },
            {
                test: /\.(png|jpg|jpeg|gif)$/i,
                type: "asset/resource",
            },
            {
                test: /\.svg$/,
                use: [
                    {
                        loader: "@svgr/webpack",
                        options: {
                            prettier: false,
                            svgo: false,
                            svgoConfig: {
                                plugins: [{ removeViewBox: false }],
                            },
                            titleProp: true,
                            ref: true,
                        },
                    },
                ],
            },
        ],
    },
    resolve: {
        extensions: [".js", ".ts", ".jsx", ".tsx", ".css", ".scss"],
        alias: {
            /**
             * 顺序有讲究：`resolve.alias` 是**按键的先后顺序**做匹配的，
             * 一旦 `@renderer` 这个前缀先命中，后面的精确别名就永远不会生效。
             * 所以带 `$` 的精确匹配必须排在前面。
             */
            // 歌单仓储：桌面版是本地 Dexie，Web 版走服务端
            "@renderer/core/music-sheet/backend$": path.join(
                __dirname,
                "../src/renderer/core/music-sheet/backend/http.ts",
            ),
            // 歌曲附属数据（覆盖信息 / MV / 时长 / 歌曲详情）
            "@renderer/core/db/song-store$": path.join(
                __dirname,
                "../src/renderer/core/db/song-store-http.ts",
            ),
            // 浏览器里没有 electron-log，改用 Web 版替身
            "electron-log/renderer": path.join(
                __dirname,
                "../src/web/stubs/electron-log-renderer.ts",
            ),
            // 本地音乐要扫磁盘 + chokidar 监听，浏览器里没有
            "@renderer/core/local-music$": path.join(
                __dirname,
                "../src/web/stubs/local-music.ts",
            ),
            // 可视化的效果引擎与 8 个效果，桌面版给独立窗口用，网页版给页内浮层用
            "@renderer-visualization": path.join(
                __dirname,
                "../src/renderer-visualization",
            ),
            "@": path.join(__dirname, "../src"),
            "@renderer": path.join(__dirname, "../src/renderer"),
            "@shared": path.join(__dirname, "../src/shared"),
        },
        // 浏览器里用不到 Node 内置模块，明确报错比静默打包进去好
        fallback: {
            fs: false,
            path: false,
            child_process: false,
        },
    },
    output: {
        path: path.join(__dirname, "../web-dist"),
        filename: "static/[name].[contenthash:8].js",
        publicPath: "/",
        clean: true,
    },
    plugins: [
        new HtmlWebpackPlugin({
            template: path.join(__dirname, "../src/web/index.html"),
            filename: "index.html",
            inject: "body",
        }),
        new ForkTsCheckerWebpackPlugin({
            logger: "webpack-infrastructure",
        }),
    ],
    optimization: {
        minimize: true,
        splitChunks: {
            cacheGroups: {
                vendor: {
                    test: /[\\/]node_modules[\\/]/,
                    name: "vendor",
                    chunks: "all",
                },
            },
        },
    },
    performance: {
        hints: false,
    },
    devtool: "source-map",
};
