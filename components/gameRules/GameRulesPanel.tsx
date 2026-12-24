"use client";
// 玩法說明面板（老闆 2026-12-08）：三款遊戲左上角選單的「玩法說明」和大廳的入口共用。
// 文字照小宜〈三款遊戲玩法說明介面文字稿〉；數字照遊戲程式（./rulesData）。外觀照小宜〈玩法說明面板：賭坊暗木金色改版規格〉（暗木漸層＋雙層金框；.bg＝老闆的底圖九宮格），樣式前綴 .grp-（./gameRules.css）。
// 上方分頁（大老二｜麻將｜十三支｜撿紅點，順序跟大廳一樣）：牌桌裡打開停在這一款（game），大廳打開停在第一個。用 portal 掛在 body，不跟著牌桌縮放
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "@/components/ui/MjIcons";
import {
  BIG2_MATCH, BIG2_PENALTY, BIG2_RANKS, BIG2_SUITS, big2Penalty, MJ_DICE_NOTES, MJ_DICE_RULE, MJ_LIGU_SWITCH, MJ_MONEY, MJ_NO_DOUBLE, MJ_SWAP, MJ_TAI_GROUPS, PR, PR_POINTS, RULES_SHOWN, rulesShown, TH_BONUS, TH_EXTRA, TH_GHOST, TH_RANKING,
  type MjTai, type RuleRow, type RulesGame,
} from "./rulesData";
import "./gameRules.css";

/** 十三支牌型第 1～5 名（五龍到鐵支）名次用金底（規格 §5） */
const TH_TOP = 5;
/** 數值牌：線框＝一般；hi＝金底深字（大牌）；超過 7 個字又有＋×的長文字不加框（規格 §4、§5） */
const vClass = (v: string, hi: boolean) => `v${hi ? " hi" : ""}${/[＋×]/.test(v) && v.length > 7 ? " txt" : ""}`;

/** 選單裡「玩法說明」那一列的小圖示（打開的書） */
export function RulesIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" /><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
    </svg>
  );
}

export default function GameRulesPanel({ open, onClose, game }: { open: boolean; onClose: () => void; game?: RulesGame }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(<GameRulesCard onClose={onClose} game={game} />, document.body);
}

/** 面板本體（遮罩＋卡片）；單獨匯出給測試在伺服器端畫 */
export function GameRulesCard({ onClose, game }: { onClose: () => void; game?: RulesGame }) {
  const [tab, setTab] = useState<RulesGame>(game && rulesShown(game) ? game : RULES_SHOWN[0].id);
  return (
    <div className="grp-mask" onClick={onClose} data-grp={game ?? "lobby"}>
      <div className="grp-card bg" role="dialog" aria-modal="true" aria-label="玩法說明" onClick={(e) => e.stopPropagation()} data-grp-tab={tab}>
        <div className="grp-head">
          <b>玩法說明</b>
          <div className="tabs grp-tabs" role="tablist" aria-label="選擇遊戲">
            {RULES_SHOWN.map((g) => (
              <button key={g.id} type="button" role="tab" aria-selected={tab === g.id} className={tab === g.id ? "on" : ""} data-grp-tab-btn={g.id} onClick={() => setTab(g.id)}>{g.name}</button>
            ))}
          </div>
          <button type="button" className="grp-x" aria-label="關閉" data-grp-close onClick={onClose}><CloseIcon /></button>
        </div>
        <div className="grp-body" role="tabpanel" data-grp-body key={tab}>
          {tab === "big2" ? <Big2Rules /> : tab === "thirteen" ? <ThirteenRules /> : tab === "pickred" ? <PickredRules /> : <MahjongRules />}
        </div>
      </div>
    </div>
  );
}

// ───────── 共用的排法（小宜稿 §0） ─────────

