// 麻將開房設定卡（給三款共用的 CreateRoomShell；小宜〈共用開房流程 v1.1〉§5-2）：
//   圈數一列 4 顆、底一列 4 顆、每台一列 3 顆；卡片只有標題和選項（沒有「每圈4局」這類副標，下面也沒有公式）。
//   預設照麻將原本的開房：1 圈、底 100、每台 20。回傳的代號：rounds、base、fan
import type { LobbySection, LobbyToggle } from "@/components/gameLobby/GameLobby";
import type { RoomSettings } from "@/lib/mahjong/gameState";

export const MJ_SECTIONS: LobbySection[] = [
  { kind: "single", key: "rounds", title: "圈數", cols: 4, options: [1, 2, 4, 8], unit: "圈", value: 1 },
  { kind: "single", key: "base", title: "底", cols: 4, options: [30, 50, 100, 200, 300, 500, 600, 1000], value: 100 },
  { kind: "single", key: "fan", title: "每台", cols: 3, options: [10, 20, 30, 50, 100, 200], value: 20 },
];

// 決策 334：玩法開關（小宜 v1 §1：右欄「公開／私人」下面一列，各自開關）。預設骰規關、嚦咕嚦咕開；
// 代號就是建房 API 的欄位名（diceRule／americanMahjong／liguLigu），送出時是 true／false。美國麻將（換三張，第二批）預設關；按鈕下面不放說明（規則只在玩法說明）
export const MJ_TOGGLES: LobbyToggle[] = [
  { key: "diceRule", label: "骰規", on: false },
  { key: "americanMahjong", label: "美國麻將", on: false },
  { key: "liguLigu", label: "嚦咕嚦咕", on: true },
];

/** 這間房開了哪些玩法（大廳列表、等人畫面、牌桌選單、總積分榜、觀戰前房間資訊共用；順序固定 骰規・美麻・無嚦咕、只列有開的，嚦咕嚦咕是「關」才列）。沒帶設定的舊房＝空 */
export function mjRuleTags(rs?: Pick<RoomSettings, "diceRule" | "americanMahjong" | "liguLigu"> | null): string[] {
  return [...(rs?.diceRule ? ["骰規"] : []), ...(rs?.americanMahjong ? ["美麻"] : []), ...(rs?.liguLigu === false ? ["無嚦咕"] : [])];
}
