"use client";
// 娛樂城大廳（中式賭坊，老闆 2026-12-01 拍板：山巔牌局背景、品牌字寫在天空、老闆的書法字圖；小宜〈賭坊大廳v2／v3〉）
import { useRouter } from "next/navigation";
import HomeAccount from "@/components/roomCard/HomeAccount";
import LobbyBackdrop from "./LobbyBackdrop";
import LobbyPreviewTweak from "./LobbyPreviewTweak";
import { LOBBY_BG, TITLE } from "./lobbyArt";

const GAMES = [
  { key: "big2", href: "/big2", art: "/lobby/entry-big2.v1.webp", artAlt: "四人圍桌打大老二，一人拍出四張 2", title: TITLE.big2 },
  { key: "mahjong", href: "/mahjong", art: "/lobby/entry-mahjong.v1.webp", artAlt: "四人打麻將，一人推倒手牌胡牌", title: TITLE.mahjong },
  { key: "thirteen", href: "/thirteen", art: "/lobby/entry-thirteen.v1.webp", artAlt: "四人比十三支，牌排成三墩", title: TITLE.thirteen, badge: "NEW" },
] as const;

export default function WuxiaHome() {
  const router = useRouter();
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
          <button key={g.key} type="button" className={`lb-card ${g.key}`} style={{ animationDelay: `${0.4 + i * 0.08}s` }} onClick={() => router.push(g.href)} data-lb-card={g.key}>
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
