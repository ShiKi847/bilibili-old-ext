# Bilibili-Old-Ext 工作日志 (WORKLOG)

## [2026-11-29 17:48 +09:00] 从 Bilibili-Old v10.13.17 完成纯原生 Chrome Manifest V3 扩展重构（v1.0.0）

- **背景与目标**：在全新独立目录 `d:\Desktop\bilibili_old_ext` 中，以只读参考源 `D:\Desktop\bilibili_old`（v10.13.17）为基础，搭建无 `@jsc/chrome` / `@jsc/tampermonkey` 伪包依赖、零冷启动延迟、无首屏闪烁（Zero-FOUC）的纯原生 Chrome MV3 扩展项目。
- **核心改动**：
  1. **工程与清单规范化（`package.json`、`tsconfig.json`、`scripts/build.mjs`、`public/manifest.json`）**：
     - 废除双 `tsconfig` 与 `file:` 本地伪包，建立根目录单份严格 `tsconfig.json`（引入 `@types/chrome` 与 `navigation-api-types`），并补齐 `src/core/ui/utils/checkbox.ts` 与 `src/io/api-view-detail.ts` 在严格检查下的类型收窄/字段完备性修复，`npm run tsc` 实现 **0 错误**。
     - 配置 `minimum_chrome_version: "111"`，静态声明 `content-isolated.js`（`ISOLATED`）与 `index.js`（`MAIN`）双世界 `document_start` 直注；移除冗余 `management`、`declarativeNetRequestFeedback`、`activeTab` 等权限并将 `<all_urls>` 收敛为 B 站及必要 CDN/接口精确域名列表；收紧 `web_accessible_resources` 至 `player/video.js`、`player/video.css`、`images/*`。
     - 通过 PowerShell `Copy-Item` 字节级无损拷贝 `src/core`、`src/page`、`src/io`、`src/utils`、`src/html`、`src/css`、`src/svg`、`src/json` 及 `public/` 下预编译播放器（5.05MB `video.js`、875KB `video.css`）、图标与规则，未将 13MB `danmaku/*.xml` 打包进扩展。
  2. **原生扩展平台层（`src/extension/*`）**：
     - `protocol.ts` / `content-isolated.ts` / `bridge-main.ts`：实现 0ms 同步扩展根路径握手（`extBaseUrl`）、私有 `MessageChannel` Transferable `ArrayBuffer` 零拷贝通道、精确 `PRELOAD_STORAGE_KEYS` 预读、`chrome.storage.onChanged` 跨标签/跨子域同步及 Document PiP 样式挂载。
     - `rule-id.ts` / `background.ts`：Service Worker 全面去全局可变状态并统一 `async/await`；修复旧仓 `insertCSS` 误调 `executeScript` 与 `removeSessionRules` 缺异常捕获的缺陷；改用随机高位基数+单调递增及活跃规则冲突检查分配无碰撞 ID，并在 `tabs.onRemoved` 与跨标签 TTL 中回收；后台 `fetch` 二进制传输改用分块 Base64 + Transferable `ArrayBuffer`；新增 `chrome.action.onClicked` 工具栏图标唤起/切换 `BLOD.ui` 设置面板（非 B 站标签激活或打开 B 站主页）。
     - `anti-fouc.ts`：基于 `html[data-blod-anti-fouc="1"]` 与 `#blod-anti-fouc` 在 `document_start` 同步屏蔽即将整页重写的路由首屏，配合 `Page.updateDom()` 释放及 2000ms 超时安全阀。
  3. **启动链路与核心模块重构（`src/core/user.ts`、`src/index.ts`、`src/page/page.ts`、`src/core/player.ts`、`src/core/network-mock.ts`、`src/core/download.ts`、`src/core/ui.ts`、`src/core/ui/interface.ts`）**：
     - `user.ts` 接入同源 `localStorage` FNV-1a 校验镜像（`__BLOD_USER_STATUS_MIRROR__`），命中镜像时 0ms 同步初始化并立即驱动路由重写；未命中时冷启动预读对齐并在 `reconcileAntiFoucWithStatus` 中复核。
     - `player.ts` 改用 `GM.getResourceURL('player/video.js')` 与 `'player/video.css'` 同步获取本地地址；彻底清除所有 `_UserScript_`、`GM.xmlHttpRequest`、`GM.registerMenuCommand` 与 `(0, eval)` 逻辑。
     - 完整保留 `v10.13.17` 三层新版脚本阻断、Vue 销毁“三解除”、旧版顶栏三态守护、合集 `ugc_season` 多 P 联动、`space` 注册时间与迷你顶栏、`platform=html5` 下载预览等全部业务防线；并在 `src/index.ts` 中保持 `cdn.update(status.cdn)` 不传 `'1.0.0'` 以免 jsDelivr 404。
