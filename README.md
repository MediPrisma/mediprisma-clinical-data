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

| 模組 | 內容 | 原本在醫析 |
| --- | --- | --- |
| `medication/partition` | 處方與健保餘藥（IMUE0120）分開 | `features/clinical-summary/medications/utils/remaining-supply.ts` |
| `medication/calendar`、`supply-window` | 台北日期、給藥起訖與天數、慢連箋續領日 | `src/shared/utils/medication-calendar.ts`、`src/core/utils/clinical-context-selection.utils.ts` |
| `medication/currentness` | 目前在用、無法判斷、已用完 | `src/core/utils/clinical-context-selection.utils.ts` |
| `medication/source` | 北榮／雲端來源、健保碼系統、自購與慢箋註記 | `src/shared/utils/clinical-source-identity.ts` 等 |
| `medication/identity`、`hospital-medication-index`、`hospital-medication-names` | 藥的身分鍵、北榮品項的健保碼與成分、院內品名對成分 | `src/shared/utils/fhir-display-helpers.ts` 等 |
| `medication/source-complement`、`comparison-projection` | 院內與雲端同一張處方：以院內為準、補上雲端的看診資訊 | `src/shared/utils/medication-*.ts` |

院內與雲端的配對本身在醫析匯入時進行（`_sourceRecordComparison`、`_sourcePrescriptionRecords`），本套件讀它的結果。

## 安裝

醫析是公開 repo，公開建置不帶權杖，所以本套件不發到 GitHub Packages，而是附在 GitHub Release 上：

```
npm install https://github.com/MediPrisma/mediprisma-clinical-data/releases/download/v0.1.0/mediprisma-clinical-data-0.1.0.tgz
```

lockfile 會記下 tarball 的 integrity。`package.json` 的版本改成尚未發過的版本並合進 `main`，`release.yml` 就會建 tag 與 Release。

## 開發

```
npm install --no-package-lock
npm run build
npm run typecheck
npm test
```
