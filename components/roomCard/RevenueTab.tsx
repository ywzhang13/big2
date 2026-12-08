"use client";
// 房卡後台「收益」頁籤（老闆 2026-12-08；API：老柯 49b97aa GET /api/admin/cards/revenue）
//   上方切今天／本週／本月／全部；三格數字：收到的錢（加出去的張數 × 老闆填的單價）、加出去的張數、用掉的張數（麻將、十三支、合計）
//   每天的趨勢圖：加卡、用卡兩條線（用卡可以切合計／麻將／十三支），滑過去看當天數字，附表格。
//   單價記在這台裝置的瀏覽器（./revenuePrice），沒有資料表欄位。
// 帳號綁定：頁面用 key＝帳號 id 掛 RevenueTab（同流水帳頁籤），換人就整個重來；預覽頁直接用 RevenueView 餵假資料
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getRevenue, type Revenue } from "./client";
import { fmtMoney, loadPrice, parsePrice, priceSaved, revenueMoney, savePrice, subscribePrice } from "./revenuePrice";

type Period = keyof Revenue["periods"];
type UseKey = "total" | "mahjong" | "thirteen";
const PERIODS: [Period, string][] = [["today", "今天"], ["week", "本週"], ["month", "本月"], ["all", "全部"]];
const USES: [UseKey, string][] = [["total", "合計"], ["mahjong", "麻將"], ["thirteen", "十三支"]];
const RANGE_DAYS = 30;
/** 線的顏色（dataviz 驗證過：深色底上兩色 CVD ΔE ≥ 20、對比 ≥ 3:1）：加卡金、用卡藍 */
export const LINE = { topup: "#BE9530", used: "#3F8DD8" } as const;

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
  p === "all" ? "全部" : p === "today" ? `${md(today)}（今天）` : `${md(from ?? today)}～${md(today)}`;

/** 畫面本體（預覽頁也用這個） */
export function RevenueView({ data }: { data: Revenue }) {
  const [period, setPeriod] = useState<Period>("today");
  // 單價放瀏覽器：伺服器畫的那一次當成空的，掛上去之後才讀，不會對不上
  const raw = useSyncExternalStore(subscribePrice, loadPrice, () => "");
  const saved = useSyncExternalStore(subscribePrice, priceSaved, () => true);
  const price = parsePrice(raw);
  const p = data.periods[period];
  const money = revenueMoney(p.topup, price);
  return (
    <div className="rv" data-rv="ok">
      <div className="fxs-bar rv-bar">
        <div className="fxs-seg" role="group" aria-label="期間">
          {PERIODS.map(([k, n]) => <button key={k} type="button" className={period === k ? "on" : ""} aria-pressed={period === k} onClick={() => setPeriod(k)} data-rv-period={k}>{n}</button>)}
        </div>
        <label className="rv-price">每張單價
          <span className="rv-price-in"><i>$</i>
            <input className="fxs-in" inputMode="decimal" placeholder="例如 10" value={raw} aria-invalid={!price.ok && price.reason === "bad" ? true : undefined}
              aria-describedby={!price.ok && price.reason === "bad" ? "rv-price-err" : undefined}
              onChange={(e) => savePrice(e.target.value)} data-rv-price />
          </span>
        </label>
      </div>
      {!saved && <div className="fxs-muted rv-err" role="status" data-rv-price-unsaved>這台裝置的瀏覽器存不了單價，這一頁照樣能算，重新整理後要再填一次</div>}
      {!price.ok && price.reason === "bad" && <div className="fxs-err rv-err" id="rv-price-err" role="alert" data-rv-price-err>單價要是大於 0 的數字（最多 2 位小數），這樣先不換算金額</div>}
      <div className="rv-range" data-rv-range>{fromLabel(period, p.from, data.today)}</div>
      <div className="rv-sum" data-rv-sum={period}>
        <div className="cell gold"><span>收到的錢</span>
          {money === null ? <b className="todo" data-rv-money="">請先填單價</b> : <b data-rv-money={money}>{fmtMoney(money)}</b>}
          {money !== null && <small>{p.topup} 張 × {fmtMoney(price.ok ? price.price : 0)}</small>}
        </div>
        <div className="cell pos"><span>加出去</span><b data-rv-topup={p.topup}>{p.topup}<small>張</small></b></div>
        <div className="cell neg"><span>用掉</span><b data-rv-used={p.used.total}>{p.used.total}<small>張</small></b>
          <small><span>麻將 <em data-rv-used-mj={p.used.mahjong}>{p.used.mahjong}</em>・</span><span>十三支 <em data-rv-used-th={p.used.thirteen}>{p.used.thirteen}</em></span></small>
        </div>
      </div>
      <Trend daily={data.daily} />
      <div className="rv-notes" data-rv-notes>
        <p>11-20 11:05～13:40 的扣卡當時沒記到，數字偏少</p>
        <p>送出去的房卡也照單價算進金額</p>
      </div>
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
  const [use, setUse] = useState<UseKey>("total");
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
  const usedOf = (d: Revenue["daily"][number]) => d.used[use];
  const useName = USES.find(([k]) => k === use)![1];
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
        <h3>每天趨勢</h3>
        <div className="fxs-seg" role="group" aria-label="用卡">
          {USES.map(([k, n]) => <button key={k} type="button" className={use === k ? "on" : ""} aria-pressed={use === k} onClick={() => setUse(k)} data-rv-use={k}>{n}</button>)}
        </div>
        {daily.length > RANGE_DAYS && (
          <div className="fxs-seg" role="group" aria-label="範圍">
            <button type="button" className={!all ? "on" : ""} aria-pressed={!all} onClick={() => setAll(false)} data-rv-days="30">近 30 天</button>
            <button type="button" className={all ? "on" : ""} aria-pressed={all} onClick={() => setAll(true)} data-rv-days="all">全部</button>
          </div>
        )}
      </div>
      <div className="rv-legend" aria-hidden>
        <span><i style={{ background: LINE.topup }} />加卡</span>
        <span><i style={{ background: LINE.used }} />用卡（{useName}）</span>
      </div>
      {days.length === 0 ? <div className="fxs-empty">還沒有資料</div> : (
        <div className="rv-plot" ref={box} onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
          <svg width={w} height={H} role="img" aria-label={`每天加卡和用卡（${useName}）張數，${md(days[0].date)} 到 ${md(days[days.length - 1].date)}`} data-rv-chart={days.length}>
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
              <span><i style={{ background: LINE.used }} />用卡 {usedOf(hd)}{use === "total" ? `（麻將 ${hd.used.mahjong}・十三支 ${hd.used.thirteen}）` : ""}</span>
            </div>
          )}
        </div>
      )}
      {days.length > 0 && (
        <details className="rv-table">
          <summary>看表格</summary>
          <table>
            <thead><tr><th>日期</th><th>加卡</th><th>麻將</th><th>十三支</th><th>用卡合計</th></tr></thead>
            <tbody>
              {[...days].reverse().map((d) => <tr key={d.date}><td>{md(d.date)}</td><td>{d.topup}</td><td>{d.used.mahjong}</td><td>{d.used.thirteen}</td><td>{d.used.total}</td></tr>)}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
