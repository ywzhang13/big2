// 背景音樂測試頁 /mahjong/preview/bgm 的 hydration（小測 2026-12-01 回報 React #418）：
// 這台存過「關音樂、音量 0」時，瀏覽器第一次畫面也要跟伺服器一樣（開／35），不能先讀 localStorage；掛上之後才換成真正的值。
// 做法：裝一個存著 gp.bgm="0"、gp.bgmVol="0" 的 localStorage 再畫——等於「瀏覽器第一次畫面」；要跟沒有 localStorage（伺服器）畫出來的一樣
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const g = globalThis as unknown as Record<string, unknown>;

const { default: BgmLab } = await import("../app/mahjong/preview/bgm/BgmLab");
const html = () => renderToString(createElement(BgmLab)).replace(/<!-- -->/g, "");
const serverHtml = html(); // 沒有 localStorage：伺服器畫的
const store = new Map([["gp.bgm", "0"], ["gp.bgmVol", "0"]]);
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
const clientFirstHtml = html(); // 有 localStorage：瀏覽器第一次畫的

ok(serverHtml.includes("開／35"), "伺服器畫面：開關、音量用預設（開／35）");
ok(clientFirstHtml === serverHtml, "這台存過關音樂、音量 0：第一次畫面跟伺服器一模一樣（不會 React #418）");

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
