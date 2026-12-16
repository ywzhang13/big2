"use client";
// 大老二觀戰者的房間（阿妍規劃 B10、B11；小宜〈撿紅點大老二-觀戰位置-規格-2026-12-15〉2-2）。
//   和玩家同一套：牌桌 Big2Table（watch 唯讀）、每局結算 Big2Result、總結算 Big2FinalResult、聊天互動 Big2Social、背景音樂 useBgm、音效 useBig2Sfx（同一套音量設定）。
//   和玩家不一樣的地方：
//   ・沒有出牌、Pass、下一局、解散；點別家名牌＝換人看
//   ・每局結算主鈕「離開觀戰」；最後一局「看整場結算」只換自己的畫面；總結算主鈕「離開觀戰」回大廳
//   ・聊天、互動只看不送（Big2Social watching）
//   結算照「同一份快照」算（resultOf）：局號、之前的累計、四家剩牌都來自同一局，畫面落後或超前都不會把兩局混在一起。
//   最後一局打完伺服器馬上關房（觀戰畫面只剩 410）：用公開頻道的 game_over 補這一局的結算；連它都沒收到就 3 秒後直接總結算
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { Big2ResultState } from "./Big2Result";
import Big2Result, { Big2FinalResult } from "./Big2Result";
import Big2Social from "./Big2Social";
import Big2Table from "./Big2Table";
import { isLastHand, type Big2Closed } from "./room";
import { useBig2Sfx } from "./sfx";
import { useStageOnly } from "../gameTable/useFitStage";
import { watchTableState, type Big2Over, type Big2WatchView } from "./useBig2Watch";
import { EyeIcon } from "@/components/ui/MjIcons";
import { RoomGone } from "@/components/RoomClosed";
import { applyFelt, loadFelt } from "@/components/gameTable/feltTheme";
import { useBgm } from "@/lib/bgm";

const SPECTATOR_ID = "*spectators";
const noPlay = () => ({ success: false });
const noop = () => {};
/** 整場打完、沒收到最後一局的結算：等這麼久還沒有就直接總結算（同玩家 app/big2/page.tsx catching-up） */
export const CATCH_UP_MS = 3000;

/** 一局的結算：局號＋這局打完那一刻的牌桌（players、之前的累計、四家剩牌、最後一手、誰按了下一局） */
export interface Big2WatchRes { handNo: number; sv: number; state: Big2ResultState }

/**
 * 這一刻要顯示哪一局的結算（純函式，測試直接用）：
 *   ・view 是局間、有四家剩牌 → 這一局（伺服器的累計還沒加上這局，Big2Result 自己加）
 *   ・view 還在出牌、公開頻道收到同一局（局號確定相同）、同一版以後的 game_over → 用這份 view＋game_over 的剩牌（最後一局關房、view 來不及變局間）；
 *     局號不確定或不同（斷線跨局、快照還停在上一局）就不合併，不會把上一局的局號、累計配上別局的剩牌（審伯 B11 R1）
 *   ・view 是局間但沒有剩牌（正在發下一局）→ 留著同一局之前的結算
 *   ・新的一局開始（view 版本比 game_over 新、在出牌）→ 沒有結算
 */
export function resultOf(v: Big2WatchView | null, over: Big2Over | null, prev: Big2WatchRes | null): Big2WatchRes | null {
  if (!v) return prev;
  const handNo = v.handNo ?? 0;
  const base = { myId: v.target.playerId, mySeat: v.target.seat };
  if (v.status === "finished") {
    if (v.finishedHands) {
      return { handNo, sv: v.sv, state: { ...base, players: v.players, scores: v.scores, finishedHands: v.finishedHands, readyPlayers: new Set(v.readyPlayers),
        winnerLastPlay: v.lastPlay ? { cards: v.lastPlay.cards, comboType: v.lastPlay.combo.type, playerName: v.lastPlay.playerName } : undefined } };
    }
    return prev && prev.handNo === handNo ? prev : null;
  }
  if (over && over.handNo !== null && over.handNo === v.handNo && over.sv >= v.sv) {
    const out = Object.entries(over.hands).find(([, h]) => h.length === 0)?.[0];
    return { handNo, sv: over.sv, state: { ...base, scores: v.scores, finishedHands: over.hands, readyPlayers: new Set(),
      players: v.players.map((p) => ({ ...p, cardCount: over.hands[p.id]?.length ?? p.cardCount, isFinished: p.id === out, finishOrder: p.id === out ? 1 : undefined })),
      winnerLastPlay: over.lastPlay ?? undefined } };
  }
  return null;
}