- **验证结果**：
  - `npm run tsc`：0 错误通过。
  - `npm run build`：0 错误构建完成 `dist/`。
  - 资产字节大小与 SHA256 哈希核验：`dist/player/video.js`（5,054,824 B）、`dist/player/video.css`（875,232 B）、`dist/images/icon*.png`、`dist/images/loading.gif`、`dist/rules/report.json` 与只读源仓 100% 一致，且 `dist/` 中无任何 `*.xml` 冗余弹幕文件；静态扫描确认无 `_UserScript_`、`@jsc/`、`eval(`、`chrome.windows.query` 及 `src/extension/` `.then(` 链。

---

### Chrome DevTools MCP 首屏加载时序、LCP 与控制台审计修复

- **审计环境**：Microsoft Edge `158.0.4370.45` + `chrome-devtools-mcp@latest --categoryExtensions`（扩展 ID：`lplbncddigcgbngfbgeimajofmfepjhh`）。
- **发现并修复的扩展侧问题**：
  1. **热重载 `document_start` 早期初始化崩溃**：镜像命中时 `user.addCallback` 在 `document.head` 尚未挂载的 0ms 时机初始化 `UI -> SelectMenu -> Scrollbar`，导致 `src/utils/scrollbar.ts` (`Scrollbar.flesh()`) 访问 `document.head.append` 报 `TypeError`；同时 `src/core/toast.ts` (`ToastContainer.toast()`) 缺少 `document.body` 判空保护。已在 `scrollbar.ts` 中改用 `document.head || document.documentElement`，并在 `toast.ts` 增加 `DOMContentLoaded` 兜底挂载。
  2. **海外/简体跳转路由 `/zh-Hans` 漏匹配**：`https://www.bilibili.com/` 重定向至 `https://www.bilibili.com/zh-Hans` 后未命中旧主页路径正则。已同步放宽 `src/extension/anti-fouc.ts` 与 `src/index.ts` 的首页路径匹配（`/^\/(?:zh-[a-z]+\/?)?(?:index\.[^/]*)?$/i`）。
  3. **`originAgentCluster` 控制台噪音告警**：`src/index.ts` 直接赋值 `document.domain = 'bilibili.com'` 触发警告；已通过 `'originAgentCluster' in window && (window as any).originAgentCluster` 前置守卫消除扩展自身告警。
  4. **旧版 jQuery CDN 挂起与 ORB 拦截**：`static.hdslb.com/js/jquery.min.js` 在 Edge 中长挂并触发 `ERR_BLOCKED_BY_ORB`，而 `s1.hdslb.com/bfs/static/jinkela/long/js/jquery/jquery1.7.2.min.js` 与其 SHA256/字节完全一致（94,840 B）且返回 `200`。已在 `src/io/urls.ts`、`src/page/header.ts` 与 `src/utils/vdomtool.ts` 完成替换映射。
- **二轮实机复测结果**：
  - `npm run tsc && npm run build` 0 错误通过；
  - 首页（`/zh-Hans`）热加载与视频页（`av117687556511049`）扩展侧控制台报错清零（0 条扩展脚本报错），`anti-fouc` 自动释放，`chrome.action` 点击可正常唤出 `BLOD.ui` 设置面板，Service Worker 会话规则稳定且无残留状态；
  - 视频页 LCP 主要瓶颈定位为模板内 `static.hdslb.com/js/jquery.qrcode.min.js`（因 `VdomTool.createElement` 默认设置 `script.async = false`，阻塞后续本地播放器与业务脚本执行约 `3,808 ms`，导致 `Load delay` 占 LCP 5,139 ms 的 84.5%）。

---

### `2026-11-29T18:47:17+09:00` — Edge 部署与 GitHub `v1.0.0` Release 收工

