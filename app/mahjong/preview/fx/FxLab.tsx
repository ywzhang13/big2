"use client";
// 互動特效測試頁本體（只在預覽站）：假的四家名牌（data-fx-seat 0 自己在下、1 右、2 對家、3 左），直接叫播放引擎，和牌桌上播的是同一支程式
import { useEffect, useRef, useState } from "react";
import { FX_LABEL, abortFx, enqueueFx, fxLog, isFxReady, preloadFx, preloadPreviewCashV0, setFxLayer, setPreviewCashV0, setPreviewEggV0, unlockAudio, type FxKind } from "@/lib/mahjong/fx/engine";
import { FX_ICON } from "@/lib/social/fx";

export type LabView = "sender" | "bystander" | "victim";
/** 砸錢、丟雞蛋的版本：old＝正式站目前版（0b0fb65）、new＝修改版（正式遊戲用的）。定案後連同引擎的 setPreviewCashV0／setPreviewEggV0 一起刪 */
export type LabVer = "old" | "new";
const VER_LABEL: Record<LabVer, string> = { old: "砸錢／雞蛋：目前版（正式站）", new: "砸錢／雞蛋：修改版" };
const KINDS: FxKind[] = ["love", "cash", "egg"];
const VIEW_LABEL: Record<LabView, string> = { sender: "我丟別人（發送者）", bystander: "別人丟別人（旁觀）", victim: "別人丟我（被丟的人）" };
// 誰丟誰：自己固定是 0（下方）
const PAIR: Record<LabView, { from: number; to: number }> = { sender: { from: 0, to: 2 }, bystander: { from: 1, to: 3 }, victim: { from: 2, to: 0 } };
const PLATES: { seat: number; name: string; style: React.CSSProperties }[] = [
  { seat: 0, name: "我（自己）", style: { left: "50%", bottom: "9%", transform: "translateX(-50%)" } },
  { seat: 1, name: "右家 阿明", style: { right: "4%", top: "46%", transform: "translateY(-50%)" } },
  { seat: 2, name: "對家 小美", style: { left: "50%", top: "max(22%, 124px)", transform: "translateX(-50%)" } }, // 手機橫向不要被上面的按鈕蓋住
  { seat: 3, name: "左家 大雄", style: { left: "4%", top: "46%", transform: "translateY(-50%)" } },
];

export default function FxLab({ initial }: { initial: { fx: FxKind | null; view: LabView; ui: boolean; v: LabVer } }) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<LabView>(initial.view);
  const [ver, setVer] = useState<LabVer>(initial.v);
  const [ready, setReady] = useState(false);
  const [log, setLog] = useState("");
  const play = (kind: FxKind, v = view, cv = ver) => {
    unlockAudio();
    setPreviewCashV0(cv === "old");
    setPreviewEggV0(cv === "old");
    const ok = enqueueFx({ kind, ...PAIR[v], mySeat: 0, crack: true, muted: false });
    if (!ok) setLog(`沒播：${fxLog.at(-1)?.dropped ?? "?"}`);
  };
  useEffect(() => {
    setFxLayer(layerRef.current);
    let alive = true;
    void preloadFx().then(() => preloadPreviewCashV0()).then(() => {
      if (!alive) return;
      setReady(isFxReady());
      if (initial.fx) play(initial.fx, initial.view, initial.v);
    });
    // 每 0.5 秒看最後一則的紀錄（播多久、動畫數、聲音數），驗收用
    const t = setInterval(() => {
      const r = fxLog.at(-1);
      if (r) setLog(`${FX_LABEL[r.kind]}・${r.view}：${r.dropped ? `沒播 ${r.dropped}` : `${r.ms}ms、動畫 ${r.done}/${r.anims}、圖 ${r.imgs}、聲音 ${r.sounds}${r.aborted ? "、中止" : ""}`}`);
    }, 500);
    return () => { alive = false; clearInterval(t); abortFx(); setFxLayer(null); setPreviewCashV0(false); setPreviewEggV0(false); };
    // 只在打開時跑一次（initial 不會變）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 切換視角、版本時網址跟著改（複製網址就是同一個設定，方便開兩個分頁並排比）
  useEffect(() => {
    const u = new URL(location.href);
    u.searchParams.set("view", view);
    u.searchParams.set("v", ver);
    history.replaceState(null, "", u);
  }, [view, ver]);
  return (
    <main data-mj-shake style={{ position: "fixed", inset: 0, background: "radial-gradient(ellipse at center,#1f6b4a,#0b3324 75%)", color: "#fff", overflow: "hidden", fontFamily: "system-ui,sans-serif" }}>
      {PLATES.map((p) => (
        <div key={p.seat} data-fx-seat={p.seat} style={{ position: "absolute", ...p.style, padding: "8px 14px", borderRadius: 10, background: "rgba(0,0,0,.55)", border: "1px solid rgba(255,255,255,.25)", fontSize: 14, whiteSpace: "nowrap" }}>
          {p.name}
        </div>
      ))}
      {initial.ui && (
        <div style={{ position: "absolute", left: 0, right: 0, top: 8, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, zIndex: 1000, padding: "0 8px" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
            {(Object.keys(VIEW_LABEL) as LabView[]).map((v) => (
              <button key={v} data-view={v} onClick={() => setView(v)} style={{ padding: "6px 10px", borderRadius: 8, fontSize: 13, border: "1px solid #fff6", background: v === view ? "#f6d365" : "rgba(0,0,0,.4)", color: v === view ? "#222" : "#fff" }}>
                {VIEW_LABEL[v]}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {(Object.keys(VER_LABEL) as LabVer[]).map((v) => (
              <button key={v} data-ver={v} onClick={() => setVer(v)} style={{ padding: "4px 10px", borderRadius: 8, fontSize: 13, border: "1px solid #fff6", background: v === ver ? (v === "old" ? "#9ca3af" : "#34d399") : "rgba(0,0,0,.4)", color: v === ver ? "#111" : "#fff" }}>
                {VER_LABEL[v]}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {KINDS.map((k) => (
              <button key={k} data-fx={k} disabled={!ready} onClick={() => play(k)} style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 10, fontSize: 15, border: "1px solid #fff6", background: "rgba(0,0,0,.45)", color: "#fff", opacity: ready ? 1 : 0.5 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={FX_ICON[k]} alt="" style={{ width: 28, height: 28, objectFit: "contain" }} />
                {FX_LABEL[k]}
              </button>
            ))}
          </div>
          <div data-fx-log style={{ fontSize: 12, opacity: 0.8, minHeight: 16 }}>{ready ? log || "點上面的按鈕播放（第一次點會開啟聲音）" : "素材載入中…"}</div>
        </div>
      )}
      <div ref={layerRef} className="mjfx-layer" data-fx-layer />
    </main>
  );
}
