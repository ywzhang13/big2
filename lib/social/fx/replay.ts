// 收到的丟道具特效：現在能播就馬上播；不能播（全壘打整個畫面在演、素材還在載、引擎沒空位）先排著，能播了照收到的順序一則一則補播、一則都不丟（老馬 2026-12-04）。
//   ・一次全播會超過引擎「輕組同時 4 則」的上限，多的會被引擎丟掉：輕組接輕組隔 0.8 秒、而且要有空位；和重組相鄰就等前一則播完
//   ・素材一直載不好：排超過 ASSET_WAIT_MS 就放棄、通知畫面更正（不能停在「已送出」），之後載好了也不補播
// 換局、換房、離場、切到背景由畫面呼叫 clear，舊的不會留到後面（審伯 2026-12-04 R1～R3）
import { hasFxRoom, isFxBusy, isLightFx, type FxKind } from "@/lib/mahjong/fx/engine";

/** 輕組接輕組，中間隔多久 */
export const REPLAY_GAP_MS = 800;
/** 等素材最多等多久 */
export const ASSET_WAIT_MS = 30_000;

export function createFxReplay<T extends { kind: FxKind }>(io: {
  /** 現在可不可以播（全壘打播放中、素材沒好都不行） */
  canPlay: () => boolean;
  play: (m: T) => void;
  /** 素材載好了沒 */
  ready?: () => boolean;
  /** 等不到素材、放棄的 */
  onGiveUp?: (list: T[]) => void;
  busy?: () => boolean; room?: (kind: FxKind) => boolean; now?: () => number;
}) {
  const busy = io.busy ?? isFxBusy, room = io.room ?? hasFxRoom, now = io.now ?? Date.now;
  let queue: { m: T; at: number }[] = [];
  let last = { light: false, at: -Infinity };
  const start = (m: T) => { last = { light: isLightFx(m.kind), at: now() }; io.play(m); };
  const giveUp = (before = Infinity) => {
    const gone = queue.filter((x) => x.at <= before).map((x) => x.m);
    if (!gone.length) return;
    queue = queue.filter((x) => x.at > before);
    io.onGiveUp?.(gone);
  };
  return {
    /** 收到一則 */
    push(m: T) { if (queue.length || !io.canPlay() || !room(m.kind)) queue.push({ m, at: now() }); else start(m); },
    /** 定時呼叫：輪到了就補播一則 */
    tick() {
      if (io.ready && !io.ready()) return giveUp(now() - ASSET_WAIT_MS);
      const m = queue[0]?.m;
      if (!m || !io.canPlay() || !room(m.kind)) return;
      if (busy() && !(isLightFx(m.kind) && last.light && now() - last.at >= REPLAY_GAP_MS)) return;
      queue.shift();
      start(m);
    },
    /** 只留下還要播的（關閉某人的互動） */
    keep(f: (m: T) => boolean) { queue = queue.filter((x) => f(x.m)); },
    /** 素材載入失敗：排著的全部放棄、通知畫面 */
    giveUp: () => giveUp(),
    clear() { queue = []; },
  };
}
