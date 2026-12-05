# YouMind-OpenLab 开源提示词精选同步脚本

零外部依赖的 Node.js 20+ 脚本，直接对接 YouMind 官方 GitHub 开源仓库，完成 **质量过滤、Raycast 参数清洗、中英双语合并、前置去重** 后推送至本站 `POST /api/gallery/ingest`（自动转存 Cloudflare R2），并顺带导出高频 X 原作者清单反哺 `/admin` 博主白名单。

## 开源协议核验结果

| 仓库 | 协议 | 数据内容与特点 |
| :--- | :--- | :--- |
| `YouMind-OpenLab/awesome-nano-banana-pro-prompts` | **CC BY 4.0**（可商用，需署名与协议链接） | Nano Banana 每日精选 + 最新 120 条，含中文标题/译文 + X 原作者与原帖链接 |
| `YouMind-OpenLab/awesome-gpt-image-2` | **CC BY 4.0**（可商用，需署名与协议链接） | GPT Image 每日精选 + 最新 120 条，含中文标题/译文 + X 原作者与原帖链接 |
| `YouMind-OpenLab/awesome-seedream-4.5` | **CC BY 4.0**（可商用，需署名与协议链接） | Seedream 精选 100+ 条，含中文标题/译文 + X 原作者与原帖链接 |
| `YouMind-OpenLab/ai-image-prompts-skill` | **MIT License** | 15,865 条按 11 场景拆分的英文 JSON，含 `needReferenceImages` 垫图标记 |

> **署名与合规提醒**：CC BY 4.0 要求保留原作者及 YouMind OpenLab 署名与来源链接；本脚本已默认写入原 X 博主 `authorHandle`、`authorName` 与 `postUrl`。单个原图仍可能涉及原推文作者权益，默认以 `pending` 状态入库供人工抽检后再上架。

## 快速开始

```bash
# 1. 运行内置断言自检（不发网络请求）
node scripts/youmind-prompt-sync/sync.mjs --self-test

# 2. 试跑（只拉取、过滤并打印统计与前 3 条预览，不写库）
node scripts/youmind-prompt-sync/sync.mjs --dry-run --repos=nano-banana,gpt-image-2 --max-items=40

# 3. 同时导出高频 X 原作者名单（用于扩充 /admin X 博主白名单）
node scripts/youmind-prompt-sync/sync.mjs --dry-run --repos=nano-banana,gpt-image-2,seedream --export-creators=youmind-x-creators.json

# 4. 正式入库（默认进入 /admin 待审核队列；配置 GITHUB_TOKEN 可避免 GitHub API 匿名限流）
SITE_ORIGIN=https://your-site.example \
GALLERY_INGEST_KEY=your_secret_key \
GITHUB_TOKEN=ghp_xxx \
node scripts/youmind-prompt-sync/sync.mjs --repos=nano-banana,gpt-image-2 --max-items=30
```

## 常用选项

- `--mode=awesome`（默认）或 `--mode=skill-json`（读取 15,865 条全量 JSON 分类库）
- `--repos=nano-banana,gpt-image-2,seedream`（`awesome` 模式下选择要同步的仓库）
- `--skill-categories=profile-avatar,social-media-post,game-asset,comic-storyboard`（`skill-json` 模式下选择分类）
- `--featured-only`：仅收录带 `⭐ Featured` 徽章的编辑精选
- `--require-x`：仅收录带真实 X/Twitter 原帖链接的条目
- `--include-infographics`：关闭默认的信息图/Bento 网格/UI 图表过滤门禁
- `--categories=时尚写真,动漫次元,日常抓拍`：只收录指定站内分类
- `--max-items=60` / `--max-images=1`：控制单轮最大入库条数与每条作品取图数
- `--auto-publish`（或 `AUTO_PUBLISH=1`）：跳过待审核直接上架（建议首次先保持默认 `pending` 抽检）

## VPS 每日定时同步示例（Crontab）

```bash
# 每天 UTC 01:00（北京时间 09:00）增量精选同步，已存在作品会自动前置查重跳过
0 1 * * * bash -lc 'set -a && source /opt/x-prompt-sync/.env && set +a && /usr/bin/node /opt/youmind-prompt-sync/sync.mjs --repos=nano-banana,gpt-image-2,seedream --max-items=30 >> /opt/youmind-prompt-sync/sync.log 2>&1'
```

## 全历史快照挖掘 X 博主白名单（反哺 Grok Bot）

通过 `git clone --bare --filter=blob:none` 抽样 YouMind 5 个开源仓的历史提交（不占 GitHub REST API 限额），过滤信息图/官方账号后产出 Top 40 高纯度 X 原创博主榜单与幂等 D1 导入 SQL：

```bash
# 挖掘并导出榜单与 SQL（自动排除站内已有 handle）
node scripts/youmind-prompt-sync/mine-x-creators.mjs \
  --top=40 --min-art=2 --enable-first=15 \
  --exclude=Alexvhyn,GenRyoma,RTJLDR,kanamilinda,VIBEQUIRKLABS,sdjn_wgc,Kunda623270,aimi_kute,deepbluex0,sandmrk,aijee_tpe \
  --out-dir=scripts/youmind-prompt-sync/out

# 核对 scripts/youmind-prompt-sync/out/x-creators-top.md 后，一键幂等写入线上 D1
npx wrangler d1 execute ai-pose-gallery-db --remote --file=scripts/youmind-prompt-sync/out/import-x-creators.sql
```

