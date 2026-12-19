"use client";
// 總大廳右上角（小宜〈房卡 v1.2〉2-2）：房卡張數、頭像膠囊、設定 ⚙。點頭像開選單：房卡後台（只有老闆）、歷史紀錄、分隔線、登出。
// 關閉：再點頭像、點選單外面、Esc。沒登入（或還在確認）時右上角不放東西（設計沒有畫，照現況）
// 頭像＋選單抽成 AccountMenu（決策 309：四款遊戲大廳共用同一個），這裡外觀、行為不變
import { useRouter } from "next/navigation";
import { useMjAuth } from "@/hooks/useAuth";
import { GearIcon } from "@/components/ui/MjIcons";
import MjPrefsPanel from "@/components/mahjong/MjPrefsPanel";
import { openPrefs } from "@/lib/account/prefs";
import AccountMenu, { HISTORY_HREF } from "./AccountMenu";
import RoomCardChip from "./RoomCardChip";
import { useMyCards } from "./useMyCards";
import "./roomCard.css";

export { HISTORY_HREF };

export default function HomeAccount() {
  const auth = useMjAuth();
  const router = useRouter();
  const me = useMyCards(auth.status === "in" ? auth.user : null);
  if (auth.status !== "in" || !auth.user) return null;
  return (
    <div className="mjl rc-home-bar" data-rc-home-bar>
      <MjPrefsPanel />
      <RoomCardChip me={me} />
      <AccountMenu user={auth.user} me={me} go={(href) => router.push(href)} onSignOut={() => void auth.signOut()} />
      <button type="button" className="mjl-gear" aria-label="設定" onClick={() => openPrefs()}>
        <GearIcon size={18} />
      </button>
    </div>
  );
}
