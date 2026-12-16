// 頻道專用 Realtime 連線＋換票（Supabase 方案 B 卡 M1，老馬 2026-12-06）：假時鐘、假 fetch、假 Realtime
//   R1 joinRoom：打一次票 API（POST、帶請求）、setAuth(token)、回傳 topics
//   R2 到效期 80% 換票並 setAuth 新票；80% 之前不換；新票再排下一次
//   R3 同時呼叫多次只拿一次票；票還有效時再呼叫不拿票
//   R4 換票 403：退訂所有頻道、呼叫 onRevoked 一次、之後不再換票
//   R5 換票 410：同 403
//   R6 換房：舊票的計時器清掉、舊房頻道退訂；之後只拿新房的票；新房拿票失敗時舊計時器也不留
//   R7 換房時舊房的票晚回來：不會 setAuth 舊票
//   R8 回到前景／網路恢復：票剩不到 1 分鐘才換
//   R9 收到 Token has expired＋CLOSED（兩個頻道一起掉）：重新拿票一次、onResubscribe 一次
//   R10 呼叫端用 removeChannel 關頻道：不會換票
//   R11 換票 500：10 秒後重試，不呼叫 onRevoked
//   R12 channel() 一律 private: true
//   R13 頻道掉了、換票 500，回前景換票成功：通知重建 1 次（審伯必修 1）
//   R14 失敗期間需求不遺失（500、500、200 → 1 次）；離房後不再通知
//   R15 A 的恢復還沒回來就換到 B，B 頻道掉了：B 自己換票並通知，A 晚回來不干擾（審伯必修 2）
//   R16 重建出的頻道馬上又 CLOSED：需求保留，10 秒後再換票、再通知
//   R17 十三支、麻將的請求（玩家、觀戰者）原樣送出
//   R18 getChannels 只回目前開著的頻道
//   R19 同一間房再 joinRoom 帶 minLeftMs：票剩不到就先換，夠就不打 API（十三支最後一局用）
//   R20 關掉頻道後馬上 joinRoom（觀戰換人看）：等退訂回覆回來才 resolve，呼叫端之後開同名頻道才是新的（2026-12-16）
//   R21 退訂一直沒回覆：最多等 RELEASE_WAIT_MS 就 resolve，不卡住進房
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createRealtimeTicketClient, RELEASE_WAIT_MS, RETRY_MS, type TicketRequest } from "../lib/realtime/client";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

const MIN = 60_000;
const reqA: TicketRequest = { game: "big2", roomId: "A", playerId: "p1", seatKey: "kA" };
const reqB: TicketRequest = { game: "big2", roomId: "B", playerId: "p1", seatKey: "kB" };

type Status = "SUBSCRIBED" | "TIMED_OUT" | "CLOSED" | "CHANNEL_ERROR";
type FakeCh = { topic: string; opts: unknown; system: ((p: unknown) => void)[]; statusCb: ((s: Status) => void) | null; removed: boolean };

