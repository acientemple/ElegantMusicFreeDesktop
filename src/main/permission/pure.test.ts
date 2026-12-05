import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    collapseMediaTypes,
    decidePermission,
    describeDenial,
    isAppOrigin,
} from "./pure.ts";

describe("权限判定", () => {
    it("放行主框架的麦克风请求（音频识别歌词需要）", () => {
        assert.equal(
            decidePermission({
                permission: "media",
                mediaType: "audio",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "allow",
        );
    });

    it("拒绝摄像头请求（应用没有用到摄像头的场景）", () => {
        assert.equal(
            decidePermission({
                permission: "media",
                mediaType: "video",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("媒体类型未知时拒绝", () => {
        assert.equal(
            decidePermission({
                permission: "media",
                mediaType: "unknown",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("媒体权限缺少类型信息时拒绝", () => {
        assert.equal(
            decidePermission({
                permission: "media",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("子框架发起的媒体请求一律拒绝", () => {
        // 本应用的界面都在主框架里，子框架只可能来自第三方内容
        assert.equal(
            decidePermission({
                permission: "media",
                mediaType: "audio",
                requestingOrigin: "https://evil.example.com",
                isMainFrame: false,
            }),
            "deny",
        );
    });

    it("主框架信息缺失时拒绝（信息缺失按最坏情况处理）", () => {
        // details 缺失时 isMainFrame 是 undefined，
        // 若写成「只有 false 才拒绝」就会被意外放行
        assert.equal(
            decidePermission({
                permission: "media",
                mediaType: "audio",
                requestingOrigin: "file://",
            }),
            "deny",
        );
    });

    it("默认拒绝定位权限", () => {
        assert.equal(
            decidePermission({
                permission: "geolocation",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("默认拒绝通知权限", () => {
        assert.equal(
            decidePermission({
                permission: "notifications",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("默认拒绝剪贴板读取", () => {
        assert.equal(
            decidePermission({
                permission: "clipboard-read",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("默认拒绝屏幕捕获", () => {
        assert.equal(
            decidePermission({
                permission: "display-capture",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("默认拒绝串口、USB、HID", () => {
        for (const permission of ["serial", "usb", "hid"]) {
            assert.equal(
                decidePermission({
                    permission,
                    requestingOrigin: "file://",
                    isMainFrame: true,
                }),
                "deny",
            );
        }
    });

    it("未知权限类型一律拒绝", () => {
        assert.equal(
            decidePermission({
                permission: "unknown",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("权限类型大小写不敏感（Chromium 用的是全小写）", () => {
        assert.equal(
            decidePermission({
                permission: "MEDIA",
                mediaType: "audio",
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
            "大写不在白名单里，应当拒绝而不是被误放行",
        );
    });
});

describe("媒体类型数组收敛", () => {
    it("只有音频时收敛为 audio", () => {
        assert.equal(collapseMediaTypes(["audio"]), "audio");
    });

    it("只有视频时收敛为 video", () => {
        assert.equal(collapseMediaTypes(["video"]), "video");
    });

    it("音频视频混要时收敛为 video（不能只看到 audio 就放行）", () => {
        // getUserMedia({audio: true, video: true}) 会传 ['audio', 'video']
        // 若按数组里有 audio 就放行，摄像头就被漏掉了
        assert.equal(collapseMediaTypes(["audio", "video"]), "video");
        assert.equal(
            decidePermission({
                permission: "media",
                mediaType: collapseMediaTypes(["audio", "video"]),
                requestingOrigin: "file://",
                isMainFrame: true,
            }),
            "deny",
        );
    });

    it("空数组与 undefined 都返回 undefined（后续按拒绝处理）", () => {
        assert.equal(collapseMediaTypes([]), undefined);
        assert.equal(collapseMediaTypes(undefined), undefined);
    });
});

describe("应用自身 origin 识别", () => {
    it("file:// 是应用自身的 origin", () => {
        assert.equal(isAppOrigin("file://"), true);
        assert.equal(isAppOrigin("file:///C:/app/index.html"), true);
    });

    it("开发态的 localhost 是应用自身的 origin", () => {
        assert.equal(isAppOrigin("http://localhost:3000"), true);
        assert.equal(isAppOrigin("http://127.0.0.1:8080"), true);
    });

    it("外部站点不是应用自身的 origin", () => {
        assert.equal(isAppOrigin("https://evil.example.com"), false);
        assert.equal(isAppOrigin("http://localhost.evil.com"), false);
        assert.equal(isAppOrigin(""), false);
        assert.equal(isAppOrigin(undefined), false);
    });
});

describe("拒绝原因说明", () => {
    it("媒体权限说明里带类型与来源", () => {
        const reason = describeDenial({
            permission: "media",
            mediaType: "video",
            requestingOrigin: "https://evil.example.com",
        });
        assert.ok(reason.includes("video"));
        assert.ok(reason.includes("evil.example.com"));
    });

    it("其它权限说明里带权限名", () => {
        const reason = describeDenial({
            permission: "geolocation",
            requestingOrigin: "file://",
        });
        assert.ok(reason.includes("geolocation"));
    });
});
