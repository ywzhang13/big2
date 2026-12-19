"use client";
// 四款大廳列表面板上方那一條（決策 281／285，小宜〈遊戲大廳 v4〉第 15 節＋第 19 節收窄）：左欄拿掉，按鈕併進列表標題列。
//   由左到右：返回首頁｜開房中 N（RoomList 自己畫）……空白……歷史紀錄、排行榜（只有麻將）、加入房間（或回到房間）、建立房間。
//   有未完成的房：「加入房間」本身換成金色「回到房間 房號」（決策 295：牌局進行中不用再輸入房號），建立房間退成線框（一條上只留一顆金色）；
//   帳號暫停：一條紅色「帳號已暫停」取代加入、建立（回到房間照常）。
//   麻將（app/mahjong/page.tsx）和三款共用大廳（GameLobbyHome）都用這裡；版面在 roomList.css 的 .lgr.v4
import type { CSSProperties, MouseEvent } from "react";
import { LOBBY_BG } from "./lobbyArt";

type Attrs = Record<`data-${string}`, string | boolean>;

/** 根節點的 inline style：背景圖寬高比、招牌內框下緣比例（CSS 用來算招牌下緣，面板上緣不蓋到招牌） */
export function lobbyV4Vars(game: "mahjong" | "thirteen" | "big2" | "pickred"): CSSProperties {
  const bg = LOBBY_BG[game];
  return { "--ar": bg.ar, "--sb": bg.sign[3] } as CSSProperties;
}

/** 最左邊「‹ 返回首頁」 */
export function LobbyBarHome({ onHome, attrs }: { onHome: () => void; attrs?: Attrs }) {
  return (
    <button type="button" className="rl-home" onClick={onHome} data-rl-home {...attrs}>
      <svg width="9" height="14" viewBox="0 0 9 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M7.5 1.5 2 7l5.5 5.5" /></svg>
      返回首頁
    </button>
  );
}

/** 右邊那排：歷史紀錄、排行榜、加入房間（有未完成的房＝回到房間）、建立房間（或紅條） */
export function LobbyBarActions({ records, board, suspended, onJoin, onCreate, goAttrs, resume }: {
  /** 歷史紀錄：給 href 就是連結（onClick 可攔下來頁內換頁），沒給就是按鈕 */
  records: { href?: string; onClick?: (e: MouseEvent) => void; attrs?: Attrs };
  /** 排行榜連結（只有麻將） */
  board?: { href: string; attrs?: Attrs };
  suspended: boolean;
  onJoin: () => void;
  onCreate: () => void;
  /** 各款原本掛在建立／加入鈕上的標記 */
  goAttrs?: (kind: "create" | "join") => Attrs | undefined;
  resume?: { code: string; disabled: boolean; onClick: () => void; attrs?: Attrs } | null;
}) {
  return (
    <>
      {records.href
        ? <a href={records.href} className="btn-line rl-nav quiet" onClick={records.onClick} {...records.attrs}>歷史紀錄</a>
        : <button type="button" className="btn-line rl-nav quiet" onClick={records.onClick} {...records.attrs}>歷史紀錄</button>}
      {board && <a href={board.href} className="btn-line rl-nav quiet" {...board.attrs}>排行榜</a>}
      {suspended && <div className="rc-ban" role="status" data-rc-suspended-ban>帳號已暫停</div>}
      {resume
        ? <button type="button" className="btn-gold rl-nav rl-resume" disabled={resume.disabled} onClick={resume.onClick} {...resume.attrs}>回到房間 <b>{resume.code}</b></button>
        : !suspended && <button type="button" className="btn-line rl-nav" onClick={onJoin} {...goAttrs?.("join")}>加入房間</button>}
      {!suspended && <button type="button" className={`${resume ? "btn-line" : "btn-gold"} rl-nav`} onClick={onCreate} {...goAttrs?.("create")}>建立房間</button>}
    </>
  );
}
