// 回放結算畫面顯示骰規（決策 334）：resultAt 組給 MjResultMobile 的資料，和當局真牌局給結算畫面的一樣
//   V1 骰規開＋四種骰型 × 放槍／自摸：settlement.diceRule、fanTotal、deltas 和當局 settlement 一樣；畫面「共 N 台」（winFanTotal）和真牌局一樣
//   V2 紅豹子放槍、基本 10 台：回放畫面共 12 台、贏 680
//   V3 沒中、流局、骰規關、舊房、舊格式紀錄：settlement 沒有 diceRule，fanTotal＝各家基本台數相加（和改前一樣）
//   V4 winners 的 totalFan 維持基本台數（加台只在 winFanTotal 加一次，不會變 14）
import { dealTiles, initGame } from "../lib/mahjong/gameLogic";
import { applySettlement } from "../lib/mahjong/events";
import { decodeRecord, replayFrames, stepReplay, type ReplayRecord } from "../lib/mahjong/replay/log";
import type { MahjongGameState, RoomSettings, WinnerEntry } from "../lib/mahjong/gameState";
import { resultAt } from "../components/mahjong/replay/replayView";
import { winFanTotal } from "../components/mahjong/MjResultMobile";

let failed = 0;
const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  if (!ok) failed++;
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}

type Kind = "discard" | "self_draw" | "draw";
/** 開一局、走真的結算再存回放（同 _mj-replay-dice 的做法），base＝胡家基本台數 */
function play(settings: Partial<RoomSettings>, dice: [number, number, number], kind: Kind, base = 10): { rec: ReplayRecord; s: MahjongGameState } {
  const g = initGame([0, 1, 2, 3].map((i) => ({ id: "p" + i, name: "玩家" + (i + 1) })), { totalRounds: 1, basePoints: 100, fanPoints: 20, ...settings });
  const s = dealTiles(g);
  s.startedAt = "2026-12-24T00:00:00.000Z";
  s.handsCompleted = 0;
  s.dice = dice;
  if (stepReplay(s, 1000) !== null) throw new Error("開局不該回傳紀錄");
  const winTile = s.players[1].hand[0];
  if (kind !== "draw") {
    const w: WinnerEntry = { seat: 1, from: kind === "discard" ? 2 : null, winTile, score: { fans: kind === "discard" ? [{ name: "門清", value: base }] : [{ name: "自摸", value: 1 }, { name: "門清", value: base - 1 }], totalFan: base } as WinnerEntry["score"] };
    s.winners = [w];
    s.winner = w;
  }
  s.status = "finished";
  applySettlement(s);
  const rec = stepReplay(s, 5000);
  if (!rec) throw new Error("結算後應該回傳紀錄");
  return { rec: JSON.parse(JSON.stringify(rec)) as ReplayRecord, s };
}
function view(rec: ReplayRecord) {
  const v = decodeRecord(rec);
  return resultAt(v, replayFrames(v));
}

// V1：四種骰型 × 放槍、自摸
for (const [name, dice] of [["順子", [2, 3, 4]], ["全紅", [1, 4, 4]], ["豹子", [5, 5, 5]], ["紅豹子", [4, 4, 4]]] as const) for (const how of ["discard", "self_draw"] as const) {
  const { rec, s } = play({ diceRule: true }, [...dice], how);
  const r = view(rec), live = s.settlement!;
  eq([r.settlement.diceRule, r.settlement.fanTotal, r.settlement.deltas, winFanTotal(r.winner.score.totalFan, r.settlement)],
    [live.diceRule, live.fanTotal, live.deltas, winFanTotal(s.winner!.score.totalFan, live)],
    `V1 ${name}${how === "discard" ? "放槍" : "自摸"}：回放結算的骰規、總台數、輸贏、畫面「共 N 台」和當局一樣（${live.fanTotal} 台）`);
}

// V2：老闆截圖那一局的數字
{
  const { rec } = play({ diceRule: true }, [4, 4, 4], "discard");
  const r = view(rec);
  eq([r.settlement.diceRule?.kind, winFanTotal(r.winner.score.totalFan, r.settlement), r.settlement.diceRule?.multiplier, r.settlement.deltas[1]],
    ["red_triple", 12, 2, 680], "V2 紅豹子放槍、基本 10 台：回放畫面共 12 台、×2、贏 680");
  eq(r.winner.score.totalFan, 10, "V4 winners 的 totalFan 維持基本 10 台（加台只由 winFanTotal 加一次，不會變 14）");
}

// V3：沒有骰規結果的局，和改前一樣
{
  const cases: [string, Partial<RoomSettings>, [number, number, number], Kind][] = [
    ["骰規開＋沒中放槍", { diceRule: true }, [2, 5, 6], "discard"],
    ["骰規開＋紅豹子流局", { diceRule: true }, [4, 4, 4], "draw"],
    ["骰規關＋紅豹子放槍", { diceRule: false }, [4, 4, 4], "discard"],
    ["舊房（沒設骰規）＋紅豹子自摸", {}, [4, 4, 4], "self_draw"],
  ];
  for (const [msg, st, dice, how] of cases) {
    const { rec } = play(st, dice, how);
    const r = view(rec);
    const base = rec.result.winners.reduce((n, w) => n + w.totalFan, 0);
    eq(["diceRule" in r.settlement, r.settlement.fanTotal, r.settlement.deltas], [false, base, rec.result.deltas], `V3 ${msg}：沒有 diceRule，總台數＝基本台數 ${base}，輸贏照紀錄`);
  }
  // V5：沒有骰規結果時，settlement 和改前（c4e4676）的寫法逐字相同
  for (const [msg, st, dice, how] of cases) {
    const { rec } = play(st, dice, how);
    const r = view(rec).settlement, x = rec.result;
    const before = { deltas: x.deltas, reason: x.reason, fanTotal: x.winners.reduce((n, w) => n + w.totalFan, 0), paymentPerPlayer: 0 };
    eq(JSON.stringify(r), JSON.stringify(before), `V5 ${msg}：settlement 和改前輸出逐字相同`);
  }
  // 上線前的舊紀錄：拿掉 diceRule 欄位
  const { rec } = play({ diceRule: true }, [4, 4, 4], "discard");
  delete (rec.result as { diceRule?: unknown }).diceRule;
  const r = view(rec);
  eq(["diceRule" in r.settlement, r.settlement.fanTotal, winFanTotal(r.winner.score.totalFan, r.settlement)], [false, 10, 10], "V3 舊格式紀錄（沒有 diceRule）：照舊顯示基本台數，不報錯");
}

console.log(results.join("\n"));
console.log(`\n${results.length - failed}/${results.length} 通過`);
if (failed) process.exit(1);
