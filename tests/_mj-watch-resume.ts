// 單元測試（阿妍〈麻將觀戰補強規劃〉M4，老馬 2026-12-16）：麻將觀戰重新整理接回 mjResumePlan（app/mahjong/watch/page.tsx，和實際程式同一個函式）。
//   規劃第四節：③ 存的目標被改成沒同意的人 → 接回只是再讀一次畫面，伺服器回 403 → 照「被收回」退出（roomGoneOutcome）
//   ④ 房號被別場重用 → 作廢；⑤ 超過 10 分鐘 → 作廢；⑥ 收回後重新整理 → 讀畫面 403 退出。座位用 playerId 對，不寫死（麻將入座座位隨機）
import { mjResumePlan, roomGoneOutcome } from "../app/mahjong/watch/page";
import { RESUME_MS, type SavedWatch } from "../components/spectate/watchResume";
import type { SpectateRoom } from "../lib/mahjong/spectateClient";

let failed = 0;
const eq = (a: unknown, e: unknown, msg: string) => { const ok = JSON.stringify(a) === JSON.stringify(e); if (!ok) failed++; console.log(`${ok ? "✅" : "❌"} ${msg}${ok ? "" : `\n   預期=${JSON.stringify(e)}\n   實際=${JSON.stringify(a)}`}`); };

const NOW = 1_800_000_000_000;
const room = (roomId: string, seatOf小美 = 2) => ({ ok: true as const, data: { roomId, code: "1234", players: [
  { playerId: "p-boss", seat: (seatOf小美 + 1) % 4, name: "老闆" }, { playerId: "p-mei", seat: seatOf小美, name: "小美" },
  { playerId: "p-ming", seat: (seatOf小美 + 2) % 4, name: "阿明" }, { playerId: "p-de", seat: (seatOf小美 + 3) % 4, name: "阿德" },
] } as unknown as SpectateRoom });
const gone = (error: "not_found" | "ended" | "network") => ({ ok: false as const, error });
const saved = (o: Partial<SavedWatch> = {}): SavedWatch => ({ roomId: "R1", code: "1234", playerId: "p-mei", seat: 2, name: "小美", at: NOW - 5_000, ...o });
const mei = (seat: number) => ({ kind: "watch", target: { roomId: "R1", code: "1234", playerId: "p-mei", seat, name: "小美" } });

// 同場接回
eq(mjResumePlan(saved(), "1234", room("R1"), NOW), mei(2), "同一場、房間還在、剛剛還在看：直接接回小美");
eq(mjResumePlan(saved(), "1234", room("R1", 0), NOW), mei(0), "座位以查房為準（用 playerId 找人，不靠存的座位）");
eq(mjResumePlan(saved({ at: NOW - RESUME_MS + 1000 }), "1234", room("R1"), NOW), mei(2), "9 分 59 秒前還在看：接回");
// 沒存、存的是別的房號
eq(mjResumePlan(null, "1234", room("R1"), NOW), { kind: "picker", drop: false }, "沒存目標：照一般流程，不清");
eq(mjResumePlan(saved({ code: "9999" }), "1234", room("R1"), NOW), { kind: "picker", drop: false }, "存的是別的房號：照一般流程，不清（使用者換房看）");
// ④ 房號被別場重用
eq(mjResumePlan(saved(), "1234", room("R2"), NOW), { kind: "picker", drop: true }, "④ 同房號、不同 roomId（被新的一場重用）：不接到新房、存的作廢");
// ⑤ 超過 10 分鐘
eq(mjResumePlan(saved({ at: NOW - RESUME_MS }), "1234", room("R1"), NOW), { kind: "picker", drop: true }, "⑤ 剛好 10 分鐘沒在看（房間還在）：不接回、作廢");
eq(mjResumePlan(saved({ at: NOW - RESUME_MS - 60_000 }), "1234", gone("ended"), NOW), { kind: "picker", drop: true }, "⑤ 11 分鐘、房間已關：不接回、作廢（不會看到很久以前那場的總積分榜）");
// 那位不在桌上
eq(mjResumePlan(saved({ playerId: "p-ghost" }), "1234", room("R1"), NOW), { kind: "picker", drop: true }, "存的那位不在這桌了：作廢");
// 房間已經不在（M2）：10 分鐘內接回，讀紀錄
eq(mjResumePlan(saved(), "1234", gone("not_found"), NOW), mei(2), "房間已刪（404）、10 分鐘內：接回，用存的目標讀紀錄");
eq(mjResumePlan(saved(), "1234", gone("ended"), NOW), mei(2), "整場剛打完（ended）、10 分鐘內：接回，用存的目標讀紀錄");
eq(mjResumePlan(saved(), "1234", gone("network"), NOW), { kind: "picker", drop: false }, "查房網路失敗：不接回也不清（下次還能接）");
// ③⑥ 接回後讀畫面 403（目標被改成沒同意的人、或已被收回）：照「被收回」退出（頁面同時清掉存的目標）
eq(roomGoneOutcome(403, { error: "not_approved" }, false, 0), { kind: "exit" }, "③⑥ 接回後讀畫面 403：退出（看不到牌）");
eq(roomGoneOutcome(403, { error: "not_approved" }, true, 0), { kind: "exit" }, "③⑥ 403 就算看過最後一把結算也退出");

console.log(failed ? `\n❌ ${failed} 項不過` : "\n✅ 全部通過");
process.exit(failed ? 1 : 0);
