import { installAntiFoucBarrier, reconcileAntiFoucWithStatus } from "../extension/anti-fouc";
import { onExternalUserStatusChange, onPreloadStorage } from "../extension/bridge-main";
import { clearUserStatusMirror, readUserStatusMirror, writeUserStatusMirror } from "../extension/protocol";
import { fileRead, readAs, saveAs } from "../utils/file";
import { timeFormat } from "../utils/format/time";
import { propertryChangeHook } from "../utils/hook/method";
import { toast } from "./toast";
import { alert } from "./ui/alert";
import { userStatus } from "./userstatus";

function isPlainObject(value: unknown): value is Record<string, any> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function cloneValue<T>(value: T): T {
    if (Array.isArray(value)) {
        return value.map(item => cloneValue(item)) as unknown as T;
    }
    if (isPlainObject(value)) {
        const result: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
            result[k] = cloneValue(v);
        }
        return result as T;
    }
    return value;
}

function mergeUserStatus<T extends Record<string, any>>(defaults: T, source?: Record<string, any> | null): T {
    const target = cloneValue(defaults);
    if (!isPlainObject(source)) return target;
    for (const [key, val] of Object.entries(source)) {
        if (val === undefined) continue;
        if (isPlainObject(target[key]) && isPlainObject(val)) {
            (target as Record<string, any>)[key] = mergeUserStatus(target[key], val);
        } else if (Array.isArray(val)) {
            (target as Record<string, any>)[key] = cloneValue(val);
        } else {
            (target as Record<string, any>)[key] = val;
        }
    }
    return target;
}

class User {
    /** 用户数据，除非确定已初始化，否则请使用`addCallback`用户数据回调代替 */
    userStatus?: typeof userStatus;
    /** 底层非代理状态对象（用于外部同步时避免回环写回 storage） */
    protected rawStatus?: typeof userStatus;
    /** 初始化标记 */
    protected initialized = false;
    /** 更新CD */
    protected updating?: number;
    /** 回调栈 */
    protected changes: Partial<Record<keyof typeof userStatus, ((newValue: any) => void)[]>> = {};
    /** 更新存储延时 */
    protected timer?: number;
    /** 用户数据加载回调序列 */
    userLoadedCallbacks: ((status: typeof userStatus) => void)[] = [];

    constructor() {
        const mirrored = readUserStatusMirror();
        if (mirrored) {
            // 0ms 同步路径：命中本地校验镜像，立即完成初始化并安装防闪烁屏障
            const proxy = this.initState(mirrored);
            installAntiFoucBarrier(proxy);

            onPreloadStorage(data => {
                if (isPlainObject(data.userStatus)) {
                    this.applyExternalStatus(data.userStatus);
                }
            });
        } else {
            // 首次冷启动无镜像路径：预置路由屏障并在预读数据抵达后立即对账初始化
            installAntiFoucBarrier(null);
            let settled = false;
            const finalizeColdStart = (stored?: Record<string, any> | null) => {
                if (settled) return;
                settled = true;
                const proxy = this.initState(stored);
                writeUserStatusMirror(this.rawStatus!);
                reconcileAntiFoucWithStatus(proxy);
                while (this.userLoadedCallbacks.length) {
                    this.userLoadedCallbacks.shift()?.(proxy);
                }
            };

            onPreloadStorage(data => {
                finalizeColdStart(isPlainObject(data.userStatus) ? data.userStatus : null);
            });
            // 兜底：若预读通道尚未就绪则主动拉取
            GM.getValue<Record<string, any>>('userStatus', userStatus as any)
                .then(stored => finalizeColdStart(stored))
                .catch(() => finalizeColdStart(null));
        }

        onExternalUserStatusChange(nextValue => {
            this.applyExternalStatus(nextValue);
        });
    }

