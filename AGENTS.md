# AGENTS.md

本文件面向 AI 编码代理，说明本仓库的架构、命令、数据契约和硬约束。开始任务前先读本文件；涉及部署、ComfyUI 或生图协议时，再读 `README.md`、`docs/` 与对应按需技能（如 `.agents/skills/castdeck-ai-capabilities/SKILL.md`）。

## 项目概览

`ai-pose-gallery-zh`（品牌名 **CASTDECK**）是一个**平等、多入口的 AI 视觉创作平台**（详见 `docs/PRODUCT-VISION-AND-ROADMAP.md`）：

- **产品定位铁律（去三轨化、去配方中心化）**：底层收敛为 `Generate(prompt)` 与 `Edit(images[1..N], prompt)`；上层按创作意图平等承载 **画廊（`/gallery`）**、**创作台（`/studio`）**、**工坊（`/extract` 逆向拆图、`/inpaint` 图片精修、`/character-sheet` 角色设定、`/stickers` 表情包、`/group-shot` 多人合影、`/panorama` 全景片场、`/canvas` 无限画布）**、**素材库（`/poses`、`/costumes`、`/portraits`、`/blindbox`）** 与 **我的（`/works` 我的作品、`/cast` 我的演员卡、`/vault` 我的素材）**。严禁把「三轨角色配方」当作全站重心或必经流程（`RecipeDock` 仅作素材库与盲盒按需工具）。
- **跨会话共识与防漂移铁律（SSOT）**：
  - 页面规范名称、路径与图标以 `src/components/layout/nav.ts` 为唯一真相源，顶栏 5 项分组（`画廊` / `创作台` / `工坊 ▾` / `素材库 ▾` / `我的 ▾`）以 `src/components/layout/ShowcaseNavbar.tsx` 为准。
  - **禁止以旧文档反杀新代码**：当文档/技能与现行代码（尤其是 `nav.ts`）冲突时，先核对 `nav.ts` 与 `git log`，严禁按旧文档回退代码。
  - **改命名/改架构必须同步记忆面**：结束前同步更新 `nav.ts`、`AGENTS.md`、`DESIGN.md`、对应 `.agents/skills/castdeck-*-maintainer/SKILL.md` 与 `index.html`，并全目录 grep 校验无旧称残留。
- 技术栈：React 19 + TypeScript 7 + Vite 8 + TanStack Router/Query + Tailwind CSS 4 + shadcn/ui Nova + Zustand + Motion + Lucide + dnd-kit + react-resizable-panels。
- 数据与后端：图库元数据为静态 JSON + 本地图片（约 12,000 张）；用户、积分账本、卡密、模型配置与任务在 **Cloudflare D1**，上传图与成图在 **Cloudflare R2**；后端 `worker.ts` + `server/`（Hono）在 **Cloudflare Workers** 统一加密代调上游厂商（已下线前端直连代理与浏览器本地 ComfyUI）；根目录 `__init__.py` + `comfyui_plugin/` 保留为独立 ComfyUI 插件。界面与 JSON 中文字段名均为正式对外契约。

## 环境与常用命令

要求 **Node.js 20+** 和 **pnpm**（不要用 npm/yarn）；Python 3 仅用于数据维护；Windows 执行 `bash scripts/build.sh` 需 Git Bash/WSL。`nvm` 命令须在真实控制台窗口执行（Agent 管道 shell 会提示 "Terminal Only"）。

```bash
pnpm install
pnpm dev                 # 应用本地 D1 迁移并同时启动 Worker(8787) + Vite(5173)
pnpm dev:web             # 仅前端 Vite（/api 代理到 http://127.0.0.1:8787）
pnpm dev:worker          # 仅本地 Wrangler Worker（模拟 D1 + R2）
pnpm db:migrate:local    # 应用 migrations/*.sql 到本地 D1
pnpm db:migrate:remote   # 应用 migrations/*.sql 到线上 D1
pnpm build               # tsc -b && vite build（不含 data/ thumbs/ img/）
pnpm lint                # oxlint
pnpm run check:responsive # 移动端响应式静态门禁（弹窗留白/关闭键避让/防按钮压扁/防嵌套滚动）
pnpm run qa:scroll       # 零依赖 CDP 桌面+手机视口滚动回归检查（支持 dist 或本地 URL）
pnpm preview             # 预览构建结果
pnpm run deploy          # build-dist.mjs + wrangler deploy + 同步远端更新日志
```

数据脚本（仓库根目录执行）：`python scripts/download.py`、`apply_translation.py`、`verify.py`、`import_charadb.py`、`import_gia_anime.py`、`import_shisei_costumes.py`。

