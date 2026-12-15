"use client";
// 把這一場的聊天、互動餵進共用聊天室清單（chatLog），進房、回前景、網路恢復時讀歷史（照麻將 MjChatLog 的 useMjChatFeed，歷史網址由遊戲傳進來）。
//   ・聊天：lib/social/chatClient 收到（通過這一場的檢查、去重）的每一則 → addChatMessage
//   ・互動：lib/social/fx/transport 收到的每一次 → addChatEffect（互動不存伺服器，只有在場時收到的）
//   ・送出時房間剛好關掉（410）→ 聊天室顯示「房間已關閉」
// 回傳 retry（讀不到歷史時「重試」）。觀戰（第二階段、十三支目前沒有觀戰頁）不在這裡
import { useEffect, useRef, useState } from "react";
import { mjFetch } from "@/lib/mahjong/clientAuth";
import { subscribeSocialChat, subscribeSocialChatClosed } from "@/lib/social/chatClient";
import { FX_LABEL } from "@/lib/social/fx";
import { subscribeSocialFx } from "@/lib/social/fx/transport";
import type { ChatMessage } from "@/lib/social/events";
import { addChatEffect, addChatMessage, bindChatLog, loadChatHistory, markChatLogClosed, type HistoryResult } from "./chatLog";

/** emptyOn403＝沒權限讀紀錄（觀戰者還沒被同意、全部被收回）當成沒有紀錄：照樣列之後即時收到的，不顯示「聊天暫時無法載入」 */
export async function fetchChatHistory(url: string, emptyOn403 = false): Promise<HistoryResult> {
  const r = await mjFetch(url);
  if (r.status === 404) return { ok: false, reason: "closed" };
  if (r.status === 403 && emptyOn403) return { ok: true, messages: [] };
  if (!r.ok) return { ok: false, reason: "failed" };
  const b = (await r.json().catch(() => null)) as { messages?: ChatMessage[] } | null;
  if (!b || !Array.isArray(b.messages)) return { ok: false, reason: "failed" };
  return { ok: true, messages: b.messages };
}

export function useSocialChatFeed({ account, roomId, me, historyUrl, keepOnClose = false, emptyOn403 = false }: {
  account: string; roomId: string; me: string; /** 例：/api/thirteen/chat/history?roomId=…；null＝不讀紀錄（沒有聊天的畫面） */ historyUrl: string | null;
  /** true＝房間關了也不清掉清單（十三支最後一局：房間本來就關了，已收到的留著看）：送出回 410、讀歷史回 404（含切進來之前就送出、晚回來的請求）都不清 */ keepOnClose?: boolean;
  /** 見 fetchChatHistory（撿紅點觀戰頁用；不給＝照舊，403 算讀不到） */
  emptyOn403?: boolean;
}): () => void {
  const key = account && roomId && me ? `${account}|${roomId}|${me}` : null;
  const [tick, setTick] = useState(0);
  // 讀歷史回來時看「現在」的 keepOnClose（審伯 12-07 R2：切進最後一局之前送出的請求晚回 404，不能清掉清單）
  const keep = useRef(keepOnClose);
  useEffect(() => { keep.current = keepOnClose; }, [keepOnClose]);
  useEffect(() => { bindChatLog(key, me); }, [key, me]);
  useEffect(() => subscribeSocialChat(addChatMessage), []);
  useEffect(() => (keepOnClose ? undefined : subscribeSocialChatClosed(markChatLogClosed)), [keepOnClose]);
  useEffect(() => subscribeSocialFx((m) => addChatEffect({ id: m.id, ts: Date.now(), fromName: m.fromName, toName: m.toName, label: FX_LABEL[m.kind] })), []);
  useEffect(() => {
    if (!key || !historyUrl) return;
    const load = () => void loadChatHistory(async () => {
      const r = await fetchChatHistory(historyUrl, emptyOn403);
      return !r.ok && r.reason === "closed" && keep.current ? { ok: true, messages: [] } : r;
    });
    load();
    const onBack = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("online", onBack);
    return () => { document.removeEventListener("visibilitychange", onBack); window.removeEventListener("online", onBack); };
  }, [key, historyUrl, tick, emptyOn403]);
  return () => setTick((t) => t + 1);
}
