// 撿紅點防外洩（規格 3.2、10.2、11：不能把牌面傳給別人再只靠畫面藏起來）。
// 對每一步、每一位玩家，把「給他的畫面資料（viewFor）」和「送給他的事件（to=all 或 to=他）」整包掃過，檢查：
//   L1 非莊家：切到的牌在翻開之前，從切牌那一刻起都找不到（每個切牌位置 0～51 都測，再加 2,000 局隨機）
//   L2 任何人（含莊家）：公共牌堆裡還沒翻的牌一張都找不到（莊家只多看得到切到的那張）
//   L3 別人的手牌找不到
//   L4 重洗：沒資格的人看不到別人的重洗原因；強制重洗的公告只有海底四張，沒有被作廢那副的手牌和切到的牌
//   L5 莊家：切完到翻開之前，畫面資料一直帶著切到的牌（重連也拿得回來）
//   L6 觀戰（spectatorView，2026-12-15）：看任何一家，都只拿得到那一家的手牌；整副牌、牌堆、切到的牌（就算看的是莊家）、重洗原因都拿不到
import { cut, viewFor, type Card, type HandState, type PrEvent, type Seat } from "../lib/pickred";
import { newHand } from "../lib/pickred";
import { randomStep, seeded } from "./support/pickred-sim";
import { spectatorView } from "../lib/pickred/spectateView";
import type { PickredGameState } from "../lib/pickred/db";

const results: string[] = [];
const check = (ok: boolean, msg: string) => results.push(`${ok ? "✅" : "❌"} ${msg}`);
const SEATS: Seat[] = [0, 1, 2, 3];
const REASONS = ["allBlank", "fourKind", "dealerFour"];

/** 把一包資料裡出現的牌 id 全部撈出來（走物件，不用字串比對，避免誤判） */
function cardIds(x: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(x)) for (const v of x) cardIds(v, out);
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.id === "string" && typeof o.suit === "string" && typeof o.rank === "number") out.add(o.id);
    for (const v of Object.values(o)) cardIds(v, out);
  }
  return out;
}
const forSeat = (events: PrEvent[], p: Seat) => events.filter((e) => e.to === "all" || e.to === p);

let l1 = 0, l2 = 0, l3 = 0, l4 = 0, l5 = 0, l6 = 0, l6Own = 0, steps = 0, forcedSeen = 0, offers = 0;
/** 檢查某一步之後，每位玩家拿到的東西。voidCut：這一步如果是被強制重洗作廢的切牌，那張切到的牌 */
function inspect(s: HandState, events: PrEvent[], voidCut: Card | null) {
  steps++;
  for (const p of SEATS) {
    const view = viewFor(s, p);
    const got = cardIds([view, forSeat(events, p)]);
    const secretCut = s.cutCard && !s.cutRevealed ? s.cutCard.id : null;
    if (p !== s.dealer && secretCut && got.has(secretCut)) l1++;
    if (p !== s.dealer && voidCut && got.has(voidCut.id)) l1++;
    for (const c of s.pile) if (got.has(c.id) && !(p === s.dealer && c.id === secretCut)) l2++;
    for (const q of SEATS) if (q !== p) for (const c of s.hands[q]) if (got.has(c.id)) l3++;
    const eligible = s.redeal?.eligible[p];
    const text = JSON.stringify([view, forSeat(events, p)]);
    if (!eligible && REASONS.some((r) => text.includes(`"${r}"`))) l4++;
    if (p === s.dealer && secretCut && s.phase !== "cut" && view.cutCard?.id !== secretCut) l5++;
  }
  // 觀戰者不收引擎事件（座位頻道收不到），只看 spectatorView
  const g = { stateVersion: 0, settings: { rounds: 1, baseScore: 1, double130: false }, hostUserId: null, startedAt: null, players: [], match: null, hand: s } as PickredGameState;
  for (const t of SEATS) {
    const v = spectatorView(g, t);
    const got = cardIds(v), text = JSON.stringify(v);
    for (const q of SEATS) if (q !== t) for (const c of s.hands[q]) if (got.has(c.id)) l6++;
    for (const c of [...s.pile, ...s.deck, ...(s.cutCard ? [s.cutCard] : []), ...(voidCut ? [voidCut] : [])]) if (got.has(c.id) && !s.captured.flat().some((x) => x.id === c.id) && !s.sea.some((x) => x.id === c.id)) l6++;
    if (REASONS.some((x) => text.includes(`"${x}"`)) || v.hand?.cutCard !== null || "deck" in (v.hand ?? {}) || "pile" in (v.hand ?? {})) l6++;
    if (s.hands[t].some((c) => !got.has(c.id))) l6Own++;
  }
  for (const e of events) {
    if (e.type === "redeal" && e.kind === "forced") {
      forcedSeen++;
      if (cardIds(e).size !== 4) l4++;
    }
    if (e.type === "redeal_offer") offers++;
  }
}

