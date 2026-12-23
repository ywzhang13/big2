"use client";
// 三款共用的開房、加入、取名、等人（小宜〈共用開房流程 v1.1〉2026-11-19）。
//   各遊戲自己放：品牌區（brand）、右上角帳號列（top）、送 API；這裡不引用登入程式
//   畫面只放標題、欄位、按鈕，不放說明字（老闆）
//   2026-12-02 換成中式賭坊風格（小宜〈賭坊風格四畫面〉）：傳 game 就用那款大廳的背景＋招牌（LobbyStage），內容包進一塊深木色金框面板（.gl-pn）
import { useEffect, useRef, useState, type ReactNode } from "react";
import LobbyStage from "@/components/lobby/LobbyStage";
import GameToast from "./GameToast";
import { cutName, validName } from "./name";
import "./gameLobby.css";

export type LobbyGame = "big2" | "mahjong" | "thirteen" | "pickred";
/** 背景：從哪款大廳進來就用那款的背景和招牌（遮罩用表單頁的 task）；沒給就沒有背景 */
const Stage = ({ game }: { game?: LobbyGame }) => (game ? <LobbyStage game={game} shade="task" /> : null);

// ---------------------------------------------------------------------------- 暱稱欄
export function NameField({ value, fromLine, onChange, onEnter }: {
  value: string;
  /** LINE 帶入、還沒改過：欄位右邊顯示「● LINE 名稱」 */
  fromLine: boolean;
  onChange: (v: string) => void;
  onEnter?: () => void;
}) {
  const composing = useRef(false);
  return (
    <div className={`gl-field gl-name${fromLine ? " is-line" : ""}`}>
      <input className="gl-in" data-gl-name placeholder="暱稱" aria-label="暱稱" value={value} autoComplete="off"
        // 輸入時就擋住第 9 個字；注音、拼音組字中先不切，組完再切（不然組字會被打斷）
        onChange={(e) => onChange(composing.current ? e.target.value : cutName(e.target.value))}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; onChange(cutName(e.currentTarget.value)); }}
        onFocus={(e) => { const el = e.currentTarget; setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 300); }} // 手機叫出鍵盤：捲到畫面中間（同麻將）
        onKeyDown={(e) => { if (e.key === "Enter" && !composing.current) onEnter?.(); }} />
      {fromLine && <span className="gl-line" data-gl-line><i />LINE</span>}
    </div>
  );
}

/** 暱稱欄的狀態：預設值由遊戲給（game_name → LINE 名稱前 8 個字 → 空白）；一改字「● LINE 名稱」就消失 */
export function useNameInput(initial: { name: string; fromLine: boolean }) {
  const [name, setName] = useState(initial.name);
  const [fromLine, setFromLine] = useState(initial.fromLine);
  return { name, fromLine, valid: validName(name), onChange: (v: string) => { setName(v); setFromLine(false); } };
}

// ---------------------------------------------------------------------------- 開房
export type LobbySection =
  | { kind: "single"; key: string; title: string; cols: number; options: number[]; unit?: string; value: number; labels?: Record<number, string> } // labels：按鈕字（撿紅點 130 加倍開／關）；不給＝數字＋單位
  | { kind: "custom"; key: string; title: string; cols: number; options: number[]; unit?: string; value: number; min: number; max: number }
  | { kind: "stepper"; key: string; title: string; min: number; max: number; step: number; unit: string; value: number; normalize?: (n: number) => number };

/** 玩法開關（麻將決策 334：骰規、美國麻將、嚦咕嚦咕）：右欄「公開／私人」下面一列，每顆各自開關；on＝預設 */
export type LobbyToggle = { key: string; label: string; on: boolean };

