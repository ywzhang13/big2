// 房卡收益頁的「每張單價」（老闆 2026-12-08：固定單價換算，自己填）。沒有新增資料表欄位，記在這台裝置的瀏覽器（localStorage），
// 欄位的值就是存的值（useSyncExternalStore），重新整理後還在。
// 欄位照原樣留住打的字；不是 0～100000、最多 2 位小數的數字就不換算，欄位下面寫原因（不會偷偷改成別的數字）。
export const PRICE_KEY = "rc-revenue-price-v1";

export type PriceParse = { ok: true; price: number } | { ok: false; reason: "empty" | "bad" };
export function parsePrice(raw: string): PriceParse {
  const t = raw.trim().replace(/,/g, "");
  if (!t) return { ok: false, reason: "empty" };
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return { ok: false, reason: "bad" };
  const n = Number(t);
  return n > 0 && n <= 100000 ? { ok: true, price: n } : { ok: false, reason: "bad" };
}

/** 收到的錢＝加出去的張數 × 單價；單價沒填或格式不對回 null（畫面顯示「請先填單價」） */
export const revenueMoney = (topup: number, p: PriceParse) => (p.ok ? Math.round(topup * p.price * 100) / 100 : null);
export const fmtMoney = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store | null => { try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; } };
const EVT = "rc-revenue-price";
/** 給 useSyncExternalStore：這一頁改了（savePrice 發事件）或別的分頁改了（storage 事件）都通知 */
export function subscribePrice(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === PRICE_KEY) cb(); };
  window.addEventListener(EVT, cb);
  window.addEventListener("storage", onStorage);
  return () => { window.removeEventListener(EVT, cb); window.removeEventListener("storage", onStorage); };
}
export function loadPrice(s: Store | null = store()): string {
  try { return s?.getItem(PRICE_KEY) ?? ""; } catch { return ""; }
}
/** 打的字照存（空的就清掉）；壞的格式也存，重新整理後還看得到自己打了什麼和原因 */
export function savePrice(raw: string, s: Store | null = store()): void {
  try { if (raw.trim()) s?.setItem(PRICE_KEY, raw); else s?.removeItem(PRICE_KEY); } catch { /* 無痕模式寫不進去就算了 */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT));
}
