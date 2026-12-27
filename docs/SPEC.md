# 小芽 (Sprout / Split-System) — 產品與技術架構規格書

> **專案名稱**：小芽 (英文：Sprout)  
> **正式網域**：`split.rickchen.si`  
> **狀態**：Active Specification (Daily Flights + Expense Splitting)  
> **基礎設施原則**：100% Cloudflare Edge / Zero-Server / Local-First Development  

---

## 1. 產品概述與邊界 (Product Overview & Scope)

### 1.1 產品定位
「小芽」(Sprout) 結合「每日便宜航班情報 (`Daily Flights`)」與「親友群組分帳 (`Expense Splitting`)」，以小豆芽吉祥物貫穿親切、直接、免打字的設計體驗，讓好友從找到神價機票到旅途結算都能在同一處完成。

### 1.2 系統邊界
* **In-Scope**：
  - 每日便宜航班 (`/flights`)：免登入即可瀏覽，台灣出發機場 (`TPE`, `KHH`) 的來回優惠看板（資料來自 Google Explore 的每日 SerpApi 同步，3 天週期由近到遠輪掃未來 5 個月並混入短天數、Qualifying 票價最長保留 72 小時且重掃漲回原價即下架，ADR 0020；出發日為明天起至 6 個月內；精選目的地、轉機少於 3 次、嚴格低於典型低價且相對典型區間中位數省 ≥15% 才收錄，松山 `TSA` 不再查詢，ADR 0016、0020）、依目的地城市分組的登機證卡片、折扣標記（≥40% 實心綠色印章／膠囊 `省 X%`、15–39% 綠字 `省 X%`；沒有基準或未達 15% 不收錄，ADR 0020）與雙語 Trip.com (`tw.trip.com` / `www.trip.com`) 導購轉址。
  - 首頁登陸頁 (`/` 未登入)：雙核心展示「即時浮動特價機票看板」與「快速分帳預覽」，可直接在首頁切換地區分頁、點擊機票前往 Trip.com 或進入 `/flights` 完整看板，並支援中英文切換與 Google/LINE 登入。
  - 介面語言：繁體中文 (`zh-TW`，預設) 與英文 (`en`)；語言存在帳號上，於設定頁切換，首次依裝置語言決定。
  - 幣別支援：新台幣 (`TWD`，整數元)、美元 (`USD`，美分)、日元 (`JPY`，整數元) 與泰銖 (`THB`，satang，兩位小數)。
  - 雙軌登入：桌面端 Google SSO、手機端 LINE LIFF 靜默自動登入；支援已登入狀態下的手動身分綁定。
  - 分帳模式：均分 (Equal)、自訂金額 (Exact)、按份額 (Shares 1~99)。
  - 多人先付 (Several Payers)：支援多人共同代墊。
  - 確定性零頭分配 (Leftover)：付款人優先拿第 1 個零頭，無隨機性。
  - 匯率快照：Frankfurter 每日自動快照存入 D1，支援自訂匯率反推，結算幣別第一筆記帳後鎖定。
  - 結算流程：收款人確認制、「我已付款」狀態機、部分還款、債務撤銷歷程。
  - 最少筆數還款計畫：瀏覽器端運算 (≤20 人精確搜尋於 Web Worker，>20 人貪婪演算法)。
  - 行程模組：目的地、日期、每日時間軸站點 (自動按時間排序)、地圖文字連結搜尋。
  - 虛擬成員 (Placeholders)：未註冊好友代記，後續可認領與合併。
  - 單一響應式 SPA：桌面寬螢幕雙欄側邊欄，手機端底部五分頁導覽。
* **Out-of-Scope (v1 排除項目)**：
  - 英文以外的其他語言（日文、泰文等）；LINE Bot 回覆與圖文選單、隱私權政策與服務條款僅提供繁體中文。
  - LINE Bot 自然語言文字記帳（Bot 僅提供 Rich Menu 圖文選單與被動回覆）。
  - 金流支付或銀行轉帳（系統僅記錄與計算債務，不碰實體金流）。
  - 付費地圖 API、路線規劃、天氣預報、景點評論。
  - LINE 群組聊天室直接綁定群組（一律透過 LIFF 分享邀請連結加入）。

---

## 2. 系統架構與技術堆疊 (Architecture & Tech Stack)

```
[使用者端 Client]
  ├── 手機端: LINE LIFF (LINE In-App Browser)
  └── 桌面端: Chrome / Safari / Edge (Web App)
           │
           ▼ HTTPS (split.rickchen.si)
[Cloudflare Edge 邊緣網路]
  ├── Cloudflare WAF: Rate Limiting (/api/v1/auth/* 限制 20 req/10s)
  └── Cloudflare Workers (單一 Worker 託管 SPA 靜態資產 + Hono API)
           ├── Workers Static Assets: Vite 構建之 SPA (< 200 KB gzipped)
           ├── Hono API (/api/v1/*): Typed RPC & Zod Schema 校驗
           ├── D1 (SQLite): split-prod / split-staging 關聯式資料庫
           ├── KV: 僅用於 Google & LINE JWKS 公鑰快取
           └── R2 (可選): 發票收據照片私有儲存 (零元綁卡條件下啟用)
```

### 2.1 倉庫結構 (pnpm Workspace Monorepo)
* `apps/worker`：Cloudflare Worker (Hono REST API、認證、Drizzle ORM)。
* `apps/web`：React 19 + Vite + Tailwind CSS v4 + Radix UI (單頁應用)。
* `packages/shared`：前後端共享之 Zod Schemas、TypeScript 型別、純函數金流運算引擎與測試。

---

## 3. 金額模型與運算引擎 (Money & Settlement Engine)

### 3.1 最小貨幣整數儲存 (Minor Unit Integer)
* `TWD`：`decimals = 0`，以整數「元」儲存 (例如 NT$ 2,160 存 `2160`)。
* `USD`：`decimals = 2`，以整數「分」儲存 (例如 US$ 12.34 存 `1234`)。
* `JPY`：`decimals = 0`，以整數「元」儲存 (例如 JP¥ 1,500 存 `1500`)，符號 `JP¥`。
* `THB`：`decimals = 2`，以整數 satang 儲存 (例如 ฿ 1,234.50 存 `123450`)，符號 `฿`。
* 金額限制：每筆支出 1 至 99,999,999 單位。禁止負數支出。

### 3.2 確定性零頭分配規則 (Leftover Distribution)
三個人均分 100 元 (`100 = 33 * 3 + 1`)：
1. 每人先分 `floor(100 / 3) = 33`。
2. 餘數 `1` 元分配順序：**付款人（若有參與分攤）優先得 1 元**，其餘按成員加入固定順序分配，每人最多分 1 元。
3. 最終結果為 `34, 33, 33`。完全確定，無浮點誤差與隨機性。
* **份數分攤 (Shares split)**：每人先得 `floor(total * weight / sum)`。若產生餘數，僅分配給產生小數零頭 (`hasRemainder`) 之成員，且付款人優先得 1 元；若某成員份額已為整除之整數，則不額外加 1，以確保所有人分得金額與數學期望值差距小於 1 單位。

### 3.3 匯率儲存與精度
* 匯率以放大 `1,000,000` 倍之整數存儲於 D1（例如 31.5234 存為 `31523400`）。
* 前端展示至小數點後 4 位。
* 使用者輸入換算後金額時，系統自動反推匯率並設為自訂匯率標記。

### 3.4 還款計畫與債務簡化
* **後端 Worker**：僅計算各成員的淨餘額 `Net Balance = 總支付 - 總分攤`（驗證總和恆等於 0）。
* **前端 Web Worker**：
  - 非零餘額人數 ≤ 20：執行精確圖論搜尋（Exact fewest-payments），介面標註「最少筆數」。
  - 非零餘額人數 > 20：執行貪婪演算法（Greedy），介面標註「至多 N-1 筆」。

---

## 4. 資料庫架構 (D1 Database Schema)

採用 Drizzle ORM 管理，包含 11 張核心資料表：

