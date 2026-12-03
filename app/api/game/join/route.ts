import { findRoomByCode, lobbyJoin } from "@/lib/big2/roomStore";
import { broadcast } from "@/lib/broadcast";
import { endedResponse } from "@/lib/records/close";
import { hashSeatKey, newSeatKey } from "@/lib/big2/startConfirm";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { code, name, playerId } = body as {
      code?: string;
      name?: string;
      playerId?: string;
    };

    if (!code || !name || !playerId) {
      return Response.json({ error: "缺少必要欄位" }, { status: 400 });
    }

    // Find room by code
    const room = await findRoomByCode(code);

    if (!room) {
      const ended = await endedResponse("big2", { code });
      if (ended) return ended;
      return Response.json({ error: "找不到房間" }, { status: 404 });
    }

    // 入座的檢查和寫入都在資料庫函式的同一個交易裡（鎖住房間那一列）：和踢人、離開、開局不會交錯（審伯 2026-12-03）。
    // 入座憑證（審伯複審 R4）：只在第一次入座的這個回應給本人，資料庫只存雜湊；發起、取消開局確認時房主要帶（lib/big2/startConfirm.ts）。
    // 重新加入（rejoined）不再給、也不換：只知道玩家 id 的人拿不到。前端要把它和玩家 id 一起存著
    const seatKey = newSeatKey();
    const r = await lobbyJoin(room.id, playerId, name, hashSeatKey(seatKey));
    if ("error" in r) {
      if (r.error === "room_not_found") return Response.json({ error: "找不到房間" }, { status: 404 }); // 剛好在這時關房
      // 不在房裡的人（含退出後再來的）開局後不能加入
      if (r.error === "started") return Response.json({ error: "game_in_progress", message: "房間已開始遊戲，無法加入" }, { status: 409 });
      // 房主踢人（2026-12-02）：被請出的玩家 id 不能再坐進這間房（大老二沒登入，換瀏覽器就是新 id，擋不住，老闆接受）
      if (r.error === "kicked") return Response.json({ error: "kicked", message: "你已被房主請出這間房，不能再加入" }, { status: 403 });
      return Response.json({ error: "房間已滿" }, { status: 400 });
    }

    // 原本就坐在房裡的人（重新整理、用 #room= 連結回來）：不管牌局進行到哪（playing／finished），都回原座位
    if (r.rejoined) return Response.json({ seat: r.seat, roomId: room.id, rejoined: true });

    // Broadcast player joined
    await broadcast(room.code, "player_joined", {
      playerId,
      name,
      seat: r.seat,
      playerCount: r.player_count,
    });

    return Response.json({ seat: r.seat, roomId: room.id, seatKey });
  } catch {
    return Response.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