- 通过 `cua-driver` 将 `dist/` 成功部署至 Microsoft Edge（`edge://extensions/`，ID：`lplbncddigcgbngfbgeimajofmfepjhh`，开启状态且无报错）。
- 更新 `README.md` 为普通用户优先的 GitHub Releases 离线包安装指南。
- 完成本地 Git 提交（`3ce5c2b`、`c535779`）并推送至 `https://github.com/ShiKi847/bilibili-old-ext`（`main` 分支与 `v1.0.0` 标签），同步发布 `v1.0.0` Release 及 `bilibili-old-ext-v1.0.0.zip` 离线包。


---

### `2026-12-12T23:46:47+09:00` — 迁移代码瘦身与性能优化并发布 `v1.1.0`

- **等价迁移优化**：对照主仓 `plugin_perf_migration_guide.md` 与 `perf_code_only.diff`，逐文件适配落地至 `scripts/build.mjs`（新增 `textMinifyPlugin`）、`src/page/{av,list,page,header}.ts`、`src/core/{comment,player,url}.ts`、`src/utils/{element,vdomtool}.ts`、`src/utils/hook/{node,webpack,xhr}.ts`；删除冗余 `src/html/list.html`；运行脚本无损压缩 `src/json/index-icon.json`（全量 559 条，`320.7 KB -> 50.5 KB`，修复 12 条 `https:https://`）与 `src/json/toview.json`（`262.6 KB -> 3.8 KB`）。
- **插件版特化与稳定性红线保护**：完整保留 `releaseAntiFoucBarrier()`、`player.ts` `GM.getResourceURL` 本地直连、`vdomtool.ts` `jquery.min.js` → `URLS.JQUERY`（`s1.hdslb.com`）重定向，以及三层新版视频脚本阻断、Vue 销毁前“三解除”、旧版顶栏三态守护与 `syncDocumentTitle`。
- **验证、推送与部署**：`npm run tsc` 0 报错、`npm run build` 构建成功，`dist/index.js` 从 `966,254 B` 降至 `684,142 B`（**-29.20%**），559 条动图展开 100% 校验无错；版本号升至 `1.1.0`，提交 `232ecb2` 并推送至 `origin/main`；通过 `cua-driver` 在独立 Edge 窗口重载扩展，确认更新至 `1.1.0` 且开启正常。
- **排障记录**：定位主仓油猴版在本机出现白屏系 `static.hdslb.com/js/jquery.min.js` 连接超时（>18s）且未替换至 `s1.hdslb.com` 所致，已为用户提供主仓修复提示词。


---

### `2026-12-13T12:23:00+09:00` — 修复视频页播放量/弹幕量/硬币数/收藏数显示为 `--`（v1.1.1）

- **根因**：`v1.1.0` 将 `PageAV.handleDetailData()` 中的 `/x/web-interface/archive/stat?` hook 改为延迟 `JSON.stringify(stat)`，但 `const stat = res.data.View.stat || {}` 未做浅拷贝；旧版 `video.b1b7706abd590dd295794f540f7669a5d8d978b3.js` 的 `loadVideoData` 收到 `view/detail` 后会原地将 `View.stat` 的 `view`/`danmaku`/`coin`/`favorite`/`share` 覆写为 `"--"`，导致随后 `checkoutCacheData()` 拿到已被污染的 `"--"`。
- **改动与验证**：
  - `src/page/av.ts`：改为 `const stat = res.data.View.stat ? { ...res.data.View.stat } : {};` 浅拷贝快照，并与主仓 `d:\Desktop\bilibili_old`（`v10.13.20`）双仓同步修复。
  - `package.json`、`public/manifest.json` 升级至 `1.1.1`，通过 `npm run tsc`、`npm run build`、`node --check dist/index.js`，提交推送至 `origin/main` 并在独立 Edge 窗口重载扩展生效。


---

### `2026-12-22T12:54:16+09:00` — 修复历史记录页一直白屏加载中问题并同步双仓发布（v1.1.2 / 2dcd11d）