## 目录地图

| 路径 | 职责 |
| --- | --- |
| `shared/studio.ts` / `shared/characterKit.ts` | 前后端共享类型、厂商/模型元数据、能力标记、画风预设、提示词编译 |
| `server/` | Workers Hono 路由、PBKDF2/AES-GCM 加密、D1 原子积分账本、R2 读写、多厂商代调 |
| `migrations/` / `worker.ts` / `wrangler.jsonc` | D1 迁移与 Worker 入口及 `DB` / `BUCKET` / `ASSETS` / Durable Objects 绑定 |
| `src/routes/` | 文件式路由：`index`、`gallery`、`studio`、`extract`、`inpaint`、`character-sheet`、`stickers`、`group-shot`、`panorama`、`canvas`、`poses`/`costumes`/`portraits`/`blindbox`、`works`、`cast`、`vault`、`status`、`admin.*`；`__root.tsx` 为根布局 |
| `src/api/gallery.ts` / `src/lib/apiClient.ts` | React Query 查询与 `/api/*` + SSE 生图流客户端 |
| `src/store/studioStore.tsx` | Zustand 全局状态（登录、积分、平台配置、云端作品、IndexedDB 草稿与偏好） |
| `src/services/aiGenerator.ts` / `src/lib/` | 图片缩放压缩、参考拼图、路径解析、通知、全景引擎、SVG DOM 与 ZIP/GIF 打包 |
| `src/components/` | `ui/`（shadcn Nova，勿手改）、`auth/`、`common/`、`layout/`、`studio/`、`extract/`、`inpaint/`、`panorama/`、`canvas/`、`kit/`、`cast/`、`theme/` |
| `comfyui_plugin/` + `__init__.py` | 独立 ComfyUI 节点、路由与前端选图器 |
| `data/`、`thumbs/`、`img/`、`scripts/`、`docs/` | 静态图库数据（`*-zh.json`）、大图（勿批量移动重命名）、维护脚本与文档 |

## 数据与图片约定

- 前端读取 `/data/pose-zh.json`、`portrait-zh.json` 及 4 个服装 JSON（`costume-zh`、`costume-anime-zh`、`costume-gia-anime-zh`、`costume-shisei-zh` 合并）。
- `pose-zh.json`（1,439 条）由 `buildPoseGroups()` 分组；深度图由 `poseThumbPath()` / `poseImagePath()` 映射至 `thumbs/depth/*.webp`、`img/depth/*.webp`。
- JSON 路径不带前导 `/`；服装目录名不统一（ギア为 `costume/` 单数，Shisei 为 `costumes/shisei/` 复数），勿合并。CharaDB 与 ギア动漫为原站热链，勿假设本地存在或破坏热链。
- `data/*-zh.json` 由脚本生成，改翻译优先改 `scripts/i18n.py` 或导入脚本后重跑；改字段须同步 `src/types/gallery.ts`、生成脚本、页面及 ComfyUI 插件。`.gitignore` 忽略部分原始备份图；无明确要求勿大批量迁移/重压缩图片。

## 关键行为与安全约束

- **API Key 与会话安全**：厂商 Key 在 `/admin` 配置并用 `APP_ENCRYPTION_KEY` AES-GCM 加密存 D1，**绝不下发前端或写入快照**；用户会话采用 HttpOnly Cookie + SHA-256 `sessions` 表。
- **积分账本与 D1 事务**：D1 不支持交互式 `BEGIN/COMMIT`，扣费、退款、核销与调积分必须用 `env.DB.batch([...])` + 表级约束（`CHECK (credit_balance >= 0)`、`idx_credit_ledger_unique_refund`、`UNIQUE (code_id, user_id)`）保证原子幂等。
- **R2 私有访问与 SSRF 防护**：上传图（`uploads/<userId>/...`）与成图（`generations/<userId>/...`）存私有 R2，经 `/api/files/*` 校验归属权读取；外链仅允许安全公网 `https://`。
- **存储、通知、路由与静态资源**：
  - 仅用 IndexedDB（`src/lib/idbStorage.ts`）存草稿配方、localStorage（`pose_atlas_client_prefs_v4`）存轻量偏好，作品统一落 D1 + R2。
  - 通知统一用 `@/lib/notifications` 的 `toast`，禁直接 `import { toast } from 'sonner'`。
  - `src/routeTree.gen.ts` 自动生成**勿手改**；新增路由后加 `staticData.title` 并更新 `nav.ts`。
  - `vite.config.ts` 设 `publicDir: false`，根级静态路径须同步插件 `prefixes` 与 `scripts/build-dist.mjs` / `build.sh`。
