"use client";
// 三款共用的左上角 ≡ 選單（小宜〈共用設定面板 v1〉§8 入口）：≡ 36×36（左 6、上 4）→ 選單「⚙ 設定」→ 共用設定面板；
// 「玩法說明」（老闆 2026-12-08）→ 這一款的玩法說明面板（components/gameRules）。
// 按鈕和下拉的外觀直接用麻將的 .mjm-menu、.mjm-menu-pop（只引用、不改）；位置由各遊戲傳 className 決定
import { useState } from "react";
import { GearIcon } from "@/components/mahjong/MjIcons";
import GameRulesPanel, { RulesIcon } from "@/components/gameRules/GameRulesPanel";
import { rulesShown, type RulesGame } from "@/components/gameRules/rulesData";
import GamePrefsPanel, { type PrefsTab } from "./GamePrefsPanel";
import "./gamePrefsPanel.css";

export default function GameMenu({ game, tabs, className = "gpm", spectate, items }: {
  game: string; tabs: PrefsTab[]; className?: string;
  /** 觀戰管理（十三支；同麻將 MjTableMenu）：count＝正在觀戰我的人數。不給＝沒有這一列 */
  spectate?: { count: number; onOpen: () => void };
  /** 這款自己的選單列（撿紅點 2026-12-09：「解散房間」）；不給＝沒有 */
  items?: { label: string; onClick: () => void; attr?: string }[];
}) {
  const [menu, setMenu] = useState(false);
  const [panel, setPanel] = useState(false);
  const [rules, setRules] = useState(false);
  // 玩法說明只有看得到的遊戲才有這一列（大老二先不顯示，見 rulesData RULES_HIDDEN）
  const rulesGame: RulesGame | null = rulesShown(game) ? game : null;
  return (
    <div className={className} data-gpm={game}>
      <button type="button" className="mjm-menu" aria-label="選單" aria-expanded={menu} data-gpm-open onClick={() => setMenu((m) => !m)}>
        <i /><i /><i />
      </button>
      {menu && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 55 }} onClick={() => setMenu(false)} />
          <div className="mjm-menu-pop">
            <button type="button" className="prefs" data-gpm-settings onClick={() => { setMenu(false); setPanel(true); }}><GearIcon />設定</button>
            {rulesGame && <button type="button" className="prefs" data-menu-rules onClick={() => { setMenu(false); setRules(true); }}><RulesIcon />玩法說明</button>}
            {spectate && <button type="button" data-menu-spectate onClick={() => { setMenu(false); spectate.onOpen(); }}>觀戰管理・{spectate.count} 人</button>}
            {items?.map((it) => <button key={it.label} type="button" data-menu-item={it.attr} onClick={() => { setMenu(false); it.onClick(); }}>{it.label}</button>)}
          </div>
        </>
      )}
      {panel && <GamePrefsPanel game={game} open onClose={() => setPanel(false)} tabs={tabs} />}
      {rules && rulesGame && <GameRulesPanel game={rulesGame} open onClose={() => setRules(false)} />}
    </div>
  );
}
