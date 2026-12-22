import { URLS } from "../io/urls";
import { debug } from "./debug";
import { htmlVnode, normalizeVdom, Vdom } from "./htmlvnode";

const STATIC_JQUERY_RE = /^(?:https?:)?\/\/static\.hdslb\.com\/js\/jquery\.min\.js$/i;
const STATIC_FOOTER_RE = /^(?:https?:)?\/\/static\.hdslb\.com\/common\/js\/footer\.js$/i;

export class VdomTool {
    protected vdom: Vdom[];
    protected scriptPromises: Promise<void>[] = [];
    get scriptsReady(): Promise<void> {
        if (!this.scriptPromises.length) return Promise.resolve();
        return Promise.all(this.scriptPromises).then(() => { });
    }
    constructor(html: string | Vdom[]) {
        if (typeof html === 'string') {
            this.vdom = normalizeVdom(htmlVnode(html));
        } else {
            this.vdom = html;
        }
    }
    /** 生成 DocumentFragment（会过滤script标签，请稍后使用`loadScript`方法依次运行所有script） */
    toFragment() {
        this.scriptPromises = [];
        const fragment = document.createDocumentFragment();
        for (let i = 0; i < this.vdom.length; i++) {
            fragment.appendChild(this.createElement(this.vdom[i]));
        }
        return fragment;
    }
    /** 根据vdom生成真DOM（过滤script标签） */
    protected createElement(element: Vdom) {
        if (element.tagName === "text") {
            return document.createTextNode(<string>element.text)
        }
        if (element.tagName === "svg") {
            return this.createSVG(element);
        }
        const node = document.createElement(element.tagName);
        if (element.props) {
            const isScript = element.tagName === 'script';
            for (const key in element.props) {
                const rawVal = element.props[key];
                let val = rawVal;
                if (isScript && key === 'src') {
                    if (STATIC_JQUERY_RE.test(rawVal)) {
                        val = URLS.JQUERY;
                    } else if (STATIC_FOOTER_RE.test(rawVal)) {
                        val = URLS.FOOTER;
                    }
                }
                node.setAttribute(key, val);
            }
        }
        if (element.text) {
            node.appendChild(document.createTextNode(<string>element.text));
        }
        if (element.event) {
            for (const key in element.event) {
                node.addEventListener(key, (<any>element.event)[key]);
            }
        }
        if (element.tagName === 'script') {
            // 保障脚本依次执行
            (<HTMLScriptElement>node).async = false;
            if (element.props?.src) {
                this.scriptPromises.push(new Promise<void>(resolve => {
                    let settled = false;
                    const timer = setTimeout(done, 10000);
                    function done() {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        resolve();
                    }
                    node.addEventListener('load', done, { once: true });
                    node.addEventListener('error', done, { once: true });
                }));
            }
        }
        if (element.children) {
            for (let i = 0; i < element.children.length; i++) {
                node.appendChild(this.createElement(element.children[i]));
            }
        }
        return node;
    }
    /** svg限定生成方法 */
    protected createSVG(element: Vdom) {
        const node = document.createElementNS("http://www.w3.org/2000/svg", element.tagName);
        if (element.props) {
            for (const key in element.props) {
                node.setAttribute(key, element.props[key]);
            }
        }
        if (element.children) {
            for (let i = 0; i < element.children.length; i++) {
                node.appendChild(this.createSVG(element.children[i]));
            }
        }
        return node;
    }
    /** 添加为目标节点的子节点 */
    appendTo(node: HTMLElement | ShadowRoot) {
        try {
            node.append(this.toFragment());
        } catch (e) {
            debug.error(e);
        }
    }
    /** 替换目标节点 */
    replace(node: HTMLElement) {
        try {
            node.replaceWith(this.toFragment());
        } catch (e) {
            debug.error(e);
        }
    }
    /**
     * 添加事件监听（转化为DocumentFragment之前限定，否则请使用DOM接口操作）
     * @param target 目标节点序号序列
     * @param type 事件类型
     * @param listener 事件回调
     * @example 
     * this.addEventListener('320','click',e=>{}) // 监听第4个节点的第3个子节点的第1个子节点的点击事件
     */
    addEventListener<K extends keyof DocumentEventMap>(target: string, type: string, listener: EventListenerOrEventListenerObject): void
    addEventListener<K extends keyof DocumentEventMap>(target: string, type: K, listener: (this: Document, ev: DocumentEventMap[K]) => void) {
        try {
            const arr = target.split('');
            let dom: Vdom[] = this.vdom;
            let ele!: Vdom;
            while (dom && arr.length) {
                const i = Number(arr.shift());
                if (i) {
                    ele = dom[i];
                    dom = ele.children!
                }
            }
            ele.event || (ele.event = {})
            ele.event[type] = <any>listener;
        } catch (e) { debug.error(e) }
    }
    /**
     * 移除事件监听（转化为DocumentFragment之前限定，否则请使用DOM接口操作）
     * @param target 目标节点序号序列
     * @param type 事件类型
     * @example
     * this.removeEventListener('320','click') // 移除对第4个节点的第3个子节点的第1个子节点的点击事件的监听
     */
    removeEventListener<K extends keyof DocumentEventMap>(target: string, type: string): void
    removeEventListener<K extends keyof DocumentEventMap>(target: string, type: K) {
        try {
            const arr = target.split('');
            let dom: Vdom[] = this.vdom;
            let ele!: Vdom;
            while (dom && arr.length) {
                const i = Number(arr.shift());
                if (i) {
                    ele = dom[i];
                    dom = ele.children!
                }
            }
            delete ele.event?.[type]
        } catch (e) { debug.error(e) }
    }
}