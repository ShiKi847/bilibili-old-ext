import { BLOD } from "../core/bilibili-old";
import { player } from "../core/player";
import { sessionStorage } from "../core/storage";
import { toast } from "../core/toast";
import { urlCleaner } from "../core/url";
import { videoInfo } from "../core/video-info";
import { IAidInfo, jsonCheck } from "../io/api";
import toview from '../json/toview.json';
import { AV } from "../utils/av";
import { addCss } from "../utils/element";
import { objUrl, urlObj } from "../utils/format/url";
import { PageAV } from "./av";

const modernListScriptPatterns = [
    /\/bfs\/static\/jinkela\/video\//,
    /\/bfs\/static\/jinkela\/playlist\//,
    /\/bfs\/static\/player\/main\//,
    /\/bfs\/seed\/jinkela\/short\/player\//,
    /\/bfs\/seed\/jinkela\/short\/b-mirror\//,
];

/**
 * /list/ 页面处理器
 *
 * 继承 PageAV 复用全部旧版视频页基础设施，并将 /list/{uid}（UP主投稿列表）
 * 与 /list/ml{id}（收藏夹播放全部）的列表数据以 toview 格式注入播放器启动参数。
 */
export class PageList extends PageAV {

    protected neutralizeScriptPatterns: readonly RegExp[] = modernListScriptPatterns;

    protected enableUgcSection = false;

    /** 原始URL查询参数 */
    protected route: Record<string, string | number>;

    /** 是否来自列表页面 */
    protected isFromList = false;

    /** UP主uid（用于构建URL） */
    protected upUid: number = 0;

    /** Series/Collection ID（sid） */
    protected seriesId: number = 0;

    /** 列表ID（uid 或 medialist 数字id） */
    protected listId: number = 0;

    /** 列表播放器类型（对应 medialist resource API 的 type 参数） */
    protected listType: number = 1;

    /** 是否ml类型（收藏夹） */
    protected isMl = false;

    /** 列表数据是否已就绪 */
    protected listDataReady = false;

    /** URL是否已修改为列表格式 */
    protected urlUpdated = false;

    constructor() {
        super(false);
        this.initBaseState();
        this.neutralizeOriginalScripts();

        this.route = urlObj(location.href);
        this.isFromList = /\/list\//.test(location.pathname);

        // 防止热刷新死循环
        const params = new URLSearchParams(location.search);
        if (/\/video\/av\d+(\?.*)?$/.test(location.pathname)) {
            const match = location.pathname.match(/\/video\/av(\d+)/);
            if (match) {
                this.aid = Number(match[1]);
            }
            if (params.get('sid')) this.route.sid = params.get('sid') || '';
            if (params.get('business')) this.route.business = params.get('business') || '';
            if (params.get('business_id')) this.route.business_id = params.get('business_id') || '';
            if (params.get('tid')) this.route.tid = params.get('tid') || '';
            if (params.get('p')) this.route.p = params.get('p') || '1';
            this.parseListInfo();
            if (this.route.sid || this.route.business || this.listId) {
                this.isFromList = true;
            }
        } else {
            if (params.get('p')) {
                this.route.p = params.get('p') || '1';
            }
            this.parseListInfo();
            this.extractAid();
        }

        this.prefetchDetail();
        this.setupAvHooks();
        this.initList();
    }

    /** 解析列表URL，确定listId和listType */
    protected parseListInfo() {
        const href = BLOD.path.join('/');

        // /list/ml{id} — 收藏夹
        const mlMatch = href.match(/\/list\/ml(\d+)/);
        if (mlMatch) {
            this.isMl = true;
            this.listId = Number(mlMatch[1]);
            this.listType = 3; // 收藏夹/播单默认type
        } else {
            // /list/{uid} — UP主投稿列表或其他列表
            const uidMatch = href.match(/\/list\/(\d+)/);
            if (uidMatch) {
                this.upUid = Number(uidMatch[1]);
                this.listId = Number(uidMatch[1]);
                this.listType = 1; // 默认为space类型
            }
        }

        // 检测 sid 参数（UP主自建视频列表/合集）
        if (this.route.sid) {
            this.listType = 5; // space_series
            this.seriesId = Number(this.route.sid);
            if (!this.listId) {
                this.listId = this.upUid;
            }
        }

        // 如果有business参数则按business覆盖
        if (this.route.business) {
            switch (this.route.business) {
                case "space":
                    this.listType = 1;
                    break;
                case "space_series":
                    this.listType = 5;
                    this.listId = Number(this.route.business_id) || this.listId;
                    break;
                case "space_channel":
                    this.listType = 6;
                    break;
                case "space_collection":
                    this.listType = 8;
                    this.listId = Number(this.route.business_id) || this.listId;
                    break;
            }
        }
    }

