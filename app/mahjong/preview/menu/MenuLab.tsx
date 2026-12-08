"use client";
// 麻將選單預覽頁本體（只在預覽站）：?desk=1 是桌機版（標題列裡的 ☰），沒帶是手機牌桌版。離開房間只跳提示
import { useSearchParams } from "next/navigation";
import MjTableMenu from "@/components/mahjong/MjTableMenu";

export default function MenuLab() {
  const desk = useSearchParams().get("desk") === "1";
  const leave = () => window.alert("預覽頁：離開房間");
  return desk ? (
    <div style={{ minHeight: "100dvh", background: "#0f2a1a", padding: 8 }} data-mj-menu-preview="desk">
      <div style={{ position: "relative" }}>
        <MjTableMenu desk roomCode="1234" roundLabel="東風東局" basePoints={100} fanPoints={20} onLeave={leave} />
      </div>
    </div>
  ) : (
    <div className="mjm-app" style={{ minHeight: "100dvh", position: "relative" }} data-mj-menu-preview="mobile">
      <MjTableMenu roomCode="1234" roundLabel="東風東局" basePoints={100} fanPoints={20} onLeave={leave} />
    </div>
  );
}
