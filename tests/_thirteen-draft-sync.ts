// 十三支觀戰理牌看牌前端（2026-12-06 老闆定案；阿妍〈十三支觀戰理牌看牌〉⑦-6、小宜〈觀戰理牌-十三支即時看同意者拖牌〉）。後端的權限和防外洩在 tests/flow/flow-thirteen-draft.ts D1–D9：
//   D10 玩家端送排列：人數 0 一筆都不送；人數 1、1 秒內改 10 次最多 4 筆、最後一筆是最新的；人數 0→1、th_draft_sync 馬上送（同一秒多個 sync 只回一次）；送出、409 之後不送；
//       ThArrange 只多一個排列改變時通知的 callback，理牌操作不變
//   D11 觀戰端收排列：別人的、別局的、比較舊的、格式不對的 th_draft 都丟掉；換人看、收回、換局、亮牌後排列清空；觀戰頻道訂閱好、重連、切回分頁帶 sync=1
//   D12 畫面：墩上和手上的牌跟排列一致；送出後照三墩、加一色多的 3 張留在手上；另外三家只有牌背；沒有「自己」的金色名牌；沒有新的說明文字（選人畫面的舊句子拿掉）
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-stub";
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");

const { buildDeck } = await import("../lib/thirteen");
const { DraftSender, DRAFT_GAP_MS } = await import("../components/thirteen/useDraftSync");
type Rows = { front: string[]; middle: string[]; back: string[] };
const deck = buildDeck();
const hand13 = deck.slice(0, 13), hand16 = deck.slice(13, 29);
const R = (front: string[] = [], middle: string[] = [], back: string[] = []): Rows => ({ front, middle, back });

// ---------- D10 玩家端 ----------
{
  // 假時鐘：setT 排進清單，advance 依時間執行
  let t = 0;
  const timers: { at: number; f: () => void; id: number }[] = [];
  let nid = 0;
  const setT = (f: () => void, ms: number) => { const id = ++nid; timers.push({ at: t + ms, f, id }); return id as unknown as ReturnType<typeof setTimeout>; };
  const clearT = (id: ReturnType<typeof setTimeout>) => { const i = timers.findIndex((x) => x.id === (id as unknown as number)); if (i >= 0) timers.splice(i, 1); };
  const advance = (ms: number) => { const end = t + ms; for (;;) { timers.sort((a, b) => a.at - b.at); const x = timers[0]; if (!x || x.at > end) break; timers.shift(); t = x.at; x.f(); } t = end; };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const sentAt: number[] = [];
  const make = (status = 200) => { const sent: Rows[] = []; sentAt.length = 0; const s = new DraftSender(async (r) => { sent.push(r); sentAt.push(t); return status; }, () => t, setT, clearT); return { s, sent }; };

  { const { s, sent } = make(); s.count(0); for (let i = 0; i < 5; i++) { s.rows(R([hand13[i].id])); advance(400); }
    ok(sent.length === 0, `D10-1 沒人在看：改 5 次排列，一筆都不送（${sent.length}）`); }
  { const { s, sent } = make(); s.count(1); const t0 = t;
    let last = R();
    for (let i = 0; i < 10; i++) { last = R(hand13.slice(0, Math.min(3, i + 1)).map((c) => c.id), hand13.slice(3, 3 + Math.max(0, i - 2)).map((c) => c.id)); s.rows(last); advance(99); }
    const n = sentAt.filter((x) => x < t0 + 1000).length;
    advance(DRAFT_GAP_MS);
    ok(n >= 1 && n <= 4 && JSON.stringify(sent[sent.length - 1]) === JSON.stringify(last), `D10-2 有 1 人在看：1 秒內改 10 次 → 這 1 秒送 ${n} 筆（≤4），最後補一筆最新的排列（共 ${sent.length} 筆）`); }
  { const { s, sent } = make(); s.rows(R([hand13[0].id])); s.count(0); ok(sent.length === 0, "D10-3 人數 0 時記著目前排列、不送");
    s.count(2); ok(sent.length === 1 && sent[0].front[0] === hand13[0].id, "D10-3 人數 0→2：馬上送一次目前的排列"); }
  { const { s, sent } = make(); s.count(1); s.rows(R([hand13[0].id])); advance(1000); const n0 = sent.length;
    s.syncRequest(); ok(sent.length === n0 + 1, "D10-4 收到 th_draft_sync：馬上送一次（不等節流）");
    advance(200); s.syncRequest(); s.syncRequest(); ok(sent.length === n0 + 1, "D10-4 同一秒內又來 2 個 sync：不重送");
    advance(1000); s.syncRequest(); ok(sent.length === n0 + 2, "D10-4 過了 1 秒的 sync：照送"); }
  { const { s, sent } = make(); s.rows(R([hand13[0].id])); s.syncRequest(); ok(sent.length === 1, "D10-5 人數還沒更新（0）就收到 sync：照送一次（有人剛被同意）");
    s.rows(R([hand13[1].id])); advance(1000); ok(sent.length === 1, "D10-5 之後的排列變化：人數 0 照樣不送"); }
  { const { s, sent } = make(); s.count(1); s.rows(R([hand13[0].id])); advance(1000); const n0 = sent.length;
    s.stop(); s.rows(R([hand13[1].id])); s.syncRequest(); s.count(0); s.count(1); advance(2000);
    ok(sent.length === n0, "D10-6 送出（stop）之後：排列、sync、人數變化都不再送"); }
  { const { s, sent } = make(409); s.count(1); s.rows(R([hand13[0].id])); await flush(); advance(1000); const n0 = sent.length;
    s.rows(R([hand13[1].id])); advance(1000); s.syncRequest(); ok(sent.length === n0, "D10-7 伺服器回 409（已送出、換局）：之後不再送"); }

  const arr = code("components/thirteen/ThArrange.tsx"), page = code("app/thirteen/page.tsx");
  const diffOnly = (arr.match(/onRowsChange/g) ?? []).length;
  ok(/useEffect\(\(\) => \{ onRowsChange\?\.\(rows\); \}, \[rows, onRowsChange\]\);/.test(arr) && diffOnly === 4,
    `D10-8 ThArrange 只多一個 onRowsChange（props 型別、參數、一個 effect props、參數、effect 和依賴 共 ${diffOnly} 處），不碰 reducer 和拖放`);
  ok(arr.indexOf("onSubmit(state.submitted)") < arr.indexOf("onRowsChange?.(rows)"), "D10-8 通知排在送出之後：送出那一次先停掉送排列");
  ok(/useDraftSync\(join, arrangingNow \? view\.handNo : null, spectateMenu\?\.count \?\? 0, arrangingNow\)/.test(page) && /onRowsChange=\{draft\.onRowsChange\}/.test(page) && /stopDraft\(\); void onSubmit\(a\)/.test(page),
    "D10-9 玩家頁：人數用 ☰ 觀戰管理同一個數字（spectateMenu.count），送出時先停");
}

