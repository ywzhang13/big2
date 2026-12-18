// 大廳房間列表的資料（決策 266／269／272）：形狀照阿妍〈大廳-探路〉第六節的 GET /api/lobby/rooms 約定。
// 這一輪還沒接 API，資料來源只有 fetchLobbyRooms 一處（現在是假資料，網址 ?rooms=0|1|3|10 切換間數）；
// 換成真 API 只改 fetchLobbyRooms。排序、狀態字、設定字、按鈕能不能按、連結都是純函式，測試直接呼叫。

export type LobbyGame = "mahjong" | "thirteen" | "big2" | "pickred";
export const LOBBY_GAMES: readonly LobbyGame[] = ["mahjong", "thirteen", "big2", "pickred"];
export const GAME_NAME: Record<LobbyGame, string> = { mahjong: "麻將", thirteen: "十三支", big2: "大老二", pickred: "撿紅點" };

/** 固定 4 格，null＝空位 */
export type LobbySeat = { name: string; avatarUrl: string | null } | null;
type Viewers = { n: number; cap: number };
type Base = { code: string; status: "waiting" | "playing"; seats: LobbySeat[]; viewers: Viewers };
/** 局數進度：等人中＝null；麻將給圈數 */
type HandProgress = { hand: number; total: number } | null;
export type LobbyRoom =
  | (Base & { game: "mahjong"; settings: { totalRounds: number; basePoints: number; fanPoints: number }; progress: { round: number; game: number; totalRounds: number } | null })
  | (Base & { game: "thirteen"; settings: { baseScore: number; mode: "lucky" | "ghost"; totalHands: number }; progress: HandProgress })
  | (Base & { game: "big2"; settings: { baseScore: number; totalHands: number }; progress: HandProgress })
  | (Base & { game: "pickred"; settings: { rounds: number; baseScore: number; double130: boolean }; progress: HandProgress });
export type LobbyRoomsResponse = { rooms: LobbyRoom[]; serverNow: number };

export const seated = (r: LobbyRoom) => r.seats.filter(Boolean).length;
/** 加入：等人中而且還有空位 */
export const canJoin = (r: LobbyRoom) => r.status === "waiting" && seated(r) < 4;
/** 觀戰：還沒滿（cap 由後端給，預設 10） */
export const canWatch = (r: LobbyRoom) => r.viewers.n < r.viewers.cap;

/** 排序：等人中（有空位）→ 滿房 → 開打中；同一組照 API 給的順序（API 已經把新開的排前面） */
const rank = (r: LobbyRoom) => (r.status === "playing" ? 2 : seated(r) < 4 ? 0 : 1);
export function sortRooms(rooms: readonly LobbyRoom[]): LobbyRoom[] {
  return rooms.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
}

/** 狀態字：等人中 2/4｜滿房 4/4｜開打中 第 3/8 局（麻將圈、撿紅點輪） */
export function statusText(r: LobbyRoom): string {
  if (r.status === "playing") {
    if (r.game === "mahjong") return r.progress ? `開打中 第 ${r.progress.round}/${r.progress.totalRounds} 圈` : "開打中";
    const unit = r.game === "pickred" ? "輪" : "局";
    return r.progress ? `開打中 第 ${r.progress.hand}/${r.progress.total} ${unit}` : "開打中";
  }
  const n = seated(r);
  return n < 4 ? `等人中 ${n}/4` : "滿房 4/4";
}

/** 分數設定（小宜規格第 6 節）：每一項一段，畫面用「・」接起來 */
export function settingsParts(r: LobbyRoom): string[] {
  switch (r.game) {
    case "mahjong": return [`底 ${r.settings.basePoints}`, `台 ${r.settings.fanPoints}`, `${r.settings.totalRounds} 圈`];
    case "thirteen": return [`底分 ${r.settings.baseScore}`, r.settings.mode === "ghost" ? "鬼牌模式" : "彩金模式", `${r.settings.totalHands} 局`];
    case "big2": return [`底分 ${r.settings.baseScore}`, `${r.settings.totalHands} 局`];
    case "pickred": return [`底分 ${r.settings.baseScore}`, `${r.settings.rounds} 輪`, ...(r.settings.double130 ? ["130 加倍"] : [])];
  }
}

