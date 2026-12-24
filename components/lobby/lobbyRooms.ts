// 大廳房間列表的資料（決策 266／269／272／274）：形狀照老柯 K4 的 GET /api/lobby/rooms（lib/lobby/list.ts）。
// 資料來源只有 fetchLobbyRooms 一處；回應先經 toLobbyRooms 轉換（格式不對的房間略過，不讓整個列表壞掉）。
// 排序、狀態字、設定字、按鈕能不能按、連結都是純函式，測試直接呼叫。
import { mjRuleTags } from "@/components/mahjong/mjLobbySections";
import { mjFetch } from "@/lib/account/clientAuth";

export type LobbyGame = "mahjong" | "thirteen" | "big2" | "pickred";
export const LOBBY_GAMES: readonly LobbyGame[] = ["mahjong", "thirteen", "big2", "pickred"];
export const GAME_NAME: Record<LobbyGame, string> = { mahjong: "麻將", thirteen: "十三支", big2: "大老二", pickred: "撿紅點" };

/** 固定 4 格，null＝空位 */
export type LobbySeat = { name: string; avatarUrl: string | null } | null;
type Viewers = { n: number; cap: number };
type Base = { code: string; status: "waiting" | "playing"; seats: LobbySeat[]; viewers: Viewers };
/** 局數進度：等人中＝null；撿紅點以「局」計（total＝輪×4）；total 可能沒有 */
type HandProgress = { hand: number; total: number | null } | null;
export type LobbyRoom =
  // 麻將：沒有有效圈數設定的房，settings 是 null
  | (Base & { game: "mahjong"; settings: { totalRounds: number; basePoints: number; fanPoints: number; diceRule?: boolean; americanMahjong?: boolean; liguLigu?: boolean } | null; progress: { round: number; game: number; totalRounds: number } | null })
  | (Base & { game: "thirteen"; settings: { baseScore: number; mode: "lucky" | "ghost"; totalHands: number }; progress: HandProgress })
  | (Base & { game: "big2"; settings: { baseScore: number; totalHands: number | null }; progress: HandProgress })
  | (Base & { game: "pickred"; settings: { rounds: number; baseScore: number; double130: boolean }; progress: HandProgress });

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

/** 狀態字：等人中 2/4｜滿房 4/4｜開打中 第 3/8 局（麻將圈；撿紅點也是局，總局數＝輪×4） */
export function statusText(r: LobbyRoom): string {
  if (r.status === "playing") {
    if (r.game === "mahjong") return r.progress ? `開打中 第 ${r.progress.round}/${r.progress.totalRounds} 圈` : "開打中";
    if (!r.progress) return "開打中";
    return r.progress.total ? `開打中 第 ${r.progress.hand}/${r.progress.total} 局` : `開打中 第 ${r.progress.hand} 局`;
  }
  const n = seated(r);
  return n < 4 ? `等人中 ${n}/4` : "滿房 4/4";
}

/** 分數設定（小宜規格第 6 節）：每一項一段，畫面用「・」接起來。
 *  withRules＝麻將的玩法標示（骰規、美麻、無嚦咕）要不要接在後面：觀戰前房間資訊照舊接；大廳列表傳 false，標示改由 ruleParts 放在房號後面（決策 350） */
export function settingsParts(r: LobbyRoom, withRules = true): string[] {
  switch (r.game) {
    case "mahjong": return r.settings ? [`底 ${r.settings.basePoints}`, `台 ${r.settings.fanPoints}`, `${r.settings.totalRounds} 圈`, ...(withRules ? mjRuleTags(r.settings) : [])] : []; // 骰規、美麻、無嚦咕：伺服器有給這些欄位才會出現（決策 334）
    case "thirteen": return [`底分 ${r.settings.baseScore}`, r.settings.mode === "ghost" ? "鬼牌模式" : "彩金模式", `${r.settings.totalHands} 局`];
    case "big2": return [`底分 ${r.settings.baseScore}`, ...(r.settings.totalHands ? [`${r.settings.totalHands} 局`] : [])];
    case "pickred": return [`底分 ${r.settings.baseScore}`, `${r.settings.rounds} 輪`, ...(r.settings.double130 ? ["130 加倍"] : [])];
  }
}

/** 玩法標示（決策 350）：麻將回 mjRuleTags（骰規、美麻、無嚦咕，只列有開的），其他三款沒有 */
export function ruleParts(r: LobbyRoom): string[] {
  return r.game === "mahjong" ? mjRuleTags(r.settings) : [];
}

export const joinHref = (r: Pick<LobbyRoom, "game" | "code">) => `/${r.game}#room=${r.code}`;
export const watchHref = (r: Pick<LobbyRoom, "game" | "code">) => `/${r.game}/watch?code=${r.code}`;

// ---- 假資料（只給測試和截圖用，畫面不讀） ----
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
  { game: "pickred", code: "8130", status: "playing", seats: S("阿公", "小玉", "阿福", "招財"), settings: { rounds: 4, baseScore: 5, double130: false }, progress: { hand: 1, total: 16 }, viewers: V(2) },
  { game: "thirteen", code: "3824", status: "playing", seats: S("陳董", "黑桃A", "阿國", "老王"), settings: { baseScore: 200, mode: "lucky", totalHands: 32 }, progress: { hand: 20, total: 32 }, viewers: V(6) },
];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isGame = (v: unknown): v is LobbyGame => LOBBY_GAMES.includes(v as LobbyGame);
function toSeat(v: unknown): LobbySeat {
  if (!isObj(v) || typeof v.name !== "string") return null;
  return { name: v.name, avatarUrl: typeof v.avatarUrl === "string" && v.avatarUrl ? v.avatarUrl : null };
}
/** API 回應 → 列表資料。外層不對就丟錯（畫面留上一次的）；單間房格式不對就略過那間。
 *  座位補滿 4 格；觀戰 cap 沒給當 10；設定不是物件的（麻將可能是 null）照原樣交給 settingsParts 處理 */
export function toLobbyRooms(json: unknown): LobbyRoom[] {
  if (!isObj(json) || !Array.isArray(json.rooms)) throw new Error("bad_lobby_response");
  const out: LobbyRoom[] = [];
  for (const r of json.rooms as unknown[]) {
    if (!isObj(r) || !isGame(r.game) || typeof r.code !== "string" || (r.status !== "waiting" && r.status !== "playing") || !Array.isArray(r.seats)) continue;
    if (r.game !== "mahjong" && !isObj(r.settings)) continue; // 只有麻將允許沒有設定
    const v = isObj(r.viewers) ? r.viewers : {};
    const seats = [0, 1, 2, 3].map((i) => toSeat((r.seats as unknown[])[i]));
    const viewers = { n: typeof v.n === "number" ? v.n : 0, cap: typeof v.cap === "number" ? v.cap : 10 };
    out.push({ ...r, settings: isObj(r.settings) ? r.settings : null, progress: isObj(r.progress) ? r.progress : null, seats, viewers } as LobbyRoom);
  }
  return out;
}

/** 列表資料來源（唯一一處）：帶登入 token 問 /api/lobby/rooms；各款大廳帶 game 只拿那一款。
 *  401／500／網路斷：丟錯，由 useLobbyRooms 決定顯示上一次的或「目前沒有房間」 */
export async function fetchLobbyRooms(game?: LobbyGame): Promise<LobbyRoom[]> {
  const res = await mjFetch(`/api/lobby/rooms${game ? `?game=${game}` : ""}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`lobby_rooms_${res.status}`);
  return toLobbyRooms(await res.json());
}
