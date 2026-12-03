// 自摸特效庫＋斗內的規則（老闆 2026-10-31）：週界線、特效有效判斷、本週排行榜
//   R1 一週＝台北週一 00:00 到週日 23:59:59：週日 23:59:59 還在這週，週一 00:00:00 是下一週
//   R2 特效有效到 until：最後一秒有效、到期那一刻失效；老闆永久
//   R6 開通到期＝開通當週的下一週結束（老闆 2026-10-31）：週一、週四、週日開通都用到下週日 23:59:59
//   R3 沒選過、沒有有效開通或代號不認得＝金色自摸回退；老闆可永久選六種特效
//   R5 總斗內：累計所有週的有效斗內；作廢不算；名稱、頭像用最新一筆「有效」斗內的；沒有帳號 id
//   R4 排行榜只算本週有效：作廢的不算、上週的不算；同額較早達到的在前；顯示最新一筆的 LINE 名稱和頭像、沒有帳號 id
import { OWNER_USER_ID, resolveZimoFx, weekOf, zimoFxValid } from "../lib/mahjong/zimoFx/rules";
const results: string[] = [];
function eq(a: unknown, e: unknown, msg: string) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  results.push(`${ok ? "✅" : "❌"} ${msg}\n   預期=${JSON.stringify(e)} 實際=${JSON.stringify(a)}`);
}
const T = (s: string) => Date.parse(s + "+08:00");
const MON = T("2026-10-26T00:00:00"), NEXT = T("2026-11-02T00:00:00");
eq([T("2026-10-26T00:00:00"), T("2026-10-29T12:00:00"), T("2026-11-01T23:59:59")].map((t) => weekOf(t).start === MON && weekOf(t).end === NEXT), [true, true, true],
  "R1 週一 00:00、週四中午、週日 23:59:59 都在 10/26 這週（結束＝11/2 週一 00:00）");
eq([weekOf(T("2026-11-02T00:00:00")).start === NEXT, weekOf(T("2026-10-25T23:59:59")).end === MON], [true, true], "R1 週一 00:00:00 是下一週；前一個週日 23:59:59 是上一週");
eq(weekOf(Date.parse("2026-11-01T16:00:00Z")).start === NEXT, true, "R1 用 UTC 看是週日 16:00、台北已經是週一 00:00：算下一週");
const g = resolveZimoFx("u:a", { fx: "storm", until: NEXT });
eq([zimoFxValid(g, T("2026-11-01T23:59:59")), zimoFxValid(g, T("2026-11-02T00:00:00")) ?? null, zimoFxValid(resolveZimoFx(OWNER_USER_ID, { fx: "thunder", until: null }), T("2099-01-01T00:00:00"))],
  ["storm", "storm", "thunder"], "R2 自摸特效全開（2026-11-20）：一般帳號選的風暴不看開通到期，週一 00:00:00 之後照樣有效；老闆選雷霆永久有效");
eq([resolveZimoFx(OWNER_USER_ID, undefined), resolveZimoFx("u:a", undefined) ?? null, resolveZimoFx("u:a", { fx: "storm", until: null }) ?? null, resolveZimoFx(null, { fx: "storm", until: NEXT }) ?? null, resolveZimoFx("u:a", { fx: "rainbow", until: NEXT }) ?? null],
  [{ code: "golden", until: null }, { code: "golden", until: null }, { code: "storm", until: null }, null, { code: "golden", until: null }], "R3 老闆或一般帳號沒選、不認得代號＝金色自摸；自摸特效全開（2026-11-20）後一般帳號沒開通也能用風暴（永久）；沒綁帳號仍沒有特效");
eq([resolveZimoFx("u:a", { fx: "rulai", until: null }), resolveZimoFx(OWNER_USER_ID, { fx: "rulai", until: null })], [{ code: "golden", until: null }, { code: "rulai", until: null }],
  "R3 自摸特效全開後，老闆專屬的如來神掌照舊只有老闆能播，一般帳號選到也回金色");
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
