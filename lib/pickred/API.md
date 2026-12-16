# 撿紅點規則引擎 API（第一段：純規則）

老柯，2026-12-08，分支 `feat/pickred-rules`（從 origin/main fa3f157 開）。

依據：
- `開發/.tmp/pickred-2026-12-08/撿紅點-四人制遊戲規則-v2.md`（內文 v3）
- 同資料夾的 `老闆決策-2026-12-08.md`。兩份衝突時以決策檔為準：130 加倍預設關、底分 1～100、每局每人扣 1 卡、重洗不扣。

`lib/pickred/` 全部是純函式，**不碰資料庫、不碰連線、沒有計時器**。前端和後端都能直接 import：

```ts
import { createMatch, startHand, cut, answerRedeal, play, choose, viewFor, recordHand, validateSettings } from "@/lib/pickred";
```

第二段（migration、房間、扣卡、解散、重連）會把 `MatchState`、`HandState` 存進 `pr_rooms.game_state`，每個 API 呼叫一個動作函式，再照回傳的 `events` 廣播。

---

## 1. 牌

```ts
interface Card { id: string; suit: "S" | "H" | "D" | "C"; rank: number }  // rank 2～14，11=J、12=Q、13=K、14=A
```

- `id` 是「花色＋點數字母」，例如 `"HA"`（紅心 A）、`"ST"`（黑桃 10）、`"C9"`。52 張都不重複。
- 格式和十三支一樣，畫面可以直接用 `components/gameTable/cardArt.ts` 的 `cardSrc(card)` 取圖。不要傳 `lucky`。
- **配對看點數**：`pairValue` 的 A＝1。A～9 兩張合 10，10、J、Q、K 要同點數，花色不限。
- **計分看分數**：`points` 查第 5 節的表。紅 9～K 都是 10 分，黑色 2～K 都是 0 分，A 是紅 20、黑桃 30、梅花 40。全副合計 280 分。

| 函式 | 說明 |
|---|---|
| `canPair(a, b)` | 兩張能不能配對 |
| `points(card)`、`sumPoints(cards)` | 牌面分數 |
| `matchesIn(card, sea)` | 海底裡能被這張吃的牌。畫面可以用它幫可吃的牌加金框 |
| `parseCards("HA S9")` | 把文字轉成牌，測試和除錯用 |

## 2. 整場：建房、輪莊、累計

| 函式 | 說明 |
|---|---|
| `validateSettings(input)` | 驗證建房設定，`input` 可以直接放網路送來的內容。回 `{ ok: true, settings }`，或 `{ ok: false, error: "bad_rounds" \| "bad_base_score" \| "bad_double130" \| "bad_input" }` |
| `createMatch(settings)` | 開場。首局莊家用密碼學安全亂數隨機決定 |
| `startHand(match)` | 開這一局：洗好 52 張，等莊家切牌 |
| `recordHand(match, hand)` | 這局 `settled` 之後記進整場：累計點數、局號 +1、莊家往下一家。打滿 `rounds × 4` 局就 `finished: true` |

- **設定**：`{ rounds: 1|2|3|4, baseScore: 1～100 的整數, double130: boolean }`。`double130` 沒給就是 `false`（老闆決策 10）。
- **座位方向**：座位 0～3。**下一家＝座位 +1**，出牌和輪莊都往 +1 走，同麻將的 `nextSeat`。
  - 規格說「逆時針、莊家右側先出」，所以畫面上座位 +1 要畫在自己的右手邊。老馬實作時要用實際畫面確認左右。
- **出牌順序**：每局先手是莊家 +1，順序是 +1 → +2 → +3 → 莊家，共 6 圈 24 回合。第 24 回合一定是莊家。
- **重洗**：不算局、不換莊、不結算。`recordHand` 只收 `settled` 的局，異常局記不進去。

## 3. 一局的階段（`HandState.phase`）

```
cut ──莊家切牌──▶ 發牌 ─┬─ 海底觸發強制重洗 ──▶ cut（同一莊家、batchId +1）
                        ├─ 有人有自願重洗資格 ──▶ redeal ─┬─ 有人選重洗 ──▶ cut（batchId +1）
                        │                                └─ 全部選繼續 ──▶ play
                        └─ 沒人有資格 ──▶ play
play ──出牌──▶（能吃就吃；多張可吃又沒指定 → choose）──▶ 翻一張公牌（能吃就吃；多張可吃 → choose）──▶ 下一家的 play
第 24 回合翻完 ──▶ settled（正常結算）或 anomaly（異常，不結算）
```