    protected extractAid() {
        if (this.route.aid && Number(this.route.aid)) {
            this.aid = Number(this.route.aid);
        } else if (this.route.bvid) {
            this.aid = Number(AV.fromBV(String(this.route.bvid)));
        } else if (this.route.oid && Number(this.route.oid)) {
            this.aid = Number(this.route.oid);
        }

        if (this.aid) {
            const params: Record<string, string | number> = {};
            if (this.route.sid) params.sid = this.route.sid;
            if (this.route.business) params.business = this.route.business;
            if (this.route.business_id) params.business_id = this.route.business_id;
            if (this.route.tid) params.tid = this.route.tid;
            if (this.route.p && this.route.p !== '1') {
                params.p = this.route.p;
            }
            const queryString = Object.keys(params).length > 0
                ? '?' + Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&')
                : '';
            history.replaceState(history.state, '', `https://www.bilibili.com/video/av${this.aid}${queryString}`);
        }
    }

    /** 列表播放初始化（异步） */
    protected async initList() {
        sessionStorage.setItem("player_last_filter_tab_info", 3);

        player.addModifyArgument(args => {
            if (this.destroy || !this.listDataReady) return;
            sessionStorage.setItem("player_last_filter_tab_info", 3);

            // 播放器第一次初始化时，修改URL为列表格式
            if (!this.urlUpdated && this.isFromList) {
                this.updateListUrl(this.aid);
                this.urlUpdated = true;
            }

            // 将分P信息注入URL，确保刷新后仍能定位到正确的分P
            const obj = urlObj(`?${args[2]}`);
            if (this.route.p && this.route.p !== '1') {
                obj.p = this.route.p;
            }
            obj.playlist = <any>encodeURIComponent(JSON.stringify({ code: 0, data: toview, message: "0", ttl: 1 }));
            args[2] = objUrl('', obj);
        });

        // 注册切P回调（播单面板点击切换视频时触发）
        Reflect.defineProperty(window, 'callAppointPart', {
            configurable: true,
            get: () => this.callAppointPart,
            set: () => true
        });

        try {
            await this.fetchListData();
        } catch (e) {
            console.error('fetchListData error:', e);
            toast.warning('获取列表数据失败，仅播放当前视频')();
        }

        // 如果URL没有提供aid但成功拿到了列表，则用第一个视频
        if (!this.aid && this.listDataReady && toview.list.length > 0) {
            this.aid = (<any>toview.list[0]).aid;
            if (this.aid) {
                urlCleaner.updateLocation(`https://www.bilibili.com/video/av${this.aid}`);
            }
        }

        if (!this.aid) {
            toast.error('无法获取视频信息，页面可能无法正常显示')();
        }

        // 替换DOM（此时列表数据已就绪，旧版页面脚本加载后播放器将读取到完整的播单数据）
        this.updateDom();

        // 播单面板样式（延迟到DOM加载完成后注入，避免被播放器脚本覆盖）
        addCss(
            '.bilibili-player .bilibili-player-auxiliary-area .bilibili-player-playlist .bilibili-player-playlist-playlist {height: calc(100% - 45px);}' +
            '.bilibili-player-playlist-nav-title,.bilibili-player-playlist-nav-ownername{display: none;}',
            'list-playlist'
        );
    }

    /** 通过 medialist resource API 获取列表数据 */
    protected async fetchListData() {
        const baseParams: Record<string, any> = {
            type: this.listType,
            biz_id: this.listId,
            otype: 2,
            ps: 100,
            direction: false,
            sort_field: 1,
            tid: this.route.tid || 0,
        };

        if (this.listType === 5 && this.seriesId) {
            baseParams.biz_id = this.seriesId;
        }

        const allMediaList: IAidInfo[] = [];
        let pn = 1;
        let hasMore = true;
        let lastItemId = 0;

        while (hasMore) {
            const params: Record<string, any> = { ...baseParams, pn };

            if (pn === 1) {
                if (!this.route.oid && !this.route.bvid) {
                    params.with_current = true;
                    if (this.aid) params.oid = this.aid;
                }
            } else {
                params.oid = lastItemId;
            }

            const url = objUrl('https://api.bilibili.com/x/v2/medialist/resource/list', params);
            const response = await fetch(url, { credentials: 'include' });
            const json = await response.json();
            const data = jsonCheck(json);

            if (data.data?.media_list?.length) {
                const itemsToAdd = pn === 1 ? data.data.media_list : data.data.media_list.slice(1);
                allMediaList.push(...itemsToAdd);

                for (let i = 0; i < itemsToAdd.length; i++) {
                    videoInfo.aidInfo(itemsToAdd[i]);
                }

                lastItemId = data.data.media_list[data.data.media_list.length - 1].id;
                hasMore = data.data?.has_more === true;
                pn++;
            } else {
                hasMore = false;
            }
        }

        if (allMediaList.length > 0) {
            this.populateToview(allMediaList);
            this.listDataReady = true;
        }
    }