function setup() {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const tokens: string[] = [];
  const removed: string[] = [];
  const chans: FakeCh[] = [];
  const calls: { body: TicketRequest }[] = [];
  // 每次打票 API 的回應：預設 200、效期 10 分鐘；可以排入狀態碼或延後回應
  const plan: (number | { status: number; defer: Promise<void> })[] = [];
  let ttl = 10 * MIN;
  let wake: (() => void) | null = null;
  // 退訂回覆：hold 時先不回，release() 才回（模擬正式站退訂要一趟來回）
  let hold = false;
  const held: (() => void)[] = [];

  const realtime = {
    setAuth: async (t: string) => { tokens.push(t); },
    channel: (topic: string, opts: unknown) => {
      const c: FakeCh = { topic, opts, system: [], statusCb: null, removed: false };
      chans.push(c);
      const ch = {
        on: (type: string, _f: unknown, cb: (p: unknown) => void) => { if (type === "system") c.system.push(cb); return ch; },
        subscribe: (cb?: (s: Status) => void) => { c.statusCb = cb ?? null; cb?.("SUBSCRIBED"); return ch; },
      };
      (c as FakeCh & { ch: unknown }).ch = ch;
      return ch as unknown as RealtimeChannel;
    },
    removeChannel: async (ch: RealtimeChannel) => {
      const c = chans.find((x) => (x as FakeCh & { ch: unknown }).ch === ch)!;
      c.removed = true;
      removed.push(c.topic);
      if (hold) await new Promise<void>((done) => held.push(done));
      c.statusCb?.("CLOSED"); // 跟真的一樣：退訂也會回 CLOSED
    },
  };
  const fakeFetch = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as TicketRequest;
    calls.push({ body });
    if (url !== "/api/realtime/ticket" || init.method !== "POST") throw new Error("bad call");
    const p = plan.shift() ?? 200;
    const status = typeof p === "number" ? p : p.status;
    if (typeof p !== "number") await p.defer;
    const n = calls.length;
    const json = status === 200
      ? { token: `t${n}-${body.roomId}`, topics: [`big2-${body.roomId}`], expiresAt: now + ttl }
      : { error: status === 403 ? "forbidden" : status === 410 ? "gone" : "server_error" };
    return { ok: status === 200, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;

  const client = createRealtimeTicketClient({
    realtime,
    fetch: fakeFetch,
    now: () => now,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (id) => { timers.delete(id as number); },
    onWake: (cb) => { wake = cb; return () => { wake = null; }; },
  });

  async function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
      await flush();
    }
    now = end;
    await flush();
  }

  return {
    client, tokens, removed, chans, calls, plan, timers, advance,
    holdLeave: (v: boolean) => { hold = v; },
    releaseLeave: async () => { for (const f of held.splice(0)) f(); await flush(); },
    get now() { return now; },
    setTtl: (v: number) => { ttl = v; },
    wake: async () => { wake?.(); await flush(); },
    hasWake: () => wake !== null,
    expire: (c: FakeCh) => { for (const cb of c.system) cb({ status: "error", message: "Token has expired 0 seconds ago" }); c.statusCb?.("CLOSED"); },
  };
}

