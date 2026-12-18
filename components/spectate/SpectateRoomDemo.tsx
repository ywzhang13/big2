"use client";
// 觀戰房間畫面的假資料頁（F1 驗收用，不接 API）：?game=pickred|thirteen|big2|mahjong、?n=0|3|10 觀戰人數、?mode=wait|play、?long=1 八個字的名字、?photo=1 觀戰者頭像輪流給 正方形／橫圖／直圖／載不到／沒照片（網址 /__av/*，由量測腳本攔下來回圖）
import { useState } from "react";
import type { LobbyGame } from "@/components/gameLobby/GameLobby";
import SpectateRoom, { type Watcher } from "./SpectateRoom";
import type { SpectateTarget } from "@/lib/spectate/client";

const SHORT = ["電腦乙", "電腦丙", "今晚打老虎", "老闆"];
const LONG = ["今晚打老虎不睡覺", "雀神大叔又來了喔", "阿嬤說不要再打了", "八個字的名字測試"];
const WATCHERS = ["小美", "陳董", "Kevin", "阿嬤", "林老闆愛看牌牌", "Vivian", "大頭", "阿瑋", "雀神大叔又來了喔", "老闆"];

const PHOTOS = ["/__av/sq.png", "/__av/wide.png", "/__av/tall.png", "/__av/broken.png", null];

export default function SpectateRoomDemo({ game, n, playing, long, photo }: { game: LobbyGame; n: number; playing: boolean; long: boolean; photo: boolean }) {
  const [t0] = useState(() => Date.now());
  const names = long ? LONG : SHORT;
  const seatCount = playing ? 4 : 3;
  const [players, setPlayers] = useState<SpectateTarget[]>(() => names.slice(0, seatCount).map((name, seat) => {
    const base = { playerId: `p${seat}`, name, avatarUrl: null, seat, viewerCount: 0, expiresAt: null, cooldownUntil: null, canRequest: true };
    if (!playing) return { ...base, status: "available" as const };
    if (seat === 0) return { ...base, status: "pending" as const, expiresAt: t0 + 23_000, canRequest: false };
    if (seat === 1) return { ...base, status: "approved" as const, canRequest: false };
    if (seat === 2) return { ...base, status: "rejected" as const, cooldownUntil: t0 + 12_000, canRequest: false };
    return { ...base, status: "available" as const };
  }));
  const [msg, setMsg] = useState("");
  const watchers: Watcher[] = WATCHERS.slice(0, n).map((name, i) => ({ id: `w${i}`, name, avatarUrl: photo ? PHOTOS[i % PHOTOS.length] : null }));
  return (
    <>
      <SpectateRoom game={game} code="8094" summary={["2 輪・8 局", "底分 10", "130 分加倍 關"]} players={players} hostId="p0"
        playing={playing ? "開打中 第 3/8 局" : null} watchers={watchers}
        onApply={(t) => setPlayers((ps) => ps.map((p) => p.seat === t.seat ? { ...p, status: "pending", expiresAt: Date.now() + 30_000, canRequest: false } : p))}
        onWatch={(seat) => setMsg(`進入觀戰：座位 ${seat}`)} onLeave={() => setMsg("離開觀戰")} />
      {msg && <output data-demo-msg style={{ position: "fixed", left: 8, bottom: 8, zIndex: 99, color: "#fff", font: "12px sans-serif" }}>{msg}</output>}
    </>
  );
}
