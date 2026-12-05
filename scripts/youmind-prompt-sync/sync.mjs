#!/usr/bin/env node
/**
 * YouMind-OpenLab 开源提示词精选同步脚本（零外部依赖，Node.js 20+）
 *
 * 协议核验（2026-12）：
 * - awesome-nano-banana-pro-prompts / awesome-gpt-image-2 / awesome-seedream-4.5: CC BY 4.0（需保留署名与来源链接）
 * - ai-image-prompts-skill (references/*.json): MIT License
 *
 * 工作流：
 * 1. 拉取 YouMind-OpenLab 官方仓库（awesome README 中英双语合并，或 skill-json 分类库）
 * 2. 展开 Raycast 参数占位符、按画廊质量门禁过滤信息图/UI/纯文字卡、映射至本站 6 大分类
 * 3. 调用 POST /api/gallery/check-existing 前置查重，再分批推送至 POST /api/gallery/ingest（默认入 pending 审核队列）
 * 4. 顺带统计高频 X 原作者榜单，用于反哺 /admin X 博主白名单
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const AWESOME_REPOS = {
  'nano-banana': {
    repo: 'YouMind-OpenLab/awesome-nano-banana-pro-prompts',
    profileName: 'Nano Banana',
    campaignSlug: 'nano-banana-pro-prompts',
    license: 'CC BY 4.0',
  },
  'gpt-image-2': {
    repo: 'YouMind-OpenLab/awesome-gpt-image-2',
    profileName: 'GPT Image',
    campaignSlug: 'gpt-image-2-prompts',
    license: 'CC BY 4.0',
  },
  seedream: {
    repo: 'YouMind-OpenLab/awesome-seedream-4.5',
    profileName: 'Seedream',
    campaignSlug: 'seedream-4.5-prompts',
    license: 'CC BY 4.0',
  },
}

const SKILL_REPO = 'YouMind-OpenLab/ai-image-prompts-skill'
const DEFAULT_SKILL_CATEGORIES = [
  'profile-avatar',
  'social-media-post',
  'game-asset',
  'comic-storyboard',
]

const INFOGRAPHIC_TITLE_RE =
  /信息图|資訊圖|图表|圖表|思维导图|流程图|时间轴|时间线|卡片|引言卡|名言卡|知识卡|闪卡|日历|日程|清单|简历|PPT|幻灯片|仪表盘|数据可视化|Bento\s*网格|网页设计|界面设计|UI\s*设计|App\s*界面|流程图|架构图|教程图|科普图|对比表|价格表|菜单设计|食谱卡|二维码|infographic|bento\s*grid|flowchart|mind\s*map|timeline|cheat\s*sheet|flashcard|quote\s*card|ui\s*design|app\s*ui|dashboard|wireframe|landing\s*page|slide\s*deck|resume|diagram|chart|calendar|schedule|menu\s*design|qr\s*code/i

const INFOGRAPHIC_PROMPT_RE =
  /\b(infographic|bento\s*grid|flowchart|mind\s*map|cheat\s*sheet|wireframe|saas\s*dashboard|ui\s*mockup|comparison\s*table|org\s*chart|gantt\s*chart)\b|信息图|模块\s*\d|M1\s*[—-]|数据可视化|对比表格/i

const REDRAW_PROMPT_RE =
  /\b(uploaded\s+(?:photo|image|person|face|portrait|picture|reference)|reference\s+(?:image|photo|portrait)|from\s+the\s+uploaded\s+(?:photo|image)|use\s+the\s+(?:attached|provided|uploaded)\s+(?:photo|image))\b|上传的(?:照片|图片|人物|人像|参考图|原图)|(?:保持|保留).{0,12}(?:参考图|上传|原图).{0,8}(?:面部|五官|人物|一致)/i

function parseCliArgs(argv) {
  const opts = {
    mode: (process.env.YOUMIND_MODE || 'awesome').trim(), // awesome | skill-json
    repos: (process.env.YOUMIND_REPOS || 'nano-banana,gpt-image-2')
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    skillCategories: (process.env.YOUMIND_SKILL_CATEGORIES || DEFAULT_SKILL_CATEGORIES.join(','))
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    categories: (process.env.YOUMIND_CATEGORIES || '')
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    maxItems: Math.max(1, Number(process.env.MAX_ITEMS || '60') || 60),
    maxImagesPerPrompt: Math.max(1, Math.min(4, Number(process.env.MAX_IMAGES_PER_PROMPT || '1') || 1)),
    minPromptChars: Math.max(10, Number(process.env.MIN_PROMPT_CHARS || '40') || 40),
    featuredOnly: process.env.FEATURED_ONLY === '1' || process.env.FEATURED_ONLY === 'true',
    requireXSource: process.env.REQUIRE_X_SOURCE === '1' || process.env.REQUIRE_X_SOURCE === 'true',
    includeInfographics:
      process.env.INCLUDE_INFOGRAPHICS === '1' || process.env.INCLUDE_INFOGRAPHICS === 'true',
    autoPublish: process.env.AUTO_PUBLISH === '1' || process.env.AUTO_PUBLISH === 'true',
    dryRun: process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true',
    skipCheckExisting: process.env.SKIP_CHECK_EXISTING === '1',
    exportCreatorsPath: (process.env.EXPORT_CREATORS || '').trim(),
    selfTest: false,
  }

  for (const arg of argv) {
    if (arg === '--self-test') opts.selfTest = true
    else if (arg === '--dry-run') opts.dryRun = true
    else if (arg === '--featured-only') opts.featuredOnly = true
    else if (arg === '--require-x') opts.requireXSource = true
    else if (arg === '--include-infographics') opts.includeInfographics = true
    else if (arg === '--auto-publish') opts.autoPublish = true
    else if (arg.startsWith('--mode=')) opts.mode = arg.slice(7).trim()
    else if (arg.startsWith('--repos=')) {
      opts.repos = arg.slice(8).split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)
    } else if (arg.startsWith('--skill-categories=')) {
      opts.skillCategories = arg.slice(19).split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)
    } else if (arg.startsWith('--categories=')) {
      opts.categories = arg.slice(13).split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)
    } else if (arg.startsWith('--max-items=')) {
      opts.maxItems = Math.max(1, Number(arg.slice(12)) || opts.maxItems)
    } else if (arg.startsWith('--max-images=')) {
      opts.maxImagesPerPrompt = Math.max(1, Math.min(4, Number(arg.slice(13)) || 1))
    } else if (arg.startsWith('--export-creators=')) {
      opts.exportCreatorsPath = arg.slice(18).trim()
    }
  }
  return opts
}

function ghHeaders(accept = 'application/vnd.github+json') {
  const headers = {
    'User-Agent': 'castdeck-youmind-sync/1.0',
    Accept: accept,
  }
  const token = (process.env.GITHUB_TOKEN || '').trim()
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

/**
 * 优先走 GitHub Contents API（base64，避免部分网络环境下 raw.githubusercontent.com 超时）；
 * 超过 1MB 的 JSON 文件自动通过 Git Blobs API 读取，无需直连 raw 域。
 */
