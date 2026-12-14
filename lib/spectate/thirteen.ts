// 十三支接上共用觀戰（lib/spectate/routes.ts）。十三支自己的規則在 lib/thirteen/spectate.ts：
//   ・畫面和不在桌上的人看到的一樣（viewFor(s, null)，me 一律 null）：亮牌前其他三家只有「送出了沒」，亮牌後才有四家三墩
//   ・另加 targetHand（觀戰理牌看牌，2026-12-06）：理牌中只給同意者自己這局的牌和送出後的三墩，等人、亮牌後 null
//   ・sync=1（第一次讀、換人看、切回分頁、重連時帶）：理牌中、對方還沒送出，就送 th_draft_sync { handNo }（不含牌）到同意者的座位頻道，
//     請他的手機馬上送一次目前排列（POST /api/thirteen/draft → th_draft 到觀戰頻道）
import { loadRoom, loadRoomByCode, type ThirteenGameState, type ThRoom } from "@/lib/thirteen/db";
import { clock, viewFor } from "@/lib/thirteen/flow";
import { goneResponse, send } from "@/lib/thirteen/server";
import { atThirteenTable, startedThirteen, targetHandOf } from "@/lib/thirteen/spectate";
import { spectateRoutes, type SpectateTable } from "./routes";

const table: SpectateTable<ThRoom, ThirteenGameState> = {
  prefix: "th", loadRoom, loadRoomByCode, send,
  started: startedThirteen,
  atTable: (room, s, userId) => atThirteenTable(room.id, s, userId),
  gone: goneResponse,
  sv: (_room, s) => s.stateVersion,
  view: (_room, s, target) => ({ ...viewFor(s, null, clock.now()), targetHand: targetHandOf(s, target) }),
  syncEvent: (s, target) => {
    const p = s.players.find((x) => x.id === target)!;
    return s.phase === "arranging" && !p.arrangement ? { event: "th_draft_sync", payload: { handNo: s.handNo }, to: { playerId: p.id, userId: p.userId } } : null;
  },
};
export const thirteenSpectate = spectateRoutes(table);
