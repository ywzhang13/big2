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
- 格式和十三支一樣，畫面可以直接用 `components/thirteen/cardArt.ts` 的 `cardSrc(card)` 取圖。不要傳 `lucky`。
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
