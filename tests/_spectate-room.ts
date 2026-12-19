// 觀戰者的房間畫面（決策 283 F1）：座位三種狀態（申請觀戰／等待同意／進入觀戰）＋冷卻、觀戰區 n/10 和頭像、沒有複製連結、最下面一格等人／開打字、
//   名字下面的狀態字沿用「選擇想看的玩家」的字；預覽頁正式環境 404
import { readFileSync } from "node:fs";
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`export async function load(u, c, n) { return u.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : n(u, c); }`));
const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { default: SpectateRoom, seatStatus } = await import("../components/spectate/SpectateRoom");
const { previewAllowed } = await import("../app/thirteen/preview/gate");
type T = import("../lib/spectate/client").SpectateTarget;

let failed = 0;
const ok = (c: boolean, msg: string) => { if (!c) failed++; console.log(`${c ? "✅" : "❌"} ${msg}`); };
const now = Date.now();
const base = (seat: number, name: string): T => ({ playerId: `p${seat}`, name, avatarUrl: null, seat, viewerCount: 0, status: "available", expiresAt: null, cooldownUntil: null, canRequest: true });
const players: T[] = [
  { ...base(0, "今晚打老虎不睡覺"), status: "pending", expiresAt: now + 23_400, canRequest: false },
  { ...base(1, "雀神大叔又來了喔"), status: "approved", canRequest: false },
  { ...base(2, "阿嬤說不要再打了"), status: "rejected", cooldownUntil: now + 12_400, canRequest: false },
  base(3, "老闆"),
];
const watchers = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `w${i}`, name: `觀眾${i}`, avatarUrl: i === 0 ? "https://x/a.png" : null }));
const noop = () => {};
const html = (o: { players?: T[]; n?: number; playing?: string | null; watchLabel?: string }) => renderToStaticMarkup(h(SpectateRoom, {
  game: "pickred", code: "8094", summary: ["2 輪・8 局"], players: o.players ?? players, hostId: "p0", playing: o.playing ?? null,
  watchers: watchers(o.n ?? 0), watchLabel: o.watchLabel, onApply: noop, onWatch: noop, onLeave: noop,
}));

// 狀態字（名字下面）
ok(seatStatus(players[0], 0).text === "等待回應・剩 24 秒" && !seatStatus(players[0], 0).canApply, "等待回應：寫剩幾秒、按鈕變灰");
ok(seatStatus(players[1], 0).text === "已同意" && seatStatus(players[1], 0).tone === "approved", "已同意：綠字");
const rj = seatStatus(players[2], 0);
ok(rj.text === "已拒絕・13 秒後可再申請" && rj.tone === "rejected" && !rj.canApply, "已拒絕冷卻中：紅字寫秒數、按鈕變灰");
ok(seatStatus({ ...players[2], cooldownUntil: null, canRequest: true }, 0).text === "已拒絕・可以再次申請", "冷卻結束：已拒絕・可以再次申請");
ok(seatStatus(players[3], 0).text === "" && seatStatus(players[3], 0).canApply, "還沒申請：名字下面不寫字、可以按");

