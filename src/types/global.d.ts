import type { ExtensionGM } from "../extension/bridge-main";

declare global {
    /** 编译期生成的唯一互斥标记，用于自定义元素名称与跨世界私有通道校验 */
    const _MUTEX_: string;
    /** 扩展版本号 */
    const __EXT_VERSION__: string;
    /** 原生扩展桥接层提供的 GM 兼容接口（由 esbuild inject 局部注入，不挂载至 window） */
    const GM: ExtensionGM;
}

export {};
