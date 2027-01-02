# Go Garret 後端

[Go Garret](https://go-garret.com) 圍棋棋譜網站的後端 API：處理 Google 登入，以及使用者棋譜的新增、讀取、更新、刪除。用 AWS SAM 部署成無伺服器架構。

前端在另一個 repo：[ydgogo](https://github.com/YellowD54321/ydgogo)。

## 架構

```mermaid
flowchart LR
  FE["前端 React SPA"]
  APIGW["API Gateway<br/>自訂網域"]
  Auth["登入 / 註冊 Lambda"]
  Records["棋譜 CRUD Lambda x5"]
  DDB[("DynamoDB<br/>單表設計")]
  SSM["SSM Parameter Store<br/>Google Client ID、JWT 密鑰"]
  Google["Google<br/>ID Token 驗證"]

  FE -- "REST" --> APIGW
  APIGW --> Auth
  APIGW --> Records
  Auth -- "驗證 ID Token" --> Google
  Auth --> DDB
  Records --> DDB
  Auth -. "讀取設定" .-> SSM
  Records -. "讀取設定" .-> SSM
```

- **API Gateway：** 一個 REST API，部署 stage 由 `Stage` 參數決定，有設定 `DomainName` 時會自動建立 ACM 憑證、自訂網域和 Route 53 紀錄。
- **Lambda：** 7 支函式，Node.js 24、TypeScript，用 esbuild 打包，一支函式對應一個 API。
- **DynamoDB：** 一張表放所有資料（單表設計），按請求計費，開啟時間點還原（PITR）。
- **SSM Parameter Store：** Google Client ID 和 JWT 密鑰沒有透過環境變數傳入時，Lambda 從 `/ydgogo/google-client-id`、`/ydgogo/jwt-secret` 讀取，並在同一個執行環境內快取。

### 登入流程

1. 前端用 Google 登入取得 ID Token，呼叫 `POST /login/googleOauth`。
2. 後端用 `google-auth-library` 驗證 ID Token，再用 Google 的 `sub` 查 GSI `byGoogleSub-gsi` 找使用者。
3. 找到就簽發 JWT（HS256，7 天有效）回傳；找不到回 404，前端會先呼叫 `POST /register/googleOauth` 註冊再登入。
4. 之後的棋譜 API 都帶 `Authorization: Bearer <JWT>`，由 `src/middleware/authMiddleware.ts` 驗證。

### DynamoDB 單表設計

| 資料 | PK | SK | 其他欄位 |
| --- | --- | --- | --- |
| 使用者資料 | `USER#<userId>` | `PROFILE` | userId、createdAt、updatedAt |
| Google 登入綁定 | `USER#<userId>` | `AUTH#GOOGLE` | `googleSub`（GSI 的 key）、email |
| 棋譜 | `USER#<userId>` | `RECORD#<recordId>` | listPK、title、gameTree、createdAt、updatedAt、deletedAt |

- 同一個使用者的資料都在同一個 partition，列出棋譜只要一次 `Query`（`PK = USER#<userId>` 且 `SK` 開頭是 `RECORD#`）。
- GSI `byGoogleSub-gsi` 以 `googleSub` 為 key，登入時用 Google 帳號反查使用者。
- 刪除是軟刪除：寫入 `deletedAt`，查詢時排除。
- 棋譜另外存 `listPK`（值跟 PK 一樣是 `USER#<userId>`），新增和更新時都會寫入。之後要加的索引（#52）用 `listPK` + `updatedAt`，讓列表照最後編輯時間排序。使用者和登入資料沒有這個欄位，索引裡只會有棋譜。

### 補上舊棋譜的 listPK

`listPK` 上線前建立、之後又沒被編輯過的棋譜沒有這個欄位，要跑一次 `src/scripts/backfillListPK.ts` 補上。預設只試跑，印出會改幾筆；加 `--apply` 才寫入。已經有 `listPK` 的棋譜不會動，重跑也安全。

```bash
TABLE_NAME=<表格名稱> npm run db:backfill-list-pk              # 試跑
TABLE_NAME=<表格名稱> npm run db:backfill-list-pk -- --apply   # 寫入
```

跑之前要先設好 AWS 憑證和區域（`AWS_REGION=ap-southeast-2`）。連本機的 DynamoDB Local 時另外加 `DYNAMODB_ENDPOINT=http://localhost:8000`。

## API

| 方法 | 路徑 | 需要 JWT | 說明 | 成功回應 |
| --- | --- | --- | --- | --- |
| POST | `/register/googleOauth` | 否 | 用 Google ID Token 註冊，已註冊回 409 | 201 |
| POST | `/login/googleOauth` | 否 | 用 Google ID Token 登入，回傳 JWT，未註冊回 404 | 200 |
| GET | `/records` | 是 | 列出自己的棋譜，可帶 `limit`、`cursor` 分頁 | 200 |
| GET | `/records/{recordId}` | 是 | 取得單一棋譜（含 gameTree） | 200 |
| POST | `/records` | 是 | 新增棋譜，body 需要 `title`、`gameTree` | 201 |
| PUT | `/records/{recordId}` | 是 | 更新棋譜的 `title`、`gameTree`；可帶 `expectedUpdatedAt`，版本不同回 409 | 200 |
| DELETE | `/records/{recordId}` | 是 | 軟刪除棋譜 | 204 |

錯誤回應格式為 `{ "error": "<訊息>" }`。request 與 response 的完整欄位見 [docs/records/records-api-spec.md](docs/records/records-api-spec.md)。

## 專案結構

```
src/
  handlers/     每支 Lambda 的進入點（login、register、records）
  services/     Google 驗證、JWT、棋譜資料存取、SSM 讀取
  middleware/   JWT 驗證
  constants/    DynamoDB key 前綴等常數
  utils/        DynamoDB client、回應格式
events/         sam local invoke 用的測試事件
docs/           API 規格與設計文件
template.yaml   所有 AWS 資源的定義
samconfig.toml  dev、prod 的部署設定
```

`src/handlers/images/` 的棋盤圖片產生功能還在開發中，刻意不放進 `template.yaml`（不部署），可以用 `npm run dev:image` 在本機測試。完整的縮圖流程（SNS、SQS、S3）見 #18。

## 本機開發

需要 Node.js、Docker 和 [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)。

```bash
npm install
```

在專案根目錄建立 `.env`（已在 `.gitignore` 中）：

```bash
GOOGLE_CLIENT_ID=你的 Google OAuth Client ID
```

```bash
npm run db:up    # 用 Docker 啟動 DynamoDB Local（port 8000）
npm run dev      # sam local start-api，API 在 http://localhost:3000
npm run db:down  # 關掉 DynamoDB Local
```

`sam local` 執行時，Lambda 會改連 Docker 網路裡的 DynamoDB Local（`http://ddb-local:8000`）。其他指令：

```bash
npm run sam:local:test   # 用 events/ 裡的事件單獨呼叫註冊函式
npm run sam:validate     # 檢查 template.yaml
npm run lint             # ESLint
```

## 測試

```bash
npm test             # Jest 單元測試
npm run test:watch   # watch 模式
```

測試用 Jest 的 `jest.mock` 模擬 DynamoDB 和其他外部服務，不需要連到真的 AWS 或 DynamoDB Local。

### CI

每個 pull request 和 push 到 `master` 時，GitHub Actions（`.github/workflows/ci.yml`）會用 Node.js 24 跑 `npm run lint`、`npm test` 和 `npm run build`。CI 不會碰 AWS，部署由另一個 workflow 負責（見下方「部署」）。

## 部署

部署到 AWS 區域 `ap-southeast-2`，設定在 `samconfig.toml`。

第一次部署前，先在 SSM Parameter Store 建立兩個 SecureString 參數：

```bash
aws ssm put-parameter --name "/ydgogo/google-client-id" --type SecureString \
  --value "<Google OAuth Client ID>" --region ap-southeast-2

aws ssm put-parameter --name "/ydgogo/jwt-secret" --type SecureString \
  --value "<JWT 簽章用的密鑰>" --region ap-southeast-2
```

### 自動部署（正式網站）

push 到 `master` 時，`.github/workflows/deploy.yml` 會自動部署正式網站用的 stack `ydgogo`（`samconfig.toml` 裡的 `dev` 環境，網域是 `api.go-garret.com`）。`prod` 環境（stack `ydgogo-prod`）目前沒有使用，而且和 `dev` 用同一個網域，等 #17 整理後再決定：

1. **Test and build：** 沒有 AWS 權限的 job，跑 lint、test、`npm run build` 和 `sam build`，全部通過才繼續。
2. **Deploy to production：** 在 GitHub 的 `production` 環境裡，用 OIDC 換短期憑證，執行 `sam deploy --config-env dev --no-confirm-changeset --no-fail-on-empty-changeset --no-disable-rollback`。部署失敗時 CloudFormation 會自動回滾。

也可以在 GitHub Actions 頁面對 `master` 手動執行 Deploy 重新部署。要退回上一版，revert 有問題的 commit 再合併回 `master` 就好。

需要的 AWS 與 GitHub 設定（OIDC 身分提供者、部署角色、Lambda 權限邊界 `ydgogo-lambda-boundary`、`production` 環境和 `AWS_DEPLOY_ROLE_ARN` 變數）見 issue #29。

### 手動部署（備用）

```bash
npm run deploy:dev    # sam build && sam deploy --config-env dev（stack：ydgogo，正式網站）
npm run deploy:prod   # sam build && sam deploy --config-env prod（stack：ydgogo-prod，目前沒有使用，見 #17）
```

手動部署時會顯示 change set 等你確認。所有 Lambda 角色都套用 IAM 政策 `ydgogo-lambda-boundary` 當權限邊界，所以要先在帳號裡建好這個政策才能部署。完成後 CloudFormation 的 Outputs 會列出 API 網址和 DynamoDB 表名。

更多本機與部署細節見 [SETUP.md](SETUP.md)。
