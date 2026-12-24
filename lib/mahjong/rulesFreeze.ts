// 新玩法凍結開關（回退用，見 .tmp 上線與回退步驟）：正式環境設 MJ_NEW_RULES=freeze 並重新部署後，
//   用到新玩法（骰規開、美國麻將開、嚦咕嚦咕關）的房間不能新建、不能開局／同意、不能打下一局；
//   已經在打的這一局照新版打完（含換牌），打完就停在局間，玩家發起解散或離開，沒人的房由閒置清理收掉。
//   一般規則的房間完全不受影響。沒設或設別的值＝不凍結。
import type { MahjongGameState, RoomSettings } from "./gameState";

type RuleFlags = Pick<RoomSettings, "diceRule" | "americanMahjong" | "liguLigu">;

export function rulesFrozen(env: Record<string, string | undefined> = process.env): boolean {
  return env.MJ_NEW_RULES === "freeze";
}

/** 這組設定有沒有用到新玩法（舊程式 c4e4676 不認得的規則）；沒帶的欄位＝原本玩法 */
export function usesNewRules(rs: Partial<RuleFlags> | null | undefined): boolean {
  return !!rs && (rs.diceRule === true || rs.americanMahjong === true || rs.liguLigu === false);
}

/** 這間房現在被凍結了嗎（開關開著、而且房間用了新玩法） */
export function frozenRoom(s: Pick<MahjongGameState, "roomSettings"> | null | undefined): boolean {
  return rulesFrozen() && usesNewRules(s?.roomSettings);
}

export const FROZEN_CREATE_BODY = {
  error: "新玩法（骰規、美國麻將、嚦咕嚦咕關）暫停中，請用一般規則開房",
  reason: "rules_frozen",
} as const;

export const FROZEN_ROOM_BODY = {
  error: "新玩法暫停中，這間房不能再開新的一局，請離開房間或發起解散；一般規則的房間照常可以玩",
  reason: "rules_frozen",
} as const;
