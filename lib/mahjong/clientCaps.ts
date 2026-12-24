// 麻將前端能力標頭（決策 334 上線門檻，審伯上版總審必修 1，老柯 2026-12-24）：
//   正式版 c4e4676 的前端不認得換三張（不接 mj_swap、不送 swap API），沒重新整理的舊分頁進到美國麻將房會卡在換牌、沒有任何操作。
//   新前端每個麻將請求都帶 MJ_CLIENT_HEADER: MJ_CLIENT_CAPS（hooks/useMahjong.ts 的 api()）；美國麻將房在「房主按開始」「同意開局」「下一局」
//   三個時間點檢查，四家都是新版才開得了局，舊分頁回 409 client_outdated（請他重新整理）。
// 這支前後端共用，只放常數和純函式，不 import 任何伺服器程式。
export const MJ_CLIENT_HEADER = "x-mj-client";
export const MJ_CLIENT_SWAP = "swap1";
/** 新前端送的值（以後多了新能力就用逗號接在後面） */
export const MJ_CLIENT_CAPS = MJ_CLIENT_SWAP;

/** 這個請求的前端看不看得懂換三張 */
export function clientCanSwap(request: Request): boolean {
  const v = request.headers.get(MJ_CLIENT_HEADER) ?? "";
  return v.split(",").map((x) => x.trim()).includes(MJ_CLIENT_SWAP);
}

export const OUTDATED_BODY = { error: "client_outdated", reason: "client_outdated", message: "這房是美國麻將，請重新整理網頁換成新版再開始" } as const;