/** 小節：標題捲動時吸頂 */
const Sec = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="grp-sec"><h3>{title}</h3>{children}</section>
);
/** 規則列（一條一張小牌子）：第一行名稱＋數值牌（靠右），第二行說明。橫式兩欄；one＝放在左右並排裡，固定一欄 */
function Rows<R extends RuleRow>({ rows, hi, one }: { rows: R[]; hi?: (r: R) => boolean; one?: boolean }) {
  return (
    <dl className={one ? "grp-rows one" : "grp-rows"}>
      {rows.map((r) => (
        <div key={r.name} className="grp-row" data-grp-row={r.name}>
          <dt><b>{r.name}</b>{r.value && <span className={vClass(r.value, hi?.(r) ?? false)} data-grp-v>{r.value}</span>}</dt>
          <dd>{r.note}</dd>
        </div>
      ))}
    </dl>
  );
}
/** 注意：紅色小印章（規格 §11-2，取代 ⚠️） */
const Note = ({ children }: { children: ReactNode }) => <p className="grp-warn" data-grp-warn><i>注意</i><span>{children}</span></p>;
/** 橫式左右並排、直式上下排（規格 §11-4） */
const Two = ({ children }: { children: ReactNode }) => <div className="grp-two">{children}</div>;
/** 三墩小牌（規格 §11-3）：牌圖只是裝飾，文字「頭墩 3 張」照舊 */
const Duns = ({ rows }: { rows: { name: string; n: number }[] }) => (
  <div className="grp-duns" data-grp-duns>
    {rows.map((r) => (
      <div key={r.name} className="d" data-grp-row={r.name}>
        <b>{r.name}</b>
        <span className="c" aria-hidden data-grp-deco>{Array.from({ length: r.n }, (_, i) => <i key={i} />)}</span>
        <span className="v" data-grp-v>{r.n} 張</span>
      </div>
    ))}
  </div>
);
const Plain = ({ children }: { children: ReactNode }) => <p className="grp-p">{children}</p>;

// ───────── 大老二 ─────────

