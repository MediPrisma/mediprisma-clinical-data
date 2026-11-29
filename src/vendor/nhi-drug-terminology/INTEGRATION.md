# 收進 @mediprisma/clinical-data

這個資料夾是 `@nhi-fhir-bridge/nhi-drug-terminology` 0.2.0 的原樣 vendored 複本，自醫析
（`mediprisma-app` 的 `vendor/nhi-fhir-bridge-nhi-drug-terminology/`，origin/master 5ff41f87）搬來，
讓醫析與門診助理用同一份健保藥典加註用藥（mediprisma-ai-assistant#435）。

與原套件只有兩處不同：

- 資料檔改名為 `data/*.data.json`，與程式放在同一層（`./data/...`），三個 import 跟著改路徑；內容逐位元相同。
- 不含原套件的 `package.json`；依賴的 `js-sha1` 由 clinical-data 的 `package.json` 宣告。

說明：

- 健保藥典快照 `nhi-drug-terminology-20260728`，SHA-256
  `769e383643ee2d0a5b61357355656f01d67a174451357acd25e63c02b9deeb24`（測試會核對）。
- 只含官方藥典資料，沒有病人資料；來源與授權見 `NOTICE.md`。
- 以子路徑 `@mediprisma/clinical-data/nhi-drug-terminology` 匯出，不從主入口匯出：快照約 12 MB，瀏覽器端應在需要加註時才動態載入。

更新時照原套件的規則：`src/`、`data/`、`README.md`、`NOTICE.md` 一起換，不要只換 JSON。
