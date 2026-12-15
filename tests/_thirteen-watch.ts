// 十三支觀戰前端（老闆 2026-12-03：跟麻將一樣，由被看的那位玩家同意）。伺服器不給牌的證明在 tests/flow/flow-thirteen-room.ts P1～P4；這裡測畫面：
//   A 共用的前端呼叫：不給遊戲＝麻將網址，給 thirteen＝十三支網址
//   B 觀戰者的理牌畫面：沒有任何牌面、沒有「自己」；亮牌沒有第一人稱彈孔；本局結算沒有「確認」，只有「離開觀戰」；總結算是「離開觀戰」
//   C 玩家原本的畫面不變（不傳觀戰參數）；名牌旁人數、☰ 觀戰管理
//   D 同步：失敗碼怎麼處理；不碰任何玩家的座位頻道、不帶 playerId 讀狀態
//   E 大廳：已開局 → 觀戰頁，遊客只提示
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThGameView } from "../components/thirteen/useThirteenRoom";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");

{
  const S = await import("../lib/mahjong/spectateClient");
  const seen: string[] = [];
  const g = globalThis as unknown as { fetch: unknown };
  const keep = g.fetch;
  g.fetch = async (u: unknown) => { seen.push(String(u)); return new Response("{}", { status: 200 }); };
  const all = async (game?: "thirteen") => {
    seen.length = 0;
    await S.lookupRoom("1234", game); await S.requestSpectate("r", "p", game); await S.fetchView("r", "p", game);
    await S.fetchManage("r", "p", game); await S.respondSpectate("r", "p", "q", true, game); await S.revokeSpectate("r", "p", undefined, game);
    return seen.map((u) => u.replace(/\?.*/, "").replace(/^https?:\/\/[^/]+/, ""));
  };
  const want = (game: string) => ["room", "request", "view", "manage", "respond", "revoke"].map((x) => `/api/${game}/spectate/${x}`).join();
  const mj = (await all()).join(), th = (await all("thirteen")).join();
  g.fetch = keep;
  ok(mj === want("mahjong") && th === want("thirteen"), `A1 六支 API：不指定遊戲都是麻將、指定 thirteen 都是十三支${mj === want("mahjong") ? "" : `（${mj}）`}`);
}

