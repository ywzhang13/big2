// 測試用（老柯 2026-12-03，審伯房主踢人必修）：等人階段「踢人、離開、加入、開局確認、開局」的固定順序交錯，三款共用。
// 路由和資料存取都是真程式碼，打進記憶體 PostgreSQL（PGlite）。做法不靠運氣：
//   交錯：A 的第 k 次資料庫請求做完之後停住，把 B 從頭到尾跑完，再讓 A 繼續；k 從 0 一直加到 A 沒有那麼多次請求為止，每個時點都跑一次。
//   失敗：A 的第 k 次資料庫請求回錯誤（兩種：沒做就失敗、做完了但回應掉了），每一步都跑一次。
// 每次跑完都檢查同一組規則（checkRoom），再實際把房間補滿、開局一次，確認沒有卡死。
export interface Res { status: number; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Snap {
  status: string; host: string | null; seats: string[];
  confirm: { id: string; seatIds: string[]; readyIds: string[] } | null;
  kicked: string[];            // 被踢名單，換算成玩家代號
  game: string[] | null;       // 已開局：牌局裡的玩家（有完整手牌的座位）；沒開局＝null
}
export interface Game {
  create(host: string): Promise<{ roomId: string; code: string }>;
  join(r: Room, p: string): Promise<Res>;
  leave(r: Room, p: string): Promise<Res>;
  kick(r: Room, by: string, target: string): Promise<Res>;
  begin(r: Room, p: string): Promise<Res>;
  agree(r: Room, p: string, confirmId: string): Promise<Res>;
  snap(roomId: string): Promise<Snap | null>; // 直接查資料庫，不經過 fetch（不算進請求次數）
}
export interface Room { roomId: string; code: string }
type Op = { kind: "kick" | "leave" | "join" | "other"; who?: string; run: () => Promise<Res> };

export async function runLobbyRace(g: Game, baseUrl: string): Promise<string[]> {
  const results: string[] = [];
  const report = (bad: string[], runs: number, seen: Set<string>, msg: string) =>
    results.push(`${bad.length ? "❌" : "✅"} ${msg}（${runs} 個時點；A／B 結果：${[...seen].join("、")}）${bad.length ? "\n   " + bad.slice(0, 6).join("\n   ") : ""}`);

  // ── 攔住資料庫請求 ──
  let mode: { at: number; n: number; then?: () => Promise<void>; fault?: "before" | "after"; fired: boolean } | null = null;
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const m = mode;
    if (!m || m.fired || !url.startsWith(baseUrl)) return inner(input, init);
    const n = ++m.n;
    if (n !== m.at) return inner(input, init);
    m.fired = true;
    const broken = () => new Response(JSON.stringify({ code: "XX000", message: "模擬資料庫錯誤", details: null, hint: null }), { status: 500, headers: { "content-type": "application/json" } });
    if (m.fault === "before") return broken();
    const res = await inner(input, init);
    if (m.fault === "after") return broken();
    await m.then?.();
    return res;
  }) as typeof fetch;

  const seated = async (ps: string[]): Promise<Room> => {
    const r = await g.create(ps[0]);
    for (const p of ps) { const j = await g.join(r, p); if (j.status !== 200) throw new Error(`準備房間失敗：${p} 加入 ${j.status} ${JSON.stringify(j.body)}`); }
    return r;
  };
  /** 房主發起確認、其他家依序同意；last＝最後這一家先不按 */
  const open = async (r: Room, hold?: string): Promise<Res> => {
    let s = await g.snap(r.roomId);
    let last: Res = { status: 0, body: null };
    if (s && !s.confirm) last = await g.begin(r, s.host!);
    for (const p of s?.seats ?? []) {
      s = await g.snap(r.roomId);
      if (!s?.confirm || s.confirm.readyIds.includes(p) || p === hold) continue;
      last = await g.agree(r, p, s.confirm.id);
    }
    return last;
  };

  const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  /** 不管怎麼交錯都要成立的規則；回傳違反的項目 */
  const checkRoom = async (r: Room, ops: { op: Op; res: Res }[], faulted: boolean): Promise<string[]> => {
    const bad: string[] = [];
    const s = await g.snap(r.roomId);
    if (!s) return bad; // 房間關了（最後一人離開）；有沒有人被一起刪掉由呼叫端看加入的結果
    if (!s.seats.length) return [`房間還在但沒有人`];
    if (!s.seats.includes(s.host ?? "")) bad.push(`房主 ${s.host} 不在座位 ${s.seats}`);
    if (s.game) {
      if (s.seats.length !== 4 || !same(s.game, s.seats)) bad.push(`已開局但座位 [${s.seats}] 和牌局玩家 [${s.game}] 對不上`);
    } else if (s.confirm && !same(s.confirm.seatIds, s.seats)) bad.push(`開局確認還在、名單 [${s.confirm.seatIds}] 和座位 [${s.seats}] 不同`);
    for (const { op, res } of ops) {
      const here = s.seats.includes(op.who!);
      const rejoined = ops.some((o) => o.op.kind === "join" && o.op.who === op.who && o.res.status === 200);
      if (op.kind === "kick") {
        // 名單只在等人時有用（開局後誰都不能加入，麻將開局會整包換新狀態），所以只在等人時檢查「不在座位 ⇔ 在名單裡」
        if (!s.game && here === s.kicked.includes(op.who!)) bad.push(`踢 ${op.who}：人${here ? "還在" : "不在"}、名單${here ? "卻有" : "卻沒有"}他`);
        if (!faulted && (res.status === 200) === here) bad.push(`踢 ${op.who} 回 ${res.status}，人${here ? "還在（或又坐回來）" : "不在"}`);
        if (!s.game && !here && s.seats.length < 4) { const j = await g.join(r, op.who!); if (j.status !== 403 || j.body.error !== "kicked") bad.push(`被踢的 ${op.who} 再加入：${j.status} ${j.body.error}`); }
      }
      if (op.kind === "leave" && !faulted && (res.status === 200 ? here && !rejoined : !here)) bad.push(`${op.who} 離開回 ${res.status}，人${here ? "還在" : "不在"}`);
      if (op.kind === "join" && !faulted && res.status === 200 && !here && !ops.some((o) => (o.op.kind === "kick" || o.op.kind === "leave") && o.op.who === op.who && o.res.status === 200)) bad.push(`${op.who} 加入回 200，人卻不在`);
    }
    return bad;
  };
  /** 沒有卡死：還沒開局就把空位補滿、開局一次 */
  const recover = async (r: Room): Promise<string[]> => {
    let s = await g.snap(r.roomId);
    if (!s || s.game) return [];
    for (const p of ["w", "x", "y", "z"].slice(0, 4 - s.seats.length)) { const j = await g.join(r, p); if (j.status !== 200) return [`卡住：補位 ${p} 回 ${j.status} ${JSON.stringify(j.body)}`]; }
    const last = await open(r);
    s = await g.snap(r.roomId);
    return s?.game && s.seats.length === 4 && same(s.game, s.seats) ? [] : [`卡住：補滿後開不了局（最後回應 ${last.status} ${JSON.stringify(last.body)}，狀態 ${s?.status}）`];
  };

  const kick = (r: Room, by: string, t: string): Op => ({ kind: "kick", who: t, run: () => g.kick(r, by, t) });
  const leave = (r: Room, p: string): Op => ({ kind: "leave", who: p, run: () => g.leave(r, p) });
  const join = (r: Room, p: string): Op => ({ kind: "join", who: p, run: () => g.join(r, p) });
  const other = (run: () => Promise<Res>): Op => ({ kind: "other", run });

  // ── 交錯 ──
  const interleave = async (msg: string, setup: () => Promise<Room>, a: (r: Room) => Op | Promise<Op>, bs: (r: Room) => Op[]) => {
    const bad: string[] = [], seen = new Set<string>();
    let k = 0;
    for (; k < 60; k++) {
      const r = await setup();
      const opA = await a(r), opsB = bs(r), done: { op: Op; res: Res }[] = [];
      const runB = async () => { for (const op of opsB) done.push({ op, res: await op.run() }); };
      const m = { at: k, n: 0, then: runB, fired: false };
      if (k === 0) await runB(); else mode = m;
      const resA = await opA.run();
      mode = null;
      if (k > 0 && !m.fired) break; // A 沒有第 k 次請求：每個時點都跑過了
      const tag = `${resA.status}／${done.map((d) => d.res.status).join(",")}`;
      seen.add(tag);
      const ops = [{ op: opA, res: resA }, ...done];
      const errs = await checkRoom(r, ops, false);
      if (ops.some((o) => o.res.status >= 500)) errs.push("有動作回 5xx");
      if (!(await g.snap(r.roomId)) && ops.some((o) => o.op.kind === "join" && o.res.status === 200)) errs.push("加入回 200，房間卻被刪掉");
      errs.push(...(await recover(r)));
      bad.push(...errs.map((e) => `第 ${k} 次請求之後插入（${tag}）：${e}`));
    }
    report(bad, k, seen, msg);
  };
  const four = () => seated(["a", "b", "c", "d"]);
  /** 開局確認中，只差 d 還沒按 */
  const threeAgreed = async () => { const r = await four(); await open(r, "d"); return r; };
  const agreeD = async (r: Room) => { const id = (await g.snap(r.roomId))!.confirm!.id; return other(() => g.agree(r, "d", id)); };
  const opening = (r: Room) => other(() => open(r));

  await interleave("T1 踢 c 的每一步之後，房主發起開局、四家同意到發牌", four, (r) => kick(r, "a", "c"), (r) => [opening(r)]);
  await interleave("T2 c 自己離開的每一步之後，房主發起開局、四家同意到發牌", four, (r) => leave(r, "c"), (r) => [opening(r)]);
  await interleave("T3 開局確認只差 d：c 離開的每一步之後，d 按同意", threeAgreed, (r) => leave(r, "c"), (r) => [other(async () => { const c = (await g.snap(r.roomId))?.confirm; return c ? g.agree(r, "d", c.id) : { status: 409, body: null }; })]);
  await interleave("T4 開局確認只差 d：房主 a 離開的每一步之後，d 按同意", threeAgreed, (r) => leave(r, "a"), (r) => [other(async () => { const c = (await g.snap(r.roomId))?.confirm; return c ? g.agree(r, "d", c.id) : { status: 409, body: null }; })]);
  await interleave("T5 最後一家 d 同意（含發牌）的每一步之後，c 離開", threeAgreed, agreeD, (r) => [leave(r, "c")]);
  await interleave("T6 最後一家 d 同意（含發牌）的每一步之後，房主踢 c", threeAgreed, agreeD, (r) => [kick(r, "a", "c")]);
  await interleave("T7 房主發起開局確認的每一步之後，房主踢 c", four, (r) => other(() => g.begin(r, "a")), (r) => [kick(r, "a", "c")]);
  await interleave("T8 房主發起開局確認的每一步之後，c 離開", four, (r) => other(() => g.begin(r, "a")), (r) => [leave(r, "c")]);
  await interleave("T9 踢 c 的每一步之後，c 重新加入", four, (r) => kick(r, "a", "c"), (r) => [join(r, "c")]);
  await interleave("T10 c 重新加入的每一步之後，房主踢 c", four, (r) => join(r, "c"), (r) => [kick(r, "a", "c")]);
  await interleave("T11 踢 c 的每一步之後，新的人 e 補位、接著開局", four, (r) => kick(r, "a", "c"), (r) => [join(r, "e"), opening(r)]);
  await interleave("T12 c 離開的每一步之後，新的人 e 補位、接著開局", four, (r) => leave(r, "c"), (r) => [join(r, "e"), opening(r)]);
  await interleave("T13 最後一人 a 離開的每一步之後，e 加入", () => seated(["a"]), (r) => leave(r, "a"), (r) => [join(r, "e")]);
  await interleave("T14 e 加入的每一步之後，最後一人 a 離開", () => seated(["a"]), (r) => join(r, "e"), (r) => [leave(r, "a")]);
  await interleave("T15 房主 a 踢 c 的每一步之後，a 自己離開（房主換人）", four, (r) => kick(r, "a", "c"), (r) => [leave(r, "a")]);
  await interleave("T16 a 離開的每一步之後，a 的另一個分頁踢 c", four, (r) => leave(r, "a"), (r) => [kick(r, "a", "c")]);

  await interleave("T17 最後一家 d 同意（含發牌）的每一步之後，c 離開又馬上坐回來", threeAgreed, agreeD, (r) => [leave(r, "c"), join(r, "c")]);

  // ── 中途失敗 ──
  const faults = async (msg: string, setup: () => Promise<Room>, a: (r: Room) => Op) => {
    const bad: string[] = [], seen = new Set<string>();
    let runs = 0;
    for (const fault of ["before", "after"] as const) for (let k = 1; k < 60; k++) {
      const r = await setup();
      const op = a(r);
      const m = { at: k, n: 0, fault, fired: false };
      mode = m;
      const res = await op.run();
      mode = null;
      if (!m.fired) break;
      runs++;
      seen.add(String(res.status));
      const errs = [...(await checkRoom(r, [{ op, res }], true)), ...(await recover(r))];
      bad.push(...errs.map((e) => `第 ${k} 次請求${fault === "before" ? "沒做就失敗" : "做完但回應掉了"}（回 ${res.status}）：${e}`));
    }
    report(bad, runs, seen, msg);
  };
  await faults("X1 踢 c 時資料庫出錯（每一步各試「沒做」「做完但回應掉了」）：要嘛完全沒踢、要嘛完整踢掉，之後都開得了局", four, (r) => kick(r, "a", "c"));
  await faults("X2 c 離開時資料庫出錯：房間不卡死", four, (r) => leave(r, "c"));
  await faults("X3 房主 a 離開時資料庫出錯：房主一定在座位上", four, (r) => leave(r, "a"));
  await faults("X4 開局確認中 c 離開時資料庫出錯：不會留下名單對不上的確認", threeAgreed, (r) => leave(r, "c"));
  await faults("X5 e 加入時資料庫出錯：房間不卡死", () => seated(["a", "b", "c"]), (r) => join(r, "e"));
  return results;
}
