"use client";
// 頭像膠囊＋選單（小宜〈房卡 v1.2〉2-2）：總大廳（HomeAccount）和四款遊戲大廳的帳號列（MjLobbyAuth 的 AuthBar，決策 309 登出收進頭像）共用。
// 點頭像開選單：房卡後台（只有老闆）、歷史紀錄、分隔線、登出。關閉：再點頭像、點選單外面、Esc。
// 換頁交給呼叫端（go）：總大廳用 router.push；遊戲大廳也在沒有 app router 的地方畫（測試 SSR），所以不在這裡用 useRouter
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/gameLobby/MjLobbyAuth";
import type { MjAuthUser } from "@/hooks/useAuth";
import type { MyCards } from "./client";
import "./roomCard.css";

/** 歷史紀錄：總大廳的跨遊戲紀錄頁（小宜 v1.2 第 3 節，房卡第二批） */
export const HISTORY_HREF = "/records";

export default function AccountMenu({ user, me, go, onSignOut, history = true }: {
  user: MjAuthUser;
  me: MyCards | null;
  go: (href: string) => void;
  onSignOut: () => void;
  /** 選單放不放「歷史紀錄」（遊客沒有跨遊戲紀錄，只放登出） */
  history?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
  }, [open]);
  const to = (href: string) => { setOpen(false); go(href); };
  return (
    <div className="rc-menu-anchor" ref={box}>
      <button type="button" className={`mjl-who${open ? " on" : ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-rc-avatar>
        <Avatar user={user} self />
        <span className="nm">{user.displayName}</span>
        {user.isGuest && <span className="mjl-guest-tag">遊客</span>}
        <span className="car" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="rc-menu" role="menu" data-rc-menu>
          {me?.isOwner && <button type="button" role="menuitem" className="gold" onClick={() => to("/admin/cards")} data-rc-menu-admin>房卡後台</button>}
          {history && <><button type="button" role="menuitem" onClick={() => to(HISTORY_HREF)} data-rc-menu-history>歷史紀錄</button><hr /></>}
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onSignOut(); }} data-rc-menu-signout>登出</button>
        </div>
      )}
    </div>
  );
}
