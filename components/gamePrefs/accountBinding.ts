"use client";
// 共用設定跟著登入的人（審伯 2026-11-19 必修 2）：三款都用麻將那一份設定（lib/mahjong/prefs），登入 LINE 的讀寫帳號、訪客和沒登入用這台。
// 規則和麻將頁面一樣（app/mahjong/page.tsx）：還在確認登入時先用這台的；登入狀態一變就換主人；換帳號、登出不沿用上一個人的（prefs 自己保證）
import { useEffect } from "react";
import { bindPrefsAccount } from "@/lib/mahjong/prefs";

type Auth = { status: string; user: { id: string; isGuest?: boolean } | null };

/** 登入狀態 → 設定的主人：undefined＝還在確認（先不綁）；null＝這台；訪客照樣傳 isGuest（bindPrefsAccount 對訪客只用這台） */
export function prefsOwnerOf(auth: Auth): { id: string; isGuest: boolean } | null | undefined {
  if (auth.status === "checking") return undefined;
  return auth.status === "in" && auth.user ? { id: auth.user.id, isGuest: !!auth.user.isGuest } : null;
}

export function useGamePrefsAccount(auth: Auth): void {
  const owner = prefsOwnerOf(auth);
  const id = owner === undefined ? undefined : owner?.id ?? null, guest = !!owner?.isGuest;
  useEffect(() => {
    if (id === undefined) return;
    bindPrefsAccount(id ? { id, isGuest: guest } : null);
  }, [id, guest]);
}
