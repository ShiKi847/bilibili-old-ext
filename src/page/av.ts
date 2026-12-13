import { BLOD } from "../core/bilibili-old";
import { Comment } from "../core/comment";
import { switchVideo } from "../core/observer";
import { player } from "../core/player";
import { sessionStorage } from "../core/storage";
import { toast } from "../core/toast";
import { Like } from "../core/ui/like";
import { urlCleaner } from "../core/url";
import { user } from "../core/user";
import { videoInfo } from "../core/video-info";
import cssUplist from '../css/uplist.css';
import html from '../html/av.html';
import { IStaf } from "../io/api";
import { apiArticleCards } from "../io/api-article-cards";
import { apiBiliplusView } from "../io/api-biliplus-view";
import { apiViewDetail, ApiViewDetail } from "../io/api-view-detail";
import menuConfig from '../json/sort.txt';
import toview from '../json/toview.json';
import { AV } from "../utils/av";
import { addCss } from "../utils/element";
import { objUrl, urlObj } from "../utils/format/url";
import { propertyHook } from "../utils/hook/method";
import { jsonpHook } from "../utils/hook/node";
import { webpackHook } from "../utils/hook/webpack";
import { xhrHook } from "../utils/hook/xhr";
import { poll } from "../utils/poll";
import { Scrollbar } from "../utils/scrollbar";
import { PageBangumi } from "./bangumi";
import { getInitialVideoState, lockInitialState } from "../index";
import { Header } from "./header";
import { Page } from "./page";

const modernVideoScriptPatterns = [
    /\/bfs\/static\/jinkela\/video\//,
    /\/bfs\/static\/player\/main\//,
    /\/bfs\/seed\/jinkela\/short\/player\//,
    /\/bfs\/seed\/jinkela\/short\/b-mirror\//,
];

export class PageAV extends Page {

    /** 原始首屏状态备份 */
    protected rawInitialState: any;

    /** 预请求的详情数据 Promise */
    protected detailPromise?: Promise<any>;

    /** 销毁标记，当前已不是av页，部分回调禁止生效 */
    protected destroy = false;

    /** 标题同步代数，防止切视频或跳转番剧后旧定时器回写过期标题 */
    protected titleSyncToken = 0;

    /** 合作UP主模式 */
    protected _isStaffMode = false;

    /** 同步合集面板UI（切P重载播放器后需重新应用） */
    protected updatePlaylistUI?: () => void;

    protected like!: Like;

    protected webpackJsonp = true;

    protected keepInitialState = true;

    protected neutralizeScriptPatterns: readonly RegExp[] = modernVideoScriptPatterns;

    /** 是否在视频详情加载时挂载合集播单（PageList 由列表逻辑接管，置 false） */
    protected enableUgcSection = true;

    /** 详情关联动态 hook 注销器（防止切视频重复注册泄漏） */
    protected removeStatHook?: () => void;
    protected removePlaytagHook?: () => void;

    protected get aid() {
        return BLOD.aid;
    }

    protected set aid(v) {
        BLOD.aid = v;
    }

    constructor(autoInit = true) {
        super(html);
        if (autoInit) {
            this.initBaseState();
            this.resolveInitialAid();
            this.prefetchDetail();
            this.setupAvHooks();
            this.activityHook();
            this.updateDom();
            // 确保新版脚本若在切页前把地址栏改回 BV 号，在旧版脚本读取路由前还原为 av 号
            urlCleaner.location();
        }
    }

    /** 捕获首屏状态并锁死 __INITIAL_STATE__ */
    protected initBaseState() {
        this.rawInitialState = getInitialVideoState() || (window as any).__INITIAL_STATE__;
        lockInitialState();
        propertyHook(window, '__INITIAL_STATE__', undefined);
    }

