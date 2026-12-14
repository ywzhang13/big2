"use client";
// 視窗預覽本體（只在預覽站）：視窗都是正式的元件，資料是假的。帳號選單要登入才看得到，照 HomeAccount 的結構排一份
import { useEffect, useState } from "react";
import LobbyStage from "@/components/lobby/LobbyStage";
import GamePlate from "@/components/GamePlate";
import LeaveVote, { LeaveConfirm } from "@/components/gameLobby/LeaveVote";
import { GearIcon } from "@/components/mahjong/MjIcons";
import MjFx from "@/components/mahjong/MjFx";
import MjPrefsPanel from "@/components/mahjong/MjPrefsPanel";
import MjTableMenu from "@/components/mahjong/MjTableMenu";
import { Avatar } from "@/components/mahjong/MjLobbyAuth";
import BlockedDialog from "@/components/roomCard/BlockedDialog";
import RoomCardChip from "@/components/roomCard/RoomCardChip";
import SocialFxMenu from "@/components/social/SocialFxMenu";
import ThFeltMenu from "@/components/thirteen/ThFeltMenu";
import { useThLeave } from "@/components/thirteen/ThLeave";
import { ThFinalResult } from "@/components/thirteen/ThResult";
import { menuPlacement, plateKey } from "@/components/thirteen/ThSocial";
import { openPrefs } from "@/lib/mahjong/prefs";
import { ZIMO_FX_LIST, type MyZimoFx, type ZimoFxChoice } from "@/lib/mahjong/zimoFxClient";
import { isDesk } from "@/lib/social/anchors";
import { preloadFx } from "@/lib/mahjong/fx/engine";
import type { EffectEvent } from "@/lib/social/events";
import type { ThGameView } from "@/components/thirteen/useThirteenRoom";

const NAMES = ["老闆", "小美", "阿明", "阿德"];
const LINKS: [string, string][] = [
  ["麻將設定", "?view=prefs"],
  ["帳號選單", "?view=account"], ["帳號停用通知", "?view=blocked"],
  ["歷史紀錄、紀錄明細", "/records/preview?game=mahjong"],
  ["麻將：離開確認", "?view=mjask"], ["麻將：離開投票", "?view=mjvote"],
  ["十三支：選單裡的解散房間", "?view=thmenu"], ["十三支：別人發起解散", "?view=thvote"],
  ["十三支：解散後的總結算", "?view=thfinal"], ["十三支：觀戰看到的總結算", "?view=thwatch"],
  ["麻將：互動特效選單", "?view=mjfx"], ["十三支：互動特效選單", "?view=thfx"],
  ["大老二：解散投票", "/big2/preview/flow?view=vote"], ["房卡後台：收益", "/admin/cards/preview"],
];

/** 設定的「自摸特效」頁要問伺服器開通了哪幾種：預覽站沒有資料庫，這一支改回假資料（全部開通，選了只記在這一頁）。回傳還原 */
function fakeZimoFx(): () => void {
  const real = window.fetch;
  let selected: ZimoFxChoice = "golden";
  window.fetch = async (input, init) => {
    if (input !== "/api/mahjong/zimo-fx") return real(input, init);
    if (init?.method === "POST") selected = (JSON.parse(String(init.body)) as { fx: ZimoFxChoice }).fx;
    const data: MyZimoFx = { serverNow: 0, displayName: NAMES[0], isOwner: false, selected, available: { golden: null, ...Object.fromEntries(ZIMO_FX_LIST.map((f) => [f.code, null])) } };
    return Response.json(data);
  };
  return () => { window.fetch = real; };
}

