// 麻將回放存骰規結果（決策 334，老柯 2026-12-24）：回放紀錄 result.diceRule 和當局 settlement.diceRule 同一份
//   P1 骰規開：順子、全紅、豹子、紅豹子 → 放槍胡、自摸各一局，result.diceRule 和 settlement.diceRule 逐欄相同；deltas 也一樣
//   P2 骰規開但沒中、骰規開流局、骰規關骰到紅豹子 → 回放紀錄沒有 diceRule 欄位
//   P3 舊格式紀錄（沒有 diceRule）照樣解得開、摘要照算
//   P4 diceRule 只有骰型、骰子、加台、乘倍四個欄位，不多帶手牌或其他資料；回放紀錄和摘要的其他欄位與沒開骰規時相同
//   P5 存下來的 diceRule 是複本：之後改牌局狀態不會改到紀錄
import { dealTiles, initGame } from "../lib/mahjong/gameLogic";
import { applySettlement } from "../lib/mahjong/events";
import { decodeRecord, stepReplay, summaryOf, type ReplayRecord } from "../lib/mahjong/replay/log";
import type { MahjongGameState, RoomSettings, WinnerEntry } from "../lib/mahjong/gameState";

let failed = 0;
const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  if (!ok) failed++;
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}

type Kind = "discard" | "self_draw" | "draw";
/** 開一局、記下開局，再照 kind 結算，回傳回放紀錄和當局狀態 */
function play(settings: Partial<RoomSettings>, dice: [number, number, number], kind: Kind): { rec: ReplayRecord; s: MahjongGameState } {
  const g = initGame([0, 1, 2, 3].map((i) => ({ id: "p" + i, name: "玩家" + (i + 1) })), { totalRounds: 1, basePoints: 100, fanPoints: 20, ...settings });
  const s = dealTiles(g);
  s.startedAt = "2026-12-24T00:00:00.000Z";
  s.handsCompleted = 0;
  s.dice = dice;
  if (stepReplay(s, 1000) !== null) throw new Error("開局不該回傳紀錄");
  const winTile = s.players[1].hand[0];
  if (kind !== "draw") {
    const w: WinnerEntry = kind === "discard"
      ? { seat: 1, from: 2, winTile, score: { fans: [{ name: "門清", value: 1 }, { name: "平胡", value: 2 }], totalFan: 3 } as WinnerEntry["score"] }
      : { seat: 1, from: null, winTile, score: { fans: [{ name: "自摸", value: 1 }, { name: "門清", value: 1 }], totalFan: 2 } as WinnerEntry["score"] };
    s.winners = [w];
    s.winner = w;
  }
  s.status = "finished";
  applySettlement(s);
  const rec = stepReplay(s, 5000);
  if (!rec) throw new Error("結算後應該回傳紀錄");
  return { rec: JSON.parse(JSON.stringify(rec)) as ReplayRecord, s }; // 照資料庫 jsonb 存取一次
}

// P1：四種骰型 × 放槍、自摸
const KINDS: [string, [number, number, number], string][] = [
  ["順子", [2, 3, 4], "straight"], ["全紅", [1, 4, 4], "all_red"], ["豹子", [5, 5, 5], "triple"], ["紅豹子", [4, 4, 4], "red_triple"],
];
for (const [name, dice, kind] of KINDS) for (const how of ["discard", "self_draw"] as const) {
  const { rec, s } = play({ diceRule: true }, dice, how);
  const d = s.settlement!.diceRule;
  eq([d?.kind, rec.result.diceRule, rec.result.deltas], [kind, d, s.settlement!.deltas],
    `P1 骰規開＋${name}（${dice.join("")}）${how === "discard" ? "放槍" : "自摸"}：result.diceRule＝settlement.diceRule ${JSON.stringify(d)}，deltas 一致`);
}

