// 賭坊大廳的背景（小宜〈賭坊大廳v2〉第 6 節）：先填滿畫面；左右會裁超過上限就縮小到剛好、靠上，下方補底色並漸層淡出。
// 只用圖片的寬高比算（CSS 變數 --ar），換高解析度檔不用改版面。招牌字（children）用圖片比例定位在同一個盒子裡。
import type { CSSProperties, ReactNode } from "react";
import type { LobbyBg } from "./lobbyArt";
import "./lobby.css";

export default function LobbyBackdrop({ bg, shade, children }: { bg: LobbyBg; shade: "casino" | "game" | "task" | "list"; children?: ReactNode }) {
  const vars = { "--ar": bg.ar, "--cap": bg.cap, "--ay": bg.ay, "--base": bg.base } as CSSProperties;
  return (
    <div className="lb-bg" style={vars} aria-hidden data-lb-bg>
      <div className="lb-box" data-lb-box>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lb-img" src={bg.src} alt="" decoding="async" fetchPriority="high" />
        {children}
      </div>
      <div className={`lb-shade ${shade}`} />
    </div>
  );
}
