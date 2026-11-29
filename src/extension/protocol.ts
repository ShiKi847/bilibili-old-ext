/** 预读的 chrome.storage.local 键集合（禁止无参全量读取 storage） */
export const PRELOAD_STORAGE_KEYS = [
    'userStatus',
    'bilibili_player_settings',
    'videospeed',
] as const;

/** 同源 localStorage 配置镜像键 */
export const MIRROR_STORAGE_KEY = '__BLOD_USER_STATUS_MIRROR__';

/** 镜像结构版本号 */
const MIRROR_SCHEMA_VERSION = 1;

interface UserStatusMirrorEnvelope {
    v: number;
    hash: string;
    data: Record<string, any>;
}

/**
 * 判断当前 frame 是否需要运行扩展脚本：
 * - 顶层窗口排除纯接口/上报子域
 * - 子 frame 仅放行嵌入式播放器、登录弹窗、动态顶部菜单与消息页等必要上下文
 */
export function shouldRunInCurrentFrame(): boolean {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
        return false;
    }
    if (!location.hostname.endsWith('bilibili.com')) {
        return false;
    }
    if (window.top === window.self) {
        return !/^(api|cm|data|log)\./i.test(location.hostname);
    }
    return (
        /^(player|message|live)\.bilibili\.com$/i.test(location.hostname) ||
        (location.hostname === 't.bilibili.com' && location.pathname.startsWith('/pages/nav/')) ||
        /webplayer\/embed|html5player|\/festival\/|\/video\/[AaBb][Vv]|passport\.bilibili\.com\/login/i.test(location.href)
    );
}

/** 计算 FNV-1a 32-bit 校验和 */
export function fnv1a32(input: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

/** 从同源 localStorage 读取并校验 userStatus 镜像（0ms 同步） */
export function readUserStatusMirror(): Record<string, any> | null {
    try {
        const raw = window.localStorage.getItem(MIRROR_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<UserStatusMirrorEnvelope>;
        if (
            !parsed ||
            parsed.v !== MIRROR_SCHEMA_VERSION ||
            typeof parsed.hash !== 'string' ||
            !parsed.data ||
            typeof parsed.data !== 'object' ||
            Array.isArray(parsed.data)
        ) {
            return null;
        }
        const serialized = JSON.stringify(parsed.data);
        if (fnv1a32(serialized) !== parsed.hash) {
            return null;
        }
        return parsed.data;
    } catch {
        return null;
    }
}

/** 将 userStatus 静默写入同源 localStorage 镜像 */
export function writeUserStatusMirror(data: Record<string, any>): void {
    try {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return;
        const serialized = JSON.stringify(data);
        const envelope: UserStatusMirrorEnvelope = {
            v: MIRROR_SCHEMA_VERSION,
            hash: fnv1a32(serialized),
            data,
        };
        window.localStorage.setItem(MIRROR_STORAGE_KEY, JSON.stringify(envelope));
    } catch {
        // 隐私模式或存储受限时静默忽略
    }
}

/** 清理同源 localStorage 镜像 */
export function clearUserStatusMirror(): void {
    try {
        window.localStorage.removeItem(MIRROR_STORAGE_KEY);
    } catch {
        // 静默忽略
    }
}

const BASE64_CHUNK_SIZE = 0x8000;

/** 将 Uint8Array 分块编码为 Base64 字符串（避免大二进制栈溢出或 JSON 数字数组膨胀） */
export function uint8ToBase64(bytes: Uint8Array): string {
    if (!bytes.byteLength) return '';
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
        const chunk = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
        parts.push(String.fromCharCode(...chunk));
    }
    return btoa(parts.join(''));
}

/** 将 Base64 字符串解码为 ArrayBuffer */
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
    if (!b64) return new ArrayBuffer(0);
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

export interface SerializedFetchPayload {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    credentials?: RequestCredentials;
    mode?: RequestMode;
    cache?: RequestCache;
    redirect?: RequestRedirect;
    bodyText?: string;
    bodyBuffer?: ArrayBuffer;
    responseHeaders?: Record<string, any>;
}

export interface SerializedFetchResult {
    status: number;
    statusText: string;
    headers: [string, string][];
    url: string;
    redirected: boolean;
    type: ResponseType;
    bodyBuffer: ArrayBuffer;
}

export type BridgeRequestBody =
    | { $type: 'fetch'; payload: SerializedFetchPayload }
    | { $type: 'getValue'; key: string; def?: any }
    | { $type: 'setValue'; key: string; value: any }
    | { $type: 'deleteValue'; keys: string[] }
    | { $type: 'cookie'; domain: string }
    | { $type: 'insertCSS'; file: string; urlonly: boolean }
    | { $type: 'executeScript'; file: string; urlonly: boolean }
    | { $type: 'updateRulesetOptions'; options: chrome.declarativeNetRequest.UpdateRulesetOptions }
    | { $type: 'updateSessionRules'; rules: chrome.declarativeNetRequest.Rule[]; tab: boolean }
    | { $type: 'removeSessionRules'; ids: number[] };

export type BridgeRequest = BridgeRequestBody & { id: number };

export type BridgeMessage =
    | { kind: 'response'; id: number; ok: true; data: any }
    | { kind: 'response'; id: number; ok: false; error: string }
    | { kind: 'preload'; data: Record<string, any> }
    | { kind: 'externalUserStatusChange'; value: Record<string, any> | null }
    | { kind: 'toggleUI' };

export interface SwFetchRequestPayload {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    credentials?: RequestCredentials;
    mode?: RequestMode;
    cache?: RequestCache;
    redirect?: RequestRedirect;
    bodyText?: string;
    bodyBase64?: string;
    responseHeaders?: Record<string, any>;
}

export interface SwFetchResponseData {
    status: number;
    statusText: string;
    headers: [string, string][];
    url: string;
    redirected: boolean;
    type: ResponseType;
    bodyBase64: string;
}

export type SwRequest =
    | { $type: 'fetch'; data: SwFetchRequestPayload }
    | { $type: 'cookie'; data: string }
    | { $type: 'executeScript'; data: { files: string[]; world?: 'MAIN' | 'ISOLATED'; injectImmediately?: boolean } }
    | { $type: 'insertCSS'; data: { files: string[] } }
    | { $type: 'updateRulesetOptions'; data: chrome.declarativeNetRequest.UpdateRulesetOptions }
    | { $type: 'updateSessionRules'; data: chrome.declarativeNetRequest.Rule[]; tab: boolean }
    | { $type: 'removeSessionRules'; data: number[] };

export type SwResponse<T = any> =
    | { ok: true; data: T }
    | { ok: false; err: string };
