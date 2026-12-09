# AGENTS.md

本文件面向 AI 编码代理，说明本仓库的架构、命令、数据契约和容易踩坑的地方。开始任务前先读本文件；涉及部署、ComfyUI 或生成协议时，再读 `README.md` 与对应 `docs/` 文档。

## 项目概览

`ai-pose-gallery-zh`（品牌名 **CASTDECK**）是一个**平等、多入口的 AI 视觉创作平台**（详见 `docs/PRODUCT-VISION-AND-ROADMAP.md`）：

- **产品定位铁律（去三轨化、去配方中心化）**：底层收敛为 `Generate(prompt)`（纯文生图）与 `Edit(images[1..N], prompt)`（参考图转绘与编辑）；上层按创作意图平等承载 **画廊（`/gallery`）**、**创作台（`/studio`：自由文生图 / 参考图转绘编辑 / 角色配方平权）**、**工坊（`/extract` 逆向拆图、`/inpaint` 图片精修、`/character-sheet` 角色设定、`/stickers` 表情包、`/group-shot` 多人合影、`/panorama` 全景片场、`/canvas` 无限画布）**、**素材库（`/poses`、`/costumes`、`/portraits`、`/blindbox`）** 与 **我的（`/works` 我的作品、`/cast` 我的演员卡、`/vault` 我的素材）**。**严禁在首页、导航或新增交互设计中继续把「三轨角色配方」当作全站重心或必经流程**（`RecipeDock` 仅作为素材库与盲盒的按需工具）。
- **跨会话共识与防漂移铁律（SSOT，强制）**：
  - 全站页面规范名称、路径与图标以 `src/components/layout/nav.ts` 为唯一真相源，顶栏 5 项分组（`画廊` / `创作台` / `工坊 ▾` / `素材库 ▾` / `我的 ▾`）以 `src/components/layout/ShowcaseNavbar.tsx` 为准。
  - **禁止以旧文档反杀新代码**：当 `AGENTS.md`、`DESIGN.md`、`.agents/skills/*/SKILL.md` 或 `docs/` 中的名称/交互描述与现行代码（尤其是 `nav.ts`）冲突时，严禁直接按旧文档把代码改回去；必须先核对 `nav.ts` 与 `git log`，有疑问先向用户确认。
  - **改命名/改架构必须同步记忆面**：凡变更页面命名、路由拆分、导航分组或核心交互边界，结束前必须同步更新 `nav.ts`、`AGENTS.md`、`DESIGN.md`、对应 `.agents/skills/castdeck-*-maintainer/SKILL.md` 与 `index.html`，并跨代码+规则+技能全目录 grep 校验无旧称残留。
- React 19 + TypeScript 7 + Vite 8 单页应用，TanStack Router / TanStack Query、Tailwind CSS 4、shadcn/ui。
- 图库元数据为静态 JSON + 本地图片（约 12,000 张，仓库约 1.1 GB）；用户体系、积分账本、卡密、模型配置与生成任务保存在 **Cloudflare D1**，上传参考图与生成作品保存在 **Cloudflare R2**。
- 后端由 `worker.ts` + `server/`（Hono）运行在 **Cloudflare Workers** 上，统一在服务端使用加密存储的厂商 API Key 代调 Google Gemini、OpenAI GPT Image、xAI Grok Imagine（支持官方与中转站，已下线前端直连代理与浏览器本地 ComfyUI 通道）。
- 根目录保留的 `__init__.py` + `comfyui_plugin/` 仍作为独立的 ComfyUI 自定义节点插件存在。
- 界面文案与图库元数据以简体中文为主；JSON 中的中文字段名是对外数据契约，不是临时命名。

## 环境与常用命令

要求 **Node.js 20+** 和 **pnpm**（请使用 pnpm，不要用 npm/yarn 更新依赖）。Python 3 只用于数据与图片维护。Windows 上执行 `bash scripts/build.sh` 需要 Git Bash 或 WSL。

> 使用 nvm-windows 时，`nvm` 命令必须在真实的 PowerShell/CMD 窗口中执行；它要求 stdout 是控制台设备，从 Agent/CI 的管道 shell 直接调用会弹出 “Terminal Only” 提示并退出。