// 畫面
const a = html({ n: 3, playing: "開打中 第 3/8 局" });
ok((a.match(/data-spectate-apply="\d"/g) ?? []).length === 3 && (a.match(/data-spectate-watch="1"/g) ?? []).length === 1, "已同意那家是「進入觀戰」，其他三家是「申請觀戰」");
ok(/data-spectate-apply="0"[^>]*disabled|disabled=""[^>]*data-spectate-apply="0"/.test(a) && /data-spectate-apply="2"[^>]*disabled|disabled=""[^>]*data-spectate-apply="2"/.test(a), "等待回應、冷卻中的申請鈕 disabled");
ok(!/disabled=""[^>]*data-spectate-apply="3"/.test(a), "還沒申請的那家可以按");
ok(a.includes(">進入觀戰<") && html({ watchLabel: "觀看視角" }).includes(">觀看視角<"), "進入觀戰按鈕字可換（麻將「觀看視角」）");
ok(a.includes("房主") && (a.match(/gl-tag host/g) ?? []).length === 1, "房主標籤只在房主那家");
ok(!a.includes("data-gl-copy") && a.includes(">離開觀戰<"), "觀戰者沒有複製邀請連結，左欄是「離開觀戰」");
ok(a.includes("開打中 第 3/8 局") && a.includes("gl-btn mute live"), "開打中：最下面那格寫進度");
ok(html({ players: players.slice(0, 3) }).includes("等待玩家 3/4") && html({}).includes("等待房主開始"), "等人中：等待玩家 n/4、滿了寫等待房主開始");
for (const n of [0, 3, 10]) {
  const s = html({ n });
  const strip = s.slice(s.indexOf("gl-watch"), s.indexOf("gl-leave"));
  ok(s.includes(`data-gl-watch="${n}"`) && strip.replace(/<!-- -->/g, "").includes(`</svg>${n}/10</span>`) && (strip.match(/class="av"/g) ?? []).length === n, `觀戰區 ${n} 人：寫 ${n}/10、頭像 ${n} 個`);
}
ok(html({ n: 12 }).includes('data-gl-watch="10"'), "超過 10 人只算 10");
ok(html({ n: 1 }).includes('src="https://x/a.png"') && html({ n: 1 }).includes(">觀<"), "有照片的蓋在名字第一個字上");
ok(!html({ n: 3 }).includes("data-gl-wlist"), "名單預設不打開");

// 審伯 R1：觀戰區、名單的照片要蓋在字上（同座位）：頭像 relative、img 絕對定位填滿＋object-fit cover（實際畫面另有 .tmp/f1/photo.mjs 三尺寸逐像素量）
const css = readFileSync(new URL("../components/spectate/spectateRoom.css", import.meta.url), "utf8");
ok(/\.gl-watch \.av, \.gl-wlist \.av \{[^}]*position: relative/.test(css) && /\.gl-watch \.av img, \.gl-wlist \.av img \{[^}]*position: absolute; inset: 0;[^}]*object-fit: cover/.test(css), "觀戰區、名單的頭像照片蓋滿圓形（relative＋absolute cover）");