function Big2Rules() {
  const ex = { cards: 8, twos: 1 };
  const exTimes = [...Array<number>(ex.twos).fill(BIG2_PENALTY.perTwo), ...BIG2_PENALTY.steps.filter((s) => ex.cards >= s.at).map((s) => s.times)];
  return (
    <>
      <Plain>四個人各拿 13 張牌，輪流出牌壓過上一家，最先把手上的牌出完的人贏。</Plain>
      <Sec title="牌的大小">
        <Rows rows={[
          { name: "點數", note: `${BIG2_RANKS[0]} 最大，再來是 ${BIG2_RANKS.slice(1, 5).join("、")}……一路到 ${BIG2_RANKS[BIG2_RANKS.length - 1]} 最小` },
          { name: "花色", note: `${BIG2_SUITS.join(" > ")}。點數一樣才比花色` },
        ]} />
      </Sec>
      <Sec title="誰先出">
        <Plain>拿到梅花 3 的人先出，第一手一定要包含梅花 3。</Plain>
      </Sec>
      <Sec title="可以出的牌型">
        <Rows rows={[
          { name: "單張", note: "任何一張牌" },
          { name: "對子", note: "兩張點數一樣。比點數，一樣再比對子裡較大那張的花色" },
          { name: "順子", note: "五張點數連號，花色不用一樣" },
          { name: "葫蘆", note: "三張一樣＋一對。比三張那組的點數" },
          { name: "鐵支", note: "四張一樣＋任意一張。比四張那組的點數" },
          { name: "同花順", note: "五張連號而且同花色。比法和順子一樣" },
        ]} />
        <Plain>三條（三張一樣）和同花（五張同花色但不連號）不能出。</Plain>
      </Sec>
      <Sec title="順子怎麼比">
        <Rows rows={[
          { name: "最大", note: "2-3-4-5-6（一樣的話比 2 的花色）" },
          { name: "最小", note: "A-2-3-4-5（一樣的話比 5 的花色）" },
          { name: "其他", note: "比最大的那一張，10-J-Q-K-A 最大" },
        ]} />
        <Note>J-Q-K-A-2 不算順子，同花色也不算同花順，不能出。</Note>
      </Sec>
      <Sec title="怎麼壓牌">
        <Rows rows={[
          { name: "一般情況", note: "要出和上一家一樣的牌型、一樣的張數，而且比他大" },
          { name: "鐵支", note: "可以壓任何一般牌型，連單張、對子都能壓" },
          { name: "同花順", note: "可以壓所有的牌，包括鐵支" },
          { name: "PASS", note: "壓不過或不想出，可以 PASS。其他人都 PASS 之後，由最後出牌的人自由出牌；自由出牌時不能 PASS" },
        ]} />
      </Sec>
      <Sec title="結算">
        <Plain>有人出完牌，這一局馬上結束。</Plain>
        <Plain>沒出完的人：扣分＝剩牌張數 × 底分。</Plain>
        <Plain>扣分會加倍，而且可以疊加：</Plain>
        <Rows rows={[
          { name: "手上每留一張 2", value: `×${BIG2_PENALTY.perTwo}`, note: `兩張 2 就是 ×${BIG2_PENALTY.perTwo ** 2}` },
          ...BIG2_PENALTY.steps.map((s, i) => ({
            name: `剩 ${s.at} 張以上`, value: `${i ? "再 " : ""}×${s.times}`,
            note: i ? `合計 ×${BIG2_PENALTY.steps.slice(0, i + 1).reduce((v, x) => v * x.times, 1)}` : "",
          })),
        ]} />
        <Plain>
          例子：底分 {BIG2_PENALTY.base}，剩 {ex.cards} 張，其中一張是 2 → {[ex.cards, BIG2_PENALTY.base, ...exTimes].join(" × ")}＝扣 <span data-grp-big2-example>{big2Penalty(ex.cards, ex.twos)}</span> 分。
        </Plain>
        <Plain>出完牌的人：拿走另外三家被扣的分數總和。</Plain>
      </Sec>
      <Sec title="局數和底分">
        <Rows rows={[
          { name: "局數", value: `${BIG2_MATCH.hands.join("／")} 局`, note: `開房時選，預設 ${BIG2_MATCH.defaultHands} 局。打完選的局數，整場就結束` },
          { name: "第幾局", value: `1/${BIG2_MATCH.defaultHands}`, note: `牌桌左上角的數字。1/${BIG2_MATCH.defaultHands} 就是 ${BIG2_MATCH.defaultHands} 局裡的第 1 局` },
          { name: "底分", note: `開房時選 ${BIG2_MATCH.bases.join("、")}，或自己輸入 ${BIG2_PENALTY.min} 到 ${BIG2_PENALTY.max}` },
          { name: "整場結算", note: "把每一局的分數加起來就是總分，照總分排名次。總分一樣就是同一名" },
        ]} />
      </Sec>
      <Sec title="房卡">
        <Rows rows={[
          { name: "扣房卡", value: `每局 ${BIG2_MATCH.cardsPerHand} 張`, note: `每打一局，每人扣 ${BIG2_MATCH.cardsPerHand} 張房卡` },
          { name: "房卡不夠", note: "一樣可以玩，張數會變成負的" },
        ]} />
      </Sec>
      <Sec title="解散房間">
        <Rows rows={[
          { name: "怎麼解散", note: "開局以後不能直接離開。要提早結束，從左上角選單的「解散房間」發起" },
          { name: "誰要同意", note: "其他三家都同意才會解散。有一家不同意，就繼續打" },
          { name: "解散之後", note: "照已經打完的局算總分，打到一半的那一局不算。還沒發牌的局不扣房卡" },
        ]} />
      </Sec>
    </>
  );
}

// ───────── 十三支 ─────────

const bonusText = (n: number | null) => (n === null ? "—" : `＋${n}`);

