// 麻將手機橫拿：動態島／瀏海在畫面哪一邊（老闆 2026-11-29 IMG_2529「右側空空的」）。
// iOS 橫拿時左右安全區一樣寬（約 59），但動態島只在一邊；另一邊收窄成 10px（app/globals.css html[data-mj-notch]）。
//   角度＝screen.orientation.angle（iOS 16.4 以上），舊版退回 window.orientation（90／−90）：
//   90＝逆時針轉（手機頂端、也就是動態島朝左）→ "left"；270（＝−90）＝順時針轉 → "right"；直拿或不知道 → null（兩邊照舊）
export type NotchSide = "left" | "right";

export function notchSideOf(angle: number | null | undefined): NotchSide | null {
  if (angle == null || !Number.isFinite(angle)) return null;
  const a = ((angle % 360) + 360) % 360;
  if (a === 90) return "left";
  if (a === 270) return "right";
  return null;
}

/** 讀現在的轉向角度：先用 screen.orientation.angle，沒有再用 window.orientation */
export function currentAngle(w: { screen?: { orientation?: { angle?: number } }; orientation?: unknown }): number | null {
  const a = w.screen?.orientation?.angle;
  if (typeof a === "number") return a;
  return typeof w.orientation === "number" ? w.orientation : null;
}
