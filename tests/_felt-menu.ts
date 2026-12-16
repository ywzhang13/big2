// 三款共用的換桌布選單（components/gamePrefs/FeltMenu，共用元件盤點 A2，老馬 2026-12-14）：真的把三款的選單畫出來，看交給 GameMenu 的內容
//   F1 各款自己的差異：代號（玩法說明開哪一款）、選單位置、多放的項目、觀戰管理
//   F2 四款色塊、預覽底圖和底色、預覽的牌：和合併前一字不差
//   F3 在一款換桌布，另外兩款打開就是同一款；恢復預設回青龍；認不得的值不動
//   F4 色碼在三款的選單程式裡只寫一次
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PrefsTab } from "../components/gamePrefs/GamePrefsPanel";

const FAKE = "data:text/javascript," + encodeURIComponent("export default (p) => { globalThis.__menu = p; return null; };");
register("data:text/javascript," + encodeURIComponent(`export const resolve = (s, c, n) => s === "./GameMenu" ? { url: ${JSON.stringify(FAKE)}, shortCircuit: true } : n(s, c);`));
const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);

const root = { dataset: {} as Record<string, string> };
const mem = new Map<string, string>();
Object.assign(globalThis, { window: globalThis, document: { documentElement: root, images: [], querySelectorAll: () => [] },
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) } });

const Th = (await import("../components/thirteen/ThFeltMenu")).default;
const Pr = (await import("../components/pickred/PrFeltMenu")).default;
const B2 = (await import("../components/big2/Big2FeltMenu")).default;
type Menu = { game: string; className: string; tabs: PrefsTab[]; items?: unknown; spectate?: unknown };
const open = (el: Parameters<typeof renderToStaticMarkup>[0]): Menu => { renderToStaticMarkup(el); return (globalThis as unknown as { __menu: Menu }).__menu; };
const swatch = (m: Menu) => { const s = m.tabs[0].sections[0]; if (s.kind !== "swatch") throw new Error("第一區不是色塊"); return s; };
const preview = (m: Menu) => renderToStaticMarkup(h("div", null, m.tabs[0].preview)).replaceAll("&quot;", '"');

// F1
const items = [{ label: "解散房間", onClick: () => {}, attr: "leave" }], spectate = { count: 2, onOpen: () => {} };
const th = open(h(Th, { spectate })), pr = open(h(Pr, { items })), b2 = open(h(B2, { items }));
ok([th, pr, b2].map((m) => `${m.game}:${m.className}`).join() === "thirteen:th-menu,pickred:pr-gmenu,big2:b2-gmenu", "F1 三款各自的代號和選單位置");
ok(th.spectate === spectate && th.items === undefined && pr.items === items && b2.items === items && !pr.spectate && !b2.spectate, "F1 觀戰管理只有十三支；撿紅點、大老二可以多放項目");
ok(open(h(B2)).items === undefined, "F1 大老二現在沒有多放項目");
ok([th, pr, b2].every((m) => m.tabs.length === 1 && m.tabs[0].name === "外觀" && swatch(m).title === "桌布"), "F1 三款都只交「外觀」一頁");

// F2（期望值抄自合併前的三份選單）
const OLD = {
  green: { name: "青龍", c: ["#3BAD5C", "#07602F", "#034D26"], table: "th-felt-dragon.v2", mat: "th-mat-dragon.v4" },
  wine: { name: "朱雀", c: ["#D5262D", "#800A17", "#640410"], table: "th-felt-phoenix.v2", mat: "th-mat-phoenix.v4" },
  gray: { name: "白虎", c: ["#646464", "#39383B", "#2E2E2F"], table: "th-felt-tiger.v3", mat: "th-mat-tiger.v4" },
  blue: { name: "玄武", c: ["#1980A0", "#024260", "#012F4A"], table: "th-felt-tortoise.v2", mat: "th-mat-tortoise.v4" },
};
const want = JSON.stringify(Object.entries(OLD).map(([id, o]) => ({ id, name: o.name, bg: `linear-gradient(145deg, ${o.c.join(",")})` })));
ok([th, pr, b2].every((m) => JSON.stringify(swatch(m).options) === want), "F2 三款的四個色塊：順序、名字、漸層和合併前一樣");
for (const [k, o] of Object.entries(OLD)) {
  mem.set("th_felt", k);
  const [t, p, b] = [open(h(Th)), open(h(Pr)), open(h(B2))];
  ok(preview(t).includes(`background:url("/tiles/thirteen/${o.table}.m.webp") center top / cover no-repeat, radial-gradient(ellipse at 50% 46%, ${o.c[0]}, ${o.c[1]} 60%, ${o.c[2]})"`), `F2 ${o.name}：十三支預覽用牌桌底圖`);
  ok([p, b].every((m) => preview(m).includes(`background:url("/tiles/thirteen/${o.mat}.m.webp") center / cover no-repeat, ${o.c[2]}"`)), `F2 ${o.name}：撿紅點、大老二預覽用桌墊`);
  ok([t, p, b].every((m) => swatch(m).value === k && m.tabs[0].previewCap === o.name), `F2 ${o.name}：選中的色塊和預覽名字`);
}
const imgs = (m: Menu) => [...preview(m).matchAll(/<img[^>]*src="([^"]+)"/g)].map((x) => x[1].split("/").at(-1)!.split(".")[0]).join();
const { cardSrc } = await import("../components/gameTable/cardArt"), { makeCard } = await import("../lib/thirteen");
const face = (s: "S" | "H" | "D", r: number) => cardSrc(makeCard(s, r, 1)).split("/").at(-1)!.split(".")[0];
ok(imgs(th) === `card-back,${face("S", 14)},${face("H", 13)}` && imgs(pr) === `card-back,${face("H", 14)},${face("D", 9)}`, `F2 預覽的牌：十三支 ${imgs(th)}、撿紅點 ${imgs(pr)}`);
ok([...preview(b2).matchAll(/data-b2-card="(\w+)"/g)].map((x) => x[1]).join() === "AH,2S", "F2 預覽的牌：大老二 AH、2S");

// F3
const menus = { 十三支: () => open(h(Th)), 撿紅點: () => open(h(Pr)), 大老二: () => open(h(B2)) };
for (const [[from, m], k] of Object.entries(menus).map((e, i) => [e, ["wine", "gray", "blue"][i]] as const)) {
  swatch(m()).onChange(k);
  ok(Object.values(menus).every((x) => swatch(x()).value === k) && root.dataset.thFelt === k, `F3 在${from}換成 ${k}：三款打開都是 ${k}，畫面上的桌布也換了`);
}
swatch(menus.大老二()).onChange("nope");
ok(mem.get("th_felt") === "blue" && root.dataset.thFelt === "blue", "F3 認不得的桌布不會存");
menus.撿紅點().tabs[0].onReset!();
ok(Object.values(menus).every((x) => swatch(x()).value === "green") && root.dataset.thFelt === undefined, "F3 恢復預設：三款都回青龍");

// F4
const code = ["gamePrefs/FeltMenu.tsx", "gameTable/feltTheme.ts", "thirteen/ThFeltMenu.tsx", "pickred/PrFeltMenu.tsx", "big2/Big2FeltMenu.tsx"].map((f) => readFileSync(`components/${f}`, "utf8")).join("\n");
const times = Object.values(OLD).flatMap((o) => o.c).map((c) => code.split(c).length - 1);
ok(times.every((n) => n === 1), `F4 12 個色碼各只出現一次（${times.join("")}）`);

console.log(results.join("\n"));
const fail = results.filter((r) => r.startsWith("❌")).length;
console.log(`\n${results.length - fail} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
