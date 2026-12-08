// 房卡收益頁的「每張單價」（老闆 2026-12-08：固定單價換算，自己填）。沒有新增資料表欄位，記在這台裝置的瀏覽器（localStorage），
// 欄位的值就是存的值（useSyncExternalStore），重新整理後還在；存不進去時留在當頁（見 loadPrice 上面的說明）。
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
// 存不進瀏覽器（儲存被封鎖、容量滿、setItem／removeItem 拋錯）時，這次打的字留在當頁記憶體，欄位照樣能改、金額照樣換算，
// 只是重新整理後記不住（畫面提示）。存成功就清掉記憶體，直接讀瀏覽器儲存，別的分頁改了也看得到（審伯 R1）
const NO_STORE = {};
const memo = new WeakMap<object, string>();
export function loadPrice(s: Store | null = store()): string {
  const m = memo.get(s ?? NO_STORE);
  if (m !== undefined) return m;
  try { return s?.getItem(PRICE_KEY) ?? ""; } catch { return ""; }
}
/** 這台裝置記不記得住單價（最近一次存成功＝true；還沒存過也是 true） */
export function priceSaved(s: Store | null = store()): boolean {
  return !memo.has(s ?? NO_STORE);
}
/** 打的字照存（空的就清掉）；壞的格式也存，重新整理後還看得到自己打了什麼和原因。回傳有沒有存進瀏覽器 */
export function savePrice(raw: string, s: Store | null = store()): boolean {
  let saved = false;
  if (s) { try { if (raw.trim()) s.setItem(PRICE_KEY, raw); else s.removeItem(PRICE_KEY); saved = true; } catch { /* 下面留在當頁記憶體 */ } }
  if (saved) memo.delete(s!); else memo.set(s ?? NO_STORE, raw);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT));
  return saved;
}
