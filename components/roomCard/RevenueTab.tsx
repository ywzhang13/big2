"use client";
// 房卡後台「收益」頁籤（老闆 2026-12-08；API：老柯 49b97aa GET /api/admin/cards/revenue）
//   上方切今天／本週／本月／全部；兩格數字：加卡（張數＋金額，單價固定 1 元）、扣卡（合計＋麻將、十三支、撿紅點、大老二；撿紅點限時免費期間是 0）
//   每天的趨勢圖：加卡、扣卡兩條線，滑過去看當天數字。老闆自己用，畫面不放說明文字（老闆 2026-12-08 第二輪）
// 帳號綁定：頁面用 key＝帳號 id 掛 RevenueTab（同流水帳頁籤），換人就整個重來；預覽頁直接用 RevenueView 餵假資料
import { useEffect, useMemo, useRef, useState } from "react";
import { getRevenue, type Revenue } from "./client";

type Period = keyof Revenue["periods"];
const PERIODS: [Period, string][] = [["today", "今天"], ["week", "本週"], ["month", "本月"], ["all", "全部"]];
/** 單價固定 1 元（老闆 2026-12-08）：1 張＝$1 */
export const PRICE = 1;
const fmtMoney = (n: number) => `$${n.toLocaleString("en-US")}`;
const RANGE_DAYS = 30;
/** 線的顏色（dataviz 驗證過：深色底上兩色 CVD ΔE ≥ 20、對比 ≥ 3:1）：加卡金、扣卡藍 */
export const LINE = { topup: "#E3C27A", used: "#3F8DD8" } as const;

export default function RevenueTab() {
  const [data, setData] = useState<Revenue | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    void getRevenue().then((r) => { if (!alive) return; if (r.ok) setData(r.data); else setFailed(true); });
    return () => { alive = false; };
  }, [reload]);
  if (!data) {
    return (
      <div className="rv" data-rv="loading">
        {failed ? <div className="fxs-empty">讀不到資料 <button type="button" className="fxs-btn sm" onClick={() => { setFailed(false); setReload((k) => k + 1); }}>重試</button></div>
          : <span className="fxs-muted">讀取中…</span>}
      </div>
    );
  }
  return <RevenueView data={data} />;
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const fromLabel = (p: Period, from: string | null, today: string) =>
  p === "all" ? null : p === "today" ? md(today) : `${md(from ?? today)}～${md(today)}`;

/** 畫面本體（預覽頁也用這個） */
export function RevenueView({ data }: { data: Revenue }) {
  const [period, setPeriod] = useState<Period>("today");
  const p = data.periods[period];
  const range = fromLabel(period, p.from, data.today);
  return (
    <div className="rv" data-rv="ok">
      <div className="fxs-bar rv-bar">
        <div className="fxs-seg" role="group" aria-label="期間">
          {PERIODS.map(([k, n]) => <button key={k} type="button" className={period === k ? "on" : ""} aria-pressed={period === k} onClick={() => setPeriod(k)} data-rv-period={k}>{n}</button>)}
        </div>
        {range && <span className="rv-range" data-rv-range>{range}</span>}
      </div>
      <div className="rv-sum" data-rv-sum={period}>
        <div className="cell pos"><span>加卡</span><b data-rv-topup={p.topup}>{p.topup}<small>張</small></b>
          <small data-rv-money={p.topup * PRICE}>{fmtMoney(p.topup * PRICE)}</small>
        </div>
        <div className="cell neg"><span>扣卡</span><b data-rv-used={p.used.total}>{p.used.total}<small>張</small></b>
          <small><span>麻將 <em data-rv-used-mj={p.used.mahjong}>{p.used.mahjong}</em>・</span><span>十三支 <em data-rv-used-th={p.used.thirteen}>{p.used.thirteen}</em>・</span><span>撿紅點 <em data-rv-used-pr={p.used.pickred}>{p.used.pickred}</em>・</span><span>大老二 <em data-rv-used-b2={p.used.big2}>{p.used.big2}</em></span></small>
        </div>
      </div>
      <Trend daily={data.daily} />
    </div>
  );
}

/** 刻度：0 起，取好讀的間距（1、2、5 × 10ⁿ），4 格左右 */
function ticks(max: number): number[] {
  const top = Math.max(4, max);
  const raw = top / 4, pow = 10 ** Math.floor(Math.log10(raw)), n = raw / pow;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
  const out: number[] = [];
  for (let v = 0; v <= top + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < top) out.push(out[out.length - 1] + step);
  return out;
}

