import { debug } from "../debug";
import { objUrl, urlObj } from "../format/url";

const appendChild = Element.prototype.appendChild;
const insertBefore = Element.prototype.insertBefore;
const jsonp = new Map<number, [string[], Function]>();
let nextJsonpId = 1;

interface DeferredScriptRecord {
    src: string;
    script: HTMLScriptElement;
    type: string;
    async: boolean;
    defer: boolean;
    crossOrigin: string | null;
    noModule: boolean;
}

let scriptGateMode: 'off' | 'defer' | 'block' = 'off';
const scriptGatePatterns: RegExp[] = [];
const deferredScripts: DeferredScriptRecord[] = [];

function addGatePatterns(patterns: readonly RegExp[]) {
    patterns.forEach(p => {
        if (!scriptGatePatterns.some(existing => existing.source === p.source && existing.flags === p.flags)) {
            scriptGatePatterns.push(p);
        }
    });
}

/**
 * 暂缓匹配正则的动态外链脚本注入（用于 GM.getValue 异步配置尚未返回前的竞态窗口）。
 * 后续若确认接管旧版页面，调用 `blockScripts` 永久丢弃；若未启用旧版页面，调用 `releaseScripts` 无损重放。
 */
export function deferScripts(patterns: readonly RegExp[]) {
    if (scriptGateMode !== 'block') {
        scriptGateMode = 'defer';
    }
    addGatePatterns(patterns);
}

/** 永久拦截匹配正则的动态外链脚本注入，并丢弃所有暂缓队列中的脚本 */
export function blockScripts(patterns: readonly RegExp[]) {
    scriptGateMode = 'block';
    addGatePatterns(patterns);
    deferredScripts.length = 0;
}

/** 解除暂缓拦截并按原序重放暂缓的脚本（仅在未进入永久拦截状态时生效） */
export function releaseScripts() {
    if (scriptGateMode !== 'defer') return;
    scriptGateMode = 'off';
    scriptGatePatterns.length = 0;
    const pending = deferredScripts.splice(0);
    const target = document.body || document.head || document.documentElement;
    if (!target) return;
    pending.forEach(record => {
        try {
            const script = document.createElement('script');
            if (record.type && record.type !== 'javascript/blocked') {
                script.type = record.type;
            }
            script.async = record.async;
            script.defer = record.defer;
            script.noModule = record.noModule;
            if (record.crossOrigin !== null) {
                script.crossOrigin = record.crossOrigin;
            }
            if (record.script.onload) {
                script.onload = record.script.onload;
            }
            if (record.script.onerror) {
                script.onerror = record.script.onerror;
            }
            script.src = record.src;
            try { record.script.remove(); } catch { }
            appendChild.call(target, script);
        } catch (e) {
            debug.error('releaseScripts', record.src, e);
        }
    });
}

function checkScriptGate(node: any): boolean {
    if (scriptGateMode === 'off' || !scriptGatePatterns.length) return false;
    if (!node || (node.nodeName !== 'SCRIPT' && node.nodeName !== 'script')) return false;
    const src: string = node.src || node.getAttribute?.('src') || '';
    if (!src || !scriptGatePatterns.some(p => p.test(src))) return false;
    try {
        node.__BLOD_NEUTRALIZED__ = true;
        node.__BLOD_ORIGINAL_SRC__ = src;
        if (scriptGateMode === 'defer') {
            deferredScripts.push({
                src,
                script: node,
                type: node.type || '',
                async: Boolean(node.async),
                defer: Boolean(node.defer),
                crossOrigin: node.crossOrigin ?? null,
                noModule: Boolean(node.noModule),
            });
        }
        node.type = 'javascript/blocked';
        node.removeAttribute('src');
        if (scriptGateMode === 'block') {
            setTimeout(() => {
                try { node.remove(); } catch { }
            }, 0);
        }
    } catch (e) {
        debug.error('checkScriptGate', src, e);
    }
    return true;
}

