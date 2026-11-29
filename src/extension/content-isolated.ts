import {
    base64ToArrayBuffer,
    BridgeMessage,
    BridgeRequest,
    clearUserStatusMirror,
    PRELOAD_STORAGE_KEYS,
    shouldRunInCurrentFrame,
    SwResponse,
    uint8ToBase64,
    writeUserStatusMirror,
} from "./protocol";

(function initIsolatedBridge() {
    if (!shouldRunInCurrentFrame()) return;

    const extBaseUrl = chrome.runtime.getURL('');
    const channel = new MessageChannel();
    const port = channel.port1;
    let portTransferred = false;

    const preloadedCache: Record<string, any> = {};
    const activeSessionRuleIds = new Set<number>();
    let lastSelfUserStatusSerialized: string | null = null;

    function dispatchHandshakeAck() {
        window.dispatchEvent(new CustomEvent(`${_MUTEX_}:handshake-ack`, { detail: extBaseUrl }));
    }

    function transferPort() {
        if (portTransferred) return;
        portTransferred = true;
        window.postMessage(
            {
                __blod_mutex: _MUTEX_,
                type: 'port',
                extBaseUrl,
            },
            '*',
            [channel.port2]
        );
    }

    window.addEventListener(`${_MUTEX_}:handshake`, () => {
        dispatchHandshakeAck();
        transferPort();
    });
    window.addEventListener(`${_MUTEX_}:request-port`, () => {
        dispatchHandshakeAck();
        transferPort();
    });

    // 立即发出一次握手应答与端口移交，兼容 MAIN 与 ISOLATED 任意注入先后顺序
    dispatchHandshakeAck();
    transferPort();

    function postToMain(message: BridgeMessage, transfer?: Transferable[]) {
        try {
            if (transfer && transfer.length) {
                port.postMessage(message, transfer);
            } else {
                port.postMessage(message);
            }
        } catch {
            // 页面销毁期间忽略投递错误
        }
    }

    const preloadPromise = (async () => {
        try {
            const data = await chrome.storage.local.get([...PRELOAD_STORAGE_KEYS]);
            for (const key of PRELOAD_STORAGE_KEYS) {
                if (Object.prototype.hasOwnProperty.call(data, key)) {
                    preloadedCache[key] = data[key];
                }
            }
            if (data.userStatus && typeof data.userStatus === 'object') {
                writeUserStatusMirror(data.userStatus);
            }
            postToMain({ kind: 'preload', data });
        } catch {
            postToMain({ kind: 'preload', data: {} });
        }
    })();

    async function handleBridgeRequest(req: BridgeRequest): Promise<{ data: any; transfer?: Transferable[] }> {
        switch (req.$type) {
            case 'getValue': {
                await preloadPromise;
                if (Object.prototype.hasOwnProperty.call(preloadedCache, req.key)) {
                    return { data: preloadedCache[req.key] };
                }
                if ((PRELOAD_STORAGE_KEYS as readonly string[]).includes(req.key)) {
                    return { data: req.def };
                }
                const res = await chrome.storage.local.get([req.key]);
                if (Object.prototype.hasOwnProperty.call(res, req.key)) {
                    preloadedCache[req.key] = res[req.key];
                    return { data: res[req.key] };
                }
                return { data: req.def };
            }
            case 'setValue': {
                if (typeof req.key === 'string' && req.key) {
                    preloadedCache[req.key] = req.value;
                    if (req.key === 'userStatus' && req.value && typeof req.value === 'object') {
                        lastSelfUserStatusSerialized = JSON.stringify(req.value);
                        writeUserStatusMirror(req.value);
                    }
                    await chrome.storage.local.set({ [req.key]: req.value });
                }
                return { data: undefined };
            }
            case 'deleteValue': {
                if (Array.isArray(req.keys) && req.keys.length) {
                    for (const key of req.keys) {
                        delete preloadedCache[key];
                        if (key === 'userStatus') {
                            lastSelfUserStatusSerialized = '__DELETED__';
                            clearUserStatusMirror();
                        }
                    }
                    await chrome.storage.local.remove(req.keys);
                }
                return { data: undefined };
            }
            case 'fetch': {
                const { bodyBuffer, ...rest } = req.payload;
                const swPayload = {
                    ...rest,
                    ...(bodyBuffer ? { bodyBase64: uint8ToBase64(new Uint8Array(bodyBuffer)) } : {}),
                };
                const res = await chrome.runtime.sendMessage({
                    $type: 'fetch',
                    data: swPayload,
                }) as SwResponse;
                if (!res || !res.ok) {
                    throw new Error(res?.err || 'Background fetch failed');
                }
                const decodedBuffer = base64ToArrayBuffer(res.data.bodyBase64 || '');
                return {
                    data: {
                        status: res.data.status,
                        statusText: res.data.statusText,
                        headers: res.data.headers,
                        url: res.data.url,
                        redirected: res.data.redirected,
                        type: res.data.type,
                        bodyBuffer: decodedBuffer,
                    },
                    transfer: [decodedBuffer],
                };
            }
            case 'cookie': {
                const res = await chrome.runtime.sendMessage({
                    $type: 'cookie',
                    data: req.domain,
                }) as SwResponse;
                if (!res || !res.ok) {
                    throw new Error(res?.err || 'Failed to read cookies');
                }
                return { data: res.data };
            }
            case 'insertCSS': {
                const cleanFile = req.file.replace(/^\/+/, '');
                const url = chrome.runtime.getURL(cleanFile);
                if (!req.urlonly) {
                    const res = await chrome.runtime.sendMessage({
                        $type: 'insertCSS',
                        data: { files: [cleanFile] },
                    }) as SwResponse;
                    if (!res || !res.ok) {
                        throw new Error(res?.err || 'Failed to insert CSS');
                    }
                }
                return { data: url };
            }
            case 'executeScript': {
                const cleanFile = req.file.replace(/^\/+/, '');
                const url = chrome.runtime.getURL(cleanFile);
                if (!req.urlonly) {
                    const res = await chrome.runtime.sendMessage({
                        $type: 'executeScript',
                        data: {
                            world: 'MAIN',
                            files: [cleanFile],
                            injectImmediately: true,
                        },
                    }) as SwResponse;
                    if (!res || !res.ok) {
                        throw new Error(res?.err || 'Failed to execute script');
                    }
                }
                return { data: url };
            }
            case 'updateRulesetOptions': {
                const res = await chrome.runtime.sendMessage({
                    $type: 'updateRulesetOptions',
                    data: req.options,
                }) as SwResponse;
                if (!res || !res.ok) {
                    throw new Error(res?.err || 'Failed to update ruleset options');
                }
                return { data: res.data };
            }
            case 'updateSessionRules': {
                const res = await chrome.runtime.sendMessage({
                    $type: 'updateSessionRules',
                    data: req.rules,
                    tab: req.tab,
                }) as SwResponse<number[]>;
                if (!res || !res.ok) {
                    throw new Error(res?.err || 'Failed to update session rules');
                }
                if (req.tab && Array.isArray(res.data)) {
                    for (const ruleId of res.data) {
                        activeSessionRuleIds.add(ruleId);
                    }
                }
                return { data: res.data || [] };
            }
            case 'removeSessionRules': {
                if (Array.isArray(req.ids) && req.ids.length) {
                    for (const ruleId of req.ids) {
                        activeSessionRuleIds.delete(ruleId);
                    }
                    const res = await chrome.runtime.sendMessage({
                        $type: 'removeSessionRules',
                        data: req.ids,
                    }) as SwResponse;
                    if (!res || !res.ok) {
                        throw new Error(res?.err || 'Failed to remove session rules');
                    }
                }
                return { data: undefined };
            }
        }
    }

    port.onmessage = async (event: MessageEvent<BridgeRequest>) => {
        const req = event.data;
        if (!req || typeof req !== 'object' || typeof req.id !== 'number') return;
        try {
            const { data, transfer } = await handleBridgeRequest(req);
            postToMain({ kind: 'response', id: req.id, ok: true, data }, transfer);
        } catch (err: any) {
            postToMain({
                kind: 'response',
                id: req.id,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    };
    port.start();

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local' || !changes.userStatus) return;
        const nextVal = changes.userStatus.newValue;
        if (nextVal && typeof nextVal === 'object') {
            preloadedCache.userStatus = nextVal;
            writeUserStatusMirror(nextVal);
            const serialized = JSON.stringify(nextVal);
            if (serialized === lastSelfUserStatusSerialized) {
                lastSelfUserStatusSerialized = null;
                return;
            }
            postToMain({ kind: 'externalUserStatusChange', value: nextVal });
        } else {
            delete preloadedCache.userStatus;
            clearUserStatusMirror();
            if (lastSelfUserStatusSerialized === '__DELETED__') {
                lastSelfUserStatusSerialized = null;
                return;
            }
            postToMain({ kind: 'externalUserStatusChange', value: null });
        }
    });

    if (window.top === window.self) {
        chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
            if (message && typeof message === 'object' && message.$type === 'toggleUI') {
                postToMain({ kind: 'toggleUI' });
                sendResponse({ ok: true });
            }
        });
    }

    const cleanupSessionRules = () => {
        if (!activeSessionRuleIds.size) return;
        const ids = Array.from(activeSessionRuleIds);
        activeSessionRuleIds.clear();
        try {
            void chrome.runtime.sendMessage({
                $type: 'removeSessionRules',
                data: ids,
            });
        } catch {
            // 忽略扩展上下文失效
        }
    };
    window.addEventListener('pagehide', cleanupSessionRules);
    window.addEventListener('beforeunload', cleanupSessionRules);

    self.documentPictureInPicture?.addEventListener('enter', () => {
        const pipWin = self.documentPictureInPicture?.window;
        if (!pipWin) return;
        const link = pipWin.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = chrome.runtime.getURL('player/video.css');
        pipWin.document.head.appendChild(link);
    });
})();
