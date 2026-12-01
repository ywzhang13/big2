// 武俠背景音樂（lib/bgm.ts，老馬 2026-12-01）：場景選擇、循環接縫的排法、最後一局判斷、開關記在這台、三款頁面和設定都有接上、音樂檔有登記且不大
import { existsSync, readFileSync, statSync } from "node:fs";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

// 假的 localStorage：模擬「上次關掉了」再載入模組（模組第一次讀開關時才看 storage）
const store = new Map<string, string>([["gp.bgm", "0"]]);
(globalThis as unknown as { localStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> }).localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k),
};
const B = await import("../lib/bgm");

// B1 開關：存 "0" 是關（重新整理後仍是關）；打開就拿掉
ok(B.bgmOn() === false, "B1 這台存過「關」：載入後背景音樂是關的（重新整理後仍然關閉）");
B.setBgmOn(true);
ok(B.bgmOn() === true && !store.has("gp.bgm"), "B1 打開：開關是開、storage 的 gp.bgm 拿掉");
B.setBgmOn(false);
ok(B.bgmOn() === false && store.get("gp.bgm") === "0", "B1 關掉：存成 \"0\"");

// B2 誰說了算：最後登記、不是 null 的那個；全部 null 就不播
ok(B.wantedScene([]) === null && B.wantedScene([null, null]) === null, "B2 沒有人要播：null");
ok(B.wantedScene(["lobby", null]) === "lobby", "B2 外層大廳、牌桌層 null：播大廳");
ok(B.wantedScene([null, "game"]) === "game" && B.wantedScene(["lobby", "final"]) === "final", "B2 牌桌層有值：照牌桌層");

// B3 循環接縫：第一段從 loop[0] 起，下一段在這段結束前 LOOP_XF 秒開始（交叉淡化），每段都從 loop[0] 播到 loop[1]
const DUR: Record<string, number> = { lobby: 149.96, game: 149.72, final: 122.4, end: 19.8 };
for (const s of ["lobby", "game", "final"] as const) {
  const loop = B.TRACKS[s].loop!;
  const a = B.loopSegment(loop, 10, 0), b = B.loopSegment(loop, 10, 1), c = B.loopSegment(loop, 10, 2);
  const len = loop[1] - loop[0];
  ok(a.at === 10 && a.offset === loop[0] && Math.abs(a.until - (10 + len)) < 1e-9, `B3 ${s} 第一段：馬上開始、從 ${loop[0]} 秒播到 ${loop[1]} 秒`);
  ok(Math.abs(b.at - (a.until - B.LOOP_XF)) < 1e-9 && Math.abs(c.at - (b.until - B.LOOP_XF)) < 1e-9, `B3 ${s} 下一段在上一段結束前 ${B.LOOP_XF} 秒接上（重疊交叉淡化，沒有空白）`);
  ok(loop[0] >= 0 && loop[1] <= DUR[s] && len > 2 * B.LOOP_XF, `B3 ${s} 循環範圍在曲長 ${DUR[s]} 秒內，夠長可以淡入淡出`);
}
ok(B.TRACKS.end.loop === null, "B3 D（結算）只播一次、不循環");

// B4 最後一局
ok([1, 2, 3].every((g) => !B.mahjongIsLastGame(1, { currentRound: 1, currentGame: g })) && B.mahjongIsLastGame(1, { currentRound: 1, currentGame: 4 }),
  "B4 麻將 1 圈：第 4 局才是最後一局");
ok(!B.mahjongIsLastGame(2, { currentRound: 1, currentGame: 4 }) && B.mahjongIsLastGame(2, { currentRound: 2, currentGame: 4 }), "B4 麻將 2 圈：第 2 圈第 4 局才是");
ok(!B.mahjongIsLastGame(undefined, { currentRound: 9, currentGame: 4 }) && !B.mahjongIsLastGame(1, undefined), "B4 麻將沒有圈數資料：不算最後一局（維持 B）");
ok(!B.thirteenIsLastHand(3, 4) && B.thirteenIsLastHand(4, 4) && !B.thirteenIsLastHand(4, undefined), "B4 十三支：第 totalHands 局才是最後一局");

// B5 音樂檔：存在、不大（單聲道 32kHz 96kbps）、有登記在長期快取清單
const list = JSON.parse(readFileSync("scripts/immutable-assets.json", "utf8")) as Record<string, string>;
for (const s of ["lobby", "game", "final", "end"] as const) {
  const url = B.TRACKS[s].url, f = `public${url}`;
  ok(existsSync(f) && statSync(f).size < 2_000_000, `B5 ${s} 音樂檔存在、小於 2MB（${existsSync(f) ? Math.round(statSync(f).size / 1024) : "?"} KB）`);
  ok(url in list && /\.v\d+\.mp3$/.test(url), `B5 ${s} 有登記在長期快取清單、檔名帶版本號`);
}

// B6 接線：三款頁面都呼叫 useBgm，設定面板有背景音樂開關，回復預設會打開
const src = (p: string) => readFileSync(p, "utf8");
for (const [g, p] of [["大老二", "app/big2/page.tsx"], ["十三支", "app/thirteen/page.tsx"], ["麻將", "app/mahjong/page.tsx"]]) {
  const t = src(p);
  ok(/from "@\/lib\/bgm"/.test(t) && (t.match(/useBgm\(/g) ?? []).length >= 1, `B6 ${g}頁有接背景音樂`);
}
ok((src("app/big2/page.tsx").match(/useBgm\(/g) ?? []).length === 2 && (src("app/mahjong/page.tsx").match(/useBgm\(/g) ?? []).length === 2,
  "B6 大老二、麻將：大廳那層和牌桌那層各一個");
const panel = src("components/gamePrefs/GamePrefsPanel.tsx");
ok(/SwitchRow id="bgm"/.test(panel) && /setBgmOn\(true\)/.test(panel), "B6 共用設定的聲音頁有「背景音樂」開關，回復預設會打開");
// 背景音樂不碰音效：lib/bgm.ts 不引用音效引擎、互動音效設定
const bgmSrc = src("lib/bgm.ts");
ok(!/fx\/engine|thAudio|lib\/mahjong\/prefs/.test(bgmSrc), "B6 背景音樂獨立：不引用音效引擎和音效設定（關掉音樂不影響音效）");
ok(/sampleRate: 32000/.test(bgmSrc) && !/new Audio\(/.test(bgmSrc), "B6 用 Web Audio（32kHz）播，不用 <audio>（不會停掉玩家的 Spotify、iPhone 調得了音量）");

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