| phase | 等誰 | 那個人能送的動作 |
|---|---|---|
| `cut` | 莊家 | `cut` |
| `redeal` | 有自願重洗資格、還沒回覆的人 | `answerRedeal` |
| `play` | `current`（輪到的人） | `play` |
| `choose` | `current`（出牌的人，包括「翻出來的牌多張可吃」也是他選） | `choose` |
| `settled` | 沒有。伺服器呼叫 `recordHand`，再 `startHand` 開下一局，或者整場結束 | — |
| `anomaly` | 沒有。伺服器記錄 `anomaly` 的原因，不結算 | — |

**引擎沒有任何計時器，也不會代打**（規格 10.3）。逾時或斷線時狀態就停在原地，等那個人自己操作。解散投票在第二段做。

## 4. 玩家的動作

所有動作的格式都是 `動作(state, seat, input)`，回傳值是下面兩種之一：
- `{ ok: true, state, events }`：`state` 是新的物件，傳進去的舊 state 不會被改。
- `{ ok: false, error }`：狀態不變。

`input` 可以直接放網路送來、還沒檢查過的內容，格式錯一律回 `bad_input`，不會丟錯。`seat` 由伺服器依登入帳號決定，不能信任前端送的座位。

| 動作 | input | 說明 |
|---|---|---|
| `cut(state, seat, input, rng?)` | `{ batchId, index }` | `index` 是 0～51 的整數，0 是最上面那張。切到的那張移到整副最後，其他牌照循環順序排，不是重洗。<br>發牌：手牌 24 張從莊家 +1 開始輪流發，接著是海底 4 張，剩下 24 張成為公共牌堆。**切到的牌一定是牌堆最後一張。** |
| `answerRedeal(state, seat, input, rng?)` | `{ batchId, choice: "redeal" \| "continue" }` | 任何一位有資格的人選 `redeal`，就立刻重洗。所有有資格的人都選 `continue`，才正式開打 |
| `play(state, seat, input)` | `{ cardId, targetId? }` | 打一張手牌。**能吃就一定吃**：<br>• 只有一張可吃：自動吃。<br>• 多張可吃：可以直接帶 `targetId`，沒帶就進 `choose`。<br>• 不能吃：放進海底。<br>不強制挑能吃的手牌。出牌處理完，引擎會自動翻下一張公牌 |
| `choose(state, seat, input)` | `{ targetId }` | 多張可吃時選一張。`targetId` 只能是 `pending.options` 裡的 id |

`rng` 只給測試注入固定種子。正式流程不要傳，預設就是密碼學安全亂數。

**錯誤碼**

| error | 什麼時候 |
|---|---|
| `wrong_phase` | 這個階段不能做這個動作。例如還在等選吃哪張就想出下一張，或已經開打了才要求重洗 |
| `not_your_turn` | 沒輪到你，例如別人切牌、別人替你選 |
| `stale_batch` | `batchId` 不是目前的發牌批次，例如重洗之後才晚到的舊請求。用來防止重複重洗 |
| `bad_input` | 格式錯，或切牌位置不在 0～51 |
| `no_such_card` | 打的牌不在自己手上 |
| `bad_target` | 指定了不能配對的海底牌，或選了不在選項裡的牌 |
| `not_eligible` | 沒有重洗資格的人回覆重洗 |
| `already_answered` | 已經選「繼續」的人再回覆一次 |

## 5. 每位玩家拿到的資料：`viewFor(state, seat)`

**伺服器絕對不要把 `HandState` 原樣送給前端**，一律經過 `viewFor`。重連、輪詢、state API 都用它。