// ---------- D11 觀戰端 ----------
{
  const { acceptDraft } = await import("../components/thirteen/useThirteenWatch");
  const ctx = { playerId: "p1", handNo: 3 };
  const m = (o: Record<string, unknown> = {}) => ({ playerId: "p1", handNo: 3, at: 1000, rows: R(["a"]), ...o });
  const a = acceptDraft(null, m(), ctx);
  ok(!!a && a.rows.front[0] === "a" && a.snap, "D11-1 第一筆排列：收下，直接顯示（不播動畫）");
  ok(acceptDraft(a, m({ playerId: "p0", at: 2000 }), ctx) === a, "D11-2 不是現在看的人的排列：丟掉（同時被兩位同意也不混在一起）");
  ok(acceptDraft(a, m({ handNo: 2, at: 2000 }), ctx) === a, "D11-3 別局的排列：丟掉");
  ok(acceptDraft(a, m({ at: 900, rows: R(["old"]) }), ctx) === a && acceptDraft(a, m({ at: 1000, rows: R(["same"]) }), ctx) === a, "D11-4 比手上舊（或同時間）的排列：丟掉");
  ok([m({ rows: { front: [1], middle: [], back: [] } }), m({ at: "x" }), m({ rows: null }), null, "x"].every((p) => acceptDraft(a, p, ctx) === a), "D11-5 格式不對：丟掉");
  const b = acceptDraft(a, m({ at: 1100, rows: R(["a"], ["b"]) }), ctx);
  ok(!!b && b.rows.middle[0] === "b" && !b.snap && acceptDraft(b, m({ at: 1200 }), ctx, true)?.snap === true, "D11-6 新的排列：收下、播動畫；sync 之後補到的：直接顯示");
  const w = code("components/thirteen/useThirteenWatch.ts");
  ok(/setView\(null\); setClosed\(null\); setDraft\(null\);/.test(w), "D11-7 離開、換人看、收回（target 變了）：排列跟牌桌一起清掉");
  ok(/draft\.playerId === target\?\.playerId && draft\.handNo === th\.handNo/.test(w), "D11-8 只用現在看的人、這一局（targetHand 的局數）的排列：換局、亮牌（沒有 targetHand）就不用");
  ok(/ch\.on\("broadcast", \{ event: "th_draft" \}/.test(w) && /status === "SUBSCRIBED"\) pullSync\.current\?\.\(\)/.test(w), "D11-9 th_draft 在自己的觀戰頻道收；訂閱好才帶 sync=1 請同意者補送");
  ok(/const back = \(\) => \{ if \(!document\.hidden\) void pull\(true\); \};/.test(w) && /if \(subscribedOnce\) void pull\(true\)/.test(w), "D11-10 切回分頁、網路恢復、重連：帶 sync=1");
  ok(!/channel\(join|th-seat|playerId=/.test(w), "D11-11 觀戰端仍不訂閱玩家座位頻道、不帶 playerId 讀狀態");
}

// ---------- D12 畫面 ----------
{
  const ThWatchHand = (await import("../components/thirteen/ThWatchHand")).default;
  const names = ["老闆", "小明", "阿明", "小華"];
  const others = [1, 2, 3].map((seat) => ({ seat, name: names[seat], score: seat * 100, avatarUrl: null, submitted: seat === 1 }));
  const props = { hand: hand13, submitted: null, rows: null, snap: true, lucky: null, target: { seat: 0, name: "老闆", score: 400, avatarUrl: null }, others, left: 38 };
  const at = (h: string, id: string) => new RegExp(`data-th-wh-card="${id}" data-th-wh-at="(\\w+)"`).exec(h)?.[1];
  const count = (h: string, where: string) => (h.match(new RegExp(`data-th-wh-at="${where}"`, "g")) ?? []).length;
  const rows = R(hand13.slice(0, 2).map((c) => c.id), hand13.slice(2, 5).map((c) => c.id), []);
  const h = html(createElement(ThWatchHand, { ...props, rows, snap: false }));
  ok(count(h, "front") === 2 && count(h, "middle") === 3 && count(h, "back") === 0 && count(h, "hand") === 8 && at(h, hand13[3].id) === "middle",
    "D12-1 墩上和手上的牌跟排列一致（頭 2、中 3、尾 0、手上 8）");
  const faces = [...h.matchAll(/data-th-wh-card="([^"]+)"/g)].map((x) => x[1]);
  ok(faces.length === 13 && faces.every((id) => hand13.some((c) => c.id === id)), "D12-2 牌面只有被看的玩家這手牌（13 張）");
  ok((h.match(/data-th-wh-other=/g) ?? []).length === 3 && (h.match(/class="th-wh-backs"/g) ?? []).length === 3, "D12-3 另外三家：各 3 張牌背＋名牌，沒有牌面");
  ok(!/gp is-me|class="gp[^"]*is-me/.test(h), "D12-4 沒有「自己」的金色名牌");
  ok((h.match(/data-gp-thinking/g) ?? []).length === 3 && (h.match(/aria-label="已送出"/g) ?? []).length === 1, "D12-5 理牌中：被看的玩家和沒送出的兩家有思考中，已送出的那家 ✓");
  const btns = h.match(/<button[^>]*>/g) ?? [];
  ok(btns.length === 1 && btns[0].includes("mjm-menu") && !/送出|推薦排法|重新選牌|對調|✕/.test(h.replace(/<[^>]+>/g, " ")), "D12-6 只有 ☰ 選單，沒有理牌按鈕（送出、推薦、快捷鈕、✕）");
  const text = h.replace(/<[^>]+>/g, " ").replace(/頭墩|中墩|尾墩|彩金|思考中|老闆|小明|阿明|小華|[老小阿]|[−+\-\d.\s]/g, "");
  ok(text === "", `D12-7 沒有新的說明文字（除了墩名、名字和頭像字、分數、思考中、倒數，剩下：「${text}」）`);
  const unknown = html(createElement(ThWatchHand, { ...props, rows: R(["XX9", hand13[0].id, hand13[0].id], [deck[40].id]) }));
  ok(count(unknown, "front") === 1 && count(unknown, "middle") === 0 && !unknown.includes("XX9"), "D12-8 排列裡不是這手牌的 id、重複的：忽略");
  const sub = { front: hand16.slice(0, 3), middle: hand16.slice(3, 8), back: hand16.slice(8, 13) };
  const h16 = html(createElement(ThWatchHand, { ...props, hand: hand16, submitted: sub, rows: R(), snap: false }));
  ok(count(h16, "front") === 3 && count(h16, "middle") === 5 && count(h16, "back") === 5 && count(h16, "hand") === 3 && hand16.slice(13).every((c) => at(h16, c.id) === "hand"),
    "D12-9 加一色送出後：照最後的三墩（優先於即時排列），多的 3 張留在手牌區");
  ok(!h16.includes('data-gp-thinking="0"') && h.includes('data-gp-thinking="0"') && h16.includes("th-wh-me-ok") && !h.includes("th-wh-me-ok"), "D12-10 被看的玩家送出後：思考中換成 ✓");
  const wp = read("app/thirteen/watch/page.tsx");
  ok(!wp.includes("理牌時看不到任何人的牌") && /hint="觀戰只能看，不能操作、聊天或發語音"/.test(wp), "D12-11 選人畫面的舊句子拿掉，不換新句子");
  ok(/view\.phase === "arranging" \? view\.targetHand \?\? null : null/.test(wp) && /<ThWatchHand /.test(wp), "D12-12 只在理牌中、有 targetHand 時蓋上這層（亮牌照舊用牌桌）");
}

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