    /** 将 medialist API 返回的 IAidInfo[] 转换为 toview（旧版播单）格式 */
    protected populateToview(mediaList: IAidInfo[]) {
        const firstItem = mediaList[0];

        toview.cover = firstItem?.cover || '';
        toview.count = mediaList.length;
        toview.id = this.listId;
        toview.description = '';
        toview.mid = firstItem?.upper?.mid || this.listId;
        toview.type = this.listType;
        toview.state = 0;
        toview.pid = -1; // 隐藏播单号
        toview.stat.favorite = 0;
        toview.stat.reply = 0;
        toview.stat.share = 0;
        toview.stat.view = 0;

        (<any>toview).name = this.isMl
            ? '收藏夹播放列表'
            : (firstItem?.upper?.name ? `${firstItem.upper.name} 的投稿` : '播放列表');

        toview.list = <any>mediaList.map((item: IAidInfo) => {
            const pages = (item.pages || []).map(p => ({
                cid: p.id,
                dimension: p.dimension || { width: 1920, height: 1080, rotate: 0 },
                duration: p.duration || 0,
                from: p.from || 'vupload',
                page: p.page || 1,
                part: p.title || '',
                vid: '',
                weblink: p.link || ''
            }));

            return {
                aid: item.id,
                attribute: item.attr || 0,
                cid: item.pages?.[0]?.id || 0,
                copyright: item.copy_right || 1,
                ctime: item.pubtime || 0,
                desc: item.intro || '',
                dimension: item.pages?.[0]?.dimension || { width: 1920, height: 1080, rotate: 0 },
                duration: item.duration || 0,
                dynamic: '',
                owner: {
                    face: item.upper?.face || '',
                    mid: item.upper?.mid || 0,
                    name: item.upper?.name || ''
                },
                pages,
                pic: item.cover || '',
                pubdate: item.pubtime || 0,
                rights: item.rights || {},
                stat: {
                    view: item.cnt_info?.play || 0,
                    danmaku: item.cnt_info?.danmaku || 0,
                    reply: item.cnt_info?.reply || 0,
                    favorite: item.cnt_info?.collect || 0,
                    coin: item.cnt_info?.coin || 0,
                    share: item.cnt_info?.share || 0,
                    like: item.cnt_info?.thumb_up || 0,
                    now_rank: 0,
                    his_rank: 0,
                    evaluation: '',
                    aid: item.id,
                    dislike: 0,
                    follow: 0,
                    series_follow: 0
                },
                state: 0,
                tid: item.tid || 0,
                title: item.title || '',
                tname: '',
                videos: pages.length || 1,
            };
        });

        videoInfo.toview(toview);
    }

    /**
     * 构建列表格式的URL并修改地址栏
     * - 收藏夹：/list/ml{id}?oid={aid}
     * - UP主投稿：/list/{uid}?oid={aid}
     * - UP主播放列表：/list/{uid}?sid={sid}&oid={aid}
     */
    protected updateListUrl(aid: number) {
        if (!this.isFromList || !aid) return;

        let baseUrl: string;
        const params: Record<string, string | number> = { oid: aid };

        if (this.isMl) {
            baseUrl = `/list/ml${this.listId}`;
        } else if (this.listType === 5 && this.seriesId) {
            baseUrl = `/list/${this.upUid}`;
            params.sid = this.seriesId;
        } else {
            baseUrl = `/list/${this.upUid || this.listId}`;
        }

        if (this.route.p && this.route.p !== '1') {
            params.p = this.route.p;
        }

        history.replaceState(history.state, '', objUrl(baseUrl, params));
    }

    protected updatePartUrl(aid: number, targetP: number, sameAid: boolean) {
        if (this.isFromList) {
            this.route.p = targetP > 1 ? String(targetP) : '1';
            this.updateListUrl(aid);
            return;
        }
        super.updatePartUrl(aid, targetP, sameAid);
    }
}