    /** 从 URL 或首屏状态提取初始 aid */
    protected resolveInitialAid() {
        if (!this.aid) {
            location.href.replace(/av\d+/i, d => this.aid = <any>d.slice(2));
            if (!this.aid) {
                const bv = location.pathname.match(/\/(BV[\w]+)/i);
                if (bv) {
                    this.aid = Number(AV.fromBV(bv[1]));
                }
            }
            if (!this.aid && this.rawInitialState?.aid) {
                this.aid = Number(this.rawInitialState.aid);
            }
        }
    }

    /** 首屏状态缺失完整分P信息时提前并发预请求 view/detail */
    protected prefetchDetail() {
        if (this.aid && (!this.rawInitialState || !this.rawInitialState.videoData?.cid || !Array.isArray(this.rawInitialState.videoData?.pages) || !this.rawInitialState.videoData.pages.length)) {
            this.detailPromise = apiViewDetail(Number(this.aid));
        }
    }

    /** 注册旧版视频页通用 Hook 与组件 */
    protected setupAvHooks() {
        new Comment();
        this.like = new Like();
        propertyHook(window, '__playinfo__', undefined);
        location.href.includes("/s/video") && urlCleaner.updateLocation(location.href.replace("s/video", "video"));
        this.enLike();
        this.aidLostCheck();
        this.favCode();
        this.tagTopic();
        this.menuConfig();
        this.ancientHeader();
        this.hyperLink();
        this.embedPlayer();
        this.elecShow();
        this.biliUIcomponents();
        this.crumbFirstLink();
        this.exp();
        Header.primaryMenu();
        Header.banner();
    }

    /**
     * 暴露UI组件
     * 717 -> video.b1b7706abd590dd295794f540f7669a5d8d978b3.js
     * .onCoinSuccess(n)   页面变为已投币n枚的状态
     * .onFollow()         变为已关注状态
     * .favSubmit(bool)    设置收藏状态，参数bool: true -> “已收藏”状态 false -> 未收藏状态
     */
    protected biliUIcomponents() {
        webpackHook(717, 274, (code: string) => code
            .replace("this.getAdData()", "this.getAdData")
            .replace('ut.MenuConfig[e].name', 'ut.MenuConfig[e].name,url:ut.MenuConfig[e].url,subUrl: ut.MenuConfig[e].sub[a].url')
            .replace('t.pages.length>1&&t.setP(1)', 't.pages.length>1&&t.setP(Number(t.$route.query.p||1))')
            .replace('asyncData:function(t,e){var i=t.dispatch,a=(t.state,t.commit);', 'asyncData:function(t,e){if(t&&t.store)return{then:function(t){return t(),{catch:function(){}}}};var i=t.dispatch,a=(t.state,t.commit);')
        );
        webpackHook(717, 277, (code: string) => code
            .replace('watch:{p:function(t){', 'watch:{pages:function(){this.pages.forEach(function(t,e){return t.index=e}),this.col=this.calcCol(),this.needSpread?this.showingPages=this.calcShowingPageByP(this.p):this.showingPages=this.pages},$route:function(){this.setP(Number(this.$route.query.p||this.oldRoute()||1))},p:function(t){')
            .replace('p:function(){return Number(this.$route.query.p||this.oldRoute()||1)}', 'p:function(){return Number(this.$store.state.p||this.$route.query.p||this.oldRoute()||1)}')
            .replace('this.calcWidth(this.pages[this.p-1])', 'this.calcWidth(this.pages[this.p-1]||this.pages[0]||{index:0,part:""})')
            .replace('changeVideo:function(t){', 'changeVideo:function(t){if(this._isDestroyed||!this.pages||!this.pages[t])return;')
            .replace('window.GrayManager&&window.GrayManager.reload(e)', '(window.player&&window.player.directiveDispatcher&&window.player.getPlaylist&&window.player.getPlaylist()?window.player.directiveDispatcher({_id:1,_origin:"webpage",_directive:232004,data:{aid:Number(this.pages[t].aid||this.aid),cid:Number(this.pages[t].cid)}}):window.GrayManager&&window.GrayManager.reload(e))')
        );
    }