/** 自訂的數字：只收範圍內的整數，其他（空白、小數、文字）回 null */
export function parseCustom(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

type SectionState = { value: number; custom: boolean; text: string };
/** 每張卡現在的值：自訂不合法回 null（建立房間不能按） */
export function sectionValue(s: LobbySection, st: SectionState): number | null {
  if (s.kind === "custom" && st.custom) return parseCustom(st.text, s.min, s.max);
  if (s.kind === "stepper") return st.text === "" ? null : clamp((s.normalize ?? ((n) => n))(Number(st.text) || s.min), s.min, s.max);
  return st.value;
}

function SectionCard({ s, st, set }: { s: LobbySection; st: SectionState; set: (p: Partial<SectionState>) => void }) {
  if (s.kind === "stepper") {
    const v = sectionValue(s, st) ?? s.value;
    const fix = (n: number) => String(clamp((s.normalize ?? ((x) => x))(n), s.min, s.max));
    return (
      <div className="gl-card" data-gl-card={s.key}>
        <h4>{s.title}</h4>
        <div className="gl-step">
          <button type="button" className="gl-opt" data-gl-minus={s.key} aria-label={`減 ${s.step} ${s.unit}`} disabled={v <= s.min} onClick={() => set({ text: fix(v - s.step) })}>−</button>
          <label className="gl-opt gl-val">
            <input data-gl-step={s.key} inputMode="numeric" aria-label={s.title} value={st.text}
              onChange={(e) => set({ text: e.target.value.replace(/\D/g, "").slice(0, String(s.max).length) })}
              onBlur={() => set({ text: fix(Number(st.text) || s.min) })} />
            <span>{s.unit}</span>
          </label>
          <button type="button" className="gl-opt" data-gl-plus={s.key} aria-label={`加 ${s.step} ${s.unit}`} disabled={v >= s.max} onClick={() => set({ text: fix(v + s.step) })}>＋</button>
        </div>
      </div>
    );
  }
  const custom = s.kind === "custom" && st.custom;
  return (
    <div className="gl-card" data-gl-card={s.key}>
      <h4>{s.title}</h4>
      <div className="gl-opts" style={{ gridTemplateColumns: `repeat(${s.cols}, 1fr)` }}>
        {s.options.map((o) => (
          <button type="button" key={o} className={`gl-opt${!custom && st.value === o ? " on" : ""}`} data-gl-opt={`${s.key}:${o}`} aria-pressed={!custom && st.value === o}
            onClick={() => set({ value: o, custom: false })}>{(s.kind === "single" && s.labels?.[o]) || `${o}${s.unit ?? ""}`}</button>
        ))}
        {s.kind === "custom" && (custom ? (
          <input className={`gl-opt on${sectionValue(s, st) === null ? " bad" : ""}`} data-gl-custom={s.key} inputMode="numeric" aria-label={`自訂${s.title}`} autoFocus value={st.text}
            onChange={(e) => set({ text: e.target.value.slice(0, 8) })} /> // 照原樣交給 parseCustom 判斷（不偷刪字元：12.5 不會變成 125）
        ) : (
          <button type="button" className="gl-opt" data-gl-custom-on={s.key} onClick={() => set({ custom: true })}>自訂</button>
        ))}
      </div>
    </div>
  );
}

export function CreateRoomShell({ game, brand, top, className = "", sections, toggles, initialName, busy, error, onCreate, onBack, attrs, notice }: {
  game?: LobbyGame;
  brand: ReactNode;
  top?: ReactNode;
  className?: string;
  sections: LobbySection[];
  /** 玩法開關（右欄「公開／私人」下面）；不給＝沒有這一列 */
  toggles?: LobbyToggle[];
  initialName: { name: string; fromLine: boolean };
  busy: boolean;
  error: string;
  /** 「代號 → 值」、送出的名字（去掉前後空白）、公開房（列在首頁和大廳；私人＝只能輸入房號進）、玩法開關「代號 → 開／關」，遊戲自己送 API */
  onCreate: (values: Record<string, number>, name: string, isPublic: boolean, flags: Record<string, boolean>) => void;
  onBack: () => void;
  attrs?: Record<string, string>;
  /** 「建立房間」正上方的一行提示（撿紅點「限時免費開房」）；不給＝沒有這一行 */
  notice?: ReactNode;
}) {
  const nm = useNameInput(initialName);
  const [pub, setPub] = useState(true); // 決策 266／279：預設公開
  const [st, setSt] = useState<Record<string, SectionState>>(() => Object.fromEntries(sections.map((s) => [s.key, { value: s.value, custom: false, text: String(s.value) }])));
  const [flags, setFlags] = useState<Record<string, boolean>>(() => Object.fromEntries((toggles ?? []).map((t) => [t.key, t.on])));
  const values = Object.fromEntries(sections.map((s) => [s.key, sectionValue(s, st[s.key])]));
  const ok = !!nm.valid && Object.values(values).every((v) => v !== null);
  const go = () => { if (ok && !busy) onCreate(values as Record<string, number>, nm.valid!, pub, flags); };
  const has = sections.length > 0;
  return (
    <div className={`gl${has ? " has-set" : ""}${game ? " gl-st" : ""} ${className}`} data-gl="create" {...attrs}>
      <Stage game={game} />
      {top}
      <div className="gl-brand">{brand}</div>
      <div className="gl-pn" data-gl-pn>
        {has && <div className="gl-set">{sections.map((s) => <SectionCard key={s.key} s={s} st={st[s.key]} set={(p) => setSt((cur) => ({ ...cur, [s.key]: { ...cur[s.key], ...p } }))} />)}</div>}
        {has && <i className="gl-vr" aria-hidden />}
        <div className="gl-col">
          <NameField value={nm.name} fromLine={nm.fromLine} onChange={nm.onChange} onEnter={go} />
          <div className="gl-opts gl-pub" role="group" aria-label="房間公開設定">
            {([[true, "公開"], [false, "私人"]] as const).map(([v, t]) => (
              <button type="button" key={t} className={`gl-opt${pub === v ? " on" : ""}`} data-gl-pub={v ? "public" : "private"} aria-pressed={pub === v} onClick={() => setPub(v)}>{t}</button>
            ))}
          </div>
          {toggles && toggles.length > 0 && (
            <div className="gl-opts dz-toggles" role="group" aria-label="玩法">
              {toggles.map((t) => (
                <button type="button" key={t.key} className={`gl-opt${flags[t.key] ? " on" : ""}`} data-gl-tgl={t.key} aria-pressed={flags[t.key]}
                  onClick={() => setFlags((cur) => ({ ...cur, [t.key]: !cur[t.key] }))}>{t.label}</button>
              ))}
            </div>
          )}
          {notice && <div className="gl-notice" data-gl-notice>{notice}</div>}
          <button type="button" className="gl-btn gl-go" data-gl-go="create" disabled={!ok || busy} onClick={go}>{busy ? "建立中…" : "建立房間"}</button>
          {error && <p className="gl-err" role="alert">{error}</p>}
          <button type="button" className="gl-back" onClick={onBack}>返回</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- 加入、邀請連結取名
export function JoinByCode({ game, brand, top, className = "", initialName, busy, error, onJoin, onBack }: {
  game?: LobbyGame;
  brand: ReactNode;
  top?: ReactNode;
  className?: string;
  initialName: { name: string; fromLine: boolean };
  busy: boolean;
  error: string;
  onJoin: (code: string, name: string) => void;
  onBack: () => void;
}) {
  const nm = useNameInput(initialName);
  const [code, setCode] = useState("");
  const ok = /^\d{4}$/.test(code) && !!nm.valid;
  const go = () => { if (ok && !busy) onJoin(code, nm.valid!); };
  return (
    <div className={`gl${game ? " gl-st" : ""} ${className}`} data-gl="join">
      <Stage game={game} />
      {top}
      <div className="gl-brand">{brand}</div>
      <div className="gl-pn" data-gl-pn>
      <div className="gl-col">
        <input className="gl-in code" data-gl-code inputMode="numeric" maxLength={4} placeholder="房號" aria-label="房號" value={code} autoComplete="off"
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))} onKeyDown={(e) => { if (e.key === "Enter") go(); }} />
        <NameField value={nm.name} fromLine={nm.fromLine} onChange={nm.onChange} onEnter={go} />
        <button type="button" className="gl-btn gl-go" data-gl-go="join" disabled={!ok || busy} onClick={go}>{busy ? "加入中…" : "加入"}</button>
        {error && <p className="gl-err" role="alert">{error}</p>}
        <button type="button" className="gl-back" onClick={onBack}>返回</button>
      </div>
      </div>
    </div>
  );
}

