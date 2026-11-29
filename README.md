# Bilibili-Old-Ext (Chrome Manifest V3)

基于 `Bilibili-Old v10.13.17` 深度重构的纯原生现代 Chrome Manifest V3 浏览器扩展，聚焦**零冷启动注入延迟**、**无首屏闪烁（Zero-FOUC）**与**跨世界高效通信**，帮助恢复 Bilibili 旧版网页界面与旧版 HTML5 播放器。

## 核心架构特性

- **零冷启动延迟（Chrome 111+ 双世界 `document_start` 静态直注）**：在 `manifest.json` 中直接静态声明 `ISOLATED` 与 `MAIN` 两个运行世界的 `content_scripts`，彻底告别由 content script 唤醒休眠 Service Worker 再动态 `executeScript` 的注入延迟；并在外层及内部执行严格的 iframe 快速短路守卫。
- **0ms 同步配置快照 + 防闪烁屏障（Anti-FOUC）**：以 `chrome.storage.local` 作为跨 `*.bilibili.com` 子域的权威存储，配合同源 `localStorage` FNV-1a 校验镜像实现 `document_start` 0ms 同步初始化与首屏预隐藏；在 `Page.updateDom()` 替换文档后立即解除屏障，并配备 2000ms 超时安全阀与异常兜底。
- **纯原生跨世界桥接（零油猴兼容包袱）**：通过 `MessageChannel` Transferable `ArrayBuffer` 零拷贝通道与编译期互斥令牌 `_MUTEX_` 通信，本地播放器静态资源（`player/video.js`、`player/video.css`）0ms 同步解析 URL；彻底剔除 `eval`、油猴远程拉取与 `@jsc/*` 本地伪包。
- **无状态 Service Worker 与规则可靠性**：Service Worker 严格零内存持久状态，支持无碰撞 `declarativeNetRequest` 会话规则分配与标签页关闭自动回收；支持点击浏览器工具栏扩展图标直接唤出/切换页面内的设置面板（在非 B 站标签页自动聚焦或打开 B 站主页）。

## 目录结构

```text
├── public/                 # 静态拷贝至 dist/ 的清单、图标、本地化、播放器与规则文件
│   ├── manifest.json
│   ├── _locales/zh_CN/
│   ├── images/
│   ├── player/
│   └── rules/
├── scripts/
│   └── build.mjs           # esbuild 构建脚本（支持 production 与 --watch dev 模式）
├── src/
│   ├── extension/          # 原生 MV3 扩展平台层（background / content-isolated / bridge-main / anti-fouc 等）
│   ├── types/              # 全局编译常量与浏览器扩展类型声明
│   ├── core/               # 核心调度、用户配置、播放器引导、下载与设置 UI
│   ├── page/               # 各 B 站页面旧版重写逻辑与新版脚本防线
│   ├── io/                 # 接口请求与签名适配
│   ├── utils/              # DOM / Hook / VDOM / 格式化等通用工具
│   ├── html/ css/ svg/ json/
│   └── index.ts            # MAIN 世界主入口
├── package.json
└── tsconfig.json
```

## 快速安装（普通用户推荐）

1. 前往本仓库的 [Releases 页面](https://github.com/ShiKi847/bilibili-old-ext/releases) 下载最新版本的 **`bilibili-old-ext-v1.0.0.zip`** 并解压到一个固定文件夹（不要删除该文件夹）。
2. 打开 Chrome（`chrome://extensions/`）或 Microsoft Edge（`edge://extensions/`）。
3. 打开 **“开发者模式” / “开发人员模式”** 开关。
4. 点击 **“加载已解压的扩展程序” / “加载解压缩的扩展”**（或直接把解压后的文件夹拖入扩展管理页面），选择刚才解压出来的目录。
5. 访问任意 `https://www.bilibili.com` 页面即可生效；点击浏览器右上角扩展工具栏图标可随时呼出/收起设置面板。

## 开发者从源码构建

要求：**Node.js >= 18**、**Chrome / Chromium >= 111**。

```bash
# 1. 安装依赖
npm install

# 2. TypeScript 严格类型检查
npm run tsc

# 3. 生产构建（输出到 dist/）
npm run build

# 4. 开发监听模式（输出带 inline sourcemap 的未压缩产物）
npm run dev
```

构建完成后，在 Chrome / Edge 扩展管理页加载生成的 `dist/` 目录即可。

## License

[MIT](./LICENSE)