    protected initState(source?: Record<string, any> | null): typeof userStatus {
        const raw = mergeUserStatus(userStatus, source);
        const proxy = propertryChangeHook(raw, (key, value) => {
            writeUserStatusMirror(raw);
            window.clearTimeout(this.timer);
            this.timer = window.setTimeout(() => GM.setValue('userStatus', raw));
            this.emitChange(key, value);
        });
        this.rawStatus = raw;
        this.userStatus = proxy;
        this.initialized = true;
        return proxy;
    }

    protected applyExternalStatus(nextSource: Record<string, any> | null): void {
        if (!this.rawStatus) return;
        const merged = mergeUserStatus(userStatus, nextSource);
        const changedKeys: (keyof typeof userStatus)[] = [];
        for (const key of Object.keys(merged) as (keyof typeof userStatus)[]) {
            const prevJson = JSON.stringify(this.rawStatus[key]);
            const nextJson = JSON.stringify(merged[key]);
            if (prevJson !== nextJson) {
                (this.rawStatus as Record<string, any>)[key] = merged[key];
                changedKeys.push(key);
            }
        }
        if (changedKeys.length) {
            writeUserStatusMirror(this.rawStatus);
            for (const key of changedKeys) {
                this.emitChange(key, this.rawStatus[key]);
            }
        }
    }

    /**
     * 监听设置改动
     * @param key 设置键
     * @param callback 设置项变动时执行的回调，新值将作为第一个参数传入
     * @returns 用于取消监听的回调
     */
    bindChange<T extends keyof typeof userStatus>(key: T, callback: (newValue: (typeof userStatus)[T]) => void) {
        this.changes[key] || (this.changes[key] = []);
        const id = this.changes[key]!.push(callback);
        return () => {
            delete this.changes[key]![id - 1];
        };
    }

    /**
     * 推送设置改动
     * @param key 设置键
     * @param newValue 新值
     */
    protected emitChange<T extends keyof typeof userStatus>(key: T, newValue: (typeof userStatus)[T]) {
        this.changes[key]?.forEach(async d => {
            d?.(newValue);
        });
    }

    /** 用户数据回调 */
    addCallback(callback: (status: typeof userStatus) => void) {
        if (typeof callback === 'function') {
            if (this.initialized) {
                callback(this.userStatus!);
            } else {
                this.userLoadedCallbacks.push(callback);
            }
        }
    }

    /** 恢复默认数据 */
    restoreUserStatus() {
        clearUserStatusMirror();
        GM.deleteValue('userStatus');
        toast.warning('已恢复默认设置数据，请<strong>刷新</strong>页面以避免数据紊乱！');
    }

    /** 备份设置数据 */
    outputUserStatus() {
        GM.getValue('userStatus', userStatus)
            .then(d => {
                saveAs(JSON.stringify(d, undefined, '\t'), `Bilibili-Old-${timeFormat(undefined, true).replace(/ |:/g, '-')}`, 'application/json');
            });
    }

    /** 恢复备份数据 */
    inputUserStatus() {
        const msg = toast.list('恢复备份数据 >>>', '> 请选择一个备份的数据文件（.json）', '> 注意：无效的数据文件可能导致异常！');
        fileRead("application/json")
            .then(d => {
                msg.push(`> 读取文件：${d.name}`);
                msg.type = 'info';
                return readAs(d)
                    .then(d => {
                        const data = JSON.parse(d);
                        if (isPlainObject(data)) {
                            const merged = mergeUserStatus(userStatus, data);
                            writeUserStatusMirror(merged);
                            GM.setValue('userStatus', merged);
                            const text = '已恢复设置数据，请<strong>刷新</strong>页面以避免数据紊乱！';
                            msg.push('> ' + text);
                            msg.type = 'success';
                            return alert(text, '刷新页面', [{
                                text: '刷新',
                                callback: () => location.reload()
                            }]);
                        }
                    })
                    .catch(e => {
                        msg.push('> 读取文件出错！', e);
                        msg.type = 'error';
                    });
            })
            .catch(e => {
                msg.push(e);
            })
            .finally(() => {
                msg.delay = 4;
            });
    }
}

/** 用户数据管理 */
export const user = new User();
