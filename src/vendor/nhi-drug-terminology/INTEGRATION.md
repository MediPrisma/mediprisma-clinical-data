# 收進 @mediprisma/clinical-data

這個資料夾是 `@nhi-fhir-bridge/nhi-drug-terminology` 0.2.0 的原樣 vendored 複本，自醫析
（`mediprisma-app` 的 `vendor/nhi-fhir-bridge-nhi-drug-terminology/`，origin/master 5ff41f87）搬來，
讓醫析與門診助理用同一份健保藥典加註用藥（mediprisma-ai-assistant#435）。

與原套件的不同（前兩處自 0.2.0，後兩處自 0.3.0，clinical-data#30）：

- 資料檔改名為 `data/*.data.json`，與程式放在同一層（`./data/...`），三個 import 跟著改路徑；內容逐位元相同。
- 不含原套件的 `package.json`；依賴的 `js-sha1` 由 clinical-data 的 `package.json` 宣告。
- manifest 另存一份 `data/*.manifest.json`，由 `manifest.ts` 匯出；`fhir.ts` 改從這裡讀，`snapshot.ts` 轉出同一個常數。測試核對它與資料檔內的 manifest 相同；換藥典時要一起重產。
- `resolve.ts` 拆成兩個檔：`resolver.ts` 放不依賴資料檔的解析（新增 `createNhiDrugTerminologyLookup`，吃帶列序號的部分列），`resolve.ts` 留預設解析器並轉出 `resolver.ts`。解析規則沒有改。

說明：

- 健保藥典快照 `nhi-drug-terminology-20260728`，SHA-256
  `769e383643ee2d0a5b61357355656f01d67a174451357acd25e63c02b9deeb24`（測試會核對）。
- 只含官方藥典資料，沒有病人資料；來源與授權見 `NOTICE.md`。
- 以子路徑 `@mediprisma/clinical-data/nhi-drug-terminology` 匯出，不從主入口匯出：快照約 12 MB，瀏覽器端應在需要加註時才動態載入。

更新時照原套件的規則：`src/`、`data/`、`README.md`、`NOTICE.md` 一起換，不要只換 JSON。