```ts
interface PrView {
  me: Seat; handNo: number; dealer: Seat; batchId: number; phase: Phase;
  current: Seat;          // 輪到誰；cut 階段是莊家
  turn: number;           // 已完成回合數 0～24
  hand: Card[];           // 我的手牌
  handCounts: number[];   // 四家手牌張數
  sea: Card[];            // 海底明牌
  pileCount: number;      // 公共牌堆剩幾張（只有張數，沒有牌面）
  captured: Card[][];     // 四家吃到的牌
  scores: number[];       // 四家目前吃到的分數，放中央看板（老闆決策 5）
  pending: { source: "play" | "flip"; card: Card; options: string[] } | null;  // choose 階段才有
  cutCard: Card | null;   // 只有莊家才有，而且從切完到翻開前都有
  redeal: { mine: RedealReason[] | null; answered: boolean } | null;  // redeal 階段才有
  result: HandResult | null;   // settled 才有
  anomaly: boolean;
}
```

各階段每位玩家拿到的內容：

| 階段 | 莊家 | 其他三家 |
|---|---|---|
| `cut` | 沒有任何牌面（`hand` 空的，`cutCard: null`） | 同左 |
| `redeal` | 自己 6 張手牌、海底 4 張、`pileCount: 24`、**`cutCard`**；有資格的話 `redeal.mine` 列出原因 | 自己 6 張手牌、海底 4 張、`pileCount: 24`、**`cutCard: null`**；`redeal.mine` 只有自己有資格才有，**看不到別人有沒有資格、為什麼** |
| `play`／`choose` | 自己的手牌、海底、四家吃到的牌和分數、**`cutCard`（翻開前）** | 自己的手牌、海底、四家吃到的牌和分數、**`cutCard: null`** |
| `settled` | `result`，`cutCard: null`（已經翻開，在莊家的得分區裡） | `result` |

### 切到的牌只有莊家拿得到（規格 3.2、11）

- 整副牌、切牌位置、公共牌堆都只存在 `HandState`。這個物件存進 `game_state`，只有 service_role 讀得到。
- `viewFor`：只有 `seat === dealer` 才帶 `cutCard`，其他人一律是 `null`，牌堆也只給 `pileCount`。
- 事件：`cut_card` 只送莊家（`to: 莊家座位`）。公開事件 `cut_done` 不含任何牌。
- 強制重洗的公告只有海底四張明牌，沒有作廢那副的手牌和切到的牌，莊家也不會收到作廢那張的 `cut_card`。
- 切到的牌在第 24 回合由莊家翻開，這時才出現在公開的 `flip` 事件裡。
- 測試：`tests/_pickred-leak.ts` 對 52 個切牌位置各測 3 次，再加 2,000 局隨機，共 58,425 步，每一步把每位玩家的 view 和事件整包掃過。外洩 0。把 view 改成「每個人都給 `cutCard`」時，測試會失敗（已實測）。

## 6. 事件（伺服器照 `to` 廣播）

`to: "all"` 送公開頻道；`to: 座位` 只送那個人的私人頻道，做法同十三支的 `send(room, [{ event, payload, to }])`。

| type | to | 內容 | 什麼時候 |
|---|---|---|---|
| `cut_done` | all | `batchId` | 莊家切完 |
| `cut_card` | 莊家 | `batchId, card` | 切完、沒被強制重洗時 |
| `deal` | 每一家各自 | `batchId, hand, sea, pileCount` | 發牌（只有自己的手牌） |
| `redeal`（forced） | all | `reason, sea, batchId`（新批次） | 海底觸發強制重洗，回到 cut |
| `redeal_offer` | 有資格的那一家 | `batchId, reasons` | 有自願重洗資格 |
| `redeal_wait` | all | `batchId` | 有人在決定要不要重洗。不說是誰、為什麼 |
| `redeal`（voluntary） | all | `batchId`（新批次） | 有人選重洗，回到 cut。不說是誰 |
| `start` | all | `batchId, first` | **正式開打，伺服器在這時扣房卡**（每人 1 張，重洗前不扣） |
| `play` | all | `seat, card, captured, pending, pileCount` | 出牌。`captured` 是吃到的海底牌，沒吃是 `null`；`pending` 是要選的選項 |
| `flip` | all | 同上 | 翻公牌 |
| `choose` | all | `seat, card, captured` | 選完吃哪一張 |
| `turn` | all | `current, turn` | 換下一家 |
| `settle` | all | `result` | 本局結算 |
| `anomaly` | all | `reason` | 異常局，不結算 |

一個動作可能產生好幾個事件。例如 `play` 會連帶 `flip`、`turn`，最後一回合還會有 `settle`，要照陣列順序廣播。畫面的動畫照這個順序播：出牌 → 吃牌 → 翻牌 → 吃牌。

