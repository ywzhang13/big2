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

// 預覽頁
ok(!previewAllowed({ NODE_ENV: "production" }) && previewAllowed({ NODE_ENV: "production", THIRTEEN_PREVIEW: "1" }), "預覽頁：正式環境沒設 THIRTEEN_PREVIEW 不開");
ok(readFileSync(new URL("../app/preview/spectate-room/page.tsx", import.meta.url), "utf8").includes("if (!previewAllowed()) notFound();"), "預覽頁有擋正式站");

if (failed) process.exit(1);