/** 點邀請連結進來、這台還沒存過名字（第一次）才出現；有名字就直接入座，不經過這頁 */
export function InviteNamePrompt({ game, brand, top, className = "", code, initialName, busy, error, onJoin, onBack }: {
  game?: LobbyGame;
  brand: ReactNode;
  top?: ReactNode;
  className?: string;
  code: string;
  initialName: { name: string; fromLine: boolean };
  busy: boolean;
  error: string;
  onJoin: (name: string) => void;
  onBack?: () => void;
}) {
  const nm = useNameInput(initialName);
  const go = () => { if (nm.valid && !busy) onJoin(nm.valid); };
  return (
    <div className={`gl${game ? " gl-st" : ""} ${className}`} data-gl="invite">
      <Stage game={game} />
      {top}
      <div className="gl-brand">{brand}</div>
      <div className="gl-pn" data-gl-pn>
      <div className="gl-col">
        <h2 className="gl-ttl">加入房間<b>{code}</b></h2>
        <NameField value={nm.name} fromLine={nm.fromLine} onChange={nm.onChange} onEnter={go} />
        <button type="button" className="gl-btn gl-go" data-gl-go="invite" disabled={!nm.valid || busy} onClick={go}>{busy ? "加入中…" : "加入"}</button>
        {error && <p className="gl-err" role="alert">{error}</p>}
        {error && onBack && <button type="button" className="gl-back" onClick={onBack}>返回</button>}
      </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- 等人
/** id＝這個人的 playerId：踢人認人用（名字會重複、座位會換人） */
export type WaitingSeat = { id: string; seat: number; name: string; avatarUrl?: string | null; me: boolean; host: boolean };
type Act = () => Promise<{ ok: boolean; message?: string }>;

/** 座位一列；kick：房主看別人那一列時給（右邊「踢出」，跟「房主」標籤同一個位置） */
function SeatRow({ p, kick }: { p: WaitingSeat | undefined; kick?: () => void }) {
  if (!p) return <div className="gl-seat empty" data-gl-seat="" />;
  return (
    <div className={`gl-seat${p.me ? " me" : ""}`} data-gl-seat={p.seat}>
      <span className="av">{Array.from(p.name)[0] ?? ""}{p.avatarUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- LINE 頭像是外部網址
        <img src={p.avatarUrl} alt="" draggable={false} referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} />
      )}</span>
      <span className="nm">{p.name}</span>
      {p.host ? <span className="gl-tag host">房主</span>
        : kick && <button type="button" className="gl-kick" data-gl-kick={p.seat} onClick={kick}>踢出</button>}
    </div>
  );
}

