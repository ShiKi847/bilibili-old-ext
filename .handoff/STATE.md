# Bilibili-Old-Ext 状态交接档案 (STATE)

> 最后更新：`2026-12-23T22:38:21+09:00` | 当前版本：`1.1.3`（已提交推送至 `origin/main`；本地 `dist/` 已更新至 `1.1.3` 并经无头 CDP 及 Edge 扩展 `lplbncddigcgbngfbgeimajofmfepjhh` 实机登录态验证通过）

---

## 【1. 全局目标与当前总进度（Overview & Progress）】

- **全局目标**：在独立工作区 `d:\Desktop\bilibili_old_ext` 维护**零冷启动延迟、无首屏闪烁（Zero-FOUC）的纯原生 Chrome Manifest V3 扩展**（基于 `Bilibili-Old`，彻底剥离油猴与 `@jsc/*` 伪包），与主仓 `d:\Desktop\bilibili_old`（多根工作区单会话双仓协同）同步维护核心业务修复与性能瘦身。
- **当前进度**：
  - **本轮已修复搜索页（`search.bilibili.com`）首屏先闪现“顶栏 + 页脚顶到上方”、随后才渲染搜索结果的问题并发布 `v1.1.3`（双仓同步推送）**：
    - **根因**：`v1.1.2` 在 `vdomtool.ts` 将失效的 `static.hdslb.com/common/js/footer.js` 全局重定向到高速可用的 `s1.hdslb.com/bfs/seed/jinkela/footer-v2/footer.js`；旧版搜索包 `search.873ddf42c10f89041580a7464cc60c78d86b8329.js` 在 `window.__INITIAL_STATE__` 为空时需先异步等待 `x/web-interface/search/all/v2` 返回才调用 `app.$mount('#search-app')`，期间 `#search-app` 高度为 `0`；而 `footer-v2/footer.js` 立即把 `.footer.bili-footer` 替换为 `.international-footer`（使 `search.0.css` 原有 `.bili-footer { display: none }` 失效），导致 456px 页脚直接顶在 42px 顶栏下方闪烁约 600ms。
    - `src/html/search.html`：在 `<head>` 内联 0ms 样式隐藏未挂载期间的页脚（`#bili-search #search-app ~ .international-footer/.bili-footer` 与 `#server-search-app:empty ~ ...`），Vue 挂载出 `#server-search-app` 后自动恢复底部页脚；`favicon.ico` 改指 `//www.bilibili.com/favicon.ico`，`jquery`/`footer.js` 直指 `s1.hdslb.com`。
    - `src/page/search.ts` & `src/index.ts`：新增搜索页 `neutralizeScriptPatterns` 与早期门禁（`isInitialSearchPage` + `earlyGateKept`）拦截新版 `laputa-search`/`laputa-header`/`laputa-footer`/`b-mirror`；将 `this.style()` 移至 `this.updateDom()` 之后避免被替换清除；在 `location()` 中同步去除海外语言前缀 `/^\/zh-[a-z]+(?=\/|$)/i` 避免旧版 VueRouter 失配白屏。
    - 已与主仓 `d:\Desktop\bilibili_old` 双仓同步修复并构建。
  - **验证通过**：`npm run tsc`（0 错误）、`npm run build`、`node --check dist/{index,background,content-isolated}.js`、无头 Edge CDP 时序验证（`/all?keyword=...` 与 `/` 全程 `flashed: false`、`0` 条网络失败）以及 `cua-driver` 新开 Edge 窗口重载扩展后实机逐帧抓图验证（加载中段顶栏下保持干净白底，无页脚闪现，随后完整渲染搜索结果页）。
  - **历史里程碑**：`v1.1.2`（历史记录页白屏加载修复、`URLS.FOOTER` 协议无关正则兜底）、`v1.1.1`（`View.stat` 浅拷贝修复 `--` 回归）、`v1.1.0`（`dist/index.js` `~685 KB`，相对 `v1.0.0` `-29%`）。

---

## 【2. 踩坑挑战与死胡同（Challenges & Failed Attempts）】

1. **新坑（本轮定位）：`footer-v2/footer.js` 替换类名破坏旧版页面 `.bili-footer{display:none}` 隐藏逻辑**
   - **真相**：旧版 `footer.js` 保留 `.bili-footer` 类名，而 `footer-v2/footer.js` 通过 Vue `$mount('.bili-footer')` 直接替换为 `<div class="international-footer">`。在需要异步 `asyncData` 后才 `$mount` 主容器的旧版页面（如 `search.html`）上，页脚会瞬间顶到顶栏下方造成严重首屏跳动。
   - **红线**：对异步挂载主容器的旧版模板，需通过内联 0ms CSS 按未挂载占位节点（如 `#search-app ~ .international-footer`）压制页脚，切勿用 `addCss()` 写在 `updateDom()` 之前（会被 `vdom.replace(document.documentElement)` 清除）。
2. **新坑（本轮定位）：`search.bilibili.com` 海外重定向 `/zh-Hans/all` 导致旧版 VueRouter 失配空白**
   - 无登录态/海外 IP 访问 `search.bilibili.com/all?keyword=...` 会被重定向至 `/zh-Hans/all?keyword=...`，旧版 `search.js` 路由表不含语言前缀导致 `#server-search-app` 高度恒为 `0`。必须在 `PageSearch.location()` 于 `updateDom()` 前同步 `history.replaceState` 剥离 `/zh-[a-z]+`。
3. **新坑（本轮定位）：`cua-driver` 操作 Edge 扩展页与截图的两点实操细节**
   - 在 `edge://extensions/` 搜索框输入 `Bilibili-Old` 后需按 `return` 触发筛选使卡片进入可视区（否则未筛选时元素坐标 `y=3444` 落在屏外，后台点击会打空）；
   - 新开 Edge 后台窗口首次未激活时 Chromium WebContents 不会绘制/生成 UIA 树，且单次 `delivery_mode:"foreground"` 恢复焦点后 `PrintWindow` 截屏会变灰；需先 `bring_to_front` 激活新窗口再采集连拍帧。
