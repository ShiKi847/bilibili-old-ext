# Bilibili-Old-Ext 状态交接档案 (STATE)

> 最后更新：`2026-12-13T12:23:00+09:00` | 当前版本：`1.1.1`（推送至 `origin/main` 并部署至本地 Edge 扩展 `lplbncddigcgbngfbgeimajofmfepjhh`）

---

## 【1. 全局目标与当前总进度（Overview & Progress）】

- **全局目标**：在独立工作区 `d:\Desktop\bilibili_old_ext` 维护**零冷启动延迟、无首屏闪烁（Zero-FOUC）的纯原生 Chrome Manifest V3 扩展**（基于 `Bilibili-Old`，彻底剥离油猴与 `@jsc/*` 伪包），与主仓 `d:\Desktop\bilibili_old`（多根工作区单会话双仓协同）同步维护核心业务修复与性能瘦身。
- **当前进度**：
  - **已修复视频页播放量 / 弹幕量 / 硬币数 / 收藏数全显示 `--` 回归并发布 `v1.1.1`**：
    - `src/page/av.ts`：`handleDetailData()` 中对 `res.data.View.stat` 改用浅拷贝快照 `{ ...res.data.View.stat }`（避免按需序列化时读到已被旧版 `video.js` 原地覆写为 `"--"` 的字段），同步覆盖 `/video/*` 与继承 `PageAV` 的 `/list/*` 页面，并已与主仓 `d:\Desktop\bilibili_old`（`v10.13.20`）同轮同步修复。
  - **验证通过**：`npm run tsc`（0 错误）、`npm run build`（`version=1.1.1`）、`node --check dist/index.js` 全部通过。
  - **历史里程碑（`v1.1.0`）**：`dist/index.js` 体积保持在 `~684 KB`（相对 `v1.0.0` `-29.2%`），完整保留 `textMinifyPlugin`、559 条 `index-icon.json` 压缩展开、`PageList extends PageAV` 与三层防破版红线。

---

## 【2. 踩坑挑战与死胡同（Challenges & Failed Attempts）】

1. **新坑（本轮定位）：旧版 `video.b1b7706abd590dd295794f540f7669a5d8d978b3.js` 会原地篡改 `View.stat` 为 `"--"`**
   - **真相**：旧版 `loadVideoData` 拿到 `view/detail` 响应后会立即执行 `for (var f in ["view","danmaku","coin","favorite","share"]) c.stat[d[f]] = "--"`，随后再通过 `checkoutCacheData()` 请求 `/x/web-interface/archive/stat?aid=...` 刷新真实数据。若 `handleDetailData()` 中 `const stat = res.data.View.stat || {}` 未浅拷贝而在 `xhrHook.async` 回调中延迟 `JSON.stringify(stat)`，序列化时拿到的是已经被原地覆写为 `"--"` 的对象，导致所有统计项永久显示 `--`。
   - **红线**：凡是在返回给旧版页面脚本前延迟序列化/异步使用的 `View.stat`（及类似会被旧版 Vue/Vuex 原地修改的对象），**必须先做浅拷贝快照**。
2. **严禁直接 `git apply` 主仓补丁（目录与平台层已分叉）**：
   - 插件版构建脚本为 `scripts/build.mjs`（非主仓 `chrome/build.mjs`），目标 `chrome111`，注入 `src/extension/gm-inject.ts` 且带 `mainFrameGuardBanner`/`footer`。
   - `src/core/player.ts` 无 `_UserScript_` 分支，直接通过 `GM.getResourceURL('player/video.js' | 'player/video.css')` 同步解析扩展本地资源，切勿引入主仓的 `GM.executeScript`/`GM.insertCSS` 或 `(0, eval)` 路径。
   - `src/page/page.ts` 包含插件版独有的 `releaseAntiFoucBarrier()`，合并时必须保留。
   - `src/utils/vdomtool.ts` 包含 `//static.hdslb.com/js/jquery.min.js` → `URLS.JQUERY`（`s1.hdslb.com`）重定向，切勿遗漏。
3. **`cua-driver` 操作 Edge `edge://extensions/` 的两个坑**：
   - `msedge.exe --new-window edge://extensions/` 在已有 Edge 实例时会新建“新建标签页”，需先对地址栏 `set_value` + `press_key("return")` 导航至 `edge://extensions/`。
   - 扩展卡片若滚动在可视区之外，直接 UIA `click` 按钮会静默无生效；且对搜索框仅调 UIA `set_value` 不会触发 WebUI 筛选，必须用 `type_text` 筛选出 `Bilibili-Old` 让卡片进入可视区后再点击 `重新加载`。
4. **PowerShell 5.1 内联 `node -e` 引号转义陷阱**：
   - 复杂 Node 校验脚本统一用 `@' ... '@ | node` heredoc 管道执行。

---

## 【3. 跑通的成功经验（Successes & Key Patterns）】

