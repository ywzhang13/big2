// 美國麻將上線門檻（審伯上版總審必修 1、2，老柯 2026-12-24）：舊前端擋開局、換牌總開關（回退用）
//   C1 新版房主＋舊版玩家：房主發起成功；舊版玩家按同意 409 client_outdated、不算進同意，這一輪開不了局；他重新整理（帶標頭）後同意 → 開局進入換牌
//   C2 舊版房主（例如等人頁跨部署沒重新整理）：美國麻將房按開始 409，不會發起
//   C3 下一局：舊版按同意 409、不記進 nextGameReady；新版照常
//   C4 沒開美國麻將的房：舊版（沒有標頭）開始、同意、下一局都和以前一樣
//   C5 總開關 MJ_AMERICAN_SWAP=off：正在換的照常換完（排空）；新開的局、下一局都不換牌，也不再擋舊版
//   C6 新玩法凍結 MJ_NEW_RULES=freeze（回退用）：新玩法不能建房、開局、同意、下一局；正在換的照常換完；一般規則不受影響；拿掉開關就恢復
import { POST as startRoute } from "../../app/api/mahjong/start/route";
import { POST as confirmRoute } from "../../app/api/mahjong/start-confirm/route";
import { POST as nextGame } from "../../app/api/mahjong/next-game/route";
import { POST as swapRoute } from "../../app/api/mahjong/swap/route";
import { POST as createRoute } from "../../app/api/mahjong/create/route";
import { tokens } from "../support/stub-auth";
import { rooms } from "../support/stub-db";
import { sent } from "../support/stub-broadcast";
import { paceClock } from "../../lib/mahjong/pace";
import { seatRng } from "../../lib/mahjong/gameLogic";
import { MJ_CLIENT_CAPS, MJ_CLIENT_HEADER } from "../../lib/mahjong/clientCaps";
import type { MahjongGameState, RoomSettings } from "../../lib/mahjong/gameState";

const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`);
}
let now = Date.parse("2026-12-24T12:00:00Z");
paceClock.now = () => now;
paceClock.sleep = async (ms: number) => { now += ms; };
seatRng.next = () => 0.999999;

/** fresh＝新前端（帶能力標頭）；false＝正式版 c4e4676 的舊前端（沒有這個標頭） */
async function call(fn: (r: Request) => Promise<Response>, body: { playerId: string } & Record<string, unknown>, fresh: boolean) {
  const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer as:${body.playerId}` };
  if (fresh) headers[MJ_CLIENT_HEADER] = MJ_CLIENT_CAPS;
  const r = await fn(new Request("http://x", { method: "POST", headers, body: JSON.stringify({ roomId: "R", ...body }) }));
  return { status: r.status, body: await r.json() };
}
const st = () => rooms.R.game_state as MahjongGameState;
function lobby(settings: Partial<RoomSettings>) {
  rooms.R = { id: "R", code: "T", status: "waiting", host_id: "p0", game_state: { roomSettings: { totalRounds: 4, basePoints: 100, fanPoints: 20, ...settings } } as unknown as MahjongGameState };
  sent.length = 0;
}
/** 開局：房主發起，三家同意；fresh[k]＝第 k 家是不是新前端。回傳每一步的狀態碼 */
async function open(fresh: boolean[]) {
  const s = await call(startRoute, { playerId: "p0" }, fresh[0]);
  const codes = [s.status];
  const id = s.body.confirm?.id;
  for (const k of [1, 2, 3]) codes.push((await call(confirmRoute, { playerId: "p" + k, confirmId: id }, fresh[k])).status);
  return { codes, id, start: s.body };
}
function finishHand() {
  const s = st();
  s.status = "finished"; rooms.R.status = "finished";
  delete s.swap;
  s.winners = [{ seat: 0, score: { fans: [], totalFan: 1 } }] as MahjongGameState["winners"]; s.winner = s.winners![0];
  s.nextGameReady = [];
}