```bash
pnpm install
pnpm dev                 # 应用本地 D1 迁移并同时启动 Worker(8787) + Vite(5173)
pnpm dev:web             # 仅启动前端 Vite（/api 代理到 http://127.0.0.1:8787）
pnpm dev:worker          # 仅启动本地 Wrangler Worker（模拟 D1 + R2）
pnpm db:migrate:local    # 应用 migrations/*.sql 到本地 D1
pnpm db:migrate:remote   # 应用 migrations/*.sql 到线上 D1
pnpm build               # tsc -b && vite build（只构建前端，不包含 data/ thumbs/ img/）
pnpm lint                # oxlint
pnpm preview             # 预览构建结果

bash scripts/build.sh    # 生成可部署的 dist/：前端构建 + 复制 data/ thumbs/ img/ 等
pnpm run deploy          # build.sh + wrangler deploy
```

数据维护脚本（在仓库根目录执行；macOS/Linux 用 `python3`）：

```bash
python scripts/download.py                    # 下载/补全三站图片，支持 DATASET=pose|depth|costume|portrait 与 WORKERS=N
python scripts/apply_translation.py           # 由 scripts/i18n.py 词典重新生成三库 *-zh.json
python scripts/verify.py                      # 校验本地图片存在性、大小与文件头
python scripts/import_charadb.py              # 更新 CharaDB 二次元服装数据
python scripts/import_gia_anime.py            # 更新 ギア 动漫服装数据
python scripts/import_shisei_costumes.py      # 更新 Shisei 中国历代服装数据
```

## 目录地图

| 路径 | 职责 |
| --- | --- |
| `shared/studio.ts` | 前后端共享的类型定义、画师/厂商元数据、画风预设、提示词组装逻辑 |
| `server/` | Cloudflare Workers 后端（Hono 路由、PBKDF2/AES-GCM 加密、D1 原子积分账本、R2 文件读写、4 家 AI 模型代调） |
| `migrations/` | Cloudflare D1 SQL 迁移脚本（`0001_init.sql`） |
| `worker.ts` / `wrangler.jsonc` | Cloudflare Worker 入口与 D1 (`DB`) / R2 (`BUCKET`) / 静态资源 (`ASSETS`) 绑定配置 |
| `src/routes/` | 页面路由：`index` 首页、`gallery` 画廊、`studio` 创作台、`extract` 逆向拆图、`inpaint` 图片精修、`character-sheet` 角色设定、`stickers` 表情包、`group-shot` 多人合影、`panorama` 全景片场、`canvas` 无限画布、`poses` / `costumes` / `portraits` / `blindbox` 素材库、`works` 我的作品、`cast` 我的演员卡、`vault` 我的素材、`status`、`admin.*`；`__root.tsx` 是整体布局 |
| `src/api/gallery.ts` | React Query 查询、姿势分组与图库筛选辅助 |
| `src/lib/apiClient.ts` | 前端 `/api/*` 请求与 SSE 生成流解析客户端 |
| `src/store/studioStore.tsx` | 登录态、积分余额、平台配置、云端作品历史、草稿配方（IndexedDB 草稿 + localStorage 偏好） |
| `src/services/aiGenerator.ts` | 浏览器端图片缩放、`stitchRecipeCanvas` 参考拼图与共享提示词导出 |
| `src/lib/` | 通用逻辑：图片路径、随机配方、IndexedDB 草稿、通知、对比参考等 |
| `src/components/auth/` | 用户登录/注册弹窗（`AuthModal`）、账户积分/卡密兑换/流水弹窗（`AccountModal`） |
| `src/components/ui/` | shadcn/ui 生成组件（`components.json` 使用 `radix-nova` 风格），通常不要手改 |
| `src/components/{common,layout,studio,theme}/` | 业务组件、导航栏/配方 Dock、画风选择器、主题 |
| `src/types/gallery.ts` | 图库与工作台类型重导出 |
| `comfyui_plugin/` + `__init__.py` | 独立 ComfyUI 节点、PromptServer 路由、前端弹窗选图器 |
| `data/` | 三库 JSON 与翻译对照表；`*-zh.json` 是前端实际加载的数据 |
| `thumbs/` / `img/` | 缩略图与高清原图（体积大，勿批量移动或重命名） |
| `scripts/` | Python 下载、翻译、导入、校验脚本及 `dev-all.mjs`、`build.sh` |
| `skills/` | Agent 技能包（`SKILL.md` + `references/catalog.csv`），不是应用代码 |
| `docs/` | Cloudflare D1/R2 部署指南、图片数据说明等文档 |

