"use client";
// 畫面上方的短提示（四款共用；小宜〈四款遊戲樣式統一方案〉第 2 節）：一種形狀、兩種語氣（一般＝深棕底、錯誤＝紅底）。什麼時候出現、什麼時候收掉由各畫面決定。
// position: fixed：不能放在有 transform 的牌桌舞台裡面，不然會跟著舞台縮放、位置跑掉
import type { HTMLAttributes } from "react";
import "./gameToast.css";

type Props = HTMLAttributes<HTMLDivElement> & { tone?: "info" | "error" } & Record<`data-${string}`, string | number | boolean | undefined>;

export default function GameToast({ tone = "info", ...rest }: Props) {
  return <div className={`game-toast${tone === "error" ? " is-err" : ""}${rest.onClick ? " is-tap" : ""}`} {...rest} />;
}
