import type { Configuration, Compiler } from "webpack";
import path from "path";

import HtmlWebpackPlugin from "html-webpack-plugin";
import type IForkTsCheckerWebpackPlugin from "fork-ts-checker-webpack-plugin";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const ForkTsCheckerWebpackPlugin: typeof IForkTsCheckerWebpackPlugin = require("fork-ts-checker-webpack-plugin");

/**
 * 把桌面专属模块换成网页版的替身。
 *
 * 为什么不直接用 `resolve.alias` 的精确匹配：
 * 别名是**前缀**匹配，`@renderer` 会把 `@renderer/core/local-music`
 * 抢先解析成桌面版的目录；精确别名（`$` / `onlyModule`）和它**并行竞争**，
 * 谁先解析完成谁赢，结果不稳定 —— 表现就是「精确别名安静地失效，
 * 最后落回默认实现」。
 *
 * 这个插件在模块解析**之前**直接把请求换成目标文件，
 * 后续的 loader 匹配与依赖解析基准目录都按新路径走，行为是确定的。
 */
class WebModuleReplacementPlugin {
    constructor(
        private readonly rules: {
            /** 请求路径的结尾（统一用 / 分隔） */
            from: string;
            /** 替换成���个文件 */
            to: string;
        }[],
    ) {}

    apply(compiler: Compiler) {
        compiler.hooks.normalModuleFactory.tap(
            "WebModuleReplacementPlugin",
            (normalModuleFactory) => {
                normalModuleFactory.hooks.beforeResolve.tap(
                    "WebModuleReplacementPlugin",
                    (result) => {
                        if (!result.request) {
                            return;
                        }
                        const normalized = result.request.replace(/\\/g, "/");
                        for (const rule of this.rules) {
                            if (normalized.endsWith(rule.from)) {
                                result.request = rule.to;
                                return;
                            }
                        }
                    },
                );
            },
        );
    }
}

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
        /**
         * 只有**前缀**别名放在这里。
         *
         * 需要把某个模块整体换掉的（桌面专属模块、平台替身），
         * 一律用下面的 `NormalModuleReplacementPlugin` ——
         * `resolve.alias` 的精确匹配（`$` / `onlyModule`）在这个工程里
         * 不可靠：前缀别名 `@renderer` 命中得掉，但排在它前面的精确别名
         * 反而解析不到，最后会安静地落回默认实现。
         * ReplacementPlugin 直接替换模块资源，不走别名匹配，行为是确定的。
         */
        alias: [
            { name: "@", alias: path.join(__dirname, "../src") },
            { name: "@renderer", alias: path.join(__dirname, "../src/renderer") },
            { name: "@shared", alias: path.join(__dirname, "../src/shared") },
            {
                name: "@renderer-visualization",
                alias: path.join(__dirname, "../src/renderer-visualization"),
            },
        ],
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
        /**
         * 把桌面专属模块换成网页版的替身。
         *
         * 见文件开头的 `WebModuleReplacementPlugin` 说明：
         * 匹配的是解析后的资源路径，替换发生在 loader 匹配之前。
         */
        new WebModuleReplacementPlugin([
            // 浏览器里没有 electron-log
            {
                from: "electron-log/renderer",
                to: path.join(
                    __dirname,
                    "../src/web/stubs/electron-log-renderer.ts",
                ),
            },
            // 本地音乐要扫磁盘 + 监听文件系统，浏览器里没有
            {
                from: "@/renderer/core/local-music/store",
                to: path.join(
                    __dirname,
                    "../src/web/stubs/local-music/store.ts",
                ),
            },
            {
                from: "@/renderer/core/local-music",
                to: path.join(
                    __dirname,
                    "../src/web/stubs/local-music/index.ts",
                ),
            },
            // 「从服务端导入歌单」：桌面版是空实现，网页版走真实现
            {
                from: "@/renderer/core/music-sheet/server-import",
                to: path.join(__dirname, "../src/web/server-import.ts"),
            },
        ]),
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