// F2／F3（決策 283／286）：查到房間就畫房間畫面；等人中／開打中、設定摘要、觀戰區、滿了、自動進牌桌
const { default: SpectatePicker, roomSummary } = await import("../components/spectate/SpectatePicker");
const { autoWatchSeat, roomPollMs, viewersFrom } = await import("../components/spectate/useSpectateRoomFeed");
type R = import("../lib/spectate/client").SpectateRoom;
const room = (o: Partial<R>): R => ({ roomId: "r1", code: "8094", serverNow: now, players, ...o });
const vw = (n: number) => ({ n, cap: 10, list: Array.from({ length: n }, (_, i) => ({ name: `觀眾${i}`, avatarUrl: null })) });
const pick = (r: R, game: "thirteen" | "mahjong" = "thirteen") => renderToStaticMarkup(h(SpectatePicker, {
  game, code: r.code, setCode: noop, room: r, skew: 0, error: null, setError: noop, busy: false, lineIn: true, lede: "", watchLabel: "進入觀戰",
  onLookup: noop, onLogin: noop, onHome: noop, onApply: noop, onWatch: noop, toast: null, revoked: null,
}));
const wait = pick(room({ status: "waiting", settings: { baseScore: 10, mode: "ghost", totalHands: 8 }, viewers: vw(3) }));
ok(wait.includes("data-gl-spectate") && !wait.includes("選擇想看的玩家") && wait.includes('data-spectate-status="waiting"'), "F2 查到房間：畫房間畫面（不是選人清單）");
ok(/data-gl-status="true">等待房主開始</.test(wait), "F2 等人中：最下面那格寫等人（四人到齊＝等待房主開始）");
ok(wait.includes("<span>底分 10</span><span>鬼牌模式</span><span>8 局</span>"), "F2 設定摘要用大廳列表的字（settingsParts）");
ok(wait.replace(/<!-- -->/g, "").includes("</svg>3/10</span>") && (wait.match(/class="av"/g) ?? []).length >= 3, "F2 觀戰區 n/10＋頭像（查房的 viewers）");
ok(/data-spectate-watch="1"[^>]*>|disabled=""[^>]*data-spectate-watch="1"/.test(wait) && /<button[^>]*disabled=""[^>]*data-spectate-watch="1"/.test(wait), "F2 等人中已同意那家：進入觀戰先灰（還沒有牌桌）");
const play = pick(room({ status: "playing", viewers: vw(3) }));
ok(play.replace(/<!-- -->/g, "").includes(">開打中</div>") && !/<button[^>]*disabled=""[^>]*data-spectate-watch="1"/.test(play), "F2 開打中：最下面寫開打中、已同意可以進入觀戰");
ok(roomSummary("mahjong", { totalRounds: 2, basePoints: 100, fanPoints: 20 }).join() === "底 100,台 20,2 圈" && roomSummary("big2", null).length === 0, "F3 麻將摘要；開打中沒給 settings 就不放");
const full = pick(room({ status: "waiting", viewers: vw(10), players: players.filter((p) => p.status !== "approved") }));
ok((full.match(/觀戰已滿/g) ?? []).length === 2 && /<button[^>]*disabled=""[^>]*data-spectate-apply="3"/.test(full) && full.includes("等待回應・剩"), "F2 第 11 位：10/10 而且沒人同意我 → 能申請的座位寫觀戰已滿、申請鈕灰；等待回應的照舊倒數");
const fullMine = pick(room({ status: "waiting", viewers: vw(10) }));
ok(!fullMine.includes("觀戰已滿"), "F2 10/10 但我已經在看這桌（有人同意我）：照常可以申請別家（K5 規則）");
ok(autoWatchSeat("waiting", room({ status: "playing" })) === 1 && autoWatchSeat("playing", room({ status: "playing" })) === null
  && autoWatchSeat("waiting", room({ status: "waiting" })) === null && autoWatchSeat(undefined, room({ status: "playing" })) === null
  && autoWatchSeat("waiting", room({ status: "playing", players: players.filter((p) => p.status !== "approved") })) === null, "F2 只有「等人中→開打、我已被同意」才自動進牌桌");