- **界面与前端技术栈规范**：
  - **风格与双主题（强约束）**：用户端遵循 `DESIGN.md`（暖纸箔金微拟物，最小字号 `12px`/`text-xs`，禁蓝紫渐变与彩色外发光）；`/admin` 沿用瑞士极简画廊风（0 圆角、1px 细线、黑白高对比）。新建工作台对齐 `ExtractLightTableConsole.tsx`，统一使用 `atelier-glass`、`.ks-foil-hairline`、`bg-card`、`bg-secondary`、`border-border`、`text-foreground`、`text-muted-foreground` 双主题令牌，**严禁将 `ks-obsidian-stage`、`#100F0D`、`#FAFAFA`、`bg-black/*` 硬编码作整页或控制台底板**；主标题 `<h1>` 统一 `.ed-display-serif`，`font-mono` 仅用于数字/比例/尺寸/色值；单视口仅允许一个朱砂红主按钮（`skin-accent-btn`）。
  - **共享组件与布局秩序**：共用 UI（`PrivateAssetLibraryPanel`、`LibraryPageHeader`、`ShowcaseDialog`、`HorizontalFilterStrip`、`OpticalScanOverlay`）严禁按页复制；组件头部统一**左上标题与操作、右上状态与说明**；简体中文文案，兼顾桌面与手机（`@container` / `@lg/...`）。
  - **模型、画笔与积分展示铁律**：
    - 用户端与非管理员 API **严禁暴露旧画师花名**（`白匣造物主` 等 `artist.name`）、**上游技术模型 ID** 与**内部生图/编译提示词**；统一公开 `PROVIDER_MODEL_LABELS` 系列名、管理员配置画笔名、`recipeSummary` 与 `sceneNote`。
    - 精灵卡片禁在头顶压铭牌，短名放脚下单行 `truncate`；**单次积分仅在最底部生成主按钮展示**（格式「动作 · X 积分」），禁散落各处。
    - **能力级画笔隐藏与自适应宽度**：限定能力（活字排版、超分、透明抠图、拆分图层等）严禁在文案中写死模型名；`BrushPickerDock` 须传 `hideUnsupported` 直接隐藏不支持的模型与旧版画笔（不置灰展示「不可用」），弹层宽度按可见画笔数自适应（上限 `740px`）尽量免左右翻页。
  - **产品实用闭环与用户视角（A / A+ / A-）**：
    - **实用闭环铁律（拒绝华而不实）**：新增工坊或能力前须确认存在清晰站内创作闭环（能直接产出成品或无缝流入创作台/`@演员卡`/我的素材）；严禁照搬高耗时、多轮调用、玩完即关的观赏 Demo（如多贴图实时假打光），严禁塞入无真实场景的凑数批量按钮（如把拆出的所有层全发创作台）。
    - **做出来，不要说出来**：禁写设计思路、技术实现细节或括号说明书；同一概念全站唯一命名；禁冷僻摄影黑话（「暗房」「显影」「冲印」「印相」），默认暖白浅色（`light`），深色 WebGL/影院舞台用圆角留白画框承托。
    - **真实展示与主动审视**：不宣传白模深度图，参考→成品须真实一一对应；拒绝写死凑数模板；动手与验收前均以真实用户视角走完路径，主动做减法（砍低性价比冗余开关）与补齐（预览导出一致、切页恢复、防裁切），指出一类问题时横向拉网排查同类组件一次收口。
  - **统一处理动效与首屏结果可见**：禁止在顶栏/角标/画布/按钮多处重复堆叠 loading；所有原图加工处理态统一复用 `OpticalScanOverlay` 往复扫描光带（保留原图可见）；长任务须持久化 `pendingJobId` 并在切页返回时恢复轮询；画布/取景器高度须为首屏结果区留出视口空间（或产出后平滑滚入视口），禁止把结果与下一步入口藏在折屏外让用户误以为无反应。
  - **交付前界面与交互自检铁律（10 项强制）**：
    1. **同屏唯一入口**：同一弹窗/抽屉/区块禁放两个指向同一功能的按钮；唯一规范命名。
    2. **无嵌套重复标题与层级倒挂**：外层已有标题时子组件禁重复渲染同义标题，二级标签不得重于外层标题。
    3. **最窄容器与手机端像素核算（360px–390px）**：浮层验证最窄调用方防裁切（必要时 Portal），核对小控件高度与居中；`flex-col sm:flex-row` 下直接子按钮/控件禁写裸 `flex-1`（改 `sm:flex-1`，防纵向 `flex-basis:0%` 压扁）；`DialogContent` 传裸 `max-w-*` 须同配 `w-[calc(100%-...)]` 与 `sm:max-w-*`，默认带关闭键的 `DialogHeader` 须预留 `pr-8+`；双栏弹窗手机端统一单层滚动（内层滚动加 `md:overflow-y-auto`），顶栏左右控件用单行 flex 而非双 `absolute` 互撞。
    4. **跨媒介防误伤**：通用 Prompt 模板须兼容写实、二次元、3D 与不同性别，禁写死单一媒介偏向词。
    5. **横向巡检通读全区块**：检查同类组件须通读顶栏、主体、底栏与弹层，禁仅 grep 敷衍。
    6. **工具拉数据而非图推工具**：严禁在通用成片/拆图/素材弹窗底部无脑平铺单人衍生工具栏，跨工具复用由目标页统一选图器拉取（仅单人角色上下文或 `···` 折叠菜单克制提供）。
    7. **跨页 URL 参数与会话交接**：`?source=`/`?cast=`/`?characterId=`/`?forge=` 未登录先拦认证，换图/换主体须清空旧成图防串卡；含 `?query` 动态跳转一律用 `navigate({ href })`。
    8. **单一业务口径与语义色**：前后端与抽屉保持画笔兼容、参考上限、`aheadCount`（0 不显示「前方 0 项」）及轮询容错（401/403/404 即停 + 连续网络错误熔断）一致；禁未声明语义色与冷蓝灰暗底（对齐暖黑曜石），浅色金字用 `#855B00`。
    9. **账号切换与缓存隔离**：用户态 React Query 键必含 `user?.id`；登出/切号/401 重载须同步清空 Query 缓存、IndexedDB/sessionStorage 草稿与内存快照防跨号串图。
    10. **React 19 严格模式与弹窗防坑**：禁在 `setState` 更新器内做副作用；禁 `useState(open)` 做 `open !== prevOpen` 同步；`snapshot.localEdit` 与工坊专属任务禁开放创作台整图「套用配置」。
  - **工坊边界与生图参数约定**：独立意图工具各自成页（通过 `?source=` 流转，勿用 Tab 硬拼）；参数完全正交原子且男女通用（禁 `A与B` 捆绑），不适用维度置灰并从 Prompt 剔除；尊重模型能力与安全边界（禁 `coat-off`/`inner layer` 等易触发审核误杀词，大参考图上传前经 `compressReferenceBlob` 压缩）。