    /** 修复分区列表 */
    protected crumbFirstLink() {
        webpackHook(717, 271, (code: string) => code
            .replace(/breadCrumbFirstLink:[\S\s]+?breadCrumbSecondName:/, 'breadCrumbFirstLink:function() {return this.breadcrumb.url},breadCrumbSecondName:')
            .replace(/breadCrumbSecondLink:[\S\s]+?coined:/, 'breadCrumbSecondLink:function() {return this.breadcrumb.subUrl},coined:')
        );
    }

    /**
     * 修复：收藏视频时，在“添加到收藏夹”弹窗中，如果将视频从收藏夹A删除，并同时添加到收藏夹B，点击确定后窗口不消失的问题
     * @example
     * // 报错原因示意：
     * jQuery.when(deferredA,deferredB).done((resultA,resultB) => {
     *      let codeA = resultA[0].code; // Cannot read property 'code' of undefined
     *      let codeA = resultA.code;    // 本应该写成这样
     * })
     */
    protected favCode() {
        webpackHook(717, 251, (code: string) => code.replace("e[0].code", "e.code").replace("i[0].code", "i.code"));
    }

    /** 修复：视频标签链接（tag -> topic） */
    protected tagTopic() {
        webpackHook(717, 660, code => code.replace('tag/"+t.info.tag_id+"/?pagetype=videopage', 'topic/"+t.info.tag_id+"/?pagetype=videopage'));
    }

    /** 修复：视频分区 */
    protected menuConfig() {
        webpackHook(717, 100, code => code.replace(/MenuConfig[\S\s]+?LiveMenuConfig/, `MenuConfig=${menuConfig},e.LiveMenuConfig`));
    }

    /** 移除上古顶栏 */
    protected ancientHeader() {
        webpackHook(717, 609, () => `()=>{}`);
    }

    /** 修复：超链接跳转 */
    protected hyperLink() {
        webpackHook(717, 2, code => code.replace("av$1</a>')", `av$1</a>').replace(/(?!<a[^>]*>)cv([0-9]+)(?![^<]*<\\/a>)/ig, '<a href="//www.bilibili.com/read/cv$1/" target="_blank" data-view="$1">cv$1</a>').replace(/(?!<a[^>]*>)(bv1)(\\w{9})(?![^<]*<\\/a>)/ig, '<a href="//www.bilibili.com/video/bv1$2/" target="_blank">$1$2</a>')`).replace("http://acg.tv/sm", "https://www.nicovideo.jp/watch/sm"));
    }

    /**
     * 添加：播放器启动代码
     * 无`__INITIAL_STATE__`启动
     */
    protected embedPlayer() {
        webpackHook(717, 286, code => code.replace('e("setVideoData",t)', `e("setVideoData",t);$("#bofqi").attr("id","__bofqi").html('<div class="bili-wrapper" id="bofqi"><div id="player_placeholder"></div></div>');try{if(typeof t.embedPlayer==='string'){new Function('EmbedPlayer',t.embedPlayer)(window.EmbedPlayer)}else if(window.EmbedPlayer){window.EmbedPlayer('player','','aid='+(t.aid||'')+'&cid='+(t.cid||(t.pages&&t.pages[0]&&t.pages[0].cid)||''))}}catch(e){console.error(e)}`));
    }

    /** 跳过充电鸣谢 */
    protected elecShow() {
        if (user.userStatus!.elecShow) {
            jsonpHook("api.bilibili.com/x/web-interface/elec/show", undefined, res => {
                try {
                    res.data.av_list = [];
                } catch { }
                return res;
            }, false)
        } else {
            jsonpHook.async("api.bilibili.com/x/web-interface/elec/show", undefined, async () => { return { code: -404 } }, false)
        }
    }

