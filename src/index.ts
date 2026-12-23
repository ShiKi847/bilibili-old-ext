import { BLOD } from './core/bilibili-old';
import { user } from './core/user';
import { localStorage } from "./core/storage";
import { Header } from './page/header';
import { PageSpace } from './page/space';
import { PageMedia } from './page/media';
import { PageHistory } from './page/history';
import { PageLive } from './page/live';
import { PageDynamic } from './page/dynamic';
import { PageIndex } from './page';
import { urlCleaner } from './core/url';
import { cdn } from './utils/cdn';
import { player } from './core/player';
import { PageAV } from './page/av';
import { PageBangumi } from './page/bangumi';
import { PageWatchlater } from './page/watchalter';
import { PageList } from './page/list';
import { PagePlaylist } from './page/playlist';
import { PagePlaylistDetail } from './page/playlist-detail';
import { PageRanking } from './page/ranking';
import { PageRead } from './page/read';
import { PageSearch } from './page/search';
import { Automate } from './core/automate';
import { toast } from './core/toast';
import { ReportObserver } from './core/report';
import { videoLimit } from './core/videolimit';
import { Comment } from './core/comment';
import { WebTRC } from './core/webrtc';
import { UI } from './core/ui';
import toview from './json/toview.json';
import { PageHttps, PageWild } from './page/wild';
import { PageAnime } from './page/channel/anime';
import { PageMovie } from './page/channel/movie';
import { PageTv } from './page/channel/tv';
import { PageDocumentary } from './page/channel/documentary';
import { loginExit } from './page/logout';
import { PageOnline } from './page/online';
import { deferScripts, releaseScripts } from './utils/hook/node';
import { webpackBlock, webpackUnblock } from './utils/hook/webpack';
import { releaseAntiFoucBarrier, shouldMaskRouteForRewrite } from './extension/anti-fouc';
import { onToggleUICommand } from './extension/bridge-main';
import { shouldRunInCurrentFrame } from './extension/protocol';

const frameAllowed = shouldRunInCurrentFrame();

// 提前拦截并捕获首屏状态 __INITIAL_STATE__ 与 __playinfo__
// 1. 无论是首屏同步还是异步注入，都能完整捕获到原始数据，避免多标签并发时因时序丢失首屏状态
// 2. 默认透传原始值，避免破坏其他页面（如专栏、番剧、未开启重写的页面）或导致新版脚本在重写前提前触发异常分支
let initialVideoState: any = (window as any).__INITIAL_STATE__;
let currentInitialState: any = initialVideoState;
let initialStateLocked = false;

let initialPlayInfo: any = (window as any).__playinfo__;
let currentPlayInfo: any = initialPlayInfo;
let playInfoLocked = false;

export function getInitialVideoState() {
    if (initialVideoState?.videoData?.cid && Array.isArray(initialVideoState.videoData.pages) && initialVideoState.videoData.pages.length > 0) {
        return initialVideoState;
    }
    try {
        const appEl = document.getElementById('app') || document.getElementById('video-page-app');
        const storeState = (appEl as any)?.__vue__?.$store?.state;
        if (storeState && (storeState.videoData?.aid || storeState.aid)) {
            const hasFullVideoData = Boolean(
                storeState.videoData?.cid &&
                Array.isArray(storeState.videoData.pages) &&
                storeState.videoData.pages.length > 0
            );
            initialVideoState = {
                ...storeState,
                aid: storeState.aid || storeState.videoData?.aid,
                bvid: storeState.bvid || storeState.videoData?.bvid,
                cid: storeState.cid || storeState.videoData?.cid,
                videoData: hasFullVideoData ? { ...storeState.videoData } : undefined,
                upData: storeState.upData ? { ...storeState.upData } : undefined,
                tags: Array.isArray(storeState.tags) ? [...storeState.tags] : undefined,
                related: Array.isArray(storeState.related) ? [...storeState.related] : undefined,
            };
            return initialVideoState;
        }
    } catch (e) { }
    return initialVideoState;
}

export function getInitialPlayInfo() {
    return initialPlayInfo;
}

export function lockInitialState() {
    initialStateLocked = true;
    playInfoLocked = true;
}