async function fetchGitHubFileText(repo, filePath) {
  const apiUrl = `https://api.github.com/repos/${repo}/contents/${filePath}`
  const res = await fetch(apiUrl, {
    headers: ghHeaders(),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) {
    throw new Error(`GitHub API ${repo}/${filePath} 返回 HTTP ${res.status}`)
  }
  const data = await res.json()
  if (typeof data.content === 'string' && data.encoding === 'base64') {
    return Buffer.from(data.content, 'base64').toString('utf8')
  }
  if (data.sha) {
    const blobRes = await fetch(`https://api.github.com/repos/${repo}/git/blobs/${data.sha}`, {
      headers: ghHeaders(),
      signal: AbortSignal.timeout(45_000),
    })
    if (blobRes.ok) {
      const blob = await blobRes.json()
      if (typeof blob.content === 'string' && blob.encoding === 'base64') {
        return Buffer.from(blob.content, 'base64').toString('utf8')
      }
    }
  }
  if (typeof data.download_url === 'string') {
    const rawRes = await fetch(data.download_url, {
      headers: { 'User-Agent': 'castdeck-youmind-sync/1.0' },
      signal: AbortSignal.timeout(45_000),
    })
    if (rawRes.ok) return rawRes.text()
  }
  throw new Error(`无法解码 GitHub 文件内容: ${repo}/${filePath}`)
}

/** 展开 Raycast 动态参数占位符，避免把 {argument name="..." default="..."} 直接写入生图提示词 */
export function unwrapRaycastArguments(text) {
  if (!text) return ''
  return String(text)
    .replace(/\{argument\s+([^}]+)\}/gi, (_, attrs) => {
      const defMatch =
        attrs.match(/default\s*=\s*"([^"]*)"/i) || attrs.match(/default\s*=\s*'([^']*)'/i)
      if (defMatch && defMatch[1].trim()) return defMatch[1].trim()
      const nameMatch =
        attrs.match(/name\s*=\s*"([^"]*)"/i) || attrs.match(/name\s*=\s*'([^']*)'/i)
      return nameMatch ? nameMatch[1].trim().replace(/_/g, ' ') : ''
    })
    .replace(/\r\n/g, '\n')
    .trim()
}