const ThTable = (await import("../components/thirteen/ThTable")).default;
const ThReveal = (await import("../components/thirteen/ThReveal")).default;
const { ThFinalResult } = await import("../components/thirteen/ThResult");
const { buildTimeline } = await import("../components/thirteen/revealTimeline");
const { buildCase } = await import("../app/thirteen/preview/reveal/cases");
const rv = buildCase("gun")!;
const names = ["老闆", "小明", "阿明", "小華"];
const base: ThGameView = {
  status: "playing", code: "1234", sv: 1, phase: "arranging", handNo: 2, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: 0, arrangeDeadline: Date.now() + 30_000,
  players: names.map((name, seat) => ({ id: `p${seat}`, name, seat, submitted: seat === 1 })), me: null, reveal: null, playerScores: [0, 0, 0, 0],
};
const posOf = (h: string, seat: number) => new RegExp(`data-seat="${seat}" data-th-pos="(\\w+)"`).exec(h)?.[1];
{
  const h = html(createElement(ThTable, { view: base, now: Date.now(), clockSkew: 0, watchSeat: 2, viewers: { p2: 3, p0: 0 } }));
  const faces = [...h.matchAll(/src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !/card-back|felt/.test(s));
  ok(faces.length === 0, `B1 理牌中：畫面上只有牌背，牌面圖 0 張（${faces.slice(0, 2).join("、") || "無"}）`);
  ok(posOf(h, 2) === "bottom" && posOf(h, 3) === "right" && posOf(h, 0) === "top" && posOf(h, 1) === "left", "B2 被看的那位在下方，其他三家照座位排");
  ok(!/class="gp is-me/.test(h) && (h.match(/data-gp-thinking/g) ?? []).length === 3, "B3 沒有「自己」的金色名牌；還沒送出的三家顯示思考中，送出的那家沒有");
  ok((h.match(/data-spectate-count="3"/g) ?? []).length === 1 && !/data-spectate-count="0"/.test(h), "B4 觀戰人數掛在那位的名牌上，0 人不顯示");
  const mine = html(createElement(ThTable, { view: { ...base, me: { seat: 0, hand: [], arrangement: null } }, now: Date.now(), clockSkew: 0 }));
  ok(/class="gp is-me/.test(mine) && !/data-spectate-count/.test(mine), "C1 玩家自己的牌桌不變：下方是自己、金色名牌");
}
{
  const view = { ...base, phase: "revealed" as const, reveal: rv, players: base.players.map((p) => ({ ...p, submitted: true })), nextReady: ["p1"] };
  const draw = (watch: boolean, over = false) => {
    const now = Date.now();
    return html(createElement(ThReveal, { view: watch ? view : { ...view, me: { seat: 2, hand: [], arrangement: null } }, rv: { ...rv, over }, startAt: now - 60_000, settleAt: now - 100,
      confirmBy: null, confirmed: false, onConfirm: () => {}, confirmLabel: over ? "看總結算" : "確認", ...(watch ? { watch: { seat: 2, onLeave: () => {} } } : {}) }));
  };
  const w = draw(true), p = draw(false);
  ok(!/data-th-confirm/.test(w) && /data-th-watch-leave="ghost"[^>]*>離開觀戰</.test(w) && /確認 1\/4/.test(w), "B5 本局結算：沒有「確認」，換成「離開觀戰」；「確認 1/4」照常看得到");
  ok(!/gr-row me/.test(w) && !/還在等[^<]*你/.test(w), "B6 本局結算沒有哪一列是「自己」，「還在等」寫名字");
  ok(/data-th-confirm/.test(p) && /gr-row me/.test(p) && !/data-th-watch-leave/.test(p), "C2 玩家的本局結算不變");
  ok(/看總結算/.test(draw(true, true)), "B7 最後一局：觀戰者按「看總結算」（只換自己的畫面）");
  const shot = [0, 1, 2, 3].find((s) => rv.stats[s].gunned > 0)!;
  const now = Date.now();
  const hole = (watch: boolean) => html(createElement(ThReveal, { view: watch ? view : { ...view, me: { seat: shot, hand: [], arrangement: null } }, rv, startAt: now - buildTimeline(rv).end + 300, settleAt: now + 300,
    confirmBy: null, confirmed: false, onConfirm: () => {}, ...(watch ? { watch: { seat: shot, onLeave: () => {} } } : {}) }));
  ok(/data-th-hole-big/.test(hole(false)) && !/data-th-hole-big/.test(hole(true)), "B8 第一人稱大彈孔只給被打的本人，觀戰者沒有");
  const fin = (watching: boolean) => html(createElement(ThFinalResult, { players: names.map((playerName, seat) => ({ seat, playerName, totalScore: 0 })), mySeat: 2, hands: 8, stats: null, onLobby: () => {}, watching }));
  ok(/離開觀戰/.test(fin(true)) && !/回大廳/.test(fin(true)) && !/gr-row me/.test(fin(true)) && /回大廳/.test(fin(false)) && /gr-row me/.test(fin(false)), "B9 總結算：觀戰者是「離開觀戰」，玩家照舊「回大廳」");
}
{
  const { watchOutcome } = await import("../components/thirteen/useThirteenWatch");
  const rec = { endReason: "completed", players: [], finalHand: null };
  const k = (s: number, b: Record<string, unknown> = {}) => watchOutcome(s, b).kind;
  ok(k(403) === "revoked" && k(404) === "gone" && k(410, { record: rec }) === "ended" && k(410) === "wait" && k(500) === "ignore" && k(0) === "ignore",
    "D1 403＝被收回、404＝房間不在、410 有紀錄＝總結算、410 還沒有紀錄＝等一下再抓、網路錯誤不動畫面");
  const w = watchOutcome(429, { retryAfterMs: 20_000 });
  ok(w.kind === "wait" && w.ms === 5000, "D2 429 照伺服器說的等，最多 5 秒");
  const code = (read("components/thirteen/useThirteenWatch.ts") + read("app/thirteen/watch/page.tsx")).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  ok(!/api\/thirteen\/(state|submit|tick|next-game|join|leave)/.test(code) && !/useThirteenRoom\(/.test(code), "D3 觀戰頁不呼叫玩家的 API（state、submit、tick、next-game、join、leave）");
  ok((code.match(/\.channel\(/g) ?? []).length === 2 && /channel\(`th-\$\{target\.code\}`\)/.test(code) && /channel\(spectator\)/.test(code), "D4 只訂閱房間公開頻道和自己的觀戰頻道");
}
{
  const page = read("app/thirteen/page.tsx"), social = read("components/thirteen/ThSocial.tsx");
  // 共用合併 C6：加入流程搬到共用 useRoomEntry（網址用設定的 game），十三支頁帶 game: "thirteen"
  const entry = read("components/gameLobby/useRoomEntry.tsx");
  ok(/r\.body\.error === "started"/.test(entry) && /router\.push\(`\/\$\{cfg\.game\}\/watch\?code=\$\{code\}`\)/.test(entry) && /需要 LINE 登入才能觀戰/.test(entry) && /game: "thirteen"/.test(page), "E1 大廳輸入已開局的房號：改去觀戰頁；遊客只提示");
  ok(/r\.body\.spectatorCounts\) setSpectatorCounts\(r\.body\.spectatorCounts\)/.test(read("components/thirteen/useThirteenRoom.ts")), "E3 重新整理後四家人數從狀態拿；沒帶就留著原本的");
  ok(/const skew = useMemo\(\(\) => clockSkew\(info\?\.serverNow\), \[info\]\)/.test(read("components/mahjong/spectate/SpectateHost.tsx")), "E4 申請卡的時差只在拿到新清單時算，倒數會動、過期會消失");
  ok(/canSend=\{!guest && !watching && !sendClosed\}/.test(social) && /enabled=\{!guest && !watching && canToss && phase === "table"\}/.test(social), "E2 觀戰者沒有聊天輸入、不能丟道具");
  const wpage = read("app/thirteen/watch/page.tsx");
  ok(/\n\s*\{social\(rs\.phase, rs\.hold\)\}/.test(wpage) && /revealed=\{!!show\?\.final \|\| view\.phase === "revealed"\} last=\{!!show\?\.final\}/.test(wpage), "E5 整場最後一局比牌，觀戰頁照樣掛互動和聊天框（只能看）");
}

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`合計：通過 ${results.length - fail}、失敗 ${fail}`);
process.exit(fail ? 1 : 0);