## 数据与图片约定

- 前端从 `/data/pose-zh.json`、`costume-zh.json`、`costume-anime-zh.json`、`costume-gia-anime-zh.json`、`costume-shisei-zh.json`、`portrait-zh.json` 读取数据。服装查询会把后 4 个服装文件合并成一个列表。
- `pose-zh.json` 有 1,439 条，按「体系 + 姿势编号」在 `buildPoseGroups()` 中分组；深度图没有单独索引，通过 `poseThumbPath()` / `poseImagePath()` 把 `thumbs/...`、`img/...` 映射到 `thumbs/depth/...webp`、`img/depth/...webp`。
- 图片路径在 JSON 中不带前导 `/`；组件通过 `referenceImageUrl()` 或 `poseThumbPath()` / `poseImagePath()` 解析。
- 服装目录命名不完全统一：ギア写实缩略图在 `thumbs/costume/`（单数），Shisei 在 `thumbs/costumes/shisei/`（复数）；高清图同理。不要擅自合并目录。
- CharaDB（`source: "charadb"`）与 ギア动漫（`source: "gia-anime"`）的图片是原站热链，仓库和发布包不存图；不要假设它们有本地文件，也不要破坏热链 URL。
- `data/*-zh.json` 由脚本生成。需要改翻译或分类时，优先修改 `scripts/i18n.py` 或对应导入脚本，再运行 `apply_translation.py` / 导入脚本，避免下次生成时覆盖手改内容。
- 修改数据字段时，必须同步 `src/types/gallery.ts`、数据生成脚本、所有读取该字段的页面/助手，以及 ComfyUI 插件里按字段名取值的代码。
- `.gitignore` 会忽略 `img/costume/*.png`、`img/portrait/*.png`、`img/depth/*.png`、`thumbs/depth/*.jpg` 等原始备份；新增这些目录下的图片前先确认是否应被 Git 跟踪。
- 大批量图片迁移、重命名、重新压缩会同时影响 JSON、部署包和缓存头，除非任务明确要求，否则不要做。

## 关键行为与安全约束

