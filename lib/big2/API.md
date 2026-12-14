# 大老二 API（LINE 登入、局數、房卡、整場總結算）

老柯，2026-12-14，給老馬串接。依據：決策 135、136、139，規格「大老二下一批畫面-局數房卡登入總結算解散」第 1～6 節。
解散投票（決策 136、139，同日第二張卡）在第 6.1 節；前面各節已有的欄位都沒有改名。
文字聊天和互動道具（決策 167，2026-12-15）在第 8 節。

## 0. 前端一定要改的三件事

1. **每一支都帶登入 token**：header `Authorization: Bearer <access_token>`，做法同撿紅點。包含 `/api/game/*` 全部和 `/api/realtime/ticket`（`game: "big2"`）。
2. **入座憑證 seatKey 不再發新的**。有帳號的座位只認登入帳號，帶了 seatKey 也不看。
   舊房的座位（上線前入座、沒有帳號）照舊只認 seatKey，所以瀏覽器裡已經存著的 seatKey 要繼續照帶，一起帶 token 不衝突。
3. **join 回傳的 `playerId` 要存起來改用**。同一個帳號換手機、換瀏覽器回來，會回原座位和原本的 `playerId`。

前端和後端要同一次上線：新後端遇到不帶 token 的舊畫面，開不了房、也進不了新房。

## 1. 共用錯誤碼

| 狀態 | error | 什麼時候 |
|---|---|---|
| 401 | `not_logged_in` | 沒登入、登入過期。附 `message`「請先用 LINE 登入」 |
| 403 | `suspended` | 這個帳號被停權，不能開房、不能加入新房。附 `message`、`suspendedAt` |
| 403 | `player_suspended` | 房裡有人被停權，不能開局。附 `players: [{ seat, name }]` |
| 403 | `not_your_seat` | 登入的帳號不是這個座位的人（舊座位：seatKey 不對） |
| 410 | — | 這場已經結束：`{ error, ended: true, record }`，`record` 見第 5 節 |

停權只擋開新房、加入新房、開第一局。已經在打的那一場照常打完、照常扣卡。

## 2. 房間

### POST /api/game/create
`{ hostId, totalHands?, baseScore? }` → `{ code, roomId }`

- `totalHands`：共幾局，**數字** 4、8、16；沒帶＝8。其他值（5、`"8"`、null…）400 `bad_total_hands`。開好不能改。
- `baseScore`：照舊，1～100 的整數，沒帶＝5；不對 400 `bad_base_score`。
- 開完房要再呼叫 join 入座（照舊）。房主的座位只留給開房的帳號。

### POST /api/game/join
`{ code, playerId, name }` → `{ roomId, seat, playerId, rejoined? }`

- `name` 去掉前後空白後 1～8 個字，不對 400 `bad_name`（規則同撿紅點）。
- 大頭照由伺服器從登入資料取，前端不用送。
- 同一個帳號已經坐著 → `rejoined: true`，不管牌局打到哪都回原座位。還在等人時會順便換成這次的名字和大頭照；開打後不換。

| 狀態 | error | 什麼時候 |
|---|---|---|
| 400 | `房間已滿` | 滿 4 人 |
| 403 | `kicked` | 這個帳號被房主請出過（換瀏覽器也擋） |
| 403 | `host_reserved` | 用了房主的 playerId，但不是房主的帳號 |
| 404 | `找不到房間` | 房號不存在 |
| 409 | `game_in_progress` | 已經開局，外人不能加入 |
| 409 | `player_taken` | 這個 playerId 已經有別的帳號在用，換一個再試 |

### GET /api/game/my-room
不收參數 → `{ room: { roomId, code, status, seat, playerId, handNo, totalHands } | null }`

中途回大廳後找回自己進行中的房。拿 `code` 照常呼叫 join，就回到原座位。沒登入 401；遊客、沒有房間、整場已經打完都是 `null`。

### POST /api/game/leave、POST /api/game/kick
參數和回傳照舊（`seatKey` 只有舊座位要帶）。開局後不能離開，409 `game_in_progress`。

## 3. 牌局

### GET /api/game/state?roomId=&playerId=
原本的欄位都在，多了：

