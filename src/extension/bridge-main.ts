import {
    BridgeMessage,
    BridgeRequest,
    BridgeRequestBody,
    SerializedFetchPayload,
    SerializedFetchResult,
} from "./protocol";
import { escapeForbidHeader, normalizeHeadersRecord } from "./rule-id";

let extBaseUrl = '';
let bridgePort: MessagePort | null = null;
let nextRequestId = 1;

interface PendingRequest {
    resolve: (value: any) => void;
    reject: (reason?: any) => void;
}

interface QueuedMessage {
    request: BridgeRequest;
    transfer?: Transferable[];
}

const pendingRequests = new Map<number, PendingRequest>();
const outboundQueue: QueuedMessage[] = [];

const preloadSubscribers: ((data: Record<string, any>) => void)[] = [];
let preloadedData: Record<string, any> | null = null;

const externalUserStatusSubscribers: ((value: Record<string, any> | null) => void)[] = [];
const toggleUISubscribers: (() => void)[] = [];

function captureExtBaseUrl(candidate: unknown) {
    if (!extBaseUrl && typeof candidate === 'string' && candidate.startsWith('chrome-extension://')) {
        extBaseUrl = candidate.endsWith('/') ? candidate : `${candidate}/`;
    }
}

window.addEventListener(`${_MUTEX_}:handshake-ack`, (event) => {
    if (event instanceof CustomEvent) {
        captureExtBaseUrl(event.detail);
    }
});

window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || payload.__blod_mutex !== _MUTEX_) return;
    if (payload.extBaseUrl) {
        captureExtBaseUrl(payload.extBaseUrl);
    }
    if (payload.type === 'port' && event.ports?.[0] && !bridgePort) {
        bridgePort = event.ports[0];
        bridgePort.onmessage = handlePortMessage;
        bridgePort.start();
        while (outboundQueue.length) {
            const item = outboundQueue.shift()!;
            if (item.transfer && item.transfer.length) {
                bridgePort.postMessage(item.request, item.transfer);
            } else {
                bridgePort.postMessage(item.request);
            }
        }
    }
});

// 同步触发一次握手事件（若 ISOLATED 先注入则 0ms 同步回填 extBaseUrl）
window.dispatchEvent(new Event(`${_MUTEX_}:handshake`));
if (!bridgePort) {
    window.dispatchEvent(new Event(`${_MUTEX_}:request-port`));
}

function handlePortMessage(event: MessageEvent<BridgeMessage>) {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    switch (msg.kind) {
        case 'response': {
            const pending = pendingRequests.get(msg.id);
            if (!pending) return;
            pendingRequests.delete(msg.id);
            if (msg.ok) {
                pending.resolve(msg.data);
            } else {
                pending.reject(new Error(msg.error || 'Extension bridge request failed'));
            }
            break;
        }
        case 'preload': {
            preloadedData = msg.data || {};
            while (preloadSubscribers.length) {
                const cb = preloadSubscribers.shift();
                cb?.(preloadedData);
            }
            break;
        }
        case 'externalUserStatusChange': {
            for (const cb of externalUserStatusSubscribers) {
                try {
                    cb(msg.value);
                } catch {
                    // 忽略单个订阅者异常
                }
            }
            break;
        }
        case 'toggleUI': {
            for (const cb of toggleUISubscribers) {
                try {
                    cb();
                } catch {
                    // 忽略单个订阅者异常
                }
            }
            break;
        }
    }
}

function sendBridgeRequest<T = any>(
    requestBody: BridgeRequestBody,
    transfer?: Transferable[]
): Promise<T> {
    const id = nextRequestId++;
    const request = { ...requestBody, id } as BridgeRequest;
    return new Promise<T>((resolve, reject) => {
        pendingRequests.set(id, { resolve, reject });
        if (bridgePort) {
            try {
                if (transfer && transfer.length) {
                    bridgePort.postMessage(request, transfer);
                } else {
                    bridgePort.postMessage(request);
                }
            } catch (err) {
                pendingRequests.delete(id);
                reject(err);
            }
        } else {
            outboundQueue.push({ request, transfer });
            window.dispatchEvent(new Event(`${_MUTEX_}:request-port`));
        }
    });
}

function fireAndForgetBridgeRequest(requestBody: BridgeRequestBody): void {
    const id = nextRequestId++;
    const request = { ...requestBody, id } as BridgeRequest;
    if (bridgePort) {
        try {
            bridgePort.postMessage(request);
        } catch {
            // 忽略页面卸载期间投递失败
        }
    } else {
        outboundQueue.push({ request });
        window.dispatchEvent(new Event(`${_MUTEX_}:request-port`));
    }
}

/** 订阅 ISOLATED 世界预读存储到达（主流程无镜像冷启动使用） */
export function onPreloadStorage(callback: (data: Record<string, any>) => void): void {
    if (preloadedData) {
        callback(preloadedData);
    } else {
        preloadSubscribers.push(callback);
    }
}

/** 订阅来自其他标签页 / 子域的 userStatus 外部变更 */
export function onExternalUserStatusChange(callback: (value: Record<string, any> | null) => void): void {
    externalUserStatusSubscribers.push(callback);
}

/** 订阅工具栏扩展图标点击唤出/切换设置界面指令 */
export function onToggleUICommand(callback: () => void): void {
    toggleUISubscribers.push(callback);
}

function resolveRawUrl(input: RequestInfo | URL): string {
    if (input instanceof Request) {
        return new URL(input.url, location.href).href;
    }
    if (input instanceof URL) {
        return input.href;
    }
    return new URL(String(input), location.href).href;
}

