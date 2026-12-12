import { AV } from "../utils/av";
import { URL } from "../utils/format/url";

/** 垃圾参数序列 */
const paramsSet = new Set([
    'spm_id_from',
    'from_source',
    'msource',
    'bsource',
    'seid',
    'source',
    'session_id',
    'visit_id',
    'sourceFrom',
    'from_spmid',
    'share_source',
    'share_medium',
    'share_plat',
    'share_session_id',
    'share_tag',
    'unique_k',
    'vd_source',
    'csource'
]);
/** 精准爆破 */
const paramArr = Object.entries({
    from: ["search"]
});
class UrlCleaner {
    /** 垃圾参数序列 */
    paramsSet = paramsSet;
    /** 精准爆破序列 */
    paramArr = paramArr;
    constructor() {
        this.location();
        // 监听地址栏变动
        window.navigation?.addEventListener('navigate', e => {
            const newURL = this.clear((<NavigateEvent>e).destination.url)
            if ((<NavigateEvent>e).destination.url != newURL) {
                e.preventDefault(); // 阻止原事件看情况是否转发
                if (newURL == window.location.href) return // 如果清理后和原来一样就直接返回
                // 否则就处理清理后的链接
                if ((<NavigateEvent>e).navigationType !== 'traverse') {
                    this.updateLocation(newURL, <any>(<NavigateEvent>e).navigationType);
                }
            }
        });
        // 处理点击事件
        window.addEventListener("click", e => this.anchorClick(e));
        // 处理鼠标中键点击事件（多标签页打开）
        window.addEventListener("auxclick", e => this.anchorClick(e));
        // 处理鼠标按下事件（提前净化链接）
        window.addEventListener("mousedown", e => this.anchorClick(e));
        // 处理右键菜单
        window.addEventListener("contextmenu", e => this.anchorClick(e));
        // 页面载入完成处理（地址栏立即净化，全页链接改由空闲期批量处理，避免阻塞首屏）
        document.addEventListener("DOMContentLoaded", () => {
            this.location();
            const scheduleIdle = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 1000));
            scheduleIdle(() => this.anchor(document.querySelectorAll("a")));
        }, { once: true });
    }
    /** 净化url */
    clear(str: string) {
        if (!str || str.startsWith('javascript:') || str.startsWith('mailto:') || str.startsWith('#') || str.includes('passport.bilibili.com')) {
            return str;
        }
        // 快速短路：既无查询参数也无 BV 号，直接原样返回
        if (!str.includes('?') && !/[Bb][Vv]1/.test(str)) {
            return str;
        }
        const url = new URL(str);
        if (url) {
            const params = url.params;
            // 旧版页面一般不支持bvid，转化为aid
            if (params.bvid) {
                params.aid = <string>AV.fromBV(<string>params.bvid);
            }
            // B站偶有发病出现名为aid实为bvid的情况
            if (params.aid && !Number(params.aid)) {
                params.aid = <string>AV.fromBV(<string>params.aid);
            }
            // 通杀（仅遍历实际存在的参数键）
            for (const key in params) {
                if (paramsSet.has(key)) {
                    delete params[key];
                }
            }
            // 点杀
            for (let i = 0; i < paramArr.length; i++) {
                const [k, vals] = paramArr[i];
                if (params[k] && vals.includes(<string>params[k])) {
                    delete params[k];
                }
            }
            url.base = AV.fromStr(url.base);
            url.hash && (url.hash = AV.fromStr(url.hash));
            return url.toJSON();
        }
        return str;
    }
    /** 净化URL */
    location() {
        const cleaned = this.clear(location.href);
        if (cleaned !== location.href) {
            this.updateLocation(cleaned);
        }
    }
    /** 更新URL而不触发重定向 */
    updateLocation(url: string, fun?: 'push') {
        const Url = new self.URL(url);
        if (Url.host === location.host) {
            if (fun === 'push') {
                window.history.pushState(window.history.state, "", url);
            } else {
                window.history.replaceState(window.history.state, "", url);
            }
        }
    }
    /** 点击回调 */
    anchorClick(e: MouseEvent) {
        var f = <HTMLAnchorElement>e.target;
        for (; f && "A" !== f.tagName;) {
            f = <HTMLAnchorElement>f.parentNode
        }
        if ("A" !== f?.tagName) {
            return
        }
        this.anchor(<any>[f]);
    }
    /** 净化a标签 */
    anchor(list: NodeListOf<HTMLAnchorElement> | HTMLAnchorElement[]) {
        for (let i = 0; i < list.length; i++) {
            const d = list[i];
            const href = d.href;
            if (!href) continue;
            const cleaned = this.clear(href);
            if (cleaned !== href) {
                d.href = cleaned;
            }
        }
    }
}
/** url净化组件 */
export const urlCleaner = new UrlCleaner();