| 欄位 | 內容 |
|---|---|
| `players[].avatarUrl` | LINE 大頭照網址，沒有＝null |
| `totalHands` | 共幾局；**舊房＝null**，畫面不要顯示局數 |
| `handNo` | 目前第幾局；還沒開局＝0，局間＝剛打完的那一局；舊房＝null |
| `leaveVote` | 進行中的解散投票（第 6.1 節），沒有＝null |
| `final` | 只有整場打完、但房間還沒關好時才有（第 5 節）。平常整場打完會直接回 410 |

- 有帳號的座位：沒登入 401、不是本人 403，整包都不給。`myHand` 一定是自己的牌，出牌中不會有別家的牌。
- `scores` 意思不變：「上一局之前」的累計，四家都按下一局之後才加進去。

### 開局確認 ready-check、ready、ready-cancel
參數照舊（`proto: 2` 要帶）。多了：

- `ready`（同意）也要登入，不能替別人按。
- 有人被停權：房主發起、或最後一家同意時回 403 `player_suspended`，回到等人；廣播 `ready_check_cancelled` 的 `reason` 是新的 `"suspended"`，附 `players`。

### POST /api/game/play、POST /api/game/pass
參數照舊。最後一局打完時 `play` 回 `{ success, gameOver: true, final }`。

### POST /api/game/continue（下一局）
參數照舊，四家都按才發牌。

- 最後一局打完再按：410 附總結算。
- 409 `match_over`：整場打完、房間剛好還沒關好。讀一次 state 就拿得到 `final`。

## 4. 房卡

- 有局數的房，**每局發牌成功後每人扣 1 張**（打滿 4 局＝4 張）。老闆帳號、遊客不扣；餘額可以是負數，不擋開局。
- 同一局重送、四家同時按，都只扣一次；沒發成的不扣。舊房不扣。
- 前端不用呼叫任何 API。後台流水帳的 `game` 會出現 `"big2"`，收益 `GET /api/admin/cards/revenue` 的 `periods.*.used` 和 `daily[].used` 都有 `big2`（大老二用掉的張數），`total` 有含它；畫面目前還沒有這一欄，要顯示直接讀就有。

## 5. 整場總結算 `final`

```ts
interface Big2Final {
  totalHands: number;   // 共幾局
  handsPlayed: number;  // 實際打完幾局（中途結束會比較少）
  baseScore: number;
  rows: {               // 已經照名次排好，同名次照座位排
    seat: number; playerName: string;
    totalScore: number; // 四家總分
    rank: number;       // 同分並列：1、2、2、4。請直接用這個，不要用陣列順序當名次
    wins: number;       // 贏幾局
    doubled: number;    // 被加倍扣分幾局（手上留 2、剩 7 張以上、剩 10 張以上）
  }[];
}
```

型別可以直接 `import type { Big2Final } from "@/lib/big2/match"`（純函式檔，前端能用；`BIG2_TOTAL_HANDS` 也在裡面）。

拿得到的地方：

- 最後一局的廣播 `game_over` 多帶 `final`，接著 `room_closed` 也帶 `final`（`endReason: "completed"`）。
- 出最後一張的人：`play` 的回應。
- 重新整理：state、join（用房號）、continue 都回 410，`record.final` 是同一份。房號 12 小時內查得到。
- 歷史紀錄 `GET /api/records?game=big2`：有這一場，`totalHands`、`handsPlayed`、四家分數。
- 大頭照不在 `final` 裡；畫面上已經有 `players[].avatarUrl`，用 `seat` 對。重新整理後只有名字。

舊房的 410 沒有 `final`，`record.players` 照舊有四家總分。

## 6. 廣播和中途解散

| 事件 | 多了什麼 |
|---|---|
| `game_start` | `handNo`、`totalHands`（舊房沒有這兩欄） |
| `player_joined` | 等人時改名會再送一次，帶 `renamed: true`、沒有 `playerCount` |
| `game_over` | 最後一局才有 `final` |
| `room_closed` | 有局數的房帶 `final`；`endReason` 可能是 `"completed"` 或 `"dissolved"` |

中途解散：每局結果打完就存進房間，所以解散時 `room_closed`、410 一樣會有 `final`，`handsPlayed` 是已經打完的局數，沒打完的那局不算。一局都沒打完就沒有紀錄。

### 6.1 解散投票

規則和欄位都同撿紅點。投票狀態可以直接給 `components/gameLobby/LeaveVote.tsx` 的 `LeaveVoteState` 用：

