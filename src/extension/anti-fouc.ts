import type { userStatus as DefaultUserStatus } from "../core/userstatus";

const ANTI_FOUC_STYLE_ID = 'blod-anti-fouc';
const ANTI_FOUC_ATTR = 'data-blod-anti-fouc';
const ANTI_FOUC_TIMEOUT_MS = 2000;

let activeBarrier = false;
let safetyTimer: number | undefined;
let errorListenerBound = false;

const ANTI_FOUC_CSS = [
    `html[${ANTI_FOUC_ATTR}="1"]{background:#fff!important;}`,
    `html[${ANTI_FOUC_ATTR}="1"] body,`,
    `html[${ANTI_FOUC_ATTR}="1"] #i_cecream,`,
    `html[${ANTI_FOUC_ATTR}="1"] #app,`,
    `html[${ANTI_FOUC_ATTR}="1"] #biliMainHeader,`,
    `html[${ANTI_FOUC_ATTR}="1"] .bili-feed4,`,
    `html[${ANTI_FOUC_ATTR}="1"] .bili-header{opacity:0!important;visibility:hidden!important;pointer-events:none!important;}`,
].join('');

function handleGlobalError(event: ErrorEvent) {
    if (!activeBarrier) return;
    // 放行拦截延迟新版 video.js 主动抛出的中止错误，避免过早撤除屏障
    const msg = typeof event.message === 'string' ? event.message : '';
    if (msg.includes('[Bilibili-Old] Blocked late modern Vue runtime')) {
        return;
    }
    if (event.filename && event.filename.startsWith('chrome-extension://')) {
        releaseAntiFoucBarrier();
    }
}

/**
 * 判断当前路由是否命中执行整页 DOM 重写的旧版页面规则。
 * 仅在顶层非移动版窗口中评估；若传入 status 则严格遵循用户开关。
 */
export function shouldMaskRouteForRewrite(status?: Partial<typeof DefaultUserStatus> | null): boolean {
    if (window.top !== window.self) return false;
    const host = location.hostname;
    if (host === 'm.bilibili.com') return false;

    const href = location.href;
    const pathname = location.pathname;

    // 个人空间（开启重写时整页替换为 space.html）
    if (host === 'space.bilibili.com') {
        return status ? Boolean(status.space) : true;
    }
    // 动态主页（默认关闭，仅用户明确启用时才遮蔽）
    if (host === 't.bilibili.com' && /^\/(\?|#|$)/.test(pathname)) {
        return status ? Boolean(status.dynamic) : false;
    }
    // 搜索页
    if (host === 'search.bilibili.com') {
        return status ? Boolean(status.search) : true;
    }
    // B 站主页（兼容海外跳转 /zh-Hans、/zh-Hant 及含 2019 拜年祭回跳）
    if (host === 'www.bilibili.com' && /^\/(?:zh-[a-z]+\/?)?(?:index\.[^/]*)?$/i.test(pathname)) {
        if (document.referrer.includes('blackboard/bnj2019.html')) {
            return true;
        }
        return status ? Boolean(status.index) : true;
    }
    // 播单（新 /list/{id} 与 /list/ml{id}）
    if (/\/list\/(ml)?\d/.test(href) && !/watchlater/.test(href)) {
        return status ? Boolean(status.playlist) : true;
    }
    // 视频页（av / BV）
    if (/(\/s)?\/video\/[AaBb][Vv]/.test(href)) {
        return status ? Boolean(status.av) : true;
    }
    // 番剧播放页
    if (/\/bangumi\/play\/(ss|ep)/.test(href)) {
        return status ? Boolean(status.bangumi) : true;
    }
    // 稍后再看
    if (/\/watchlater/.test(href)) {
        return status ? Boolean(status.watchlater) : true;
    }
    // 历史记录
    if (/(?:\/account)?\/history(?:\/|\?|#|$)/.test(href)) {
        return status ? Boolean(status.history) : true;
    }
    // 旧版播单 / 播单详情 / 在线人数（固定重写路由）
    if (/\/playlist\/video\/pl/.test(href) || /\/playlist\/detail\/pl/.test(href) || /\/online(?:\.html)?$/.test(pathname)) {
        return true;
    }
    // 排行榜
    if (/\/v\/popular\//.test(href)) {
        return status ? Boolean(status.ranking) : true;
    }
    // 专栏
    if (/\/read\/[Cc][Vv]/.test(href)) {
        return status ? Boolean(status.read) : true;
    }
    // 分区主页（动画 / 国创 / 电影 / 电视剧 / 纪录片）
    if (/\/(anime|guochuang|movie|tv|documentary)\/?$/.test(pathname)) {
        return status ? Boolean(status.channel) : true;
    }
    return false;
}

/**
 * 在 document_start 立即注入防闪烁（Anti-FOUC）样式屏障，并强制设置 2000ms 超时安全阀。
 */
export function installAntiFoucBarrier(status?: Partial<typeof DefaultUserStatus> | null): void {
    if (!shouldMaskRouteForRewrite(status)) return;
    if (activeBarrier) return;

    const root = document.documentElement;
    if (!root) return;

    activeBarrier = true;
    root.setAttribute(ANTI_FOUC_ATTR, '1');

    let style = document.getElementById(ANTI_FOUC_STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
        style = document.createElement('style');
        style.id = ANTI_FOUC_STYLE_ID;
        style.textContent = ANTI_FOUC_CSS;
        (document.head || root).appendChild(style);
    }

    if (!errorListenerBound) {
        errorListenerBound = true;
        window.addEventListener('error', handleGlobalError);
    }

    window.clearTimeout(safetyTimer);
    safetyTimer = window.setTimeout(() => {
        releaseAntiFoucBarrier();
    }, ANTI_FOUC_TIMEOUT_MS);
}

/**
 * 首次安装无本地镜像时，预读配置返回后立即对账：若用户禁用了该路由重写则 0ms 撤除屏障。
 */
export function reconcileAntiFoucWithStatus(status: Partial<typeof DefaultUserStatus>): void {
    if (activeBarrier && !shouldMaskRouteForRewrite(status)) {
        releaseAntiFoucBarrier();
    }
}

/**
 * 释放防闪烁屏障并清除安全阀定时器。
 */
export function releaseAntiFoucBarrier(): void {
    activeBarrier = false;
    if (safetyTimer !== undefined) {
        window.clearTimeout(safetyTimer);
        safetyTimer = undefined;
    }
    if (errorListenerBound) {
        errorListenerBound = false;
        window.removeEventListener('error', handleGlobalError);
    }
    try {
        document.documentElement?.removeAttribute(ANTI_FOUC_ATTR);
        document.getElementById(ANTI_FOUC_STYLE_ID)?.remove();
    } catch {
        // 忽略文档卸载期间的异常
    }
}
