# CASTDECK Motion & Interaction System

全站动效治理与工程落地活体规范。所有新增页面、组件、弹窗、微交互与 3D 舞台必须遵循本文档，并与 `DESIGN.md`、`src/lib/motionTokens.ts`、`src/index.css` 保持单一事实来源。

## 1. 动效分层与频率预算

| 交互频次 | 规范 | 站内标杆 |
| --- | --- | --- |
| **极高频（100+ 次/天）** | **0ms 零动画**，立即响应 | `CommandPalette`（`DialogContent instant`） |
| **高频（数十次/天）** | 仅合成层轻量反馈（≤ 180ms），禁止位移入场阻挡阅读 | `<Button>`、顶栏导航、筛选胶囊、图库卡片 |
| **中频（弹层 / 抽屉 / 提示）** | 标准 `ease-out` / `ease-drawer`（150–260ms），带触发源 `transform-origin` | Radix `Dialog`/`Popover`/`Tooltip`、画笔上拉抽屉（`origin-bottom`） |
| **低频高光（仪式与叙事）** | 物理弹簧与自定义舞台，可占更长预算但必须可打断、可降动、离屏即休眠 | 盲盒手撕 `PackStage`、首页五幕 `GoldenThreadScene`、画家精灵出差 `SpriteTravelPortal` |

## 2. 唯一事实令牌（禁止手写零散曲线）

所有缓动与弹簧均从 `src/lib/motionTokens.ts` 与 `src/index.css` 复用：

- **CSS 令牌**（`src/index.css`）：
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` — 常规 UI 进出场与按压回弹
  - `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` — 屏内位移/扫描
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` — 侧栏/底部抽屉滑入
  - `--ease-reveal: cubic-bezier(0.16, 1, 0.3, 1)` — 大画幅长落定进场
  - `--ease-overshoot: cubic-bezier(0.22, 1.38, 0.36, 1)` — 落槽回弹与点火激励
- **JS/Motion 令牌**（`src/lib/motionTokens.ts`）：
  - `MOTION_EASE_OUT` / `MOTION_EASE_IN_OUT` / `MOTION_EASE_DRAWER` / `MOTION_EASE_REVEAL`
  - `MOTION_SPRING_CRISP`（切换胶囊、顶栏导航、图标复位）
  - `MOTION_SPRING_TACTILE`（卡片展开、印章落印、配方坞展开）
  - `MOTION_SPRING_SCROLL`（滚动驱动阻尼）
  - `HOVER_INTENT_WARMUP_MS (380ms)` / `HOVER_INTENT_RESET_MS (400ms)`（全局 Tooltip 意图预热与连续瞬切）

## 3. 工程铁律（巡检红线）