    /** 构建 Detail 响应结构 */
    protected buildDetailFromState(state: any) {
        const view = { ...state.videoData };
        if (!view.pages || !view.pages.length) {
            view.pages = [{ cid: view.cid || state.cid, page: 1, from: 'vupload', part: view.title, duration: view.duration || 0 }];
        }
        if (view.stat) {
            view.stat = { ...view.stat };
        }
        const upData = state.upData ? { ...state.upData } : (view.owner ? { mid: view.owner.mid, name: view.owner.name, face: view.owner.face } : {});
        upData.vip = upData.vip || { vipStatus: 0, vipType: 0 };
        upData.official_verify = upData.official_verify || { type: -1, desc: '' };
        upData.pendant = upData.pendant || { image: '' };
        upData.nameplate = upData.nameplate || { image: '' };
        upData.level_info = upData.level_info || { current_level: 0 };
        upData.fans = upData.fans || 0;
        upData.archiveCount = upData.archiveCount || 0;
        upData.sign = upData.sign || '';
        return {
            code: 0,
            message: "0",
            ttl: 1,
            data: {
                View: view,
                Card: {
                    card: upData,
                    archive_count: upData.archiveCount || (state.upData && state.upData.archiveCount) || 0
                },
                Tags: (state.tags || []).map((t: any) => typeof t === 'string' ? { tag_name: t } : t),
                Related: state.related || [],
                Reply: { page: {}, replies: [] }
            }
        };
    }

    /** 同步视频页标签标题，并在挂载后做一次兜底校正（兼容后台标签页与延迟注入时序） */
    protected syncDocumentTitle(rawTitle?: string) {
        if (this.destroy) return;
        const cleanTitle = typeof rawTitle === 'string' ? rawTitle.trim() : '';
        if (!cleanTitle) return;
        const fullTitle = `${cleanTitle}_哔哩哔哩 (゜-゜)つロ 干杯~-bilibili`;
        const token = ++this.titleSyncToken;
        document.title = fullTitle;
        const ensureTitle = () => {
            if (this.destroy || token !== this.titleSyncToken) return;
            const cur = document.title.trim();
            if (!cur || cur === '哔哩哔哩 (゜-゜)つロ 干杯~-bilibili' || cur.includes('视频去哪了呢')) {
                document.title = fullTitle;
            }
            const vue = document.querySelector<any>('#app')?.__vue__;
            if (vue && vue.videoData?.title && typeof vue.$meta === 'function' && document.querySelectorAll('[data-vue-meta]').length === 0) {
                try {
                    vue.$meta().refresh();
                } catch (e) { }
                if (!document.title.trim()) {
                    document.title = fullTitle;
                }
            }
        };
        setTimeout(ensureTitle, 200);
        setTimeout(ensureTitle, 1000);
    }

    /** 处理视频详情数据（注册 stat、staff、合集、推荐相关 hook） */
    protected handleDetailData(res: any) {
        if (res && res.data) {
            if (res.data.View) {
                this.syncDocumentTitle(res.data.View.title);
                const stat = res.data.View.stat ? { ...res.data.View.stat } : {};
                this.removeStatHook?.();
                this.removeStatHook = xhrHook.async('/x/web-interface/archive/stat?', undefined, async () => {
                    // 原接口被429/404，使用本处数据替代（需浅拷贝 stat，避免旧版 loadVideoData 将原对象字段原地覆写为 "--"）
                    const response = `{ "code": 0, "message": "0", "ttl": 1, "data": ${JSON.stringify(stat)} }`;
                    return { response, responseText: response, responseType: 'json' };
                });
                Promise.resolve().then(() => {
                    user.userStatus!.staff && res.data.View.staff && this.staff(res.data.View.staff);
                });
                if (this.enableUgcSection && user.userStatus!.ugcSection && res.data.View.ugc_season) {
                    this.ugcSection(res.data.View.ugc_season, res.data.View.owner);
                }
                // 记录视频数据
                videoInfo.aidDatail(res.data.View);
            }
            if (res.data.Related) {
                const related = res.data.Related;
                let cachedResponse: string | undefined;
                this.removePlaytagHook?.();
                this.removePlaytagHook = xhrHook.async('comment.bilibili.com/playtag', undefined, async () => {
                    // 推荐视频接口404（按需序列化并缓存）
                    if (cachedResponse === undefined) {
                        cachedResponse = JSON.stringify(related.map((d: any) =>
                            [d.pic, d.aid, d.title, d.stat ? d.stat.view : '', d.stat ? d.stat.danmaku : '', , d.stat ? d.stat.favorite : '']
                        ));
                    }
                    return { response: cachedResponse, responseText: cachedResponse, responseType: 'json' };
                }, false);
            }
        }
    }