- **依赖**：无自动化测试框架，严格限制重复依赖，勿为几十行代码引入重依赖；新增/升级依赖用 pnpm 更新 `pnpm-lock.yaml`。

## 常见任务提示

- **新增图库页/筛选**：参考 `src/routes/poses.tsx`、`costumes.tsx`（每页 60 条），复用 `EmptyState`、`ShowcaseDialog`、`GalleryHoloCard`。
- **新增云端生图厂商**：同步 `shared/studio.ts`、`migrations/` `provider_configs.provider_id`、`server/aiProviders.ts`、`src/components/admin/tabs/AdminProvidersTab.tsx`。
- **修改 ComfyUI 插件**：改完运行 `python -m compileall __init__.py comfyui_plugin`。
- **修改图片/数据**：跑 `python scripts/verify.py`，改脚本后重生成 `*-zh.json` 抽查。

## 验证清单

提交前至少执行：`pnpm lint`、`pnpm run check:responsive`、`pnpm exec tsc -p tsconfig.worker.json --noEmit`、`pnpm build`（含 `tsc -b`）。改动弹窗或页面布局时，额外用 `pnpm run qa:scroll -- dist --only mobile --routes <改动路由>` 或 `375×812` 手机视口核查无压扁按钮、无横向溢出、无重叠裁切。涉及后端/UI 时用 `pnpm dev` 验证管理员独立会话（`/admin/login`）、密钥不泄漏、失败自动退积分、R2 权限与跨页恢复；线上发布用 `pnpm run deploy`，注意 Cloudflare 单文件 25 MiB、总文件数 20,000 限制。

## 参考文档与许可边界

- 文档：`docs/PRODUCT-VISION-AND-ROADMAP.md`、`README.md`、`docs/cloudflare-d1-r2.md`、`docs/GCP-VPS.md`、`docs/SHISEI-COSTUMES.md`、`docs/GIA-ANIME-COSTUMES.md`、`skills/`。
- 许可：`src/`、`comfyui_plugin/`、`scripts/` 为 MIT 开源；`img/`、`thumbs/`、`data/` 中的图片与原始数据不在 MIT 范围内，勿打包倒卖或付费分发，CharaDB 图片受原站条款限制。
