# mediprisma-clinical-data

臨床資料整理的共用邏輯，發成 `@mediprisma/clinical-data`，給醫析（`mediprisma-app`）、門診助理（`mediprisma-ai-assistant`）與 `vghtpe-ddi-check` 使用。

第一個範圍是用藥：把 FHIR 用藥紀錄整理成「目前在用哪些藥、各是什麼藥」。

- 處方與健保餘藥分開。
- 目前在用的判斷（處方狀態、給藥天數、慢箋續領）。
- 藥的身分：院內品名、健保碼、成分、ATC。
- 院內與雲端同一筆處方對起來。

不含畫面文字（劑量、途徑、中文分類名）、React hook，也不含藥物交互作用檢核（在 `vghtpe-ddi-check`）。

## 狀態

0.1.0：用藥整理已從 `mediprisma-app` 原樣搬入（MediPrisma/mediprisma-clinical-data#1）。

0.2.0：醫析匯入時的用藥加註、院內與雲端配對與送檢用藥列也搬入（owner 2026-11-29：「A' 只搬用藥」，mediprisma-ai-assistant#435），門診助理對同一份 bundle 送出與醫析安全分頁相同的交互作用請求。臨床來源圖、病人範圍與門診合併仍在醫析。

0.3.0：新增子路徑 `/enrichment-rows`（MediPrisma/mediprisma-clinical-data#30）。健保藥典加註與 `/enrichment` 相同，但不含 12.8 MB 的藥典資料：呼叫端自己提供這份 bundle 用到的健保代碼的藥典列（`enrichBundleWithNhiDrugTerminologyFromRows(bundle, loadRows)`）。醫析把藥典列存進 IndexedDB，匯入時只取用到的幾十列。列必須來自 `NHI_DRUG_TERMINOLOGY_MANIFEST.snapshotId` 那一版藥典、每個代碼的列要給齊，並帶原本的列序號。`/enrichment` 的行為不變。

0.4.0：院內用藥索引補上院內藥品檔的口服品名（MediPrisma/mediprisma-clinical-data#33）：998 → 1,100 個項目（+126 個品名），每個新品名只收院內登記、且成分／包裝／劑型與主健保碼相同的健保碼。原本不在索引、交互作用一律「未檢核」的院內口服醫令（例：Sod bicarbonate 錠）有了身分。索引版本（`sourceSha256`）改變；醫析已存的病歷要重新匯入才會用到新身分。

0.4.1：健保藥典成分原文重複列出成分的品項不回填（All-right calcium：藥典兩次寫 VITAMIN A，院內記載 Vitamin D3），照舊未檢核；回填 124 個品名，共 1,099 個項目。

0.5.0：慢箋的預計結束日算全部次數（28 天 × 3 = 84 天），不再過 28 天就當已用完（MediPrisma/mediprisma-clinical-data#25）。同一張慢箋之後的領藥接成一筆，不算重複用藥；換廠牌時看成分、含量、劑型是否都相同，他院開的同藥要就診 ICD-10 有相同才算領藥。新增 `medicationFillEnd`（單次用完日），送檢列用它，不重複加次數。

| 模組 | 內容 | 原本在醫析 |
| --- | --- | --- |
| `medication/partition` | 處方與健保餘藥（IMUE0120）分開 | `features/clinical-summary/medications/utils/remaining-supply.ts` |
| `medication/calendar`、`supply-window` | 台北日期、給藥起訖與天數、慢連箋續領日 | `src/shared/utils/medication-calendar.ts`、`src/core/utils/clinical-context-selection.utils.ts` |
| `medication/currentness` | 目前在用、無法判斷、已用完 | `src/core/utils/clinical-context-selection.utils.ts` |
| `medication/source` | 北榮／雲端來源、健保碼系統、自購與慢箋註記 | `src/shared/utils/clinical-source-identity.ts` 等 |
| `medication/identity`、`hospital-medication-index`、`hospital-medication-names` | 藥的身分鍵、北榮品項的健保碼與成分、院內品名對成分 | `src/shared/utils/fhir-display-helpers.ts` 等 |
| `medication/source-complement`、`comparison-projection` | 院內與雲端同一張處方：以院內為準、補上雲端的看診資訊 | `src/shared/utils/medication-*.ts` |
| `vendor/nhi-drug-terminology`（子路徑 `/nhi-drug-terminology`） | 健保藥典快照與解析（`@nhi-fhir-bridge/nhi-drug-terminology` 0.2.0 原樣） | `vendor/nhi-fhir-bridge-nhi-drug-terminology/` |
| `medication/vghtpe-identity-marking`、`nhi-terminology-enrichment`（子路徑 `/enrichment`） | 北榮院內用藥索引身分標記、健保藥典加註（MedicationKnowledge） | `src/infrastructure/fhir/services/*-enrichment*.ts`、`data/vghtpe-medication-index.generated.json` |
| `medication/nhi-dictionary-errata`、`medication-knowledge`、`terminology-types` | 藥典勘誤、從 MedicationKnowledge 讀成分與 ATC | `src/infrastructure/fhir/nhi-dictionary-errata.ts`、`local-bundle.service.ts` |
| `medication/medication-reconciliation`、`hospital-medication-product-match` | 院內與雲端同一張處方的配對與合併 | `src/infrastructure/fhir/services/` 同名檔 |
| `medication/medication-records` | parse() 的用藥步驟與 toMedication | `local-bundle.service.ts`、`mappers/fhir.mapper.ts` |
| `medication/route-display`、`duration-helpers`、`localized-text`、`frequency-text` | 送檢列讀的途徑縮寫、天數、藥名、SIG 頻次 | `src/shared/utils/route-display.ts` 等 |
| `medication/medication-check-rows`、`medication-bundle` | 送檢用藥列（`medicationCheckRowsFromBundle`），與醫析 `useMedicationRows` 送檢欄位相同 | `features/clinical-summary/medications/hooks/useMedicationRows.ts` |

醫析以對照測試鎖住：每份用藥 fixture 經醫析完整管線與經 `medicationCheckRowsFromBundle` 的送檢內容相同。

## 安裝

醫析是公開 repo，公開建置不帶權杖，所以本套件不發到 GitHub Packages，而是附在 GitHub Release 上：

```
npm install https://github.com/MediPrisma/mediprisma-clinical-data/releases/download/v0.5.0/mediprisma-clinical-data-0.5.0.tgz
```

lockfile 會記下 tarball 的 integrity。`package.json` 的版本改成尚未發過的版本並合進 `main`，`release.yml` 就會建 tag 與 Release。

## 開發

```
npm install --no-package-lock
npm run build
npm run typecheck
npm test
```
