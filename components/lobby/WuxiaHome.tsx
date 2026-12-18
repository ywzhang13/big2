"use client";
// 娛樂城大廳（中式賭坊，決策 272 起改成左邊四款入口、右邊房間列表〈遊戲大廳設計規格〉v2；老闆 2026-12-01 拍板：山巔牌局背景、品牌字寫在天空、老闆的書法字圖；小宜〈賭坊大廳v2／v3〉）
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useNotchSide } from "@/components/gameTable/useNotchSide";
import { bgmWaitFor } from "@/lib/bgm";
import HomeAccount from "@/components/roomCard/HomeAccount";
import GameRulesPanel, { RulesIcon } from "@/components/gameRules/GameRulesPanel";
import LobbyBackdrop from "./LobbyBackdrop";
import LobbyPreviewTweak from "./LobbyPreviewTweak";
import RoomList, { useLobbyRooms } from "./RoomList";
import { LOBBY_BG, TITLE } from "./lobbyArt";

// 順序照小宜〈遊戲大廳〉v2：左欄由上到下 麻將、十三支、大老二、撿紅點
const GAMES = [
  { key: "mahjong", href: "/mahjong", art: "/lobby/entry-mahjong.v1.webp", artAlt: "四人打麻將，一人推倒手牌胡牌", title: TITLE.mahjong },
  { key: "thirteen", href: "/thirteen", art: "/lobby/entry-thirteen.v1.webp", artAlt: "四人比十三支，牌排成三墩", title: TITLE.thirteen },
  { key: "big2", href: "/big2", art: "/lobby/entry-big2.v1.webp", artAlt: "四人圍桌打大老二，一人拍出四張 2", title: TITLE.big2 },
  { key: "pickred", href: "/pickred", art: "/lobby/entry-pickred.v1.webp", artAlt: "四人圍桌撿紅點，桌上翻開幾張牌", title: TITLE.pickred, badge: "NEW" },
] as const;

// 首頁先備好下一頁（阿妍〈預先載入素材〉卡 B）：只做麻將、十三支、撿紅點（大老二大廳的圖小，實測提早抓沒差）
type Next = "mahjong" | "thirteen" | "pickred";
const LAST_KEY = "lb.lastGame";
const isNext = (k: string | null): k is Next => k === "mahjong" || k === "thirteen" || k === "pickred";
type Timer = ReturnType<typeof setTimeout>;
type Img = Pick<HTMLImageElement, "src" | "fetchPriority" | "onload" | "onerror">;
/** 預抓用到的瀏覽器功能（測試換成假的） */
export interface PreloadDeps { image: () => Img; setT: (f: () => void, ms: number) => Timer; clearT: (t: Timer) => void; ready: () => boolean; onReady: (f: () => void) => () => void }
const browserDeps: PreloadDeps = {
  image: () => new Image(), setT: (f, ms) => setTimeout(f, ms), clearT: (t) => clearTimeout(t), ready: () => document.readyState === "complete",
  onReady: (f) => { window.addEventListener("load", f, { once: true }); return () => window.removeEventListener("load", f); },
};
/** 首頁的預抓（只下載、進快取；大廳的 <img> 用同一個網址就不再下載）。
 *  ・可以點之後 300ms 背景抓上次玩的那一款大廳圖和招牌字（low）；按下遊戲卡抓要進的大廳圖（high）
 *  ・同一個網址同時只抓一次（背景預抓、連按都共用）；抓好、失敗、取消都拿掉監聽
 *  ・離開首頁（leave）：還沒跑的計時器、load 監聽清掉；要進的那一款（go）的圖留著給大廳接手，其他的取消（審伯 c14246a R2） */
export function homePreloader(last: Next | null, d: PreloadDeps = browserDeps) {
  const jobs = new Map<string, { img: Img; p: Promise<void>; cancel: () => void }>();
  const get = (src: string, priority: "high" | "low") => {
    const had = jobs.get(src);
    if (had) { if (priority === "high") had.img.fetchPriority = "high"; return had.p; }
    const img = d.image();
    let done!: () => void;
    const p = new Promise<void>((r) => { done = r; });
    const finish = () => { img.onload = img.onerror = null; if (jobs.get(src)?.p === p) jobs.delete(src); done(); };
    img.fetchPriority = priority;
    img.onload = img.onerror = finish;
    img.src = src;
    jobs.set(src, { img, p, cancel: () => { finish(); img.src = ""; } });
    return p;
  };
  let timer: Timer | null = null, target: Next | null = null, offReady = () => {};
  if (last) {
    const go = () => { timer = d.setT(() => { timer = null; void get(LOBBY_BG[last].src, "low"); void get(TITLE[last].ink, "low"); }, 300); };
    if (d.ready()) go(); else offReady = d.onReady(go);
  }
  return {
    /** 按下遊戲卡：抓要進的大廳圖；回傳抓好（或失敗、取消）的時候 */
    press: (key: Next) => get(LOBBY_BG[key].src, "high"),
    /** 真的要進這一款（放開、點下去）；null＝去別的地方 */
    go: (key: Next | null) => { target = key; },
    leave: () => {
      offReady();
      if (timer) { d.clearT(timer); timer = null; }
      const keep = target ? [LOBBY_BG[target].src, TITLE[target].ink] : [];
      for (const [src, j] of [...jobs]) if (!keep.includes(src)) j.cancel();
    },
    /** 還在抓的網址（測試用） */
    loading: () => [...jobs.keys()],
  };
}

