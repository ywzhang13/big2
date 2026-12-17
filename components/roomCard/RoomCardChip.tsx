"use client";
// 右上角房卡張數（小宜〈房卡張數-重新設計〉方案 A，決策 250）：頭像左邊；「房」字金卡圖＋放大的數字，沒有字；
// 有卡金卡、0 張灰卡、負數紅卡寫「−12」；不能點。老闆、遊客（balance＝null）、還沒讀到：不顯示
import type { MyCards } from "./client";
import { fmtCards } from "./client";
import "./roomCard.css";

export default function RoomCardChip({ me }: { me: MyCards | null }) {
  if (!me || me.isOwner || me.balance === null) return null;
  const b = me.balance;
  const kind = b < 0 ? "neg" : b === 0 ? "zero" : "gold";
  return (
    <span className={`rc-chip${b < 0 ? " neg" : b === 0 ? " zero" : ""}`} data-rc-chip={b} aria-label={`房卡 ${b} 張`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- 132×168 小圖示，長期快取素材，不需要 next/image */}
      <img className="rc-ico" src={`/lobby/room-card-${kind}.v2.webp`} alt="" aria-hidden width={33} height={42} />
      <b>{fmtCards(b)}</b>
    </span>
  );
}