function checkJsonp(node: any) {
    if (!node || node.nodeType !== 1 || (node.nodeName !== 'SCRIPT' && node.nodeName !== 'script')) return;
    if (scriptGateMode !== 'off' && checkScriptGate(node)) return;
    if (!jsonp.size) return;
    const src: string = node.src;
    if (!src) return;
    jsonp.forEach(d => {
        const keys = d[0];
        for (let i = 0; i < keys.length; i++) {
            if (!src.includes(keys[i])) return;
        }
        d[1].call(node);
    });
}
Element.prototype.appendChild = function <T extends Node>(newChild: T): T {
    if (scriptGateMode !== 'off' || jsonp.size) {
        checkJsonp(newChild);
    }
    return <T>appendChild.call(this, newChild);
};
Element.prototype.insertBefore = function <T extends Node>(newChild: T, refChild: Node | null): T {
    if (scriptGateMode !== 'off' || jsonp.size) {
        checkJsonp(newChild);
    }
    return <T>insertBefore.call(this, newChild, refChild);
};
const append = Element.prototype.append;
if (append) {
    Element.prototype.append = function (...nodes: (Node | string)[]) {
        if (scriptGateMode !== 'off' || jsonp.size) {
            for (let i = 0; i < nodes.length; i++) {
                checkJsonp(nodes[i]);
            }
        }
        return append.apply(this, nodes);
    };
}
const prepend = Element.prototype.prepend;
if (prepend) {
    Element.prototype.prepend = function (...nodes: (Node | string)[]) {
        if (scriptGateMode !== 'off' || jsonp.size) {
            for (let i = 0; i < nodes.length; i++) {
                checkJsonp(nodes[i]);
            }
        }
        return prepend.apply(this, nodes);
    };
}
/**
 * 注册拦截修改jsonp请求，本方法必须传入同步返回的回调函数，要使用异步回调请考虑方法`async`。
 * @param url 需要拦截的xhr的url匹配关键词或词组，词组间是并的关系，即必须同时满足才会触发拦截回调。
 * @param redirect 重定向url的回调函数，将原url作为第一个参数传递，必须同步返回重定向后的url。
 * @param modifyResponse 修改jsonp返回值的回调函数，将原返回值(一般为json格式)作为第一个参数传递，必须同步返回修改后的返回值。原url作为第二个参数，但由于结果已返回修改url并没有效果。
 * @param once 为节约性能开销，默认只拦截符合条件的xhr**一次**后便会注销，如果要多次拦截，请传递`false`，然后自行使用返回值（方法）取消拦截。
 * @returns 取消拦截的方法
 */
export function jsonpHook(url: string | string[], redirect?: (url: string) => string, modifyResponse?: (response: any, url: string, call: (res: any) => void) => any, once = true) {
    const id = nextJsonpId++;
    const one = Array.isArray(url) ? url : [url];
    const two = function (this: HTMLScriptElement) {
        once && jsonp.delete(id);
        if (redirect) try { this.src = redirect(this.src) || this.src } catch (e) { debug.error("redirect of jsonphook", one, e) }
        if (modifyResponse) {
            const obj = urlObj(this.src);
            if (obj) {
                const callback: any = obj.callback;
                const call: any = window[callback];
                const url = this.src;
                if (call) {
                    (<any>window)[callback] = function (v: any) {
                        try { v = modifyResponse(v, url, call) || v } catch (e) { debug.error("modifyResponse of jsonphook", one, e) }
                        return v !== true && call(v);
                    }
                }
            }
        }
    };
    jsonp.set(id, [one, two]);
    return () => { removeJsonphook(id) };
}
/**
 * `jsonphook`的异步版本，可以用异步方法获取到的返回值替换jsonp请求的返回值。
 * @param url 需要拦截的xhr的url匹配关键词或词组，词组间是并的关系，即必须同时满足才会触发拦截回调。
 * @param condition 二次判定**同步**回调函数，不提供或者返回真值时开始拦截，可以通过url等精确判定是否真要拦截。
 * @param modifyResponse 修改jsonp返回值的回调函数，将原url作为第一个参数传递，请将要设定的jsonp返回值返回，格式一般都是json。
 * @param once 为节约性能开销，默认只拦截符合条件的xhr**一次**后便会注销，如果要多次拦截，请传递`false`，然后自行使用返回值（方法）取消拦截。
 * @returns 取消拦截的方法
 */