4. **`static.hdslb.com` 502/挂起与协议无关正则、`src/index.ts` `earlyGateKept` 顺序、`new URL(args[1], location.href)`、`View.stat` 浅拷贝、严禁跨仓 `git apply`、PowerShell `@' ... '@ | node`** 等既有红线继续严格遵守。

---

## 【3. 跑通的成功经验（Successes & Key Patterns）】

1. **多根工作区单会话双仓协同 + 0ms 内联 CSS 零开销防闪烁**：利用 Vue 2 `$mount('#search-app')` 替换占位节点的固有特性，通过 `#bili-search #search-app ~ .international-footer` 在 `<head>` 内联 0ms 隐藏未就绪页脚，无需任何 JS 轮询或 `MutationObserver`，双仓完全一致且零性能损耗。
2. **无头 Edge CDP 25ms 轮询状态机 + `cua-driver` `run_script` 连拍帧双保险验证**：先用无头 CDP 精确量化每一帧 `app/footer` 坐标与 `display` 断言 `flashed: false`，再用 `cua-driver` `run_script` 在真实登录态 Edge 刷新瞬间连拍抓帧，实证修复效果。
3. **构建期静态文本压缩（`scripts/build.mjs`，确认 `<style>` 内 `~`/`:empty` 经 esbuild CSS 压缩无损）** 与历史稳定性红线全部保持完整：
   - `av.ts` `handleDetailData` 浅拷贝 `View.stat` 快照；
   - 三层新版脚本阻断（`node.ts` 可逆门禁 + `player.ts` `blockModernLoadScript()` + `page.ts` 打标中和 & `guardModernVue`）及 `PageHistory` / `PageSearch` 早期门禁；
   - `Page.cleanupModernRuntime()` `$destroy()` 前“三解除”；
   - 旧版顶栏 `#bili-header-m, .bili-header-m` 三态守护；
   - `src/index.ts` 中 `cdn.update(status.cdn)` 严禁传入版本号；
   - `vdomtool.ts` 与 `urls.ts` 的 `s1.hdslb.com` jQuery/Footer 替换映射及 `/zh-Hans` 路由匹配。

---

## 【4. 下一棒唯一待办（Next Problem to Solve）】

- **当前无阻塞代码缺陷**。`v1.1.3` 已提交推送至 `origin/main`。下一轮按用户需要单聊推进：
  1. **发布 GitHub `v1.1.3` Release**（打 tag、打包 `bilibili-old-ext-v1.1.3.zip` 并更新 `README.md` 下载指引）；
  2. **其他旧版模板残留 `static.hdslb.com` 阻塞脚本排查（可选）**：重点排查 `av.html`（`jquery.qrcode.min.js`）、`watchlater.html`、`read.html`、`bangumi.html` 等模板是否存在慢链阻塞或类似 `footer-v2` 提前抢显问题。

---

## 【5. 核心重要文件清单（Important Files ONLY）】

- `package.json`（L1–L27：版本 `1.1.2` 与 `tsc`/`build`/`dev` 脚本）
- `public/manifest.json`（L1–L95：MV3 清单与版本 `1.1.2`）
- `scripts/build.mjs`（L1–L145：`minifyHtml`、`textMinifyPlugin`、`mainConfig`）
- `src/index.ts`（L95–L295：早期脚本门禁 `isInitialSearchPage`/`earlyGateKept`、路由分发、`/zh-Hans` 首页匹配）
- `src/extension/anti-fouc.ts`（L1–L163：`shouldMaskRouteForRewrite`、防闪烁屏障与释放）
- `src/page/search.ts`（L1–L127：`PageSearch`、`neutralizeScriptPatterns`、`/zh-Hans` 归一化、`style()` 后置）
- `src/html/search.html`（L1–L52：内联 0ms 页脚防闪现样式、`s1.hdslb.com` 脚本与 `favicon.ico`）
- `src/page/history.ts`（L1–L40：`PageHistory`、`neutralizeScriptPatterns`、`archive()` URL 修复）
- `src/html/history.html`（L1–L53：旧版历史记录页模板）
- `src/page/av.ts`（L40–L160, L295–L340, L580–L660：`PageAV`、`handleDetailData` 浅拷贝 `stat`）
- `src/page/list.ts`（L1–L408：`PageList extends PageAV`）
- `src/page/page.ts`（L1–L328：`releaseAntiFoucBarrier`、三层脚本阻断、Vue 销毁前“三解除”）
- `src/page/header.ts`（L18–L25, L230–L270, L365–L385, L570–L645, L840–L955：`indexIcon()` 解压、三态守护、`loadOldFooter()`）
- `src/core/player.ts`（L148–L215, L340–L352, L435–L485：`blockModernLoadScript`、`loadplayer` 并行加载）
- `src/core/comment.ts`（L15–L40）、`src/core/url.ts`（L50–L145）
- `src/io/urls.ts`（L25–L42：`URLS.JQUERY`、`URLS.FOOTER` 指向 `s1.hdslb.com`）
- `src/utils/vdomtool.ts`（L1–L95：协议无关 `STATIC_JQUERY_RE`/`STATIC_FOOTER_RE` 重定向、`createElement`）
- `src/utils/element.ts`（L12–L96）
- `src/utils/hook/node.ts`、`src/utils/hook/webpack.ts`、`src/utils/hook/xhr.ts`
- `src/html/av.html`（L1–L65）
- `src/json/index-icon.json`、`src/json/toview.json`
