// 老闆決策 226：新的一局開始時閃 0.幾秒上一局的手牌。
// 原因：伺服器先送公開的 mj_game_start、再一個一個送四家的 mj_deal_hand；mj_game_start 把畫面切回打牌中卻沒動 myHand，
// 自己的發牌到之前（正式站每次廣播約 0.1～0.3 秒，排在後面的座位更久）畫的是上一局的手牌。
// 修法：mj_game_start 時這一局的發牌還沒到（dealtThisGameRef＝false）就清空手牌；先到就保留（同 eyeOptions、drawnTileId）。
// useMahjong 是整支 React hook，這裡照其他麻將測試的做法比對原始碼裡 mj_game_start 那一段。
import { readFileSync } from "node:fs";

let failed = 0;
const check = (ok: boolean, msg: string) => { if (!ok) failed++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };

const src = readFileSync(new URL("../hooks/useMahjong.ts", import.meta.url), "utf8");
const start = src.indexOf('onHeld(channel, "mj_game_start"');
const end = src.indexOf("bindPrivateEvents(channel", start);
const block = start >= 0 && end > start ? src.slice(start, end) : "";
check(block.length > 0, "找得到 mj_game_start 的處理");
check(/myHand:\s*dealtThisGameRef\.current\s*\?\s*prev\.myHand\s*:\s*\[\]/.test(block), "開局：發牌還沒到就清空手牌，先到就保留");
// 發牌記號：自己的 mj_deal_hand 設 true、mj_game_over 設回 false（不然下一局開局會把上一局的手牌當成這一局的保留）
const deal = src.slice(src.indexOf('onHeld(ch, "mj_deal_hand"'), src.indexOf('onHeld(ch, "mj_draw_tile"'));
check(/dealtThisGameRef\.current = true/.test(deal), "自己的發牌到了：記下這一局已經發牌");
const over = src.slice(src.indexOf('onHeld(channel, "mj_game_over"'), src.indexOf('onHeld(channel, "mj_game_over"') + 400);
check(/dealtThisGameRef\.current = false/.test(over), "這一局結束：發牌記號清掉");

if (failed) { console.log(`❌ ${failed} 項不過`); process.exit(1); }
console.log("✅ 全部通過");