1. **Tailwind v4 独立变换属性陷阱**：Tailwind v4 将 `scale-*`、`translate-*`、`rotate-*` 编译为独立 CSS 属性（而非 `transform`）。凡搭配 `active:scale-*` / `hover:scale-*` / `hover:-translate-y-*` / `rotate-*` 使用自定义过渡时，**必须显式包含对应属性**（如 `transition-[scale,background-color]`、`transition-[transform,scale,translate,...]` 或内置 `transition-transform`），严禁漏写导致 0ms 硬切；同时避免使用裸 `transition` 泛过渡。
2. **禁止项**：严禁 `transition-all` / `transition: all`、严禁对 UI 使用 `ease-in`、严禁 `scale(0)` 凭空出现（最低 `0.90–0.96` + 透明过渡）、严禁对 `width`/`height`/`left`/`top` 做高频逐帧过渡、严禁在同一元素上叠加两套按压缩放（如 `<ViewfinderButton>` 再叠 `.skin-accent-btn` 或 `.ks-keycap`）；严禁在高频导航/工具栏上使用磁吸漂移（`MagneticControl`）或 SVG 粘滞滤镜（`GooeySvgFilter`）。
3. **单一 `transform` 所有权与路由轻量过渡**：禁止在同一个 DOM 节点上混用 Motion `animate`/`scale` + CSS `transition-transform` + `pointermove` 直写 `el.style.transform`；必须拆分外层进场容器与内层指针倾斜节点，并在指针移动期间临时关闭 CSS `transform` 过渡（`GalleryMasonryCard` / `GalleryExperience`）。高频切页容器 `StageRouteTransition` 仅使用 `120ms` 纯 `opacity` 淡入（零位移、零 `scale`）；共享 `layoutId` 导航轨须包裹独立 `<LayoutGroup>` 且避免右侧动态增删按钮挤压居中导航。
4. **声音克制**：后台 `/admin` 全站静音；用户端仅在仪式交互（盲盒撕包、快门出图、印章落印、黄铜放大镜）触发 Web Audio 拟音，常规按钮/Tab/输入一律静音。
5. **物理速度必须时间归一化且带停手衰减**：拖拽惯性类组件（如 3D 画风轮盘、立方体）必须用 `delta / dtMs` 计算速度并在松手停顿 >80ms 时清零残速，阻尼吸附使用帧率无关指数插值 `1 - Math.exp(-k * dt)`。
6. **可打断性优先**：禁止在高频切换面板上使用 `<AnimatePresence mode="wait">` 搭配弹簧退场；命令式 `animate(...)` 必须保存句柄并在下次交互和卸载时 `.stop()`；切包/重开新任务时必须清空上一轮计时器与交付态；盲盒拖拽保留半撕漏光手感、直接轻点一步顺滑拆封。
7. **强制离屏与后台零空转**：所有无限 CSS 动画（跑马灯、按钮扫光、精灵光环/粒子）必须挂 `useOffscreenPauseRef`；所有 WebGL / Canvas / rAF 与 React `setTimeout`/`setInterval`（含 `Stack` 自动轮播）必须同时响应 `IntersectionObserver` 与 `document.visibilitychange`，静止态即刻休眠；主题切换 `startViewTransition` 须在后台标签页降级直切。
8. **无障碍与触屏边界**：
   - React 组件统一使用 `useReducedMotion()` 或 `prefersReducedMotionNow()`，禁止手写散落 `window.matchMedia('(prefers-reduced-motion: reduce)')`；全局骨架屏 `[data-slot="skeleton"]` 与脉冲点统一在 `src/index.css` 降噪停动。
   - `prefers-reduced-motion: reduce` 意味着**保留状态与透明反馈、去除位移与晃动**，且不得破坏任何可点击状态（如盲盒 `PackStage` 降动效下单点即展扇并同步写入卡位）或残留静态装饰层（如扫光、执笔静息角度）。
   - `pointermove` 倾斜与悬停声效必须判断 `e.pointerType === 'mouse'`，避免触屏轻点锁死悬停态。
   - 磨砂玻璃表层均须纳入 `@media (prefers-reduced-transparency: reduce)` 降级。

## 4. 回归验收清单

- **静态红线**：`src/` 用户端 `transition-all` 为 0、`transition-[transform,...]` 搭配 `scale-*` 漏写 `scale` 为 0、散落硬编码缓动数组为 0，`pnpm build` 与 `pnpm lint` 零警告通过。
- **实机抽检（桌面 1440px + 手机 390px + 浅/深双主题）**：
  - `/`：5 位模型精灵（含星澜果冻 `Seedream`）底部名称基线齐平，实色金标题与纯图拍立得无截断；`Ctrl+K` 命令面板 `animationName: none` 0ms 瞬开瞬关。
  - `/blindbox`：轻点一步拆封，降动效下单击即刻展开 3 张可点卡面并直接入槽。
  - `/studio` & `/canvas`：390px 下创作台顶部 HUD 与底部参考条零重叠；画布素材抽屉与小地图同频避让，右键菜单不越出视口边界。
