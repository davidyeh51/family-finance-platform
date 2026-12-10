# 大衛家庭理財管理平台 (Family Finance Platform)

專為個人與家庭團隊設計的「麥肯錫架構」理財決策平台，整合 **AndroMoney** 帳本資料與 **Supabase** 雲端後端，並透過 **GitHub Pages** 靜態託管。

## 核心架構與安全設計
- **零私密資料上版**：本 GitHub 倉庫僅存放前端程式碼（HTML / CSS / JS），不包含任何個人財務明細。
- **Google 帳號登入 × 白名單控管**：透過 Supabase Auth (`signInWithIdToken`) 驗證 Google 帳號，並由資料庫 `SECURITY DEFINER` RPC 驗證 `fin_members` 家庭白名單；未授權或 `anon` 訪客對所有財務資料表均無任何存取權限。
- **麥肯錫資訊整理與知識萃取**：
  1. **麥肯錫決策總覽**：動態金字塔結論 (Action Title)、SCQA 財務診斷、Top 10 大額支出驅動因子、家庭財務共識備忘錄。
  2. **時間維度分析**：每日、每週、每月、每年花費趨勢與星期消費節奏。
  3. **不同類別花費**：MECE 類別結構、80/20 帕雷托分析、Top 20 子分類與專案歸屬分佈。
  4. **不同帳戶花費**：銀行、信用卡、現金與行動支付帳戶集中度分析。
  5. **關鍵字搜尋與明細**：支援多關鍵字交集搜尋（涵蓋分類、子分類、帳戶、商家、專案、備註與電子發票明細）與 CSV 匯出。
  6. **管理者中心**：支援從 [AndroMoney Web](https://web.andromoney.com/?locale=zh) 匯出 CSV 後直接於瀏覽器增量同步至 Supabase，以及家庭成員 Google 白名單權限管理。