- **API Key 与会话安全**：厂商 API Key 由管理员在 `/admin` 配置并使用 `APP_ENCRYPTION_KEY` AES-GCM 加密后存于 D1 `provider_configs`，**绝不下发给前端或写入快照**；用户会话采用 HttpOnly Cookie + SHA-256 `sessions` 表。
- **积分账本与 D1 事务**：Cloudflare D1 不支持交互式 `BEGIN/COMMIT`，所有扣费、退款、卡密核销与手动调积分必须通过 `env.DB.batch([...])` + 表级约束（`CHECK (credit_balance >= 0)`、`idx_credit_ledger_unique_refund`、`UNIQUE (code_id, user_id)`）保证原子性与幂等性。
- **R2 图片私有访问与 SSRF 防护**：用户上传参考图（`uploads/<userId>/...`）与 AI 成图（`generations/<userId>/...`）保存在私有 R2 桶，通过 `/api/files/*` 校验归属权后读取；外部图链仅允许安全公网 `https://`，禁止内网地址。
- **浏览器存储**：仅用 IndexedDB（`src/lib/idbStorage.ts`）保存当前草稿配方、用 localStorage 保存轻量 UI 偏好（`pose_atlas_client_prefs_v4`），已生成作品与历史记录统一持久化在 D1 + R2。
- **通知**：业务代码统一使用 `@/lib/notifications` 的 `toast`，它处理了 Sonner 溢出提示的计时问题；不要在新代码里直接 `import { toast } from 'sonner'`。
- **路由**：TanStack Router 文件式路由，`src/routeTree.gen.ts` 由 Vite 插件自动生成，**不要手改**。新增页面时创建 `src/routes/<name>.tsx`，在其中 `createFileRoute('/<name>')` 并设置 `staticData.title`，再把导航项加到 `src/components/layout/nav.ts`；运行 dev/build 让路由树重新生成。
- **静态资源**：`vite.config.ts` 设置了 `publicDir: false`，开发/预览时由自定义插件直接从仓库根目录提供 `/data/`、`/thumbs/`、`/img/`、`/og-cover.jpg`、`/robots.txt`、`/sitemap.xml`，同时将 `/api/*` 代理到本地 `wrangler dev`（`127.0.0.1:8787`）。新增根级静态路径时，要同时更新该插件的 `prefixes` 和 `scripts/build.sh` 的复制清单。
- **界面与前端技术栈规范**：
  - **原则**：优先复用成熟库、组件源代码可控、严格限制重复依赖；用户端遵循 `DESIGN.md`（Kinpaku & Tactile Studio Instrument 暖纸箔金微拟物设计，最小字号 `12px` / `text-xs`，禁止蓝紫渐变与彩色外发光）；`/admin` 管理端沿用瑞士极简画廊风（Swiss Minimalist Gallery：0 圆角直角网格、1px 通栏分割细线、高对比黑白排印、等宽字体编号）。
  - **共享组件优先抽取与就地升级**：多个页面共用的 UI 模块（如三库共享的 `PrivateAssetLibraryPanel`、`LibraryPageHeader`、`ShowcaseDialog`、`HorizontalFilterStrip`）严禁按页面复制黏贴成多套实现；优化或修复其中一个页面暴露出的公共体验问题时，必须优先升级共享组件并同步透传参数（如 `desktopCols`），让关联页面一次受益。
  - **工作台双主题与字体统一（强约束，勿返工）**：新建用户端工作台页面必须先对齐 `DESIGN.md` 与 `src/components/extract/ExtractLightTableConsole.tsx`，统一使用 `atelier-glass`、`.ks-foil-hairline`、`bg-card`、`bg-secondary`、`border-border`、`text-foreground`、`text-muted-foreground` 等双主题语义令牌，**严禁将 `ks-obsidian-stage`、`#100F0D`、`#FAFAFA`、`bg-black/*` 硬编码作为整页或整块控制台底板**（导致日间模式突兀发黑）；页面主标题 `<h1>` 统一使用 `.ed-display-serif`，正文与控件统一默认无衬线，`font-mono` 仅用于数字、比例、尺寸与色值；单视口仅允许存在一个朱砂红主按钮（`skin-accent-btn`）。
  - **UI 组件**：统一使用 `shadcn/ui Nova`（`components.json` 中 `style: "radix-nova"`，源码位于 `src/components/ui/`）。
  - **图标**：统一使用 `Lucide`（`lucide-react`）。
  - **动画**：统一使用 `Motion`（`motion/react`）。
  - **分栏布局**：统一使用 `react-resizable-panels`（通过 `@/components/ui/resizable` 封装复用）。
  - **拖拽交互**：统一使用 `dnd-kit`（`@dnd-kit/core`、`@dnd-kit/sortable`、`@dnd-kit/utilities`）。
  - **状态管理**：统一使用 `Zustand`（`zustand`，集中在 `src/store/studioStore.tsx`）。
  - **响应式**：用户可见文案使用简体中文；布局同时考虑桌面与手机（容器查询 `@container` / `@lg/...`）。
  - **组件头部信息排布**：整站保持行为与视觉逻辑统一——一般情况下，组件/区块的**左上方**放置标题与操作按钮，**右上方**放置所选名称、状态或说明文字。
  - **工作室模型、提示词与积分展示约定（强约束，勿返工）**：
    - **严禁在任何用户端前端页面、弹窗（含工作台、我的作品、任务详情、筛选器、进度提示等）及非管理员 API 返回中出现旧画师花名**（`STUDIO_ARTISTS` 中的 `白匣造物主`、`星舰造像师`、`蕉糖幻想家`、`缪斯织梦师`、`旋梦造境师` / `artist.name`）、**底层上游技术模型 ID** 与**内部生图提示词/编译指令**（`prompt`、`输入内容与提示词`、`查看指令`、`展开完整提示词` 等）。用户端统一公开**模型系列名**（`PROVIDER_MODEL_LABELS`：`GPT` / `Grok` / `Banana` / `Muse` / `Seedream` 及对应系列全称）、管理员配置的画笔名称（`profileName` / `displayName`）、用户自选的配方摘要（`recipeSummary`）与补充细节（`sceneNote`）。
    - 精灵选择卡片中**禁止在精灵头顶压铭牌遮挡动画**；模型短名统一放在精灵脚下单行 `truncate` 展示，下方画笔快捷槽仅用紧凑色阶宝石胶囊指示，避免窄卡文字堆叠溢出；**单次生成积分费用仅在最底部的生成主按钮上展示**，禁止在精灵卡片、画笔胶囊、面板右上角等各处散落显示积分费用。
  - **用户端文案、门户体验与展示素材约定（强约束，勿返工）**：
    - **做出来，不要说出来（单一命名 + 零碎碎念）**：用户端界面不是设计稿或开发文档。**严禁在标题、副标题、标签或提示条中解释设计思路、动效手法、前后端实现细节或写括号说明书**（如「AI 画纯图，前端叠字」「全纯前端实时生效，0 积分」「单选 / 可任意多选」「01 · / 02 ·」等）；**同一功能或概念在导航、页头、按钮与模块内必须只用一个规范名称**，禁止同义多称呼。
    - **大众直觉文案与默认暖纸浅色基调（去「暗房」摄影黑话）**：保留画册/画室的视觉质感，但**严禁在任何用户可见文案（品牌定位、主标题、主题名、状态提示、Toast、无障碍标签）中使用冷僻摄影术语**（「暗房」「显影」「冲印」「印相」等），统一使用「AI 视觉创作平台」「浅色模式 / 深色模式」「正在绘制成图」「生成完成」「影棚」等直白表达；新访客默认采用暖白浅色模式（`light`），浅色页面中的深色 WebGL/影院舞台须用圆角留白画框承托，避免整屏突兀压黑。
    - **门户质感优先**：用户端门户与展示区块注重留白、节奏与连贯的渐进式动效（如全屏滚动驱动序列），**严禁做成沉闷朴素的后台管理端方框、表单网格或窄盒轮播**。
    - **真实展示与去深度图宣传**：不再将白模深度图作为首页或核心亮点宣传；凡展示「参考素材 → 成品图」的案例，**必须使用真实一一对应的素材原图与基于该组素材生成的实拍成品**，禁止用无关样图凑数；代表开放创意的留白位（如 `？`）应突出未知与开放感，不可写死为单一固定维度，且整体交互不可偏重三轨配方。
    - **拒绝凑数模板与单点挤牙膏**：严禁在主创作区堆砌小规模写死提示词枚举或纯遮挡成品图的无功能装饰玩具（灵感入口须对接真实活数据）；当用户指出某一类交互/文案/视觉毛病时，必须立即横向拉网排查当前页面及关联弹窗的同类问题，一次收口；巡检或修复过程中顺带发现的关联问题（如共享组件排版瑕疵、外部入口过期文案），只要不与当前任务冲突，一并直接修复收口。
    - **用户视角主动审视（A / A+ / A- 原则）**：设计与实现每项交互或功能时，严禁只按需求字面机械交付「A」然后等用户挑毛病。动手前与验收前都必须以真实用户视角走完完整操作路径，主动评估：**做减法（A-）**——是否引入了不影响产出、徒增心智负担或性价比极低的冗余开关/功能，先提出砍掉；**做补齐（A+）**——围绕该操作的紧邻痛点（如单张拖拽后的批量同步、预览与导出一致、模式切换后的冗余输入框收起、刷新后现场保留、手感与边界防裁切），主动打磨到位或给出清晰选项，而非拆成多轮挤牙膏修复。
    - **交付前界面与交互自检铁律（强制，勿等用户挑刺）**：每次新增或修改界面、弹窗、抽屉或 Prompt 模板，交卷前必须逐条自检以下 5 项，不通过直接就地修完再回复：
      1. **同屏唯一入口**：同一个弹窗、抽屉、卡片或区块内，**严禁出现两个指向同一功能/弹窗的按钮或链接**（如顶栏放一个、底栏又放一个，或新增底部操作条后忘记删掉 `···` 菜单里的旧入口）；同一功能只用唯一规范命名。
      2. **无嵌套重复标题与层级倒挂**：外层弹窗/抽屉已有标题时，内嵌子组件禁止再重复渲染同义标题，内部二级标签字号与字重不得高于外层标题。
      3. **最窄容器与像素尺寸核算**：公共浮层/弹窗必须验证最窄调用方容器（防被窄栏宽度或 `overflow-hidden` 裁切，必要时 Portal 独立宽度）；按钮/徽章/关闭图标须核对实际高度与垂直居中，严禁把小控件撑爆容器。
      4. **跨媒介/跨场景防误伤**：编写通用生图 Prompt 模板时，必须同时检验写实摄影、二次元插画、3D 与不同性别场景，严禁把单一媒介偏向词（如 `illustration rendering`）写进通用默认模板。
      5. **横向巡检通读全区块**：执行“统一检查同类组件”时，禁止只靠 grep 扫标题行敷衍了事，必须通读每个目标组件的顶栏、主体、底栏与弹层完整交互。
      6. **拒绝在通用图片下方平铺专用工具栏（工具拉数据，而非图推工具）**：严禁在通用成片、拆图结果、素材库弹窗或合影底部无脑平铺「角色设定 / 表情包 / 多人合影 / 逆向拆图 / 存入演员卡」等跨页工具入口（风景/海报/合影与单人角色工具语义割裂）。跨工具复用优先由目标工具页的统一选图器（读取我的作品 / 我的演员卡 / 我的素材）主动拉取；仅在明确单人角色上下文（如单 `@演员` 成片归档，或 `WorkDetailDialog` / `CanvasNodeCard` 的 `···` 二级折叠菜单）克制提供。
      7. **跨页 URL 参数与会话交接闭环**：通过 `?source=` / `?cast=` / `?characterId=` / `?forge=` 接力状态时，未登录须先拦截认证；手动换图或切换主体 ID 时必须重置关联旧成图/旧版本防止串卡；站内含 `?query` 的动态跳转路径（如通知 `linkPath`）一律使用 `navigate({ href })` 而非 `navigate({ to })`。
      8. **单一业务口径下沉与语义色校验**：画笔模式兼容、参考图上限（含 `@演员`）、排队 `aheadCount`（`0` 时不显示「前方 0 项」）与轮询容错（401/403/404 立刻中止 + 连续网络错误熔断）必须保持前后端及抽屉/主流程口径一致；禁止使用未在 `src/index.css` 声明的语义色类，暗色 `.dark` 全局底色与组件硬编码色温须严格对齐 `DESIGN.md` 暖黑曜石体系（禁止冷蓝灰 `#16161a` / `#212128` / `#232328`），浅色金字须用 `#855B00` 保障 AA 对比度。
      9. **账号切换与缓存隔离铁律**：所有用户态 React Query 键必须包含 `user?.id`（禁止仅用布尔 `Boolean(user)`）；登出、切号、401 失效或过期会话重载时必须同步清空用户态 Query 缓存、IndexedDB/sessionStorage 草稿与弹窗流水/通知状态，防止跨号串图或卡死在「生成中…」。
      10. **React 19 严格模式与弹窗状态防坑**：禁止在 `setState` 更新器内执行 `ref.push` / 触发其他 `setState` 副作用；禁止用 `useState(open)` 做 `open !== prevOpen` 同步（首屏 `open=true` 时永不触发，应从初始 props 初始化或按参数签名同步）；`snapshot.localEdit`（局部重绘）作品未保存蒙版与图钉坐标，禁止开放整图「套用 / 重新生成」以免误扣积分。
  - **工坊页边界与生图参数设计约定**：
    - **独立工具各自成页**：创作意图独立的工具（如 `角色设定` `/character-sheet` 与 `表情包` `/stickers`）应拆分为独立路由与导航项，通过 `?source=` 等 URL 参数跨页流转，不要用 Tab 硬拼在同一页。
    - **参数正交、原子且忠实原图**：生图选项必须完全正交、不可跨组重叠，子选项保持单一原子且男女通用（**禁止 `A与B` 捆绑**，如「手部与美甲」导致给无美甲或男性角色凭空加戏）；当某维度对当前模式不适用时（如半身视图的全身站姿）应明确置灰并在 Prompt 中剔除。
    - **尊重生图模型实际能力与安全边界**：优先提供高成功率规格（舍弃单格过小必糊的凑数选项，避免对肢体可能越界的整图做机械等分裁切）；编译英文 Prompt 时严禁使用易触发上游安全审核误杀的脱衣/内搭类措辞（如 `coat-off` / `inner layer`）；上传超大参考图前应压缩至合适分辨率以降低超时率。
