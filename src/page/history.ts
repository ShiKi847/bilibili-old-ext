import { urlCleaner } from '../core/url';
import { user } from "../core/user";
import { objUrl } from "../utils/format/url";
import { xhrHook } from "../utils/hook/xhr";
import html from '../html/history.html';
import { Header } from "./header";
import { Page } from "./page";

export class PageHistory extends Page {
    protected override neutralizeScriptPatterns = [
        /\/bfs\/static\/shanks\/history-record\//,
        /\/bfs\/static\/history-record\/(?:vendor|app)_(?!8186959b)/,
        /\/bfs\/seed\/laputa-(?:entry-)?header\//,
        /\/bfs\/seed\/laputa-footer\//,
        /\/bfs\/seed\/jinkela\/short\/b-mirror\//,
    ];
    constructor() {
        super(html);
        urlCleaner.updateLocation(location.origin + '/account/history');
        Header.primaryMenu();
        Header.banner();
        this.updateDom();
        if (!document.title || document.title === 'bilibili') {
            document.title = '历史记录 - 哔哩哔哩 (゜-゜)つロ 干杯~-bilibili';
        }
        this.archive();
    }
    /** 纯视频历史记录（仅在重写开关也开启时生效） */
    protected archive() {
        user.addCallback(status => {
            if (!status.history || !status.historyVideoOnly) return;
            xhrHook(["api.bilibili.com/x/web-interface/history/cursor", "business"], function (args) {
                const obj = new URL(args[1], location.href);
                const max = obj.searchParams.get("max") || "";
                const view_at = obj.searchParams.get("view_at") || "";
                args[1] = objUrl("//api.bilibili.com/x/web-interface/history/cursor", { max, view_at, type: "archive", ps: "20" });
            }, undefined, false);
        });
    }
}