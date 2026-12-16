"use client";
// 十三支特效測試頁（app/thirteen/preview/fx）：四家牌全部亮開的牌桌上，按鈕觸發各種特效；元件和正式牌局同一套（ThTable、ThRevealFx）
import { useEffect, useMemo, useState } from "react";
import { CAT, GHOST_CAT, type HandValue, type Row } from "@/lib/thirteen";
import ThTable from "./ThTable";
import ThRevealFx, { FX_FINAL, preloadGhostFx, preloadRevealFx, type FxTrial } from "./ThRevealFx";
import { allOpen, MS, type PatternFx, type Step, type ThReveal } from "./revealTimeline";
import { applyFelt, FELTS, isFelt, loadFelt, type FeltKey } from "../gameTable/feltTheme";
import { BIG_SFX, HR_AFTER, HR_AFTER_DEFAULT, IHR_DEFAULT, IHR_SFX, loadBigSfx, loadHrAfter, loadIhrSfx, playSfx, playSrc, saveBigSfx, saveHrAfter, saveIhrSfx, sfxSrc, useRevealSfx, voiceList, type HrAfterPick, type IhrPick, type IhrSfxKey } from "./sfx";
import type { ThGameView } from "./useThirteenRoom";
import { loadBuffer } from "../gameTable/thAudio";
import "./thRoom.css";
import "./thReveal.css";

const NAMES = ["老闆", "小明", "阿明", "小華"];
export type LabFx = "start" | PatternFx | "gun" | "gun3" | "homerun" | "insidehr";
const FX_LIST: { key: LabFx; name: string }[] = [
  { key: "start", name: "開始比牌" }, { key: "chongsan", name: "衝三" }, { key: "tiezhi", name: "鐵支" }, { key: "tonghuashun", name: "同花順" },
  { key: "wulong", name: "正五龍（新版）" }, { key: "jpchongsan", name: "彩金衝三" }, { key: "jphulu", name: "彩金葫蘆" }, { key: "jptiezhi", name: "彩金鐵支" }, { key: "ghostchongsan", name: "鬼衝三" }, { key: "ghostwulong", name: "鬼五龍" }, { key: "gun", name: "打槍" }, { key: "gun3", name: "被打三槍" }, { key: "homerun", name: "全壘打" }, { key: "insidehr", name: "場內全壘打" },
];
/** 按牌型特效按鈕時，那一家那一墩當成這個牌型：配音照正式牌局同一條路唸（voiceSrc）。鬼衝三唸 cat17、鬼五龍唸 cat16（決策 90） */
const FX_CAT: Record<PatternFx, number> = { chongsan: CAT.THREE_KIND, tiezhi: CAT.FOUR_KIND, tonghuashun: CAT.STRAIGHT_FLUSH, wulong: CAT.FIVE_KIND,
  jpchongsan: CAT.LUCKY_THREE, jphulu: CAT.LUCKY_FULL_HOUSE, jptiezhi: CAT.LUCKY_FOUR, ghostchongsan: GHOST_CAT.GHOST_THREE, ghostwulong: GHOST_CAT.GHOST_FIVE };
/** 實驗頁的牌型：照牌桌的假牌，只把播特效那一家那一墩換成按鈕的牌型（其他照舊） */
export function labValues(values: Record<Row, HandValue>[], steps: Step[]): Record<Row, HandValue>[] | undefined {
  const f = steps.find((s): s is Extract<Step, { kind: "fx" }> => s.kind === "fx");
  return f && values.map((v, seat) => (seat === f.seat ? { ...v, [f.row]: { ...v[f.row], cat: FX_CAT[f.fx] } } : v));
}
const SEATS = ["自己", "右家", "對家", "左家"]; // 自己坐 0 號：1 號在右、2 號對家、3 號在左（同 ThTable）
const isFx = (v: unknown): v is LabFx => FX_LIST.some((f) => f.key === v);

