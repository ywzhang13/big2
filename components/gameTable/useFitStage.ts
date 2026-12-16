"use client";
// 大老二、撿紅點共用的舞台（844×390）：倍數、左上角位置，和沒有瀏海那一側要往外移多少（layout.ts 的 fitStage、fillOf）
import { useLayoutEffect, useState } from "react";
import { useTableNotch } from "@/components/gameTable/useNotchSide";
import { EDGE, fillOf, fitStage, NO_FILL, type Fill } from "./layout";

export interface Stage { s: number; x: number; y: number; fill: Fill }

/** edge＝這款牌桌最外緣的基準 x（要傳固定的物件）。安全區讀 globals.css 的 --sa-l／--sa-r，瀏海換邊時會跟著變 */
export function useFitStage(edge = EDGE): Stage {
  useTableNotch(); // 要在下面量之前先標好
  return useStageOnly(edge);
}

/** 只量舞台、不標瀏海（<html data-mj-notch>）：給牌桌外面跟著舞台定位的東西用（大老二觀戰申請卡）。
 *  標瀏海的 hook 卸載時會拿掉標記，所以只能由牌桌、結算畫面這種整頁的元件標；這裡瀏海標記換了一樣會重算 */
export function useStageOnly(edge = EDGE): Stage {
  const [st, set] = useState<Stage>({ s: 1, x: 0, y: 0, fill: NO_FILL });
  useLayoutEffect(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:0 var(--sa-r) 0 var(--sa-l)";
    document.body.appendChild(probe);
    const calc = () => {
      const cs = getComputedStyle(probe), sa = { l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0 };
      const f = fitStage(window.innerWidth, window.innerHeight, sa), fill = fillOf(window.innerWidth, f, sa, edge);
      // 位移沒變就沿用同一個物件：撿紅點靠它判斷「轉向了，這次不補動畫」
      set((p) => ({ ...f, fill: p.fill.el === fill.el && p.fill.er === fill.er ? p.fill : fill }));
    };
    calc();
    // 手機直接轉到另一邊橫拿時畫面大小不變、不一定有 resize：看瀏海標記換了就重算
    const mo = new MutationObserver(calc);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mj-notch"] });
    let t: ReturnType<typeof setTimeout> | undefined;
    const later = () => { clearTimeout(t); t = setTimeout(calc, 120); }; // iPhone 轉向當下量到的還是舊尺寸
    window.addEventListener("resize", calc);
    window.addEventListener("orientationchange", later);
    window.visualViewport?.addEventListener("resize", calc);
    return () => { mo.disconnect(); clearTimeout(t); window.removeEventListener("resize", calc); window.removeEventListener("orientationchange", later); window.visualViewport?.removeEventListener("resize", calc); probe.remove(); };
  }, [edge]);
  return st;
}