jsonpHook.async = (url: string | string[], condition?: (url: string) => boolean, modifyResponse?: (url: string) => Promise<any>, once = true) => {
    const id = nextJsonpId++;
    const one = Array.isArray(url) ? url : [url];
    const two = function (this: HTMLScriptElement) {
        try {
            once && jsonp.delete(id);
            if (!condition || condition(this.src)) {
                const src = this.src;
                const obj = urlObj(src);
                if (obj) {
                    const callback: any = obj.callback;
                    this.removeAttribute("src");
                    if (callback) {
                        modifyResponse && modifyResponse(src).then(d => {
                            const call = (<any>window)[callback];
                            if (typeof call === 'function') {
                                call(d);
                            }
                            this.dispatchEvent(new ProgressEvent("load"));
                        }).catch(e => {
                            this.dispatchEvent(new ProgressEvent("error"));
                            debug.error("modifyResponse of xhrhookasync", one, e);
                        });
                    }
                }
            }
        } catch (e) { debug.error("jsonphook", one, e) }
    }
    jsonp.set(id, [one, two]);
    return () => { removeJsonphook(id) };
}
/**
 * 禁止脚本注入运行。
 * @param url 要禁止运行的脚本src匹配关键词或词组，词组间是并的关系，即必须同时满足才会触发拦截回调。
 */
jsonpHook.scriptBlock = (url: string | string[]) => {
    const id = nextJsonpId++;
    const one = Array.isArray(url) ? url : [url];
    const two = function (this: HTMLScriptElement) {
        try {
            this.removeAttribute("src");
            setTimeout(() => {
                // 谎报完成事件并主动移除script节点
                this.dispatchEvent(new ProgressEvent("load"));
                try { this.remove() } catch (e) { }
            }, 100);
        } catch (e) { debug.error("脚本拦截失败！", one, e) }
    }
    jsonp.set(id, [one, two]);
}
/**
 * 注册拦截脚本注入，本方法只能拦截通过`appendChild`等方法传入页面的脚本。  
 * 若要解除拦截，可通过`removeJsonphook`取消拦截，参数为本方法返回的id。
 * @param url 需要拦截的脚本的src匹配关键词或词组，词组间是并的关系，即必须同时满足才会触发拦截回调。
 * @param redirect 替换src的回调函数，将原src作为第一个参数，必须同步返回重定向的src。
 * @param text 要以内联脚本形式替换的回调函数，将原src作为第一个参数，必须同步返回替换的代码文本。本参数的存在将导致`redirect`被忽略。
 * @returns 取消拦截的方法
 */
jsonpHook.scriptIntercept = (url: string | string[], redirect?: (url: string) => string, text?: (url: string) => string) => {
    const id = nextJsonpId++;
    const one = Array.isArray(url) ? url : [url];
    const two = function (this: HTMLScriptElement) {
        try {
            if (text) {
                this.text = text(this.src);
                this.removeAttribute("src");
                setTimeout(() => {
                    this.dispatchEvent(new ProgressEvent("load"));
                    this?.remove();
                }, 100);
            } else if (redirect) {
                this.src = redirect(this.src);
            }
        } catch (e) { debug.error("scriptIntercept", one, e) }
    }
    jsonp.set(id, [one, two]);
    return () => { removeJsonphook(id) };
}
/**
 * 取消jsonphook或脚本拦截，只在注册时设置了`once=false`才需要使用本方法！
 * @param id 要取消注册的id，该值为注册时返回值，一个id只允许使用一次！
 */
function removeJsonphook(id: number) {
    jsonp.delete(id);
}

/**
 * jsonp转xhr，改用fetch请求，可用于修复受损的jsonp请求
 * 
 * @param url 需要拦截的脚本的src匹配关键词或词组，词组间是并的关系，即必须同时满足才会触发拦截回调。
 * @returns 取消拦截的方法
 */
jsonpHook.xhr = (url: string | string[]) => {
    const id = nextJsonpId++;
    const one = Array.isArray(url) ? url : [url];
    const two = function (this: HTMLScriptElement) {
        try {
            const obj = urlObj(this.src);
            if (obj) {
                const callback: any = obj.callback || obj.jsoncallback;
                const call: any = window[callback];
                const url = this.src;
                this.removeAttribute("src");
                delete obj.callback;
                delete obj.jsoncallback;
                fetch(objUrl(url.split('?')[0], obj))
                    .then(d => d.json())
                    .then(d => {
                        call(d);
                        this.dispatchEvent(new ProgressEvent("load"));
                    })
                    .catch(() => {
                        this.dispatchEvent(new ProgressEvent("error"));
                    });
            }
        } catch (e) { debug.error("jsonphook", one, e) }
    }
    jsonp.set(id, [one, two]);
    return () => { removeJsonphook(id) };
}