```sql
-- 1. 使用者主表
CREATE TABLE users (
  id TEXT PRIMARY KEY, -- ULID / Random ID
  display_name TEXT NOT NULL,
  picture_url TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 2. 第三方身分關聯表 (Google / LINE)
CREATE TABLE identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, -- 'google' | 'line'
  provider_sub TEXT NOT NULL,
  email TEXT, -- 僅 Google 且 Google 回報已驗證時儲存；LINE 一律為空
  created_at INTEGER NOT NULL,
  UNIQUE(provider, provider_sub)
);

-- 3. 會話輪轉 Refresh Token
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 4. 群組主表 (日常記帳或旅程)
CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  settlement_currency TEXT NOT NULL DEFAULT 'TWD', -- 第一筆支出後鎖定
  default_expense_currency TEXT NOT NULL DEFAULT 'TWD',
  is_trip INTEGER NOT NULL DEFAULT 0, -- 0: Running Tab, 1: Trip
  trip_destination TEXT,
  trip_start_date TEXT, -- YYYY-MM-DD
  trip_end_date TEXT,   -- YYYY-MM-DD
  trip_notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 5. 群組成員表 (支援正式用戶與虛擬成員)
CREATE TABLE members (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL, -- NULL 為虛擬成員
  placeholder_name TEXT, -- 虛擬成員名稱
  nickname TEXT, -- 群組專屬暱稱
  role TEXT NOT NULL DEFAULT 'member', -- 'admin' | 'member'
  net_balance INTEGER NOT NULL DEFAULT 0, -- 以群組結算幣別計算之餘額快照
  created_at INTEGER NOT NULL,
  UNIQUE(group_id, user_id)
);

-- 6. 群組邀請碼 (12 小時時效)
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 7. 支出開銷主表
CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  creator_member_id TEXT NOT NULL REFERENCES members(id),
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  original_amount INTEGER NOT NULL,
  original_currency TEXT NOT NULL,
  fx_rate_scaled INTEGER NOT NULL, -- 匯率 * 1,000,000
  fx_date TEXT NOT NULL,
  is_custom_rate INTEGER NOT NULL DEFAULT 0,
  settlement_amount INTEGER NOT NULL, -- 換算後結算幣別金額
  split_type TEXT NOT NULL, -- 'equal' | 'exact' | 'shares'
  expense_date TEXT NOT NULL, -- YYYY-MM-DD
  expense_time TEXT,          -- HH:mm
  stop_id TEXT REFERENCES stops(id) ON DELETE SET NULL,
  receipt_key TEXT,
  idempotency_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 8. 支出付款人列表 (支援多人先付)
CREATE TABLE expense_payers (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  amount INTEGER NOT NULL, -- 原幣金額
  settlement_amount INTEGER NOT NULL -- 結算幣金額
);

-- 9. 支出分攤細項列表
CREATE TABLE expense_splits (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  share_units INTEGER NOT NULL DEFAULT 1,
  settlement_amount INTEGER NOT NULL
);

-- 10. 結算還款紀錄表
CREATE TABLE settlements (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  payer_member_id TEXT NOT NULL REFERENCES members(id),
  receiver_member_id TEXT NOT NULL REFERENCES members(id),
  amount INTEGER NOT NULL, -- 群組結算幣別整數
  status TEXT NOT NULL DEFAULT 'confirmed', -- 'pending' | 'confirmed' | 'cancelled' | 'undone'
  confirmed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 11. 行程站點表
CREATE TABLE stops (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  day_date TEXT NOT NULL, -- YYYY-MM-DD
  start_time TEXT,        -- HH:mm
  end_time TEXT,          -- HH:mm
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  location_name TEXT,
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 12. 每日匯率快取表
CREATE TABLE fx_rates (
  rate_date TEXT NOT NULL,
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  rate_scaled INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (rate_date, base_currency, quote_currency)
);

-- 13. 每日便宜航班快照表
CREATE TABLE daily_flights (
  id TEXT PRIMARY KEY,
  digest_date TEXT NOT NULL, -- YYYY-MM-DD (UTC+8)
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  out_date TEXT NOT NULL,  -- YYYY-MM-DD
  in_date TEXT NOT NULL,   -- YYYY-MM-DD（只收來回票）
  price_twd INTEGER NOT NULL,
  discount_pct INTEGER NOT NULL,
  tag TEXT NOT NULL,       -- 'steal' | 'below_market' | 'normal'
  airlines_json TEXT NOT NULL, -- JSON array of airline IATA codes
  transfers INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 14. 航線典型價格區間快取（Google Flights `typical_price_range`，30 天；可棄置、過期自動重抓，ADR 0013）
CREATE TABLE flight_baselines (
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  typical_low_twd INTEGER NOT NULL,
  typical_high_twd INTEGER NOT NULL, -- Deal Signal 的比較基準
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (origin, destination)
);
```

---

## 5. API 合約 (Typed Hono REST API)

### 5.1 認證與端點列表 (`/api/v1`)
* **認證機制**：Header `Authorization: Bearer <access_jwt>` (效期 1 小時)。
* **防重送與並行**：
  - POST 支出與結算帶 `Idempotency-Key`。
  - PATCH 帶 `If-Match: <updated_at>` 樂觀鎖校驗。

| 模組 | HTTP 方法與路徑 | 說明 |
| :--- | :--- | :--- |
| **Auth** | `POST /auth/google` | Google ID Token 交換 Session |
| | `POST /auth/line` | LINE LIFF ID Token 交換 Session |
| | `POST /auth/refresh` | Cookie 輪轉換發 Access Token |
| | `POST /auth/logout` | 登出當前裝置 |
| | `POST /auth/link/:provider` | 綁定第二身分 |
| | `POST /auth/link-code` & `POST /auth/link-code/redeem` | 產生連結碼 / 用連結碼加 Google ID Token 綁定 Google（見 W-8） |
| | `GET /me` & `DELETE /me` | 查詢個人資料 / 刪除帳號 |
| **Groups** | `GET /groups` & `POST /groups` | 取得群組列表 / 建立群組 |
| | `GET, PATCH, DELETE /groups/:id` | 群組詳情 / 修改 / 刪除 |
| **Members**| `GET /groups/:id/members` | 成員列表與即時淨餘額快照 |
| | `PATCH /groups/:id/members/:mid` | 變更角色 (Admin/Member) 或設定暱稱 |
| | `DELETE /groups/:id/members/:mid`| 移除成員 (餘額需歸零) |
| | `POST /groups/:id/claim-placeholder`| 正式用戶認領虛擬成員 |
| **Invites**| `POST /groups/:id/invite` | 管理員重新產生 12 小時邀請碼 |
| | `GET /invites/:token` | 邀請資訊預覽 (群組名稱、成員數) |
| | `POST /invites/:token/join` | 確認加入群組 |
| **Expenses**| `GET, POST /groups/:id/expenses` | 開銷列表 (遊標分頁 50 筆) / 新增支出 (`D1.batch()`) |
| | `GET, PATCH, DELETE /groups/:id/expenses/:eid` | 開銷明細 / 修改 / 刪除 |
| **Balances**| `GET /groups/:id/balances` | 取得群組全體成員餘額 |
| **Settlements**| `GET, POST /groups/:id/settlements`| 結算列表 / 記錄一筆付款（新建立的結算直接為已確認） |
| | `POST /settlements/:sid/undo` | 撤銷結算 |
| **Stops** | `GET, POST /groups/:id/stops` | 查詢每日站點 / 新增站點 |
| | `PATCH, DELETE /groups/:id/stops/:sid` | 編輯站點 / 刪除站點 |
| **Rates** | `GET /rates?date&base&quote` | 查詢參考匯率 (D1 命中快取或調用 Frankfurter) |
| **Flights** | `GET /flights/daily` | 公開端點：取得每日特價航班清單（無需登入；D1 無有效未來日期快取時回傳 `isFallback: true` 精選參考清單；另附公開的 Trip.com 聯盟參數 `affiliate`（`allianceId`、`sid`、`sub3`，僅含已設定者，非機密，由 Worker 設定 `TRIP_COM_ALLIANCE_ID`／`TRIP_COM_SID`／`TRIP_COM_SUB3` 提供），供前端在 LINE 內組出同一個 Trip.com 網址，ADR 0015） |
| | `GET /flights/go` | 公開端點：校驗航班查詢參數（`origin` 須為 `TPE`／`KHH`，`outDate` 與 `inDate` 必填且返程不早於出發；只有來回票）並 `302` 導向對應語言的 Trip.com 搜尋頁（`zh-TW` → `tw.trip.com`，`en` → `www.trip.com`；無開放轉址風險）；同時設定 `Allianceid` 與 `SID` 時才附加 `Allianceid`、`SID`、`trip_sub1`，以及（若已設定）`trip_sub3`，缺任一必要者則一律不附加。供外部瀏覽器與舊連結使用；LINE 內僅在每日資料尚未載入或改用精選參考清單、拿不到聯盟參數時才經過此端點（以免丟失聯盟參數），其餘情況不再經過 |
| **Offers** | `GET /offers` | 公開端點：取得當日（台灣時間）仍在有效期內的好康列表與最後更新時間；附帶 `Cache-Control: public, max-age=min(300, 距離台北午夜秒數)`，避免跨日後提供前日資料（ADR 0019） |
| **LINE** | `POST /line/webhook` | 驗證簽章，被動回覆圖文引導與說明 |

### 5.2 每日維護 (Cron)

每日拆分為三條獨立 Cron 排程：`30 16 * * *`（台灣時間 `00:30`）依序執行「清除過期資料 ➔ 結清待處理的帳號清理與未完成的 `Merge` 群組帳本任務 ➔ 更新參考匯率」，`0 22 * * *`（台灣時間 `06:00`）執行「更新每日店家好康 (`refreshOffers`)」，`0 0 * * *`（台灣時間 `08:00`）專責執行「更新每日便宜航班 (`refreshDailyFlights`)」（未指定 Cron 之手動測試則依序執行全部步驟）；每日航班同步完全在 Worker Cron 內以純 TypeScript `fetch` 呼叫 SerpApi 完成，每次 Cron 觸發都會執行（無略過視窗），沒有 GitHub Actions 同步工作流程、Python 轉接器、Travelpayouts 或第二階段驗證（ADR 0013，取代 ADR 0006／0008／0010／0012）；另提供本機維運腳本 `apps/worker/scripts/sync-daily-flights.ts` (`SERPAPI_KEY_SHORT=... SERPAPI_KEY_LONG=... SERPAPI_KEY_LONG2=... pnpm --filter @split/worker sync-flights -- --dry-run` 或 `-- --remote`) 供開發者隨時手動抓價並寫入本機或遠端 D1：只跑三把 Explore 金鑰負責的查詢（缺哪把就略過哪個角色，與 Cron 相同），以目標 D1 內仍有效的 Baseline 評分，**不會**補抓 Baseline（只有 Cron 與 `seed-baselines` 會）。