## 7. 重洗

| 種類 | 條件 | 函式 |
|---|---|---|
| 強制（`seaTriple`） | 初始海底有三張或四張同點的 5、10、J、Q、K | `forcedRedeal(sea)` |
| 強制（`seaRedFives`） | 初始海底同時有 ♥5、♦5 | 同上 |
| 強制（`seaBlackFives`） | 初始海底同時有 ♠5、♣5 | 同上 |
| 自願（`allBlank`） | 六張手牌的分數都是 0，有黑 A 不算 | `redealReasons(...)` |
| 自願（`fourKind`） | 六張手牌裡有四張同點 | 同上 |
| 自願（`dealerFour`） | 只限莊家：手牌＋切到的牌＋初始海底四張，合計有四張同點 | 同上 |

- 先檢查強制重洗，再檢查自願重洗。
- 同一個人可以同時有多個原因，例如莊家手上有鐵支時，`fourKind` 和 `dealerFour` 都會列出來。
- 重洗之後：同一局、同一莊家、`batchId +1`、`redeals +1`，回到切牌。舊的牌、切到的牌、確認狀態全部清掉，重新洗完整 52 張。

## 8. 結算：`HandResult`

```ts
interface HandResult {
  raw: number[];        // 四家原始得分，合計 280
  kind: "tongsha" | "zero" | "doubleZero" | "normal";
  main: number[];       // 主結算（底分 1，不含雙紅五）
  doubled: boolean;     // 有沒有套 130 加倍
  redFive: Seat | null; // 雙紅五取得者
  bonus: number[];      // 雙紅五追加（底分 1）
  final: number[];      // (main + bonus) × 底分；合計 0
  baseScore: number;
  items: ResultItem[];  // 只列有觸發的項目，結算畫面照這個顯示（老闆決策 9）
}
```

結算順序（規格第 9 節）：
1. 有人原始得分 ≥ 250：**通殺**，+210／-70。
2. 沒有通殺時：
   - 一家 0 分：**拚零分**，+210／-70。
   - 兩家 0 分：**雙零分**，兩家各 +70，另外兩家各 -70。
   - 三家 0 分時剩下那家一定是 280，已經在第 1 步走通殺。
3. 其他情況：**一般結算**，原始得分 − 70。房間開了加倍、而且有人 ≥ 130 時，四家都 ×2，只加倍一次。
4. **雙紅五**獨立追加：取得者 +60，其他三家各 -20。不跟著加倍，也不受通殺或拚零分影響。
5. 四家都乘底分。

- 雙紅五看的是「同一次配對直接配到 ♥5＋♦5」，出牌吃或翻牌吃都算。分兩次拿到兩張紅五不算。
- 原始得分總和不是 280，或最終總和不是 0，`settleHand` 會丟錯，引擎會把這局標成 `anomaly`。

## 9. 異常局（`anomaly`）

第 24 回合翻完時，如果海底還有牌、吃到的牌不是 52 張，或總分不是 280，就不結算，`phase` 會變成 `anomaly`，`anomaly` 欄位寫著原因（規格 3.3、10.3）。

在合法開局下理論上不會發生。隨機模擬 10,000 局，異常 0 局。第二段要把這種局記進 log，並且要有出口，例如解散投票。

## 10. 規格第 11 節驗證清單對照

| 規格 §11 | 測試 |
|---|---|
| 52 張不重複、不遺失，每張同一時間只在一個地方 | `_pickred-rules.ts` R1、R4；`_pickred-sim.ts` S1、S4（10,000 局的每一步） |
| 每輪四家各當莊一次；每局莊家右側先手、莊家最後 | R10、R4 |
| 每個切牌位置：切到的是最後一張公牌，只有莊家提前拿到 | R3（52 個位置）；`_pickred-leak.ts` L1、L5 |
| 每人剛好出 6 張、全局翻 24 張，最後一張由莊家合法吃走 | R4、R3；S3 |
| 配對看點數不看分數 | R2 |
| 雙紅五看單次配對事件 | R7 |
| 原始分總和 280；每局和整場總和 0 | R6、R10；S2 |
| 底分 1、5、10、自訂；130 開關、129／130、多人達標不重複加倍 | R6、R10 |
| 通殺 249／250、單一零分、雙零分 ±70、三零分由通殺覆蓋、雙紅五獨立追加、規則衝突 | R6 |
| 全黑無 A、含黑 A 不算、起手鐵支、莊家四同、各種強制重洗、多人確認、舊批次請求；重洗不算局、不換莊、不結算 | R8、R9、R10 |
| 切牌、出牌、選吃牌階段斷線或逾時，不代打、不跳過 | R11（引擎層：別人的動作都擋、沒有計時或代打的函式）。真實的斷線和逾時屬於第二段的流程測試 |
| 1～4 輪剛好 4、8、12、16 局；重洗不消耗局數、不換莊 | R10 |
| 防外洩：不把牌面傳給別人再只靠畫面藏 | `_pickred-leak.ts` L1～L5 |

