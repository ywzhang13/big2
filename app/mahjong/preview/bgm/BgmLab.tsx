"use client";
// 背景音樂測試頁本體（只在預覽站）：場景按鈕走跟麻將打牌頁同一個 mahjongBgm 規則；網路狀況（延遲、下載失敗、解碼失敗、不用快取）只改這一頁的 fetch
import { useEffect, useRef, useState } from "react";
import { BGM_DEFAULT_VOL, bgmDebug, mahjongBgm, setBgmOn, setBgmVol, useBgm, type BgmScene } from "@/lib/bgm";
import GameMenu from "@/components/gamePrefs/GameMenu";

type Net = { delayMs: number; fail: "none" | "download" | "decode"; noCache: boolean };
const NAME: Record<BgmScene, string> = { lobby: "A 大廳", game: "B 牌局", final: "C 決戰", end: "D 結算" };
const ri = (g: number) => ({ currentRound: 1, currentGame: g });
// 每個按鈕＝麻將打牌頁的一種狀態，經過 mahjongBgm 算出要播哪一首（大廳、離開不經過）
const SCENES: { id: string; label: string; scene: () => BgmScene | null }[] = [
  { id: "lobby", label: "大廳", scene: () => "lobby" },
  { id: "game", label: "牌局", scene: () => mahjongBgm({ over: false, holdResult: false, totalRounds: 1, roundInfo: ri(1) }) },
  { id: "last", label: "最後一局", scene: () => mahjongBgm({ over: false, holdResult: false, totalRounds: 1, roundInfo: ri(4) }) },
  { id: "eye", label: "麻將眼牌", scene: () => mahjongBgm({ over: false, holdResult: false, eyeSeats: [1], totalRounds: 1, roundInfo: ri(1) }) },
  { id: "hand", label: "每局結算", scene: () => mahjongBgm({ over: false, holdResult: false, totalRounds: 1, roundInfo: ri(1) }) },
  { id: "over", label: "總結算", scene: () => mahjongBgm({ over: true, holdResult: false, totalRounds: 1, roundInfo: ri(4) }) },
  { id: "none", label: "離開（不播）", scene: () => null },
];

/** 伺服器畫面和瀏覽器第一次畫面共用的狀態（不讀 localStorage） */
export const SSR_DEBUG: ReturnType<typeof bgmDebug> = {
  ctx: "none", sampleRate: 0, scene: null, want: null, pending: null, on: true, vol: BGM_DEFAULT_VOL, gain: null, endDone: false,
  starts: { lobby: 0, game: 0, final: 0, end: 0 },
};

