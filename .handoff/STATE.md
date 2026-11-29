# Bilibili-Old-Ext 状态交接档案 (STATE)

> 最后更新：`2026-11-29T17:48:30+09:00` | 当前版本：`1.0.0`（基于 `Bilibili-Old v10.13.17` 纯 Chrome Manifest V3 扩展重构）

---

## 【1. 全局目标与当前总进度（Overview & Progress）】

- **全局目标**：在全新独立工作区构建**零冷启动延迟、无首屏闪烁（Zero-FOUC）的纯原生现代 Chrome Manifest V3 扩展**，完整保留旧版 B 站网页与旧版播放器重构能力，彻底剥离 `@jsc/chrome` / `@jsc/tampermonkey` 伪包与油猴兼容分支。
- **当前进度**：已完成 `v1.0.0` 完整工程搭建、核心架构重构、依赖安装、`tsc --noEmit` 零报错检查、生产构建验证，以及两轮 Chrome DevTools MCP 实机加载时序与 LCP 审计修复。

---

## 【2. 新扩展目录架构】

```text
d:\Desktop\bilibili_old_ext\
├── public/                       # 静态资源（构建时完整复制至 dist/）
│   ├── manifest.json             # MV3 清单（minimum_chrome_version: 111，双世界 document_start 静态直注）
│   ├── _locales/zh_CN/messages.json
│   ├── images/                   # icon16/32/48/128.png, loading.gif
│   ├── player/                   # video.js (5,054,824 B), video.css (875,232 B)
│   └── rules/report.json         # 可选屏蔽上报规则集
├── scripts/build.mjs             # esbuild 统一构建脚本（支持 build 与 --watch + inline sourcemap）
├── src/
│   ├── types/                    # global.d.ts (_MUTEX_, __EXT_VERSION__, GM), document-pip.d.ts
│   ├── extension/                # 原生 Chrome MV3 扩展平台层
│   │   ├── protocol.ts           # iframe 守卫、FNV-1a 同源镜像读写、分块 Base64 编解码、跨世界消息契约
│   │   ├── rule-id.ts            # 随机基数+单调递增无碰撞 DNR 规则 ID 与请求头改写构造
│   │   ├── anti-fouc.ts          # 0ms document_start 首屏防闪烁屏障 + 2000ms 超时安全阀
│   │   ├── bridge-main.ts        # MAIN 世界强类型 ExtensionGM（MessageChannel Transferable + 同步资源 URL）
│   │   ├── gm-inject.ts          # 供 esbuild inject 局部注入 GM（不挂载 window.GM）
│   │   ├── content-isolated.ts   # ISOLATED 世界桥接（精确 key 预读 storage、跨子域同步、PiP 样式）
│   │   └── background.ts         # 无内存持久状态 Service Worker（DNR 会话规则与回收、二进制 fetch、工具栏点击）
│   ├── index.ts                  # MAIN 世界统一入口
│   ├── core/                     # 核心模块（已重构 user.ts / player.ts / network-mock.ts / download.ts / ui.ts）
│   ├── page/                     # 页面重写模块（page.ts 在 updateDom() 替换后立即释放 Anti-FOUC）
│   ├── io/ utils/ html/ css/ svg/ json/
├── package.json
├── tsconfig.json                 # 根目录唯一严格 TS 配置（引入 @types/chrome）
└── README.md
```

---

## 【3. 核心启动时序与跨世界通信设计】

1. **零冷启动延迟注入（Chrome 111+ 静态双世界 `document_start`）**：
   - `manifest.json` 静态声明 `content-isolated.js`（`world: "ISOLATED"`）与 `index.js`（`world: "MAIN"`）均在 `document_start` 注入，彻底废除旧版 `content.ts` 唤醒 SW 再 `executeScript` 注入的两跳冷启动延迟。
   - `scripts/build.mjs` 为 `index.js` 注入顶层 `banner` iframe 快速短路守卫（与 `shouldRunInCurrentFrame()` 双保险），非 `*.bilibili.com` 业务帧或统计/空白子 frame 在评估业务模块前 0ms 退出。
2. **0ms 同步配置快照 + 跨子域权威源同步**：
   - `chrome.storage.local` 为跨 `*.bilibili.com` 子域唯一权威源；`window.localStorage` 中 `__BLOD_USER_STATUS_MIRROR__` 存放带 `v: 1` 与 FNV-1a 32-bit 校验和的同源镜像。
   - `User` 初始化优先命中同源镜像，0ms 同步完成 `user.userStatus` 代理与路由重写启动；同时 `ISOLATED` 世界仅按 `PRELOAD_STORAGE_KEYS`（`userStatus`、`bilibili_player_settings`、`videospeed`）精确预读 `chrome.storage.local`，对齐镜像并通过 `chrome.storage.onChanged` 实时广播跨标签/跨子域变更。
