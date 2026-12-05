"use client";
// 娛樂城大廳（中式賭坊，老闆 2026-12-01 拍板：山巔牌局背景、品牌字寫在天空、老闆的書法字圖；小宜〈賭坊大廳v2／v3〉）
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { bgmWaitFor } from "@/lib/bgm";
import HomeAccount from "@/components/roomCard/HomeAccount";
import LobbyBackdrop from "./LobbyBackdrop";
import LobbyPreviewTweak from "./LobbyPreviewTweak";
import { LOBBY_BG, TITLE } from "./lobbyArt";

const GAMES = [
  { key: "big2", href: "/big2", art: "/lobby/entry-big2.v1.webp", artAlt: "四人圍桌打大老二，一人拍出四張 2", title: TITLE.big2 },
  { key: "mahjong", href: "/mahjong", art: "/lobby/entry-mahjong.v1.webp", artAlt: "四人打麻將，一人推倒手牌胡牌", title: TITLE.mahjong },
  { key: "thirteen", href: "/thirteen", art: "/lobby/entry-thirteen.v1.webp", artAlt: "四人比十三支，牌排成三墩", title: TITLE.thirteen, badge: "NEW" },
] as const;

// 首頁先備好下一頁（阿妍〈預先載入素材〉卡 B）：只做麻將、十三支（大老二大廳的圖小，實測提早抓沒差）
type Next = "mahjong" | "thirteen";
const LAST_KEY = "lb.lastGame";
const isNext = (k: string | null): k is Next => k === "mahjong" || k === "thirteen";
/** 抓一張圖（只下載、進快取；大廳的 <img> 用同一個網址就不再下載） */
function fetchImage(src: string, priority: "high" | "low"): Promise<void> {
  return new Promise((done) => {
    const img = new Image();
    img.fetchPriority = priority;
    img.onload = img.onerror = () => done();
    img.src = src;
  });
}

export default function WuxiaHome() {
  const router = useRouter();
  // 首頁可以點之後，背景抓「上次玩的那一款」大廳圖和招牌字；沒玩過就不抓
  useEffect(() => {
    let last: string | null = null;
    try { last = localStorage.getItem(LAST_KEY); } catch { /* 讀不到：當沒玩過 */ }
    if (!isNext(last)) return;
    const game = last;
    let t: ReturnType<typeof setTimeout> | null = null;
    const go = () => { t = setTimeout(() => { void fetchImage(LOBBY_BG[game].src, "low"); void fetchImage(TITLE[game].ink, "low"); }, 300); };
    if (document.readyState === "complete") go(); else window.addEventListener("load", go, { once: true });
    return () => { window.removeEventListener("load", go); if (t) clearTimeout(t); };
  }, []);
  /** 按下（還沒放開）就開始抓要進的大廳圖，音樂等它好了才下載；記住這一款，下次首頁先備好 */
  const onPress = (key: string) => {
    if (!isNext(key)) return;
    try { localStorage.setItem(LAST_KEY, key); } catch { /* 存不了：下次不先備 */ }
    bgmWaitFor(fetchImage(LOBBY_BG[key].src, "high"));
  };
  return (
    <div className="lb-home" data-lb-home>
      <LobbyBackdrop bg={LOBBY_BG.casino} shade="casino" />
      <LobbyPreviewTweak />
      {/* 右上角：房卡、頭像選單、設定（照舊）；沒登入不放 */}
      <HomeAccount />
      {/* 標題和三張卡是一組，一起定位（lobby.css .lb-home-group）；名牌、設定照舊固定在右上角 */}
      <div className="lb-home-group" data-lb-home-group>
      <header className="lb-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lb-title" src={TITLE.casino.gold} alt="" width={884} height={272} />
        <h1 className="lb-sr">阿瑋娛樂城</h1>
      </header>
      <nav className="lb-cards" aria-label="選擇遊戲">
        {GAMES.map((g, i) => (
          <button key={g.key} type="button" className={`lb-card ${g.key}`} style={{ animationDelay: `${0.4 + i * 0.08}s` }} onPointerDown={() => onPress(g.key)} onClick={() => router.push(g.href)} data-lb-card={g.key}>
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
      </div>
    </div>
  );
}
