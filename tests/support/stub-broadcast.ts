// 記下送出的事件；麻將事件照真的規則決定頻道（私人事件走座位頻道），記在 channel
// private（方案 B 卡 K3）：真的程式每一則都送私人頻道（lib/broadcast.ts 的 PRIVATE_CHANNEL），這裡照著記 true；
//   真的程式有沒有帶旗標，由 tests/_broadcast-private.ts 用真的 supabase-js 攔 REST 內容驗
import { routeEvents, withVersion } from "../../lib/mahjong/access";
type Sent = { event: string; payload: Record<string, unknown>; channel?: string; private: true };
export const sent: Sent[] = [];
const priv = <T extends object>(xs: T[]) => xs.map((x) => ({ ...x, private: true as const }));
export async function mjBroadcast(code: string, event: string, payload: Record<string, unknown>, sv?: number) { sent.push(...priv(routeEvents(code, withVersion([{ event, payload }], sv)))); await mjBroadcastHooks.after?.(event, payload); }
/** 測試用（麻將開局確認的交錯，比照審伯 R2）：麻將送出某個廣播之後插進來的事 */
export const mjBroadcastHooks: { after?: (event: string, payload: Record<string, unknown>) => Promise<void> | void } = {};
export async function mjBroadcastBatch(code: string, evs: { event: string; payload: Record<string, unknown>; channel?: string }[], sv?: number) { sent.push(...priv(routeEvents(code, withVersion(evs, sv)))); }
// 大老二的廣播（lib/broadcast.ts）也記在同一份 sent 裡
export async function broadcast(_c: string, event: string, payload: Record<string, unknown>, sv?: number) { const p = sv === undefined ? payload : { ...payload, sv }; sent.push({ event, payload: p, private: true }); await big2BroadcastHooks.after?.(event, p); }
/** 測試用（審伯 R2）：大老二送出某個廣播之後插進來的事（模擬廣播期間別人操作） */
export const big2BroadcastHooks: { after?: (event: string, payload: Record<string, unknown>) => Promise<void> | void } = {};