/** 房主踢人的確認框（小宜〈賭坊風格四畫面〉8-4）：打開時焦點在「取消」（按 Enter 不會誤踢）；點遮罩、Esc＝取消；失敗在按鈕上面顯示、不關 */
export function KickConfirm({ name, onCancel, onKick }: { name: string; onCancel: () => void; onKick: Act }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cancelFn = useRef(onCancel);
  useEffect(() => { cancelFn.current = onCancel; });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    cancelRef.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") cancelFn.current(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  const go = async () => {
    setBusy(true); setMsg("");
    try { const r = await onKick(); if (r.ok) onCancel(); else setMsg(r.message ?? "踢出失敗"); } catch { setMsg("踢出失敗"); } finally { setBusy(false); }
  };
  return (
    <div className="gl-dmask" onClick={onCancel} data-gl-kick-confirm>
      <div className="gl-dlg" role="alertdialog" aria-modal="true" aria-labelledby="gl-kick-t" onClick={(e) => e.stopPropagation()}>
        <b id="gl-kick-t">踢出玩家</b>
        <p>要把 <em>{name}</em> 請出房間嗎？</p>
        {msg && <p className="gl-err" role="alert">{msg}</p>}
        <div className="gl-dlg-act">
          <button ref={cancelRef} type="button" className="gl-btn line" onClick={onCancel} data-gl-kick-cancel>取消</button>
          <button type="button" className="gl-btn danger" disabled={busy} onClick={() => void go()} data-gl-kick-ok>{busy ? "踢出中…" : "踢出"}</button>
        </div>
      </div>
    </div>
  );
}