/** 這次要播的那一段（時間軸從 0 開始）；打槍打對家 */
export function labSteps(fx: LabFx, seat: number): Step[] {
  if (fx === "start") return [{ kind: "start", t0: 0, dur: MS.startWord }];
  if (fx === "gun") return [{ kind: "gun", t0: 0, dur: MS.gun, from: seat, to: (seat + 2) % 4, n: 0 }];
  // 被三家打槍（小宜 v8-B §7）：選的那家是被打的人，另外三家一人一槍，三槍三孔；選「自己」看第一人稱大彈孔
  if (fx === "gun3") return [1, 2, 3].map((k, n) => ({ kind: "gun" as const, t0: n * MS.gun, dur: MS.gun, from: (seat + k) % 4, to: seat, n }));
  if (fx === "homerun") return [{ kind: "homerun", t0: 0, dur: MS.homerun, seat }];
  if (fx === "insidehr") return [{ kind: "insidehr", t0: 0, dur: MS.insidehr, seat }]; // 選的那家是被三家打槍的人（只播場內全壘打這一段）
  return [{ kind: "fx", t0: 0, dur: MS.fx, row: fx === "chongsan" || fx === "jpchongsan" || fx === "ghostchongsan" ? "front" : fx === "ghostwulong" ? "back" : "middle", seat, fx }];
}

