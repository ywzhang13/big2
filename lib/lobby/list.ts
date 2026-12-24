// 大廳房間列表（K4，老柯 2026-12-18，決策 266／272）：四款公開、還沒結束的房間，給 GET /api/lobby/rooms 用。
// 回應格式照阿妍 .tmp/lobby-2026-12-18/大廳-探路.md 第六節（老馬照這個做畫面）：
//   { game, code, status: "waiting"|"playing", seats: [{ name, avatarUrl } | null]×4, settings, progress, viewers: { n, cap: 10 } }
// 只讀需要的欄位：牌局狀態只取設定、局數那幾條路徑（不讀手牌、牌牆）；不回帳號編號、玩家編號、房間 id、分數和輸贏。
// 「還沒結束」：等人中（大老二含開局確認 ready_check）＝waiting；開打中、局與局之間（麻將、大老二的 finished）＝playing；
//   整場打完還沒關房的（麻將 gameOver、撿紅點 match.finished、大老二最後一局打完）不列。
// 查詢：四張房間表平行查一次，再平行查座位表＋觀戰表一次（兩趟）；一款查失敗只記錯誤、那款不列，四款都失敗才丟錯。
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { baseScoreOf } from "@/lib/thirteen/flow";
import type { ThirteenSettings } from "@/lib/thirteen/db";

export const LOBBY_GAMES = ["mahjong", "thirteen", "big2", "pickred"] as const;
export type LobbyGame = (typeof LOBBY_GAMES)[number];
export { SPECTATE_CAP } from "./spectateCap";
import { SPECTATE_CAP } from "./spectateCap";

export type LobbySeatView = { name: string; avatarUrl: string | null } | null;
export interface LobbyRoomView {
  game: LobbyGame;
  code: string;
  status: "waiting" | "playing";
  seats: LobbySeatView[];
  settings: Record<string, unknown> | null;
  /** 等人中 null；麻將 { round, game, totalRounds }（圈、圈內第幾局、共幾圈）；其他 { hand, total }（第幾局／共幾局） */
  progress: { hand: number; total: number | null } | { round: number; game: number; totalRounds: number } | null;
  viewers: { n: number; cap: number };
}

/** 一間房在轉成回應前的樣子（id 只在伺服器用來對座位、觀戰；createdAt 排序用） */
interface Row { id: string; createdAt: string; hostId: string | null; view: Omit<LobbyRoomView, "seats" | "viewers">;
  /** 麻將開打中：牌局座位 0～3 各是哪位玩家編號（開局隨機排座位，和入座順序 mj_players.seat 不同；決策 290）。沒有＝照座位表的 seat 放 */
  seatOrder?: string[] }
type Raw = Record<string, unknown>;