export const joinHref = (r: Pick<LobbyRoom, "game" | "code">) => `/${r.game}#room=${r.code}`;
export const watchHref = (r: Pick<LobbyRoom, "game" | "code">) => `/${r.game}/watch?code=${r.code}`;

// ---- 假資料（這一輪用；接上 API 後只留給測試和預覽） ----
const S = (...names: string[]): LobbySeat[] => [0, 1, 2, 3].map((i) => (names[i] ? { name: names[i], avatarUrl: null } : null));
const V = (n: number): Viewers => ({ n, cap: 10 });
export const FAKE_ROOMS: LobbyRoom[] = [
  { game: "mahjong", code: "6244", status: "waiting", seats: S("阿瑋", "雀神大叔"), settings: { totalRounds: 4, basePoints: 100, fanPoints: 20 }, progress: null, viewers: V(3) },
  { game: "thirteen", code: "7079", status: "waiting", seats: S("小美", "陳董", "今晚打老虎不睡覺"), settings: { baseScore: 100, mode: "ghost", totalHands: 16 }, progress: null, viewers: V(0) },
  { game: "big2", code: "3518", status: "waiting", seats: S("Kevin"), settings: { baseScore: 5, totalHands: 8 }, progress: null, viewers: V(0) },
  { game: "pickred", code: "9026", status: "waiting", seats: S("阿嬤", "紅中", "小李"), settings: { rounds: 2, baseScore: 10, double130: true }, progress: null, viewers: V(1) },
  { game: "mahjong", code: "1887", status: "waiting", seats: S("林老闆", "阿凱", "大頭", "Vivian"), settings: { totalRounds: 2, basePoints: 300, fanPoints: 50 }, progress: null, viewers: V(2) },
  { game: "mahjong", code: "4402", status: "playing", seats: S("胡一把", "自摸王", "阿珠", "老張"), settings: { totalRounds: 8, basePoints: 1000, fanPoints: 200 }, progress: { round: 2, game: 1, totalRounds: 8 }, viewers: V(10) },
  { game: "thirteen", code: "5508", status: "playing", seats: S("小黑", "Jeff", "阿德", "米粉"), settings: { baseScore: 50, mode: "lucky", totalHands: 8 }, progress: { hand: 3, total: 8 }, viewers: V(4) },
  { game: "big2", code: "2417", status: "playing", seats: S("阿翔", "Amy", "大雄", "胖虎"), settings: { baseScore: 10, totalHands: 16 }, progress: { hand: 11, total: 16 }, viewers: V(0) },
  { game: "pickred", code: "8130", status: "playing", seats: S("阿公", "小玉", "阿福", "招財"), settings: { rounds: 4, baseScore: 5, double130: false }, progress: { hand: 1, total: 4 }, viewers: V(2) },
  { game: "thirteen", code: "3824", status: "playing", seats: S("陳董", "黑桃A", "阿國", "老王"), settings: { baseScore: 200, mode: "lucky", totalHands: 32 }, progress: { hand: 20, total: 32 }, viewers: V(6) },
];
/** 網址 ?rooms=n 取前 n 間（沒帶＝3）；?names=long 四家都換成 8 個字的名字 */
export function fakeRooms(search: string): LobbyRoom[] {
  const q = new URLSearchParams(search);
  const n = Math.max(0, Math.min(FAKE_ROOMS.length, Number(q.get("rooms") ?? 3) || 0));
  const rooms = FAKE_ROOMS.slice(0, n);
  if (q.get("names") !== "long") return rooms;
  const long = ["今晚打老虎不睡覺", "雀神大叔又來了喔", "阿嬤說不要再打了", "十三支之王在這裡"];
  return rooms.map((r) => ({ ...r, seats: r.seats.map((s, i) => (s ? { ...s, name: long[i] } : s)) }));
}

/** 列表資料來源（唯一一處）。接上老柯的 K4 後改成：
 *  const r = await fetch("/api/lobby/rooms", { cache: "no-store" }); if (!r.ok) throw …; return r.json(); */
export async function fetchLobbyRooms(): Promise<LobbyRoomsResponse> {
  return { rooms: fakeRooms(typeof location === "undefined" ? "" : location.search), serverNow: Date.now() };
}
