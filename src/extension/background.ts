import {
    base64ToArrayBuffer,
    SwFetchRequestPayload,
    SwFetchResponseData,
    SwRequest,
    SwResponse,
    uint8ToBase64,
} from "./protocol";
import { swFetchHeader } from "./rule-id";

const GLOBAL_RULES_SESSION_KEY = 'globalSessionRuleTimestamps';
const STALE_GLOBAL_RULE_TTL_MS = 5 * 60 * 1000;

async function allocateNonCollidingIds(rules: chrome.declarativeNetRequest.Rule[]): Promise<chrome.declarativeNetRequest.Rule[]> {
    const existing = await chrome.declarativeNetRequest.getSessionRules();
    const usedIds = new Set<number>(existing.map(r => r.id));
    return rules.map(rule => {
        let candidate = Number.isInteger(rule.id) && rule.id > 0 ? rule.id : 1_000_000;
        while (usedIds.has(candidate)) {
            candidate = candidate >= 2_100_000_000 ? 1_000_000 : candidate + 1;
        }
        usedIds.add(candidate);
        return {
            ...rule,
            id: candidate,
        };
    });
}

async function cleanupStaleGlobalRules(): Promise<void> {
    try {
        const stored = await chrome.storage.session.get(GLOBAL_RULES_SESSION_KEY);
        const record: Record<string, number> = stored[GLOBAL_RULES_SESSION_KEY] || {};
        const entries = Object.entries(record);
        if (!entries.length) return;

        const now = Date.now();
        const expiredIds: number[] = [];
        const remaining: Record<string, number> = {};
        for (const [idStr, ts] of entries) {
            if (now - ts > STALE_GLOBAL_RULE_TTL_MS) {
                expiredIds.push(Number(idStr));
            } else {
                remaining[idStr] = ts;
            }
        }
        if (expiredIds.length) {
            await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: expiredIds });
            await chrome.storage.session.set({ [GLOBAL_RULES_SESSION_KEY]: remaining });
        }
    } catch {
        // 忽略清理期间的非致命异常
    }
}

async function trackGlobalRules(ids: number[]): Promise<void> {
    if (!ids.length) return;
    try {
        const stored = await chrome.storage.session.get(GLOBAL_RULES_SESSION_KEY);
        const record: Record<string, number> = stored[GLOBAL_RULES_SESSION_KEY] || {};
        const now = Date.now();
        for (const id of ids) {
            record[String(id)] = now;
        }
        await chrome.storage.session.set({ [GLOBAL_RULES_SESSION_KEY]: record });
    } catch {
        // 忽略
    }
}

async function untrackGlobalRules(ids: number[]): Promise<void> {
    if (!ids.length) return;
    try {
        const stored = await chrome.storage.session.get(GLOBAL_RULES_SESSION_KEY);
        const record: Record<string, number> = stored[GLOBAL_RULES_SESSION_KEY] || {};
        let changed = false;
        for (const id of ids) {
            const key = String(id);
            if (Object.prototype.hasOwnProperty.call(record, key)) {
                delete record[key];
                changed = true;
            }
        }
        if (changed) {
            await chrome.storage.session.set({ [GLOBAL_RULES_SESSION_KEY]: record });
        }
    } catch {
        // 忽略
    }
}

async function handleSwFetch(payload: SwFetchRequestPayload): Promise<SwFetchResponseData> {
    const [rawRule] = swFetchHeader(payload.url, payload.headers, payload.responseHeaders);
    const [rule] = await allocateNonCollidingIds([rawRule]);
    const ruleId = rule.id;

    await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [ruleId],
        addRules: [rule],
    });

    try {
        const init: RequestInit = {
            method: payload.method,
            credentials: payload.credentials,
            mode: payload.mode,
            cache: payload.cache,
            redirect: payload.redirect,
        };
        if (payload.bodyBase64) {
            init.body = base64ToArrayBuffer(payload.bodyBase64);
        } else if (payload.bodyText !== undefined) {
            init.body = payload.bodyText;
        }

        const response = await fetch(payload.url, init);
        const buffer = await response.arrayBuffer();
        return {
            status: response.status,
            statusText: response.statusText,
            headers: [...response.headers],
            url: response.url,
            redirected: response.redirected,
            type: response.type,
            bodyBase64: uint8ToBase64(new Uint8Array(buffer)),
        };
    } finally {
        try {
            await chrome.declarativeNetRequest.updateSessionRules({
                removeRuleIds: [ruleId],
            });
        } catch {
            // 忽略规则已被移除的异常
        }
    }
}