## 11. 我自己決定的細節（規格沒寫死，第二段或畫面有意見再改）

1. **座位方向**：座位 +1 是下一家（見第 2 節）。
2. **手牌發法**：從莊家 +1 開始一張一張輪流發。規則不受影響，只是讓「切到哪一張」和發牌結果固定對應，方便測試。
3. **只有一張可吃時自動吃**：規格規定能吃就一定吃，所以不用再讓玩家點。多張可吃時，前端可以先帶 `targetId` 一步送出，也可以不帶，進 `choose` 再選。兩種都支援。
4. **重洗等待時不公開是誰在決定**：規格寫「不向其他玩家洩漏…資格原因」。光是知道「某一家在決定」，就等於知道那家有資格，所以其他人只看到 `redeal_wait`。
   - 第二段的「誰卡住、誰失去投票權」由伺服器判斷，用的是 `HandState.redeal`，不必給前端。
5. **翻出來的牌多張可吃**：由這一回合出牌的人選。他就是翻牌的人。

---

## 12. 第二段 A：伺服器 API（給老馬串接）

老柯，2026-12-09。開房、入座、開局確認、牌局動作、扣房卡。**解散投票、斷線重連的補強、對局紀錄頁、聊天在第二段 B**。

### 12.1 共通規則

- 全部要登入（`Authorization: Bearer <token>`，同麻將、十三支）。沒登入回 401 `not_logged_in`。
- 錯誤一律 `{ error, message? }`。
- 牌局中的動作、state 都要帶 `playerId`，而且要是登入帳號自己的座位，否則回 403 `not_your_seat`。
- 房間關掉之後再呼叫：有紀錄回 410 `{ error: "ended", record }`，沒有紀錄回 404 `room_not_found`。
- `sv` 是狀態版本號。廣播也帶 `sv`，比手上的舊就重抓 state（同十三支）。
- 伺服器**沒有計時器、不代打**，只回應玩家的動作。斷線的人回來用 state 接回。

### 12.2 路由（`/api/pickred/…`，都是 POST，state 例外）

| 路由 | body | 成功回應 | 主要錯誤 |
|---|---|---|---|
| `create` | `{ hostId, rounds: 1～4, baseScore: 1～100 整數, double130?: boolean }` | `{ roomId, code, settings }` | 400 `bad_rounds`／`bad_base_score`／`bad_double130`；403 被暫停 |
| `join` | `{ code, playerId, name }` | `{ roomId, seat, playerId, channel, rejoined? }` | 404 `room_not_found`；400 `started`／`full`／`bad_name`；403 `kicked`／`host_reserved`；409 `player_taken` |
| `leave` | `{ roomId }` | `{ ok, hostId, closed }` | 409 `game_in_progress`（開局後不能離開，第二段 B 走解散）；404 `not_in_room` |
| `kick` | `{ roomId, targetPlayerId }` | `{ ok, hostId, playerCount }` | 403 `not_host`；409 `start_confirming`／`game_in_progress` |
| `start` | `{ roomId, playerId }`（房主） | `{ ok, confirm }` | 400 `not_full`／`started`；403 `not_host`／`player_suspended` |
| `start-confirm` | `{ roomId, playerId, confirmId }` | `{ ok, confirm }`；第四家同意時 `{ ok, started: true, handNo, dealer, sv }` | 409 `no_confirm`／`stale_confirm`／`seats_changed`；403 `player_suspended` |
| `start-cancel` | `{ roomId, playerId, confirmId }` | `{ ok, cancelled }` | 同上 |
| `cut` | `{ roomId, playerId, batchId, index: 0～51 }`（莊家） | `{ ok, sv, closed, view }` | 見下 |
| `redeal` | `{ roomId, playerId, batchId, choice: "redeal" \| "continue" }` | 同上 | 見下 |
| `play` | `{ roomId, playerId, cardId, targetId? }` | 同上 | 見下 |
| `choose` | `{ roomId, playerId, targetId }` | 同上 | 見下 |
| `next-game` | `{ roomId, playerId }`（這局結算後） | `{ ok, started, nextReady, sv }` | 409 `not_settled` |
| `state`（GET） | `?roomId=&playerId=` | 見 12.4 | 403 `not_your_seat` |

