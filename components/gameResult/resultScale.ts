// 四款（麻將、十三支、撿紅點、大老二）每局結算、總結算的大小：只有這一份算法（老闆決策 131），由 GameResultFrame 自己用，各遊戲不傳倍數。
//   以 844×390 為基準整塊等比、上限 2.4 倍；左右各扣掉「左右安全區比較大的那一邊」——外框置中在整個畫面，兩邊扣一樣多就不會壓到瀏海／動態島
//   （用安全區原值 --sa-l0／--sa-r0，不受「沒有動態島那側收到 10px」影響；桌機、SE 安全區 0）。
//   倍數寫在 <html> 的 --gr-z：外框、「回到結算」、疊在結算上的申請卡（gameResult.css）都用它
import { useLayoutEffect, useRef, type CSSProperties } from "react";

export const RESULT_W = 844, RESULT_H = 390, RESULT_CAP = 2.4;

const FIT_X = "var(--mj-result-sa, max(var(--sa-l0, 0px), var(--sa-r0, 0px)))"; // 麻將回放（.mjr 自己已經扣過安全區）把 --mj-result-sa 設 0px，不重複扣
/** 量大小的那一塊：和外框同一個容器（fixed），一般頁面是整個視窗、回放裡是牌桌區 */
export const FIT_BOX: CSSProperties = { position: "fixed", top: 0, bottom: 0, left: FIT_X, right: FIT_X, visibility: "hidden", pointerEvents: "none" };

const typing = () => {
  const a = document.activeElement as HTMLElement | null;
  return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable);
};
/** 不在打字時的視窗大小。載入時就開始記：打字中才換到結算，也知道鍵盤跳出來之前多高 */
let full = { w: 0, h: 0 };
const noteFull = () => { if (!typing()) full = { w: window.innerWidth, h: window.innerHeight }; };
if (typeof window !== "undefined" && typeof window.addEventListener === "function") { noteFull(); window.addEventListener("resize", noteFull); }

/** 量一次並跟著大小變化更新 --gr-z；回傳拆監聽的函式 */
export function attachResultScale(box: Element): () => void {
  const apply = () => {
    const r = box.getBoundingClientRect();
    if (!r.width || !r.height) return;
    // 打字中鍵盤把畫面壓矮（寬沒變、量的那一塊跟著視窗一起變矮）：照鍵盤跳出來之前的高度，結算不縮小；鍵盤收起後大小一變就重量
    const squeezed = typing() && window.innerWidth === full.w && window.innerHeight < full.h && Math.abs(r.height - window.innerHeight) < 1;
    const z = Math.min(r.width / RESULT_W, (squeezed ? full.h : r.height) / RESULT_H, RESULT_CAP);
    document.documentElement.style.setProperty("--gr-z", z.toFixed(4));
  };
  apply();
  const ro = new ResizeObserver(apply);
  ro.observe(box);
  // 打完字：focusout 當下焦點還在輸入框上，等這一輪事件結束再量
  let t: ReturnType<typeof setTimeout> | undefined;
  const later = () => { clearTimeout(t); t = setTimeout(apply, 0); };
  window.addEventListener("focusout", later);
  return () => { ro.disconnect(); clearTimeout(t); window.removeEventListener("focusout", later); };
}

export function useResultScale() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (ref.current ? attachResultScale(ref.current) : undefined), []);
  return ref;
}