```ts
{ requesterSeat, requesterName, approvedIds, deniedIds, needed, approvedCount, deniedCount,
  idleSeats: [{ seat, name, idleSec }], idleAfterSec: 180, requesterIdle }
```

**POST /api/game/leave-request** `{ roomId, playerId }`：發起，發起人算同意。出牌中、局間都可以。
→ `{ ok, result: "vote" | "granted", sv?, final?, ...投票狀態 }`（另外三家都卡住時會當場 `granted`）

**POST /api/game/leave-vote**
→ `{ ok, result: "vote" | "denied" | "granted", counted?, sv?, final?, ...投票狀態 }`

- 投票：`{ roomId, playerId, approve: true | false }`。可以改票，只留最後一票。`counted: false`＝他現在卡住，這一票先不算。
- 發起人定時重新確認：`{ roomId, playerId, check: true }`。間隔同撿紅點；有人剛好超過 3 分鐘時，靠這一支成立。

規則：

- 有投票權的人全部同意 → 解散。有一位有投票權的人不同意 → 這次投票結束，牌局繼續，馬上可以再發起（沒有冷卻，同時只能有一個投票）。
- 輪到他超過 3 分鐘沒動作就不計票，他一動作就恢復。出牌中是輪到的那一家；局間是還沒按下一局的每一家。發起、投票不算動作。時間到了不會自己解散。
- 投票中照樣出牌、過、按下一局；換局後投票還在。
- 解散後：打到一半的那局不算，已扣的房卡不退，沒發的局不扣，歷史紀錄是 `"dissolved"`。

| 狀態 | error | 什麼時候 |
|---|---|---|
| 400 | `缺少必要欄位` | 少欄位，或 `approve` 不是 true／false |
| 401／403 | 同第 1 節 | 沒登入／不是這個座位的人、不在房裡 |
| 403 | `cannot_vote_self` | 發起者投票 |
| 403 | `not_requester` | 不是發起者卻送 `check` |
| 409 | `not_playing` | 還沒開局，請用離開房間 |
| 409 | `already_requested` | 已經有人發起 |
| 409 | `no_request` | 目前沒有投票（剛被取消也是這個） |
| 409 | `old_room` | 舊房（`totalHands` 是 null）沒有解散功能，按鈕不要顯示 |
| 409 | `busy` | 沒存成，什麼都沒變，重按就好 |
| 410 | — | 已經解散或整場打完，附 `record.final` |

廣播（投票這兩個事件也帶 `sv`，是連號的一部分，漏掉會讓下一手看起來跳號）：

| 事件 | 內容 |
|---|---|
| `leave_request` | 投票狀態＋`result: "vote"` |
| `leave_vote` | 投票狀態＋`result: "vote" \| "denied"`、`voterSeat`、`approve`（重新確認時 null）、`counted` |
| `room_closed` | 投票成立只送這一個（和撿紅點不同，沒有另外送 granted）：`endReason: "dissolved"`、`recorded`、`final` |

- 收到 `room_closed` 就直接進總結算，之後才到的事件不要理（解散和發下一局剛好同時，`game_start` 可能晚到）。
- 一局都沒打完就解散：沒有 `final`、`recorded: false`，請回大廳；之後讀狀態是 404。
- 總結算副標「8 局・打了 5 局・底分 5」用 `final.totalHands`、`handsPlayed`、`baseScore`；兩個局數一樣就是打完。

## 7. 上線順序

1. 資料庫：`20261214_big2_rounds.sql` → `20261214_big2_room_cards.sql` → `20261214_big2_vote.sql` → `20261215_big2_chat.sql`。對正在跑的舊程式沒有影響，可以先套。
   `20261215_big2_chat.sql` 一定要在推程式之前套：沒套的話，大老二送聊天會一直回 410 `room_closed`。
2. 推程式（前端和後端一起）。
3. 退回：先退程式。資料庫可以不退，舊程式照跑。
   真的要退：`20261215_big2_chat_rollback.sql`（不擋；留下的大老二聊天會自己清掉）→ `20261214_big2_vote_rollback.sql`（只會清掉進行中的投票，不擋）→ `20261214_big2_room_cards_rollback.sql` → `20261214_big2_rounds_rollback.sql`。已經有大老二扣卡帳、還有新版開的房、或還有登入入座的座位（舊房裡也可能有）時會拒絕。
   退程式時，登入入座的座位（新房全部，舊房裡也可能有）舊程式認不得，會打不下去，要請大家重開。