* **refreshDailyFlights**：使用四把依角色分開的 Worker 密鑰（ADR 0014、0016、0020，取代 `SERPAPI_KEYS`），每把每天最多 8 次查詢（31 天的月份共 248 次，在免費方案每月 250 次之內）：`SERPAPI_KEY_SHORT`（短程 Explore 查詢）、`SERPAPI_KEY_LONG`（長程 Explore 查詢）、`SERPAPI_KEY_LONG2`（混合補掃金鑰，角色 `long2`：補掃長程其餘月份與短程日本／高雄加強查詢，ADR 0020）、`SERPAPI_KEY_BASELINE`（Baseline 查詢）；只放在 Cloudflare Worker secrets／本機 `.dev.vars`，不得寫入程式碼、測試、文件或日誌。**各角色只用自己的金鑰，不共用、不互借**：某角色的金鑰缺漏、空白，或回應 401／403／429 或「搜尋額度用盡／金鑰無效」時，該角色在本次執行其餘時間一律略過並記一行日誌（只記角色，不含金鑰），其他角色照常執行、整次同步不失敗。每次執行依序送出 `google_travel_explore` 查詢，一律 `type=1`；不限月份的查詢送 `stops=3`（最多轉機 2 次，讓 Google 回傳最多 2 轉中最便宜的票，ADR 0016），限定月份的查詢不送 `stops`（Explore 同時收到 `stops` 與 `month` 會回空結果，2026-11-26 實測）、短天數查詢帶 `travel_duration=1`（3–4 天短旅）、`currency=TWD`、`hl=en`、`gl=tw`、來回票。松山 `TSA` 不再查詢（ADR 0016），也不再是有效出發地（`GET /flights/go` 會拒絕；已存的舊 `TSA` 票價在回應與合併時略過）。未來 5 個月 (`m1..m5`，永不選當月) 依 `epochDay % 3`（`slot 0, 1, 2`）由近到遠固定 3 天輪掃一圈：
  - **短程（`SERPAPI_KEY_SHORT`，每天 8 次）**：每日固定 5 次（`TPE` 與 `KHH` 亞洲、`TPE` 與 `KHH` 日本 `/m/03_3d`、`KHH` 南韓 `/m/06qd3`）+ 依 `slot` 輪掃 3 次（Slot 0：`TPE` 亞洲 `m1`、`m2` 與 `TPE` 韓國 `m1`；Slot 1：`TPE` 亞洲 `m3`、`m4` 與 `TPE` 韓國 `m2`；Slot 2：`TPE` 亞洲 `m5`、`TPE` 韓國 `m3` 與 `TPE` 亞洲 `travel_duration=1`）。
  - **長程（`SERPAPI_KEY_LONG`，每天 8 次）**：每日固定 5 次自 `TPE` 查歐洲 (`/m/02j9z`)、北美 (`/m/059g4`)、大洋洲 (`/m/05nrg`)、中東 (`/m/04wsz`，含土耳其) 與加拿大 (`/m/0d060g`) + 依 `slot` 輪掃 3 次（Slot 0：歐／美／澳 `m1`；Slot 1：歐／美／澳 `m3`；Slot 2：歐／美／澳 `m5`）。
  - **補掃金鑰（`SERPAPI_KEY_LONG2`，每天 8 次，方案 1）**：每 slot 含 5 次長程月掃 + 3 次短程日本／高雄加強（Slot 0：歐／美／澳 `m2`、中東 `m1`、加拿大 `m1` + `TPE` 日本 `m1`/`m2`、`KHH` 亞洲 `m1`；Slot 1：歐／美／澳 `m4`、中東 `m2`/`m3` + `TPE` 日本 `m3`/`m4`、`KHH` 亞洲 `m2`；Slot 2：加拿大 `m2`/`m3`/`m4`、中東 `m4`/`m5` + `TPE` 日本 `m5`、`KHH` 亞洲 `m3`、`TPE` 日本 `travel_duration=1`）。不再送出長程 `stops=1` (`nonstopOnly`) 專用查詢（ADR 0020）。
  單一查詢失敗（逾時、5xx、無結果）只略過該查詢。日誌只記錄狀態與角色，不含金鑰或含金鑰的網址（錯誤只記錯誤類別）。

  收錄規則（ADR 0020，只收錄真實折扣票）：目的地須為手工維護的精選目的地目錄 (`DESTINATION_CATALOG`，159 個機場、約 149 個城市、45 個國家，其中日本 25、韓國 5、東南亞 15、中港澳 11、歐洲 37、北美 44、大洋洲 16（含關島、帛琉與塞班）、中東 6 個機場；紐華克 `EWR` 與甘迺迪 `JFK` 同屬紐約城市卡、羅德岱堡 `FLL` 與 `MIA` 同屬邁阿密城市卡；不收莫斯科（ADR 0016）；每筆具中英文城市與國家名、國旗、同城共用城市代碼、地區、機場時區，以及**選填**的靜態備援基準價 `baselineTwd`，並有目錄完整性測試)，未列入的機場一律丟棄；必須有回程日且回程晚於出發日（僅來回票）；出發日介於**明天（含）至今日起 6 個月（含）**；轉機次數 `< 3`（3 次以上排除；不限月份的查詢已帶 `stops=3`，限定月份的查詢靠此條排除）；同一（出發機場 × 目的地 × 出發日）只保留最便宜者。之後在評分與 Baseline 補抓後套用**折扣門檻**：必須有有效 Baseline、票價嚴格低於 `typicalLowTwd`（`priceTwd < typicalLowTwd`）且相對典型區間中位數 `mid = (typicalLowTwd + typicalHighTwd) / 2` 的四捨五入折扣 **≥ 15%** 才收錄入庫；沒有 Baseline、位於或高於 `typicalLowTwd`、或低於中位數不到 15% 者一律不收錄。取消原 ADR 0016 的獨立「直飛票價」查詢與 +20% 並列去重（一般查詢抓到的直飛特價仍正常帶 `transfers: 0` 與「直飛」標籤收錄）。

  航空公司：`airline_code` 為單一 IATA 代碼時存為 `[code]`；為 `"multi"` 且帶有合併的 `airline` 字串（如 `Jetstar and Peach Aviation`、`Air India, EVA Air, and Etihad`）時拆成各家航空，已知名稱對應為 IATA 代碼、未知名稱原樣保留為字串、去除重複並保留順序，絕不儲存 `"multi"`；完全沒有航空資訊的票價略過。評分對照該航線的**典型區間**（`typicalLowTwd` 與 `typicalHighTwd`，來自 Google Flights `price_insights.typical_price_range`，以基準價探測日期於消化日後約 30 天、往後調至下一個週二至週四出發並於 6 晚後返程的平日樣本抓取，若期間與年底（`12/20–1/5`）或農曆春節（前後 7 天）重疊則逐週後延直到避開；台灣一般國定連假**不在排除範圍內**，每航線快取 30 天於 `flight_baselines`，見 ADR 0018）：僅當 `priceTwd < typicalLowTwd` 時計算折扣 = `round((mid − 票價) / mid × 100)`（`mid = (typicalLowTwd + typicalHighTwd) / 2`，上限 99、下限 0），≥40% 為 `steal`、15–39% 為 `below_market`、其餘 `normal`（不收錄）。基準兩層解析：(出發地, 目的地) 的 D1 快取 → (`TPE`, 目的地) 的 D1 快取；**兩者都沒有就沒有基準價，該票價不收錄（精選參考票價 fallback 看板一律回傳 `discountPct: 0` 與 `normal`，不顯示任何 Deal Signal）**。**Baseline 補抓**：每日同步在折扣過濾前，針對本次通過結構條件後的**掃描航線**（出發地 × 目的地）中沒有有效 Baseline 的航線，用 `SERPAPI_KEY_BASELINE` 送出最多 8 次 `google_flights` 查詢；從未有過 Baseline 的航線優先於已過期者，同組內 `TPE` 優先。一筆 Baseline 有效 30 天，過期後重抓（約 160 條航線每月約 160 次查詢）；本次補抓到的 Baseline 立即用於**同一次**評分與折扣門檻。沒有 Baseline 金鑰、金鑰被拒，或單一查詢失敗／沒有區間的回應，都不寫入、不影響其他航線，下次再試。種子與刷新工具：`pnpm --filter @split/worker seed-baselines`（50 條核心航線，皆自 `TPE` 或 `KHH` 出發，使用 `SERPAPI_KEY_BASELINE`，`--dry-run` / `--remote`）；預設只補目標 D1 內沒有 30 天內 Baseline 的核心航線（先讀 D1，每條一次請求，與 Cron 共用同一把金鑰的額度），`--all` 則 50 條全部重抓，另支援 `--before=YYYY-MM-DD` 重刷指定日期前的舊基準。

  寫入、72 小時滾動保留與可用性（ADR 0020）：票價以穩定鍵 `origin-dest-outDate`（小寫）儲存。只要本次有任何查詢獲得 SerpApi 回應，就在**單一原子 D1 批次**內將今日合格票價與既有的 `daily_flights` 列進行滾動合併，並更新 `daily_flights_runs` 完成標記：
  - 若本次掃描有涵蓋某個 `(origin, dest, outDate)`（無論該票價今天有沒有通過折扣門檻）：今天合格則以新價覆寫並重設 `created_at` 與 `digest_date`；**今天若已漲回不符門檻則立即從看板移除（不保留到 72 小時）**。
  - 本次未重新掃到該 `(origin, dest, outDate)` 的既有票價：若仍在 **72 小時（`72 * 3,600,000` ms）** 內、出發日仍在明天至 6 個月內、且以目前有效 Baseline 重算仍達折扣門檻，則保留原 `created_at` 與 `digest_date` 續留看板；超過 72 小時、已過期、舊格式無折扣列或不再達標者一律淘汰。
  - 若合併後 0 筆合格票價，仍寫入空的 `daily_flights` 與完成標記（真實空看板，`GET /flights/daily` 回傳 `items: []`、`isFallback: false`）；若沒有任何查詢獲得回應（Explore 金鑰皆未設定或被拒、上游故障）則完全不寫入，既有票價與標記維持至滿 **72 小時**，超過 72 小時一律視為資料不可用，回傳精選參考票價 (`isFallback: true`)。票價分塊寫入 `daily_flights`（每次最多 8 列以符合 D1 綁定參數上限）。`GET /flights/daily` 讀取 `created_at` 在 72 小時內的列並於公開邊界再次套用出發窗口（明天至 6 個月）與 `tag !== "normal"` 過濾，無論資料來自 D1 或精選參考票價 fallback，快取票在跨日後若已成為今天或超出窗口一律不回傳。

* **M-1 過期資料**：清除已過期的登入狀態、過期的連結碼與舊的限流計數。
* **M-2 舊預留**：超過 24 小時仍為「待處理」的群組預留，只有在群組帳本（權威來源）回覆該使用者不是有效成員時才刪除。
  - 回 204（仍在群組）：保留並改為「已生效」，避免同步延遲的列長期占據清理名額。
  - 帳本無法回答（錯誤或逾時 5 秒）：保留，留待下次。
  - 每次最多檢查 100 筆，由舊到新；任何一筆失敗都不得中斷整個每日排程。
  - 理由：誤刪仍有效的預留，會讓之後的帳號刪除略過該群組的凍結與匿名化，也會少算群組上限。