- **開局確認**：流程、10 秒倒數、四家都同意才開，全部同十三支。
- **牌局動作**（cut／redeal／play／choose）：
  - 引擎擋下的動作回 409 `{ error }`，錯誤碼見第 4 節（`wrong_phase`、`not_your_turn`、`stale_batch`…）。格式不對回 400 `bad_input`。被擋時狀態不變、不廣播。
  - 成功時回的 `view` 就是這位玩家的新畫面，跟 state 的開局後格式一樣。
  - 整場打完的那一步回 `closed: true`、`view: null`。
  - 那一步關房如果出狀況（審伯 R1）：
    - 回 `closed: false`，但 `view.match.finished` 是 `true`：照樣顯示最終結果，再打一次 state，伺服器會重試收尾。
    - 也可能直接回 410 `{ error: "ended", record }`：同樣是整場結束，顯示 `record`。
  - 整場打完、但房還沒關好時，state、牌局動作、next-game 都會先重試收尾，關好回 410 附最終紀錄。

### 12.3 頻道與事件

- **頻道**：
  - 公開頻道是 `pr-<房號>`。
  - 座位頻道就是 join 回的 `channel`（`pr-<房號>-p-<雜湊>`），只有那個座位收得到。
  - 兩個都用通行票訂閱：`POST /api/realtime/ticket { game: "pickred", roomId, playerId }`，回 `{ token, topics, expiresAt }`，照 `topics` 訂閱。
  - 撿紅點第一版沒有觀戰，`as: "spectator"` 一律 403。
- **等人／開場事件**（公開頻道）：
  - `pr_player_joined { seat, name, renamed? }`
  - `pr_player_left { playerId, seat, playerCount, hostId, kicked? }`
  - `pr_start_confirm`、`pr_start_ready { readyIds, deadline, serverNow }`、`pr_start_cancelled { reason, missingIds, … }`
  - `pr_match_start { players, totalHands, firstDealer }`
- **牌局事件**：第 6 節的引擎事件加上前綴 `pr_`：
  - 例如 `pr_cut_done`、`pr_deal`、`pr_cut_card`、`pr_redeal_offer`、`pr_start`、`pr_play`、`pr_flip`、`pr_turn`、`pr_settle`。
  - `to: "all"` 的走公開頻道。
  - `to: 座位` 的只走那個座位的頻道：手牌 `pr_deal`、切到的牌 `pr_cut_card`（只有莊家）、重洗資格 `pr_redeal_offer`。
- **局與整場事件**（公開頻道）：
  - `pr_hand_start { handNo, dealer, batchId }`：洗好牌，等莊家切。
  - `pr_next_ready { readyIds }`
  - `pr_room_closed { endReason, recorded, players: [{ seat, playerName, totalScore }] }`
- 廣播只是提示，可能掉。畫面以 state 和動作回應的 `view` 為準。

### 12.4 state 的兩種形狀

- **等人**：`{ status: "waiting", code, hostId, settings, seats: [{ seat, name, playerId, avatarUrl }], startConfirm, lastStartConfirm }`
- **開局後**：`{ status: "playing", code, sv, settings, me, players: [{ seat, name, playerId, avatarUrl }], match, nextReady, hand }`
  - `match` 是 `{ handNo, totalHands, dealer, totals, history, finished }`：
    - `totals` 是四家累計，已乘底分。
    - `history` 每局一筆 `{ handNo, dealer, final }`。
  - `hand` 是第 5 節的 `viewFor` 結果，裡面只有自己的手牌；`cutCard` 只有莊家、而且還沒翻開時才有。

### 12.5 扣房卡