function Trend({ daily }: { daily: Revenue["daily"] }) {
  const [all, setAll] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(260, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const days = useMemo(() => (all ? daily : daily.slice(-RANGE_DAYS)), [daily, all]);
  const usedOf = (d: Revenue["daily"][number]) => d.used.total;
  const H = 200, L = 34, R = 12, T = 12, B = 26;
  const iw = w - L - R, ih = H - T - B;
  const ys = ticks(Math.max(0, ...days.map((d) => Math.max(d.topup, usedOf(d)))));
  const yMax = ys[ys.length - 1];
  const x = (i: number) => L + (days.length <= 1 ? iw / 2 : (i / (days.length - 1)) * iw);
  const y = (v: number) => T + ih - (v / yMax) * ih;
  const path = (f: (d: Revenue["daily"][number]) => number) => days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(f(d)).toFixed(1)}`).join("");
  const xl = days.length ? [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])] : [];
  const pick = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !days.length) return;
    const i = days.length <= 1 ? 0 : Math.round(((clientX - r.left - L) / iw) * (days.length - 1));
    setHover(Math.min(days.length - 1, Math.max(0, i)));
  };
  const hd = hover === null ? null : days[hover];
  return (
    <section className="rv-trend" data-rv-trend>
      <div className="rv-th">
        <div className="rv-legend" aria-hidden>
          <span><i style={{ background: LINE.topup }} />加卡</span>
          <span><i style={{ background: LINE.used }} />扣卡</span>
        </div>
        {daily.length > RANGE_DAYS && (
          <div className="fxs-seg" role="group" aria-label="範圍">
            <button type="button" className={!all ? "on" : ""} aria-pressed={!all} onClick={() => setAll(false)} data-rv-days="30">30 天</button>
            <button type="button" className={all ? "on" : ""} aria-pressed={all} onClick={() => setAll(true)} data-rv-days="all">全部</button>
          </div>
        )}
      </div>
      {/* 手指點一下：放開後提示留著（觸控放開會送 pointerleave），滑鼠移出才收 */}
      {days.length === 0 ? <div className="fxs-empty">還沒有資料</div> : (
        <div className="rv-plot" ref={box} onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={(e) => { if (e.pointerType === "mouse") setHover(null); }}>
          <svg width={w} height={H} role="img" aria-label={`每天加卡和扣卡張數，${md(days[0].date)} 到 ${md(days[days.length - 1].date)}`} data-rv-chart={days.length}>
            {ys.map((v) => (
              <g key={v}>
                <line x1={L} x2={w - R} y1={y(v)} y2={y(v)} className="grid" />
                <text x={L - 6} y={y(v) + 4} textAnchor="end" className="ax">{v}</text>
              </g>
            ))}
            {xl.map((i) => <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 && days.length > 1 ? "start" : i === days.length - 1 && days.length > 1 ? "end" : "middle"} className="ax">{md(days[i].date)}</text>)}
            {hd && <line x1={x(hover!)} x2={x(hover!)} y1={T} y2={T + ih} className="cross" />}
            <path d={path((d) => d.topup)} stroke={LINE.topup} data-rv-line="topup" />
            <path d={path(usedOf)} stroke={LINE.used} data-rv-line="used" />
            {days.length === 1 && <><circle cx={x(0)} cy={y(days[0].topup)} r={4} fill={LINE.topup} /><circle cx={x(0)} cy={y(usedOf(days[0]))} r={4} fill={LINE.used} /></>}
            {hd && <>
              <circle cx={x(hover!)} cy={y(hd.topup)} r={5} fill={LINE.topup} className="dot" />
              <circle cx={x(hover!)} cy={y(usedOf(hd))} r={5} fill={LINE.used} className="dot" />
            </>}
          </svg>
          {hd && (
            <div className={`rv-tip${x(hover!) > w / 2 ? " left" : ""}`} style={{ left: x(hover!) }} role="status" data-rv-tip={hd.date}>
              <b>{md(hd.date)}</b>
              <span><i style={{ background: LINE.topup }} />加卡 {hd.topup}</span>
              <span><i style={{ background: LINE.used }} />扣卡 {usedOf(hd)}<em>（麻將 {hd.used.mahjong}・十三支 {hd.used.thirteen}・撿紅點 {hd.used.pickred}・大老二 {hd.used.big2}）</em></span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
