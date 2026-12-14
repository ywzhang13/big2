/** 「進入房間中…」整頁畫面：大老二、十三支、撿紅點共用；data-* 由各款自己帶 */
export default function EnteringRoom(attrs: Record<`data-${string}`, string>) {
  return <div className="mjl flex flex-1 min-h-dvh items-center justify-center bg-[#1b1614] text-[#f0d68a]" {...attrs}>進入房間中…</div>;
}