3. **Anti-FOUC 首屏防闪烁屏障**：
   - `document_start` 命中启用整页重写的路由时，在 `<html>` 设置 `data-blod-anti-fouc="1"` 并注入 `#blod-anti-fouc` 隐藏新版首屏容器（注意：`t.bilibili.com` 默认 `dynamic: false` 与 `/bangumi/media/md` 不遮蔽）。
   - `Page.updateDom()` 完成 `this.vdom.replace(document.documentElement)` 后立即调用 `releaseAntiFoucBarrier()` 解除；同时强制配备 **2000ms 超时安全阀**、预读对账解除与异常兜底释放，杜绝白屏卡死。
4. **私有 `MessageChannel` 与本地资源 0ms 直连**：
   - `ISOLATED` 与 `MAIN` 启动时通过 `_MUTEX_` 自定义事件 0ms 同步握手传递 `extBaseUrl`（`chrome-extension://<id>/`），`player.ts` 直接通过 `GM.getResourceURL('player/video.js')` 与 `'player/video.css'` 同步解析本地地址。
   - 跨世界二进制（SW `fetch` 请求/响应体）走私有 `MessageChannel` Transferable `ArrayBuffer` 零拷贝传输，SW 与 `ISOLATED` 之间使用分块 Base64，彻底废除 `Array.from(Uint8Array)` JSON 膨胀。
5. **Service Worker 无状态化与工具栏交互**：
   - `background.ts` 零可变全局变量；修复原 `insertCSS` 误调 `executeScript` 与 `removeSessionRules` 缺异常处理/异步响应的 Bug；采用随机高位基数+单调递增及 `getSessionRules()` 冲突校验生成安全规则 ID，并在 `tabs.onRemoved` 与跨标签 5 分钟 TTL 中可靠回收。
   - 点击工具栏图标触发 `chrome.action.onClicked`：B 站标签页内直接切换 `BLOD.ui` 设置面板（未注入旧标签则自动刷新），非 B 站标签页则激活已打开的 B 站标签或新开主页。

---

## 【4. 继承自旧仓的必守业务防线红线（严禁回退）】

1. **视频页/播单页三层新版脚本纵深阻断**：
   - 层 1（`src/utils/hook/node.ts` + `src/index.ts`）：`deferScripts` / `blockScripts` / `releaseScripts` 可逆脚本门禁（覆盖 `appendChild`/`insertBefore`/`append`/`prepend`）；
   - 层 2（`src/core/player.ts`）：`EmbedPlayer()` 中必须在 `await oldPlayer.disconnect()` **之前**同步执行 `blockModernLoadScript()`，且 `disconnect` 完成后仅清理仍在当前文档的 `oldContainer`；
   - 层 3（`src/page/page.ts` + `src/utils/hook/webpack.ts`）：`neutralizeOriginalScripts()` 打标 `__BLOD_NEUTRALIZED__` / `__BLOD_ORIGINAL_SRC__` 后再剥离 `src`，配合 `guardModernVue()` 截获延迟新版 `video.<hash>.js` 写 `window.Vue` 并抛错中止，同时放行第三方扩展。
2. **`Page.cleanupModernRuntime()` 销毁新版 Vue 前的“三解除”**：
   - 中和 `$router`、`disarmModernVueMeta()`（防 `vue-meta` 50ms 定时器清空 `document.title`）、`disarmModernVueMount()`（防挂起 `asyncData` 后二次挂载覆写 `#app` / `#playlist-video-app`）。
3. **旧版顶栏存活判定与三态守护（`src/page/header.ts`）**：
   - 必须以 `#bili-header-m, .bili-header-m` 判断旧版顶栏在位，`Page.updateDom()` 后统一调用 `Header.onDomReplaced()`。
4. **重点功能适配红线**：
   - 新版合集 `ugc_season` 与多 P 联动（`src/page/av.ts`、`src/page/list.ts`）；
   - `space.bilibili.com` 极简迷你顶栏与注册时间恢复（`src/page/header.ts`、`src/page/space.ts`、`src/io/account-getcardbymid.ts`）；
   - 视频下载 `platform=html5` 在线播放预览（`src/core/download.ts`）。
5. **`cdn.ts` 版本号陷阱红线**：
   - `src/index.ts` 中允许设置 `BLOD.version = __EXT_VERSION__`，但调用 `cdn.update(status.cdn)` 时**严禁传入 `'1.0.0'`**，否则 jsDelivr 会拼接不存在的 `@1.0.0` tag 导致弹幕保护计划与 `PageWild` 请求全部 404。

---

## 【5. 核心重要文件清单】

- `public/manifest.json`
- `scripts/build.mjs`
- `tsconfig.json`
- `src/extension/protocol.ts`
- `src/extension/rule-id.ts`
- `src/extension/anti-fouc.ts`
- `src/extension/bridge-main.ts`
- `src/extension/content-isolated.ts`
- `src/extension/background.ts`
- `src/index.ts`
- `src/core/user.ts`
- `src/core/player.ts`
- `src/core/network-mock.ts`
- `src/core/download.ts`
- `src/core/ui.ts`
- `src/core/ui/interface.ts`
- `src/core/toast.ts`
- `src/page/page.ts`
- `src/page/header.ts`
- `src/io/urls.ts`
- `src/utils/scrollbar.ts`
- `src/utils/vdomtool.ts`
- `src/utils/hook/node.ts`
