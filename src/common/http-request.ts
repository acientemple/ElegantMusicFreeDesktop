/**
 * 渲染进程用的 HTTP 小客户端。
 *
 * 服务端接口都是同源的（前端与代理部署在一起），所以直接用相对路径就行。
 */

export class HttpError extends Error {
    constructor(
        message: string,
        public readonly status: number,
        public readonly path: string,
    ) {
        super(message);
        this.name = "HttpError";
    }
}

export async function requestJson<T>(
    path: string,
    init?: RequestInit,
): Promise<T> {
    const response = await fetch(path, init);
    let payload: any = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok) {
        throw new HttpError(
            payload?.error ?? `${response.status} ${response.statusText}`,
            response.status,
            path,
        );
    }
    return payload as T;
}

function jsonInit(method: string, body?: unknown): RequestInit {
    return {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
    };
}

export function getJson<T>(path: string): Promise<T> {
    return requestJson<T>(path, { method: "GET" });
}

export function postJson<T>(path: string, body?: unknown): Promise<T> {
    return requestJson<T>(path, jsonInit("POST", body));
}

export function putJson<T>(path: string, body?: unknown): Promise<T> {
    return requestJson<T>(path, jsonInit("PUT", body));
}

export function patchJson<T>(path: string, body?: unknown): Promise<T> {
    return requestJson<T>(path, jsonInit("PATCH", body));
}

export function deleteJson<T>(path: string, body?: unknown): Promise<T> {
    return requestJson<T>(path, jsonInit("DELETE", body));
}