export function extractXTweetInfo(url) {
  const s = String(url || '').trim()
  const m = s.match(/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([a-zA-Z0-9_]{1,30})\/status(?:es)?\/(\d{10,25})/i)
  if (!m) return null
  return {
    handle: m[1],
    tweetId: m[2],
    canonicalUrl: `https://x.com/${m[1]}/status/${m[2]}`,
  }
}

export function extractXHandleFromProfileUrl(url) {
  const s = String(url || '').trim()
  const m = s.match(/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([a-zA-Z0-9_]{1,30})(?:\/|\?|$)/i)
  if (!m) return ''
  const handle = m[1]
  if (/^(home|explore|search|i|intent|share|hashtag)$/i.test(handle)) return ''
  return handle
}

/** 与 server/galleryAiParser.ts 的 mapStaticCategory 保持完全一致的 6 分类映射 */
export function mapGalleryCategory(title, description, promptText, skillSlug = '') {
  const combined = `${skillSlug} ${title || ''} ${description || ''} ${(promptText || '').slice(0, 600)}`.toLowerCase()
  if (/动漫|二次元|国漫|插画|漫画|赛璐璐|手绘|水彩|油画|q\s*版|anime|manga|cel[- ]?shaded|illustration|comic|storyboard|chibi|ghibli|webtoon|game-asset|character\s*sheet/.test(combined)) {
    return '动漫次元'
  }
  if (/古风|国潮|唐风|宋制|汉服|仙侠|武侠|国风|剑器|长安|水墨|丹青|旗袍|新中式|guofeng|hanfu|qipao|tang\s*dynasty|ink\s*wash|chinese\s*style/.test(combined)) {
    return '古风国潮'
  }
  if (/制服|职场|\bol\b|护士|空姐|水手服|\bjk\b|校服|女仆|兔女郎|cosplay|泳装|比基尼|狐妖|恶魔|\buniform\b|\bmaid\b|\bbunny\b|\bswimsuit\b|\bbikini\b|\bnurse\b|\bsailor\b/.test(combined)) {
    return '制服角色'
  }
  if (/赛博|机甲|科幻|奇幻|超现实|海报|浮雕|纸艺|瓷盘|像素|微缩|小行星|移轴|建筑|风景|静物|手办|盲盒|粘土|黏土|3d\s*渲染|等距|产品|商品|美食|饮料|汽车|动物|landscape|scenery|architecture|surreal|poster|miniature|pixel|isometric|3d\s*render|product|still\s*life|figurine|clay|diorama|typography|logo|food/.test(combined)) {
    return '创意艺术'
  }
  if (/抓拍|自拍|日常|居家|卧室|手机|生活感|街拍|咖啡馆|随拍|镜前|\bdaily\b|\bindoor\b|iphone|candid|selfie|casual|everyday|snapshot|street\s*photo/.test(combined)) {
    return '日常抓拍'
  }
  return '时尚写真'
}

export function isInfographicOrNonArt(title, description, promptText) {
  const head = `${title || ''} ${description || ''}`
  if (INFOGRAPHIC_TITLE_RE.test(head)) return true
  if (INFOGRAPHIC_PROMPT_RE.test((promptText || '').slice(0, 1200))) return true
  return false
}

export function looksLikeReferenceRedraw(promptText, promptZh) {
  return REDRAW_PROMPT_RE.test(`${(promptText || '').slice(0, 1200)} ${(promptZh || '').slice(0, 1200)}`)
}