export default function BgmLab() {
  const [pick, setPick] = useState("none"); // 一打開先不播：調好網路狀況再選場景
  const scene = SCENES.find((s) => s.id === pick)!.scene();
  useBgm(scene);
  const [net, setNet] = useState<Net>({ delayMs: 0, fail: "none", noCache: false });
  const netRef = useRef(net);
  useEffect(() => { netRef.current = net; }, [net]);
  // 只攔 /bgm/ 的下載：延遲、404、給壞掉的檔（解碼失敗）、不用瀏覽器快取
  useEffect(() => {
    const orig = window.fetch;
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.includes("/bgm/")) return orig(input, init);
      const n = netRef.current;
      if (n.delayMs) await new Promise((r) => setTimeout(r, n.delayMs));
      if (n.fail === "download") return new Response("", { status: 404 });
      if (n.fail === "decode") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      return orig(input, n.noCache ? { ...init, cache: "no-store" } : init);
    };
    return () => { window.fetch = orig; };
  }, []);
  // 第一次畫面用固定的預設值（跟伺服器畫的一樣），掛上之後才讀這台的開關、音量：
  // 直接 useState(bgmDebug) 會在瀏覽器第一次畫面就讀到 localStorage（例如音量 0），跟伺服器的 35 對不上，React #418（小測 2026-12-01）
  const [dbg, setDbg] = useState<ReturnType<typeof bgmDebug>>(SSR_DEBUG);
  useEffect(() => {
    const first = setTimeout(() => setDbg(bgmDebug()), 0); // 掛上後馬上換成這台的值，之後每 0.25 秒更新
    const t = setInterval(() => setDbg(bgmDebug()), 250);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  const btn = (on: boolean) => `px-3 py-2 rounded border text-sm ${on ? "bg-[#C9A96E] text-black border-[#C9A96E]" : "border-[#C9A96E]/60 text-[#f0d68a]"}`;
  return (
    <div className="min-h-dvh bg-[#0f2a1a] text-[#f0e6c8] p-4 flex flex-col gap-4 text-sm" data-bgm-lab>
      <GameMenu game="mahjong" tabs={[]} />
      <h1 className="text-lg font-bold text-[#f0d68a] pl-12">背景音樂測試（預覽站）</h1>
      <p className="opacity-70">選好場景後，再點一下畫面空白處才會開始出聲（瀏覽器規定要使用者點過）。左上 ≡ →「設定」→「聲音」可以拉音量、開關音樂。</p>
      <section className="flex flex-wrap gap-2" aria-label="場景">
        {SCENES.map((s) => <button key={s.id} type="button" className={btn(pick === s.id)} data-bgm-scene={s.id} onClick={() => setPick(s.id)}>{s.label}</button>)}
      </section>
      <section className="flex flex-wrap gap-2" aria-label="開關和音量">
        <button type="button" className={btn(false)} data-bgm-op="off" onClick={() => setBgmOn(false)}>關音樂</button>
        <button type="button" className={btn(false)} data-bgm-op="on" onClick={() => setBgmOn(true)}>開音樂</button>
        {[0, 35, 50, 100].map((v) => <button key={v} type="button" className={btn(dbg.vol === v)} data-bgm-vol={v} onClick={() => setBgmVol(v)}>音量 {v}</button>)}
        <button type="button" className={btn(false)} data-bgm-op="reset" onClick={() => { setBgmOn(true); setBgmVol(BGM_DEFAULT_VOL); }}>回復預設</button>
      </section>
      <section className="flex flex-wrap gap-2 items-center" aria-label="網路狀況">
        <span>下載：</span>
        {[0, 5000].map((d) => <button key={d} type="button" className={btn(net.delayMs === d)} data-bgm-delay={d} onClick={() => setNet({ ...net, delayMs: d })}>{d ? "延遲 5 秒" : "不延遲"}</button>)}
        {(["none", "download", "decode"] as const).map((f) => <button key={f} type="button" className={btn(net.fail === f)} data-bgm-fail={f} onClick={() => setNet({ ...net, fail: f })}>{f === "none" ? "正常" : f === "download" ? "下載失敗" : "解碼失敗"}</button>)}
        <button type="button" className={btn(net.noCache)} data-bgm-nocache onClick={() => setNet({ ...net, noCache: !net.noCache })}>不用快取</button>
      </section>
      <table className="w-fit" data-bgm-status>
        <tbody>
          <tr><th className="text-left pr-6">按鈕要的曲子</th><td data-bgm-want>{scene ? NAME[scene] : "（不播）"}</td></tr>
          <tr><th className="text-left pr-6">正在播</th><td data-bgm-now>{dbg.scene ? NAME[dbg.scene] : "（沒有）"}</td></tr>
          <tr><th className="text-left pr-6">下載、解碼中</th><td data-bgm-pending>{dbg.pending ? NAME[dbg.pending] : "—"}</td></tr>
          <tr><th className="text-left pr-6">開關／音量</th><td>{dbg.on ? "開" : "關"}／{dbg.vol}</td></tr>
          <tr><th className="text-left pr-6">實際增益</th><td data-bgm-gain>{dbg.gain === null ? "—" : dbg.gain.toFixed(2)}</td></tr>
          <tr><th className="text-left pr-6">AudioContext</th><td data-bgm-ctx>{dbg.ctx}（{dbg.sampleRate || "—"} Hz）</td></tr>
          <tr><th className="text-left pr-6">開始播放次數</th><td data-bgm-starts>A {dbg.starts.lobby}・B {dbg.starts.game}・C {dbg.starts.final}・<b data-bgm-dcount>D {dbg.starts.end}</b></td></tr>
        </tbody>
      </table>
    </div>
  );
}
