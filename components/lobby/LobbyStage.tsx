// 三款遊戲大廳的背景（小宜〈賭坊大廳v2／v3〉）：各自的賭坊背景，招牌上寫老闆的墨色書法字圖（照圖片比例定位，跟著背景一起縮放）。
// 用法：大廳首頁那層加 className「lb-game」，裡面放 <LobbyStage game=… />；按鈕區（.mjl-col）的位置和樣式在 lobby.css
// 大廳首頁（shade＝game）左上角另掛「玩法說明」入口（components/gameRules/LobbyRulesEntry，大老二藏著時不放）
import LobbyRulesEntry from "@/components/gameRules/LobbyRulesEntry";
import LobbyBackdrop from "./LobbyBackdrop";
import LobbyPreviewTweak from "./LobbyPreviewTweak";
import { LOBBY_BG, TITLE } from "./lobbyArt";

/** shade：大廳首頁 game（淡）；建立、加入、等人 task（上淡下深，小宜〈賭坊風格四畫面〉第 4 節） */
export default function LobbyStage({ game, shade = "game" }: { game: "big2" | "mahjong" | "thirteen" | "pickred"; shade?: "game" | "task" }) {
  const bg = LOBBY_BG[game];
  const [l, t, r, b] = bg.sign;
  return (
    <>
    <LobbyBackdrop bg={bg} shade={shade}>
      <LobbyPreviewTweak />
      <span className="lb-sign" style={{ left: `${l * 100}%`, top: `${t * 100}%`, width: `${(r - l) * 100}%`, height: `${(b - t) * 100}%` }} data-lb-sign={game}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={TITLE[game].ink} alt="" />
      </span>
    </LobbyBackdrop>
    {shade === "game" && <LobbyRulesEntry game={game} />}
    </>
  );
}
