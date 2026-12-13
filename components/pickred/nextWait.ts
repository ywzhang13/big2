// 結算按「下一局」的等待狀態（決策 127：大老二、撿紅點和麻將、十三支同一套）：交給 GameResultFrame 的 next／ready／primary。純函式
export interface NextWait { next: string | null; ready: { label: string; chips: { key: string; name: string; ok: boolean }[] }; label: string; disabled: boolean }

/** seats 照座位順序；readyIds＝伺服器記錄按過的玩家 id */
export function nextWait(seats: readonly { id: string; name: string }[], readyIds: Iterable<string>, myId: string, sending: boolean): NextWait {
  const ok = new Set(readyIds);
  const chips = seats.map((p) => ({ key: p.id, name: p.name, ok: ok.has(p.id) }));
  const waiting = chips.filter((c) => !c.ok).map((c) => (c.key === myId ? "你" : c.name));
  const n = chips.length - waiting.length;
  return {
    next: n > 0 && waiting.length > 0 ? `還在等 ${waiting.join("、")} 按下一局` : null,
    ready: { label: `同意 ${n}/${chips.length}`, chips },
    label: ok.has(myId) ? "已同意" : sending ? "送出中…" : "下一局",
    disabled: ok.has(myId) || sending,
  };
}
