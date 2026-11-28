/**
 * 服务端 HTTP 小工具。
 */

import type http from "http";

export function sendJson(
    res: http.ServerResponse,
    data: unknown,
    status = 200,
) {
    const body = JSON.stringify(data ?? null);
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store",
    });
    res.end(body);
}

export async function readBody(req: http.IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString("utf-8");
}

/** 读 JSON 请求体，解析失败抛错（由调用方转成 400） */
export async function readJson<T>(req: http.IncomingMessage): Promise<T> {
    const raw = await readBody(req);
    if (!raw) {
        return {} as T;
    }
    try {
        return JSON.parse(raw) as T;
    } catch {
        throw new Error("invalid json");
    }
}