---

## 6. 前端規格與畫面校準 (Frontend & Screen Specs)

* **導覽結構**：
  - 手機端：底部導覽（首頁、`機票 /flights`、＋記一筆、`好康 /offers`、設定；`/stats` 永久轉址至 `/offers`）。「機票」採用與首頁／設定一致的 `currentColor` 圓潤線條＋選中半透明填色雙態圖示（`CuteFlightsIcon`），並於圖示右上角標示輕柔 `BETA` 迷你膠囊（不撐高導覽列）；點擊切換至 `/flights` 每日便宜航班看板。「好康」採用標籤雙態圖示（`CuteOffersIcon`），點擊切換至 `/offers` 每日店家好康看板。
  - 桌面端：響應式左側欄雙欄佈局（共用相同路由與狀態，側欄顯示「小芽 / Sprout」品牌、`機票 /flights` 導覽連結及右側 `BETA` 膠囊與 `好康 /offers` 導覽連結）。
  - 登入後首頁呈現：無任何群組時（`groups.length === 0`）顯示「快速開始」兩張卡片（左卡「快速分帳」、右卡「今日低價機票」搭配小芽登機證徽章 `CuteTripPlaneIcon` 與 `BETA` 膠囊，不含「連假」字樣），群組建立／列表區塊正下方顯示「今日好康」卡片（僅從具 **Offer Category** 的追蹤品牌挑選：`Ending Soon` 優先，否則取最新一筆，絕不挑選僅屬買一送一的館外品牌；左側 56px 商品縮圖（缺圖時退回品牌晶片）、`今日好康` 標籤與 `Ending Soon` 橘底膠囊、單行「品牌 · 標題」與右側「看全部 ›」連結至 `/offers`；無可顯示資料或請求失敗時靜默隱藏而不影響首頁），其下搭配「今日低價機票跑馬燈」；**一旦建立或加入群組（`groups.length > 0`），自動隱藏「快速開始」兩張重複卡片，改於「待結算的群組」下方依序顯示「今日好康」卡片與「今日低價機票跑馬燈」**（標題旁僅呈現 `BETA` 與右側「全部機票 ›」連結，下方常駐顯示每日 `08:00` 台灣時間更新說明—fallback 時附帶精選參考票價提示—展示前 8 筆高折扣精選航線，包含 SVG 國旗、橘色路線膠囊（與城市卡片相同的單一橘色）、`NT$` 強化票價與精巧 `省 X%`，支援滑鼠懸停／聚焦暫停、符合 `prefers-reduced-motion` 時隱藏複本並退回單次靜態橫滑，點擊直達比價頁（磚與 `/flights` 共用同一個 `FlightBookAnchor`，LINE 內外行為一致）或前往 `/flights`）。建立群組表單專注於分帳群組建立，並移除介面上的「保養中」紅色標籤與 `旅遊 (保養中)` 選項。
* **每日便宜航班看板 (`/flights`)**：
  - 權限：支援**未登入訪客**與**已登入使用者**存取。已登入者包覆於 `AppShell` 內；未登入者的頂部區塊採三列看板頁首（見下「頂部區塊」）：頂部列左為 40px 小芽吉祥物連結（僅圖示、無文字品牌字樣，無障礙標籤為「小芽」，連回 `/` 登陸頁），右為 `EN`（語系切換鈕）與綠色實心「登入」膠囊（外觀高 40px、觸控 ≥ 44px）；第二列為看板標題 `今天想飛去哪？` 加 `BETA`；第三列為更新說明。不再有地球圖示、墨黑登入鈕或另外的標題卡片。
  - 頂部區塊（薄荷底 `#F3FAF6`；看板字型僅 Noto Sans TC 400／500／700／800／900，首頁跑馬燈除外）：**共用看板標題區塊**（`FlightsTitle`，於已登入 `/flights`、未登入 `/flights` 與登陸頁看板共用）：單行不折行的 800 字重標題 `今天想飛去哪？`（約 26px；登陸頁看板為 22px），其中 `去哪` 以柔薄荷螢光筆底線標示（`linear-gradient(transparent 60%, #D3EBDF 60%)`），緊貼標題右側為琥珀色實心 `BETA` 膠囊（`#FEF3C7` 底、`#92400E` 字、10px／700、字距 `.06em`）；英文標題為 `Where to fly today?`（`fly` 標示，22px，窄螢幕可折行）。更新說明為 `● 每天 08:00 更新`（8px 綠點加 3px 淡綠外圈，13px 灰字；英文 `Updated daily at 8 AM`）。**未登入 `/flights` 的頁首**上方為獨立頂部導覽列（左為 40px 小芽吉祥物連結，僅圖示、無文字品牌字樣、連回 `/`，右為 `EN` 白底 1.5px 細框膠囊與 `登入` 綠色實心膠囊、白色粗體字、柔綠陰影；兩者外觀高 40px，並以偽元素擴增為 ≥ 44px 點擊區），其下為標題與更新說明。**已登入 `/flights`** 沿用 AppShell 導覽，僅顯示標題列與更新說明列（無吉祥物、`EN`、`登入`）。**頁面頂部沒有地區頁籤**（目的地區域改在篩選抽屜內選擇，見下）。**沒有來回／單程切換**：每日航班只顯示來回票（ADR 0013），頁面上不再有 `來回 ｜ 單程` 分段控制或單程空狀態。第 1 排左側為 `{N} 筆` / `{N} fares`（`N` 為目前顯示的**票價筆數**，非城市數；沒有任何排序按鈕），右側為白底 1.5px `#A9D6C1` 細框 `篩選` 按鈕（綠色 700 字、篩選圖示；點擊區 ≥ 44px；任一抽屜篩選啟用時顯示綠色**啟用篩選數**徽章，計入出發地、目的地區域、出發月份、航空公司、直飛／轉機、預算）。城市卡片一律依各卡**最低價票價由低到高**排序（同價者折扣高者在前），每張卡以其最低價票價領頭（卡上折扣標記沿用該票價的折扣）；展開後各列同樣依價格由低到高；介面沒有排序控制，文案不出現「降幅」。點開 Radix `Dialog` 篩選抽屜為**底部抽屜**（手機 `< 768px`：`#F3FAF6` 底、`28px 28px 0 0` 圓角、頂部 44×5 拖曳橫條、標題 `篩選條件` 18px／900 加 44px 圓形關閉鈕、遮罩 `rgba(15,23,42,.45)`；以 `.dialog-sheet` `max-h-[82dvh]` 由底部滑入／滑出，內容區採 `min-h-0 flex-1` 捲動且頂／底部保留 `shrink-0` 與安全底邊距確保操作鈕不被手機底部導覽列裁切；桌機維持置中縮放進場），選項為膠囊（`min-h-10`、14px；選中為 1.5px 綠框、`#ECFDF5` 底、綠色 700 字，未選為白底 `#DFE9E4` 框）並於選項旁顯示**即時動態筆數**，群組依序為：出發地（`全部` 加上**看板上實際有票價的出發地**，依序為 `桃園 TPE` / `高雄 KHH`；由票價資料動態產生，沒有票價的出發地不顯示）、**目的地區域**（單選，緊接在出發地之下：`全部` / `日本` / `韓國` / `中港澳` / `東南亞` / `歐洲` / `美加` / `大洋洲` / `中東`，英文 `All` / `Japan` / `Korea` / `HK / Macau / China` / `SE Asia` / `Europe` / `North America` / `Oceania` / `Middle East`；區域依目的地所屬國家在網頁端推得：日本、韓國、`中港澳` 為香港、澳門與中國大陸、`東南亞` 為泰國／新加坡／馬來西亞／越南／菲律賓／印尼、`歐洲`、`美加` 為美國與加拿大、`大洋洲`（原 `紐澳`）為澳洲、紐西蘭、關島、帛琉與北馬里亞納群島（塞班）、`中東` 為土耳其、阿聯、卡達、埃及與約旦；未對應區域的國家（如墨西哥的坎昆與墨西哥城）只在 `全部` 下可見；每顆晶片的筆數會套用其他所有已選篩選；再點一次已選區域即清除；不再提供國家、長程地區或目的地城市篩選）、出發月份（依現有航班動態列出 `N月`）、直飛／轉機三態（`不指定` / `只看直飛` / `需轉機`；`需轉機` 為該票價的轉機次數大於 0）、航空公司（依現有航班動態列出完整中文／英文航司名稱；多航司票價的**每一家**航司都各自成為選項，選任一家即顯示含該航司的票價）、預算上限（`不限` / `$5,000 以下` / `$10,000 以下`）；不提供連假篩選與紅眼篩選。底部左為 `重設`（白底、1.5px `#CBD5E1` 細框），右為滿版綠色實心主按鈕（50px 高、柔綠陰影），即時預告符合筆數（「`查看 N 筆機票`」）。
  - **每個目的地一張城市卡片**（以**城市**為單位，同城多機場合併為一張卡，如東京成田 `NRT` 與東京羽田 `HND` 同在「東京」卡，大阪關西 `KIX` 為「大阪」；卡片標題只顯示城市名，如 `東京` / `Tokyo`，不含機場名，機場由路線膠囊顯示；看板依可用寬度自動決定欄數（`repeat(auto-fill, minmax(min(100%, 360px), 1fr))`），卡片間距 12px，雙欄僅於可容納至少 `360px` 卡片時啟用，外層與清單項具 `min-w-0`）：先依抽屜篩選（含目的地區域）取得來回票價，再依目的地分組並依最低價由低到高排列。卡片為白底**登機證卡（boarding pass）**設計（`.flight-card`，14px 圓角與細邊框陰影）：整個標頭分為左側資訊欄與右側至少 `118px` **票根存根（stub）**，以 `1.5px` 虛線與上下半圓缺口隔開（展開切換鈕包覆整個標頭，`aria-expanded` / `aria-controls`）。左側由 **40px 圓形 SVG 國旗跨兩行垂直置中**領頭：第 1 行為單行不折行城市名（`20px`／700；空間不足時先以省略號截斷）與緊貼其右的**橘色路線膠囊**（`11px`／700、字距 `.04em`、全圓角，如 `TPE ⇄ OKA`，底 `#FFEDD5`、字 `#9A3412`，所有地區與版面統一單一橘色，不折行）；第 2 行為單行精簡航空名稱（**卡片與展開列優先採用簡稱**，如 `台灣虎航`→`虎航`、`中華航空`→`華航`、多航司以 ` + ` 連接，僅名稱單獨過寬時省略號截斷；篩選抽屜仍使用完整航空名稱）、若最低價為轉機則顯示粗體琥珀色 `轉 N`（**直飛不在標頭顯示**）與暖灰小膠囊 `N 筆`（該城市票價筆數，`11px`／600）；於 390px 維持兩行標頭，窄卡片（`< 320px` 卡片寬度，相當於 `< 360px` 手機）以卡片容器查詢改為三行標頭（第 1 行城市名省略號截斷、第 2 行路線膠囊、第 3 行航司省略號截斷與轉機標記）並略縮存根字級與間距，避免自由折行、城市名或航司坍縮或與存根重疊。標頭縮放優先序為：路線膠囊機場代碼與箭頭、轉機標記與右側存根永不縮窄，城市名與航司以省略號截斷並保留至少 `2em` 可讀最小寬度，第 2 行採單行 `flex-wrap: wrap` 配 `overflow: hidden` 隱藏換至第 2 列的次要 `N 筆` 膠囊（不以固定寬度閾值裁切），於窄卡片並一併略縮存根價格字級與欄間距。右側票根存根靠右對齊顯示 `NT$` 等寬強化價格（卡片存根右欄維持至少 118px 寬度並可依內容撐開，不被左側航司名稱擠壓），下方同一列右端為折扣標記與旋轉 `18px` 下箭頭 `ChevronDown`。兩欄時同一排的收合卡片等高（底部對齊），但同排有展開卡片時，旁邊那張維持自身高度（原本位於標頭下方之獨立 `Nonstop Fare` 直飛副標題列已於 ADR 0020 移除）。點擊卡片展開、再點收合；展開時上方為具左右半圓缺口（`.flight-notch`）與虛線撕線動畫（`.flight-tear`）的抽屜面板（`.flight-panel`），依價格由低到高列出該城市**前 5 筆**票價，列間為點線，最便宜一列帶淡綠底強調；超過 5 筆時底部顯示綠色 `看全部 N 筆` 按鈕（點擊展開全部、再點顯示 `收合`；≤ 5 筆不顯示）。每列為一個外連連結，於常見手機寬度（390px）維持兩行顯示（於極窄螢幕如 320px 時，第 1 行允許直飛／轉機膠囊換至日期下方，避免擠壓或重疊右側價格欄位；於 LINE 內點擊依 ADR 0015 同步交給 `line.openExternal`，已載入聯盟參數時直開 Trip.com、否則以絕對 `/api/v1/flights/go?...` 網址轉址）：**第 1 行**顯示日期 `MM/DD–MM/DD`（零補位、en dash、無空格；當日來回為 `MM/DD`，不含日曆圖示）與**直飛／轉 N 膠囊**（`直飛`／`Nonstop` 綠膠囊、`轉 N`／`1 stop` 琥珀膠囊）；**第 2 行**單行顯示出發城市（不截斷，如 `桃園`／`高雄`）· 精簡航空名稱（僅航司名稱在過窄時截斷）；右側為價格、較小的 row Deal Signal（規則同下）與 32px 圓形外連圖示。**展開區底部不再顯示任何訂票說明腳註**（ADR 0018）。城市名一律為純城市名，機場代碼僅出現在路線膠囊。折扣標記（Deal Signal，ADR 0020，固定門檻、不隨篩選重算，卡片存根、展開列與首頁跑馬燈磚規則一致）：折扣 **≥40%**（`steal`）於卡片存根與展開列為微傾綠色實心印章（`.flight-stamp`，`bg-fl-green` 實心綠底配白字粗體 `省 X%`／`Save X%` 與白色小圓底綠色 `Flame` 圖示），於首頁跑馬燈為綠色實心膠囊；**15–39%**（`below_market`）為綠色粗體純文字 `省 X%`（無火焰圖示）；**< 15%**（含 0%，以及所有沒有典型區間基準的精選參考樣本票價）不顯示任何標記。出發地等篩選同時縮減卡片與展開後的列；某城市無符合票價時整張卡片隱藏。無任何票價符合時顯示空狀態（小芽插圖、`目前沒有符合條件的低價機票`、`重設篩選` 鈕）；切換篩選時 `<li>` 以目的地為 key 保持穩定。**動效設計（#239）**：首次進入就緒看板時播放一次登機證階梯進場動畫 `.flight-intro`（以 `--n` 節流上限 0..6，不因篩選或語系切換重播；登陸頁不對 `isPending` 樣本先行播放）；展開／收合使用 `grid-template-rows` 抽屜轉場、撕線裁切展開、缺口彈出、票列依序淡入與按壓微縮放，展開後若卡片底部超出可視底部（登入後於手機版扣除底部固定導覽列高度與安全底距，並配合 `scroll-margin-bottom`）則平滑捲動使其進入可視區；`prefers-reduced-motion: reduce` 下停用進場縮放與箭頭／抽屜／撕線／缺口過渡轉場（幾何立即切換），捲動改為 `auto`，僅保留 `120ms` 票列透明度淡入淡出（首屏 JS 嚴格維持 `<= 200.0 KB` gzipped 上限）。頁面底部顯示資料日期一行 `MM/DD 更新`，其下一行小字 `價格僅供參考，實際以訂票頁為準`（英文 `Updated MM/DD` 與 `Prices are for reference; the booking page shows the final price`；`isFallback` 為真時顯示 `參考票價 · MM/DD 更新` / `Sample fares · Updated MM/DD`，依 ADR 0007 揭露精選參考價）。英文計數使用單複數（`1 fare` / `2 fares`、`1 stop` / `2 stops`）。首頁登陸頁看板重用同一張城市卡片（價格由低到高取前 4 個城市、同樣的 Deal Signal 標記規則；一律為來回票），跑馬燈使用單筆票價精簡磚（寬 200px、白底、圓角 16px：國旗 28px 加城市名、襯線價格 28px，底列左為路線膠囊、右為折扣：≥40% 為含綠色火焰的綠色實心膠囊、15–39% 為綠色純文字、< 15% 不顯示，規則同上）。