- 時機是引擎發出 `start` 事件的那一步：切完牌、重洗都回覆「繼續」、第一張牌打出前。這時每人扣 1 張，老闆帳號不扣。
- 開局確認、切牌、重洗都**不扣**。
- 重洗沿用同一個局號，資料庫的唯一鍵是（帳號、遊戲、房、局號），所以同一局重送也只扣一次。
- 1 輪就是 4 局，每人共扣 4 張。
- 後台收益 API（`/api/admin/cards/revenue`）的 `used` 多了 `pickred` 欄，`total` 本來就含撿紅點。
  - **畫面上的遊戲名稱寫死在前端**：`components/roomCard/RevenueTab.tsx`、`components/roomCard/LedgerAll.tsx`、`app/admin/cards/page.tsx`。要老馬補上「撿紅點」；不在我的檔案範圍，我沒動。
- 戰績：
  - `my_matches` 的 `counts` 多了 `pickred`。
  - `/api/records?game=` 還不收 `pickred`，對局紀錄頁在第二段 B 處理。

### 12.6 資料庫（只在本機和測試環境套過，正式庫沒動）

- 新增：
  - `supabase/migrations/20261209_pickred_rooms.sql`：`pr_rooms`、`pr_players`、`pr_lobby_*`，加上關房、聊天、`my_matches` 三組函式認得撿紅點。
  - `20261209_pickred_room_cards.sql`：扣卡、後台玩家、收益三個函式認得撿紅點。**要在 rooms 之後套。**
- 回滾：各自的 `*_rollback.sql`。
  - 順序：先 room_cards，再 rooms。
  - 有撿紅點房間、對局紀錄或扣卡帳時，回滾會拒絕執行。

---

## 13. 第二段 B：解散、斷線重連、戰績、聊天（給老馬串接）

老柯，2026-12-09。規則都照麻將，程式在 `lib/pickred/leave.ts`、`dissolve.ts`、`chat.ts`。

### 13.1 解散投票（左上角選單「解散房間」）

| 路由 | body | 成功回應 |
|---|---|---|
| `POST /api/pickred/leave-request` | `{ roomId, playerId }`，開局後才能用（等人階段用 `leave`） | `{ ok, result: "vote" \| "granted", sv?, ...投票狀態 }` |
| `POST /api/pickred/leave-vote` | `{ roomId, playerId, approve: boolean }` | `{ ok, result: "vote" \| "denied" \| "granted", counted, sv?, ...投票狀態 }` |
| `POST /api/pickred/leave-vote` | `{ roomId, playerId, check: true }`（只有發起者） | 同上；結果沒變就不存、不廣播 |

- **投票狀態**：`{ requesterSeat, requesterName, approvedIds, deniedIds, needed, approvedCount, deniedCount, idleSeats: [{ seat, name, idleSec }], idleAfterSec: 180, requesterIdle }`
  - `approvedIds`、`deniedIds` 是投過的人的 playerId，畫面可以用來判斷自己投過沒。
  - `idleSeats` 是卡住、不計票的人。
- **誰算卡住**：輪到他做牌局動作，卻超過 3 分鐘沒做。
  - 切牌：莊家。重洗確認：有資格、還沒回覆的人。出牌、選吃哪張：輪到的那家。這局結算後：還沒按下一局的人。
  - 在等別人出牌的人不算卡住。
  - 卡住的人一做牌局動作，就恢復投票權。發起、投票、聊天、互動都不算牌局動作。
- **怎樣算通過**：發起者算同意；沒卡住的其他人都同意，就解散。
  - 有投票權的人按不同意，就取消。
  - 卡住的人投的票不計（回 `counted: false`）。每人只留最後一票。
  - 時間到了不會自己解散，要有人按（發起者可以按「重新確認」）。
- **解散時**：
  - 寫中途解散紀錄，只算已經打完的局；一局都沒打完就不寫紀錄。
  - 刪房，清掉聊天和特效冷卻。
  - 已扣的房卡不退，也不多扣。
- **錯誤**：
  - 409 `not_playing`／`already_requested`／`no_request`
  - 403 `cannot_vote_self`／`not_requester`／`not_your_seat`
  - 房已關回 410 `ended`