## 8. 文字聊天和互動道具

規則、參數、回傳、錯誤碼、事件格式都和撿紅點一樣（後端是同一份程式 `lib/social/roomRoutes.ts`），只有網址和拿頻道的方式不同。
可以用撿紅點 `PrRoom.tsx` 那一套共用元件，網址換成下面三支。

### 8.1 收訊息：多訂一個座位頻道

- `/api/realtime/ticket`（`game: "big2"`）的 `topics` 現在有兩個：
  - `topics[0]`＝公開頻道 `big2-<房號>`，永遠排第一個，牌局事件照舊從這裡來。
  - `topics[1]`＝自己的座位頻道 `big2-<房號>-p-…`，**聊天和互動只送這裡**，公開頻道收不到。
- 只訂 `topics[0]` 的舊畫面不受影響，只是收不到聊天。
- 座位頻道名稱不會出現在別的 API。同一場重新拿票都是同一個名稱，換票時兩個頻道都要重訂。
- 舊座位（上線前入座、沒有帳號）只有 `topics[0]`，請不要顯示聊天和互動按鈕。
- 座位頻道上的事件沒有 `sv`，不要拿去做跳號檢查。

| 事件 | 內容 |
|---|---|
| `mj_chat` | `{ playerId, message: ChatMessage }` |
| `mj_effect` | `{ playerId, effect: EffectEvent }` |

`playerId` 是收件的座位。型別在 `lib/social/events.ts`。自己送的也會收到一份，用 `id` 去重。

### 8.2 三支 API（都要帶登入 token）

**POST /api/game/chat** `{ roomId, playerId?, text }` 或 `{ roomId, playerId?, phrase }` → `{ ok, message }`
- `text` 去掉前後空白後 1～40 個字。`phrase` 是 `nice`、`wait`、`hurry`、`thanks`。

**GET /api/game/chat/history?roomId=** → `{ roomId, limit: 200, role: "player", messages }`
- 由舊到新。進房、重新整理、斷線重連時各讀一次。同桌的人都能讀。

**POST /api/game/effect** `{ roomId, playerId?, effect, to }` → `{ ok, effect, cooldownMs }`
- `effect` 是 `heart`、`money`、`egg`、`water`、`punch`、`clap`；`to` 是同桌另一位的 `playerId`。
- 不存紀錄，重新整理後不會補播。

等人、開局確認、出牌中、局間都能用。

| 狀態 | error | 什麼時候 |
|---|---|---|
| 400 | `bad_request`、`empty_text`、`text_too_long`、`unknown_phrase` | 聊天內容不對 |
| 400 | `unknown_effect`、`target_required`、`bad_target`、`cannot_target_self` | 互動內容不對；`bad_target` 包含對方是沒有帳號的舊座位 |
| 401 | `not_logged_in` | 沒登入 |
| 403 | `not_in_room` | 不在這桌，或自己是沒有帳號的舊座位 |
| 403 | `not_your_seat` | 帶了別人的 `playerId` |
| 403 | `guest_not_allowed` | 訪客 |
| 403 | `not_allowed` | 讀紀錄：不在這桌 |
| 404 | `room_not_found` | 房間已經不在 |
| 410 | `room_closed` | 送出的同時房間剛好關掉，這則沒送 |
| 413 | `too_large` | 整包內容太長 |
| 429 | `rate_limited` | 聊天太快（每則隔 2 秒；15 秒內連發 5 則要等 15 秒） |
| 429 | `cooldown` | 互動冷卻中（愛心、錢、拍手 5 秒；雞蛋、水、拳頭 10 秒，兩組分開算） |
| 429 | `target_protected` | 對方 10 秒內剛被丟過雞蛋、水、拳頭 |

429 都附 `retryAfterMs`、`retryAfterSec`。

### 8.3 整場最後一局、關房

- 最後一局打完會馬上關房，但之後 **3 秒內**同桌照樣能送聊天、丟互動。這 3 秒的聊天不存紀錄，冷卻和前面連著算；過了就是 404。收到 `room_closed` 後請先留著座位頻道，不要馬上退訂。
- 中途解散沒有這 3 秒。
- 關房（打完、解散、最後一人離開、閒置清除）時聊天紀錄一起刪掉，之後讀紀錄是 404；已經在畫面上的訊息要不要留由前端決定。
- 被房主請出的人馬上不能送、不能讀，也收不到之後的訊息。