* **UI 原語**：Tailwind CSS v4 + Radix UI (Dialog、Sheet、Select、Popover；所有對話框含 `DeleteGroupDialog`、`ConfirmSettlementDialog`、`InviteSection` QR 窗、`MembersPage` 改名／確認窗、`SignInPage` 提醒窗、`SettingsPage` 刪除確認與機票篩選抽屜皆共用 `.dialog-overlay` + `.dialog-content`，手機底部抽屜並套用 `.dialog-sheet` `280ms` / `180ms` 垂直滑入／滑出轉場)。
* **首頁呈現**：目前淨收付以使用者的偏好幣別顯示為單一數字；其他幣別依當日最新參考匯率換算後加總（僅供參考，見 ADR 0002）。取不到匯率時退回依幣別並列。群組列與結算畫面一律維持各群組的結算幣別，不換算。「待結算的群組」標題右側提供「我的群組 ›」文字連結，直接前往 `/groups`。
* **新增開銷表單**：
  - 標籤頁：僅保留「花費」與「轉帳」兩大頁籤（排除「收入」）。
  - 金額輸入框內建安全算式解析器（支援 `+`、`-`、`*`、`/`，防禦 `eval`）。
  - 幣別選單提供 `TWD`、`USD`、`JPY`、`THB`。