- **依赖**：项目没有测试框架，也没有 Oxfmt 脚本；严格限制重复依赖，不要引入功能重叠的同类库。升级/新增依赖后用 pnpm 更新 `pnpm-lock.yaml`。

## 常见任务提示

- **新增图库页面或筛选**：先看 `src/routes/poses.tsx` 或 `costumes.tsx` 的查询、分页（默认每次 60 条）、灯箱和「加入配方」模式；复用 `EmptyState`、`ShowcaseDialog`、`GalleryHoloCard` 等通用组件。
- **新增云端生图厂商**：同步修改 `shared/studio.ts`（`PROVIDER_ORDER`、`PROVIDER_META`、`PROVIDER_MODEL_LABELS`、`STUDIO_ARTISTS`、`DEFAULT_PROVIDER_PARAMS`）、`migrations/` 中 `provider_configs.provider_id` 约束、`server/aiProviders.ts`、`src/routes/admin.index.tsx` 参数面板。
- **修改 ComfyUI 插件**：独立 Python 节点在 `comfyui_plugin/nodes.py`、`routes.py`、`web/extension.js` + `style.css`（纯 JS，无构建步骤）。改完用 `python -m compileall __init__.py comfyui_plugin` 做语法检查。
- **修改图片/数据**：跑 `python scripts/verify.py`；改动生成脚本后重新生成 `*-zh.json` 并抽查首条与边界条目。