- **根因**：① 全仓 16 个旧版 HTML 模板中唯独 `src/html/history.html` 使用了带协议的 `https://static.hdslb.com/js/jquery.min.js`，绕过 `vdomtool.ts` 的 `=== '//static.hdslb.com/js/jquery.min.js'` 替换；当前 `static.hdslb.com` 挂起 11.8s+ 返回 502 并被 `ERR_BLOCKED_BY_ORB` 拦截，经 `VdomTool` 默认 `async = false` 堵死整条脚本执行队列（`vendor_8186959b.js`、`app_8186959b.js` 虽 0.46s 下载完毕但无法执行）；② 同域失效的 `footer.js` 排在主脚本之前造成二次阻塞，且 `favicon.ico` 挂起拖住标签页转圈；③ `history.html` 额外加载 2MB `header-v2/header.js` 导致重复挂载顶栏，`PageHistory` 缺少新版脚本阻断（`/history` 的 `shanks/history-record` 与 `/account/history` 的重定向包 `app_d0026f29.js`）且 `archive()` 的 `new URL(args[1])` 未传 base URL 导致「纯视频历史记录」静默抛错失效。
- **改动与验证**：
  - `src/io/urls.ts`、`src/utils/vdomtool.ts`、`src/page/header.ts`：新增 `URLS.FOOTER`（`//s1.hdslb.com/bfs/seed/jinkela/footer-v2/footer.js`），将 `vdomtool.ts` 改为协议无关正则统一替换 `jquery.min.js` 与 `footer.js`。
  - `src/html/history.html`、`src/page/history.ts`、`src/index.ts`：替换为 `s1.hdslb.com` 有效脚本并将 `footer.js` 后置、切换为经典 `header/header.js` 与 `//www.bilibili.com/favicon.ico`；补齐历史记录页早期脚本门禁（`earlyGateKept`）与 `neutralizeScriptPatterns`、修正标题与 `new URL(args[1], location.href)`；并与主仓 `d:\Desktop\bilibili_old`（`v10.13.21`）同步修复。
  - 升级至 `1.1.2`，通过 `npm run tsc`、`npm run build`、`node --check`、无头 Edge CDP 抓包（<1s `complete`、0 失败脚本）及 `cua-driver` 重载 Edge 扩展后登录态实机访问 `/history` 验证，提交 `2dcd11d` 并推送至 `origin/main`。


---

### `2026-12-23T22:36:15+09:00` — 修复搜索页首屏先闪现“顶栏 + 页脚顶到上方”再显示搜索结果的问题（双仓同步，待提交）

- **根因**：`v1.1.2` 将 `static.hdslb.com/common/js/footer.js` 全局重定向至高速的 `s1.hdslb.com/bfs/seed/jinkela/footer-v2/footer.js`；旧版 `search.js` 在 `window.__INITIAL_STATE__` 为空时需先异步请求 `x/web-interface/search/all/v2` 后才 `app.$mount('#search-app')`，期间 `#search-app` 高度为 `0`；而 `footer-v2/footer.js` 立刻把 `.footer.bili-footer` 替换为 `.international-footer`，绕过了 `search.0.css` 原有的 `.bili-footer { display: none }`，导致 456px 页脚顶在 42px 顶栏下方闪现约 600ms。同时 `PageSearch` 缺少新版脚本门禁、`this.style()` 位于 `updateDom()` 之前、`favicon.ico` 仍指向 `static.hdslb.com`，且海外 `/zh-Hans/all` 路径会导致旧版路由失配空白。
- **改动与验证**：
  - `src/html/search.html`：`<head>` 内联 0ms CSS 在 `#search-app` 未被替换（或 `#server-search-app:empty`）时隐藏 `.international-footer`/`.bili-footer`，挂载后自动显示底部页脚；`favicon.ico` 与 `jquery`/`footer.js` 直指 `www.bilibili.com` 与 `s1.hdslb.com`。
  - `src/page/search.ts`、`src/index.ts`：补齐 `isInitialSearchPage` 早期门禁（`earlyGateKept`）与 `neutralizeScriptPatterns`（拦 `laputa-search`/`laputa-header`/`laputa-footer`/`b-mirror`）；`this.style()` 后置至 `updateDom()` 之后；`location()` 同步剥离 `/zh-[a-z]+` 语言前缀；同步修复主仓 `d:\Desktop\bilibili_old`。
  - 通过 `npm run tsc`、`npm run build`、`node --check`、无头 Edge CDP 时序断言（`/all?keyword=...` 与 `/` 均 `flashed: false`、`0` 网络失败）及 `cua-driver` 新开 Edge 窗口重载扩展后的实机刷新连拍检验（加载中段保持干净白底，无页脚闪现，随后正常渲染搜索结果）。改动暂留本地工作区待用户确认提交。