* **每日店家好康看板 (`/offers`)**：
  - 權限與資料管線：支援**未登入訪客**（共用 `PublicHeader`）與**已登入使用者**存取，`GET /api/v1/offers` 回傳 `Cache-Control: public, max-age=min(300, 距離台北午夜秒數)`，前端於每次繪製依當下台灣時間即時濾除過期好康並在視窗聚焦、切換可見與跨台北午夜時自動重新驗證（`OffersPage`、登入首頁與登陸頁一致）。每日排程（`0 22 * * *`，即台灣時間每日 06:00）抓取 coupondm WP REST API（`per_page=100`，17 個具 **Offer Category** 追蹤品牌分類 + 「買一送一」分類 `680788733`，共 18 次請求），還原 HTML 實體（僅允許合法 `1..0x10FFFF` 非代理碼位，無效實體解碼為空字串且單篇異常標題不中斷排程）、擷取標題與起訖日（支援 `止`、區間減去年份僅限 11–12 月跨至 1–2 月的新年跨越、`當日` 與時段形式；結束日早於發文日或開始日者一律捨棄）、清除完整 emoji 序列（鍵帽序列保留底層數字並僅移除 VS16／`U+20E3`）並以 Unicode 拉丁字母判斷中英空格、過濾每日綜合總整理與無日期／已過期文章、同篇跨分類僅入庫一次（凡帶追蹤品牌分類 ID 者一律歸入該追蹤品牌與 **Offer Category** 並設定 `isBogo`，絕不落為館外品牌；僅出現在買一送一分類且無追蹤分類 ID 者歸為無分類的館外品牌）；僅刪除結束日早於今日（台灣時間）的過期好康（不因未出現在本次回應而刪除未過期好康；即便全部分類抓取失敗，仍照常刪除過期好康並保留有效好康與最後成功更新時間），若買一送一分類失敗則保留既有追蹤品牌已知的 `is_bogo = true`，若某追蹤品牌本次抓取失敗則絕不覆寫其既有資料的品牌與分類。圖片網址於入庫前與渲染前皆驗證為 `https:` 且屬於 `i0..i3.wp.com`（`/coupondm.com/wp-content/uploads/…`）或 `coupondm.com`（`/wp-content/uploads/…`），不符合一律設為空字串改顯示品牌晶片（館外品牌使用中性晶片與原文品牌名）；熱連結附加 `?w=<px>&ssl=1` 縮放參數（圖磚 ~440、對話框 900），不設任何連出小芽的外部連結。舊個人消費統計路由／頁面與寫入投影已移除，`personal_spending` D1 資料表留待後續遷移單獨清除。
  - 版面與互動：頁面視覺無大標題（以 `sr-only` `<h1>` `好康` 供輔助技術使用）。上方篩選列一次呈現 6 顆計數切換鈕（手機端含 320px 維持 3 欄 `1.15fr 1fr 1fr` 兩列，桌機單列換行並於右側顯示 `更新於 MM/DD HH:MM`；窄螢幕標籤與計數縱向排列並允許換行，320px 中英文皆不溢出或裁切）：首位為紅色實心 `今天買一送一`／`BOGO`（`#C8312B`、不透明白字、9px `#7CC56F` 綠點；選中改為 `#9B1C1C` 並加外框環，含追蹤品牌 BOGO 與無分類館外品牌），其後為 `全部`／`All`（僅含具 **Offer Category** 的品牌，不含館外品牌）、`便利商店`／`Convenience`、`量販店`／`Hypermarket`、`超市`／`Supermarket`、`咖啡廳`／`Café`（一般選中為 `#24845E` 不透明白字，未選為白底細框；再點一次作用中分類即回到 `全部`），切換時透過 `aria-live` 區域播報結果筆數，無符合項目時顯示空狀態提示。圖磚採手機 2 欄／桌機自適應多欄白卡按鈕，含 1:1 `#F1F6F3` 完整 `object-fit: contain` 不裁切圖片區（角標與標籤不遮擋條碼圖片）、品牌晶片 + `品牌 · 分類`、2 行截斷標題，以及底部日期區間或 `Ending Soon` 橘底膠囊（剩 ≤ 3 天為 `快結束 · M/D`、當日結束為 `今天結束`）與「買一送一」粉色標籤。點擊圖磚開啟 Radix 優惠券對話框（手機滿版底色頁籤、桌機 560px 置中模態視窗；圖片區於捲動內容區內以完整寬度依原比例高度顯示以利條碼掃描，不以最大高度縮窄寬度；支援關閉鈕、Esc、真實歷史 `popstate` 返回手勢與背景點擊關閉並將焦點還原至觸發圖磚；`prefers-reduced-motion: reduce` 時完全移除開啟／關閉／淡入淡出動畫）。
* **靜態登陸頁 (`/`)**：未登入訪客訪問根路徑 `/` 時載入清透薄荷晴空漸層雙核心形象首頁——頂部導覽列僅留品牌 `小芽`、語言切換與**全頁唯一**的「登入」入口（移除重複的「低價機票」鈕）；Hero 標題採一般無襯線 `font-black`（不用襯線字型，中英一致，390px 至多兩行）「搶低價機票、撿日常好康，出遊好分帳。」；Hero 區塊採手機 `grid-cols-1` 搭配子容器 `min-w-0` 防窄螢幕溢出，左側精簡為大標題、單行流程條（「挑機票 · 撿好康 · 回小芽分帳」，360px 窄螢幕仍維持單行）與並排雙 CTA（實心綠「逛機票看板」+ 細框「逛好康」）；右側依序呈現互動式「即時浮動特價機票看板」（共用看板標題區塊、4 張與 `/flights` 相同的城市卡片，看板底部顯示 `MM/DD 更新` 與「查看更多精選航線 →」入口）、「今日好康」精選區塊（於有分類好康時依開始日由新到舊選出各 **Offer Category** 最新 1 筆共至多 4 筆圖片磚，手機 2×2／桌機 4 欄並排，點擊直接開啟優惠券對話框，右上方附「逛全部好康 →」前往 `/offers`，無資料時隱藏）與分帳收據預覽卡片；頁尾僅保留服務條款與隱私權政策連結；登入後自動轉跳進入 App 首頁。

* **LINE 開銷與款項分享**：結算頁「通知款項」只在 LINE SDK 確認頁面位於支援的聊天室且使用者已授權 `chat_message.write` 時顯示「當前對話框」。按下會直接發送結算卡。LINE 的收件人選擇器可用時，「通知好友」與「透過 LINE 分享」用它發送卡片，其他環境則從使用者點擊的連結開啟 LINE 純文字分享。結算頁可複製包含金額及成員專用結算連結的分帳訊息。傳送或開啟選擇器失敗時保留頁面，並提示複製訊息。

### 6.1 寫入後的畫面反應 (Write Latency & Optimistic Updates)

原則：使用者按下送出後，畫面不等「重新抓取」；金額相關的畫面只在伺服器確認後更新，例外是記錄或撤銷結算：只按該筆金額精確移動付款人與收款人的餘額（見 W-4 與 ADR 0004）。每一條都有編號，程式碼審查以此為準。

* **W-1 不等重抓**：刪除支出、撤銷結算、刪除群組、建立群組、加入群組成功後，立刻放行（跳轉或解除按鈕），重新抓取在背景進行。成員的連續修改各自退回失敗的那一筆，並等同一群組最後一筆修改完成後才重新抓取，避免較早回覆蓋掉仍在等待的修改。
* **W-2 新增支出**：表單結構為「日期與行程」置頂於「金額」之上；金額輸入框下方提供 `+1000, +500, +100, +50, +10, +5, +1` 快捷增額橫向按鈕列；在支援的 LINE 對話框環境下，「發送當前對話框」勾選膠囊位於「分帳方式」標題列右側。按下儲存立刻跳到群組頁，以儲存中的列顯示（見 W-6）。分享卡與 LINE 對話框傳送在背景進行，結果出現後以提示呈現；傳送失敗要讓使用者看到。進入新增頁時先預取邀請連結（盡力而為，失敗不影響）；同時間只發一個「確保邀請」請求。
* **W-3 背景分享結果的暫存**：背景結果以支出 id 暫存在記憶體，不放進路由狀態或查詢快取（兩者會被存到歷史或本機）。頁面離開或失敗時都要清掉；重新整理後不再顯示提示。登出（主動或重新整理權杖被拒）時，一併清除等待中的分享與「剛儲存」提示；若分享仍在等待邀請連結，登出後不得開始傳送至 LINE 對話框，已發出的傳送無法撤回，但遲到結果不得再顯示提示。
* **W-4 撤銷結算（先改再問）**：只在該筆結算為「已確認」時，按下即把付款人餘額減、收款人餘額加該筆金額，並把該列標成已撤銷（按鈕消失，防止重複撤銷）。伺服器回覆後以其回傳的結算取代；失敗則只退回這一筆撤銷（反向套回目前的餘額，並把該列改回已確認）並顯示錯誤，不還原舊快照，期間完成的其他付款會保留；若伺服器的最新結果已在退回前取代了畫面上的數字，就以伺服器的為準、不再退回；記錄付款失敗的退回方式相同。失敗後仍向伺服器重新取得餘額與列表，以免畫面與伺服器不一致。
* **W-5 刪除支出（先改再問）**：按下「刪除這筆」立刻回到群組頁，該筆在列表中隱藏，直到伺服器回覆；期間重新抓取列表也不會讓它重現。餘額與列表上方的累計金額不預先調整，等伺服器確認後重新抓取。失敗時該筆重新顯示，群組頁顯示「刪除失敗，這筆開銷已放回：原因」，可關閉；失敗訊息只顯示在發生的那個群組，登出時清除，且不得存入持久化的查詢快取。確認鈕連按只送出一次刪除。
* **W-6 儲存中的列（新增與編輯支出）**：按下儲存立刻回到群組頁（編輯則回到詳情頁），群組帳目最上方出現一列「儲存中…」（名稱、金額）。餘額與總額不預先調整，等伺服器確認。成功後該列被真正的列取代；編輯中的原列在期間被該列取代。失敗時該列留在原處，顯示原因，提供「重試」與「放棄」；編輯的「儲存中」或失敗列同時顯示在回到的詳情頁上方；每次編輯各自一列，不互相覆蓋；重試沿用同一個 `Idempotency-Key`，不會重複記帳。「儲存中」列不得存入持久化的查詢快取，登出（含主動登出）時清除（背景分享與提示亦依 W-3 清除），且登出前送出、登出後才回覆的寫入結果一律忽略（不寫入快取、不顯示提示）；登出時仍在等待回覆的任何寫入都會被作廢，其回覆不會寫入快取；登出（含重新整理被拒而自動登出）後不會用新帳號的權杖重送舊帳號的請求；離開群組頁後，該群組遲到的分享結果不會顯示在別的群組上。編輯沒有防重複鍵：若伺服器已套用但回覆遺失，重試會遇到版本過期（EDIT_CONFLICT），此時重新讀取該筆，內容與我們的修改完全相同就視為成功，不同（例如別人另外改過）則顯示衝突，需放棄後重新編輯；已知限制：背景分享結果與「剛儲存」提示自建立起 60 秒內無人取用就丟棄，但已被群組頁取用的分享結果，完成時一律顯示（每筆支出各自一個提示，一次只顯示一個，前一個消失後才輪到下一個，不互相遮住）；伺服器已存好但回覆未到時重新抓取列表，可能暫時同時看到「儲存中」列與真正的列。
* **W-6a 建立與加入群組**：按下送出後，畫面立刻顯示全螢幕的「建立群組中…」／「加入群組中…」（模態對話框：焦點留在其中，背後的頁面、導覽與認領對話框對鍵盤和輔助技術隱藏，Esc 與點外面都不能關閉），不顯示預先猜測的結果；伺服器回覆後才進入群組。失敗時回到原表單（認領時回到認領對話框內）並顯示原因，輸入不丟失。等待期間返回鍵與頁面連結不會離開（伺服器回覆後才導向）。等待超過 20 秒，畫面加上「還在處理，結果還不確定」與「先離開」按鈕，按下回到群組列表（建立與加入相同）；離開後若請求才成功，群組只會在背景加進列表快取，不自動導向、不跳提示；不設傳輸逾時，因為放棄請求不會取消伺服器已做的事，會造成重複建立。失敗後鍵盤焦點回到等待前的按鈕（認領時為「確認認領」）。建立群組成功後進入成員與邀請頁，成員名單直接用伺服器剛回覆的建立者填入，不再等第二次請求；該頁在剛建立時多一個「回到首頁」連結（一般進入不顯示）。
* **W-7 登入金鑰下載失敗**：Google 與 LINE 的金鑰下載失敗不得被快取；下一次登入可立刻重試。找不到金鑰編號時才重新下載，且同一供應商 60 秒內至多一次。
* **W-9 設定頁的人物卡與登入方式**：
  - 名稱與頭像固定跟著 User 最早綁定的 Identity（Profile source），與群組裡看到的一致。只有 Profile source 登入時才更新 `users.display_name`／`picture_url`；用另一個方式登入只更新該方式自己的信箱。`GET /me` 的 `signedInWith` 是「這個 session 登入時用的方式」：登入時寫進 `sessions.provider` 與 access token 的 `prv`，refresh 換發新 token 時沿用，所以別的瀏覽器或裝置用另一種方式登入，不會改變這個 session 看到的值；LINE 與 Google 可以各在不同瀏覽器同時登入。遷移（0012）之前建立的 session 沒有這個值，`signedInWith` 退回 `users.last_provider`，再沒有就用最早的 Identity，下次重新登入才有自己的值。`users.last_provider` 不再寫入。已被舊版覆蓋的帳號，等 Profile source 下次登入才換回。
  - 設定頁人物卡：名稱與頭像同上；旁邊的標籤跟著這個 session 的登入方式（綠色「LINE」或有彩色 G 的「Google」）；這個 session 是 Google 登入時，信箱以小字顯示在名稱下方，LINE 登入不顯示。Profile source 是 Google 且沒有頭像時，頭像位置顯示 Gmail 信封標誌。
  - 「登入與安全」永遠列出 LINE 與 Google 兩列，LINE 為綠點、Google 為小的 G 標誌，這一區不顯示信箱。已連結：顯示淡綠膠囊「✓ 已連結」，剛完成連結的那一刻打勾彈出一次（頁面打開時就已連結的不動）。未連結的 Google：右邊顯示「連接」按鈕（W-8）。未連結的 LINE：在外部瀏覽器右邊顯示「連接」按鈕，按下後記錄發起 `User` 並進行 LINE Login 返回設定頁（不使用連結碼）；返回時先驗證發起 `User` 仍為目前登入的 `User`（若期間切換為另一位 `User`、已登出或連結標記已過期，一律拒絕綁定並顯示翻譯錯誤訊息，且不得退回一般 LINE 登入）；若該 LINE 尚無 `User`，直接透過 `POST /auth/link/line` 綁定（`GET /me` 的 `signedInWith` 保持原本的登入方式）；若該 LINE 已屬於另一位 `User`，`POST /auth/link/:provider` 回傳需要 **Merge** 的預覽並建立 `path: "settings"` 的待確認 `Merge`，導向 `/merge` 確認頁（保留原本已登入的 Google `User` 在左，無連結碼警語與「這兩個帳號都是我本人」勾選框，「合併帳號」鈕立即可按）；若 LINE Login 失敗、取消或瀏覽器按返回從快取還原設定頁時仍有進行中的連結，返回／留在設定頁顯示相同的翻譯錯誤訊息且不做任何變更。在 LINE app 內，LINE 那列維持不變。
  - 信箱：只有 Google 的 ID token 帶 `email` 且 `email_verified` 為真時才存入 `identities.email`；LINE 一律不存。每次登入若取得信箱就更新，沒取得時保留原值。刪除帳號時隨登入方式一併刪除。不給群組其他成員看，也不用來寄信。
  - 資料遷移（0011）：刪除所有既有的 Google 綁定，這些人下次用 Google 登入時重新綁定；只靠 Google 登入的人會得到新帳號，原帳號的群組紀錄不會合併。
