import { test } from "node:test";
import assert from "node:assert/strict";
import { isSameOriginMedia } from "./media-origin.ts";

const PAGE_ORIGIN = "https://musicfree.example.com";
const BASE = `${PAGE_ORIGIN}/index.html`;

test("blob 音源视为同源", () => {
    assert.equal(
        isSameOriginMedia("blob:https://musicfree.example.com/1234", BASE, PAGE_ORIGIN),
        true,
    );
});

test("data 音源视为同源", () => {
    assert.equal(
        isSameOriginMedia("data:audio/mpeg;base64,AAAA", BASE, PAGE_ORIGIN),
        true,
    );
});

test("相对地址按 baseUrl 解析后同源", () => {
    // 网页版的音源就是这种形状
    assert.equal(
        isSameOriginMedia("/api/proxy?url=https%3A%2F%2Fcdn.x.com%2Fa.mp3", BASE, PAGE_ORIGIN),
        true,
    );
});

test("绝对地址同源也算", () => {
    assert.equal(
        isSameOriginMedia(`${PAGE_ORIGIN}/api/proxy?url=x`, BASE, PAGE_ORIGIN),
        true,
    );
});

test("跨域地址不同源", () => {
    assert.equal(
        isSameOriginMedia("https://cdn.other.com/a.mp3", BASE, PAGE_ORIGIN),
        false,
    );
});

test("端口不同也不同源", () => {
    assert.equal(
        isSameOriginMedia("https://musicfree.example.com:8443/a.mp3", BASE, PAGE_ORIGIN),
        false,
    );
});

test("协议不同也不同源", () => {
    assert.equal(
        isSameOriginMedia("http://musicfree.example.com/a.mp3", BASE, PAGE_ORIGIN),
        false,
    );
});

test("空地址不同源", () => {
    assert.equal(isSameOriginMedia("", BASE, PAGE_ORIGIN), false);
    assert.equal(isSameOriginMedia(null, BASE, PAGE_ORIGIN), false);
    assert.equal(isSameOriginMedia(undefined, BASE, PAGE_ORIGIN), false);
});

test("页面 origin 不透明时一律判否", () => {
    // file:// 加载的页面 origin 是 "null"，没法比较
    assert.equal(
        isSameOriginMedia("https://cdn.other.com/a.mp3", "file:///app/index.html", "null"),
        false,
    );
    // 连 blob 都不放过？不 —— blob 继承文档 origin，与文档是否同源无关
    assert.equal(
        isSameOriginMedia("blob:null/1234", "file:///app/index.html", "null"),
        true,
    );
});

test("非 http 协议（file / ftp）不同源", () => {
    assert.equal(
        isSameOriginMedia("file:///C:/music/a.mp3", BASE, PAGE_ORIGIN),
        false,
    );
    assert.equal(
        isSameOriginMedia("ftp://musicfree.example.com/a.mp3", BASE, PAGE_ORIGIN),
        false,
    );
});

test("非法地址不抛异常，判否", () => {
    assert.equal(isSameOriginMedia("http://", BASE, PAGE_ORIGIN), false);
});

test("看起来怪但其实是相对路径的地址按同源算", () => {
    // "::::" 会被解析成同源的相对路径 /::::
    assert.equal(isSameOriginMedia("::::", BASE, PAGE_ORIGIN), true);
});
