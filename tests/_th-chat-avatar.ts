// 十三支理牌泡泡頭像（老闆 12-06「直接放 LINE 頭貼」）：components/social/SocialChatDock.tsx 的 ChatWho、components/gameTable/ThSocial.tsx 的接線
//   A1 有頭貼：名字第一個字墊底＋img 蓋上去（src 就是名牌那張 avatarUrl）
//   A2 沒頭貼（遊客、null）：只有名字第一個字，沒有 img
//   A3 載入失敗：onError 把 img 藏起來，露出名字第一個字（不出現破圖）
//   A4 ThSocial 把 players 的 avatarUrl 照座位傳給泡泡；CSS 圖蓋滿圈圈、圓形裁切，圈圈大小沒改
import { createElement, isValidElement, type ReactElement } from "react";
import { readFileSync } from "node:fs";
const { renderToStaticMarkup } = await import("react-dom/server");
const { ChatWho } = await import("../components/social/SocialChatDock");

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const url = "https://profile.line-scdn.net/abc";

const withPic = renderToStaticMarkup(createElement(ChatWho, { who: "小", avatar: url }));
ok(/<i aria-hidden="true">小<img /.test(withPic) && withPic.includes(`src="${url}"`) && withPic.includes('referrerPolicy="no-referrer"'), `A1 有頭貼顯示圖、字墊底（${withPic}）`);

const noPic = renderToStaticMarkup(createElement(ChatWho, { who: "小", avatar: null }));
ok(noPic === '<i aria-hidden="true">小</i>', `A2 沒頭貼只顯示名字第一個字（${noPic}）`);
const emptyPic = renderToStaticMarkup(createElement(ChatWho, { who: "遊", avatar: "" }));
ok(!emptyPic.includes("<img"), "A2 空字串也當沒頭貼");

// A3：找出 img 元素，模擬載入失敗
const tree = ChatWho({ who: "小", avatar: url }) as ReactElement<{ children: unknown[] }>;
const img = (tree.props.children as unknown[]).flat().find((c): c is ReactElement<{ onError: (e: unknown) => void }> => isValidElement(c) && c.type === "img");
const style: Record<string, string> = {};
img?.props.onError({ currentTarget: { style } });
ok(!!img && style.display === "none", "A3 頭貼載入失敗就藏起來，露出名字第一個字");

const th = readFileSync("components/gameTable/ThSocial.tsx", "utf8");
ok(/const avatars = Object\.fromEntries\(players\.map\(\(p\) => \[p\.seat, p\.avatarUrl \?\? null\]\)\)/.test(th) && /initials=\{initials\} avatars=\{avatars\}/.test(th), "A4 ThSocial 照座位把名牌的 avatarUrl 傳給泡泡");
const dock = readFileSync("components/social/SocialChatDock.tsx", "utf8");
ok(/<ChatWho who=\{who\} avatar=\{avatars\?\.\[b\.seat\] \?\? null\} \/>/.test(dock), "A4 泡泡頭像用 ChatWho（依泡泡的座位取頭貼）");
const css = readFileSync("components/social/socialDock.css", "utf8");
ok(/\.mjc-b\.who i \{ flex: 0 0 22px; width: 22px; height: 22px; border-radius: 50%;/.test(css) && /\.mjc-b\.who i img \{ position: absolute; inset: 0; width: 100%; height: 100%; max-width: none; border-radius: 50%; object-fit: cover; \}/.test(css) && /position: relative; overflow: hidden; \}/.test(css), "A4 圈圈 22px 不變，圖蓋滿、圓形裁切");

for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
