// 三款共用的互動道具（小宜〈十三支共用聊天互動 v1〉§6）。
// 播放引擎（engine）、選單計時（createFxMenu）、關閉互動（block）本來就不綁麻將的畫面，這次直接沿用麻將那幾個檔、不複製；
// 麻將這張卡不能改，等麻將換成共用元件那一張卡再把原始檔搬進這個資料夾。這裡另外補：
//   ・送收（transport.ts）：送出網址由遊戲傳進來、多一個 target_arranging
//   ・選單位置（place.ts）：位置由遊戲指定
//   ・名牌錨點換成遊戲自己的鍵（下面 playSocialFx）
export { FX_LABEL, abortFx, dropQueuedFx, enqueueFx, isFxBusy, isFxReady, preloadFxGently, setFxLayer, setFxVolume, unlockAudio, type FxKind } from "@/lib/social/fx/engine";
export { bindFxBlockRoom, onFxBlock, setFxBlocked, shouldPlayFx, useFxBlocked } from "@/lib/social/fx/block";
export { createFxMenu, type FxMenu } from "@/lib/social/fx/menu";
import { enqueueFx, type FxKind } from "@/lib/social/fx/engine";

/** 互動選單上的順序（和麻將一樣，小宜〈互動-狗叫-蓋章-設計規格〉1-1）：愛心、砸錢、拍手、狗叫｜丟雞蛋、飛拖鞋、拳擊、蓋章（前四輕、後四重） */
export const MENU_ORDER: FxKind[] = ["love", "cash", "clap", "dog", "egg", "slipper", "punch", "stamp"];
export const FX_ICON: Record<FxKind, string> = {
  love: "/mahjong-fx/heart-glossy.png", cash: "/mahjong-fx/cash-bill-flat.webp", egg: "/mahjong-fx/egg-whole.webp",
  slipper: "/mahjong-fx/slipper-top.webp", punch: "/mahjong-fx/glove-red.png", clap: "/mahjong-fx/clap-fluent.png",
  dog: "/mahjong-fx/icon-dog.v2.webp", stamp: "/mahjong-fx/icon-stamp.v2.webp",
};

/** 播一次特效。引擎用 `[data-fx-seat="<鍵>"]` 找名牌、用「to 是不是自己」決定三種視角；
 *  麻將的鍵是座位數字，十三支共用名牌（GamePlate）的鍵是相對位置 b／r／t／l，所以這裡收字串鍵。
 *  引擎的型別寫的是 number，但它只拿鍵去拼選擇器和比相等，傳字串行為一樣（等引擎搬進共用資料夾時改成 string） */
export function playSocialFx(job: { kind: FxKind; fromKey: string; toKey: string; meKey: string; fromId: string }): boolean {
  const k = (s: string) => s as unknown as number;
  return enqueueFx({ kind: job.kind, from: k(job.fromKey), to: k(job.toKey), mySeat: k(job.meKey), crack: true, muted: false, fromId: job.fromId });
}