## 验证清单

当前仓库没有自动化测试。提交前至少执行：

```bash
pnpm build     # 含 tsc -b 类型检查（覆盖 src、vite.config.ts 与 worker/server）
pnpm lint
```

涉及后端或 UI 时启动 `pnpm dev:all`，手动检查 `/`、`/poses`、`/costumes`、`/portraits`、`/studio`、`/admin/login`、`/admin`，并验证：

- 管理员初始化/登录、厂商加密配置保存（不泄漏密钥）、用户注册/登录、卡密兑换与手动调积分。
- 管理端独立会话（`/admin/login`、`pose_atlas_admin_sid`）与 11 个管理分区（`overview`/`users`/`redeem`/`suppliers`/`api`/`jobs`/`styles`/`access`/`prompts`/`sanitize`/`descriptions`）的权限校验、筛选分页及未保存离开提醒正常。
- 生图失败自动全额退还积分、R2 文件仅本人/管理员可访问、跨设备「我的作品」（`/works` 与创作台作品弹窗）列表与对比正常。
- 部署构建用 `bash scripts/build.sh`，确认 `dist/` 包含 `data/thumbs/img`，并留意 Cloudflare 的单文件 25 MiB、文件数 20,000 限制。

## 参考文档

- `docs/PRODUCT-VISION-AND-ROADMAP.md`：产品定位升级（去三轨化、去配方中心化，转向平等、多入口的 AI 视觉暗房与创作平台）与功能演进路线图。
- `README.md`：功能、数据规模、完整目录结构、部署方式。
- `docs/cloudflare-d1-r2.md`：Cloudflare Workers + D1 + R2 本地联调、数据库迁移与线上部署步骤。
- `docs/GCP-VPS.md`：全部 4 台在线 VPS（`gcp-tokyo`、`tencent-tokyo`、`oci-cpa`、`oci-nexusdock`，统一 `~/.ssh/oci_vps` 免密登录）的 SSH 连接别名、目录布局与常用运维命令。
- `docs/SHISEI-COSTUMES.md`、`docs/GIA-ANIME-COSTUMES.md`：两类外部服装数据说明。
- `skills/`：姿势/服装/人像检索技能包及图片来源限制。

## 内容与许可边界

前端代码（`src/`）、ComfyUI 插件（`comfyui_plugin/`）和脚本（`scripts/`）以 MIT 协议开源；`img/`、`thumbs/`、`data/` 中的图片与原始数据**不在此协议覆盖范围内**。不要将图库图片打包倒卖或付费分发；CharaDB 图片仅在线引用，并受原作者条款限制。