    /** 检查页面是否失效及bangumi跳转，拦截 view/detail jsonp 请求 */
    protected aidLostCheck() {
        jsonpHook.async("api.bilibili.com/x/web-interface/view/detail", undefined, async (r: string) => {
            const obj = urlObj(r);
            if (obj?.aid) {
                this.aid = <number>obj.aid;
            }
            const matchAid = (st: any) => {
                if (!st || !st.videoData || !st.videoData.cid || !Array.isArray(st.videoData.pages) || !st.videoData.pages.length) return false;
                if (st.aid == this.aid || st.videoData?.aid == this.aid) return true;
                if (this.aid && (String(st.aid) === String(this.aid) || String(st.videoData?.aid) === String(this.aid))) return true;
                return false;
            };
            if (!this.rawInitialState || !matchAid(this.rawInitialState)) {
                const st = getInitialVideoState();
                if (matchAid(st)) {
                    this.rawInitialState = st;
                }
            }
            // 优先从首屏状态构造，无网络延迟且避免被风控拦截
            if (this.rawInitialState && matchAid(this.rawInitialState)) {
                const detail = this.buildDetailFromState(this.rawInitialState);
                this.handleDetailData(detail);
                return detail;
            }
            // 否则尝试通过 apiViewDetail 获取（优先复用构造函数中的预请求）
            try {
                const pending = this.detailPromise;
                this.detailPromise = undefined;
                const data = await (pending || apiViewDetail(this.aid));
                const detail = { code: 0, message: "0", ttl: 1, data };
                this.handleDetailData(detail);
                return detail;
            } catch (e) {
                // 降级兜底：通过其他接口获取失效视频或番剧重定向
                return this.getVideoInfo();
            }
        }, false);
    }