export default function ThFxLab({ rv, initial }: { rv: ThReveal; initial: { fx: string | null; seat: number; felt: string | null; ui: boolean } }) {
  const [fx, setFx] = useState<LabFx>(isFx(initial.fx) ? initial.fx : "tiezhi");
  const [seat, setSeat] = useState(initial.seat >= 0 && initial.seat <= 3 ? Math.floor(initial.seat) : 0);
  const [felt, setFelt] = useState<FeltKey>("green");
  const [ui, setUi] = useState(initial.ui);
  const [play, setPlay] = useState<{ n: number; at: number; steps: Step[] } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [big, setBig] = useState<string | null>(null);
  const [ihr, setIhr] = useState<Partial<Record<IhrSfxKey, IhrPick>>>({});
  const [hrAfter, setHrAfter] = useState<HrAfterPick>(HR_AFTER_DEFAULT);
  // 試做切換（老闆 2026-11-28）：全壘打預備舊／新、人物大小甲／乙、方向鏡射／不翻轉；記在這支手機（th_lab_trial，只有這一頁讀）。
  // 審伯 R2：只用屬性傳給這一頁的 ThRevealFx，不寫 <html>、正式牌局也不讀，所以客戶端換頁到正式遊戲不會殘留（正式＝FX_FINAL：新預備＋甲＋鏡射）
  const [trial, setTrial] = useState<FxTrial>(FX_FINAL);
  const applyTrial = (t: FxTrial) => {
    setTrial(t);
    try { localStorage.setItem("th_lab_trial", JSON.stringify(t)); } catch { /* 存不了就只是這次 */ }
  };
  // 試聽選擇只給這一頁播（審伯 R2：正式牌局不讀）
  const labSfx = useMemo(() => ({ ihr, hrAfter }), [ihr, hrAfter]);

  // 自動量測用（只有預覽站的這一頁有）：照正式牌局同一條路（playSrc → Web Audio、跟著互動音效音量）播一個檔
  useEffect(() => { (window as unknown as { __thPlay?: typeof playSrc }).__thPlay = playSrc; }, []);
  useEffect(() => {
    setBig(loadBigSfx()); setIhr(loadIhrSfx()); setHrAfter(loadHrAfter());
    try { const t = JSON.parse(localStorage.getItem("th_lab_trial") ?? "{}") as { ready?: string; size?: string; dir?: string }; applyTrial({ ready: t.ready === "old" ? "old" : "new", size: t.size === "b" ? "b" : "a", dir: t.dir === "none" ? "none" : "mirror" }); } catch { /* 沒存過＝定案：新＋甲＋鏡射 */ }
    // 場內全壘打的候選全部先載好：試聽第一次按就有聲音（播放時檔案還沒載完會被當成太晚、直接略過，手機走外部網址最明顯）
    for (const x of IHR_SFX) for (const o of x.options) void loadBuffer(sfxSrc(x.key, o.v));
    for (const o of HR_AFTER) if (o.v !== "none") void loadBuffer(sfxSrc("hrafter", o.v));
    const f = isFelt(initial.felt) ? initial.felt : loadFelt();
    setFelt(f); applyFelt(f, isFelt(initial.felt));
    // 特效圖都載好才播（第一次打開圖還在下載）；網址有 fx 就自動播一次
    for (const src of voiceList()) void loadBuffer(src); // 配音先載：第一次按就唸得出來
    void preloadGhostFx(); // 鬼衝三、鬼五龍圖不在 FX_NAMES 裡（只有鬼牌房載）：實驗頁一開就載，按「鬼衝三」「鬼五龍」才看得到新圖
    void preloadRevealFx().then(() => { if (isFx(initial.fx)) setPlay({ n: 1, at: Date.now() + 300, steps: labSteps(initial.fx, seat) }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 33);
    return () => clearInterval(id);
  }, []);

  // 晚 0.1 秒開始：音效那邊先看到負的時間，0 秒的大字聲才不會被當成「已經過了」而略過
  const go = (f: LabFx, s: number) => { setFx(f); setSeat(s); setPlay((p) => ({ n: (p?.n ?? 0) + 1, at: Date.now() + 100, steps: labSteps(f, s) })); };
  const pickFelt = (k: FeltKey) => { setFelt(k); applyFelt(k); };
  // 大牌音效候選：按了就試聽並選用（記在本機，衝三、鐵支、同花順、五龍和完整牌局都用這個）；按「不選」回到原本（衝三、鐵支、同花順靜音、五龍照舊）
  const pickBig = (id: string | null) => {
    const x = BIG_SFX.find((c) => c.id === id);
    if (x) playSfx("chongsan", { src: x.src, force: true });
    setBig(x ? x.id : null); saveBigSfx(x ? x.id : null);
  };
  const batches = [...new Set(BIG_SFX.map((x) => x.batch))];
  // 場內全壘打音效候選（老闆 2026-11-28）：按了就試聽並選用（記在本機），完整牌局照同一個選擇播
  const pickIhr = (key: IhrSfxKey, v: IhrPick) => { if (v !== "none") playSrc(sfxSrc(key, v), { force: true }); saveIhrSfx(key, v); setIhr(loadIhrSfx()); }; // 「無」＝這一頁不播那個聲音
  // 全壘打擊球後音效候選（老闆 2026-11-28）：同上，「無」＝不播
  const pickHrAfter = (v: HrAfterPick) => { if (v !== "none") playSrc(sfxSrc("hrafter", v), { force: true }); saveHrAfter(v); setHrAfter(v); };

  const view: ThGameView = useMemo(() => ({
    status: "playing", code: "0000", sv: 0, phase: "revealed", handNo: 1, settings: { arrangeSec: 60, totalHands: 8 },
    serverNow: 0, arrangeDeadline: null, players: NAMES.map((name, s) => ({ id: `p${s}`, name, seat: s, submitted: true })),
    me: { seat: 0, hand: [], arrangement: rv.arrangements[0] }, reveal: rv,
  }), [rv]);
  const t = play ? now - play.at : 0;
  const steps = useMemo(() => play?.steps ?? [], [play]);
  const active = play && t >= 0 ? steps.filter((s) => t >= s.t0 && t < s.t0 + s.dur) : [];
  // 彈孔留著（每槍 0.26 秒中彈）；重播或換特效才清掉
  const shot = [0, 1, 2, 3].map((seat) => steps.filter((s) => s.kind === "gun" && s.to === seat && t >= s.t0 + 260).length);
  const frame = { ...allOpen(), shot };
  const values = useMemo(() => labValues(rv.result.values, steps), [steps, rv]);
  useRevealSfx(steps, play ? t : 0, 0, values, labSfx);

  return (
    <>
      <ThTable view={view} now={now} clockSkew={0} reveal={{ rv, frame }} menu={false} />
      {play && <ThRevealFx key={play.n} active={active} t={Math.max(0, t)} mySeat={0} names={NAMES} trial={trial} />}
      {ui ? (
        <div className="th-lab" data-th-lab>
          <div className="th-lab-row">
            {FX_LIST.map((f) => (
              <button key={f.key} type="button" className={f.key === fx ? "is-on" : ""} data-th-lab-fx={f.key} onClick={() => go(f.key, seat)}>{f.name}</button>
            ))}
          </div>
          <div className="th-lab-row">
            {SEATS.map((name, s) => (
              <button key={s} type="button" className={s === seat ? "is-on" : ""} data-th-lab-seat={s} disabled={fx === "start"} onClick={() => go(fx, s)}>{name}</button>
            ))}
            <button type="button" className="is-replay" data-th-lab-replay onClick={() => go(fx, seat)}>重播</button>
          </div>
          <div className="th-lab-row">
            {FELTS.map((f) => (
              <button key={f.key} type="button" className={`th-lab-felt${f.key === felt ? " is-on" : ""}`} data-th-lab-felt={f.key} onClick={() => pickFelt(f.key)}>
                <i style={{ background: f.swatch }} />{f.name}
              </button>
            ))}
            <button type="button" onClick={() => setUi(false)}>收起</button>
          </div>
          <div className="th-lab-row" data-th-lab-big>{/* 大牌音效（老闆 2026-11-18 第 10 輪）：已定案的音效選項都拿掉，只留這一組；候選照批次分組，BIG_SFX 加一行就多一顆 */}
            <span className="th-lab-sfx">大牌音效</span>
            {batches.map((b) => (
              <span key={b} className="th-lab-sfx">
                {b}
                {BIG_SFX.filter((x) => x.batch === b).map((x) => (
                  <button key={x.id} type="button" title={x.name} className={big === x.id ? "is-on" : ""} data-th-lab-big={x.id} onClick={() => pickBig(x.id)}>{x.label}</button>
                ))}
              </span>
            ))}
            <button type="button" className={big ? "" : "is-on"} data-th-lab-big="off" onClick={() => pickBig(null)}>不選</button>
          </div>
          <div className="th-lab-row" data-th-lab-trial>
            <span className="th-lab-sfx">全壘打預備</span>
            {(["old", "new"] as const).map((r) => (
              <button key={r} type="button" className={trial.ready === r ? "is-on" : ""} data-th-lab-ready={r} onClick={() => { applyTrial({ ...trial, ready: r }); go("homerun", seat); }}>{r === "old" ? "舊（牌桌上）" : "新（球場上）"}</button>
            ))}
            <span className="th-lab-sfx">人物大小</span>
            {(["a", "b"] as const).map((z) => (
              <button key={z} type="button" className={trial.size === z ? "is-on" : ""} data-th-lab-size={z} onClick={() => applyTrial({ ...trial, size: z })}>{z === "a" ? "甲（約 240）" : "乙（約 320）"}</button>
            ))}
            <span className="th-lab-sfx">方向</span>{/* 全壘打、場內全壘打都套用；按了直接重播現在選的那一個（不是這兩個就播全壘打） */}
            {(["mirror", "none"] as const).map((r) => (
              <button key={r} type="button" className={trial.dir === r ? "is-on" : ""} data-th-lab-dir={r} onClick={() => { applyTrial({ ...trial, dir: r }); go(fx === "insidehr" ? "insidehr" : "homerun", seat); }}>{r === "mirror" ? "鏡射" : "不翻轉"}</button>
            ))}
          </div>
          <div className="th-lab-row" data-th-lab-hrafter>
            <span className="th-lab-sfx">全壘打擊球後音效</span>
            {HR_AFTER.map((o) => (
              <button key={String(o.v)} type="button" title={o.name} className={hrAfter === o.v ? "is-on" : ""} data-th-lab-hrafter={String(o.v)} onClick={() => pickHrAfter(o.v)}>{o.label}</button>
            ))}
          </div>
          <div className="th-lab-row" data-th-lab-ihr>
            <span className="th-lab-sfx">場內全壘打音效</span>
            {IHR_SFX.map((x) => (
              <span key={x.key} className="th-lab-sfx">
                {x.name}
                {[...x.options, { v: "none" as const, label: "無", name: "不播" }].map((o) => (
                  <button key={String(o.v)} type="button" title={o.name} className={(ihr[x.key] ?? IHR_DEFAULT[x.key]) === o.v ? "is-on" : ""} data-th-lab-ihr={`${x.key}-${o.v}`} onClick={() => pickIhr(x.key, o.v)}>{o.label}</button>
                ))}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <button type="button" className="th-lab-open" onClick={() => setUi(true)} aria-label="打開特效按鈕">特效</button>
      )}
    </>
  );
}