/** 解析 YouMind awesome-* 仓库由 markdown-generator.ts 生成的 README.md / README_zh.md */
export function parseAwesomeReadme(markdown) {
  const text = String(markdown || '').replace(/\r\n/g, '\n')
  const headingRe = /^### No\.\s+(\d+):\s*(.+)$/gm
  const matches = Array.from(text.matchAll(headingRe))
  const items = []

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length
    const block = text.slice(start, end)
    const title = matches[i][2].trim()

    const featured = /!\[Featured\]|badge\/⭐-Featured/i.test(block)
    const langMatch = block.match(/!\[Language-([A-Z0-9_-]+)\]/i)
    const language = langMatch ? langMatch[1].toLowerCase() : ''

    // 描述块：#### 📖 ... 到 #### 📝 ...
    const descMatch = block.match(/####\s*📖[^\n]*\n+([\s\S]*?)(?=\n####\s*📝|\n####\s*🖼️|$)/)
    const description = descMatch ? descMatch[1].trim() : ''

    // 提示词代码块：#### 📝 后的第一个 fenced code block
    const promptSectionMatch = block.match(/####\s*📝[^\n]*\n+([\s\S]*?)(?=\n####\s*🖼️|\n####\s*📌|$)/)
    let promptRaw = ''
    if (promptSectionMatch) {
      const fenceMatch = promptSectionMatch[1].match(/```[^\n]*\n([\s\S]*?)\n```/)
      promptRaw = fenceMatch ? fenceMatch[1] : promptSectionMatch[1].trim()
    }
    const prompt = unwrapRaycastArguments(promptRaw)

    // 预览图 URL
    const imageUrls = []
    const imgRe = /<img\s+[^>]*src=["'](https?:\/\/[^"']+)["'][^>]*>/gi
    let imgMatch
    while ((imgMatch = imgRe.exec(block)) !== null) {
      const u = imgMatch[1].trim()
      if (u && !u.includes('img.shields.io') && !imageUrls.includes(u)) {
        imageUrls.push(u)
      }
    }

    // 作者与原帖链接
    const authorMatch = block.match(/-\s*\*\*(?:作者|Author)\s*[:：]?\*\*\s*\[([^\]]+)\]\(([^)]+)\)/i)
    const authorName = authorMatch ? authorMatch[1].trim() : ''
    const authorLink = authorMatch ? authorMatch[2].trim() : ''

    const sourceMatch = block.match(/-\s*\*\*(?:来源|Source)\s*[:：]?\*\*\s*\[[^\]]+\]\((https?:\/\/[^)]+)\)/i)
    const sourceUrl = sourceMatch ? sourceMatch[1].trim() : ''

    const idMatch = block.match(/https?:\/\/youmind\.com\/[^\s)"]+[?&]id=(\d+)/i)
    const youmindId = idMatch ? idMatch[1] : ''
    const youmindUrl = idMatch ? idMatch[0] : ''

    const tweetInfo = extractXTweetInfo(sourceUrl)
    const authorHandle = tweetInfo?.handle || extractXHandleFromProfileUrl(authorLink)

    items.push({
      youmindId,
      youmindUrl,
      featured,
      language,
      title,
      description,
      prompt,
      imageUrls,
      authorName,
      authorLink,
      authorHandle,
      sourceUrl,
      tweetId: tweetInfo?.tweetId || '',
      canonicalTweetUrl: tweetInfo?.canonicalUrl || '',
    })
  }
  return items
}

export function mergeZhAndEnAwesomeEntries(zhItems, enItems) {
  const enById = new Map()
  const enBySource = new Map()
  for (const item of enItems) {
    if (item.youmindId) enById.set(item.youmindId, item)
    if (item.sourceUrl) enBySource.set(item.sourceUrl, item)
  }

  return zhItems.map((zh) => {
    const en = (zh.youmindId && enById.get(zh.youmindId)) || (zh.sourceUrl && enBySource.get(zh.sourceUrl)) || null
    const promptEn = en?.prompt || ''
    const promptZh = zh.prompt || ''
    const hasDistinctEn = Boolean(promptEn && promptEn !== promptZh)
    return {
      ...zh,
      promptText: hasDistinctEn ? promptEn : promptZh,
      promptZh: hasDistinctEn ? promptZh : /[\u4e00-\u9fa5]/.test(promptZh) ? promptZh : '',
      imageUrls: zh.imageUrls.length > 0 ? zh.imageUrls : en?.imageUrls || [],
    }
  })
}

