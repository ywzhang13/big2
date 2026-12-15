// 開局確認畫面要的資料（純函式，四款共用；原本麻將、大老二、十三支各寫一份，撿紅點借十三支的）：
//   四家小牌子（照座位、誰同意了）、上一次沒開成的提示（誰沒按同意、房主取消、有人退出、有人取消、有人被暫停）
//   不放在 StartConfirm.tsx：那個檔會載入 CSS，測試直接載入會失敗
import type { StartConfirmSeat } from "./StartConfirm";

export type ConfirmPlayer = { id: string; name: string; seat: number };
/** 各款伺服器回的 lastStartConfirm 都是這個形狀（麻將 MjLastStartConfirm、大老二 Big2LastStartConfirm、十三支和撿紅點的 view.lastStartConfirm） */
export interface LastStartConfirmLike { reason: "timeout" | "host" | "seats_changed" | "suspended" | "cancelled"; missingIds: string[]; at: number; by?: string }

export function startConfirmSeats(players: ConfirmPlayer[], readyIds: Iterable<string>, myId: string): StartConfirmSeat[] {
  const ready = new Set(readyIds);
  return [...players].sort((a, b) => a.seat - b.seat).map((p) => ({ key: p.seat, name: p.name, ok: ready.has(p.id), me: p.id === myId }));
}

/** 上一次開局沒開成的提示；確認進行中、或沒有上一次＝null */
export function startConfirmNote(last: LastStartConfirmLike | null | undefined, confirming: boolean, players: ConfirmPlayer[], myId: string, isHost: boolean): string | null {
  if (!last || confirming) return null;
  if (last.reason === "host") return "房主取消了開局";
  if (last.reason === "seats_changed") return "有人離開了，這次開局取消";
  if (last.reason === "cancelled") return `${last.by === myId ? "你" : (players.find((p) => p.id === last.by)?.name ?? "有人")} 取消了對戰`; // v3c：誰按了取消對戰（倒數中、倒數後一樣）
  if (last.reason === "suspended") return "有人帳號已暫停，不能開局";
  const names = last.missingIds.map((id) => (id === myId ? "你" : players.find((p) => p.id === id)?.name)).filter((n): n is string => !!n);
  const who = names.length ? names.join("、") : "有人";
  return isHost ? `${who} 沒按同意，可以再按一次開始遊戲` : `${who} 沒按同意，等房主重新開始`;
}
