// 麻將開房玩法（決策 333／334 第一批）走真的路由：建房帶三個設定、骰規結算進 mj_game_over、嚦咕嚦咕關掉後不能胡
// 牌局 setup／call 照 flow-ligu.ts
import { POST as create } from "../../app/api/mahjong/create/route";
import { POST as discard } from "../../app/api/mahjong/discard/route";
import { POST as action } from "../../app/api/mahjong/action/route";
import { rooms } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import { asSeat, tokens } from "../support/stub-auth";
import type { MahjongGameState, Meld, RoomSettings } from "../../lib/mahjong/gameState";
import { initGame, isAllRoundsComplete } from "../../lib/mahjong/gameLogic";
import type { Tile, TileSuit } from "../../lib/mahjong/tiles";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}\n   預期=${JSON.stringify(e)} 實際=${JSON.stringify(a)}`);
}

// ---------- R 建房 ----------
tokens.tokR = { id: "77777777-0000-4000-8000-000000000000", displayName: "LINE7", pictureUrl: null, isGuest: false };
async function mk(body: object) {
  const r = await create(new Request("http://x", { method: "POST", headers: { authorization: "Bearer tokR" }, body: JSON.stringify({ hostId: "h0", ...body }) }));
  const b = await r.json();
  return { status: r.status, body: b, saved: b.roomId ? (rooms[b.roomId]?.game_state as { roomSettings?: RoomSettings } | null)?.roomSettings : undefined };
}
{
  const a = await mk({ totalRounds: 1, basePoints: 100, fanPoints: 20, diceRule: true, americanMahjong: true, liguLigu: false });
  const want = { totalRounds: 1, basePoints: 100, fanPoints: 20, diceRule: true, americanMahjong: true, liguLigu: false };
  eq([a.status, a.body.roomSettings, a.saved], [200, want, want], "R1 建房帶骰規開、美國麻將開、嚦咕嚦咕關：回應和存進房間的 roomSettings 都有這三個");
  const b = await mk({ totalRounds: 2, basePoints: 50, fanPoints: 10 });
  const old = { totalRounds: 2, basePoints: 50, fanPoints: 10 };
  eq([b.status, b.body.roomSettings, b.saved], [200, old, old], "R2 沒帶設定：roomSettings 和原本一樣只有三個欄位（＝骰規關、美國麻將關、嚦咕嚦咕開）");
  const c = await mk({ totalRounds: 1, basePoints: 100, fanPoints: 20, diceRule: false });
  eq(c.saved, { totalRounds: 1, basePoints: 100, fanPoints: 20, diceRule: false }, "R3 只帶其中一個：只存那一個");
  const before = Object.keys(rooms).length;
  const bad = await Promise.all([{ diceRule: "true" }, { liguLigu: 0 }, { americanMahjong: null }].map((x) => mk({ totalRounds: 1, basePoints: 100, fanPoints: 20, ...x })));
  eq([bad.map((x) => [x.status, x.body.error]), Object.keys(rooms).length], [[[400, "diceRule 只能是 true 或 false"], [400, "liguLigu 只能是 true 或 false"], [400, "americanMahjong 只能是 true 或 false"]], before],
    "R4 設定不是 true／false（字串、數字、null）：400，沒有建出房間");

  // R5（審伯必修）：帶了新開關但圈數沒帶／無效 → 照樣建房，開關和預設的圈數、底、台一起存下（不能回 200 卻丟掉設定）
  const ONE: Record<string, object> = { "只送骰規開": { diceRule: true }, "只送美國麻將開": { americanMahjong: true }, "只送嚦咕關": { liguLigu: false } };
  const ROUNDS: Record<string, object> = { "未帶圈數": {}, "無效圈數3": { totalRounds: 3 }, "有效圈數4": { totalRounds: 4 } };
  for (const [rn, r] of Object.entries(ROUNDS)) for (const [fn, f] of Object.entries(ONE)) {
    const x = await mk({ ...r, ...f });
    const want = { totalRounds: "totalRounds" in r && r.totalRounds === 4 ? 4 : 1, basePoints: 10, fanPoints: 10, ...f };
    eq([x.status, x.body.roomSettings, x.saved], [200, want, want], `R5 ${rn}＋${fn}：200，回應和存檔一致、開關有存下`);
  }
  // R6：沒帶任何新欄位的舊請求（沒帶圈數、圈數無效）→ 和 c4e4676 一樣不存 roomSettings、game_state 是 null
  for (const body of [{}, { totalRounds: 3, basePoints: 100, fanPoints: 20 }]) {
    const x = await mk(body);
    eq([x.status, x.body.roomSettings, rooms[x.body.roomId]?.game_state], [200, undefined, null], `R6 舊請求 ${JSON.stringify(body)}：照原本不存設定`);
  }
  // R7：R5 存下的預設設定拿去開局，牌局照多圈模式跑（1 圈＝4 局，底 10 台 10），不會變 NaN 打不完
  {
    const x = await mk({ liguLigu: false });
    const g = initGame([0, 1, 2, 3].map((i) => ({ id: "p" + i, name: "P" + i })), x.saved as RoomSettings);
    g.roundInfo = { currentRound: 1, currentGame: 4, dealerConsecutive: 0, initialDealerSeat: 0 };
    eq([g.roomSettings, g.playerScores, isAllRoundsComplete(g)], [{ totalRounds: 1, basePoints: 10, fanPoints: 10, liguLigu: false }, [0, 0, 0, 0], false],
      "R7 預設設定開局：有分數和圈局，第 4 局還在判斷是否結束（不是 NaN 卡死）");
  }
}

// ---------- G 牌局 ----------
let nextId = 90000;
const t = (k: string): Tile => ({ id: nextId++, suit: k[0] as TileSuit, rank: parseInt(k.slice(1), 10), display: k });
const tiles = (s: string) => s.split(" ").filter(Boolean).map(t);
const NOT_WAIT = "m1 m1 m3 m4 m6 m7 m8 m9 s1 s3 s5 s9 z1 z2 z3 z6";
const LG16 = "m1 m1 m5 m5 p3 p3 p7 p7 s2 s2 z2 z2 s9 s9 s9 p9"; // 只靠嚦咕嚦咕聽 p9
const WAIT25 = "m3 m4 p1 p2 p3 p4 p5 p6 p7 p8 p9 s1 s2 s3 z1 z1"; // 聽二五萬
function setup(extra: Partial<RoomSettings>, dice: [number, number, number]) {
  const s = {
    roomCode: "T", status: "playing",
    players: [0, 1, 2, 3].map((seat) => ({ id: "p" + seat, name: "P" + seat, seat, hand: tiles(NOT_WAIT), revealed: [] as Meld[], flowers: [] as Tile[], discards: tiles("z7"), isDealer: seat === 0 })),
    wall: tiles(Array(40).fill("m9").join(" ")), currentTurn: 0, lastDiscard: null, dealerSeat: 0, doorSeat: 0, dice,
    prevalentWind: 1, turnCount: 8, hasDrawn: false, isFirstRound: false, isAfterKong: false, stateVersion: 2,
    roomSettings: { totalRounds: 1, basePoints: 100, fanPoints: 20, ...extra },
    roundInfo: { currentRound: 1, currentGame: 1, dealerConsecutive: 0, initialDealerSeat: 0 }, playerScores: [0, 0, 0, 0],
  } as MahjongGameState;
  rooms.R = { id: "R", code: "T", game_state: s, status: "playing" };
  sent.length = 0;
}
async function call(fn: (r: Request) => Promise<Response>, body: object) {
  const r = await fn(new Request("http://x", { method: "POST", headers: asSeat({ roomId: "R", ...body }), body: JSON.stringify({ roomId: "R", ...body }) }));
  return { status: r.status, body: await r.json() };
}
const st = () => rooms.R.game_state as MahjongGameState;
/** seat 摸進 key 後馬上打出它 */
async function giveAndDiscard(seat: number, key: string) {
  const s = st();
  const tile = t(key);
  s.players[seat].hand.push(tile);
  s.currentTurn = seat; s.hasDrawn = true; s.drawnTileId = tile.id; s.lastDiscard = null; s.pendingActions = undefined;
  sent.length = 0;
  return call(discard, { playerId: "p" + seat, tileId: tile.id });
}
const winOffered = (seat: number) => sent.some((e) => e.event === "mj_available_actions" && e.payload.playerSeat === seat && JSON.stringify(e.payload).includes('"win"'))
  || sent.some((e) => e.event === "mj_available_actions" && JSON.stringify(e.payload).includes(`"playerSeat":${seat}`) && JSON.stringify(e.payload).includes('"win"'));

// 骰規開、這局骰到 444（紅豹子）：p1 胡 p2 打的二萬 → mj_game_over 的結算帶 diceRule，金額 (底＋(台＋2)×每台)×2
{
  setup({ diceRule: true }, [4, 4, 4]);
  st().players[1].hand = tiles(WAIT25);
  await giveAndDiscard(2, "m2");
  const r = await call(action, { playerId: "p1", actionType: "win" });
  const over = sent.find((e) => e.event === "mj_game_over")?.payload as { settlement?: { deltas: number[]; diceRule?: unknown; fanTotal: number } } | undefined;
  const fan = st().winners![0].score.totalFan;
  const pay = (100 + (fan + 2) * 20) * 2;
  eq([r.status, over?.settlement?.diceRule, over?.settlement?.deltas, over?.settlement?.fanTotal, st().playerScores],
    [200, { kind: "red_triple", dice: [4, 4, 4], addFan: 2, multiplier: 2 }, [0, pay, -pay, 0], fan + 2, [0, pay, -pay, 0]],
    `G1 骰規開＋444：p1 胡 p2（${fan} 台）→ 結算 (100＋${fan + 2}×20)×2＝${pay}，mj_game_over 帶 diceRule，分數照加`);
}
// 骰規沒設、一樣骰到 444：照原本算，不帶 diceRule
{
  setup({}, [4, 4, 4]);
  st().players[1].hand = tiles(WAIT25);
  await giveAndDiscard(2, "m2");
  await call(action, { playerId: "p1", actionType: "win" });
  const over = sent.find((e) => e.event === "mj_game_over")?.payload as { settlement?: { deltas: number[] } & Record<string, unknown> } | undefined;
  const pay = 100 + st().winners![0].score.totalFan * 20;
  eq([over?.settlement?.deltas, over?.settlement ? "diceRule" in over.settlement : null], [[0, pay, -pay, 0], false], `G2 骰規沒設＋444：照原本 ${pay}，沒有 diceRule`);
}
// 嚦咕嚦咕關：p1 手上嚦咕嚦咕聽 p9，p0 打出 p9 → 沒有胡的選項，硬按胡也不行
{
  setup({ liguLigu: false }, [1, 3, 6]);
  st().players[1].hand = tiles(LG16);
  await giveAndDiscard(0, "p9");
  const offered = winOffered(1);
  const r = await call(action, { playerId: "p1", actionType: "win" });
  eq([offered, r.status >= 400, st().status, st().winners?.length ?? 0], [false, true, "playing", 0], `G3 嚦咕嚦咕關：別家打出 p9 不給胡，按胡被拒（${r.status}），牌局照常`);
}
{
  setup({ liguLigu: true }, [1, 3, 6]);
  st().players[1].hand = tiles(LG16);
  await giveAndDiscard(0, "p9");
  const offered = winOffered(1);
  const r = await call(action, { playerId: "p1", actionType: "win" });
  eq([offered, r.status, st().winners?.[0]?.score.fans.some((f) => f.name === "嚦咕嚦咕" && f.value === 8)], [true, 200, true], "G4 嚦咕嚦咕開：照舊可以胡，8 台");
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