1. **多根工作区单会话双仓协同**：在 IDE Project 中将 `d:\Desktop\bilibili_old_ext` 与 `d:\Desktop\bilibili_old` 同时挂载为多根工作区（不移动磁盘目录，绝对路径与 Edge 扩展路径零变动），单次根因分析后并行修改两仓并各自校验构建，避免重复读库与迁移文档开销。
2. **构建期静态文本压缩（`scripts/build.mjs`）**：`textMinifyPlugin` 对 `.css` 使用 `esbuild.transformSync(..., { loader: 'css', minify: true })`，对 `.html` 保护 `<script>`/`<pre>`/`<textarea>` 原文并压缩内联 `<style>` 后去空白注释。
3. **数据无损压缩 + 按需展开（`src/json/index-icon.json` + `src/page/header.ts`）**：559 条顶栏动图以紧凑元组存储并在 `Header.indexIcon()` 按需还原。
4. **必守历史稳定性红线（全部保持完整）**：
   - `av.ts` `handleDetailData` 浅拷贝 `res.data.View.stat` 快照；
   - 三层新版视频脚本阻断（`node.ts` 可逆门禁 + `player.ts` 在 `await disconnect()` 前同步 `blockModernLoadScript()` + `page.ts` 打标中和与 `guardModernVue`）；
   - `Page.cleanupModernRuntime()` 中 `$destroy()` 前三解除（`$router`、`disarmModernVueMeta`、`disarmModernVueMount`）；
   - 旧版顶栏 `#bili-header-m, .bili-header-m` 三态守护与 `Header.onDomReplaced()`；
   - `src/index.ts` 中 `cdn.update(status.cdn)` 严禁传入版本号（避免 jsDelivr 404）；
   - `vdomtool.ts` 与 `urls.ts` 的 `s1.hdslb.com` jQuery 替换映射及 `/zh-Hans` 路由匹配。

---

## 【4. 下一棒唯一待办（Next Problem to Solve）】

- **当前无阻塞开发任务**。用户后续如需推进，按优先级二选一单聊处理：
  1. **发布 GitHub `v1.1.1` Release**：打 `v1.1.1` tag、打包 `bilibili-old-ext-v1.1.1.zip`（`dist/` 目录）并更新 `README.md` 下载指引及发布 Release；
  2. **视频页 LCP 进一步优化（可选）**：评估模板 `src/html/av.html` 中 `//static.hdslb.com/js/jquery.qrcode.min.js`（因 `static.hdslb.com` 慢/超时且 `async = false` 阻塞后续脚本约 3.8s）的异步化或本地/CDN 替换方案（双仓可同步推进）。

---

## 【5. 核心重要文件清单（Important Files ONLY）】

- `package.json`（L1–L27：版本 `1.1.1` 与 `tsc`/`build`/`dev` 脚本）
- `public/manifest.json`（L1–L95：MV3 清单与版本 `1.1.1`）
- `scripts/build.mjs`（L1–L145：`minifyHtml`、`textMinifyPlugin`、`mainConfig`）
- `src/page/av.ts`（L40–L160, L295–L340, L580–L660：`PageAV` 基类拆分、`handleDetailData` 浅拷贝 `stat` 与懒序列化、`updatePartUrl`/`callAppointPart`）
- `src/page/list.ts`（L1–L408：`PageList extends PageAV` 完整实现）
- `src/page/page.ts`（L1–L328：`releaseAntiFoucBarrier`、三层脚本阻断、Vue 销毁前“三解除”、`loadedCallback`）
- `src/page/header.ts`（L18–L25, L230–L270, L365–L385, L570–L645, L850–L955：`indexIcon()` 解压、三态守护、惰性 `FetchHook`、`fetchEntrance()` 复用）
- `src/core/player.ts`（L148–L215, L340–L352, L435–L485：`blockModernLoadScript`、`playerSettings` 去重、`loadplayer` 并行加载）
- `src/core/comment.ts`（L15–L40：`Comment` 单例守卫）
- `src/core/url.ts`（L50–L145：`UrlCleaner` 快速短路与空闲期批量净化）
- `src/io/urls.ts`（L25–L40：`URLS.JQUERY` 指向 `s1.hdslb.com`）
- `src/utils/vdomtool.ts`（L19–L95：`createElement` 循环优化、`jquery.min.js` → `URLS.JQUERY` 重定向、`<script>` 超时清理）
- `src/utils/element.ts`（L12–L96：`addCss` `#id` 去重修复、`loadScript`/`loadStyle` `{ once: true }`）
- `src/utils/hook/node.ts`、`src/utils/hook/webpack.ts`、`src/utils/hook/xhr.ts`（`Map` 化、空规则短路、`isScriptBlockedByPatterns`）
- `src/html/av.html`（L1–L65：旧版视频页模板与脚本加载顺序）
- `src/json/index-icon.json`、`src/json/toview.json`（瘦身后静态数据资产）
