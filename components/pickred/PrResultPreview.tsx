"use client";
// 撿紅點本局結算預覽（/pickred/preview/result）：假資料，不接 API。左下切換情境；「下一局」按得動（送出中 → 已同意）
import { useState } from "react";
import { buildDeck, canPair, settleHand, sumPoints, type Card } from "@/lib/pickred";
import { PrRoundResult } from "./PrResult";
import { useStage } from "./desk";
import { nextWait } from "./nextWait";
import "./pickred.css";

export const PR_RESULT_VIEWS = [["mine", "我按了"], ["others", "別人按了"], ["none", "沒人按"], ["many", "兩家吃很多"], ["last", "最後一局"]] as const;
export type PrResultView = (typeof PR_RESULT_VIEWS)[number][0];
const NAMES = ["小宜", "小美", "阿明", "阿國"], LONG = ["金牌小華大哥哥", "小美", "隔壁老王的兒子", "台北車站一姐啊"];

/** 整副牌配成 26 對，照 groups 分給四家（合計 26） */
function deal(groups: number[]): Card[][] {
  const left = buildDeck(), pairs: [Card, Card][] = [];
  while (left.length) { const a = left.shift()!; const i = left.findIndex((b) => canPair(a, b)); pairs.push([a, left.splice(i, 1)[0]]); }
  return groups.map((n) => pairs.splice(0, n).flat());
}
const ROUND = deal([10, 6, 5, 5]), MANY = deal([13, 11, 1, 1]);

export default function PrResultPreview({ initial }: { initial: PrResultView }) {
  const stage = useStage();
  const [view, setView] = useState(initial);
  const [pressed, setPressed] = useState<"" | "sending" | "ok">("");
  const captured = view === "many" ? MANY : ROUND, names = view === "many" ? LONG : NAMES;
  const r = settleHand(captured.map(sumPoints), null, { baseScore: 5, double130: true });
  const ready = [...(view === "none" ? [] : ["p1"]), ...(view === "mine" || view === "many" || pressed === "ok" ? ["p0"] : [])];
  return (
    <div className="pr-root">
      <PrRoundResult r={r} captured={captured} me={0} handNo={view === "last" ? 4 : 2} totals={[30, -45, 60, -45]} last={view === "last"} zoom={stage.s} names={names}
        wait={view === "last" ? undefined : nextWait(names.map((name, i) => ({ id: `p${i}`, name })), ready, "p0", pressed === "sending")}
        onNext={() => { if (view === "last") return; setPressed("sending"); setTimeout(() => setPressed("ok"), 700); }} />
      <div style={{ position: "fixed", left: 8, bottom: 8, zIndex: 60, display: "flex", gap: 4, opacity: .8 }}>
        {PR_RESULT_VIEWS.map(([id, label]) => (
          <button key={id} type="button" data-res-view={id} aria-pressed={view === id} onClick={() => { setView(id); setPressed(""); }}
            style={{ height: 22, padding: "0 5px", borderRadius: 6, fontSize: 10, background: view === id ? "#C9A96E" : "rgba(0,0,0,.6)", color: view === id ? "#1b1614" : "#fff" }}>{label}</button>
        ))}
      </div>
    </div>
  );
}
