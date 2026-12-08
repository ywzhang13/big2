"use client";
// 玩法說明面板（老闆 2026-12-08）：三款遊戲左上角選單的「玩法說明」和大廳的入口共用。
// 文字照小宜〈三款遊戲玩法說明介面文字稿〉；數字照遊戲程式（./rulesData）。外觀照小宜〈玩法說明面板：賭坊暗木金色改版規格〉（暗木漸層＋雙層金框），樣式前綴 .grp-（./gameRules.css）。
// 上方分頁（麻將｜十三支，順序跟大廳一樣；大老二先不顯示，見 rulesData RULES_HIDDEN）：牌桌裡打開停在這一款（game），大廳打開停在第一個。用 portal 掛在 body，不跟著牌桌縮放
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "@/components/mahjong/MjIcons";
import {
  BIG2_PENALTY, BIG2_RANKS, BIG2_SUITS, big2Penalty, MJ_MONEY, MJ_NO_DOUBLE, MJ_TAI_GROUPS, RULES_SHOWN, rulesShown, TH_BONUS, TH_EXTRA, TH_RANKING,
  type MjTai, type RuleRow, type RulesGame,
} from "./rulesData";
import "./gameRules.css";

/**
 * 底圖（老闆的暗木雲紋圖，小宜切成四角＋中間木紋，放 public/lobby/rules-bg-*.v1.webp，見 gameRules.css .grp-card.img）。
 * 素材放好後改成 true；沒放之前維持 CSS 漸層，不會多抓不存在的檔案
 */
const RULES_BG_READY = false;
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
      <div className={RULES_BG_READY ? "grp-card img" : "grp-card"} role="dialog" aria-modal="true" aria-label="玩法說明" onClick={(e) => e.stopPropagation()} data-grp-tab={tab}>
        <div className="grp-head">
          <b>玩法說明</b>
          <div className="grp-tabs" role="tablist" aria-label="選擇遊戲">
            {RULES_SHOWN.map((g) => (
              <button key={g.id} type="button" role="tab" aria-selected={tab === g.id} className={tab === g.id ? "on" : ""} data-grp-tab-btn={g.id} onClick={() => setTab(g.id)}>{g.name}</button>
            ))}
          </div>
          <button type="button" className="grp-x" aria-label="關閉" data-grp-close onClick={onClose}><CloseIcon /></button>
        </div>
        <div className="grp-body" role="tabpanel" data-grp-body key={tab}>
          {tab === "big2" ? <Big2Rules /> : tab === "thirteen" ? <ThirteenRules /> : <MahjongRules />}{/* Big2Rules 目前不會出現（分頁沒有大老二） */}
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
        <Note>J-Q-K-A-2 不算順子，不能出。</Note>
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
        <Plain>沒出完的人：手上每剩一張扣 {BIG2_PENALTY.perCard} 分。扣分會加倍，而且可以疊加：</Plain>
        <Rows rows={[
          { name: "手上每留一張 2", value: `×${BIG2_PENALTY.perTwo}`, note: `兩張 2 就是 ×${BIG2_PENALTY.perTwo ** 2}` },
          { name: "剩 7 張以上", value: `×${BIG2_PENALTY.at7}`, note: "" },
          { name: "剩 10 張以上", value: `再 ×${BIG2_PENALTY.at10}`, note: `合計 ×${BIG2_PENALTY.at7 * BIG2_PENALTY.at10}` },
        ]} />
        <Plain>
          例子：剩 {ex.cards} 張，其中一張是 2 → {ex.cards} × {BIG2_PENALTY.perCard} × {BIG2_PENALTY.perTwo} × {BIG2_PENALTY.at7}＝扣 <span data-grp-big2-example>{big2Penalty(ex.cards, ex.twos)}</span> 分。
        </Plain>
        <Plain>出完牌的人：拿走另外三家被扣的分數總和。</Plain>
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
    </>
  );
}
