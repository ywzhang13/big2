"use client";
// 輸贏排行榜（老馬 2026-10-31；小宜〈輸贏排行榜-UIUX實作規格〉）：右上切「本週／總輸贏」，預設本週。斗內榜拿掉（老闆 2026-12-03）。
// 網址 /mahjong/ranks?range=week|all，切換時 replaceState，重新整理還在同一頁；舊連結的 type 不看。不用登入；有登入時自己那列標金色，捲出畫面就釘在底部。
// 老闆 2026-10-31：文字越少越好；輸贏只寫「分」不寫 NT$。
import { useEffect, useRef, useState } from "react";
import { getScoreBoard, type ScoreRow } from "@/lib/mahjong/zimoFxClient";
import { FxsAvatar } from "@/components/mahjong/fxshop/FxsAvatar";
import "@/components/mahjong/fxshop/fxshop.css";

type Range = "week" | "all";

const scoreText = (n: number) => { const a = Math.abs(n).toLocaleString("en-US"); return n > 0 ? `+${a}` : n < 0 ? `−${a}` : "0"; };
const scoreClass = (n: number) => (n > 0 ? "pos" : n < 0 ? "neg" : "zero");

function RowBody({ r }: { r: ScoreRow }) {
  return (
    <>
      <span className="rk">{r.rank}</span>
      <FxsAvatar url={r.avatarUrl} name={r.name} />
      <span className="nm">{r.name}</span>
      <span className={`sc ${scoreClass(r.score)}`} data-score={r.score}>{scoreText(r.score)}<small>分</small></span>
    </>
  );
}

export default function MahjongRanksPage() {
  // 先讀網址再抓資料（null＝還沒讀），避免先抓預設那一頁又換掉
  const [range, setRange] = useState<Range | null>(null);
  const [rows, setRows] = useState<ScoreRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [pin, setPin] = useState(false);
  const meRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 進頁時讀網址參數只做一次（SSR 時讀不到 window），原本就這樣
    setRange(q.get("range") === "all" ? "all" : "week");
  }, []);
  useEffect(() => {
    if (!range) return;
    let alive = true;
    void getScoreBoard(range).then((r) => { if (!alive) return; setFailed(!r.ok); setRows(r.ok ? r.rows : null); });
    return () => { alive = false; };
  }, [range, tries]);

  // 自己那列看不到時才釘在底部
  const me = rows?.find((r) => r.me) ?? null;
  useEffect(() => {
    const el = meRef.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 沒有自己那列時取消置底，原本就這樣
    if (!me || !el) { setPin(false); return; }
    const io = new IntersectionObserver(([e]) => setPin(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [me]);

  const go = (next: Range) => {
    if (next === range) return;
    setRows(null); setFailed(false); setRange(next);
    window.history.replaceState(null, "", `/mahjong/ranks?range=${next}`);
  };
  const backToMe = () => meRef.current?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  const shown = range ?? "week";
  const isTop = (r: ScoreRow) => r.rank <= 3 && r.score > 0; // 金框只給正分

  return (
    <main className="fxs" data-ranks-page data-range={shown}>
      <div className="fxs-wrap">
        <div className="fxs-top">
          <button type="button" className="fxs-btn" onClick={() => { window.location.href = "/mahjong"; }} data-fxs-back>返回</button>
          <h1>輸贏排行榜</h1>
          <div className="tabs lg fxs-tabs" role="tablist">
            {([["week", "本週"], ["all", "總輸贏"]] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={shown === id} className={shown === id ? "on" : ""} data-board-tab={id}
                onClick={() => go(id)}>{label}</button>
            ))}
          </div>
        </div>
        {failed ? (
          <div className="fxs-empty">
            讀取失敗
            <div style={{ marginTop: 12 }}><button type="button" className="fxs-btn" onClick={() => { setFailed(false); setRows(null); setTries((n) => n + 1); }}>重試</button></div>
          </div>
        ) : rows == null ? (
          <div className="fxs-empty">讀取中…</div>
        ) : rows.length === 0 ? (
          <div className="fxs-empty" data-board-empty>
            {shown === "week" ? "本週還沒有對局" : "還沒有對局"}
          </div>
        ) : (
          <ol className={`fxs-board${me ? " pinpad" : ""}`} style={{ listStyle: "none", margin: 0, paddingLeft: 0 }}>
            {rows.map((r, i) => (
              <li key={i} ref={r === me ? meRef : undefined} className={`fxs-row${isTop(r) ? " top" : ""}${r.me ? " me" : ""}`} data-board-row={r.rank} data-me={r.me || undefined}>
                <RowBody r={r} />
              </li>
            ))}
          </ol>
        )}
      </div>
      {me && pin && (
        <button type="button" className={`fxs-row me fxs-me-pin${isTop(me) ? " top" : ""}`} onClick={backToMe} aria-label="捲到我的名次" data-me-pin>
          <RowBody r={me} />
        </button>
      )}
    </main>
  );
}
