# 給 agent 的工作規範

開始前先讀 `README.md`。

## 範圍

- 只放與畫面無關的臨床資料整理：從 FHIR 紀錄算出「是什麼、還在不在用、跨來源是不是同一筆」。
- 不放畫面文字（劑量、途徑、分類名的顯示）、React，也不放藥物交互作用檢核（在 `vghtpe-ddi-check`）。
  - 例外（owner 2026-11-29：「A' 只搬用藥」，mediprisma-ai-assistant#435）：藥物交互作用送檢要讀的用藥列欄位（藥名、途徑縮寫等）放在這裡，醫析與門診助理用同一套組法（`medication/route-display`、`localized-text` 與之後的送檢列）。其他畫面文字仍不放。
- 不得依賴 `mediprisma-app` 或 `mediprisma-ai-assistant` 的程式。

## 臨床內容

- 目前在用的判斷、處方與餘藥的分法、跨來源配對的條件，都會改變醫師看到的用藥清單。搬入時原樣搬，不順手改；要改先問 owner。
- 改動行為時，醫析用藥分頁與安全分頁要以同一份合成資料前後比對。

## 資料

- 這是公開 repo。只放合成用藥資料。真實病人資料（姓名、病歷號、生日、處方、截圖等）、院方匯出檔、內部網址與憑證不得進 fixture、測試、log、issue、commit 或 PR。

## 程式

- Node 22、TypeScript，測試用 vitest。改完跑 `npm run typecheck` 與 `npm test`。
- 介面與文件文字用台灣繁體中文。