ok(roomPollMs("waiting") === 5000 && roomPollMs("playing") === 2000 && roomPollMs(undefined) === 2000, "F2 等人中 5 秒重查、開打中照舊 2 秒");
ok(viewersFrom({ counts: {}, viewers: vw(2) })?.n === 2 && viewersFrom({ counts: {} }) === null && viewersFrom(null) === null, "F2 廣播的觀戰區：格式對才換");
const flow = readFileSync(new URL("../components/spectate/useSpectateFlow.ts", import.meta.url), "utf8");
const mj = readFileSync(new URL("../app/mahjong/watch/page.tsx", import.meta.url), "utf8");
ok([flow, mj].every((f) => /useSpectateRoomFeed\(/.test(f) && /roomPollMs\(listStatus\)/.test(f) && /autoWatchSeat\(was, d\)/.test(f) && /spectate_full"\) flash\("觀戰已滿"\)/.test(f)), "F2／F3 三款共用流程和麻將觀戰頁都接上：重查間隔、頻道、自動進牌桌、已滿提示");

ok([[flow, "skewOf"], [mj, "clockSkew"]].every(([f, fn]) => f.includes(`const serverNow = room?.serverNow;\n  const skew = useMemo(() => ${fn}(serverNow), [serverNow]);`) && !/useMemo\(\(\) => \w+\(room\?\.serverNow\), \[room\]\)/.test(f)),
  "F2-R1 時差只跟查房的 serverNow 走：觀戰區廣播換 viewers 不重算（瀏覽器四款 × 時鐘快慢另見 .tmp/f2/skew.mjs）");

// F4（決策 287）：玩家等人畫面左欄加同一條觀戰區＋等人中的觀戰申請小卡；複製邀請連結、開始、退出都還在
const { WaitingRoom } = await import("../components/gameLobby/GameLobby");
const { ViewersZone } = await import("../components/spectate/WaitingSpectate");
const act = async () => ({ ok: true });
const wSeats = [{ id: "h", seat: 0, name: "房主", me: true, host: true }, { id: "a", seat: 1, name: "阿三", me: false, host: false }, { id: "b", seat: 2, name: "小美", me: false, host: false }, { id: "c", seat: 3, name: "老闆", me: false, host: false }];
const wr = (watch?: ReturnType<typeof h>) => renderToStaticMarkup(h(WaitingRoom, { game: "thirteen", code: "4303", inviteUrl: "x", summary: ["底分 10"], seats: wSeats, isHost: true, watch, onStart: act, onLeave: act, onKick: act }));
const wz = wr(h(ViewersZone, { viewers: vw(2) })).replace(/<!-- -->/g, "");
ok(/class="gl wait gl-st gl-spx /.test(wz) && /gl-chips[\s\S]*<\/svg>2\/10<\/span>[\s\S]*data-gl-leave/.test(wz) && (wz.match(/class="av"/g) ?? []).length >= 2,
  "F4 等人畫面有觀戰區：套觀戰者那套 .gl-spx 左欄、放在設定摘要和退出之間、n/10＋頭像");
ok(/data-gl-copy/.test(wz) && /data-gl-leave/.test(wz) && /data-gl-start[^>]*>開始遊戲</.test(wz) && (wz.match(/data-gl-kick=/g) ?? []).length === 3, "F4 複製邀請連結、開始、退出、踢人都還在");
const plainW = wr();
ok(!/gl-spx/.test(plainW) && !/\/10<\/span>/.test(plainW.replace(/<!-- -->/g, "")), "F4 沒給 watch（麻將客滿畫面）：跟原本一樣，沒有觀戰區");
const unk = renderToStaticMarkup(h(ViewersZone, { viewers: null })).replace(/<!-- -->/g, "");
ok(unk.includes("</svg>–/10</span>") && !unk.includes("0/10") && /data-gl-watch=""[^>]*disabled|disabled=""[^>]*data-gl-watch=""/.test(unk), "F4-R1 還沒拿到名單（讀狀態、廣播都還沒有）：寫「–/10」不能點，不當成 0 人");
ok(renderToStaticMarkup(h(ViewersZone, { viewers: vw(0) })).replace(/<!-- -->/g, "").includes("</svg>0/10</span>"), "F4-R1 拿到名單而且真的沒人：0/10");
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const hooks = ["components/thirteen/useThirteenRoom.ts", "components/pickred/usePickredRoom.ts", "hooks/useGame.ts", "hooks/useMahjong.ts"].map(src);
ok(hooks.every((f) => /viewersFrom\((msg\.)?payload\)/.test(f) && /if \(vw\) \{ vwSeqRef\.current\+\+; (setSpectatorViewers\(vw\)|setViewersAt\(\{ rid: roomIdRef\.current, v: vw \}\)); \}/.test(f) && /spectatorViewers[,:]/.test(f)), "F4 四款房間 hook 都從 <遊戲>_spectators 廣播收觀戰區名單、交給畫面");
ok(hooks.every((f) => /const vwAt = vwSeqRef\.current;/.test(f) && /if \(vw && vwAt === vwSeqRef\.current\)/.test(f) && /vwSeqRef\.current\+\+;/.test(f)),
  "F4-R1 四款讀狀態都拿 viewers（第一次、重連、回前景都會讀狀態）；請求途中收過廣播就不用這份舊的");
ok(/viewersFrom\(data\.gameState \?\? data\)/.test(hooks[3]), "F4-R1 麻將：等人中 viewers 在最上層、開打中在 gameState 裡");
ok([hooks[2], hooks[3]].every((f) => /spectatorViewers: viewersAt && viewersAt\.rid === roomId \? viewersAt\.v : null/.test(f)) && [hooks[0], hooks[1]].every((f) => /setSpectatorViewers\(null\);/.test(f)),
  "F4-R1 換房不沿用上一房的名單（大老二、麻將認房號；十三支、撿紅點換房清空）");
const pages = ["app/thirteen/page.tsx", "app/pickred/page.tsx", "app/big2/page.tsx", "app/mahjong/page.tsx"].map(src);
ok(pages.every((f) => /watch=\{[^}]*<ViewersZone viewers=\{[\w.]*spectatorViewers\} \/>/.test(f) && /<WaitingSpectateCard game="(thirteen|pickred|big2|mahjong)"/.test(f)), "F4 四款等人畫面都接上觀戰區和申請小卡");
ok(["components/gameLobby/GameWaiting.tsx", "components/thirteen/ThWaiting.tsx", "components/pickred/PrWaiting.tsx"].map(src).every((f) => /watch\?: ReactNode/.test(f) && /watch=\{watch\}|\{\.\.\.|watch,/.test(f)), "F4 十三支／撿紅點的等人元件把 watch 傳到 WaitingRoom");
// 決策 287／288（後端 c5d743e）：房主標籤看 hostSeat、開打中最下面寫第幾局／第幾圈、開打中也有設定摘要；欄位缺就只寫「開打中」
const { playingText } = await import("../components/spectate/SpectatePicker");
ok(playingText({ round: 3, totalRounds: 8, roundUnit: "hand", handInRound: null }) === "開打中 第 3/8 局", "287 十三支／撿紅點／大老二：開打中 第 3/8 局");
ok(playingText({ round: 2, totalRounds: 4, roundUnit: "wind", handInRound: 3 }) === "開打中 第 2/4 圈 第 3 局", "287 麻將：開打中 第 2/4 圈 第 3 局");
ok([{}, { round: null, totalRounds: null, roundUnit: "hand" as const }, { round: 3, totalRounds: null, roundUnit: "hand" as const }, { round: 2, totalRounds: 4, roundUnit: "wind" as const, handInRound: null }]
  .map(playingText).join("|") === "開打中|開打中|開打中|開打中 第 2/4 圈", "287 欄位缺（舊後端沒給、查不到給 null）：退回只寫「開打中」，麻將沒有圈內局數就只寫圈");
const hostOf = (s: string) => (s.match(/data-spectate-target="(\d)"[\s\S]*?(?=data-spectate-target=|$)/g) ?? []).filter((x) => x.includes("gl-tag host")).map((x) => x.match(/target="(\d)"/)![1]).join();
ok(hostOf(pick(room({ status: "waiting", hostSeat: 2, viewers: vw(0) }))) === "2" && hostOf(pick(room({ status: "waiting", hostSeat: 0, viewers: vw(0) }))) === "0",
  "287 等人中：房主標籤在 hostSeat 那個座位，房主換人（hostSeat 變）標籤跟著換");
const pl = pick(room({ status: "playing", hostSeat: 3, settings: { mode: "ghost", baseScore: 10, totalHands: 8 }, round: 3, totalRounds: 8, roundUnit: "hand", viewers: vw(1) })).replace(/<!-- -->/g, "");
ok(hostOf(pl) === "3" && pl.includes(">開打中 第 3/8 局</div>") && pl.includes("<span>底分 10</span><span>鬼牌模式</span><span>8 局</span>"), "287 開打中：房主標籤、第幾局、設定摘要都有");
const old = pick(room({ status: "playing", viewers: vw(1) })).replace(/<!-- -->/g, "");
ok(hostOf(old) === "" && old.includes(">開打中</div>") && !old.includes("gl-chips"), "287 沒有新欄位（hostSeat、settings、局數都沒給）：沒有房主標籤、只寫開打中、不報錯");
ok(hostOf(pick(room({ status: "waiting", hostSeat: null, viewers: vw(0) }))) === "", "287 hostSeat null（房主不在座位表）：不放房主標籤");

// 預覽頁
ok(!previewAllowed({ NODE_ENV: "production" }) && previewAllowed({ NODE_ENV: "production", THIRTEEN_PREVIEW: "1" }), "預覽頁：正式環境沒設 THIRTEEN_PREVIEW 不開");
ok(readFileSync(new URL("../app/preview/spectate-room/page.tsx", import.meta.url), "utf8").includes("if (!previewAllowed()) notFound();"), "預覽頁有擋正式站");

if (failed) process.exit(1);
