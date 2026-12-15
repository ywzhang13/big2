// 歷史紀錄、建立房間、加入房間、等待房間換成中式賭坊風格（老闆 2026-12-02「風格也要一樣」「都換」；小宜〈賭坊風格四畫面-設計說明與前端規格〉）
//   S 共用元件：傳 game 就有那款大廳的背景（LobbyStage，遮罩 task）、內容包在一塊面板（.gl-pn）；理牌時間的值不是金色實心
//   K 踢人（後端下一輪接）：只有房主、別人那一列有「踢出」；沒給 onKick 就沒有；確認框焦點在「取消」
//   B 大老二的建立、加入、取名、等人換成共用元件（大老二大廳背景），舊的 Tailwind 畫面拿掉
//   R 歷史紀錄：總大廳（山巔牌局）和麻將大廳兩個入口都套新樣式；總大廳那頁播大廳曲 A
//   C 規格數字：手機選項 44、文字最小 14px
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { CreateRoomShell, InviteNamePrompt, JoinByCode, KickConfirm, KickedNotice, KickNote, WaitingRoom, type LobbySection } from "../components/gameLobby/GameLobby";
import { kickEventOf, kickOutcome } from "../components/gameLobby/kick";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const noop = () => {};
const act = async () => ({ ok: true });
const name = { name: "阿瑋", fromLine: false };