const TABLES: Record<LobbyGame, { rooms: string; players: string; select: string; statuses: string[]; toRow: (r: Raw) => Row | null }> = {
  mahjong: {
    rooms: "mj_rooms", players: "mj_players", statuses: ["waiting", "playing", "finished"],
    // p0～p3：牌局座位上的玩家編號（只取 id，不讀手牌；決策 290）
    select: "id, code, status, created_at, host_id, rs:game_state->roomSettings, ri:game_state->roundInfo, over:game_state->gameOver, p0:game_state->players->0->>id, p1:game_state->players->1->>id, p2:game_state->players->2->>id, p3:game_state->players->3->>id",
    toRow: (r) => {
      if (r.over === true) return null; // 整場打完（局與局之間的 finished 照列）
      const rs = r.rs as { totalRounds: number; basePoints: number; fanPoints: number; diceRule?: unknown; liguLigu?: unknown; americanMahjong?: unknown } | null;
      const ri = r.ri as { currentRound: number; currentGame: number } | null;
      const playing = r.status !== "waiting";
      const out = row(r, "mahjong", playing, rs ? {
        totalRounds: rs.totalRounds, basePoints: rs.basePoints, fanPoints: rs.fanPoints,
        // 開房玩法（決策 334）：骰規、嚦咕嚦咕有設才帶，讓列表和觀戰進場前的房間資訊顯示「骰規」「無嚦咕」；沒設的房間和原本一樣
        ...(typeof rs.diceRule === "boolean" ? { diceRule: rs.diceRule } : {}),
        ...(typeof rs.liguLigu === "boolean" ? { liguLigu: rs.liguLigu } : {}),
        // 美國麻將（決策 334 第二批，和美國麻將一起上線）：有設才帶，列表顯示「美麻」
        ...(typeof rs.americanMahjong === "boolean" ? { americanMahjong: rs.americanMahjong } : {}),
      } : null,
        playing && ri && rs ? { round: ri.currentRound, game: ri.currentGame, totalRounds: rs.totalRounds } : null);
      const order = [r.p0, r.p1, r.p2, r.p3];
      if (playing && order.every((x) => typeof x === "string")) out.seatOrder = order as string[];
      return out;
    },
  },
  thirteen: {
    rooms: "th_rooms", players: "th_players", statuses: ["waiting", "playing"],
    select: "id, code, status, created_at, host_id, st:game_state->settings, hand:game_state->handNo",
    toRow: (r) => {
      const st = r.st as ThirteenSettings;
      const playing = r.status === "playing";
      return row(r, "thirteen", playing, { baseScore: baseScoreOf(st), mode: st.mode ?? "lucky", totalHands: st.totalHands },
        playing ? { hand: r.hand as number, total: st.totalHands } : null);
    },
  },
  big2: {
    rooms: "big2_rooms", players: "big2_players", statuses: ["waiting", "ready_check", "playing", "finished"],
    select: "id, code, status, created_at, host_id, total_hands, hand_no, base_score",
    toRow: (r) => {
      const total = r.total_hands as number | null, hand = r.hand_no as number;
      if (r.status === "finished" && total != null && hand >= total) return null; // 最後一局打完（同 isBig2MatchOver）
      const playing = r.status === "playing" || r.status === "finished";
      return row(r, "big2", playing, { baseScore: r.base_score as number, totalHands: total }, playing ? { hand, total } : null);
    },
  },
  pickred: {
    rooms: "pr_rooms", players: "pr_players", statuses: ["waiting", "playing"],
    select: "id, code, status, created_at, host_id, st:game_state->settings, cur:game_state->hand->handNo, hand:game_state->match->handNo, total:game_state->match->totalHands, over:game_state->match->finished",
    toRow: (r) => {
      if (r.over === true) return null;
      const st = r.st as { rounds: number; baseScore: number; double130?: boolean };
      const playing = r.status === "playing" && r.total != null;
      const total = r.total as number;
      return row(r, "pickred", playing, { rounds: st.rounds, baseScore: st.baseScore, double130: st.double130 ?? false },
        // 局號以進行中（或剛結算）這一局 hand.handNo 為準：結算時 match.handNo 已經 +1（recordHand），用它會提前一局（審伯 R1，同 spectateView）
        playing ? { hand: typeof r.cur === "number" ? r.cur : Math.min(r.hand as number, total), total } : null);
    },
  },
};

function row(r: Raw, game: LobbyGame, playing: boolean, settings: LobbyRoomView["settings"], progress: LobbyRoomView["progress"]): Row {
  return { id: r.id as string, createdAt: r.created_at as string, hostId: (r.host_id as string | null) ?? null, view: { game, code: String(r.code), status: playing ? "playing" : "waiting", settings, progress } };
}

async function loadRooms(game: LobbyGame): Promise<Row[]> {
  const t = TABLES[game];
  const { data, error } = await getSupabaseAdmin().from(t.rooms).select(t.select).eq("is_public", true).in("status", t.statuses);
  if (error) throw new Error(`${t.rooms}：${error.message}`);
  return ((data ?? []) as unknown as Raw[]).map(t.toRow).filter((x): x is Row => x !== null);
}