export default function WuxiaHome() {
  const router = useRouter();
  const pre = useRef<ReturnType<typeof homePreloader> | null>(null);
  const [rules, setRules] = useState(false);
  // 首頁可以點之後，背景抓「上次玩的那一款」大廳圖和招牌字；沒玩過就不抓。離開首頁時清掉（要進的那一款留著）
  useEffect(() => {
    let last: string | null = null;
    try { last = localStorage.getItem(LAST_KEY); } catch { /* 讀不到：當沒玩過 */ }
    const h = homePreloader(isNext(last) ? last : null);
    pre.current = h;
    return () => { h.leave(); if (pre.current === h) pre.current = null; };
  }, []);
  /** 按下（還沒放開）就開始抓要進的大廳圖，音樂等它好了才下載；記住這一款，下次首頁先備好 */
  const onPress = (key: string) => {
    if (!isNext(key)) return;
    try { localStorage.setItem(LAST_KEY, key); } catch { /* 存不了：下次不先備 */ }
    const h = pre.current;
    if (h) bgmWaitFor(h.press(key));
  };
  const onOpen = (key: string, href: string) => { pre.current?.go(isNext(key) ? key : null); router.push(href); };
  // 手機橫拿：內容只躲有瀏海那一側，另一側最多 10px（globals.css html[data-mj-notch]）
  useNotchSide(true);
  // 版面看有沒有房間（決策 278，小宜規格第 13 節方案二）：還沒拿到列表＝只畫背景、標題、右上角；
  //   沒有房間＝正式站那四張入口卡排一排＋底下一條「目前沒有房間／輸入房號」；有房間＝左欄入口＋列表
  const rooms = useLobbyRooms();
  const mode = rooms === null ? "ld" : rooms.length ? "list" : "none";
  return (
    <div className={`lh lh-${mode}`} data-lb-home data-lh-mode={mode}>
      <LobbyBackdrop bg={LOBBY_BG.casino} shade="casino" />
      <LobbyPreviewTweak />
      {/* 右上角：房卡、頭像選單、設定（照舊）；沒登入不放 */}
      <HomeAccount />
      {/* 左上角：玩法說明（老闆 2026-12-08），可以切換三款 */}
      <button type="button" className="grp-entry" aria-label="玩法說明" data-lb-rules onClick={() => setRules(true)}><RulesIcon /><span>玩法說明</span></button>
      <GameRulesPanel open={rules} onClose={() => setRules(false)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="lh-title" src={TITLE.casino.gold} alt="" width={884} height={272} />
      <h1 className="lb-sr">阿瑋娛樂城</h1>
      {mode === "none" && (
        // 正式站首頁的入口卡（lobby.css .lb-cards／.lb-card，樣式、比例、大小不變，圖完整不裁）
        <nav className="lb-cards n4 lh-cards" aria-label="選擇遊戲">
          {GAMES.map((g) => (
            <button key={g.key} type="button" className={`lb-card ${g.key}`} onPointerDown={() => onPress(g.key)} onClick={() => onOpen(g.key, g.href)} data-lb-card={g.key}>
              <span className="lb-card-in">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="lb-art" src={g.art} alt={g.artAlt} width={760} height={570} />
                <span className="lb-name">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={g.title.gold} alt={g.title.alt} />
                </span>
              </span>
              {"badge" in g && <span className="lb-new">{g.badge}</span>}
            </button>
          ))}
        </nav>
      )}
      {mode === "list" && <nav className="lh-games" aria-label="選擇遊戲">
        {GAMES.map((g) => (
          <button key={g.key} type="button" className={`lh-game ${g.key}`} onPointerDown={() => onPress(g.key)} onClick={() => onOpen(g.key, g.href)} data-lb-card={g.key}>
            <span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="art" src={g.art} alt={g.artAlt} width={760} height={570} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="ttl" src={g.title.gold} alt={g.title.alt} />
            </span>
            {/* 用 em：.lh-game > span 是圖框 */}
            {"badge" in g && <em className="lb-new" style={{ fontStyle: "normal" }}>{g.badge}</em>}
          </button>
        ))}
      </nav>}
      {rooms && <RoomList rooms={rooms} onGo={(href) => router.push(href)} />}
    </div>
  );
}