function Account({ prefs }: { prefs: boolean }) {
  const [open, setOpen] = useState(!prefs);
  useEffect(() => {
    const restore = fakeZimoFx();
    if (prefs) openPrefs();
    return restore;
  }, [prefs]);
  return (
    <div className="mjl mjl-lobby lb-game flex-1 bg-[#0f2a1a]">
      <LobbyStage game="mahjong" />
      <div className="mjl rc-home-bar">
        <MjPrefsPanel />
        <RoomCardChip me={{ balance: 12, isOwner: false, suspended: false, suspendedAt: null }} />
        <div className="rc-menu-anchor">
          <button type="button" className={`mjl-who${open ? " on" : ""}`} onClick={() => setOpen((o) => !o)}><Avatar user={{ id: "preview", displayName: NAMES[0], pictureUrl: null, isGuest: false }} self /><span className="nm">{NAMES[0]}</span><span className="car" aria-hidden>▾</span></button>
          {open && <div className="rc-menu" role="menu" data-rc-menu>
            <button type="button" role="menuitem" className="gold">房卡後台</button>
            <button type="button" role="menuitem">歷史紀錄</button>
            <hr />
            <button type="button" role="menuitem">登出</button>
          </div>}
        </div>
        <button type="button" className="mjl-gear" aria-label="設定" onClick={() => openPrefs()}><GearIcon size={18} /></button>
      </div>
    </div>
  );
}

function Mahjong({ start }: { start: "ask" | "vote" }) {
  const [open, setOpen] = useState<"ask" | "vote" | null>(start);
  return (
    <div className="mjm-app" style={{ minHeight: "100dvh", position: "relative" }}>
      <MjTableMenu roomCode="1234" roundLabel="東風東局" basePoints={100} fanPoints={20} onLeave={() => setOpen(start)} />
      {open === "ask" && <LeaveConfirm title="離開房間？" note="要其他玩家同意才能離開" go="請求離開" onCancel={() => setOpen(null)} onConfirm={() => setOpen(null)} />}
      {open === "vote" && <LeaveVote myId="p0" mySeat={0} ask="想離開" note="同意的話遊戲會結束回大廳" onCheck={async () => {}} onVote={async () => { setOpen(null); return { ok: true }; }}
        vote={{ requesterSeat: 1, requesterName: NAMES[1], approvedIds: [], deniedIds: [], needed: 3, approvedCount: 1, deniedCount: 0, idleSeats: [], idleAfterSec: 180 }} />}
    </div>
  );
}

const PLAYERS = NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat }));
const PLATE_AT: React.CSSProperties[] = [
  { left: "calc(50% - 44px)", bottom: 28 }, { right: "max(16px, calc(env(safe-area-inset-right) + 8px))", top: "calc(50% - 22px)" },
  { left: "calc(50% - 44px)", top: 16 }, { left: "max(16px, calc(env(safe-area-inset-left) + 8px))", top: "calc(50% - 22px)" },
];
/** 點名牌丟特效：選單是麻將（MjFx）、十三支（SocialFxMenu）正式的元件；送出改回假的成功，特效照播 */
function FxMenus({ game }: { game: "mj" | "th" }) {
  const [desk, setDesk] = useState<boolean | null>(null);
  useEffect(() => {
    const real = window.fetch;
    let n = 0;
    window.fetch = async (input, init) => {
      if (input !== "/api/mahjong/effect" && input !== "/api/thirteen/effect") return real(input, init);
      const { effect, to } = JSON.parse(String(init?.body)) as { effect: string; to: string };
      const toSeat = Number(to.slice(1)), e: EffectEvent = { id: `pv${++n}`, effect, from: "p0", fromName: NAMES[0], fromSeat: 0, to, toName: NAMES[toSeat], toSeat, ts: 0 };
      return Response.json({ effect: e, cooldownMs: 2000 });
    };
    setDesk(isDesk(window.innerWidth, window.innerHeight));
    return () => { window.fetch = real; };
  }, []);
  return (
    <div className="th-bg" data-mj-shake>
      <div className="th-felt" />
      <div data-mj-table className="absolute inset-x-[22%] top-[24%] bottom-[24%]" />
      {NAMES.map((name, seat) => <GamePlate key={seat} seat={plateKey(seat, 0)} fxSeat={game === "mj" ? seat : undefined} name={name} score={[120, -40, 0, -80][seat]} me={seat === 0} style={PLATE_AT[seat]} />)}
      {desk !== null && (game === "mj"
        ? <MjFx players={PLAYERS} mySeat={0} suspended={false} desk={desk} hand="1" roomId="preview" />
        : <SocialFxMenu players={PLAYERS} mySeat={0} enabled desk={desk} hand="1" roomId="preview" effectUrl="/api/thirteen/effect"
            keyOf={thKey} placement={thPlace} preload={preloadFx} />)}
    </div>
  );
}
const thKey = (seat: number) => plateKey(seat, 0);
const thPlace = (seat: number) => menuPlacement(thKey(seat));

