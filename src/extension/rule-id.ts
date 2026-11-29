const CORS_SAFELISTED_REQUEST_HEADERS = new Set([
    'accept',
    'accept-language',
    'content-language',
    'content-type',
    'user-agent',
    'referer',
]);

const ALL_RESOURCE_TYPES: chrome.declarativeNetRequest.ResourceType[] = [
    'main_frame' as chrome.declarativeNetRequest.ResourceType,
    'sub_frame' as chrome.declarativeNetRequest.ResourceType,
    'stylesheet' as chrome.declarativeNetRequest.ResourceType,
    'script' as chrome.declarativeNetRequest.ResourceType,
    'image' as chrome.declarativeNetRequest.ResourceType,
    'font' as chrome.declarativeNetRequest.ResourceType,
    'object' as chrome.declarativeNetRequest.ResourceType,
    'xmlhttprequest' as chrome.declarativeNetRequest.ResourceType,
    'ping' as chrome.declarativeNetRequest.ResourceType,
    'csp_report' as chrome.declarativeNetRequest.ResourceType,
    'media' as chrome.declarativeNetRequest.ResourceType,
    'websocket' as chrome.declarativeNetRequest.ResourceType,
    'other' as chrome.declarativeNetRequest.ResourceType,
];

const randomBaseBuf = new Uint32Array(1);
crypto.getRandomValues(randomBaseBuf);
/** 每文档随机基数（2_000_000 ~ 1_001_000_000），避免跨标签/多扩展会话规则 ID 碰撞 */
const LOCAL_RULE_ID_BASE = 2_000_000 + (randomBaseBuf[0] % 1_000_000) * 1000;
let localRuleSeq = 0;

/** 分配页面上下文无碰撞正整数规则 ID */
export function nextLocalRuleId(): number {
    localRuleSeq = (localRuleSeq + 1) % 999_999;
    return LOCAL_RULE_ID_BASE + localRuleSeq + 1;
}

/** 分配 Service Worker 临时规则 ID（范围 1_000_000 .. 1_999_998） */
export function generateSwRuleId(): number {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return 1_000_000 + (buf[0] % 999_998);
}

class HeaderBuilder {
    private headers: Record<string, chrome.declarativeNetRequest.ModifyHeaderInfo> = {};

    constructor(
        initial?: chrome.declarativeNetRequest.ModifyHeaderInfo | chrome.declarativeNetRequest.ModifyHeaderInfo[]
    ) {
        if (initial) {
            const list = Array.isArray(initial) ? initial : [initial];
            this.push(...list);
        }
    }

    push(...items: chrome.declarativeNetRequest.ModifyHeaderInfo[]) {
        for (const item of items) {
            this.headers[item.header.toLowerCase()] = item;
        }
    }

    set(record?: Record<string, any>) {
        if (!record) return;
        for (const [header, val] of Object.entries(record)) {
            if (val !== undefined && val !== null && val !== false && val !== '') {
                this.push({
                    header,
                    operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
                    value: String(val),
                });
            } else {
                this.push({
                    header,
                    operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation,
                });
            }
        }
    }

    toJSON(): chrome.declarativeNetRequest.ModifyHeaderInfo[] {
        return Object.values(this.headers);
    }
}

/** 规范化 DNR urlFilter（保留如 `.m4s?` / `.flv?` 等子串匹配模式，补全协议相对 URL） */
function normalizeUrlFilter(input: RequestInfo | URL): string {
    let raw: string;
    if (input instanceof Request) {
        raw = input.url;
    } else if (input instanceof URL) {
        raw = input.href;
    } else {
        raw = String(input);
    }
    if (raw.startsWith('//')) {
        return `https:${raw}`;
    }
    return raw;
}

/** 转换 HeadersInit 为普通键值对 */
export function normalizeHeadersRecord(headers?: HeadersInit): Record<string, string> | undefined {
    if (!headers) return undefined;
    const out: Record<string, string> = {};
    if (headers instanceof Headers) {
        headers.forEach((value, key) => {
            out[key] = value;
        });
    } else if (Array.isArray(headers)) {
        for (const [key, value] of headers) {
            if (key) out[key] = value;
        }
    } else {
        for (const [key, value] of Object.entries(headers)) {
            if (value !== undefined) {
                out[key] = String(value);
            }
        }
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * 构建页面 fetch / 下载用 declarativeNetRequest 请求头修改规则
 */
export function escapeForbidHeader(
    input: RequestInfo | URL,
    requestHeaders?: Record<string, any>,
    responseHeaders?: Record<string, any>,
    initiatorOrigin = typeof location !== 'undefined' ? location.origin : 'https://www.bilibili.com'
): [chrome.declarativeNetRequest.Rule, number] {
    const id = nextLocalRuleId();
    const request = new HeaderBuilder({
        header: 'origin',
        operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation,
    });
    const response = new HeaderBuilder([
        {
            header: 'Access-Control-Allow-Credentials',
            operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
            value: 'true',
        },
        {
            header: 'Access-Control-Allow-Methods',
            operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
            value: 'GET,POST,PUT,OPTIONS,DELETE',
        },
        {
            header: 'Access-Control-Allow-Origin',
            operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
            value: initiatorOrigin,
        },
    ]);

    const forbiddenHeaders = ['Content-Type'];
    if (requestHeaders) {
        request.set(requestHeaders);
        for (const [key, val] of Object.entries(requestHeaders)) {
            if (!CORS_SAFELISTED_REQUEST_HEADERS.has(key.toLowerCase()) && val) {
                forbiddenHeaders.push(key);
            }
        }
    }
    if (forbiddenHeaders.length) {
        response.push({
            header: 'Access-Control-Allow-Headers',
            operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
            value: forbiddenHeaders.join(','),
        });
    }
    if (responseHeaders) {
        response.set(responseHeaders);
    }

    const reqList = request.toJSON();
    const resList = response.toJSON();
    const action: chrome.declarativeNetRequest.RuleAction = {
        type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
    };
    if (reqList.length) action.requestHeaders = reqList;
    if (resList.length) action.responseHeaders = resList;

    const rule: chrome.declarativeNetRequest.Rule = {
        id,
        priority: 1,
        action,
        condition: {
            urlFilter: normalizeUrlFilter(input),
            resourceTypes: ALL_RESOURCE_TYPES,
        },
    };
    return [rule, id];
}

/**
 * 构建后台 Service Worker 跨域 fetch 专用规则
 */
export function swFetchHeader(
    input: string,
    requestHeaders?: Record<string, any>,
    responseHeaders?: Record<string, any>
): [chrome.declarativeNetRequest.Rule, number] {
    const id = generateSwRuleId();
    const request = new HeaderBuilder({
        header: 'origin',
        operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation,
    });
    const response = new HeaderBuilder();
    request.set(requestHeaders);
    response.set(responseHeaders);

    const reqList = request.toJSON();
    const resList = response.toJSON();
    const action: chrome.declarativeNetRequest.RuleAction = {
        type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
    };
    if (reqList.length) action.requestHeaders = reqList;
    if (resList.length) action.responseHeaders = resList;

    const rule: chrome.declarativeNetRequest.Rule = {
        id,
        priority: 1,
        action,
        condition: {
            urlFilter: normalizeUrlFilter(input),
            resourceTypes: ALL_RESOURCE_TYPES,
        },
    };
    return [rule, id];
}
