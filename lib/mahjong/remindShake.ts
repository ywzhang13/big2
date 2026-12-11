// 提醒聲「滴滴」時，自己的手牌同步輕輕抖一下，像鬧鐘在桌上震動（老闆 2026-10-22 選定：只抖自己的手牌）。
// 只有輪到的人自己的畫面會抖（提醒聲本來就只在自己回合響）；幅度 ≤2px、不到半秒，不會讓牌點不到或點錯；
// 系統設定「減少動態」的人不抖（globals.css 的 prefers-reduced-motion）。畫面在背景時不抖（看不到，回來也不補）。
const CLASS = "mj-remind-shake";

/** 手牌抖一下；回傳抖了幾個元素，背景中或找不到手牌就是 0。
 *  selector／cls：撿紅點也用這一招（決策 115，抖自己手牌那幾張的圖，class 另外定義）；麻將不帶參數，照舊 */
export function shakeHandForRemind(selector = "[data-mj-myhand]", cls = CLASS): number {
  if (typeof document === "undefined" || document.hidden) return 0;
  const els = [...document.querySelectorAll<HTMLElement>(selector)];
  for (const el of els) {
    el.classList.remove(cls);
    void el.offsetWidth; // 重新開始動畫
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 600);
  }
  return els.length;
}