const Final = ({ watching }: { watching?: boolean }) => (
  <div className="th-bg">
    <div className="th-felt" />
    <ThFinalResult watching={watching} mySeat={0} hands={3} baseScore={30} onLobby={() => history.back()}
      players={NAMES.map((playerName, seat) => ({ seat, playerName, totalScore: [420, -90, 150, -480][seat] }))}
      stats={[{ guns: 2, gunned: 0, homeRuns: 1, homeRunned: 0, total: 420 }, { guns: 0, gunned: 1, homeRuns: 0, homeRunned: 1, total: -90 }, { guns: 1, gunned: 1, homeRuns: 0, homeRunned: 1, total: 150 }, { guns: 0, gunned: 2, homeRuns: 0, homeRunned: 1, total: -480 }]} />
  </div>
);

/** 十三支投票：自己發起就停在等待，別人發起時同意＝解散（進總結算）、不同意＝繼續打 */
function Thirteen({ asked }: { asked: boolean }) {
  const [by, setBy] = useState<string | null>(asked ? "p1" : null);
  const [over, setOver] = useState(false);
  const view: ThGameView = {
    status: "playing", code: "1234", sv: 0, phase: "arranging", handNo: 4, settings: { arrangeSec: 60, totalHands: 8 }, serverNow: 0, arrangeDeadline: null,
    players: NAMES.map((name, seat) => ({ id: `p${seat}`, name, seat, submitted: false })), me: null, reveal: null,
    leaveRequest: by ? { requesterId: by, approvedBy: by === "p0" ? [] : ["p2"], needed: 3, approvedCount: by === "p0" ? 0 : 1, idleSeats: [] } : null,
  };
  const leave = useThLeave(view, "p0", {
    requestLeave: async () => { setBy("p0"); return { ok: true }; },
    voteLeave: async (yes) => { if (yes) setOver(true); else setBy(null); return { ok: true }; }, refetch: () => {},
  });
  if (over) return <Final />;
  return <div className="th-bg"><div className="th-felt" /><ThFeltMenu items={leave.menuItems} />{leave.node}</div>;
}

export default function WindowsLab({ view }: { view: string }) {
  const [shut, setShut] = useState(false);
  if (view === "account" || view === "prefs") return <Account prefs={view === "prefs"} />;
  if (view === "blocked") return <div className="th-bg"><div className="th-felt" /><BlockedDialog blocked={shut ? null : { kind: "suspended", at: Date.parse("2026-12-14T11:00:00+08:00") }} onClose={() => setShut(true)} /></div>;
  if (view === "mjask" || view === "mjvote") return <Mahjong start={view === "mjask" ? "ask" : "vote"} />;
  if (view === "thmenu" || view === "thvote") return <Thirteen asked={view === "thvote"} />;
  if (view === "mjfx" || view === "thfx") return <FxMenus game={view === "mjfx" ? "mj" : "th"} />;
  if (view === "thfinal" || view === "thwatch") return <Final watching={view === "thwatch"} />;
  return (
    <main className="fixed inset-0 overflow-y-auto py-6 px-[max(20px,env(safe-area-inset-left),env(safe-area-inset-right))] bg-[#150B06]">
      <ul className="mx-auto max-w-[720px] grid gap-3 sm:grid-cols-2" data-windows-links>
        {LINKS.map(([t, href]) => <li key={href}><a href={href} className="flex items-center min-h-12 px-4 btn-line">{t}</a></li>)}
      </ul>
    </main>
  );
}