// P2：沒中、流局、骰規關
{
  const cases: [string, Partial<RoomSettings>, [number, number, number], Kind][] = [
    ["骰規開＋沒中（256）放槍", { diceRule: true }, [2, 5, 6], "discard"],
    ["骰規開＋紅豹子（444）流局", { diceRule: true }, [4, 4, 4], "draw"],
    ["骰規關＋紅豹子（444）放槍", { diceRule: false }, [4, 4, 4], "discard"],
    ["骰規沒設（舊房）＋紅豹子（444）自摸", {}, [4, 4, 4], "self_draw"],
  ];
  for (const [msg, st, dice, how] of cases) {
    const { rec, s } = play(st, dice, how);
    eq(["diceRule" in rec.result, s.settlement!.diceRule ?? null], [false, null], `P2 ${msg}：回放紀錄沒有 diceRule 欄位`);
  }
}

// P3：舊格式紀錄（沒有 diceRule）照樣解得開、摘要照算
{
  const { rec } = play({ diceRule: true }, [4, 4, 4], "discard");
  const old = JSON.parse(JSON.stringify(rec)) as ReplayRecord;
  delete old.result.diceRule;
  let err = "";
  let view, sum;
  try { view = decodeRecord(old); sum = summaryOf(old); } catch (e) { err = String(e); }
  eq([err, view?.result.diceRule ?? null, view?.events.length === old.events.length, sum?.winners[0]?.totalFan], ["", null, true, 3],
    "P3 舊格式（沒有 diceRule）：decodeRecord、summaryOf 都不報錯，解出來沒有 diceRule");
  const v2 = decodeRecord(rec);
  eq(v2.result.diceRule, rec.result.diceRule, "P3 新格式：decodeRecord 原樣帶出 result.diceRule 給前端");
}

// P4：diceRule 只有四個欄位；其他欄位和骰規關的同一局完全一樣
{
  const on = play({ diceRule: true }, [4, 4, 4], "discard").rec;
  const off = play({ diceRule: false }, [4, 4, 4], "discard").rec;
  eq(Object.keys(on.result.diceRule ?? {}).sort(), ["addFan", "dice", "kind", "multiplier"], "P4 diceRule 只有 kind、dice、addFan、multiplier");
  // 兩局各自洗牌，牌不同；比的是欄位結構：只有 result 多 diceRule，其他層的欄位都一樣
  const shape = (r: ReplayRecord) => ({ top: Object.keys(r).sort(), result: Object.keys(r.result).filter((k) => k !== "diceRule").sort(),
    winner: r.result.winners.map((w) => Object.keys(w).sort()), init: Object.keys(r.init).sort(), seat: r.init.seats.map((x) => Object.keys(x).sort()) });
  eq([shape(on), Object.keys(on.result).filter((k) => !Object.keys(off.result).includes(k))], [shape(off), ["diceRule"]],
    "P4 回放紀錄的欄位和骰規關的局一樣，只有 result 多 diceRule（沒多帶手牌或其他資料）");
  eq(Object.keys(summaryOf(on)).sort(), Object.keys(summaryOf(off)).sort(), "P4 列表摘要的欄位不變（沒加 diceRule）");
}

// P5：存的是複本
{
  const g = initGame([0, 1, 2, 3].map((i) => ({ id: "p" + i, name: "P" + i })), { totalRounds: 1, basePoints: 100, fanPoints: 20, diceRule: true });
  const s = dealTiles(g);
  s.startedAt = "2026-12-24T00:00:00.000Z"; s.handsCompleted = 0; s.dice = [4, 4, 4];
  stepReplay(s, 1000);
  const w: WinnerEntry = { seat: 1, from: 2, winTile: s.players[1].hand[0], score: { fans: [{ name: "門清", value: 1 }], totalFan: 1 } as WinnerEntry["score"] };
  s.winners = [w]; s.winner = w; s.status = "finished";
  applySettlement(s);
  const rec = stepReplay(s, 5000)!;
  s.settlement!.diceRule!.dice[0] = 9;
  s.settlement!.diceRule!.addFan = 99;
  eq([rec.result.diceRule?.dice, rec.result.diceRule?.addFan], [[4, 4, 4], 2], "P5 之後改牌局的 settlement.diceRule，回放紀錄不跟著變");
}

console.log(results.join("\n"));
if (failed) process.exit(1);
