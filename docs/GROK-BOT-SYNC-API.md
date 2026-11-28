# CASTDECK 画廊外部采集闭环接口规范（Grok Bot / 定时任务对接文档）

本文档定义本站面向外部采集 Agent（如桌面版 Grok Bot Routine）提供的 4 个标准 HTTP 接口、鉴权方式、双游标（追新 + 补旧）语义与错误码。

---

## 1. 基础信息与鉴权

- **线上基址**：`https://ai-pose-gallery-zh.jayyb.workers.dev`（若绑定了自定义域名可直接替换）
- **统一鉴权 Header**（全部 4 个接口必填）：
  ```http
  Authorization: Bearer <GALLERY_INGEST_KEY>
  ```
- **密钥获取**：登录线上管理后台 → **画廊审核与导入 → 采集工具 & 来源管理**，点击「复制采集密钥」或「复制 Grok Bot 定时指令（含密钥）」。密钥由 D1 `system_settings` 使用 AES-GCM 加密托管（也兼容 Worker Secret `GALLERY_INGEST_KEY`），严禁写入 Git 仓库。

---

## 2. 双游标机制（已覆盖区间 `[oldestTweetId, lastTweetId]`）

每位 X 创作者在 D1 `x_sync_sources` 中维护两个单调水线游标：

| 字段 | 含义 | X 抓取参数语义 | 更新方向 |
| --- | --- | --- | --- |
| `lastTweetId` | 上界游标（已扫描过的**最新**推文 ID） | **日常追新**：只抓 `tweet_id > lastTweetId`（`since_id`） | 单调递增（`max`） |
| `oldestTweetId` | 下界游标（已扫描过的**最旧**推文 ID） | **历史回填**：只抓 `tweet_id < oldestTweetId`（`until_id`） | 单调递减（`min`） |
| `backfillDone` | 历史是否已扫到底（`boolean`） | `true` 时不再执行往前补旧 | 布尔标志 |

> 即使本轮扫描到的最新推文全部是纯聊天/转发/无提示词帖（入库 0 条），采集端也**必须**调用 `checkpoint` 上报实际扫描到的 `newestTweetId` / `oldestTweetId`，避免下次重复扫描消耗 X 每日额度。

---

## 3. 接口明细

### 3.1 拉取启用来源与游标

`GET /api/gallery/sync-sources`

- **Query 参数**（均可选）：
  - `platform`: `x` | `linux_do` | `static_site`（X 采集请固定传 `platform=x`）
  - `handle`: 指定单个创作者用户名（不含 `@`，用于单博主测试）
- **响应 `200 OK`**：
  ```json
  {
    "items": [
      {
        "id": "seed-x-aijee-tpe",
        "platform": "x",
        "handle": "aijee_tpe",
        "displayName": "jee chen",
        "sourceUrl": "https://x.com/AIjee_tpe",
        "parserRule": "...",
        "autoPublish": true,
        "enabled": true,
        "note": "...",
        "lastTweetId": "2126340818546098268",
        "oldestTweetId": "2120320632982520084",
        "backfillDone": false,
        "lastSyncedAt": 1764267000000,
        "lastError": null
      }
    ]
  }
  ```

### 3.2 批量前置查重

`POST /api/gallery/check-existing`

- **请求体**（单次最多 200 条）：
  ```json
  {
    "externalIds": ["x:2126340818546098268", "x:2126250351636729891"]
  }
  ```
- **响应 `200 OK`**：
  ```json
  {
    "existingIds": ["x:2126250351636729891"],
    "missingIds": ["x:2126340818546098268"]
  }
  ```
  采集端只需继续提交 `missingIds` 对应的推文（自动兼容多模型拆分产生的 `:w0` 后缀）。

### 3.3 推送单帖原始包（多模态拆图 + 转存 R2 + 自动入库）

`POST /api/gallery/ingest-raw`

- **请求体（精简 8 字段规范）**：
  ```json
  {
    "platform": "x",
    "postUrl": "https://x.com/AIjee_tpe/status/2126340818546098268",
    "authorHandle": "AIjee_tpe",
    "authorName": "jee chen",
    "mainText": "主推正文原文（去掉末尾 t.co 短链）",
    "authorReplies": ["作者一楼自回评论中的完整提示词原文（无则传空数组）"],
    "quoteText": "仅当主推明确指向引用原帖且正文/自回无完整提示词时填写，否则传空字符串",
    "images": [
      { "url": "https://pbs.twimg.com/media/HYJHpgkbgAEdomC.jpg", "width": 1024, "height": 1536 }
    ]
  }
  ```
- **字段约定**：
  - `images`：仅传 `type === "photo"` 的图片，按原帖附件顺序传入，最多 **10 张**；不要在采集端按模型过滤，也不必跳过「只发高质量成品图、未附文字提示词」的展示帖（服务端视觉模型会自动拦截水贴截图，并对高质量无原词作品现场反推参考词并标为 `ai_inferred`）。若暂无法提供图片直链，`images` 可省略或传空数组，服务端会自动补拉高清原图。
  - **严禁传 280 权重字符截断预览**：主推 `mainText` 与作者自回 `authorReplies` 若为 X 长推文（Note Tweet），必须读取完整的 `note_tweet` 正文；凡是从时间线/搜索结果拿到的文本接近 240–280 权重字符（中文约 120–140 字）或结尾断句/带 `…`，必须按该推文或自回回复的 `tweet_id` 单独拉取完整详情后再推送（服务端仅能对主推做兜底补全，无法免登录读取评论区自回）。
  - 文本长度上限：`mainText`、`authorReplies[]`、`quoteText` 与提取后的提示词均支持最长 **8,000 字符**。
  - **并发建议**：`POST /api/gallery/ingest-raw` 支持 **3–4 条并发推送**，整批入库速度可进一步提升约 3 倍（注意同一推文不要重复并发推送）。
  - `autoPublish`（可选，默认 `true`）：设为 `false` 时进入待审核队列；`dryRun`（可选，默认 `false`）：设为 `true` 时仅返回 AI 拆解预览，不写库、不传 R2。
- **响应**：
  - `201 Created`：`{ "ok": true, "status": "created", "created": 2, "items": [...], "visionModel": "..." }`
  - `200 OK`（重复）：`{ "ok": true, "status": "skipped_duplicate", "externalId": "x:...", "itemId": "..." }`
  - `200 OK`（无提示词）：`{ "ok": true, "status": "skipped_non_art", "skipReason": "...", "visionModel": "..." }`
  - `400 / 401 / 502`：`{ "error": { "message": "..." } }`

### 3.4 上报同步游标（Checkpoint，必调闭环）

`POST /api/gallery/sync-sources/checkpoint`

- **请求体**：
  ```json
  {
    "platform": "x",
    "handle": "AIjee_tpe",
    "newestTweetId": "2126340818546098268",
    "oldestTweetId": "2120320632982520084",
    "backfillDone": false,
    "error": ""
  }
  ```
- **参数校验与语义**：
  - `handle`：必填（忽略大小写与前导 `@`）。
  - `newestTweetId` / `oldestTweetId`：可选；传入时必须为 `10~25` 位纯数字推文 ID。服务端严格单调合并（`last_tweet_id` 只增不减、`oldest_tweet_id` 只减不增）。
  - `backfillDone`：可选布尔值；若未传则保持原值。
  - `error`：可选字符串；若本轮抓取失败可写入错误摘要，成功时传 `""` 清空旧错误。
- **响应 `200 OK`**：
  ```json
  {
    "ok": true,
    "source": { "...更新后的完整来源与双游标..." }
  }
  ```