export function WaitingRoom({ game, className = "", code, inviteUrl, summary, seats, isHost, full = false, watch, onStart, onLeave, onKick }: {
  game?: LobbyGame;
  className?: string;
  code: string;
  inviteUrl: string;
  /** 設定摘要（十三支「8局」「理牌 45 秒」「底分 100」；沒有就不出現這一排） */
  summary: string[];
  /** 座位 0～3 上的人（空位不給） */
  seats: WaitingSeat[];
  isHost: boolean;
  /** 進來時房間已滿、自己不在裡面 */
  full?: boolean;
  /** 觀戰區（決策 287 F4，components/spectate/WaitingSpectate 的 ViewersZone）：給了就放在摘要下面，版面照觀戰者畫面（.gl-spx） */
  watch?: ReactNode;
  onStart: Act;
  onLeave: Act;
  /** 房主踢人（給了才出現「踢出」）：各遊戲只在「我是房主、等人中、還沒進開局確認」時給 */
  onKick?: (playerId: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [kicking, setKicking] = useState<WaitingSeat | null>(null);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 1500); return () => clearTimeout(t); }, [copied]);
  const n = seats.length;
  const run = async (fn: Act, setBusy: (b: boolean) => void, fail: string) => {
    setBusy(true); setMsg("");
    try { const r = await fn(); if (!r.ok) setMsg(r.message ?? fail); } catch { setMsg(fail); } finally { setBusy(false); }
  };
  const canKick = !!onKick && isHost && !full;
  // 等確認的時候對方走了、換人（認 playerId，同名的人坐同一個位子也算換人）或不能踢了：關掉並清掉，之後不會再冒出來
  if (kicking && !(canKick && seats.some((s) => s.id === kicking.id))) setKicking(null);
  return (
    <div className={`gl wait${game ? " gl-st" : ""}${watch ? " gl-spx" : ""} ${className}`} data-gl="wait">
      <Stage game={game} />
      <div className="gl-pn" data-gl-pn>
      <div className="gl-col a">
        <div className="gl-code">
          <small>房號</small>
          <b data-gl-room>{code}</b>
        </div>
        <button type="button" className={`gl-btn line gl-copy${copied ? " ok" : ""}`} data-gl-copy
          onClick={() => { void navigator.clipboard?.writeText(inviteUrl).then(() => setCopied(true), () => {}); }}>{copied ? "已複製" : "複製邀請連結"}</button>
        {summary.length > 0 && <div className="gl-chips">{summary.map((s) => <span key={s}>{s}</span>)}</div>}
        {watch}
        <div className="gl-leave">
          <button type="button" className="gl-btn line quiet" data-gl-leave disabled={leaving} onClick={() => run(onLeave, setLeaving, "現在不能退出")}>
            {full ? "返回" : leaving ? "退出中…" : "退出房間"}
          </button>
          {msg && <p className="gl-err" role="alert" style={{ marginTop: 6 }}>{msg}</p>}
        </div>
      </div>
      <i className="gl-vr" aria-hidden />
      <div className="gl-col b">
        <div className="gl-seats">{[0, 1, 2, 3].map((i) => {
          const p = seats.find((s) => s.seat === i);
          return <SeatRow key={i} p={p} kick={canKick && p && !p.me ? () => setKicking(p) : undefined} />;
        })}</div>
        <div className="gl-act">
          {full ? <p className="gl-err full" role="alert">房間已滿</p>
            : n < 4 ? <div className="gl-btn mute" data-gl-status>等待玩家 {n}/4</div>
            : isHost ? <button type="button" className="gl-btn" data-gl-start disabled={starting} onClick={() => run(onStart, setStarting, "開局失敗")}>{starting ? "開始中…" : "開始遊戲"}</button>
            : <div className="gl-btn mute" data-gl-status>等待房主開始</div>}
        </div>
      </div>
      </div>
      {kicking && canKick && <KickConfirm name={kicking.name} onCancel={() => setKicking(null)} onKick={() => onKick(kicking.id)} />}
    </div>
  );
}

/** 被房主請出房間的人（小宜〈賭坊風格四畫面〉8-6）：回到遊戲大廳後蓋這張，要按「知道了」才關（突然被換畫面，一定要看到原因） */
export function KickedNotice({ code, onClose }: { code: string; onClose: () => void }) {
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { okRef.current?.focus(); }, []);
  return (
    <div className="gl-dmask" data-gl-kicked={code}>
      <div className="gl-dlg" role="alertdialog" aria-modal="true" aria-labelledby="gl-kicked-t">
        <b id="gl-kicked-t">你已被請出房間</b>
        <p>房主把你請出了房間 <em>{code}</em></p>
        <div className="gl-dlg-act one">
          <button ref={okRef} type="button" className="gl-btn" onClick={onClose} data-gl-kicked-ok>知道了</button>
        </div>
      </div>
    </div>
  );
}

/** 其他人看到的提示（8-5）：畫面上方一條「○○ 已被房主請出房間」，3 秒後收掉；同一個事件只出現一次 */
export function KickNote({ ev }: { ev: { seq: number; name: string; self: boolean } | null }) {
  const [gone, setGone] = useState(0);
  useEffect(() => {
    if (!ev || ev.self) return;
    const t = setTimeout(() => setGone(ev.seq), 3000);
    return () => clearTimeout(t);
  }, [ev]);
  if (!ev || ev.self || gone === ev.seq) return null;
  return <GameToast role="status" data-gl-kick-note>{ev.name} 已被房主請出房間</GameToast>;
}
