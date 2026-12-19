"use client";
// 各遊戲大廳的「玩法說明」入口：v5（決策 304／306，小宜〈遊戲大廳 v5〉第 20-2 節）從左上角浮動鈕搬進列表上方那一條，
// 排在按鈕群第一顆，樣式同「歷史紀錄」（.btn-line.rl-nav.quiet）。打開同一個面板、直接停在這一款。藏起來的遊戲（rulesData RULES_HIDDEN）不放。
// 由 components/lobby/LobbyBar 的 LobbyBarActions 掛上
import { useState } from "react";
import GameRulesPanel from "./GameRulesPanel";
import { rulesShown } from "./rulesData";

export default function LobbyRulesEntry({ game }: { game: string }) {
  const [open, setOpen] = useState(false);
  if (!rulesShown(game)) return null;
  return (
    <>
      <button type="button" className="btn-line rl-nav quiet" aria-label="玩法說明" data-lobby-rules={game} onClick={() => setOpen(true)}>玩法說明</button>
      <GameRulesPanel open={open} onClose={() => setOpen(false)} game={game} />
    </>
  );
}