* **W-8 在 LINE 內連結 Google（連結碼）**：Google 不接受 LINE 內建瀏覽器登入，所以設定頁依環境分兩種。
  - 在 LINE 內、尚未連結 Google：「登入與安全」的 Google 那列右邊顯示「連接」按鈕，不顯示 Google 按鈕，也沒有額外的提示文字（按鈕本身就會前往外部瀏覽器）。按下後向伺服器要一個連結碼，用手機的外部瀏覽器開啟 `/link?code=…`。「開啟外部瀏覽器」在 LIFF（LINE app 內）用 `liff.openWindow({ url, external: true })`，因為 LINE 在 LIFF 裡不認 `openExternalBrowser` 網址參數；在沒有 LIFF 的 LINE 內建瀏覽器才改用該參數。在 LIFF 內若 LIFF 無法啟動或開啟失敗，顯示「小芽出了點狀況，請稍後再試。」，不會退回那個沒用的參數。設定頁、登入頁提示框、`/link` 頁三處都適用。
  - 不在 LINE 內、尚未連結 Google：直接顯示 Google 按鈕，成功後走 `POST /auth/link/google`。
  - 已連結 Google，或沒設定 Google 用戶端 ID：不顯示任何連結入口。
  - `/link` 頁在外部瀏覽器、未登入時，一打開就直接前往 Google 的帳號選擇頁（不必再按一次 Google 按鈕）；連結碼隨 `state` 帶去、回來時取回。每個連結碼只自動跳轉一次，按返回或 Google 拒絕後停在頁面上的 Google 按鈕。（同一套整頁導向，回到 `/google-return`。）
  - `/link` 頁不需登入。在外部瀏覽器用 Google 登入後，Google 身分掛到發出連結碼的那位使用者，並以該使用者登入，成功後進設定頁。若在 LINE 內開 `/link`（不論有沒有登入），只顯示「請用外部瀏覽器開啟」說明與「用瀏覽器開啟」按鈕（開啟目前這一頁，連結碼不變），不顯示 Google 按鈕，也不顯示登出牆。
  - 在 `/link` 頁若這個瀏覽器（不在 LINE 內）已經登入：不顯示 Google 按鈕，改顯示「請先登出」與「登出」按鈕，登出後才能用連結碼，不會在登入狀態下直接切換成另一位使用者。
  - Google 登入一律走整頁導向，不載入 Google 的腳本、不疊 Google 的官方按鈕（它是 iframe，按下的事件到不了頁面，做不出按壓回饋）：登入頁的「使用 Google 登入」與設定頁（不在 LINE 內）的「連接」是我們自己的按鈕，按下立刻縮到 92%（`press-deep`），並顯示轉圈圈與「前往 Google…」，然後整頁前往 Google 的帳號選擇頁。所有 Google 入口（登入頁、LINE 內的提示框、`/link`、設定頁兩種「連接」）同一個外觀：白底（Google 的 G 必須放白底）、一圈 Google 四色（藍紅黃綠）漸層外框、柔和的藍色光影與頂緣高光；「連接」是帶彩色 G 的膠囊、至少 44px 高。回到伺服器的固定網址是 `/google-return`（需在 Google Cloud 的授權重新導向 URI 登記 `https://split.rickchen.si/google-return`）；出發前把用途（登入＋登入後去哪、連結、完成連結碼）放進 `state`，回來後由這一頁照 `state` 完成：登入→進 `next`（只接受同站路徑）、連結→`POST /auth/link/google` 後進設定頁、連結碼→`/auth/link-code/redeem` 後進設定頁。`state` 與 ID token 都當外部輸入檢查：`state` 無法讀懂就回登入頁；ID token 的 nonce 必須是出發時存的那個，壞掉、缺 nonce、nonce 不符都當作沒拿到 token。使用者在 Google 取消或失敗，回到出發的那一頁（登入頁／設定頁／`/link?code=…`），不會卡在空白頁。所有動態遵守「減少動態效果」。
  - 前往 Google 與從 Google 回來的過程中（`/link` 跳轉前、`/google-return` 處理中），整個畫面只顯示 Google 過場：白底圓形中的彩色 G，外面一圈藍紅黃綠四色的環持續轉動，下方一行字（前往 Google…／正在登入…／正在連結…）。不先畫出 `/link` 的內容頁，也不顯示小芽載入畫面；只有確定不會跳去 Google（已跳過一次的連結碼、Google 拒絕、沒設定用戶端 ID）才顯示 `/link` 頁。「減少動態效果」時環不轉。
  - 若 Google `Identity` 已屬於另一位 `User`（且與保留 `User` 不同），`POST /auth/link-code/redeem` **不再**回傳 `IDENTITY_LINKED_ELSEWHERE` 拒絕，而是回傳需要 **Merge** 的預覽（保留的 signed-in `User` 在左、另一位 `User` 在右，含頭像、名稱、LINE/Google 標籤與各自帶入的 `Group` 列表，雙方都在的共用 `Group` 標註「將合併為同一位成員」），此時尚未建立任何綁定、未移動任何 `Group`，也**不**簽發一般 `Session`（不設 refresh cookie，不給讀取保留 `User` 資料的權限）；僅簽發限用於預覽、確認與取消（`/auth/merge`、`/auth/merge/confirm`、`/auth/merge/cancel`）的短效確認憑證，並建立短效、單次使用且綁定該確認紀錄的待確認 `Merge`（每個 `Session` 至多只保留一筆進行中的待確認 `Merge`：為同一 `Session` 建立新的待確認 `Merge` 時，會在同一筆 D1 batch 內刪除或作廢該 `Session` 較早的待確認 `Merge` 及其短效確認憑證；`GET /auth/merge` 以 `Session` 權杖讀取時僅回傳目前存活的那一筆預覽，而以已取代的舊 `Merge` ID 確認／取消、以已作廢的短效確認憑證存取，或取消／過期／確認後重複使用皆一律拒絕。取消或過期即立即使該確認憑證失效；`/merge` 不將預覽保存於路由歷史，僅在當前 `Session` 或確認憑證通過 `GET /auth/merge` 驗證後才顯示預覽與操作按鈕，若失去確認憑證、憑證失效／過期或換成其他 `Session`，一律顯示已過期合併的翻譯拒絕訊息並提供出口）。畫面顯示「合併後無法復原」、Link code 路徑警語（「如果保留的帳號不是你本人，請按取消，否則你的群組會轉移到該帳號」），且「合併帳號」鈕必須在勾選「這兩個帳號都是我本人」後才啟用。確認合併時若任一方正在刪除帳號（`MERGE_ACCOUNT_DELETION_PENDING`）、雙方已持有相同供應商（`MERGE_SAME_PROVIDER`，含並行確認與一般身分綁定在提交邊界檢查的重複供應商限制）、仍有尚未完成初始成員索引重投之未刪除 `Group`（`MERGE_BACKFILL_PENDING`，保留待確認 `Merge` 供維護完成後重試），或待確認已過期／已用過／不屬於該 `Session`（`MERGE_PENDING_INVALID`），一律以對應翻譯訊息拒絕；若在設定頁路徑等待確認回覆期間使用者主動登出，遲到的確認回覆不得恢復登入狀態；確認成功後才為保留方簽發一般 `Session`（含 refresh cookie），保留簽發 Link code（或設定頁連接）之 `User` 的設定與 `Profile source`，於同一個交易內擷取所有受影響的 `Group`（含帳本維護之含 `Former Member` 成員索引及並行加入／建立的預留，並保留尚未重投前之既有 `Group` 透過每日維護進行一次性冪等帳本重投以補齊歷史 `Former Member`）並排入群組帳本待合併任務，再重指預留、結束另一位 `User` 的所有 `Session` 並刪除該 `User`（即使有 `Group` 帳本清理尚未完成或持有未帶 `sid` 的舊權杖，被刪除或被合併的 `User` 在所有群組列表與群組讀取（含成員、支出、餘額、結算、撤銷結算、行程）、邀請預覽與加入以及即時 WebSocket `/groups/:id/live` 一律被拒絕並關閉／靜音其連線；`group_member_summary` 一律由 `Group` 帳本重新投影，不直接改寫 D1；尚未完成投影前，待合併任務維持保留 `User` 的群組可見性，且帳本封鎖已合併帳號之進行中加入／認領；任務結清且帳本確認保留方無該群組座位時，才依原始時間戳釋放被拒絕的轉移中待處理預留，真實座位與未結清任務保留預留）；若一筆寫入在 `Merge` 提交前已通過群組寫入閘門，該寫入仍可先於帳本執行該 `Merge` 前完成提交，隨後由帳本依序執行的 `Merge` 將其異動一併重指並吸收給保留方；若雙方同在一個共用 `Group` 中，則將兩個 `Member` 合併為保留方的 `Member`（`Balance` 為兩者加總、其他 `Member` 的 `Balance` 維持不變且不通知其他 `Member`；任一方為 `Admin` 即為 `Admin`、任一方為啟用狀態即為啟用狀態，並保留原暱稱；若被合併方為 `Former Member`，同樣合併其歷史紀錄並移除重複座位），雙方在同一筆 `Expense` 的付款行加總為一行、同時列於分攤名單之 `Expense` 改寫為保留原分攤金額的自訂金額（`exact`）`Split method`（僅單方在內則維持原 `Split method`）、刪除兩人之間的 `Settlement` 並重指與其他 `Member` 的 `Settlement`，並將另一位 `Member` 建立的 `Expense`（含處理衝突的 `Idempotency-Key`）與 `Placeholder Member` 重指給合併後的 `Member`。以上合併逐一對受影響之 `Group` 帳本執行（`Group` by `Group`，具冪等性：對已完成的 `Group` 重複執行不會改變版本號 `rev` 或任何 `Balance`，且必須等到該群組的 D1 投影實際完成才視為完成）；確認當下只執行本次 `Merge` 產生的任務，不會被舊的失敗任務餓死。若其中某個 `Group` 帳本或其投影在確認當下失敗，其餘 `Group` 仍正常完成，未完成之 `Group` 會保留其持久化待合併紀錄（無到期清除，直到每個受影響的 `Group` 都完成並投影後才會移除），在 `Group` 列表（`/groups`）、首頁待結算群組、群組頁（`/groups/:id`）以及 `Merge` 畫面（待確認預覽或確認後尚有未完成 `Group` 時）皆標示為「合併中」（`merging: true`），並於群組帳本提交邊界與路由層對所有寫入操作（支出、結算、行程、成員／邀請異動、群組設定／刪除，以及該群組任一有效 `Member` 的帳號刪除 `DELETE /me`）一律回傳 `409 GROUP_MERGING` 翻譯訊息拒絕，直到下一次每日維護（`30 16 * * *`，失敗任務會延後重試順序以免阻擋後續健康群組）重試並完成投影後才恢復寫入並顯示合併後的 `Member`；若全部 `Group` 皆在確認時完成則直接導向設定頁（顯示已連結 LINE 與 Google）；按取消會刪除待確認 `Merge` 並使確認憑證失效，成功後設定頁路徑回到設定頁、連結碼路徑回到登入頁（雙方資料完全不變），若取消失敗則留在確認頁並顯示翻譯錯誤訊息。
  - 連結碼：128 位元以上隨機、5 分鐘有效、只能用一次、資料庫只存雜湊；每位使用者同時只有一個，再要一個就取代舊的。無效、過期、用過一律回 `LINK_CODE_INVALID`（422），不區分原因。
  - 先驗 Google ID token，再消耗連結碼；ID token 無效時連結碼保留可再用。連結碼消耗後若使用者已有 Google 且未進入 Merge 流程（`PROVIDER_ALREADY_LINKED`），連結碼仍已作廢，需回 LINE 重新取得；任何失敗都不建立新使用者。
  - 登入頁在 LINE 內且有設定 Google 時，Google 按鈕外觀與 LINE 外相同（白底「使用 Google 登入」）。按下去不啟動 Google 登入，而是跳出提示框：標題「請用外部瀏覽器登入 Google」，說明 Google 不允許在 LINE 內建瀏覽器登入，按鈕「取消」（關閉）與「用瀏覽器開啟」（依上方「開啟外部瀏覽器」規則，在手機瀏覽器開啟目前這一頁，網址多帶 `google=1`）。外部瀏覽器（不在 LINE 內、有設定 Google）看到登入頁的 `google=1` 時，不先畫出登入頁，直接顯示 Google 過場並前往 Google 的帳號選擇頁（不必再按一次 Google 按鈕），登入後回到網址中的 `next`（只接受同站路徑）；同一個 `next` 在同一個分頁只自動跳轉一次，Google 拒絕或按返回後停在有 LINE 與 Google 兩顆按鈕的登入頁；在 LINE 內或沒設定 Google 時忽略 `google=1`。提示框用專案的 Radix 對話框：Tab 不會跑到背景、按 Esc 或「取消」關閉，關閉後焦點回到 Google 按鈕。不在 LINE 內時按鈕行為不變，不出現提示框。
  - 在外部瀏覽器綁定完成後，回到 LINE 內的設定頁（頁面重新變成可見）時，重新讀取 `GET /me`，只更新「登入與安全」的已連結清單；人物卡不變（仍是這個畫面這次登入的方式）。只在設定頁生效、不輪詢，沒有額外提示；讀取失敗就保持原樣，下次切回來再試。
  - 範圍：過期連結碼與過期待確認 Merge 由每日清理刪除（M-1）。