/** 座位：固定 4 格，依座位號放，空位 null（麻將開打中依牌局座位放，和觀戰查房 players[].seat 一致；決策 290） */
async function loadSeats(game: LobbyGame, rows: Row[]): Promise<Map<string, LobbySeatView[]>> {
  const seats = new Map<string, LobbySeatView[]>(rows.map((x) => [x.id, [null, null, null, null]]));
  if (rows.length === 0) return seats;
  const t = TABLES[game];
  const { data, error } = await getSupabaseAdmin().from(t.players).select("room_id, player_id, seat, name, avatar_url").in("room_id", rows.map((x) => x.id));
  if (error) throw new Error(`${t.players}：${error.message}`);
  const order = new Map(rows.flatMap((x) => (x.seatOrder ? [[x.id, x.seatOrder] as const] : [])));
  for (const s of (data ?? []) as { room_id: string; player_id: string; seat: number; name: string; avatar_url: string | null }[]) {
    const list = seats.get(s.room_id);
    const o = order.get(s.room_id);
    const at = o ? o.indexOf(s.player_id) : s.seat; // 牌局裡找不到這位（不該發生）＝不放，免得蓋掉別人的格子
    if (list && at >= 0 && at < 4) list[at] = { name: s.name, avatarUrl: s.avatar_url ?? null };
  }
  return seats;
}