// ---------- C1 新版房主＋舊版玩家 ----------
{
  lobby({ americanMahjong: true });
  const r = await open([true, true, false, true]);
  const old = await call(confirmRoute, { playerId: "p2", confirmId: r.id }, false);
  const lobbyState = rooms.R.game_state as unknown as { startConfirm?: { readyIds: string[] } };
  eq([r.codes, old.body.error, rooms.R.status, lobbyState.startConfirm?.readyIds.includes("p2"), st().swap ?? null],
    [[200, 200, 409, 200], "client_outdated", "waiting", false, null],
    "C1 新版房主＋舊版 seat2：房主發起 200；舊版同意 409 client_outdated、不算進同意；另外兩家同意了也開不了局（還在等人、沒有換牌）");
  const again = await call(confirmRoute, { playerId: "p2", confirmId: r.id }, true);
  eq([again.status, rooms.R.status, st().swap?.phase], [200, "playing", "pick"], "C1 舊版玩家重新整理（換成新版）後同意 → 開局，進入換牌");
}

// ---------- C2 舊版房主 ----------
{
  lobby({ americanMahjong: true });
  const s = await call(startRoute, { playerId: "p0" }, false);
  const lobbyState = rooms.R.game_state as unknown as { startConfirm?: unknown };
  eq([s.status, s.body.error, lobbyState.startConfirm ?? null, rooms.R.status], [409, "client_outdated", null, "waiting"], "C2 舊版房主按開始（美國麻將房）：409 client_outdated，不發起確認");
}

// ---------- C3 下一局 ----------
{
  lobby({ americanMahjong: true });
  await open([true, true, true, true]);
  finishHand();
  const oldReady = await call(nextGame, { playerId: "p1" }, false);
  eq([oldReady.status, oldReady.body.error, st().nextGameReady], [409, "client_outdated", []], "C3 下一局：舊版按同意 409、不記進 nextGameReady");
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k }, true);
  eq([st().status, st().swap?.phase], ["playing", "pick"], "C3 下一局：四家新版同意 → 開局、換牌");
}

// ---------- C4 沒開美國麻將 ----------
{
  lobby({});
  const r = await open([false, false, false, false]);
  eq([r.codes, rooms.R.status, st().swap ?? null], [[200, 200, 200, 200], "playing", null], "C4 沒開美國麻將：四家舊版開始、同意都照常，開局");
  finishHand();
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k }, false);
  eq(st().status, "playing", "C4 沒開美國麻將：舊版下一局照常");
}

// ---------- C5 總開關關掉（回退前排空） ----------
{
  lobby({ americanMahjong: true });
  await open([true, true, true, true]);
  eq(st().swap?.phase, "pick", "C5 總開關開著：開局進入換牌");
  process.env.MJ_AMERICAN_SWAP = "off";
  now = st().swap!.deadline + 30 * 60_000; // 正在換的：時間到由請求補完
  const drain = await call(swapRoute, { playerId: "p1", action: "timeout" }, true);
  eq([drain.body.phase, st().swap ?? null, st().swapDone?.rounds], ["done", null, 1], "C5 關掉後正在換的照常換完（一個請求補完、莊家決定超時＝不換），沒有殘留 swap");
  finishHand();
  sent.length = 0;
  const oldReady = await call(nextGame, { playerId: "p0" }, false);
  for (const k of [1, 2, 3]) await call(nextGame, { playerId: "p" + k }, true);
  eq([oldReady.status, st().status, st().swap ?? null, sent.some((e) => e.event === "mj_swap")], [200, "playing", null, false],
    "C5 關掉後下一局：舊版也能按同意、開局不換牌（美國麻將設定還在，只是不換）");
  lobby({ americanMahjong: true });
  const r = await open([false, false, false, false]);
  eq([r.codes, rooms.R.status, st().swap ?? null], [[200, 200, 200, 200], "playing", null], "C5 關掉後新開的美國麻將房：舊版四家也能開局，不換牌");
  delete process.env.MJ_AMERICAN_SWAP;
}