if (frameAllowed) {
    if (!('originAgentCluster' in window && (window as any).originAgentCluster)) {
        try {
            document.domain = 'bilibili.com';
        } catch (e) { }
    }

    // 提前暂缓新版视频页/播单页/历史记录页/搜索页脚本与 webpackJsonp，防止配置未就绪期间新版脚本抢先加载并在 updateDom 后覆写旧版 DOM 或触发跳转
    const isInitialVideoPage = /(\/s)?\/video\/[AaBb][Vv]/.test(location.href);
    const isInitialListPage = /\/list\/(ml)?\d/.test(location.href) && !/watchlater/.test(location.href);
    const isInitialHistoryPage = /(?:\/account)?\/history(?:\/|\?|#|$)/.test(location.href);
    const isInitialSearchPage = location.hostname === 'search.bilibili.com';
    if (isInitialVideoPage || isInitialListPage || isInitialHistoryPage || isInitialSearchPage) {
        const earlyModernPatterns = isInitialListPage
            ? [/\/bfs\/static\/jinkela\/video\//, /\/bfs\/static\/jinkela\/playlist\//]
            : isInitialHistoryPage
                ? [
                    /\/bfs\/static\/shanks\/history-record\//,
                    /\/bfs\/static\/history-record\/(?:vendor|app)_(?!8186959b)/,
                    /\/bfs\/seed\/laputa-(?:entry-)?header\//,
                    /\/bfs\/seed\/laputa-footer\//,
                    /\/bfs\/seed\/jinkela\/short\/b-mirror\//,
                ]
                : isInitialSearchPage
                    ? [
                        /\/bfs\/static\/shanks\/laputa-search\//,
                        /\/bfs\/seed\/laputa-(?:entry-)?header\//,
                        /\/bfs\/seed\/laputa-footer\//,
                        /\/bfs\/seed\/jinkela\/short\/b-mirror\//,
                    ]
                    : [/\/bfs\/static\/jinkela\/video\//];
        webpackBlock(earlyModernPatterns);
        deferScripts(earlyModernPatterns);
    }

    try {
        Object.defineProperty(window, '__INITIAL_STATE__', {
            configurable: true,
            get: () => initialStateLocked ? undefined : currentInitialState,
            set: (v: any) => {
                currentInitialState = v;
                if (v && typeof v === 'object') {
                    if (v.videoData || v.aid || v.bvid || !initialVideoState) {
                        initialVideoState = v;
                    }
                }
            }
        });
    } catch (e) { }

    try {
        Object.defineProperty(window, '__playinfo__', {
            configurable: true,
            get: () => playInfoLocked ? undefined : currentPlayInfo,
            set: (v: any) => {
                currentPlayInfo = v;
                if (v) initialPlayInfo = v;
            }
        });
    } catch (e) { }

    let pendingToggleUI = false;
    onToggleUICommand(() => {
        if (BLOD.ui && document.body) {
            BLOD.ui.toggle();
        } else {
            pendingToggleUI = true;
        }
    });

    BLOD.version = __EXT_VERSION__;

    // 获取用户数据后初始化（若本地镜像命中，此处为 0ms 同步执行）
    user.addCallback(status => {
        try {
            toast.update(status.toast);
            // 注意：不传入 BLOD.version（1.0.0），保持 cdn.ts 访问默认分支以加载弹幕保护与备份页面
            cdn.update(status.cdn);
            Comment.commentJumpUrlTitle = status.commentJumpUrlTitle;
            Comment.resolvePictures = status.commentPicture;
            let earlyGateKept = false;
            if (BLOD.path[2] !== 'm.bilibili.com') {
                let listHandled = false;
                if (BLOD.path[2] == 'www.bilibili.com' && /^\/(?:zh-[a-z]+\/?)?(?:index\.[^/]*)?$/i.test(location.pathname)) {
                    if (document.referrer.includes('blackboard/bnj2019.html')) {
                        // 拜年祭2019
                        new PageWild('/src/html/bnj2019.html', 'https://www.bilibili.com/blackboard/bnj2019.html');
                    } else {
                        status.index && new PageIndex();
                    }
                }
                // 统一重写为旧版AV页 + 播单数据注入，替代原先的播单模拟方案
                if (status.playlist && /\/list\/(ml)?\d/.test(location.href) && !/watchlater/.test(location.href)) {
                    listHandled = true;
                    earlyGateKept = true;
                    player.loadEmbedPlayer();
                    new PageList();
                }
                if (!listHandled && status.av && /(\/s)?\/video\/[AaBb][Vv]/.test(location.href)) {
                    // SEO重定向
                    BLOD.path[3] === "s" && urlCleaner.updateLocation(location.href.replace("s/video", "video"));
                    earlyGateKept = true;
                    player.loadEmbedPlayer();
                    new PageAV();
                }
                if (status.player && (/\/festival\//.test(location.href) || (/player\./.test(location.href) || /webplayer\/embed/.test(location.href) && !location.href.includes("ancient")))) {
                    player.loadConnectPlayer();
                }
                if (status.bangumi && /\/bangumi\/play\/(ss|ep)/.test(location.href)) {
                    player.loadEmbedPlayer();
                    new PageBangumi();
                }
                if (status.watchlater && /\/watchlater/.test(location.href)) {
                    player.loadEmbedPlayer();
                    new PageWatchlater();
                }
                if (status.history && /(?:\/account)?\/history(?:\/|\?|#|$)/.test(location.href)) {
                    earlyGateKept = true;
                    new PageHistory();
                }
                // 旧版 /playlist/video/pl 仍走原有播单逻辑
                if (!listHandled && /\/playlist\/video\/pl/.test(location.href)) {
                    player.loadEmbedPlayer();
                    new PagePlaylist();
                }
                if (/\/playlist\/detail\/pl/.test(location.href)) {
                    new PagePlaylistDetail();
                }
                if (status.ranking && /\/v\/popular\//.test(location.href)) {
                    new PageRanking();
                }
                if (status.read && /\/read\/[Cc][Vv]/.test(location.href)) {
                    new PageRead();
                }
                if (status.search && BLOD.path[2] == "search.bilibili.com") {
                    earlyGateKept = true;
                    new PageSearch();
                }
                if (/\/moe\/2018\/jp\/home/.test(location.href)) {
                    Reflect.set(window, 'getPlayList', () => { return { code: 0, data: toview }; });
                }
                if (
                    /\/html\/danmubisai.html/.test(location.href)
                    || /\/html\/cele.html/.test(location.href)
                ) {
                    new PageHttps();
                }
                if (/\/online(?:\.html)?$/.test(location.pathname)) {
                    new PageOnline();
                }
                if (status.channel) {
                    if (/\/(anime|guochuang)\/?$/.test(location.pathname)) {
                        new PageAnime();
                    }
                    if (/\/movie\/?$/.test(location.pathname)) {
                        new PageMovie();
                    }
                    if (/\/tv\/?$/.test(location.pathname)) {
                        new PageTv();
                    }
                    if (/\/documentary\/?$/.test(location.pathname)) {
                        new PageDocumentary();
                    }
                }
            }
            if (!earlyGateKept) {
                webpackUnblock();
                releaseScripts();
            }
            if (!shouldMaskRouteForRewrite(status)) {
                releaseAntiFoucBarrier();
            }
            player.nanoPermit();
            new Automate();
            status.disableReport && new ReportObserver();
            status.videoLimit.status && videoLimit.enable();
            status.dynamicBanner && (Header.dynamicBanner = true);
            status.header && new Header();
            status.comment && new Comment();
            status.webRTC || WebTRC.disable();
            status.album && /t.bilibili.com\/\d+/.test(location.href) && PageSpace.album();
            status.development && Reflect.defineProperty(window, 'BLOD', {
                value: BLOD,
                configurable: true,
            });
            if (window.top === window.self) {
                BLOD.ui = new UI();
                if (pendingToggleUI) {
                    pendingToggleUI = false;
                    if (document.body) {
                        BLOD.ui.toggle();
                    } else {
                        window.addEventListener('DOMContentLoaded', () => BLOD.ui?.toggle(), { once: true });
                    }
                }
            }
        } catch (err) {
            releaseAntiFoucBarrier();
            throw err;
        }
    });

    // 无需用户数据或者自行获取用户数据的组件初始化
    try {
        // 禁止bpx-player自动播放
        const bpx_player_profile = localStorage.getItem("bpx_player_profile") || { media: { autoplay: false } };
        bpx_player_profile.media.autoplay = false;
        localStorage.setItem("bpx_player_profile", bpx_player_profile);
    } catch (e) { }
    BLOD.path[2] == "message.bilibili.com" && Header.message();
    Header.videoOffset();
    PageSearch.suggest();
    /space\.bilibili\.com/.test(location.href) && new PageSpace();
    /bangumi\/media\/md/.test(location.href) && new PageMedia();
    BLOD.path[2] == "live.bilibili.com" && new PageLive();
    BLOD.path[2] == "t.bilibili.com" && /^\/(\?|#|$)/.test(location.pathname) && new PageDynamic();
    location.href.includes('passport.bilibili.com/login?act=exit') && loginExit();
}
