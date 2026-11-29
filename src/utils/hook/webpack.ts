const arr: Record<number, ((code: string) => typeof code)[]>[] = [];
const param: [string, string, string][] = [];
const blockedPatterns: RegExp[] = [];
let length: number;
class Webpack {
    static load = false;
    static instance: Webpack | null = null;
    protected backup = typeof (<any>window).webpackJsonp === 'function' ? (<any>window).webpackJsonp : undefined;
    protected blockedBackup: any;
    protected wrapper: Function | null = null;
    protected isBlockedScript(): boolean {
        if (!blockedPatterns.length) return false;
        const currentScript = document.currentScript as any;
        if (currentScript?.__BLOD_NEUTRALIZED__) return true;
        const src = currentScript?.__BLOD_ORIGINAL_SRC__
            || (currentScript instanceof HTMLScriptElement ? currentScript.src : '')
            || '';
        if (src) {
            return blockedPatterns.some(p => p.test(src));
        }
        try {
            const stack = new Error().stack || '';
            if (stack && blockedPatterns.some(p => p.test(stack))) {
                return true;
            }
        } catch { }
        return false;
    }
    constructor() {
        Webpack.load = true;
        Webpack.instance = this;
        Reflect.defineProperty(window, "webpackJsonp", {
            configurable: true,
            set: v => {
                // 过滤掉外部被拦截的新版脚本（如新版 video.js / playlist.js）注册的 webpackJsonp runtime
                if (this.isBlockedScript()) {
                    this.blockedBackup = v;
                    return true;
                }
                // 过滤掉 get 返回的包装函数本身，防止外部脚本把包装函数赋值回来导致无限递归
                typeof v === 'function' && v !== this.wrapper && (this.backup = v);
                return true
            },
            get: () => {
                if (this.isBlockedScript()) {
                    return () => { };
                }
                if (!this.backup) return this.backup;
                this.wrapper = (chunkIds: any[], moreModules: any[], executeModules: any[]) => {
                    const len = moreModules.length ?? length;
                    if (len in arr) {
                        const obj = arr[len];
                        const pam = param[len];
                        Object.entries(obj).forEach(d => {
                            let code = moreModules[<any>d[0]];
                            if (code) {
                                code = code.toString();
                                d[1].forEach(e => code = e(code));
                                moreModules[<any>d[0]] = new Function(pam[0], pam[1], pam[2], `(${code})(${pam[0]},${pam[1]},${pam[2]})`);
                            } else {
                                // 部分webpack此对象是类数组对象，取数组初始化时的值
                                length = len;
                            }
                        })
                    }
                    return this.backup(chunkIds, moreModules, executeModules);
                };
                return this.wrapper;
            }
        });
    }
}
/**
 * hook webpack打包的代码并进行修复。只能处理webpack为函数的版本，**为数组的页面切莫调用！**
 * @param len 索引总长度，用于唯一定位该脚本
 * @param pos 要修复的代码所在索引
 * @param rpc 修复代码的回调函数，原代码以字符串形式传入，请修改后仍以字符串返回
 * @param params 源代码函数的参数名称序列
 */
export function webpackHook(len: number, pos: number, rpc: (code: string) => typeof code, params: [string, string, string] = ["t", "e", "i"]) {
    Webpack.load || new Webpack();
    if (!arr[len]) {
        arr[len] = {};
        param[len] = params;
    }
    arr[len][pos] = arr[len][pos] || [];
    arr[len][pos].push((code: string) => rpc(code));
}

export function webpackBlock(patterns: readonly RegExp[]) {
    Webpack.load || new Webpack();
    patterns.forEach(p => {
        if (!blockedPatterns.some(existing => existing.source === p.source && existing.flags === p.flags)) {
            blockedPatterns.push(p);
        }
    });
}

export function webpackUnblock() {
    blockedPatterns.length = 0;
}