export class ExtensionGM {
    /**
     * 0ms 同步解析扩展内部静态资源绝对 URL
     */
    getResourceURL(file: string): string {
        const cleanFile = file.replace(/^\/+/, '');
        if (!extBaseUrl) {
            throw new Error(`Extension base URL not ready for resource: ${cleanFile}`);
        }
        return `${extBaseUrl}${cleanFile}`;
    }

    /**
     * 跨域或修改受限请求头的 fetch 封装
     */
    async fetch(
        input: RequestInfo | URL,
        init?: RequestInit,
        sw = false,
        responseHeaders?: Record<string, any>
    ): Promise<Response> {
        const resolvedUrl = resolveRawUrl(input);
        const clonedInit: RequestInit = init ? { ...init } : {};
        const reqHeaders = normalizeHeadersRecord(clonedInit.headers);

        if (sw) {
            const payload: SerializedFetchPayload = {
                url: resolvedUrl,
                method: clonedInit.method,
                headers: reqHeaders,
                credentials: clonedInit.credentials,
                mode: clonedInit.mode,
                cache: clonedInit.cache,
                redirect: clonedInit.redirect,
                responseHeaders,
            };
            const transfer: Transferable[] = [];
            if (clonedInit.body !== undefined && clonedInit.body !== null) {
                const body = clonedInit.body;
                if (typeof body === 'string') {
                    payload.bodyText = body;
                } else if (body instanceof URLSearchParams) {
                    payload.bodyText = body.toString();
                } else if (body instanceof ArrayBuffer) {
                    const copy = body.slice(0);
                    payload.bodyBuffer = copy;
                    transfer.push(copy);
                } else if (ArrayBuffer.isView(body)) {
                    const copy = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
                    payload.bodyBuffer = copy;
                    transfer.push(copy);
                } else if (body instanceof Blob) {
                    const ab = await body.arrayBuffer();
                    payload.bodyBuffer = ab;
                    transfer.push(ab);
                } else {
                    throw new TypeError('Unsupported request body type for background fetch');
                }
            }
            const res = await sendBridgeRequest<SerializedFetchResult>(
                { $type: 'fetch', payload },
                transfer
            );
            const headers = new Headers();
            if (Array.isArray(res.headers)) {
                for (const [k, v] of res.headers) {
                    if (k) {
                        try {
                            headers.append(k, v ?? '');
                        } catch {
                            // 忽略非法响应头名
                        }
                    }
                }
            }
            const response = new Response(res.bodyBuffer, {
                status: res.status,
                statusText: res.statusText,
                headers,
            });
            Object.defineProperties(response, {
                url: { value: res.url },
                redirected: { value: res.redirected },
                type: { value: res.type },
            });
            return response;
        }

        const [rule, fallbackId] = escapeForbidHeader(
            resolvedUrl,
            reqHeaders,
            responseHeaders,
            location.origin
        );
        const assignedIds = await this.updateSessionRules([rule], true);
        const idsToRemove = assignedIds.length ? assignedIds : [fallbackId];
        delete clonedInit.headers;
        try {
            return await fetch(resolvedUrl, clonedInit);
        } finally {
            this.removeSessionRules(idsToRemove);
        }
    }

    getValue<T>(key: string, def?: T): Promise<T> {
        return sendBridgeRequest<T>({ $type: 'getValue', key, def });
    }

    setValue(key: string, value: any): void {
        fireAndForgetBridgeRequest({ $type: 'setValue', key, value });
    }

    deleteValue(...keys: string[]): void {
        fireAndForgetBridgeRequest({ $type: 'deleteValue', keys });
    }

    cookie(): Promise<chrome.cookies.Cookie[]> {
        const parts = location.host.split('.');
        if (parts.length > 2) parts.shift();
        return sendBridgeRequest<chrome.cookies.Cookie[]>({
            $type: 'cookie',
            domain: parts.join('.'),
        });
    }

    insertCSS(file: string, urlonly = false): Promise<string> {
        if (urlonly && extBaseUrl) {
            return Promise.resolve(this.getResourceURL(file));
        }
        return sendBridgeRequest<string>({ $type: 'insertCSS', file, urlonly });
    }

    executeScript(file: string, urlonly = false): Promise<string> {
        if (urlonly && extBaseUrl) {
            return Promise.resolve(this.getResourceURL(file));
        }
        return sendBridgeRequest<string>({ $type: 'executeScript', file, urlonly });
    }

    updateRulesetOptions(options: chrome.declarativeNetRequest.UpdateRulesetOptions): Promise<void> {
        return sendBridgeRequest<void>({ $type: 'updateRulesetOptions', options });
    }

    updateSessionRules(rules: chrome.declarativeNetRequest.Rule[], tab = true): Promise<number[]> {
        return sendBridgeRequest<number[]>({ $type: 'updateSessionRules', rules, tab });
    }

    removeSessionRules(ids: number | number[]): void {
        const list = Array.isArray(ids) ? ids : [ids];
        if (!list.length) return;
        fireAndForgetBridgeRequest({ $type: 'removeSessionRules', ids: list });
    }

    async modifyRequestheader(
        input: string,
        requestHeaders?: Record<string, any>,
        responseHeaders?: Record<string, any>,
        tab = true
    ): Promise<() => void> {
        const [rule, fallbackId] = escapeForbidHeader(
            input,
            requestHeaders,
            responseHeaders,
            location.origin
        );
        const assignedIds = await this.updateSessionRules([rule], tab);
        const idsToRemove = assignedIds.length ? assignedIds : [fallbackId];
        return () => {
            this.removeSessionRules(idsToRemove);
        };
    }
}

export const GM = new ExtensionGM();