/** 觀戰人數：每間房同意中的不同觀戰者（和 K1 mj_spectate_respond_capped 的算法一樣） */
async function loadViewers(roomIds: string[]): Promise<Map<string, number>> {
  const n = new Map<string, number>();
  if (roomIds.length === 0) return n;
  const { data, error } = await getSupabaseAdmin().from("mj_spectate").select("room_id, spectator_id").eq("status", "approved").in("room_id", roomIds);
  if (error) throw new Error(`mj_spectate：${error.message}`);
  const seen = new Set<string>();
  for (const v of (data ?? []) as { room_id: string; spectator_id: string }[]) {
    const k = `${v.room_id}\0${v.spectator_id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    n.set(v.room_id, (n.get(v.room_id) ?? 0) + 1);
  }
  return n;
}

/** 四款全部公開、還沒結束的房間；等人中排前面，同狀態新開的排前面。
 *  一款的房間或座位讀不到 → 那款不列、記錯誤；四款都沒有完整讀到 → 丟錯（路由回 500、不暫存）（審伯 R2） */
export async function loadLobbyRooms(): Promise<LobbyRoomView[]> {
  // 第一趟：四張房間表；第二趟：各款座位＋觀戰人數（都平行）
  const rooms = await Promise.allSettled(LOBBY_GAMES.map(loadRooms));
  const games = LOBBY_GAMES.flatMap((game, i) => {
    const r = rooms[i];
    if (r.status === "fulfilled") return [{ game, rows: r.value }];
    console.error(`[lobby-rooms] ${game} 讀取失敗（這款先不列）：`, r.reason instanceof Error ? r.reason.message : r.reason);
    return [];
  });
  const [viewersR, ...seatsR] = await Promise.allSettled([
    loadViewers(games.flatMap((g) => g.rows.map((x) => x.id))),
    ...games.map((g) => loadSeats(g.game, g.rows)),
  ]);
  const viewers = viewersR.status === "fulfilled" ? (viewersR.value as Map<string, number>) : new Map<string, number>();
  if (viewersR.status === "rejected") console.error("[lobby-rooms] 觀戰人數讀取失敗（先當 0）：", viewersR.reason instanceof Error ? viewersR.reason.message : viewersR.reason);
  const out: { createdAt: string; room: LobbyRoomView }[] = [];
  let complete = 0;
  games.forEach((g, i) => {
    const s = seatsR[i];
    if (s.status === "rejected") { // 座位讀不到就整款不列（不給出空座位的假象）
      console.error(`[lobby-rooms] ${g.game} 座位讀取失敗（這款先不列）：`, s.reason instanceof Error ? s.reason.message : s.reason);
      return;
    }
    complete++;
    const seats = s.value as Map<string, LobbySeatView[]>;
    for (const x of g.rows) out.push({ createdAt: x.createdAt, room: { ...x.view, seats: seats.get(x.id)!, viewers: { n: viewers.get(x.id) ?? 0, cap: SPECTATE_CAP } } });
  });
  if (complete === 0) throw new Error("四款房間都沒有完整讀到");
  const rank = (r: LobbyRoomView) => (r.status === "waiting" ? 0 : 1);
  return out
    .sort((a, b) => rank(a.room) - rank(b.room) || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .map((x) => x.room);
}

/** 等人中房間的一位（觀戰查房用；伺服器內部才有 playerId、userId） */
export interface WaitingSeat { playerId: string; userId: string | null; seat: number; name: string; avatarUrl: string | null }
/** 單一房間的摘要（觀戰查房用，公開、私人都查；有房號就能看）：狀態、設定摘要、進度和列表同一份（TABLES），畫面上兩邊對得上；
 *  hostSeat＝房主坐哪個座位（座位表裡找不到房主＝null）；seats＝座位表（含 K3 頭像；伺服器內部才有 playerId、userId）。
 *  整場打完、不在、不是列表認得的狀態 → null */
export async function loadRoomSummary(game: LobbyGame, roomId: string): Promise<{
  status: LobbyRoomView["status"]; settings: LobbyRoomView["settings"]; progress: LobbyRoomView["progress"]; hostSeat: number | null; seats: WaitingSeat[];
} | null> {
  const t = TABLES[game];
  const db = getSupabaseAdmin();
  const { data, error } = await db.from(t.rooms).select(t.select).eq("id", roomId).in("status", t.statuses).maybeSingle();
  if (error) throw new Error(`${t.rooms}：${error.message}`);
  const row = data ? t.toRow(data as unknown as Raw) : null;
  if (!row) return null;
  const { data: rows, error: e2 } = await db.from(t.players).select("player_id, user_id, seat, name, avatar_url").eq("room_id", roomId).order("seat", { ascending: true });
  if (e2) throw new Error(`${t.players}：${e2.message}`);
  const seats = ((rows ?? []) as { player_id: string; user_id: string | null; seat: number; name: string; avatar_url: string | null }[])
    .map((p) => ({ playerId: p.player_id, userId: p.user_id ?? null, seat: p.seat, name: p.name, avatarUrl: p.avatar_url ?? null }));
  return { status: row.view.status, settings: row.view.settings, progress: row.view.progress,
    hostSeat: seats.find((p) => p.playerId === row.hostId)?.seat ?? null, seats };
}

/** 觀戰查房（B1，決策 283）：這間房「等人中」時回摘要（同 loadRoomSummary），不是等人中（開打、打完、不在）回 null */
export async function loadWaitingRoom(game: LobbyGame, roomId: string) {
  const r = await loadRoomSummary(game, roomId);
  return r && r.status === "waiting" ? r : null;
}

// 每台伺服器暫存 3 秒（內容和誰在問無關）（審伯 R3）：
//   查詢還沒完成 → 不論等多久，後來的請求都共用同一個查詢；完成後才開始算 3 秒；查失敗立刻清掉，下一個請求重查
const CACHE_MS = 3000;
/** 測試用：換時鐘、換查詢（正式不動） */
export const lobbyCacheHooks: { now: () => number; load: () => Promise<LobbyRoomView[]> } = { now: () => Date.now(), load: loadLobbyRooms };
let cache: { rooms: Promise<LobbyRoomView[]>; doneAt: number | null } | null = null;
export function cachedLobbyRooms(): Promise<LobbyRoomView[]> {
  if (cache && (cache.doneAt === null || lobbyCacheHooks.now() - cache.doneAt < CACHE_MS)) return cache.rooms;
  const entry: { rooms: Promise<LobbyRoomView[]>; doneAt: number | null } = { rooms: lobbyCacheHooks.load(), doneAt: null };
  cache = entry;
  entry.rooms.then(() => { entry.doneAt = lobbyCacheHooks.now(); }, () => { if (cache === entry) cache = null; });
  return entry.rooms;
}
/** 測試用：清掉暫存 */
export function resetLobbyRoomsCache(): void {
  cache = null;
}
