"use client";
// 歷史紀錄預覽（/records/preview）：假的登入、假資料，畫面就是正式的 HistoryView
import { HistoryView } from "@/components/roomCard/HistoryPage";
import type { RecordGame } from "@/components/roomCard/client";
import { DEMO, demoPage } from "./demo";

const AUTH = { status: "in" as const, user: { id: "preview", displayName: "老闆", pictureUrl: null, isGuest: true }, signIn: async () => {} };

export default function RecordsPreview({ initialTab, empty }: { initialTab: RecordGame; empty: boolean }) {
  return <HistoryView auth={AUTH} initialTab={initialTab} fetchPage={async (game, cursor) => ({ ok: true, data: demoPage(empty ? [] : DEMO, game, cursor) })} />;
}
