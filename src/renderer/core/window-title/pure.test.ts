import assert from "node:assert/strict";
import test from "node:test";
import {
    BRAND_FALLBACK,
    buildWindowTitle,
    VISUALIZATION_FALLBACK,
} from "./pure.ts";

test("主窗口只显示品牌名", () => {
    assert.equal(
        buildWindowTitle("BaiduDock（古楼亭）", "main"),
        "BaiduDock（古楼亭）",
    );
});

test("英文界面显示纯英文品牌名", () => {
    assert.equal(buildWindowTitle("BaiduDock", "main"), "BaiduDock");
});

test("可视化窗口带后缀", () => {
    assert.equal(
        buildWindowTitle("BaiduDock", "visualization", "Visualization"),
        "BaiduDock Visualization",
    );
});

test("品牌名缺失时用兜底，不能出现空标题", () => {
    assert.equal(buildWindowTitle(undefined, "main"), BRAND_FALLBACK);
    assert.equal(buildWindowTitle("", "main"), BRAND_FALLBACK);
    assert.equal(buildWindowTitle("   ", "main"), BRAND_FALLBACK);
});

test("可视化后缀缺失时用兜底", () => {
    assert.equal(
        buildWindowTitle("BaiduDock", "visualization"),
        `BaiduDock ${VISUALIZATION_FALLBACK}`,
    );
});

test("默认是主窗口", () => {
    assert.equal(buildWindowTitle("BaiduDock"), "BaiduDock");
});