// ---------- C6 新玩法凍結（回退前：擋新建房、首次開局、同意、下一局，排空受影響的牌局） ----------
{
  // 凍結前就開好的美國麻將局（正在換牌），和一間凍結前已在倒數開局確認的嚦咕關房
  lobby({ americanMahjong: true });
  await open([true, true, true, true]);
  const playingAmerican = rooms.R;
  process.env.MJ_NEW_RULES = "freeze";

  tokens.tokC6 = { id: "66666666-0000-4000-8000-000000000000", displayName: "C6", pictureUrl: null, isGuest: false };
  const mk = async (flags: object) => {
    const before = Object.keys(rooms).length;
    const r = await createRoute(new Request("http://x", { method: "POST", headers: { authorization: "Bearer tokC6" }, body: JSON.stringify({ hostId: "h6", totalRounds: 1, basePoints: 100, fanPoints: 20, ...flags }) }));
    const b = await r.json();
    return [r.status, b.reason ?? null, Object.keys(rooms).length - before];
  };
  eq(await Promise.all([{ diceRule: true }, { americanMahjong: true }, { liguLigu: false }].map(mk)),
    [[409, "rules_frozen", 0], [409, "rules_frozen", 0], [409, "rules_frozen", 0]], "C6 凍結中建房：骰規開／美國麻將開／嚦咕嚦咕關 都 409 rules_frozen，沒建出房間");
  eq([await mk({}), await mk({ diceRule: false, americanMahjong: false, liguLigu: true })],
    [[200, null, 1], [200, null, 1]], "C6 凍結中建房：沒帶設定、或三個都是原本玩法（前端預設值）照常 200");

  // 首次開局：新玩法的等人房按開始 409、不發起；一般房照常
  for (const settings of [{ diceRule: true }, { liguLigu: false }, { americanMahjong: true }]) {
    lobby(settings);
    const s = await call(startRoute, { playerId: "p0" }, true);
    const lobbyState = rooms.R.game_state as unknown as { startConfirm?: unknown };
    eq([s.status, s.body.reason, lobbyState.startConfirm ?? null, rooms.R.status], [409, "rules_frozen", null, "waiting"], `C6 凍結中 ${Object.keys(settings)[0]} 房按開始：409，不發起確認`);
  }
  lobby({});
  eq((await open([true, true, true, true])).codes, [200, 200, 200, 200], "C6 凍結中一般規則房：開始、同意照常");

  // 凍結前已經在倒數的開局確認：同意 409、不算，這一輪開不成
  delete process.env.MJ_NEW_RULES;
  lobby({ liguLigu: false });
  const pre = await call(startRoute, { playerId: "p0" }, true);
  process.env.MJ_NEW_RULES = "freeze";
  const agrees = [];
  for (const k of [1, 2, 3]) agrees.push((await call(confirmRoute, { playerId: "p" + k, confirmId: pre.body.confirm?.id }, true)).status);
  const cs = rooms.R.game_state as unknown as { startConfirm?: { readyIds: string[] } };
  eq([pre.status, agrees, rooms.R.status, cs.startConfirm?.readyIds ?? []], [200, [409, 409, 409], "waiting", ["p0"]], "C6 凍結前已在倒數的嚦咕關房：凍結後三家同意都 409、不算進同意，開不成局");

  // 凍結前已開局、正在換牌的美國麻將房：換牌照常換完，這一局打完後下一局 409（停在局間，等玩家解散／離開）
  rooms.R = playingAmerican;
  now = st().swap!.deadline + 30 * 60_000;
  const drain = await call(swapRoute, { playerId: "p1", action: "timeout" }, true);
  eq([drain.body.phase, st().swap ?? null], ["done", null], "C6 凍結中正在換的照常換完，沒有殘留 swap");
  finishHand();
  const nexts = [];
  for (const k of [0, 1, 2, 3]) nexts.push((await call(nextGame, { playerId: "p" + k }, true)).status);
  eq([nexts, st().nextGameReady, st().status, rooms.R.status], [[409, 409, 409, 409], [], "finished", "finished"], "C6 凍結中美國麻將房下一局：四家都 409、不記同意，停在局間不開新局");

  // 一般規則房的下一局照常
  lobby({});
  await open([true, true, true, true]);
  finishHand();
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k }, true);
  eq(st().status, "playing", "C6 凍結中一般規則房：下一局照常");

  // 拿掉開關（決定不回退、往前修）：停在局間的新玩法房可以繼續
  rooms.R = playingAmerican;
  process.env.MJ_NEW_RULES = "";
  for (const k of [0, 1, 2, 3]) await call(nextGame, { playerId: "p" + k }, true);
  eq([st().status, st().swap?.phase], ["playing", "pick"], "C6 拿掉凍結開關：停在局間的美國麻將房下一局照常開、照常換牌");
  delete process.env.MJ_NEW_RULES;
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
