// 觀戰者的房間畫面假資料頁（決策 283 F1）：/preview/spectate-room?game=pickred&n=0|3|10&mode=wait|play&long=1&photo=1
//   只在本機開發或 THIRTEEN_PREVIEW=1 的預覽站開得到（見 app/thirteen/preview/gate.ts），正式站一律 404
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { previewAllowed } from "@/app/thirteen/preview/gate";
import type { LobbyGame } from "@/components/gameLobby/GameLobby";
import SpectateRoomDemo from "@/components/spectate/SpectateRoomDemo";

export const metadata: Metadata = { title: "觀戰房間畫面試看", robots: { index: false } };
const GAMES: LobbyGame[] = ["pickred", "thirteen", "big2", "mahjong"];

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  if (!previewAllowed()) notFound();
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : (q[k] as string | undefined));
  const game = GAMES.find((g) => g === one("game")) ?? "pickred";
  const n = Math.max(0, Math.min(10, Number(one("n")) || 0));
  return <SpectateRoomDemo game={game} n={n} playing={one("mode") === "play"} long={one("long") === "1"} photo={one("photo") === "1"} />;
}
