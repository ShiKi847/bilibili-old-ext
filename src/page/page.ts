import { toast } from "../core/toast";
import { releaseAntiFoucBarrier } from "../extension/anti-fouc";
import { blockScripts } from "../utils/hook/node";
import { webpackBlock } from "../utils/hook/webpack";
import { poll } from "../utils/poll";
import { VdomTool } from "../utils/vdomtool";
import { Header } from "./header";

/** 重写页面基类 */
export abstract class Page {
    /** 页面框架vdom */
    protected vdom!: VdomTool;
    /** 初始化完成 */
    protected initilized = false;
    /** 禁止清除webpackJsonp */
    protected webpackJsonp = false;
    /** 保留__INITIAL_STATE__（仅特定页面需要） */
    protected keepInitialState = false;
    /** 保留新版next-head-count */
    protected keepNextHeadMarker = false;
    /** 阻止原新版页面脚本在旧版模板接管后继续抢占运行时 */
    protected neutralizeScriptPatterns?: readonly RegExp[];
    /**
     * @param html 页面框架
     */
    constructor(html: string) {
        this.updateHtml(html);
        Reflect.defineProperty(window, '_babelPolyfill', {
            configurable: true,
            set: () => true,
            get: () => undefined
        });
    }
    protected updateHtml(html: string) {
        this.vdom = new VdomTool(html);
    }
    /** 重写页面 */
    protected updateDom() {
        // 备份标题
        const title = document.title;
        // 保留新版next-head-count标记，避免新版样式被清理掉导致爆死循环
        const keepNextHeadMarker = this.keepNextHeadMarker || !!document.head?.querySelector('meta[name="next-head-count"]');
        const neutralizeScriptPatterns = this.neutralizeScriptPatterns;
        if (neutralizeScriptPatterns?.length) {
            blockScripts(neutralizeScriptPatterns);
        }
        this.neutralizeOriginalScripts();
        this.cleanupModernRuntime();
        if (neutralizeScriptPatterns?.length) {
            this.guardModernVue(neutralizeScriptPatterns);
        }
        // 清理新版页面注入的 INITIAL_STATE，避免旧版脚本读取到新版结构
        try {
            if (!this.keepInitialState) {
                Reflect.deleteProperty(window, '__INITIAL_STATE__');
            }
        } catch (e) { }
        // 删除webpackJsonp残留
        this.webpackJsonp || Reflect.deleteProperty(window, 'webpackJsonp');
        if (neutralizeScriptPatterns?.length) {
            this.webpackJsonp ? webpackBlock(neutralizeScriptPatterns) : this.guardWebpackJsonp(neutralizeScriptPatterns);
        }
        // 刷新DOM
        this.vdom.replace(document.documentElement);
        releaseAntiFoucBarrier();
        keepNextHeadMarker && this.restoreNextHeadMarker();
        Header.onDomReplaced();
        // 还原标题（过滤 404 及新版 CSR 占位标题，避免覆盖旧版默认标题）
        title && !title.includes("404") && !title.includes("视频去哪了呢") && (document.title = title);
        setTimeout(() => this.loadedCallback());
    }
    /** 解除新版 Vue 实例树上的 vue-meta，防止 $destroy() 后触发 50ms 定时器清空 document.title 与 [data-vue-meta] */
    protected disarmModernVueMeta(root: any) {
        if (!root) return;
        const noopMeta = () => ({
            refresh: () => ({}),
            inject: () => ({}),
            pause: () => { },
            resume: () => { },
        });
        const disarmPrototype = (proto: any) => {
            if (!proto) return;
            try {
                if ('$meta' in proto) {
                    Object.defineProperty(proto, '$meta', {
                        configurable: true,
                        writable: true,
                        value: noopMeta,
                    });
                }
            } catch (e) { }
        };
        const visited = new WeakSet<object>();
        const stack: any[] = [root];
        while (stack.length) {
            const node = stack.pop();
            if (!node || typeof node !== 'object' || visited.has(node)) continue;
            visited.add(node);
            try {
                node._hasMetaInfo = false;
            } catch (e) { }
            try {
                if ('_vueMeta' in node) {
                    node._vueMeta = null;
                }
            } catch (e) { }
            try {
                Object.defineProperty(node, '$meta', {
                    configurable: true,
                    writable: true,
                    value: noopMeta,
                });
            } catch (e) { }
            try {
                let proto = Object.getPrototypeOf(node);
                let depth = 0;
                while (proto && proto !== Object.prototype && depth++ < 6) {
                    disarmPrototype(proto);
                    proto = Object.getPrototypeOf(proto);
                }
                disarmPrototype(node.constructor?.prototype);
            } catch (e) { }
            if (Array.isArray(node.$children)) {
                for (const child of node.$children) {
                    if (child && !visited.has(child)) {
                        stack.push(child);
                    }
                }
            }
        }
    }
    /** 解除新版 Vue 构造函数的 $mount 与 $meta，避免其在旧版 DOM 接管后再次挂载或清空标题 */
    protected disarmVueConstructor(ctor: any) {
        const proto = ctor?.prototype;
        if (!proto) return;
        const noopMeta = () => ({
            refresh: () => ({}),
            inject: () => ({}),
            pause: () => { },
            resume: () => { },
        });
        try {
            Object.defineProperty(proto, '$mount', {
                configurable: true,
                writable: true,
                value: function () { return this; },
            });
        } catch (e) {
            try { proto.$mount = function () { return this; }; } catch { }
        }
        try {
            if ('$meta' in proto) {
                Object.defineProperty(proto, '$meta', {
                    configurable: true,
                    writable: true,
                    value: noopMeta,
                });
            }
        } catch (e) { }
    }
    /** 解除新版 Vue 实例及原型链上的 $mount，防止未暴露 window.Vue 的新版包在 asyncData 结束后挂载覆写旧版 #app */
    protected disarmModernVueMount(root: any) {
        if (!root || typeof root !== 'object') return;
        const noopMount = function (this: any) { return this; };
        try {
            Object.defineProperty(root, '$mount', {
                configurable: true,
                writable: true,
                value: noopMount,
            });
        } catch (e) { }
        try {
            let proto = Object.getPrototypeOf(root);
            let depth = 0;
            while (proto && proto !== Object.prototype && depth++ < 6) {
                if ('$mount' in proto) {
                    Object.defineProperty(proto, '$mount', {
                        configurable: true,
                        writable: true,
                        value: noopMount,
                    });
                }
                proto = Object.getPrototypeOf(proto);
            }
            if (root.constructor) {
                this.disarmVueConstructor(root.constructor);
            }
        } catch (e) { }
    }
    /** 清理已提前执行的新版页面全局运行时残留（如新版 Vue、VueRouter、vue-meta、UserStatus），防止旧版 vendor.js 冲突或销毁回马枪清空标题 */
    protected cleanupModernRuntime() {
        const win = <any>window;
        try {
            ['#app', '#video-page-app', '#playlist-video-app'].forEach(selector => {
                const el = document.querySelector<any>(selector);
                const vm = el?.__vue__;
                if (vm) {
                    if (vm.$router) {
                        try {
                            vm.$router.push = () => Promise.resolve();
                            vm.$router.replace = () => Promise.resolve();
                            vm.$router.go = () => { };
                        } catch (e) { }
                    }
                    // 必须在 $destroy() 前解除新版 vue-meta 与 $mount，防止销毁钩子清空标题或挂起的 asyncData 后续再次挂载覆写旧版 #app
                    this.disarmModernVueMeta(vm.$root);
                    this.disarmModernVueMeta(vm);
                    this.disarmModernVueMount(vm.$root);
                    this.disarmModernVueMount(vm);
                    try {
                        vm.$destroy?.();
                    } catch (e) { }
                    try {
                        el.__vue__ = null;
                    } catch (e) { }
                }
            });
        } catch (e) { }
        try {
            // 新版 video.js 会把内部已安装 VueRouter 的 Vue 暴露到 window.Vue（且 $router/$route 为不可配置属性）
            // 旧版 vendor.js 加载 vue-router 时若检测到 window.Vue 会自动执行 window.Vue.use(VueRouter) 导致重定义 $router 抛异常直接崩溃
            if (win.Vue) {
                try {
                    this.disarmVueConstructor(win.Vue);
                } catch (e) { }
                Reflect.deleteProperty(window, 'Vue');
            }
        } catch (e) { }
        try {
            // 新版 header-v2 会设置不兼容的 window.UserStatus（缺少 onLoaded / loadLoginStatus），导致旧版 header.js 和 video.js 跳过初始化
            if (win.UserStatus && typeof win.loadLoginStatus !== 'function') {
                Reflect.deleteProperty(window, 'UserStatus');
                Reflect.deleteProperty(window, 'onLoginInfoLoaded');
            }
        } catch (e) { }
    }
    /** 守卫 window.Vue：在已发出的新版 video.js 晚于 updateDom 完成下载并执行 `window.Vue = r.default` 时，立即废除其 $mount/$meta 并中止入口执行 */
    protected guardModernVue(patterns: readonly RegExp[]) {
        const win = <any>window;
        let value = win.Vue;
        const isBlockedCaller = () => {
            const cs = document.currentScript as any;
            if (cs?.__BLOD_NEUTRALIZED__) return true;
            const src = cs?.__BLOD_ORIGINAL_SRC__
                || (cs instanceof HTMLScriptElement ? cs.src : '')
                || '';
            if (src) {
                return patterns.some(p => p.test(src));
            }
            try {
                const stack = new Error().stack || '';
                if (stack && patterns.some(p => p.test(stack))) {
                    return true;
                }
            } catch { }
            return false;
        };
        try {
            Object.defineProperty(window, 'Vue', {
                configurable: true,
                get: () => value,
                set: (next: any) => {
                    if (isBlockedCaller()) {
                        this.disarmVueConstructor(next);
                        throw new Error('[Bilibili-Old] Blocked late modern Vue runtime');
                    }
                    value = next;
                }
            });
        } catch (e) { }
    }
    /** 阻止原新版页面脚本与旧版模板脚本抢同一个 webpackJsonp/DOM 运行时 */
    protected neutralizeOriginalScripts() {
        const patterns = this.neutralizeScriptPatterns;
        if (!patterns?.length) return;
        Array.from(document.scripts).forEach(script => {
            if (script === document.currentScript) return;
            const src = (script as any).__BLOD_ORIGINAL_SRC__ || script.src || script.getAttribute('src') || '';
            if (src && patterns.some(pattern => pattern.test(src))) {
                (script as any).__BLOD_NEUTRALIZED__ = true;
                (script as any).__BLOD_ORIGINAL_SRC__ = src;
                script.type = 'javascript/blocked';
                script.removeAttribute('src');
                script.textContent = '';
                script.remove();
            }
        });
    }
    protected guardWebpackJsonp(patterns: readonly RegExp[]) {
        const win = <any>window;
        let value = win.webpackJsonp;
        const shouldBlock = () => {
            const currentScript = document.currentScript as any;
            if (currentScript?.__BLOD_NEUTRALIZED__) return true;
            const src = currentScript?.__BLOD_ORIGINAL_SRC__
                || (currentScript instanceof HTMLScriptElement ? currentScript.src : '')
                || '';
            if (src) {
                return patterns.some(pattern => pattern.test(src));
            }
            try {
                const stack = new Error().stack || '';
                if (stack && patterns.some(pattern => pattern.test(stack))) {
                    return true;
                }
            } catch { }
            return false;
        };
        const wrapPush = () => {
            const target = value;
            if (!target || typeof target.push !== 'function' || target.push.__BLOD_WEBPACK_GUARD__) return;
            const originalPush = target.push;
            const guardedPush = function (this: any, ...args: any[]) {
                return shouldBlock() ? this.length : originalPush.apply(this, args);
            };
            Object.defineProperty(guardedPush, '__BLOD_WEBPACK_GUARD__', { value: true });
            target.push = guardedPush;
        };
        Reflect.defineProperty(window, 'webpackJsonp', {
            configurable: true,
            get: () => value,
            set: next => {
                value = next;
                if (shouldBlock() && Array.isArray(value)) {
                    value.length = 0;
                }
                wrapPush();
            }
        });
        wrapPush();
        const timer = setInterval(wrapPush, 50);
        setTimeout(() => {
            clearInterval(timer);
            try {
                const current = win.webpackJsonp;
                Reflect.deleteProperty(window, 'webpackJsonp');
                win.webpackJsonp = current;
            } catch (e) { }
        }, 10000);
    }
    // Restore next-head-count for residual Next.js head updates.
    protected restoreNextHeadMarker() {
        const head = document.head;
        if (!head) return;
        let marker = head.querySelector<HTMLMetaElement>('meta[name="next-head-count"]');
        if (!marker) {
            marker = document.createElement('meta');
            marker.name = 'next-head-count';
        }
        marker.content = '0';
        head.appendChild(marker);
    }
    /** 重写完成回调 */
    protected loadedCallback() {
        this.initilized = true;
        this.vdom.scriptsReady.then(() => {
            poll(() => document.readyState === "complete", () => {
                document.querySelector("#jvs-cert") || window.dispatchEvent(new ProgressEvent("load"));
            });
        });
    }
}