// 每一個切牌位置（不打完，只看切完那一刻；強制重洗的也算，要確認作廢的那張也沒外洩）
for (let index = 0; index < 52; index++) {
  for (const seed of [1, 2, 3]) {
    const dealer = ((index + seed) % 4) as Seat;
    const s0 = newHand({ handNo: 1, dealer, baseScore: 1, double130: false, rng: seeded(seed * 100 + index) });
    const cutCard = s0.deck[index];
    const r = cut(s0, dealer, { batchId: s0.batchId, index }, seeded(seed));
    if (!r.ok) { l1++; continue; }
    inspect(r.state, r.events, r.state.phase === "cut" ? cutCard : null);
    if (r.state.phase !== "cut") {
      for (const p of SEATS) if (p !== dealer && cardIds([viewFor(r.state, p), forSeat(r.events, p)]).has(cutCard.id)) l1++;
      if (viewFor(r.state, dealer).cutCard?.id !== cutCard.id) l5++;
    }
  }
}
// 2,000 局隨機打完（重洗機率調高，讓重洗確認、強制重洗多出現）
for (let k = 1; k <= 2000; k++) {
  const rng = seeded(50_000 + k);
  let s = newHand({ handNo: 1, dealer: (k % 4) as Seat, baseScore: 1, double130: false, rng });
  for (let guard = 0; guard < 2000 && s.phase !== "settled" && s.phase !== "anomaly"; guard++) {
    if (s.phase === "cut") {
      // 切牌自己來，才知道切到哪張：被強制重洗作廢的那張也要檢查
      const index = Math.floor(rng() * 52);
      const cutCard = s.deck[index];
      const r = cut(s, s.dealer, { batchId: s.batchId, index }, rng);
      if (!r.ok) { l1++; break; }
      inspect(r.state, r.events, r.state.phase === "cut" ? cutCard : null);
      s = r.state;
      continue;
    }
    const l = randomStep(s, rng, 0.35);
    inspect(l.state, l.events, null);
    s = l.state;
  }
}

check(l1 === 0, `L1 非莊家拿不到切到的牌（52 個切牌位置 × 3，加 2,000 局隨機，共 ${steps.toLocaleString()} 步；外洩 ${l1}）`);
check(l2 === 0, `L2 公共牌堆還沒翻的牌，任何人都拿不到（外洩 ${l2}）`);
check(l3 === 0, `L3 別人的手牌拿不到（外洩 ${l3}）`);
check(l4 === 0 && forcedSeen > 0 && offers > 0, `L4 重洗原因只給本人、強制重洗公告只有海底四張（外洩 ${l4}；強制重洗 ${forcedSeen} 次、自願重洗選項 ${offers} 次）`);
check(l6 === 0 && l6Own === 0, `L6 觀戰者看任何一家：只有那一家的手牌（每一步四家都看；外洩 ${l6}、缺牌 ${l6Own}），整副牌、牌堆、切到的牌、重洗原因都沒有`);
check(l5 === 0, `L5 莊家切完到翻開前，畫面資料一直有切到的牌（缺 ${l5}）`);
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
