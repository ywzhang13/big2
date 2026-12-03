// 收到的丟道具特效：現在能播就馬上播；不能播（全壘打整個畫面在演、素材還在載）先排著，能播了照收到的順序一則一則補播、一則都不丟（老馬 2026-12-04）。
// 一次全播會超過引擎「輕組同時 4 則」的上限，多的會被引擎丟掉：輕組接輕組隔 0.8 秒（可以疊著；拍手一則最長 3 秒，隔 0.8 秒同時最多 4 則），和重組相鄰就等前一則播完。
import { isFxBusy, isLightFx, type FxKind } from "@/lib/mahjong/fx/engine";

/** 輕組接輕組，中間隔多久 */
export const REPLAY_GAP_MS = 800;

export function createFxReplay<T extends { kind: FxKind }>(io: { canPlay: () => boolean; play: (m: T) => void; busy?: () => boolean; now?: () => number }) {
  const busy = io.busy ?? isFxBusy, now = io.now ?? Date.now;
  let queue: T[] = [];
  let last = { light: false, at: -Infinity };
  return {
    /** 收到一則 */
    push(m: T) { if (queue.length || !io.canPlay()) queue.push(m); else io.play(m); },
    /** 定時呼叫：輪到了就補播一則 */
    tick() {
      const m = queue[0];
      if (!m || !io.canPlay()) return;
      const light = isLightFx(m.kind), t = now();
      if (busy() && !(light && last.light && t - last.at >= REPLAY_GAP_MS)) return;
      queue.shift();
      last = { light, at: t };
      io.play(m);
    },
    clear() { queue = []; },
  };
}