async function main() {
  // 換票的 promise 卡住會讓 main 停在 await、程序安靜結束：5 秒還沒跑完就算失敗
  setTimeout(() => {
    for (const r of results) console.log(r);
    console.log("❌ 測試卡住（有 joinRoom／換票一直沒回來）");
    process.exit(1);
  }, 5000);
  // R1、R12
  {
    const s = setup();
    const topics = await s.client.joinRoom(reqA);
    ok(s.calls.length === 1 && JSON.stringify(s.calls[0].body) === JSON.stringify(reqA), `R1 打一次票 API、帶請求（${s.calls.length} 次）`);
    ok(JSON.stringify(s.tokens) === '["t1-A"]', `R1 setAuth(token)：${JSON.stringify(s.tokens)}`);
    ok(JSON.stringify(topics) === '["big2-A"]', `R1 回傳 topics：${JSON.stringify(topics)}`);
    s.client.channel("big2-A").subscribe();
    ok(JSON.stringify(s.chans[0].opts) === '{"config":{"private":true}}', `R12 channel() 帶 private: true：${JSON.stringify(s.chans[0].opts)}`);
  }

  // R2
  {
    const s = setup();
    await s.client.joinRoom(reqA);
    const at80 = 8 * MIN;
    await s.advance(at80 - 1);
    ok(s.calls.length === 1, `R2 80% 之前不換票（${s.calls.length} 次）`);
    await s.advance(1);
    ok(s.calls.length === 2 && s.tokens.at(-1) === "t2-A", `R2 到 80%（${at80 / 1000} 秒）換票並 setAuth 新票：${JSON.stringify(s.tokens)}`);
    ok(s.timers.size === 1, `R2 新票排好下一次換票（計時器 ${s.timers.size} 個）`);
    await s.advance(at80);
    ok(s.calls.length === 3 && s.tokens.at(-1) === "t3-A", `R2 再過 80% 又換一次：${JSON.stringify(s.tokens)}`);
  }

  // R3
  {
    const s = setup();
    const all = await Promise.all([s.client.joinRoom(reqA), s.client.joinRoom(reqA), s.client.joinRoom({ ...reqA })]);
    ok(s.calls.length === 1 && s.tokens.length === 1, `R3 同時呼叫 3 次只拿 1 次票（fetch ${s.calls.length}、setAuth ${s.tokens.length}）`);
    ok(all.every((t) => t[0] === "big2-A"), "R3 三個呼叫都拿到 topics");
    await s.advance(MIN);
    await s.client.joinRoom(reqA);
    ok(s.calls.length === 1, `R3 票還有效時再呼叫不拿票（${s.calls.length} 次）`);
  }

  // R4、R5
  for (const code of [403, 410]) {
    const s = setup();
    let revoked = 0;
    await s.client.joinRoom(reqA, { onRevoked: () => revoked++ });
    s.client.channel("big2-A").subscribe();
    s.client.channel("big2-A-seat").subscribe();
    s.plan.push(code);
    await s.advance(8 * MIN);
    const tag = code === 403 ? "R4" : "R5";
    ok(s.calls.length === 2, `${tag} 到 80% 換票（${s.calls.length} 次）`);
    ok(s.chans.every((c) => c.removed) && s.removed.length === 2, `${tag} 換票 ${code}：兩個頻道都退訂（${JSON.stringify(s.removed)}）`);
    ok(revoked === 1, `${tag} 換票 ${code}：onRevoked 呼叫 ${revoked} 次`);
    await s.advance(60 * MIN);
    ok(s.calls.length === 2 && s.timers.size === 0 && !s.hasWake(), `${tag} 之後不再換票（fetch ${s.calls.length}、計時器 ${s.timers.size}、前景監聽 ${s.hasWake()}）`);
  }

  // R6
  {
    const s = setup();
    await s.client.joinRoom(reqA);
    s.client.channel("big2-A").subscribe();
    await s.advance(2 * MIN);
    await s.client.joinRoom(reqB);
    ok(s.timers.size === 1, `R6 換房後只剩 1 個計時器（${s.timers.size}）`);
    ok(s.removed.includes("big2-A"), `R6 舊房頻道退訂（${JSON.stringify(s.removed)}）`);
    // A 的 80% 在 8 分鐘、B 的在 2+8=10 分鐘：9 分鐘時不能有任何換票
    await s.advance(7 * MIN);
    ok(s.calls.length === 2, `R6 舊房的 80% 時間到不會換票（${s.calls.length} 次）`);
    await s.advance(MIN);
    ok(s.calls.length === 3 && s.calls.slice(1).every((c) => c.body.roomId === "B") && s.tokens.at(-1) === "t3-B", `R6 之後只拿新房的票：${JSON.stringify(s.tokens)}`);
  }

  // R6 換房的票被拒：舊房的計時器也不能留著
  {
    const s = setup();
    await s.client.joinRoom(reqA);
    s.plan.push(403);
    const e = await s.client.joinRoom(reqB).catch((x: Error) => x);
    ok(e instanceof Error, "R6 新房拿票 403：joinRoom 失敗");
    ok(s.timers.size === 0, `R6 新房拿票失敗：舊房計時器也清掉（${s.timers.size}）`);
    await s.advance(20 * MIN);
    ok(s.calls.length === 2, `R6 之後不會再拿任何票（${s.calls.length} 次）`);
  }

  // R7
  {
    const s = setup();
    let release!: () => void;
    s.plan.push({ status: 200, defer: new Promise<void>((r) => { release = r; }) });
    const pa = s.client.joinRoom(reqA).catch((e: Error) => e);
    await flush();
    const tb = await s.client.joinRoom(reqB);
    release();
    const ra = await pa;
    await flush();
    ok(JSON.stringify(s.tokens) === '["t2-B"]', `R7 舊房的票晚回來不 setAuth：${JSON.stringify(s.tokens)}`);
    ok(ra instanceof Error && tb[0] === "big2-B", `R7 舊房的 joinRoom 失敗、新房拿到 ${JSON.stringify(tb)}`);
    ok(s.timers.size === 1, `R7 只有新房的計時器（${s.timers.size}）`);
  }

  // R8
  {
    const s = setup();
    await s.client.joinRoom(reqA);
    await s.advance(7 * MIN);
    await s.wake();
    ok(s.calls.length === 1, `R8 回前景時票還剩 3 分鐘：不換（${s.calls.length} 次）`);
    // 模擬背景時計時器被節流沒跑：直接跳到剩 30 秒
    s.timers.clear();
    await s.advance(2.5 * MIN);
    await s.wake();
    ok(s.calls.length === 2 && s.tokens.at(-1) === "t2-A", `R8 回前景時票剩 30 秒：先換（${JSON.stringify(s.tokens)}）`);
    ok(s.timers.size === 1, `R8 換完重排計時器（${s.timers.size}）`);
  }

  // R9
  {
    const s = setup();
    let resub = 0;
    await s.client.joinRoom(reqA, { onResubscribe: () => resub++ });
    s.client.channel("big2-A").subscribe();
    s.client.channel("big2-A-seat").subscribe();
    await s.advance(5 * MIN);
    s.expire(s.chans[0]);
    s.expire(s.chans[1]);
    await s.advance(0);
    ok(s.calls.length === 2 && s.tokens.at(-1) === "t2-A", `R9 Token has expired：重新拿票一次並 setAuth（${JSON.stringify(s.tokens)}）`);
    ok(resub === 1, `R9 兩個頻道一起掉：onResubscribe ${resub} 次`);
    s.client.channel("big2-A").subscribe();
    await s.advance(MIN);
    s.chans[2].statusCb?.("CLOSED");
    await s.advance(0);
    ok(s.calls.length === 3 && resub === 2, `R9 只有 CLOSED 沒有 system 訊息也重新拿票（fetch ${s.calls.length}、onResubscribe ${resub}）`);
  }

  // R10
  {
    const s = setup();
    let resub = 0;
    await s.client.joinRoom(reqA, { onResubscribe: () => resub++ });
    const ch = s.client.channel("big2-A").subscribe();
    s.client.removeChannel(ch);
    await s.advance(0);
    ok(s.removed.length === 1 && s.calls.length === 1 && resub === 0, `R10 removeChannel 關頻道不換票（fetch ${s.calls.length}、onResubscribe ${resub}）`);
  }

  // R11
  {
    const s = setup();
    let revoked = 0;
    await s.client.joinRoom(reqA, { onRevoked: () => revoked++ });
    s.plan.push(500);
    await s.advance(8 * MIN);
    ok(s.calls.length === 2 && revoked === 0, `R11 換票 500：不呼叫 onRevoked（${revoked}）`);
    await s.advance(RETRY_MS - 1);
    ok(s.calls.length === 2, `R11 ${RETRY_MS / 1000} 秒內不重打（${s.calls.length} 次）`);
    await s.advance(1);
    ok(s.calls.length === 3 && s.tokens.at(-1) === "t3-A", `R11 ${RETRY_MS / 1000} 秒後重試成功：${JSON.stringify(s.tokens)}`);
  }

  // R13 審伯必修 1：頻道掉了、換票 500，之後由回前景的換票成功 → 還是要通知重建一次
  {
    const s = setup();
    let resub = 0;
    await s.client.joinRoom(reqA, { onResubscribe: () => resub++ });
    s.client.channel("big2-A").subscribe();
    s.timers.clear(); // 背景節流：80% 計時器沒跑
    await s.advance(9.5 * MIN);
    s.plan.push(500);
    s.chans[0].statusCb?.("CLOSED");
    await s.advance(0);
    ok(s.calls.length === 2 && resub === 0, `R13 換票 500：還沒通知（fetch ${s.calls.length}、onResubscribe ${resub}）`);
    await s.wake();
    ok(s.calls.length === 3 && resub === 1, `R13 回前景換票 200：通知重建 1 次（fetch ${s.calls.length}、onResubscribe ${resub}）`);
    await s.advance(9 * MIN);
    ok(resub === 1, `R13 之後的定時換票不再通知（onResubscribe ${resub}、fetch ${s.calls.length}）`);
  }

  // R14 失敗期間需求不遺失：500、500、200 → 通知 1 次；離房後不再通知
  {
    const s = setup();
    let resub = 0;
    await s.client.joinRoom(reqA, { onResubscribe: () => resub++ });
    s.client.channel("big2-A").subscribe();
    await s.advance(3 * MIN);
    s.plan.push(500, 500);
    s.chans[0].statusCb?.("CLOSED");
    await s.advance(0);
    await s.advance(2 * RETRY_MS);
    ok(s.calls.length === 4 && resub === 1, `R14 500、500、200：通知 1 次（fetch ${s.calls.length}、onResubscribe ${resub}）`);
    const s2 = setup();
    let resub2 = 0;
    await s2.client.joinRoom(reqA, { onResubscribe: () => resub2++ });
    s2.client.channel("big2-A").subscribe();
    await s2.advance(3 * MIN);
    s2.plan.push(500);
    s2.chans[0].statusCb?.("CLOSED");
    await s2.advance(0);
    s2.client.leaveRoom();
    await s2.advance(30 * MIN);
    ok(s2.calls.length === 2 && resub2 === 0 && s2.timers.size === 0, `R14 離房後不再換票、不通知（fetch ${s2.calls.length}、onResubscribe ${resub2}、計時器 ${s2.timers.size}）`);
  }

  // R15 審伯必修 2：A 頻道掉了、A 的票還沒回來就換到 B；B 頻道也掉 → B 自己換票並通知，A 的回應不干擾
  {
    const s = setup();
    let resubA = 0, resubB = 0;
    await s.client.joinRoom(reqA, { onResubscribe: () => resubA++ });
    s.client.channel("big2-A").subscribe();
    await s.advance(3 * MIN);
    let release!: () => void;
    s.plan.push({ status: 200, defer: new Promise<void>((r) => { release = r; }) });
    s.chans[0].statusCb?.("CLOSED");
    await flush();
    await s.client.joinRoom(reqB, { onResubscribe: () => resubB++ });
    s.client.channel("big2-B").subscribe();
    await s.advance(3 * MIN);
    const before = s.calls.length;
    s.chans[1].statusCb?.("CLOSED");
    await s.advance(0);
    ok(s.calls.length === before + 1 && s.calls.at(-1)!.body.roomId === "B" && resubB === 1, `R15 A 還沒回來時 B 掉了：B 自己換票並通知（fetch ${s.calls.length - before}、B 通知 ${resubB}）`);
    release();
    await s.advance(0);
    ok(resubA === 0 && resubB === 1 && !s.tokens.some((t) => t.endsWith("-A") && t !== "t1-A"), `R15 A 晚回來：不 setAuth、不通知（${JSON.stringify(s.tokens)}、A ${resubA}、B ${resubB}）`);
  }

  // R16 重建出的頻道馬上又 CLOSED：需求保留，10 秒後再換票、再通知（不會一直打票 API）
  {
    const s = setup();
    let resub = 0;
    let closeAgain = true;
    await s.client.joinRoom(reqA, { onResubscribe: () => {
      resub++;
      s.client.channel("big2-A").subscribe();
      if (closeAgain) { closeAgain = false; s.chans.at(-1)!.statusCb?.("CLOSED"); }
    } });
    s.client.channel("big2-A").subscribe();
    await s.advance(3 * MIN);
    s.chans[0].statusCb?.("CLOSED");
    await s.advance(0);
    ok(s.calls.length === 2 && resub === 1, `R16 第一次重建（fetch ${s.calls.length}、onResubscribe ${resub}）`);
    await s.advance(RETRY_MS - 1);
    ok(s.calls.length === 2, `R16 重建後馬上又掉：${RETRY_MS / 1000} 秒內不重打（${s.calls.length} 次）`);
    await s.advance(1);
    ok(s.calls.length === 3 && resub === 2, `R16 ${RETRY_MS / 1000} 秒後再換票、再通知（fetch ${s.calls.length}、onResubscribe ${resub}）`);
  }

  // R17 十三支、麻將的請求原樣送出（玩家、觀戰者）
  {
    const s = setup();
    const th = { game: "thirteen" as const, roomId: "00000000-0000-4000-8000-000000000001", playerId: "p1" };
    await s.client.joinRoom(th);
    const sp = { game: "mahjong" as const, roomId: "00000000-0000-4000-8000-000000000002", as: "spectator" as const, target: "p2" };
    await s.client.joinRoom(sp);
    ok(JSON.stringify(s.calls.map((c) => c.body)) === JSON.stringify([th, sp]), `R17 十三支玩家、麻將觀戰者的請求原樣送出：${JSON.stringify(s.calls.map((c) => c.body))}`);
  }

  // R18 getChannels：只回目前開著的頻道（removeChannel 關的、票過期掉的都不算）
  {
    const s = setup();
    await s.client.joinRoom(reqA);
    const a = s.client.channel("big2-A"); a.subscribe();
    const b = s.client.channel("big2-A-seat"); b.subscribe();
    const c = s.client.channel("big2-A-x"); c.subscribe();
    ok(s.client.getChannels().length === 3, `R18 開了 3 個：getChannels ${s.client.getChannels().length} 個`);
    s.client.removeChannel(a);
    await s.advance(5 * MIN);
    s.expire(s.chans[1]);
    await s.advance(0);
    ok(s.client.getChannels().length === 1 && s.client.getChannels()[0] === c && b !== c, `R18 關掉一個、過期一個：只剩 1 個（${s.client.getChannels().length}）`);
  }

  // R19 joinRoom 的 minLeftMs：同一間房、票剩不到 minLeftMs 才換（十三支觀戰最後一局要撐到比牌播完）
  {
    const s = setup();
    await s.client.joinRoom(reqA);
    await s.advance(2 * MIN); // 票剩 8 分鐘，還沒到 80% 換票點
    await s.client.joinRoom(reqA, {}, 5 * MIN);
    await s.client.joinRoom(reqA);
    const before = s.calls.length;
    const topics = await s.client.joinRoom(reqA, {}, 9 * MIN);
    ok(before === 1 && s.calls.length === 2 && topics.length === 1, `R19 票剩 8 分鐘：要 5 分鐘、預設都不打 API（${before} 次），要 9 分鐘就換（${s.calls.length} 次）`);
  }

  // R20 換人看：關掉公開頻道 → 換目標 joinRoom；退訂回覆回來前不 resolve
  {
    const s = setup();
    const w1 = { game: "pickred" as const, roomId: "R", as: "spectator" as const, target: "p1" };
    await s.client.joinRoom(w1);
    const a = s.client.channel("pr-1234"); a.subscribe();
    s.holdLeave(true);
    s.client.removeChannel(a);
    let done = false;
    void s.client.joinRoom({ ...w1, target: "p2" }).then(() => { done = true; });
    await s.advance(0);
    const early = done;
    await s.releaseLeave();
    await s.advance(0);
    ok(!early && done && s.calls.length === 2, `R20 退訂回覆回來前 joinRoom 不 resolve（之前 ${early}、之後 ${done}、票 ${s.calls.length} 次）`);
  }

  // R21 退訂一直沒回覆：RELEASE_WAIT_MS 後照樣 resolve；同一張票（同目標重開）也一樣等
  {
    const s = setup();
    await s.client.joinRoom(reqA);
    const a = s.client.channel("big2-A"); a.subscribe();
    s.holdLeave(true);
    s.client.removeChannel(a);
    let done = false;
    void s.client.joinRoom(reqA).then(() => { done = true; });
    await s.advance(RELEASE_WAIT_MS - 1);
    const early = done;
    await s.advance(1);
    ok(!early && done && s.calls.length === 1, `R21 退訂沒回覆：${RELEASE_WAIT_MS} 毫秒前不 resolve（${early}）、到了就 resolve（${done}），不另外拿票（${s.calls.length} 次）`);
  }

  for (const r of results) console.log(r);
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
}

void main();