async function handleSwMessage(
    message: SwRequest,
    sender: chrome.runtime.MessageSender
): Promise<SwResponse> {
    try {
        switch (message.$type) {
            case 'fetch': {
                const data = await handleSwFetch(message.data);
                return { ok: true, data };
            }
            case 'cookie': {
                const cookies = await chrome.cookies.getAll({ domain: message.data || '' });
                return { ok: true, data: cookies };
            }
            case 'executeScript': {
                if (!sender.tab?.id) throw new Error('Missing sender tab id');
                const target: chrome.scripting.InjectionTarget = {
                    tabId: sender.tab.id,
                    ...(typeof sender.frameId === 'number' ? { frameIds: [sender.frameId] } : {}),
                };
                const res = await chrome.scripting.executeScript({
                    target,
                    files: message.data.files,
                    world: message.data.world || 'MAIN',
                    injectImmediately: message.data.injectImmediately ?? true,
                });
                return { ok: true, data: res };
            }
            case 'insertCSS': {
                if (!sender.tab?.id) throw new Error('Missing sender tab id');
                const target: chrome.scripting.InjectionTarget = {
                    tabId: sender.tab.id,
                    ...(typeof sender.frameId === 'number' ? { frameIds: [sender.frameId] } : {}),
                };
                await chrome.scripting.insertCSS({
                    target,
                    files: message.data.files,
                });
                return { ok: true, data: null };
            }
            case 'updateRulesetOptions': {
                await chrome.declarativeNetRequest.updateEnabledRulesets(message.data);
                return { ok: true, data: null };
            }
            case 'updateSessionRules': {
                await cleanupStaleGlobalRules();
                const tabId = sender.tab?.id;
                const scoped = (message.data || []).map(rule => {
                    const cloned: chrome.declarativeNetRequest.Rule = {
                        ...rule,
                        condition: { ...rule.condition },
                    };
                    if (message.tab && typeof tabId === 'number') {
                        cloned.condition.tabIds = [tabId];
                    }
                    return cloned;
                });
                const rulesToAdd = await allocateNonCollidingIds(scoped);
                const ids = rulesToAdd.map(r => r.id);
                await chrome.declarativeNetRequest.updateSessionRules({
                    removeRuleIds: ids,
                    addRules: rulesToAdd,
                });
                if (!message.tab) {
                    await trackGlobalRules(ids);
                }
                return { ok: true, data: ids };
            }
            case 'removeSessionRules': {
                const ids = (message.data || []).filter(id => Number.isInteger(id) && id > 0);
                if (ids.length) {
                    await chrome.declarativeNetRequest.updateSessionRules({
                        removeRuleIds: ids,
                    });
                    await untrackGlobalRules(ids);
                }
                await cleanupStaleGlobalRules();
                return { ok: true, data: null };
            }
            default:
                return { ok: false, err: 'Unknown message type' };
        }
    } catch (err: any) {
        return {
            ok: false,
            err: err instanceof Error ? err.message : String(err),
        };
    }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!sender.tab || !message || typeof message !== 'object' || !('$type' in message)) {
        return;
    }
    (async () => {
        const res = await handleSwMessage(message as SwRequest, sender);
        sendResponse(res);
    })();
    return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
    try {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        const idsToRemove = rules
            .filter(rule => rule.condition?.tabIds?.includes(tabId))
            .map(rule => rule.id);
        if (idsToRemove.length) {
            await chrome.declarativeNetRequest.updateSessionRules({
                removeRuleIds: idsToRemove,
            });
        }
    } catch {
        // 忽略清理异常
    }
});

chrome.action.onClicked.addListener(async (tab) => {
    try {
        const isBilibiliTab = Boolean(
            tab.id &&
            tab.url &&
            /^https?:\/\/([^/]+\.)?bilibili\.com(\/|$)/i.test(tab.url)
        );
        if (isBilibiliTab && typeof tab.id === 'number') {
            try {
                await chrome.tabs.sendMessage(tab.id, { $type: 'toggleUI' }, { frameId: 0 });
            } catch {
                // 若标签页在安装/更新扩展前已打开导致未注入脚本，刷新以激活
                await chrome.tabs.reload(tab.id);
            }
            return;
        }

        const existingTabs = await chrome.tabs.query({ url: '*://*.bilibili.com/*' });
        const target = existingTabs.find(t => typeof t.id === 'number');
        if (target && typeof target.id === 'number') {
            if (typeof target.windowId === 'number') {
                await chrome.windows.update(target.windowId, { focused: true });
            }
            await chrome.tabs.update(target.id, { active: true });
            return;
        }
        await chrome.tabs.create({ url: 'https://www.bilibili.com/' });
    } catch (err) {
        console.error('[Bilibili-Old] Action click error:', err);
    }
});