---

## 7. 測試架構與自動化驗收 (Testing Strategy)

1. **純金流引擎 (Vitest + Property-based Tests)**：
   - 驗證恆等式：分攤加總必等於支出總額；全組餘額加總恆等於 0。
   - 100 元 3 人均分必定為 `34, 33, 33`。
2. **D1 資料庫整合測試**：
   - 使用 `@cloudflare/vitest-plugin` 於本機記憶體版 D1 執行 Migration。
   - 驗證 `batch()` 失敗時完全 rollback、`Idempotency-Key` 冪等性。
3. **端對端 E2E 測試 (Playwright)**：
   - 覆蓋三大黃金路徑：登入 ➔ 記一筆 ➔ 結算付款。
   - 內建一條硬性驗收：斷言「測試登入捷徑路由」在正式環境設定下必定回傳 404。
4. **CI/CD 門禁 (GitHub Actions)**：
   - 每次 PR 強制跑 `tsc`、`lint`、單元與資料庫測試、`gitleaks` 密鑰掃描。

---

## 8. 交付階段與實作順序 (Delivery Order & Milestones)

* **Phase 1: 共享核心與資料層 (Shared Core & DB)**
  - 建立 pnpm monorepo 與 TypeScript 嚴格環境。
  - 實作 `packages/shared`：Zod Schema、確定性零頭分配演算法、Web Worker 還款搜尋引擎與完整屬性測試。
  - 設定 Drizzle ORM 與 D1 SQLite 表結構 Migration。
* **Phase 2: 後端 API 與身分認證 (Worker Backend & Auth)**
  - 實作 Hono 核心框架、Error Handling 與 Idempotency 中介軟體。
  - 實作 Google SSO 與 LINE LIFF ES256 Token 驗證及 Session 輪轉機制。
  - 完成 Groups, Expenses (`D1.batch`), Balances, Settlements, Stops API 端點與整合測試。
* **Phase 3: 前端介面與全端串接 (React SPA Frontend)**
  - 搭建 Vite + React 19 + Tailwind v4 + Radix UI 響應式外殼。
  - 實作 TanStack Query 與 Hono Typed Client 數據快取層。
  - 依校準後之 31 個畫面實作記帳表單（內建算式解析器）、多幣別匯率反推、行程時間軸與結算畫面。
* **Phase 4: 整合驗收與雲端發布 (Integration & Deploy)**
  - 配置 GitHub Actions 自動化部署管線 (Staging -> Production)。
  - 設定 Cloudflare WAF 限流規則與 `split.rickchen.si` 路由。
  - 執行 Playwright E2E 測試與手動發布檢核表 (Release Checklist)。

群組成員開啟邀請時，使用 `POST /groups/:id/invite/ensure` 取得現有有效邀請，或在沒有有效邀請時產生 12 小時邀請。已發出的邀請依照各自儲存的到期時間失效。
