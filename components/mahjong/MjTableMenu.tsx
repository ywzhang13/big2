"use client";

import { useState } from "react";
import { openPrefs } from "@/lib/account/prefs";
import GameRulesPanel, { RulesIcon } from "@/components/gameRules/GameRulesPanel";
import { GearIcon } from "../ui/MjIcons";

/** 牌桌左上 ☰ 選單（手機、桌機共用；小宜〈設定整併與雙音量及關閉互動〉）：
 *  第一列「設定」（唯一的設定入口，右上齒輪和「偏好設定／聊天設定」兩列都拿掉了），第二列「玩法說明」（老闆 2026-12-08），下面是房號、圈局、底台、離開房間 */
export default function MjTableMenu({
  roomCode, roundLabel, basePoints, fanPoints, ruleTags = [], onLeave, desk = false, leaveLabel = "離開房間", spectate,
}: {
  roomCode: string;
  roundLabel?: string;
  basePoints?: number;
  fanPoints?: number;
  /** 這間房開的玩法（決策 334：mjRuleTags，例「骰規」「無嚦咕」）；沒開就沒有這一行 */
  ruleTags?: string[];
  onLeave: () => void;
  desk?: boolean;
  /** 觀戰者的牌桌：「離開觀戰」 */
  leaveLabel?: string;
  /** 觀戰管理（老馬 2026-10-30，小宜觀戰規格 5.8）：count＝正在觀戰我的人數，點了打開收回面板 */
  spectate?: { count: number; onOpen: () => void };
}) {
  const [open, setOpen] = useState(false);
  const [rules, setRules] = useState(false);
  const d = desk ? " d" : "";
  return (
    <>
      <button type="button" className={`mjm-menu${d}`} aria-label="選單" aria-expanded={open} data-table-menu onClick={() => setOpen((o) => !o)}>
        <i /><i /><i />
      </button>
      {open && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 55 }} onClick={() => setOpen(false)} />
          <div className={`mjm-menu-pop${d}`}>
            <button
              type="button"
              className="prefs"
              data-menu-settings
              onClick={() => {
                setOpen(false);
                openPrefs();
              }}
            >
              <GearIcon />
              設定
            </button>
            <button
              type="button"
              className="prefs"
              data-menu-rules
              onClick={() => {
                setOpen(false);
                setRules(true);
              }}
            >
              <RulesIcon />
              玩法說明
            </button>
            {spectate && (
              <button
                type="button"
                data-menu-spectate
                onClick={() => {
                  setOpen(false);
                  spectate.onOpen();
                }}
              >
                觀戰管理・{spectate.count} 人
              </button>
            )}
            <span className="info">房號 {roomCode}</span>
            {roundLabel && <span className="info">{roundLabel}</span>}
            {basePoints != null && fanPoints != null && (
              <span className="info">底{basePoints} / 台{fanPoints}</span>
            )}
            {ruleTags.length > 0 && <span className="info" data-mj-rules>{ruleTags.join("・")}</span>}
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onLeave();
              }}
            >
              {leaveLabel}
            </button>
          </div>
        </>
      )}
      {rules && <GameRulesPanel game="mahjong" open onClose={() => setRules(false)} />}
    </>
  );
}