// ---------- S ----------
const SECS: LobbySection[] = [
  { kind: "stepper", key: "sec", title: "理牌時間", min: 30, max: 120, step: 5, unit: "秒", value: 60 },
  { kind: "single", key: "hands", title: "局數", cols: 3, options: [8, 16, 32], unit: "局", value: 8 },
];
const c = html(createElement(CreateRoomShell, { game: "thirteen", brand: null, sections: SECS, initialName: name, busy: false, error: "", onCreate: noop, onBack: noop }));
ok(/class="gl has-set gl-st /.test(c) && /data-lb-bg/.test(c) && /data-lb-sign="thirteen"/.test(c) && /lb-shade task/.test(c), "S1 建立房間：十三支大廳背景＋招牌、表單頁遮罩（task）");
ok(/data-gl-pn[\s\S]*data-gl-card="sec"[\s\S]*class="gl-vr"[\s\S]*data-gl-go="create"/.test(c), "S2 設定、直線、右欄（暱稱、建立）都在同一塊面板裡");
ok(/class="gl-opt gl-val"/.test(c) && !/<label class="gl-opt on"/.test(c), "S3 理牌時間的值是輸入框樣式，不是金色實心（金色實心＝選中的選項）");
const j = html(createElement(JoinByCode, { game: "mahjong", brand: null, initialName: name, busy: false, error: "", onJoin: noop, onBack: noop }));
ok(/data-lb-sign="mahjong"/.test(j) && /data-gl-pn[\s\S]*data-gl-code[\s\S]*data-gl-go="join"/.test(j), "S4 加入房間：麻將大廳背景，房號、暱稱、加入在面板裡");
const inv = html(createElement(InviteNamePrompt, { game: "big2", brand: null, code: "8263", initialName: name, busy: false, error: "", onJoin: noop }));
ok(/data-lb-sign="big2"/.test(inv) && /data-gl-pn[\s\S]*加入房間<b>8263<\/b>/.test(inv), "S5 邀請連結取名：大老二大廳背景，標題「加入房間 8263」在面板裡");
const plain = html(createElement(JoinByCode, { brand: null, initialName: name, busy: false, error: "", onJoin: noop, onBack: noop }));
ok(!/data-lb-bg/.test(plain) && !/gl-st/.test(plain), "S6 沒給 game：沒有背景（元件本身不綁哪一款）");

// ---------- K ----------
const seats = [{ id: "h", seat: 0, name: "房主", me: true, host: true }, { id: "a", seat: 1, name: "龔彥名", me: false, host: false }, { id: "b", seat: 3, name: "Jeff", me: false, host: false }];
const host = html(createElement(WaitingRoom, { game: "thirteen", code: "8263", inviteUrl: "x", summary: [], seats, isHost: true, onStart: act, onLeave: act, onKick: act }));
ok((host.match(/data-gl-kick=/g) ?? []).length === 2 && /data-gl-kick="1"/.test(host) && /data-gl-kick="3"/.test(host) && !/data-gl-kick="0"/.test(host), "K1 房主：別人那兩列有「踢出」，自己（房主）那列沒有、空位沒有");
const guest = html(createElement(WaitingRoom, { code: "8263", inviteUrl: "x", summary: [], seats, isHost: false, onStart: act, onLeave: act, onKick: act }));
ok(!/data-gl-kick=/.test(guest), "K2 不是房主：看不到「踢出」");
const noApi = html(createElement(WaitingRoom, { code: "8263", inviteUrl: "x", summary: [], seats, isHost: true, onStart: act, onLeave: act }));
ok(!/data-gl-kick=/.test(noApi), "K3 後端還沒接（沒給 onKick）：看不到「踢出」");
const full = html(createElement(WaitingRoom, { code: "8263", inviteUrl: "x", summary: [], seats, isHost: true, full: true, onStart: act, onLeave: act, onKick: act }));
ok(!/data-gl-kick=/.test(full), "K4 房間已滿、自己不在裡面：沒有「踢出」");
const dlg = html(createElement(KickConfirm, { name: "龔彥名", onCancel: noop, onKick: act }));
ok(/role="alertdialog"/.test(dlg) && /要把 <em>龔彥名<\/em> 請出房間嗎？/.test(dlg) && dlg.indexOf("data-gl-kick-cancel") < dlg.indexOf("data-gl-kick-ok"), "K5 確認框：名字金色、［取消］在左、［踢出］在右");
const glSrc = readFileSync("components/gameLobby/GameLobby.tsx", "utf8");
ok(/cancelRef\.current\?\.focus\(\)/.test(glSrc) && /e\.key === "Escape"/.test(glSrc) && /className="gl-dmask" onClick=\{onCancel\}/.test(glSrc), "K6 打開時焦點在「取消」（按 Enter 不會誤踢）；Esc、點遮罩＝取消");
ok(!/kick"\) === "1"/.test(glSrc) && !/kickPv/.test(glSrc), "K7 預覽限定的假踢人（?kick=1）已經拿掉，踢出只接真的 API");

// ---------- KA 踢人接後端（老柯〈房主踢人-API說明〉） ----------
ok(kickOutcome(200, null).ok && kickOutcome(404, { error: "target_not_in_room" }).ok, "KA1 成功、對方已經不在（target_not_in_room）都算成功，不跳錯誤");
ok(kickOutcome(409, { error: "start_confirming", message: "開局確認中，不能請人離開" }).message === "開局確認中，不能請人離開" && kickOutcome(403, { error: "not_host" }).message === "只有房主可以請人離開"
  && kickOutcome(409, { error: "game_in_progress" }).message === "已經開局，不能請人離開" && kickOutcome(500, null).message === "操作失敗，請再試一次" && kickOutcome(400, { error: "bad_request" }).message === "操作失敗，請重新整理",
  "KA2 失敗：有 message 就照伺服器的話；沒有就照文件的建議文字");
const names = (id: string) => ({ a: "龔彥名", b: "Jeff" } as Record<string, string>)[id];
const kSelf = kickEventOf({ playerId: "a", kicked: true }, "a", names, 1), kOther = kickEventOf({ playerId: "b", kicked: true }, "a", names, 2);
ok(!!kSelf?.self && kSelf.name === "龔彥名" && !!kOther && !kOther.self && kOther.name === "Jeff" && kickEventOf({ playerId: "b" }, "a", names, 3) === null,
  "KA3 推播：kicked 而且是我＝被踢；別人被踢帶名字（拿掉座位前取）；一般離開（沒有 kicked）不算");
const notice = html(createElement(KickedNotice, { code: "8263", onClose: noop }));
ok(/你已被請出房間/.test(notice) && /房主把你請出了房間 <em>8263<\/em>/.test(notice) && /data-gl-kicked-ok[^>]*>知道了</.test(notice), "KA4 被踢的人：「你已被請出房間」、房號金色、按「知道了」才關");
ok(/Jeff 已被房主請出房間/.test(html(createElement(KickNote, { ev: { seq: 1, self: false, name: "Jeff" } }))) && html(createElement(KickNote, { ev: { seq: 1, self: true, name: "我" } })) === "", "KA5 其他人：上方一條「○○ 已被房主請出房間」；被踢的人自己不出現這條");
const mjp = readFileSync("app/mahjong/page.tsx", "utf8"), thw = readFileSync("components/gameLobby/GameWaiting.tsx", "utf8") /* C7：十三支、撿紅點的等人頁合成共用 GameWaiting，踢人條件搬到那裡 */, thp = readFileSync("app/thirteen/page.tsx", "utf8");
ok(/onKick=\{isHost && !state\.readyCheck && !confirm\.startConfirm \? kickPlayer : undefined\}/.test(readFileSync("app/big2/page.tsx", "utf8")) && /onKick=\{isHost && !startConfirm\.startConfirm \? kickPlayer : undefined\}/.test(mjp) && /onKick=\{isHost && !sc \? onKick : undefined\}/.test(thw),
  "KA6 三款：送出時直接用確認框那個人的 playerId（不再依座位查）；只有房主、還沒進開局確認才給踢出（開局後不是等人畫面，本來就沒有）");
ok(/if \(kickEvent\?\.self\) onKicked\(code\)/.test(readFileSync("app/big2/page.tsx", "utf8")) && /if \(kickEvent\?\.self\) onKicked\(code\)/.test(mjp) && /setKickedFrom\(joinCode\);\s*backToLobby\(\)/.test(readFileSync("components/gameLobby/useRoomEntry.tsx", "utf8")) /* C5／C6：十三支、撿紅點被踢搬到共用進房 hook */ && /useRoomEntryEffects\(entry, room, backToLobby\)/.test(thp),
  "KA7 三款：被踢的是我 → 回該遊戲大廳、蓋「你已被請出房間」");
ok(/setError\(joinError\(r\.status, r\.body\)\)/.test(readFileSync("components/big2/useBig2Entry.ts", "utf8")) && /code === "kicked"/.test(mjp), "KA8 被踢的人再用同一房號加入：顯示伺服器的明確提示（十三支 join 原本就顯示 message）");
ok(/api\("POST", "\/api\/mahjong\/kick"/.test(readFileSync("hooks/useMahjong.ts", "utf8")) && !/call\("\/api\/mahjong\/kick"/.test(readFileSync("hooks/useMahjong.ts", "utf8")),
  "KA9 麻將踢人不經過 call（403 not_host 不能被當成登入失效把房主退回大廳）");

// ---------- B ----------
const b2 = readFileSync("app/big2/page.tsx", "utf8"), b2l = readFileSync("components/big2/Big2Lobby.tsx", "utf8"), b2e = readFileSync("components/big2/useBig2Entry.ts", "utf8");
// 共用合併 C8：三款大廳合成 GameLobbyHome，建立／加入用的共用元件在那裡（game 照各款傳）
const glh = readFileSync("components/gameLobby/GameLobbyHome.tsx", "utf8");
ok(/<GameLobbyHome game="big2"[^\n]*sections=\{BIG2_SECTIONS\}/.test(b2l) && /<CreateRoomShell game=\{game\}[^\n]*sections=\{sections\}/.test(glh) && /<JoinByCode game=\{game\}/.test(glh) && /<InviteNamePrompt game="big2"/.test(b2) && /<WaitingRoom game="big2"/.test(b2),
  "B1 大老二：建立（局數、底分）、加入、邀請取名、等人都用共用元件、大老二大廳背景");
ok(!/房間碼 \(4位數\)|你的暱稱|加入遊戲|點擊複製連結|等待玩家加入|座位 \{seat \+ 1\}/.test(b2), "B2 舊的大老二開房畫面（Tailwind）拿掉");
ok(/saveGameName\(mjStorage\(\), name\)/.test(b2e) && /\/api\/game\/create/.test(b2e) && /\/api\/game\/join/.test(b2e) && /leaveWaiting\(\)/.test(b2) && /onStart=\{\(\) => orBlocked\(startGame\(\)\)\}/.test(b2) && /<Big2StartConfirm /.test(b2),
  "B3 送 API、存名字（三款共用的 game_name）、退出、開始、開局確認照舊");

// ---------- R ----------
const hp = readFileSync("components/roomCard/HistoryPage.tsx", "utf8"), mr = readFileSync("components/mahjong/MjRecords.tsx", "utf8");
ok(/className="mjl mjl-rec lb-rec"/.test(hp) && /<LobbyBackdrop bg=\{LOBBY_BG\.casino\} shade="list" \/>/.test(hp), "R1 總大廳歷史紀錄：山巔牌局背景、整片加深（list）");
ok(/className="mjl mjl-rec lb-rec"/.test(mr) && /<LobbyBackdrop bg=\{LOBBY_BG\.mahjong\} shade="list" \/>/.test(mr), "R2 麻將大廳的歷史紀錄：麻將大廳背景、同一套樣式");
ok(/useBgm\("lobby"\)/.test(hp), "R3 總大廳歷史紀錄播大廳曲 A（換頁空檔內接著播、不從頭）");
const th = readFileSync("components/thirteen/ThLobby.tsx", "utf8");
ok(/<GameLobbyHome game="thirteen"[\s\S]{0,300}?\{\.\.\.rest\} \/>/.test(th) && /onRecords\(\)/.test(glh) /* C8：歷史紀錄鈕在共用大廳 */ && /onRecords=\{\(\) => router\.push\("\/records\?game=thirteen"\)\}/.test(readFileSync("app/thirteen/page.tsx", "utf8")), "R4 十三支大廳進歷史紀錄是頁內換頁（router.push），A 不從頭");

// ---------- C ----------
const css = readFileSync("components/gameLobby/gameLobby.css", "utf8") + readFileSync("components/lobby/lobby.css", "utf8").slice(readFileSync("components/lobby/lobby.css", "utf8").indexOf("---------- 歷史紀錄"));
const mobile = css.slice(css.indexOf("---- 手機橫向：照 852×393 ----"));
ok(/--oh: 44px/.test(mobile) && /--h: 48px/.test(mobile), "C1 手機橫拿：選項 44、主要按鈕 48");
const small = [...css.matchAll(/font-size:\s*(\d+)px/g)].map((m) => Number(m[1])).filter((n) => n < 14);
ok(small.length === 0, `C2 這幾頁的樣式沒有小於 14px 的字（${small.join(",") || "無"}）`);

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
