import type { Configuration } from "webpack";
import path from "path";
import webpack from "webpack";

import type IForkTsCheckerWebpackPlugin from "fork-ts-checker-webpack-plugin";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const ForkTsCheckerWebpackPlugin: typeof IForkTsCheckerWebpackPlugin = require("fork-ts-checker-webpack-plugin");

// eslint-disable-next-line @typescript-eslint/no-var-requires
const appPackageJson = require("../package.json") as { version: string };

/** 这些模块在服务端被替身接管，不能走外部引用 */
const aliasedModules = new Set(["electron", "electron-log/main", "electron-log/renderer"]);

/**
 * 仓库内部的路径别名。
 * 这些不能被当成 npm 包外部化 —— 否则产物里会留下 require("@shared/xxx")，
 * 运行时根本解析不到。
 */
const internalPrefixes = [
    "@/",
    "@shared/",
    "@main/",
    "@native/",
    "@renderer/",
    "@renderer-lrc/",
    "@renderer-minimode/",
    "@renderer-visualization/",
];

/**
 * Web 版服务端构建。
 *
 * 与桌面版主进程共用 `src/shared/` 下那套代码，靠给 `electron` 起一个替身
 * （src/server/stubs/electron.ts）来解耦 —— 这样插件运行时、AppConfig、
 * 插件存储、cookie polyfill 一行都不用改。
 *
 * 第三方包一律保持外部引用（运行时从 node_modules 加载）：
 * 插件是靠一张假的 require 表在运行时 require 这些包的，打包进去反而会坏。
 */
export const serverConfig: Configuration = {
    mode: "production",
    target: "node",
    entry: {
        index: "./src/server/index.ts",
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
        ],
    },
    resolve: {
        extensions: [".js", ".ts", ".jsx", ".tsx", ".css", ".json"],
        alias: {
            "@": path.join(__dirname, "../src"),
            "@main": path.join(__dirname, "../src/main"),
            "@shared": path.join(__dirname, "../src/shared"),
            // electron 与日志的替身
            electron: path.join(__dirname, "../src/server/stubs/electron.ts"),
            "electron-log/main": path.join(
                __dirname,
                "../src/server/stubs/electron-log.ts",
            ),
        },
    },
    output: {
        path: path.join(__dirname, "../out/web-server"),
        filename: "[name].js",
        libraryTarget: "commonjs2",
    },
    externals: [
        ({
            request,
        }: {
            request?: string;
        },
        callback: (err?: Error, result?: string) => void,
        ) => {
            const req = request || "";
            // 相对路径、绝对路径、仓库内部别名、以及被 alias 接管的模块都交给 webpack 处理
            if (
                !req ||
                req.startsWith(".") ||
                path.isAbsolute(req) ||
                aliasedModules.has(req) ||
                internalPrefixes.some((prefix) => req.startsWith(prefix))
            ) {
                return callback();
            }
            return callback(undefined, "commonjs " + req);
        },
    ],
    node: {
        __dirname: false,
        __filename: false,
    },
    plugins: [
        /**
         * 把应用版本号编进产物。
         *
         * 服务端对外报告的版本号（`/api/health`、`/api/global-context`）
         * 从此跟 `package.json` 一致，不用再手写一个会过期的字符串。
         * 部署时仍可用 `MUSICFREE_APP_VERSION` 覆盖。
         */
        new webpack.DefinePlugin({
            __APP_VERSION__: JSON.stringify(appPackageJson.version),
        }),
        new ForkTsCheckerWebpackPlugin({
            logger: "webpack-infrastructure",
        }),
    ],
    optimization: {
        minimize: false,
    },
    devtool: "source-map",
};