export default function Big2WatchRoom({ target, view, closed, over, account, onLeave, onLobby, onPick, demo = false }: {
  target: { roomId: string; code: string; seat: number };
  /** 觀戰畫面 API 的 view（關房後 useBig2Watch 留著最後一份）；重新整理時已經關房＝null */
  view: Big2WatchView | null;
  closed: Big2Closed | null;
  over: Big2Over | null;
  /** 登入帳號 id（聊天室用） */
  account: string;
  onLeave: () => void;
  onLobby: () => void;
  onPick?: (seat: number) => void;
  /** 試玩頁：不讀聊天紀錄（沒有伺服器） */
  demo?: boolean;
}) {
  const stage = useStageOnly(); // 瀏海標記由牌桌、結算負責；「觀戰中」「離開觀戰」跟著舞台定位
  useEffect(() => { applyFelt(loadFelt(), false); }, []);
  const [res, setRes] = useState<Big2WatchRes | null>(null);
  // 換成新的結算（或拿掉）：局號、版本、按下一局的人數有變才換，畫面上的物件才不會每次重畫都換一個
  const nextRes = resultOf(view, over, res);
  if (nextRes?.sv !== res?.sv || nextRes?.handNo !== res?.handNo || nextRes?.state.readyPlayers.size !== res?.state.readyPlayers.size) setRes(nextRes);
  const shown = res;

  const totalHands = view?.totalHands ?? null;
  const last = !!shown && isLastHand({ handNo: shown.handNo, totalHands });
  // 總結算：解散、重新整理時已經關房 → 馬上；整場打完 → 最後一局的結算按「看整場結算」，沒收到最後一局的結算就等 3 秒
  const [seen, setSeen] = useState(false);
  const dissolved = !!closed && (closed.endReason !== "completed" || !view);
  const waitLast = !!closed && !dissolved && !last;
  useEffect(() => {
    if (!waitLast) return;
    const t = setTimeout(() => setSeen(true), CATCH_UP_MS);
    return () => clearTimeout(t);
  }, [waitLast]);
  const finalOn = !!closed && (dissolved || seen);

  // 背景音樂照玩家：牌局和每局結算 B，最後一局 C，整場結算（含解散）D 播一次
  useBgm(finalOn ? "end" : (shown ? last : view ? isLastHand({ handNo: view.handNo, totalHands }) : false) ? "final" : "game");
  // 牌桌音效照玩家（被看的那家當「自己」）：結算那一刻用結算的剩牌判斷誰贏
  const table = useMemo(() => (view ? watchTableState(view) : null), [view]);
  const sound = useMemo(() => !table || !view ? null : shown ? { ...table, players: shown.state.players, status: "finished" as const, finishedHands: shown.state.finishedHands }
    : { ...table, status: view.status, finishedHands: view.finishedHands }, [table, view, shown]);
  useBig2Sfx(sound);

  const vars = { "--b2-x": `${stage.x}px`, "--b2-y": `${stage.y}px`, "--b2-s": stage.s, "--b2-el": `${stage.fill.el}px`, "--b2-er": `${stage.fill.er}px` } as CSSProperties;
  const resultTag = (
    <div className="b2-spx" style={vars} data-b2-watch={target.seat} data-b2-sv={view?.sv ?? ""}>
      <div className="th-watch-tag is-result b2-watch-res" data-th-watching={target.seat}><EyeIcon size={16} />觀戰中</div>
    </div>
  );

  if (finalOn) {
    const final = closed?.final ?? over?.final ?? null;
    if (!final) return <RoomGone title={closed?.endReason === "dissolved" ? "房間已解散" : "這場已經結束"} backLabel="回大老二大廳" onBack={onLobby} attrs={{ "data-big2-back-lobby": "" }} />;
    return <><Big2FinalResult final={final} mySeat={target.seat} onLobby={onLobby} watching />{resultTag}</>;
  }
  if (!view || !table) return null;

  const watched = view.players.find((p) => p.id === view.target.playerId);
  const players = view.players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, avatarUrl: p.avatarUrl ?? null }));
  return (
    <>
      {shown ? (
        <Big2Result state={shown.state} baseScore={view.baseScore} handNo={totalHands === null ? null : shown.handNo} last={last}
          onNext={async () => { setSeen(true); return null; }} onLobby={onLobby} onWatchLeave={onLeave} />
      ) : (
        <Big2Table key={view.target.playerId} state={table} baseScore={view.baseScore}
          hands={view.handNo !== null && totalHands !== null ? { handNo: view.handNo, totalHands } : null}
          viewers={view.spectatorCounts} watch={{ onPick: closed ? noop : onPick ?? noop }} myName={watched?.name ?? view.target.name} onPlay={noPlay} onPass={noop} />
      )}
      {/* 「觀戰中」「離開觀戰」放在 .b2-root 外面（fixed，照舞台座標換算，big2.css .b2-watch-*）：舞台有 transform，小螢幕時字和按鈕不能跟著縮 */}
      {shown ? resultTag : (
        <div className="b2-spx" style={vars} data-b2-watch={target.seat} data-b2-sv={view.sv}>
          <div className="th-watch-tag b2-watch-tag" data-th-watching={target.seat}><EyeIcon size={16} />觀戰中</div>
          <button type="button" className="th-watch-leave b2-watch-leave" onClick={onLeave} data-th-watch-leave="">離開觀戰</button>
        </div>
      )}
      {players.length === 4 && account && (
        <Big2Social key="b2-social" phase={shown ? "result" : "table"} join={{ roomId: target.roomId, code: target.code, playerId: SPECTATOR_ID, seat: target.seat, channel: view.channels.spectator }}
          account={account} guest={false} players={players} hand={shown?.handNo ?? view.handNo ?? 0} last={(!!closed && closed.endReason === "completed") || demo} watching />
      )}
    </>
  );
}