export function buildIngestPayloads(records, opts) {
  const payloads = []
  const seenExternalIds = new Set()
  const stats = {
    totalRaw: records.length,
    skippedNoImage: 0,
    skippedShortPrompt: 0,
    skippedInfographic: 0,
    skippedNotFeatured: 0,
    skippedNotX: 0,
    skippedCategory: 0,
    skippedDuplicateInRun: 0,
  }

  for (const rec of records) {
    if (payloads.length >= opts.maxItems) break
    if (!Array.isArray(rec.imageUrls) || rec.imageUrls.length === 0) {
      stats.skippedNoImage += 1
      continue
    }
    const cleanPromptText = (rec.promptText || '').trim()
    const cleanPromptZh = (rec.promptZh || '').trim()
    const effectiveLen = Math.max(cleanPromptText.length, cleanPromptZh.length)
    if (effectiveLen < opts.minPromptChars) {
      stats.skippedShortPrompt += 1
      continue
    }
    if (opts.featuredOnly && !rec.featured) {
      stats.skippedNotFeatured += 1
      continue
    }
    if (opts.requireXSource && !rec.tweetId) {
      stats.skippedNotX += 1
      continue
    }
    if (!opts.includeInfographics && isInfographicOrNonArt(rec.title, rec.description, cleanPromptText || cleanPromptZh)) {
      stats.skippedInfographic += 1
      continue
    }

    const category = mapGalleryCategory(rec.title, rec.description, cleanPromptText || cleanPromptZh, rec.skillSlug)
    if (opts.categories.length > 0 && !opts.categories.includes(category)) {
      stats.skippedCategory += 1
      continue
    }

    const baseExternalId = rec.tweetId
      ? `x:${rec.tweetId}`
      : rec.youmindId
        ? `youmind:${rec.youmindId}`
        : ''
    if (!baseExternalId) continue

    const imagesToTake = rec.imageUrls.slice(0, opts.maxImagesPerPrompt)
    for (let idx = 0; idx < imagesToTake.length; idx++) {
      if (payloads.length >= opts.maxItems) break
      const imageUrl = imagesToTake[idx]
      if (!/^https:\/\//i.test(imageUrl)) continue
      const externalId = idx === 0 ? baseExternalId : `${baseExternalId}:img${idx + 1}`
      if (seenExternalIds.has(externalId)) {
        stats.skippedDuplicateInRun += 1
        continue
      }
      seenExternalIds.add(externalId)

      const isX = Boolean(rec.tweetId)
      const postUrl =
        rec.canonicalTweetUrl ||
        (rec.sourceUrl && /^https:\/\//i.test(rec.sourceUrl) ? rec.sourceUrl : '') ||
        rec.youmindUrl ||
        `https://github.com/${rec.sourceRepo}`

      payloads.push({
        platform: isX ? 'x' : 'editorial',
        externalId,
        tweetId: isX ? rec.tweetId : undefined,
        tweetUrl: isX ? rec.canonicalTweetUrl : undefined,
        postUrl,
        authorHandle: rec.authorHandle || undefined,
        authorName: rec.authorName || (rec.authorHandle ? `@${rec.authorHandle}` : 'YouMind OpenLab'),
        title: (rec.title || 'YouMind 精选作品').slice(0, 80),
        promptText: cleanPromptText.slice(0, 8000),
        promptZh: cleanPromptZh.slice(0, 8000),
        imageUrl,
        profileName: rec.profileName || undefined,
        category,
        creationKind:
          rec.needReferenceImages || looksLikeReferenceRedraw(cleanPromptText, cleanPromptZh)
            ? 'i2i_redraw'
            : 't2i',
        isFeatured: Boolean(rec.featured),
        autoPublish: Boolean(opts.autoPublish),
      })
    }
  }

  return { payloads, stats }
}

export function rankXCreators(records) {
  const byHandle = new Map()
  for (const r of records) {
    if (!r.authorHandle) continue
    const key = r.authorHandle.toLowerCase()
    const cur = byHandle.get(key) || {
      handle: r.authorHandle,
      name: r.authorName || `@${r.authorHandle}`,
      total: 0,
      featured: 0,
      repos: new Set(),
    }
    cur.total += 1
    if (r.featured) cur.featured += 1
    if (r.sourceRepo) cur.repos.add(r.sourceRepo)
    byHandle.set(key, cur)
  }
  return Array.from(byHandle.values())
    .map((c) => ({ ...c, repos: Array.from(c.repos) }))
    .sort((a, b) => b.featured - a.featured || b.total - a.total)
}

async function checkExistingIds(siteOrigin, ingestKey, externalIds) {
  const existing = new Set()
  for (let i = 0; i < externalIds.length; i += 180) {
    const chunk = externalIds.slice(i, i + 180)
    const res = await fetch(`${siteOrigin}/api/gallery/check-existing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ingestKey}`,
      },
      body: JSON.stringify({ externalIds: chunk }),
      signal: AbortSignal.timeout(25_000),
    })
    if (!res.ok) {
      console.warn(`[youmind-sync] check-existing 返回 HTTP ${res.status}，将交由 /ingest 幂等去重`)
      return existing
    }
    const data = await res.json()
    for (const id of data.existingIds || []) existing.add(id)
  }
  return existing
}