    /** 修复活动卡片接口 */
    protected activityHook() {
        xhrHook.async('www.bilibili.com/activity/subject/', undefined, async args => {
            const m = args[1].match(/activity\/subject\/(\d+)\?aid=(\d+)/);
            if (m && m[1] && m[2]) {
                const url = `https://api.bilibili.com/x/activity/subject/info?sid=${m[1]}&aid=${m[2]}`;
                const res = await fetch(url, { credentials: 'include' });
                const json = await res.json();
                if (json?.data) {
                    // 新版接口返回数字时间戳，旧版页面需要字符串日期格式（如 "2015-08-28 15:59:59"）
                    const toStr = (ts: number) => new Date((ts + 8 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
                    if (typeof json.data.letime === 'number') json.data.letime = toStr(json.data.letime);
                    if (typeof json.data.lstime === 'number') json.data.lstime = toStr(json.data.lstime);
                }
                const response = JSON.stringify(json);
                return { response, responseText: response, responseType: 'json' };
            }
            throw new Error('activity subject 未找到');
        }, false);
    }

    /** 通过其他接口获取aid数据 */
    protected async getVideoInfo() {
        const msg = toast.list(`av${this.aid}可能无效，尝试其他接口 >>>`);
        try {
            const card = await apiArticleCards({ av: this.aid });
            if (card[`av${this.aid}`]) {
                if (card[`av${this.aid}`].redirect_url) {
                    msg.push(`> bangumi重定向：${card[`av${this.aid}`].redirect_url}`);
                    msg.type = 'warning';
                    setTimeout(() => {
                        urlCleaner.updateLocation(card[`av${this.aid}`].redirect_url!);
                        new PageBangumi(); // 跳转Bangumi
                        BLOD.flushToast();
                        this.destroy = true;
                        msg.delay = 4;
                    }, 100);
                    return new ApiViewDetail(); // 必须先返回，否则超时跳转404
                }
            }
            const view = await new apiBiliplusView(this.aid).toDetail();
            if (view?.data.View.season) {
                msg.push(`> bangumi重定向：${(<any>view).data.View.season.ogv_play_url}`);
                msg.type = 'warning';
                view.data.View.season = undefined;
                setTimeout(() => {
                    urlCleaner.updateLocation(card[`av${this.aid}`].redirect_url!);
                    new PageBangumi(); // 跳转Bangumi
                    BLOD.flushToast();
                    this.destroy = true;
                    msg.delay = 4;
                }, 100);
                return new ApiViewDetail();
            }
            setTimeout(() => {
                videoInfo.aidDatail(view.data.View); // 记录视频数据
                this.syncDocumentTitle(view.data.View?.title);
                msg.push('> 获取缓存数据成功！但这可能是个失效视频！');
                msg.type = 'success';
                msg.delay = 4;
            }, 100);
            return view;
        } catch (e) {
            msg.push('> 获取数据出错！', <any>e);
            msg.type = 'error';
            msg.delay = 4;
            throw e;
        }
    }

    /** 合作UP主卡片 */
    protected staff(staff: IStaf[]) {
        const upinfo = document.querySelector<HTMLDivElement>('#v_upinfo');
        if (!upinfo) return;
        this._isStaffMode = true;
        upinfo.style.display = 'none';
        let container = document.querySelector<HTMLElement>('#v_upinfo_staff');
        if (!container) {
            container = document.createElement('div');
            container.id = 'v_upinfo_staff';
            container.className = 'up-info-m report-wrap-module report-scroll-module';
            upinfo.parentNode?.insertBefore(container, upinfo.nextSibling);
            addCss(cssUplist, "up-list");
        }

        let fl = '<span class="title">UP主列表</span><div class="up-card-box">';
        fl = staff.reduce((s, d) => {
            s = s + `<div class="up-card">
                <a href="//space.bilibili.com/${d.mid}" data-usercard-mid="${d.mid}" target="_blank" class="avatar">
                <img src="${d.face}@48w_48h.webp" /><!---->
                <span class="info-tag">${d.title}</span><!----></a>
                <div class="avatar">
                <a href="//space.bilibili.com/${d.mid}" data-usercard-mid="${d.mid}" target="_blank" class="${(d.vip && d.vip.status) ? 'name-text is-vip' : 'name-text'}">${d.name}</a>
                </div></div>`
            return s;
        }, fl) + `</div>`;
        container.innerHTML = fl;
        container.style.display = '';
        const box = container.querySelector<HTMLElement>('.up-card-box');
        box && new Scrollbar(box, true, false);
    }

    /** 合作UP切单UP */
    protected restoreSingleUp(up: any) {
        this._isStaffMode = false;
        const upinfo = document.querySelector<HTMLDivElement>('#v_upinfo');
        const staffContainer = document.querySelector<HTMLElement>('#v_upinfo_staff');
        if (staffContainer) {
            staffContainer.style.display = 'none';
        }
        if (upinfo) {
            upinfo.style.display = '';
        }
    }

    /** 合集（使用播单模拟） */
    protected ugcSection(season: Record<string, any>, owner: any) {
        sessionStorage.setItem("player_last_filter_tab_info", 3);
        (<any>toview).name = season.title;
        (<any>toview).owner = owner;
        toview.cover = season.cover;
        toview.count = season.ep_count;
        toview.id = season.id;
        toview.description = season.intro;
        toview.mid = season.mid;
        toview.type = season.season_type;
        toview.state = season.sign_state;
        toview.stat.favorite = season.stat.fav;
        toview.stat.reply = season.stat.reply;
        toview.stat.share = season.stat.share;
        toview.stat.view = season.stat.view;
        toview.pid = season.id || 1;
        toview.list = season.sections.reduce((s: any[], d: any) => {
            d.episodes.forEach((d: any) => {
                // 使用顶层 pages 字段拿完整多P列表，回退到 [d.page]
                // 这样播单里的多P视频才能正确展开所有分P，手动切P时合集上下文不会丢失
                const pages = (Array.isArray(d.pages) && d.pages.length > 0)
                    ? d.pages
                    : [d.page];
                s.push({
                    aid: d.aid,
                    attribute: d.attribute,
                    cid: d.cid,
                    copyright: d.arc.copyright,
                    ctime: d.arc.ctime,
                    desc: d.arc.desc,
                    dimension: d.arc.dimension,
                    duration: d.arc.duration,
                    dynamic: d.arc.dynamic,
                    owner,
                    pages,
                    pic: d.arc.pic,
                    pubdate: d.arc.pubdate,
                    rights: d.arc.rights,
                    stat: d.arc.stat,
                    state: d.arc.state,
                    tid: d.arc.type_id,
                    title: d.title,
                    tname: '',
                    videos: pages.length,
                })
            });
            return s;
        }, []);
        videoInfo.toview(toview);
        player.addModifyArgument(args => {
            if (this.destroy) return;
            sessionStorage.setItem("player_last_filter_tab_info", 3);
            const obj = urlObj(`?${args[2]}`);
            obj.playlist = encodeURIComponent(JSON.stringify({ code: 0, data: toview, message: "0", ttl: 1 }));
            args[2] = objUrl('', obj);
        });
        Reflect.defineProperty(window, 'callAppointPart', {
            configurable: true,
            get: () => this.callAppointPart,
            set: () => true
        });
        // 修正播单列表高度与合集标题样式，保留顶部自带的分P列表并与右侧合集面板联动
        addCss('.bilibili-player .bilibili-player-auxiliary-area .bilibili-player-playlist .bilibili-player-playlist-playlist {height: calc(100% - 73px);}.bilibili-player-playlist-nav-ownername{display: none;}.bilibili-player-playlist-nav-title{white-space: nowrap;}');
        this.updatePlaylistUI = () => {
            if (this.destroy) return;
            poll(() => {
                const node = document.querySelector<HTMLElement>('.bilibili-player-filter-btn-playlist span');
                return node && node.textContent !== '合集' ? node : null;
            }, node => {
                if (this.destroy) return;
                node.textContent = '合集';
            });
            poll(() => {
                const node = document.querySelector<HTMLElement>('.bilibili-player-playlist-nav-title');
                return node && !node.dataset.seasonBound ? node : null;
            }, node => {
                if (this.destroy) return;
                node.dataset.seasonBound = '1';
                node.title = season.title || '';
                node.addEventListener('click', e => {
                    e.stopImmediatePropagation();
                    e.preventDefault();
                    if (season.mid && season.id) {
                        window.open(`//space.bilibili.com/${season.mid}/lists/${season.id}?type=season`);
                    }
                }, true);
            });
        };
        this.updatePlaylistUI();
        switchVideo(() => this.updatePlaylistUI?.());
    }

    /** 更新切集/切P后的地址栏（子类 PageList 可覆写为列表 URL） */
    protected updatePartUrl(aid: number, targetP: number, sameAid: boolean) {
        const pParam = targetP > 1 ? `/?p=${targetP}` : '';
        const targetUrl = `/video/av${aid}${pParam}`;
        if (sameAid) {
            const curUrl = location.pathname + location.search;
            if (targetP === 1 && curUrl === `/video/av${aid}/?p=1`) {
                history.replaceState(history.state, '', targetUrl);
            } else if (curUrl !== targetUrl && curUrl !== `/video/av${aid}/${pParam ? `?p=${targetP}` : ''}`) {
                history.pushState(history.state, '', targetUrl);
            }
        } else {
            history.pushState(history.state, '', targetUrl);
        }
    }

    /** hook合集/播单切p回调 */
    protected callAppointPart = (p: number, state: Record<'aid' | 'cid', number>) => {
        if (this.destroy) return Reflect.deleteProperty(window, 'callAppointPart');
        this.aid = state.aid;
        this.updatePlaylistUI?.();
        const vue = document.querySelector<any>("#app")?.__vue__;
        if (vue) {
            const targetP = Number(p) || 1;
            const sameAid = Number(vue.$store.state.aid) === Number(state.aid);
            vue.setP(targetP);
            if (sameAid) {
                this.updatePartUrl(state.aid, targetP, true);
                return;
            }
            // 评论和标签通过修改组件aid刷新
            vue.$store.state.aid = state.aid;
            // 简介, 标题, 视频统计
            apiViewDetail(state.aid)
                .then(d => {
                    vue.setVideoData(d.View);
                    vue.pages = d.View.pages || [];
                    vue.setP(targetP);
                    // 下方视频推荐
                    document.querySelector<any>('#recommend_report')?.__vue__?.init(d.Related);
                    // 标签
                    try {
                        document.querySelector<any>('#v_tag').__vue__.$data.tags = d.Tags;
                    } catch { }
                    // 记录视频数据
                    videoInfo.aidDatail(d.View);
                    this.syncDocumentTitle(d.View?.title);
                    // 合作UP主切换
                    if (user.userStatus?.staff && d.View.staff) {
                        this.staff(d.View.staff as unknown as IStaf[]);
                    } else {
                        const newMid = d.Card.card?.mid;
                        if (newMid) {
                            vue.mid = String(newMid);
                        }
                        vue.$store.commit('setUpData', { ...d.Card.card, archiveCount: d.Card.archive_count });
                        // 刷新充电按钮状态
                        vue.getElecState();
                        // 合作UP切单UP
                        if (this._isStaffMode) {
                            this.restoreSingleUp(d.Card?.card);
                        }
                        if (!this.enableUgcSection) {
                            vue.$nextTick(() => vue.$forceUpdate());
                        }
                    }
                })
                .catch(e => {
                    toast.error('更新视频信息失败', e)();
                })
                .finally(() => {
                    this.updatePartUrl(state.aid, targetP, false);
                });
        }
    }

    /** 点赞功能 */
    protected enLike() {
        if (user.userStatus!.like) {
            poll(() => document.querySelector<HTMLSpanElement>('#viewbox_report > div.number > span.u.coin'), d => {
                if (this.destroy) return this.like.remove();
                d.parentElement?.insertBefore(this.like, d);
                addCss('.video-info-m .number .ulike {margin-left: 15px;margin-right: 5px;}', 'ulike-av');
            });
            const destroy = videoInfo.bindChange(v => {
                if (this.destroy) {
                    destroy();
                    return this.like.remove();
                }
                this.like.likes = v.stat?.like!;
                this.like.init();
            })
        }
    }

    /** 经验值接口 */
    protected exp() {
        xhrHook.async('plus/account/exp.php', undefined, async () => {
            const res = await fetch('https://api.bilibili.com/x/web-interface/coin/today/exp', { credentials: 'include' });
            const json = await res.json();
            json.number = json.data;
            const response = JSON.stringify(json)
            return { response, responseText: response, responseType: 'json' }
        })
    }
}
