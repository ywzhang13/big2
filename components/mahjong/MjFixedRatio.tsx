"use client";
// 麻將電腦版固定比例（老闆決策 80）：電腦上把整頁當成手機橫拿的「虛擬視窗」排，再整塊放大；手機完全不動
//   平板（決策 366）：橫拿（高 > 500）、大平板直拿（寬 > 820）也套，和電腦同一張手機牌桌；手機橫拿（高 ≤ 500）、直拿（寬 ≤ 820，轉向提示）照舊
//   平板轉方向跨過門檻（例：iPad Air 直拿轉橫拿）：先收掉子元件、切換放大、再重掛（等同重新整理，牌局會從狀態接回）
//   規則（算法在 lib/mahjong/fixedRatio.ts）：倍率＝視窗高÷424、寬跟著視窗延伸；比 16:9 窄時寬 754、高最多 500，再多上下補背景
//   做法（同一份程式，不用 iframe）：
//     1. <html> zoom＝倍率；<body> 變成虛擬視窗大小的框（transform 讓 position: fixed 的東西都以它為準，彈窗、特效也在裡面）
//     2. 樣式表：跟視窗大小有關的 media query 改用虛擬視窗判斷（例：max-height: 500px 成立→手機橫拿版面）；vw／vh 改讀虛擬視窗的變數
//        元素行內樣式和 Element.animate 的關鍵影格也一樣（含掛載後才加的元素、改過的 style）
//     3. 量測：getBoundingClientRect、滑鼠座標、innerWidth／innerHeight、matchMedia、elementFromPoint、devicePixelRatio 換成虛擬視窗的座標，
//        特效、聊天、選單照手機的算法定位就會對；canvas 用 倍率×原 dpr 畫，放大後不糊
//   Ctrl＋滾輪：視窗的 CSS 寬高跟著變，倍率重算，兩個抵銷，螢幕上大小不變
//   離開麻將頁（卸載）全部還原；?fr=off 可以關掉（對照現況用）
import { Fragment, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { evalMedia, frStage, hasViewportUnits, rewriteKeyframes, rewriteViewportUnits, type FrStage } from "@/lib/mahjong/fixedRatio";

const useIsoLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;
const LETTERBOX = "#06140c";

/** 套不套固定比例（q＝真的 matchMedia，不能用放大後換算過的）：
 *   電腦＝主要指標是滑鼠或觸控板、而且完全沒有觸控 → 套
 *   其他（有觸控）：手機橫拿（高 ≤ 500）、手機直拿（寬 ≤ 820，顯示轉向提示）不套；其餘＝平板橫拿、大平板直拿 → 套（決策 366） */
export function frWantedBy(q: (query: string) => boolean, maxTouchPoints: number, search: string): boolean {
  if (new URLSearchParams(search).get("fr") === "off") return false;
  if (q("(hover: hover) and (pointer: fine)") && !q("(any-pointer: coarse)") && !(maxTouchPoints > 0)) return true;
  return !q("(orientation: landscape) and (max-height: 500px)") && !q("(orientation: portrait) and (max-width: 820px)");
}
// 放大中 window.matchMedia 會被換成照虛擬視窗算的版本：判斷要不要放大一律用載入時記下的原版
const nativeMM = typeof window === "undefined" ? null : window.matchMedia.bind(window);
export function frWanted(win: Window = window): boolean {
  const mm = win === window && nativeMM ? nativeMM : win.matchMedia.bind(win);
  return frWantedBy((s) => mm(s).matches, win.navigator.maxTouchPoints, win.location.search);
}

export default function MjFixedRatio({ children }: { children: ReactNode }) {
  const [want, setWant] = useState<boolean | null>(null);
  const [on, setOn] = useState<boolean | null>(null);
  // 視窗大小、方向變了重新判斷（只有平板轉方向會跨過門檻；電腦、手機怎麼拉都不會變）
  useIsoLayout(() => {
    const check = () => setWant(frWanted());
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  useIsoLayout(() => {
    if (want === null) return;
    const off = want ? activateFixedRatio() : null;
    setOn(want);
    return () => off?.();
  }, [want]);
  // 先套好再畫子元件：子元件第一次 render 就讀到虛擬視窗（手機橫拿版面），不會先畫一次別的版面再跳；切換中先不畫
  return on !== null && on === want ? <Fragment key={on ? "fr" : "raw"}>{children}</Fragment> : null;
}

type Getter = { obj: object; key: string; desc: PropertyDescriptor | undefined };

/** 套用固定比例，回傳還原函式 */
export function activateFixedRatio(): () => void {
  const html = document.documentElement, body = document.body;
  const origHtml = html.getAttribute("style"), origBody = body.getAttribute("style");
  const origMM = window.matchMedia, realMM = origMM.bind(window);
  let st: FrStage = { s: 1, w: 0, h: 0, oy: 0 };
  const saved: Getter[] = [];
  // 量測都在原本的 getter 上換算，記下來還原
  const patch = (obj: object, key: string, make: (orig: PropertyDescriptor) => PropertyDescriptor) => {
    let o: object | null = obj, desc: PropertyDescriptor | undefined;
    while (o && !(desc = Object.getOwnPropertyDescriptor(o, key))) o = Object.getPrototypeOf(o);
    if (!desc) return;
    saved.push({ obj, key, desc: Object.getOwnPropertyDescriptor(obj, key) });
    Object.defineProperty(obj, key, { ...make(desc), configurable: true });
  };
  const getter = (fn: (this: unknown, orig: () => number) => number) => (d: PropertyDescriptor): PropertyDescriptor =>
    ({ get(this: unknown) { return fn.call(this, () => (d.get ? d.get.call(this) : d.value)); }, enumerable: d.enumerable });

  const X = (v: number) => v / st.s, Y = (v: number) => v / st.s - st.oy;
  const origRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const r = origRect.call(this);
    return new DOMRect(X(r.x), Y(r.y), r.width / st.s, r.height / st.s);
  };
  for (const k of ["clientX", "pageX", "x"]) patch(MouseEvent.prototype, k, getter(function (o) { return X(o()); }));
  for (const k of ["clientY", "pageY", "y"]) patch(MouseEvent.prototype, k, getter(function (o) { return Y(o()); }));
  if (typeof Touch !== "undefined") {
    for (const k of ["clientX", "pageX"]) patch(Touch.prototype, k, getter(function (o) { return X(o()); }));
    for (const k of ["clientY", "pageY"]) patch(Touch.prototype, k, getter(function (o) { return Y(o()); }));
  }
  patch(window, "innerWidth", getter(() => st.w));
  patch(window, "innerHeight", getter(() => st.h));
  patch(window, "devicePixelRatio", getter((o) => o() * st.s));
  if (window.visualViewport && typeof VisualViewport !== "undefined") {
    patch(VisualViewport.prototype, "width", getter(() => st.w));
    patch(VisualViewport.prototype, "height", getter(() => st.h));
    for (const k of ["offsetLeft", "offsetTop", "pageLeft", "pageTop"]) patch(VisualViewport.prototype, k, getter(() => 0));
  }
  const origEFP = document.elementFromPoint, origEsFP = document.elementsFromPoint;
  document.elementFromPoint = (x: number, y: number) => origEFP.call(document, x * st.s, (y + st.oy) * st.s);
  document.elementsFromPoint = (x: number, y: number) => origEsFP.call(document, x * st.s, (y + st.oy) * st.s);
  const realLeaf = (q: string) => realMM(q).matches;
  window.matchMedia = (q: string) => {
    const v = evalMedia(q, st.w, st.h, realLeaf);
    return v === null ? realMM(q) : realMM(v ? "all" : "not all");
  };

  // 樣式表：media query 記下原文、照虛擬視窗改成 all／not all；vw／vh 改讀變數（改寫是一次性的，沒設變數時等於原值）
  const media = new Map<CSSMediaRule, string>();
  const seen = new WeakSet<CSSRule>();
  const walk = (rules: CSSRuleList) => {
    for (const r of Array.from(rules)) {
      if (r instanceof CSSMediaRule && !media.has(r)) {
        const text = r.media.mediaText;
        if (evalMedia(text, 1, 1, () => true) !== null) media.set(r, text);
      }
      if (!seen.has(r)) {
        seen.add(r);
        const style = (r as CSSStyleRule).style as CSSStyleDeclaration | undefined;
        if (style) {
          const fix: [string, string, string][] = [];
          for (let i = 0; i < style.length; i++) {
            const name = style[i], nv = rewriteViewportUnits(style.getPropertyValue(name));
            if (nv) fix.push([name, nv, style.getPropertyPriority(name)]);
          }
          for (const [n, v, pr] of fix) style.setProperty(n, v, pr);
        }
      }
      const kids = (r as CSSGroupingRule).cssRules;
      if (kids) walk(kids);
    }
  };
  const scan = () => {
    for (const sh of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sh.cssRules; } catch { continue; } // 跨網域的樣式表讀不到，略過
      walk(rules);
    }
  };
  const applyMedia = () => {
    for (const [r, text] of media) {
      const v = evalMedia(text, st.w, st.h, realLeaf);
      const want = v ? "all" : "not all";
      if (r.media.mediaText !== want) r.media.mediaText = want;
    }
  };

  const layout = () => {
    html.style.zoom = "1"; // 先量原本的視窗大小
    const vw = html.clientWidth, vh = html.clientHeight;
    st = frStage(vw, vh);
    html.style.zoom = String(st.s);
    html.style.setProperty("--mj-fr-vw", `${st.w / 100}px`);
    html.style.setProperty("--mj-fr-vh", `${st.h / 100}px`);
    html.style.setProperty("--mj-fr-vmin", `${Math.min(st.w, st.h) / 100}px`);
    html.style.setProperty("--mj-fr-vmax", `${Math.max(st.w, st.h) / 100}px`);
    html.dataset.mjFr = `${st.s.toFixed(4)}`;
    Object.assign(body.style, {
      position: "fixed", left: "0px", top: `${st.oy}px`, width: `${st.w}px`, height: `${st.h}px`,
      margin: "0", overflow: "hidden", transform: "translateZ(0)",
    });
    applyMedia();
  };
  Object.assign(html.style, { overflow: "hidden", background: LETTERBOX });
  scan();
  layout();

  // 元素行內樣式（R2）：React 的 style={{ width: "100vw" }}、特效程式寫的 el.style.transform＝"translate(-50vw…)" 也要依虛擬視窗算
  //   記下原值和改寫後的值；卸載時值沒被別人改過才換回原值（沒換回的也會因為變數拿掉而退回原單位）
  const inlineOrig = new WeakMap<Element, Map<string, { orig: string; mine: string; prio: string }>>();
  const fixInline = (el: Element) => {
    if (el === html || el === body) return;
    const attr = el.getAttribute("style");
    if (!attr || !hasViewportUnits(attr)) return;
    const style = (el as HTMLElement).style as CSSStyleDeclaration | undefined;
    if (!style) return;
    const fix: [string, string, string, string][] = [];
    for (let i = 0; i < style.length; i++) {
      const name = style[i], v = style.getPropertyValue(name), nv = rewriteViewportUnits(v);
      if (nv) fix.push([name, v, nv, style.getPropertyPriority(name)]);
    }
    if (!fix.length) return;
    let rec = inlineOrig.get(el);
    if (!rec) inlineOrig.set(el, (rec = new Map()));
    for (const [n, v, nv, pr] of fix) {
      style.setProperty(n, nv, pr);
      rec.set(n, { orig: v, mine: style.getPropertyValue(n), prio: pr });
    }
  };
  const fixTree = (n: Node) => {
    if (!(n instanceof Element)) return;
    fixInline(n);
    for (const el of Array.from(n.querySelectorAll("[style]"))) fixInline(el);
  };
  // Element.animate 的關鍵影格（大牌特效的 translate(-70vw, 30vh)…）同一套換算
  const origAnimate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, kf: Keyframe[] | PropertyIndexedKeyframes | null, opts?: number | KeyframeAnimationOptions) {
    return origAnimate.call(this, rewriteKeyframes(kf), opts);
  };

  // R1：卸載後，這次掛載排進去的 rAF、link load 回呼都不能再掃描或改樣式（alive 擋住、rAF 取消、load 監聽用 signal 一起拿掉）
  let alive = true, raf = 0;
  const ac = new AbortController();
  // 之後才載入的樣式表（換頁、動態載入的元件）也要改
  const rescan = () => {
    if (!alive || raf) return;
    raf = requestAnimationFrame(() => { raf = 0; if (!alive) return; scan(); applyMedia(); });
  };
  const mo = new MutationObserver((recs) => {
    if (!alive) return;
    for (const rec of recs) {
      if (rec.type === "attributes") { fixInline(rec.target as Element); continue; }
      for (const n of Array.from(rec.addedNodes)) {
        if (n instanceof HTMLLinkElement) n.addEventListener("load", rescan, { once: true, signal: ac.signal });
        if (n instanceof HTMLLinkElement || n instanceof HTMLStyleElement) rescan();
        else fixTree(n);
      }
    }
  });
  mo.observe(html, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
  fixTree(body);
  const onResize = () => layout();
  window.addEventListener("resize", onResize, true); // 先於頁面自己的 resize 處理：它們讀到的已經是新的虛擬視窗

  return () => {
    alive = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    ac.abort();
    mo.disconnect();
    window.removeEventListener("resize", onResize, true);
    for (const [r, text] of media) r.media.mediaText = text;
    Element.prototype.getBoundingClientRect = origRect;
    Element.prototype.animate = origAnimate;
    document.elementFromPoint = origEFP; document.elementsFromPoint = origEsFP;
    window.matchMedia = origMM;
    for (const g of saved.reverse()) {
      if (g.desc) Object.defineProperty(g.obj, g.key, g.desc);
      else delete (g.obj as Record<string, unknown>)[g.key];
    }
    for (const el of Array.from(document.querySelectorAll('[style*="--mj-fr-"]'))) {
      const rec = inlineOrig.get(el), style = (el as HTMLElement).style;
      if (!rec || !style) continue;
      for (const [n, { orig, mine, prio }] of rec) if (style.getPropertyValue(n) === mine) style.setProperty(n, orig, prio);
    }
    if (origHtml === null) html.removeAttribute("style"); else html.setAttribute("style", origHtml);
    if (origBody === null) body.removeAttribute("style"); else body.setAttribute("style", origBody);
    delete html.dataset.mjFr;
  };
}