async function ingestBatch(siteOrigin, ingestKey, items) {
  const res = await fetch(`${siteOrigin}/api/gallery/ingest`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ingestKey}`,
    },
    body: JSON.stringify({ items }),
    signal: AbortSignal.timeout(90_000),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`POST /api/gallery/ingest 返回 HTTP ${res.status}: ${text.slice(0, 300)}`)
  }
  return JSON.parse(text)
}

async function loadAwesomeRecords(repoKeys) {
  const all = []
  for (const key of repoKeys) {
    const cfg = AWESOME_REPOS[key]
    if (!cfg) {
      console.warn(`[youmind-sync] 忽略未知仓库别名: ${key}（可选: ${Object.keys(AWESOME_REPOS).join(', ')}）`)
      continue
    }
    console.log(`[youmind-sync] 拉取 ${cfg.repo} (${cfg.license}) ...`)
    const [zhMd, enMd] = await Promise.all([
      fetchGitHubFileText(cfg.repo, 'README_zh.md'),
      fetchGitHubFileText(cfg.repo, 'README.md').catch(() => ''),
    ])
    const zhItems = parseAwesomeReadme(zhMd)
    const enItems = enMd ? parseAwesomeReadme(enMd) : []
    const merged = mergeZhAndEnAwesomeEntries(zhItems, enItems).map((item) => ({
      ...item,
      profileName: cfg.profileName,
      sourceRepo: cfg.repo,
      skillSlug: '',
      needReferenceImages: false,
    }))
    console.log(`  -> 解析 ${merged.length} 条（Featured: ${merged.filter((x) => x.featured).length}）`)
    all.push(...merged)
  }
  return all
}

async function loadSkillJsonRecords(skillCategories) {
  const all = []
  for (const slug of skillCategories) {
    const filePath = `references/${slug}.json`
    console.log(`[youmind-sync] 拉取 ${SKILL_REPO}/${filePath} (MIT) ...`)
    const text = await fetchGitHubFileText(SKILL_REPO, filePath)
    const parsed = JSON.parse(text)
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.prompts) ? parsed.prompts : []
    console.log(`  -> 读取 ${list.length} 条`)
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const prompt = unwrapRaycastArguments(item.content || '')
      all.push({
        youmindId: String(item.id || ''),
        youmindUrl: item.id ? `https://youmind.com/zh-CN/nano-banana-pro-prompts?id=${item.id}` : '',
        featured: false,
        language: 'en',
        title: String(item.title || '').trim(),
        description: String(item.description || '').trim(),
        promptText: prompt,
        promptZh: '',
        imageUrls: Array.isArray(item.sourceMedia) ? item.sourceMedia.filter((u) => typeof u === 'string') : [],
        authorName: 'YouMind OpenLab',
        authorHandle: '',
        sourceUrl: '',
        tweetId: '',
        canonicalTweetUrl: '',
        profileName: 'Nano Banana',
        sourceRepo: SKILL_REPO,
        skillSlug: slug,
        needReferenceImages: Boolean(item.needReferenceImages),
      })
    }
  }
  return all
}