function ThirteenRules() {
  return (
    <>
      <Plain>四個人各拿 16 張牌，自己挑 13 張排成頭、中、尾三墩，再和另外三家一墩一墩比大小。</Plain>
      <Sec title="牌和三墩">
        <Two>
          <Rows one rows={[
            { name: "牌", note: "一副牌再多加一組黑桃 2～A，一共 65 張。所以黑桃會出現兩張一模一樣的牌" },
            { name: "發牌", note: "每人 16 張，挑 13 張來排，剩下 3 張不用、也不會公開" },
          ]} />
          <Duns rows={[{ name: "頭墩", n: 3 }, { name: "中墩", n: 5 }, { name: "尾墩", n: 5 }]} />
        </Two>
        <Rows rows={[
          { name: "排法", note: "尾墩要大於或等於中墩，中墩要大於或等於頭墩。不合規定的排法送不出去" },
          { name: "時間到", note: "還沒送出的話，系統會幫你排好" },
          { name: "彩金牌", note: "發完牌剩下的那一張，開局就翻開。它的點數就是這一局的「彩金點數」" },
        ]} />
      </Sec>
      <Sec title="牌的大小">
        <Rows rows={[
          { name: "點數", note: "A 最大，再來是 K、Q、J……一路到 2 最小" },
          { name: "花色", note: "不比花色。兩邊一樣大就是平手，那一墩不算輸贏" },
          { name: "順子", note: "10-J-Q-K-A 最大，A-2-3-4-5 最小。不能繞圈（例如 Q-K-A-2-3 不算）" },
          { name: "同一種牌型", note: "先比張數多的那一組，再比點數；順子和同花順只比最大的那一張" },
        ]} />
      </Sec>
      <Sec title="牌型大小（由大到小）">
        <Plain>適用中墩和尾墩。</Plain>
        <ol className="grp-rank" data-grp-th-rank>
          {TH_RANKING.map((r, i) => (
            <li key={r.name} className={i < TH_TOP ? "top" : undefined}>
              <span className="n" aria-hidden data-grp-deco>{i + 1}</span><b>{r.name}</b>{r.desc && <span>{r.desc}</span>}
            </li>
          ))}
        </ol>
        <Note>不是黑桃的同花順，比黑桃同花順大。</Note>
        <Plain>頭墩只有 3 張，只算三條、一對、烏龍。三張的順子和同花不算牌型。</Plain>
      </Sec>
      <Sec title="怎麼算輸贏">
        <Plain>四家兩兩互比，頭墩比頭墩、中墩比中墩、尾墩比尾墩。</Plain>
        <Note>用一般牌型贏一墩不得分。要靠下面的大牌、打槍、全壘打、彩金才會加墩。</Note>
        <Two>
          <div>
            <Plain><b>大牌加墩</b>：用下面的牌型贏了那一墩，輸的那一家付你這麼多墩；贏幾家就收幾次。</Plain>
            <table className="grp-bonus" data-grp-th-bonus>
              <thead><tr><th>牌型</th><td>頭墩</td><td>中墩</td><td>尾墩</td></tr></thead>
              <tbody>
                {TH_BONUS.map((r) => (
                  <tr key={r.name}><th>{r.name}</th>{[r.front, r.middle, r.back].map((n, i) => <td key={i} className={n === null ? "no" : undefined}>{bonusText(n)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <Plain><b>其他加墩</b></Plain>
            <Rows one rows={[
              { name: "打槍", value: `＋${TH_EXTRA.gun} 墩`, note: `對某一家三墩都沒輸，而且至少贏一墩，他多付你 ${TH_EXTRA.gun} 墩` },
              { name: "全壘打", value: `每家再 ＋${TH_EXTRA.homeRun} 墩`, note: `三家都被你打槍，三家各再多付 ${TH_EXTRA.homeRun} 墩（打槍的 ${TH_EXTRA.gun} 墩照算）` },
              { name: "彩金", value: `每家 ＋${TH_EXTRA.luckyPoint} 墩`, note: `任何一墩擺了 ${TH_EXTRA.luckyRowMin} 張以上彩金點數的牌，不管那一墩輸贏，另外三家各付你 ${TH_EXTRA.luckyPoint} 墩；每一墩分開算，兩墩都擺到就收 2 次` },
            ]} />
          </div>
        </Two>
        <Plain>這一局的輸贏＝加起來的墩數 × 底分。</Plain>
      </Sec>
      <Sec title="解散房間">
        <Rows rows={[
          { name: "怎麼解散", note: "開局以後不能直接離開。要提早結束，從左上角選單的「解散房間」發起" },
          { name: "誰要同意", note: "其他三家都同意才會解散。有一家不同意，就繼續打" },
          { name: "投票的時候", note: "理牌時間照樣倒數，時間到一樣會送出" },
          { name: "不計票", note: "超過 3 分鐘沒有自己送出牌、也沒有按「確認」的人不計票" },
          { name: "解散之後", note: "照已經打完的局算總分，打到一半的那一局不算" },
        ]} />
      </Sec>
      <Sec title="鬼牌模式">
        <Plain>開房時可以選「鬼牌模式」。沒寫到的規則都和上面一樣，只有下面這幾點不同。</Plain>
        <div data-grp-th-ghost>
          <Rows rows={[
            { name: "牌", note: `一般的 ${TH_GHOST.base} 張再加 ${TH_GHOST.ghosts} 張鬼牌（紅、藍紫、綠三種 JOKER），一共 ${TH_GHOST.deck} 張。沒有彩金牌，也不算彩金` },
            { name: "發牌", note: `每人 ${TH_GHOST.hand} 張，挑 13 張來排，剩下 ${TH_GHOST.unused} 張不用` },
            { name: "鬼牌", note: "可以當任何點數、任何花色。系統會把每一墩各自算成最大的牌型" },
            { name: "鬼衝三", value: `＋${TH_GHOST.ghostThree} 墩`, note: `頭墩三張都是鬼牌，比 AAA 還大，是最大的衝三。用它贏一家，那一家付你 ${TH_GHOST.ghostThree} 墩。頭墩只用 1～2 張鬼湊成的三條算一般衝三` },
            { name: "鬼五龍", value: `中 ＋${TH_GHOST.ghostFiveMiddle}／尾 ＋${TH_GHOST.ghostFiveBack}`, note: `五張點數一樣、有用到鬼牌。比五龍小，比其他牌型都大。中墩贏一家付 ${TH_GHOST.ghostFiveMiddle} 墩，尾墩付 ${TH_GHOST.ghostFiveBack} 墩` },
            { name: "尾墩同花順", value: `＋${TH_GHOST.backStraightFlush} 墩`, note: `不管是不是黑桃、有沒有用鬼牌，尾墩的同花順贏一家都是 ${TH_GHOST.backStraightFlush} 墩。中墩的同花順照上面的加墩表` },
            { name: "其他牌型", note: "有沒有用鬼牌都一樣大，點數也一樣就是平手" },
          ]} />
        </div>
      </Sec>
    </>
  );
}

// ───────── 撿紅點（小宜〈撿紅點玩法說明文字稿〉2026-12-09，結構照十三支） ─────────

/** 金底強調：只給「通殺」「拚零分」（小宜稿 §8） */
const PR_HI = new Set(["通殺", "拚零分"]);

function PickredRules() {
  return (
    <>
      <Plain>四個人各拿 6 張牌，輪流用手上的牌去吃桌上的牌。吃到紅色的牌和 A 才有分數，一局打完比誰吃到的分數多。</Plain>
      <Sec title="牌和發牌">
        <Rows rows={[
          { name: "牌", note: "一副撲克牌 52 張，沒有鬼牌" },
          { name: "發牌", note: "每人 6 張手牌；桌上翻開 4 張，叫「海底」；剩下 24 張蓋著放中間當牌堆" },
          { name: "切牌", note: "發牌前由莊家切牌。切到的那一張只有莊家看得到，它會是牌堆的最後一張" },
          { name: "順序", note: "逆時針輪流。莊家的下一家先出，莊家最後出" },
        ]} />
      </Sec>
      <Sec title="怎麼吃牌">
        <Plain>輪到你時做兩件事：先出一張手牌，再從牌堆翻一張。兩張都一樣：能吃就吃，不能吃就留在海底。</Plain>
        <Rows rows={[
          { name: "A 到 9", value: "加起來是 10", note: "兩張點數加起來剛好 10 就能吃：A 配 9、2 配 8、3 配 7、4 配 6、5 配 5" },
          { name: "10、J、Q、K", value: "一樣的才能吃", note: "10 配 10、J 配 J、Q 配 Q、K 配 K" },
          { name: "花色", note: "不看花色，紅的黑的都可以互吃" },
          { name: "一次吃一張", note: "海底有好幾張能吃時，自己選一張。不能用兩張以上去湊" },
          { name: "能吃就要吃", note: "出的牌或翻的牌只要在海底有得配，就一定要吃。但你可以故意出一張吃不到的牌" },
          { name: "吃到的牌", note: "兩張都收到自己面前，算你的分數" },
        ]} />
        <Plain>每人出完 6 張手牌，牌堆也剛好翻完，這一局就結束。最後一張由莊家翻開。</Plain>
      </Sec>
      <Sec title="牌的分數">
        <Plain>只有紅色的牌（紅心、方塊）和 A 有分數，整副牌一共 {PR.total} 分。</Plain>
        <table className="grp-bonus" data-grp-pr-points>
          <thead><tr><th>牌</th><td>分數</td></tr></thead>
          <tbody>{PR_POINTS.map((r) => <tr key={r.name}><th>{r.name}</th><td>{r.value}</td></tr>)}</tbody>
        </table>
        <Note>紅色的 9 吃牌時算 9 點（要配 A），算分數時算 10 分。</Note>
      </Sec>
      <Sec title="怎麼算輸贏">
        <Plain>每人以 {PR.par} 分為準：這一局吃到的分數減 {PR.par}，多的贏、少的輸。四家加起來一定是 0。</Plain>
        <Plain>例子：吃到 120 分 → 120 − {PR.par} ＝ 贏 {120 - PR.par}；吃到 30 分 → 30 − {PR.par} ＝ 輸 {PR.par - 30}。</Plain>
        <Two>
          <div>
            <Plain><b>特別的算法</b></Plain>
            <Rows one hi={(r) => PR_HI.has(r.name)} rows={[
              { name: "雙紅五", value: `＋${PR.redFiveWin}`, note: `用紅心 5 直接吃方塊 5（或反過來），出牌、翻牌都算，另外三家各付你 ${PR.redFiveLose}。兩張紅 5 分開吃到的不算` },
              { name: "通殺", value: `＋${PR.fixedWin}`, note: `一個人吃到 ${PR.tongshaAt} 分以上，另外三家各付 ${PR.fixedLose}，不再照上面的算法算` },
              { name: "拚零分", value: `＋${PR.fixedWin}`, note: `整局一分都沒吃到的人反而贏，另外三家各付 ${PR.fixedLose}。可以吃黑色的牌，但不能吃到紅色的牌和 A` },
              { name: "雙零分", value: `各 ＋${PR.doubleZeroWin}`, note: `有兩個人都是 0 分時，這兩人各贏 ${PR.doubleZeroWin}，另外兩家各付 ${PR.fixedLose}` },
            ]} />
          </div>
          <div>
            <Plain><b>{PR.doubleAt} 分加倍</b></Plain>
            <Rows one rows={[
              { name: "開房時選", note: "開房的人決定要不要開，預設是關的" },
              { name: "加倍", value: "×2", note: `有開的話，只要有人吃到 ${PR.doubleAt} 分以上，四家這一局的輸贏都乘 2。好幾個人到 ${PR.doubleAt} 也只乘一次` },
              { name: "不加倍的", note: "雙紅五、通殺、拚零分、雙零分都不乘 2" },
            ]} />
          </div>
        </Two>
        <Note>通殺、拚零分同時成立時算通殺。雙紅五是另外加的，不管這一局怎麼算都照收。</Note>
        <Plain>這一局的輸贏＝上面算出來的分數 × 底分。</Plain>
      </Sec>
      <Sec title="重新洗牌">
        <Rows rows={[
          { name: "可以選重洗", note: "你的 6 張手牌都沒有分數，或手上有四張一樣點數的牌，發完牌可以選「重新洗牌」或「繼續遊戲」" },
          { name: "莊家可以選重洗", note: "莊家的手牌、切到的牌、海底的 4 張，合起來有四張一樣點數的牌" },
          { name: "一定重洗", note: "海底一開始就有三張以上一樣的 5、10、J、Q、K；或海底同時有紅心 5 和方塊 5，或同時有黑桃 5 和梅花 5" },
          { name: "重洗之後", note: "這一次發的牌作廢，不算一局，莊家不換人" },
        ]} />
      </Sec>
      <Sec title="輪數和莊家">
        <Rows rows={[
          { name: "一輪", value: `${PR.handsPerRound} 局`, note: "四個人各當一次莊家。開房時選 1 到 4 輪" },
          { name: "莊家", note: "第一局隨機決定，之後每局逆時針換下一家" },
          { name: "底分", note: `開房時選 1、5、10，或自己輸入 1 到 ${PR.maxBase}` },
          { name: "整場結算", note: "打完選的輪數，把每一局的輸贏加起來就是整場成績" },
          { name: "沒有時間限制", note: "不會自動幫你出牌。有人斷線就等他回來；等太久可以從左上角選單的「解散房間」發起解散" },
        ]} />
      </Sec>
    </>
  );
}

// ───────── 麻將 ─────────

function MahjongRules() {
  return (
    <>
      <Plain>台灣 16 張麻將。四個人各拿 16 張牌，輪流摸牌、打牌，最先湊成「5 組牌＋1 對」的人胡牌，再照牌型算台數。</Plain>
      <Sec title="怎麼算錢"><Rows rows={MJ_MONEY} /></Sec>
      {MJ_TAI_GROUPS.map((g) => (
        <Sec key={g.title} title={g.title}>
          <Rows rows={g.items} hi={(t: MjTai) => t.tai >= 8} />
          {g.after && <Plain>{g.after}</Plain>}
        </Sec>
      ))}
      <Sec title="不重複算的情況"><Rows rows={MJ_NO_DOUBLE} /></Sec>
      <Sec title="骰規">
        <Plain>開房時可以選「骰規」。開了以後，每局開門的骰子骰到下面這幾種，這局有人胡就加台或加倍。</Plain>
        <div data-grp-mj-dice>
          <Rows rows={MJ_DICE_RULE} />
          <Rows rows={MJ_DICE_NOTES} />
        </div>
      </Sec>
      <Sec title="美國麻將（換三張）">
        <div data-grp-mj-swap><Rows rows={MJ_SWAP} /></div>
      </Sec>
      <Sec title="嚦咕嚦咕開關">
        <Plain>開房時可以把「嚦咕嚦咕」關掉，沒關就和上面一樣。</Plain>
        <div data-grp-mj-ligu><Rows rows={[MJ_LIGU_SWITCH]} /></div>
      </Sec>
      <Sec title="離開房間">
        <Rows rows={[
          { name: "誰要同意", note: "其他玩家都同意才能離開，這場就結束。有一家不同意，就繼續打" },
          { name: "不計票", note: "輪到他超過 3 分鐘沒動作的人不計票" },
        ]} />
      </Sec>
    </>
  );
}
