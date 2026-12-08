"use client";
// 遊戲大廳（麻將、十三支）左上角的「玩法說明」入口（老闆 2026-12-08）：外觀和總大廳的書本入口同一個（.grp-entry），
// 打開同一個面板、直接停在這一款。藏起來的遊戲（大老二，rulesData RULES_HIDDEN）不放。由 components/lobby/LobbyStage 在大廳首頁掛上
import { useState } from "react";
import GameRulesPanel, { RulesIcon } from "./GameRulesPanel";
import { rulesShown } from "./rulesData";

export default function LobbyRulesEntry({ game }: { game: string }) {
  const [open, setOpen] = useState(false);
  if (!rulesShown(game)) return null;
  return (
    <>
      <button type="button" className="grp-entry" aria-label="玩法說明" data-lobby-rules={game} onClick={() => setOpen(true)}><RulesIcon /><span>玩法說明</span></button>
      <GameRulesPanel open={open} onClose={() => setOpen(false)} game={game} />
    </>
  );
}