function runSelfTest() {
  assert.equal(
    unwrapRaycastArguments('Quote "{argument name="quote" default="Stay Hungry"}" by {argument name="author"}'),
    'Quote "Stay Hungry" by author'
  )

  const sampleZh = `
### No. 1: 日系胶片少女咖啡馆抓拍

![Language-EN](https://img.shields.io/badge/Language-EN-blue)
![Featured](https://img.shields.io/badge/⭐-Featured-gold)

#### 📖 描述

温暖午后阳光下的咖啡馆抓拍人像，自然生活感。

#### 📝 提示词

\`\`\`
午后阳光透过咖啡馆玻璃洒在少女侧脸，胶片颗粒质感，自然抓拍镜头，景深柔和，{argument name="drink" default="冰美式"}放在木桌上。
\`\`\`

#### 🖼️ 生成图片

##### Image 1

<div align="center">
<img src="https://cms-assets.youmind.com/media/demo1.jpg" width="700" alt="demo">
</div>

#### 📌 详情

- **作者:** [Alice](https://x.com/alice_ai)
- **来源:** [Twitter Post](https://x.com/alice_ai/status/1991718646570426763)

**[👉 立即尝试 →](https://youmind.com/zh-CN/nano-banana-pro-prompts?id=101)**

---

### No. 2: 高级液态玻璃 Bento 网格产品信息图

![Language-EN](https://img.shields.io/badge/Language-EN-blue)

#### 📖 描述

使用 bento grid 8 模块布局创建信息图。

#### 📝 提示词

\`\`\`
Create an 8-module bento grid infographic with icons, key metrics, and comparison table for any product.
\`\`\`

#### 🖼️ 生成图片

<img src="https://cms-assets.youmind.com/media/demo2.png" width="600">

#### 📌 详情

- **作者:** [Bob](https://x.com/bob_ui)
- **来源:** [Twitter Post](https://x.com/bob_ui/status/1991718646570429999)

**[👉 立即尝试 →](https://youmind.com/zh-CN/nano-banana-pro-prompts?id=102)**
`
  const sampleEn = `
### No. 1: Japanese Film Cafe Portrait

#### 📝 Prompt

\`\`\`
Warm afternoon sunlight through a cafe window onto a young woman, candid film photography, {argument name="drink" default="iced americano"} on wooden table.
\`\`\`

**[👉 Try it now →](https://youmind.com/en-US/nano-banana-pro-prompts?id=101)**
`

  const zhParsed = parseAwesomeReadme(sampleZh)
  const enParsed = parseAwesomeReadme(sampleEn)
  assert.equal(zhParsed.length, 2)
  assert.equal(zhParsed[0].featured, true)
  assert.equal(zhParsed[0].tweetId, '1991718646570426763')
  assert.equal(zhParsed[0].authorHandle, 'alice_ai')
  assert.ok(zhParsed[0].prompt.includes('冰美式'))
  assert.ok(!zhParsed[0].prompt.includes('{argument'))

  const merged = mergeZhAndEnAwesomeEntries(zhParsed, enParsed).map((x) => ({
    ...x,
    profileName: 'Nano Banana',
    sourceRepo: 'YouMind-OpenLab/awesome-nano-banana-pro-prompts',
  }))
  assert.ok(merged[0].promptText.includes('iced americano'))
  assert.ok(merged[0].promptZh.includes('冰美式'))

  const { payloads, stats } = buildIngestPayloads(merged, {
    maxItems: 10,
    maxImagesPerPrompt: 1,
    minPromptChars: 30,
    featuredOnly: false,
    requireXSource: false,
    includeInfographics: false,
    categories: [],
    autoPublish: false,
  })
  assert.equal(payloads.length, 1)
  assert.equal(stats.skippedInfographic, 1)
  assert.equal(payloads[0].externalId, 'x:1991718646570426763')
  assert.equal(payloads[0].category, '日常抓拍')
  assert.equal(payloads[0].profileName, 'Nano Banana')
  assert.equal(payloads[0].creationKind, 't2i')
  assert.equal(payloads[0].autoPublish, false)
  assert.equal(looksLikeReferenceRedraw('Completely recreate the uploaded person in 16:9', ''), true)
  assert.equal(looksLikeReferenceRedraw('A serene mountain lake at dawn', ''), false)

  const creators = rankXCreators(merged)
  assert.equal(creators[0].handle, 'alice_ai')
  console.log('[youmind-sync] self-test passed (all assertions OK)')
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.selfTest) {
    runSelfTest()
    return
  }

  const siteOrigin = (process.env.SITE_ORIGIN || '').replace(/\/+$/, '')
  const ingestKey = (process.env.GALLERY_INGEST_KEY || '').trim()
  if (!opts.dryRun && (!siteOrigin || !ingestKey)) {
    console.error('[youmind-sync] 正式入库模式需要配置 SITE_ORIGIN 和 GALLERY_INGEST_KEY（或传 --dry-run / DRY_RUN=1 试跑）')
    process.exit(1)
  }

  const records =
    opts.mode === 'skill-json'
      ? await loadSkillJsonRecords(opts.skillCategories)
      : await loadAwesomeRecords(opts.repos)

  const creators = rankXCreators(records)
  if (creators.length > 0) {
    console.log(`\n[youmind-sync] 发现 ${creators.length} 位 X 原作者，Top 15（可直接反哺 /admin X 博主白名单）：`)
    for (const c of creators.slice(0, 15)) {
      console.log(`  @${c.handle} (${c.name}) — 共 ${c.total} 条，精选 ${c.featured} 条`)
    }
    if (opts.exportCreatorsPath) {
      fs.writeFileSync(opts.exportCreatorsPath, JSON.stringify(creators, null, 2), 'utf8')
      console.log(`[youmind-sync] 已导出完整 X 原作者榜单 -> ${opts.exportCreatorsPath}`)
    }
  }

  const { payloads, stats } = buildIngestPayloads(records, opts)
  console.log('\n[youmind-sync] 过滤统计:', stats)

  const byCategory = {}
  for (const p of payloads) byCategory[p.category] = (byCategory[p.category] || 0) + 1
  console.log(`[youmind-sync] 精选候选 ${payloads.length} 条，分类分布:`, byCategory)

  if (payloads.length === 0) {
    console.log('[youmind-sync] 无符合条件的候选条目，退出。')
    return
  }

  let toPush = payloads
  if (!opts.skipCheckExisting && siteOrigin && ingestKey) {
    const existing = await checkExistingIds(
      siteOrigin,
      ingestKey,
      payloads.map((p) => p.externalId)
    )
    if (existing.size > 0) {
      toPush = payloads.filter((p) => !existing.has(p.externalId))
      console.log(`[youmind-sync] 前置查重命中站内已有 ${existing.size} 条，剩余待推送 ${toPush.length} 条`)
    }
  }

  if (opts.dryRun) {
    console.log('\n[youmind-sync] DRY_RUN 预览前 3 条入库负载：')
    console.log(JSON.stringify(toPush.slice(0, 3), null, 2))
    return
  }

  let totalCreated = 0
  let totalSkipped = 0
  let totalFailed = 0
  // 单批 10 条（每条需服务端下载图并写入 R2，控制在 Worker 单次 CPU 预算内）
  for (let i = 0; i < toPush.length; i += 10) {
    const chunk = toPush.slice(i, i + 10)
    const res = await ingestBatch(siteOrigin, ingestKey, chunk)
    totalCreated += Number(res.created || 0)
    totalSkipped += Number(res.skipped || 0)
    totalFailed += Number(res.failed || 0)
    console.log(
      `  批次 ${Math.floor(i / 10) + 1}/${Math.ceil(toPush.length / 10)}: +${res.created || 0} 新增, ${res.skipped || 0} 重复, ${res.failed || 0} 失败`
    )
  }

  console.log(
    `\n[youmind-sync] 同步完成：新增 ${totalCreated} 条（状态: ${opts.autoPublish ? 'published' : 'pending'}），重复跳过 ${totalSkipped} 条，失败 ${totalFailed} 条`
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('[youmind-sync] 运行失败:', err)
    process.exit(1)
  })
}