- **事件**（公開頻道）：
  - `pr_leave_request { ...投票狀態, result: "vote" }`
  - `pr_leave_vote { ...投票狀態, voterSeat, approve, counted, result }`
  - 通過時先 `pr_leave_vote { result: "granted" }`，再 `pr_room_closed { endReason: "dissolved", recorded, players }`
- **state（開局後）**多一欄 `leaveVote`：沒有投票時是 `null`，有的話就是投票狀態。重連回來照這欄畫投票視窗。

### 13.2 斷線重連

1. `GET /api/pickred/my-room` → `{ room: { roomId, code, status, seat, playerId } | null }`：找回自己坐著的房（遊客回 null）。
2. `POST /api/pickred/join { code, playerId, name }`：同一個帳號會認回原座位，回 `rejoined: true` 和同一個座位頻道。開局後名字不會被改。
3. `POST /api/realtime/ticket` 重新拿通行票訂閱，接著 `GET /api/pickred/state` 拿回完整畫面：
   - 自己的手牌、海底、牌堆張數、回合、階段、要選吃的選項。
   - 重洗資格（只有自己的）；切到的牌只有莊家拿得到。
   - 整場累計、下一局按了沒、解散投票。
4. `GET /api/pickred/chat/history?roomId=` 補回聊天。

- 重送已經做過的動作會回 409（`wrong_phase`／`not_your_turn`／`no_such_card`），不會吃兩次、不會結算兩次。
- 伺服器不會自己推進、不代打：卡在某人時就一直等他，或由其他人發起解散。

### 13.3 聊天、互動特效（照十三支）

- `POST /api/pickred/chat { roomId, playerId?, text }` 或 `{ roomId, phrase }`，回 `{ ok, message }`。
  - 錯誤：429 `rate_limited`（附 `retryAfterMs`）、403 `not_in_room`／`guest_not_allowed`、410 `room_closed`、404。
- `GET /api/pickred/chat/history?roomId=`，回 `{ roomId, limit, role: "player", messages }`。
- `POST /api/pickred/effect { roomId, playerId?, effect, to }`，`effect` 是 heart、money、egg、water、punch、clap 其中一種。回 `{ ok, effect, cooldownMs }`。
  - 錯誤：429 `cooldown`／`target_protected`、400 `cannot_target_self`／`bad_target`。
- 事件：`mj_chat { playerId, message }`、`mj_effect { playerId, effect }`，送到同桌四人各自的座位頻道，格式同麻將和十三支。
  - 公開頻道收不到。第一版沒有觀戰。
- 畫面可以直接用 `components/social/` 的聊天和特效元件，把 API 網址換成撿紅點的。
- **最後一局寬限（老闆決策 23，同十三支）**：整場打完、伺服器關房後 **3 秒內**，同桌四人的 chat、effect 照樣送得出。
  - 擋人、冷卻、頻道都一樣；不在這桌照樣 403。
  - 寬限內送的聊天不存紀錄，`chat/history` 照舊 404（同十三支丙案：只保證送得出、收得到，不保證讀得到）。
  - 關房前丟過的特效冷卻跨過關房照算。
  - 3 秒過後回 404 `room_not_found`，跟十三支一樣。解散、閒置清除沒有寬限。
  - 前端：收到 `pr_room_closed`（completed）後聊天框、互動選單可以先留著，被拒（404／410）再收起。

### 13.4 戰績

- `GET /api/records?game=pickred`：撿紅點的場次。`counts` 多 `pickred`；`totalHands` 是局數，`handsPlayed` 是實際打了幾局。
- 總大廳歷史紀錄頁（`/records?game=pickred`）多了「撿紅點」頁籤和標籤，局數顯示方式同十三支，例如「4 局・打了 1 局」。

### 13.5 閒置房自動清除（老闆決策 24，同十三支）

- 有人開撿紅點房時，回應送出後順便清（不拖慢開房），每次最多 10 間。
- 條件：等人中超過 **2 小時**、開局後超過 **12 小時**沒有任何寫入（入座、出牌、投票等都算；讀 state、聊天不算）。
- 處理：整場已打完記「整場完成」；打完至少一局記「中途解散」；一局都沒打完直接刪房、不寫紀錄。
- 房卡：只在每局開打時扣，清除時不退也不多扣。
- 選中之後有人動過（row_version 變了）就不清，進行中的房不會被誤刪。
- 清掉時一樣廣播 `pr_room_closed`、刪聊天和特效冷卻。
