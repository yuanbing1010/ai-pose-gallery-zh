#!/usr/bin/env node
/**
 * YouMind-OpenLab 全历史快照 X 提示词博主自动挖掘脚本（零外部依赖，Node.js 20+）
 *
 * 原理：
 * 1. 通过 git blobless clone (--bare --filter=blob:none) 拉取 YouMind 5 个开源提示词仓的提交历史（支持本地缓存复用，不占 GitHub API 配额）
 * 2. 按时间均匀抽样多个历史快照解析 README_zh.md，按 tweetId 全局去重还原数千条历史精选作品
 * 3. 支持按纯度门禁过滤：信息图占比、视频提示词占比、欧美/非东亚人像占比、创意艺术占比
 * 4. 输出精筛高纯度 X 博主榜单（Markdown + JSON）以及幂等 D1 导入 SQL
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isInfographicOrNonArt, mapGalleryCategory, parseAwesomeReadme } from './sync.mjs'

const MINE_REPOS = [
  { key: 'nano-banana', repo: 'YouMind-OpenLab/awesome-nano-banana-pro-prompts', snapshots: 24 },
  { key: 'gpt-image-2', repo: 'YouMind-OpenLab/awesome-gpt-image-2', snapshots: 16 },
  { key: 'seedream', repo: 'YouMind-OpenLab/awesome-seedream-4.5', snapshots: 8 },
  { key: 'gemini-3', repo: 'YouMind-OpenLab/awesome-gemini-3-prompts', snapshots: 6 },
  { key: 'gpt-image-1.5', repo: 'YouMind-OpenLab/awesome-gpt-image-1.5', snapshots: 6 },
]

// YouMind 视频提示词仓：用于交叉识别「以视频提示词为主」的 X 博主
const VIDEO_REPOS = [
  { key: 'seedance-2', repo: 'YouMind-OpenLab/awesome-seedance-2-prompts', snapshots: 10 },
  { key: 'grok-video', repo: 'YouMind-OpenLab/awesome-grok-imagine-prompts', snapshots: 4 },
]

// 排除官方/平台/纯工具聚合账号，保留真正的个人 AI 创作博主
const BLOCKED_HANDLES = new Set([
  'openai',
  'google',
  'googleai',
  'googledeepmind',
  'geminiapp',
  'xai',
  'grok',
  'midjourney',
  'youmind_ai',
  'youmind',
  'blackforestlabs',
  'stabilityai',
  'runwayml',
  'ideogram_ai',
  'kling_ai',
  'jimeng_ai',
  'fal',
  'replicate',
  'huggingface',
])

const VISUAL_CORE_CATEGORIES = new Set(['时尚写真', '日常抓拍', '制服角色', '古风国潮', '动漫次元'])

const YOUMIND_TITLE_PREFIX_RE =
  /^(?:个人资料\s*\/\s*头像|社交媒体帖子|信息图\s*\/\s*教育视觉图|YouTube\s*缩略图|漫画\s*\/\s*故事板|产品营销|电商主图|游戏素材|海报\s*\/\s*传单|App\s*\/\s*网页设计)\s*[-–—:]\s*/i

export function stripYouMindTitlePrefix(title) {
  return String(title || '').replace(YOUMIND_TITLE_PREFIX_RE, '').trim()
}

const VIDEO_BIO_RE =
  /\b(ai\s*video|video\s*(?:creator|maker|director|prompt|gen|artist)|filmmaker|cinematograph|seedance|kling|veo\s*[23]?|sora|runway|luma|pika|hailuo|motion\s*design|short\s*film|animation\s*director)\b|AI视频|视频创作|视频博主|動画生成|AI動画|映像制作/i

const NON_PORTRAIT_MEME_RE =
  /卡通怪物|黏土|粘土|盲盒|手办|乐高|LEGO|仓鼠|猫猫|狗狗|兔子|狐狸|小狗|小猫|宠物|美食|料理|咖啡杯|汽车|建筑|风景|山脉|星球|宇宙|logo|徽标|贴纸|表情包|壁纸|商品|产品|香水|护肤品|饮料|零食|\b(claymation|figurine|blind\s*box|lego|hamster|cat\b|dog\b|puppy|kitten|monster|creature|animal|food|dish|burger|coffee\s*cup|car\b|vehicle|architecture|building|landscape|scenery|logo|icon|sticker|product\s*shot|perfume|skincare|bottle|packaging|sneaker|shoe|watch|diorama|miniature|isometric)\b/i

const VIDEO_PROMPT_RE =
  /\b(seedance|veo\s*[23]?|sora\s*2?|kling|runway\s*gen|luma\s*dream|pika\s*labs?|hailuo|wan\s*2\.\d|video\s*prompt|cinematic\s*video|slow[- ]motion\s*video|tracking\s*shot|dolly\s*(?:in|out|zoom)|camera\s*(?:pans?|tilts?|orbits?|zooms?|tracks?|glides?|sweeps?)|fpv\s*drone|flythrough|time[- ]?lapse|lip[- ]?sync|\d+\s*[- ]?second\s*(?:clip|video|shot)|00:0\d|\b24\s*fps\b|\b60\s*fps\b|voiceover|sound\s*effects?)\b|视频提示词|视频生成|运镜|推镜头|拉镜头|摇镜|环绕运镜|慢动作视频|一镜到底|配音|音效|口型同步|秒视频/i

const EAST_ASIAN_OR_ANIME_RE =
  /东亚|亚洲|中国|中式|华风|汉服|古风|国风|国潮|旗袍|新中式|仙侠|武侠|日本|日系|和服|浴衣|昭和|原宿|东京|涩谷|新宿|京都|秋叶原|韩国|韩系|韩风|首尔|二次元|动漫|国漫|日漫|赛璐璐|水手服|\bjk\b|洛丽塔|女仆|萌妹|少女|小姐姐|写真|清纯|甜美|胶片人像|港风|台湾|台北|上海|北京|长安|水墨|丹青|\b(east\s*asian|asian\s*(?:woman|girl|female|man|boy|model|portrait|beauty)|chinese|japanese|korean|tokyo|shibuya|kyoto|shinjuku|seoul|shanghai|taipei|hanfu|qipao|cheongsam|kimono|yukata|k-?pop|j-?pop|anime|manga|cel[- ]?shaded|webtoon|manhwa|gyaru|ulzzang|kawaii|bishoujo|cosplay|lolita|maid\s*outfit|sailor\s*uniform|schoolgirl|waifu|ghibli|ukiyo-?e|shinkai)\b/i

const WESTERN_OR_NON_EAST_ASIAN_RE =
  /欧美|西方|白人|金发|金髮|红发|褐发|碧眼|蓝眼|绿眼|雀斑|黑人|非裔|拉丁|拉美|印度|纱丽|阿拉伯|中东|头巾|牛仔|好莱坞|伦敦|巴黎|纽约|迈阿密|洛杉矶|北欧|斯拉夫|维京|希腊|罗马|意大利|法国女人|美国|英国|\b(caucasian|european|western\s*(?:woman|girl|man|model|portrait)|american|british|french\s*(?:woman|girl|man)|italian\s*(?:woman|man)|spanish\s*(?:woman|man)|nordic|slavic|scandinavian|viking|blonde|blond|platinum\s*blonde|golden\s*hair|ginger\s*hair|redhead|auburn\s*hair|freckles|blue\s*eyes|green\s*eyes|hazel\s*eyes|african|black\s*(?:woman|girl|man|male|female|model)|afro\b|dreadlocks|cornrows|latina|latino|hispanic|indian|desi|sari|saree|lehenga|kurta|bindi|south\s*asian|pakistani|bengali|arabic|arab\b|middle\s*eastern|hijab|niqab|turkish|persian|cowboy|cowgirl|hollywood|brooklyn|manhattan|los\s*angeles|miami|london|paris|rome|milan|barbie|victoria'?s?\s*secret|celebrity|taylor\s*swift|scarlett\s*johansson|margot\s*robbie|emma\s*watson|zendaya|angelina\s*jolie|cristiano|ronaldo|messi|elon\s*musk|donald\s*trump|steve\s*jobs|einstein|keanu\s*reeves|henry\s*cavill|timothee|dua\s*lipa|billie\s*eilish|selena\s*gomez|kylie\s*jenner|kim\s*kardashian|sydney\s*sweeney|ana\s*de\s*armas|pedro\s*pascal|brad\s*pitt|leonardo\s*dicaprio)\b/i

export function isVideoPrompt(title, description, prompt) {
  const text = `${title || ''} ${description || ''} ${(prompt || '').slice(0, 1500)}`
  return VIDEO_PROMPT_RE.test(text)
}

export function isEastAsianOrAnimePrompt(title, description, prompt) {
  const text = `${title || ''} ${description || ''} ${(prompt || '').slice(0, 1500)}`
  return EAST_ASIAN_OR_ANIME_RE.test(text)
}

export function isWesternOrNonEastAsianPrompt(title, description, prompt) {
  const text = `${title || ''} ${description || ''} ${(prompt || '').slice(0, 1500)}`
  if (!WESTERN_OR_NON_EAST_ASIAN_RE.test(text)) return false
  // 若明确是东亚/动漫/二次元/国风角色（比如金发二次元动漫少女），不误判为欧美写实人物
  if (/动漫|二次元|漫画|插画|赛璐璐|汉服|古风|国风|和服|浴衣|东亚|日本|韩国|中国|\b(anime|manga|cel[- ]?shaded|east\s*asian|japanese|chinese|korean|hanfu|kimono)\b/i.test(text)) {
    return false
  }
  return true
}

function parseArgs(argv) {
  const opts = {
    top: 40,
    minArt: 2,
    maxInfographicRatio: 0.35,
    maxVideoRatio: 1,
    maxWesternRatio: 1,
    maxCreativeRatio: 1,
    requireEastAsianSignal: false,
    enableFirst: 15,
    autoPublish: false,
    excludeHandles: new Set(),
    confirmedHandles: [],
    cacheDir: path.join(os.tmpdir(), 'youmind-mine-cache'),
    refreshCache: false,
    verifyX: false,
    checkVideoRepos: false,
    outDir: '',
    inspectHandles: new Set(),
    selfTest: false,
  }
  for (const arg of argv) {
    if (arg === '--self-test') opts.selfTest = true
    else if (arg === '--auto-publish') opts.autoPublish = true
    else if (arg === '--refresh-cache') opts.refreshCache = true
    else if (arg === '--verify-x') opts.verifyX = true
    else if (arg === '--check-video-repos') opts.checkVideoRepos = true
    else if (arg === '--require-east-asian') opts.requireEastAsianSignal = true
    else if (arg.startsWith('--top=')) opts.top = Math.max(5, Number(arg.slice(6)) || 40)
    else if (arg.startsWith('--min-art=')) opts.minArt = Math.max(1, Number(arg.slice(10)) || 2)
    else if (arg.startsWith('--max-info-ratio=')) {
      opts.maxInfographicRatio = Math.max(0, Math.min(1, Number(arg.slice(17))))
    } else if (arg.startsWith('--max-video-ratio=')) {
      opts.maxVideoRatio = Math.max(0, Math.min(1, Number(arg.slice(18))))
    } else if (arg.startsWith('--max-western-ratio=')) {
      opts.maxWesternRatio = Math.max(0, Math.min(1, Number(arg.slice(20))))
    } else if (arg.startsWith('--max-creative-ratio=')) {
      opts.maxCreativeRatio = Math.max(0, Math.min(1, Number(arg.slice(21))))
    } else if (arg.startsWith('--enable-first=')) {
      opts.enableFirst = Math.max(0, Number(arg.slice(15)) || 15)
    } else if (arg.startsWith('--exclude=')) {
      for (const h of arg.slice(10).split(/[,，\s]+/)) {
        const clean = h.replace(/^@+/, '').trim().toLowerCase()
        if (clean) opts.excludeHandles.add(clean)
      }
    } else if (arg.startsWith('--confirmed=')) {
      opts.confirmedHandles = arg
        .slice(12)
        .split(/[,，\s]+/)
        .map((h) => h.replace(/^@+/, '').trim())
        .filter(Boolean)
    } else if (arg.startsWith('--inspect=')) {
      for (const h of arg.slice(10).split(/[,，\s]+/)) {
        const clean = h.replace(/^@+/, '').trim().toLowerCase()
        if (clean) opts.inspectHandles.add(clean)
      }
    } else if (arg.startsWith('--cache-dir=')) {
      opts.cacheDir = arg.slice(12).trim()
    } else if (arg.startsWith('--out-dir=')) {
      opts.outDir = arg.slice(10).trim()
    }
  }
  return opts
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

export function pickEvenlySpacedCommits(commits, maxCount) {
  if (!Array.isArray(commits) || commits.length <= maxCount) return commits || []
  const picked = []
  const lastIdx = commits.length - 1
  for (let i = 0; i < maxCount; i++) {
    const idx = Math.round((i * lastIdx) / (maxCount - 1))
    const sha = commits[idx]
    if (sha && !picked.includes(sha)) picked.push(sha)
  }
  return picked
}

function mineRepoViaGit(repoCfg, cacheRoot, refreshCache) {
  fs.mkdirSync(cacheRoot, { recursive: true })
  const dir = path.join(cacheRoot, `${repoCfg.key}.git`)
  const parsedCacheFile = path.join(cacheRoot, `${repoCfg.key}-parsed-v1.json`)

  if (!refreshCache && fs.existsSync(parsedCacheFile)) {
    const cached = JSON.parse(fs.readFileSync(parsedCacheFile, 'utf8'))
    return { ...cached, fromCache: true }
  }

  const url = `https://github.com/${repoCfg.repo}.git`
  if (!fs.existsSync(dir)) {
    runGit(['clone', '--bare', '--filter=blob:none', url, dir], cacheRoot)
  } else if (refreshCache) {
    runGit(['fetch', '--all', '--prune'], dir)
  }

  const logRaw = runGit(['log', '--format=%H', '--', 'README_zh.md'], dir).trim()
  const allCommits = logRaw ? logRaw.split(/\r?\n/).filter(Boolean) : []
  const sampled = pickEvenlySpacedCommits(allCommits, repoCfg.snapshots)

  const entries = []
  for (const sha of sampled) {
    let md = ''
    try {
      md = runGit(['show', `${sha}:README_zh.md`], dir)
    } catch {
      continue
    }
    if (!md) continue
    const parsed = parseAwesomeReadme(md)
    for (const item of parsed) {
      entries.push({ ...item, repoKey: repoCfg.key })
    }
  }
  const payload = { totalCommits: allCommits.length, sampledCount: sampled.length, entries }
  fs.writeFileSync(parsedCacheFile, JSON.stringify(payload), 'utf8')
  return { ...payload, fromCache: false }
}

export function aggregateAndRankCreators(rawEntries, opts) {
  // 1) 按 tweetId 全局去重
  const uniqueWorks = new Map()
  for (const item of rawEntries) {
    if (!item.authorHandle || !item.tweetId) continue
    const existing = uniqueWorks.get(item.tweetId)
    if (!existing) {
      uniqueWorks.set(item.tweetId, {
        ...item,
        repos: new Set([item.repoKey || 'unknown']),
      })
    } else {
      if (item.featured) existing.featured = true
      if (item.repoKey) existing.repos.add(item.repoKey)
      if (!existing.title && item.title) existing.title = item.title
      if (!existing.authorName && item.authorName) existing.authorName = item.authorName
    }
  }

  // 2) 聚合每位 X 博主多维特征
  const byCreator = new Map()
  for (const work of uniqueWorks.values()) {
    const handleLower = work.authorHandle.toLowerCase()
    if (BLOCKED_HANDLES.has(handleLower)) continue

    const cleanTitle = stripYouMindTitlePrefix(work.title)
    const isInfo = isInfographicOrNonArt(cleanTitle, work.description, work.prompt)
    const isVideo = isVideoPrompt(cleanTitle, work.description, work.prompt)
    const isWestern = isWesternOrNonEastAsianPrompt(cleanTitle, work.description, work.prompt)
    const isEastAsian = isEastAsianOrAnimePrompt(cleanTitle, work.description, work.prompt)
    let category = mapGalleryCategory(cleanTitle, work.description, work.prompt)
    // 剔除「漫画/故事板」前缀后，若本身是粘土/动物/商品/建筑等无真人/无动漫角色内容，归入创意艺术
    if (category !== '创意艺术' && NON_PORTRAIT_MEME_RE.test(`${cleanTitle} ${(work.prompt || '').slice(0, 500)}`) && !/女性|女孩|少女|女子|男性|男孩|人物|模特|肖像|人像|自拍|\b(woman|girl|female|lady|man|boy|model|portrait|person|selfie|character)\b/i.test(`${cleanTitle} ${(work.prompt || '').slice(0, 500)}`)) {
      category = '创意艺术'
    }

    let c = byCreator.get(handleLower)
    if (!c) {
      c = {
        handle: work.authorHandle,
        displayName: work.authorName || `@${work.authorHandle}`,
        totalWorks: 0,
        artCount: 0,
        infographicCount: 0,
        videoCount: 0,
        westernCount: 0,
        eastAsianCount: 0,
        creativeArtCount: 0,
        featuredCount: 0,
        visualCoreCount: 0,
        repos: new Set(),
        categories: {},
        samples: [],
      }
      byCreator.set(handleLower, c)
    }
    if (work.authorName && c.displayName.startsWith('@')) {
      c.displayName = work.authorName
    }
    c.totalWorks += 1
    for (const r of work.repos) c.repos.add(r)
    if (work.featured) c.featuredCount += 1
    if (isVideo) c.videoCount += 1
    if (isWestern) c.westernCount += 1
    if (isEastAsian) c.eastAsianCount += 1

    if (isInfo) {
      c.infographicCount += 1
    } else {
      c.artCount += 1
      c.categories[category] = (c.categories[category] || 0) + 1
      if (category === '创意艺术') c.creativeArtCount += 1
      if (VISUAL_CORE_CATEGORIES.has(category)) c.visualCoreCount += 1
      if (c.samples.length < 3 && !isVideo) {
        c.samples.push({
          title: cleanTitle || work.title,
          category,
          featured: Boolean(work.featured),
          isWestern,
          isEastAsian,
          tweetUrl: work.canonicalTweetUrl || work.sourceUrl,
        })
      }
    }
  }

  // 3) 过滤与打分
  const filterStats = {
    excludedByList: 0,
    rejectedLowArt: 0,
    rejectedInfographic: 0,
    rejectedVideo: 0,
    rejectedWestern: 0,
    rejectedCreative: 0,
    rejectedNoEastAsian: 0,
  }

  const confirmedSet = new Set((opts.confirmedHandles || []).map((h) => h.toLowerCase()))
  const confirmedProfiles = []
  const ranked = []
  const inspected = []

  for (const [handleLower, c] of byCreator.entries()) {
    const infoRatio = c.totalWorks > 0 ? c.infographicCount / c.totalWorks : 0
    const videoRatio = c.totalWorks > 0 ? c.videoCount / c.totalWorks : 0
    const westernRatio = c.artCount > 0 ? c.westernCount / c.artCount : 0
    const creativeRatio = c.artCount > 0 ? c.creativeArtCount / c.artCount : 0
    const eastAsianRatio = c.artCount > 0 ? c.eastAsianCount / c.artCount : 0

    const sortedCats = Object.entries(c.categories).sort((a, b) => b[1] - a[1])
    const primaryCategory = sortedCats[0]?.[0] || '时尚写真'

    const profile = {
      handle: c.handle,
      displayName: c.displayName.slice(0, 80),
      totalWorks: c.totalWorks,
      artCount: c.artCount,
      infographicCount: c.infographicCount,
      videoCount: c.videoCount,
      westernCount: c.westernCount,
      eastAsianCount: c.eastAsianCount,
      creativeArtCount: c.creativeArtCount,
      featuredCount: c.featuredCount,
      visualCoreCount: c.visualCoreCount,
      infoRatio: Math.round(infoRatio * 100),
      videoRatio: Math.round(videoRatio * 100),
      westernRatio: Math.round(westernRatio * 100),
      creativeRatio: Math.round(creativeRatio * 100),
      eastAsianRatio: Math.round(eastAsianRatio * 100),
      repos: Array.from(c.repos),
      primaryCategory,
      categories: c.categories,
      samples: c.samples,
    }

    if (opts.inspectHandles?.has(handleLower)) {
      inspected.push(profile)
    }

    if (confirmedSet.has(handleLower)) {
      confirmedProfiles.push({ ...profile, confirmed: true, score: 999 })
      continue
    }

    if (opts.excludeHandles.has(handleLower)) {
      filterStats.excludedByList += 1
      continue
    }
    if (c.artCount < opts.minArt) {
      filterStats.rejectedLowArt += 1
      continue
    }
    if (infoRatio > opts.maxInfographicRatio) {
      filterStats.rejectedInfographic += 1
      continue
    }
    if (videoRatio > opts.maxVideoRatio) {
      filterStats.rejectedVideo += 1
      continue
    }
    if (westernRatio > opts.maxWesternRatio) {
      filterStats.rejectedWestern += 1
      continue
    }
    if (creativeRatio > opts.maxCreativeRatio || (opts.maxCreativeRatio <= 0.4 && primaryCategory === '创意艺术')) {
      filterStats.rejectedCreative += 1
      continue
    }
    if (opts.requireEastAsianSignal && c.eastAsianCount === 0) {
      filterStats.rejectedNoEastAsian += 1
      continue
    }

    const score =
      c.visualCoreCount * 3.5 +
      c.eastAsianCount * 2.5 +
      c.featuredCount * 4 +
      Math.max(0, c.repos.size - 1) * 3 -
      c.creativeArtCount * 1.2 -
      c.westernCount * 3 -
      c.videoCount * 4 -
      c.infographicCount * 2

    ranked.push({
      ...profile,
      score: Math.round(score * 10) / 10,
    })
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      b.visualCoreCount - a.visualCoreCount ||
      b.eastAsianCount - a.eastAsianCount ||
      a.handle.localeCompare(b.handle)
  )

  return {
    totalUniqueTweets: uniqueWorks.size,
    totalDistinctCreators: byCreator.size,
    totalPassed: ranked.length,
    filterStats,
    confirmedProfiles,
    inspected,
    creators: ranked.slice(0, opts.top),
  }
}

function sqlQuote(str) {
  return `'${String(str ?? '').replace(/'/g, "''")}'`
}

export function buildIdempotentD1InsertSql(confirmedProfiles, creators, opts) {
  const now = Date.now()
  const lines = [
    '-- YouMind-OpenLab 全历史快照精筛 X 提示词博主白名单（已剔除视频号/欧美人物号/创意艺术号）',
    `-- 生成时间: ${new Date(now).toISOString()}`,
    `-- 已确认保留 ${confirmedProfiles.length} 位 + 新候选前 ${opts.enableFirst} 位默认 enabled=1，其余 enabled=0 预备池`,
    '',
  ]

  const writeRow = (c, enabled, label) => {
    const autoPublish = opts.autoPublish ? 1 : 0
    const note = `YouMind精筛[${label}] | 人像动漫${c.visualCoreCount}/视觉${c.artCount} | 主攻:${c.primaryCategory} | 覆盖:${c.repos.join(',')}`
    const id = crypto.randomUUID()
    lines.push(
      `INSERT INTO x_sync_sources (id, handle, display_name, auto_publish, enabled, note, created_at, updated_at, platform, source_url, parser_rule, backfill_done)` +
        ` SELECT ${sqlQuote(id)}, ${sqlQuote(c.handle)}, ${sqlQuote(c.displayName)}, ${autoPublish}, ${enabled}, ${sqlQuote(note)}, ${now}, ${now}, 'x', '', '', 0` +
        ` WHERE NOT EXISTS (SELECT 1 FROM x_sync_sources WHERE LOWER(handle) = LOWER(${sqlQuote(c.handle)}));`
    )
  }

  for (const c of confirmedProfiles) {
    writeRow(c, 1, '已人工确认')
  }
  creators.forEach((c, idx) => {
    const enabled = idx < opts.enableFirst ? 1 : 0
    const label = idx < opts.enableFirst ? 'Batch1-启用' : idx < 30 ? 'Batch2-预备' : 'Batch3-预备'
    writeRow(c, enabled, label)
  })
  lines.push('')
  return lines.join('\n')
}

export function buildMarkdownReport(summary, opts) {
  const lines = [
    '# YouMind 全历史快照 · 精筛高纯度 X 提示词博主榜（去视频 / 去欧美人物 / 去创意艺术）',
    '',
    `- **扫描去重推文数**：${summary.totalUniqueTweets} 条（覆盖 ${summary.totalDistinctCreators} 位创作者）`,
    `- **精筛门槛**：纯视觉 ≥ ${opts.minArt} 条 · 信息图 ≤ ${Math.round(opts.maxInfographicRatio * 100)}% · 视频 ≤ ${Math.round(opts.maxVideoRatio * 100)}% · 欧美非东亚人像 ≤ ${Math.round(opts.maxWesternRatio * 100)}% · 创意艺术 ≤ ${Math.round(opts.maxCreativeRatio * 100)}%`,
    `- **淘汰统计**：已排除名单 ${summary.filterStats.excludedByList} · 作品不足 ${summary.filterStats.rejectedLowArt} · 信息图过多 ${summary.filterStats.rejectedInfographic} · 视频过多 ${summary.filterStats.rejectedVideo} · 欧美人物过多 ${summary.filterStats.rejectedWestern} · 创意艺术过多 ${summary.filterStats.rejectedCreative}`,
    `- **通过精筛总数**：**${summary.totalPassed} 位**（下方展示 Top ${summary.creators.length}）`,
    '',
  ]

  if (summary.confirmedProfiles.length > 0) {
    lines.push('## 已人工确认保留（来自前 20 名）', '')
    lines.push('| Handle | 昵称 | 人像动漫 / 视觉 | 创意占比 | 欧美占比 | 视频占比 | 主攻分类 |')
    lines.push('| :--- | :--- | :-: | :-: | :-: | :-: | :--- |')
    for (const c of summary.confirmedProfiles) {
      lines.push(
        `| [@${c.handle}](https://x.com/${c.handle}) | ${c.displayName.replace(/\|/g, ' ').slice(0, 22)} | ${c.visualCoreCount} / ${c.artCount} | ${c.creativeRatio}% | ${c.westernRatio}% | ${c.videoRatio}% | ${c.primaryCategory} |`
      )
    }
    lines.push('')
  }

  lines.push('## 精筛新候选榜（已剔除前 20 名淘汰账号、视频号、欧美人物号、创意艺术号与站内已有白名单）', '')
  lines.push('| # | Handle | 粉丝 | 人像动漫/视觉 | 东亚/动漫 | 创意 | 欧美 | 主攻分类 | X 简介摘要 | 代表作 |')
  lines.push('| :-: | :--- | :-: | :-: | :-: | :-: | :-: | :--- | :--- | :--- |')

  summary.creators.forEach((c, idx) => {
    const sampleLinks = c.samples
      .slice(0, 2)
      .map((s) => `[${s.title.replace(/\|/g, ' ').slice(0, 14)}](${s.tweetUrl})`)
      .join(' · ')
    const fol = typeof c.followers === 'number' ? (c.followers >= 1000 ? `${(c.followers / 1000).toFixed(1)}k` : String(c.followers)) : '-'
    const bioText = (c.bio || c.displayName || '').replace(/\|/g, ' ').slice(0, 36)
    lines.push(
      `| ${idx + 1} | [@${c.handle}](https://x.com/${c.handle}) | ${fol} | ${c.visualCoreCount} / ${c.artCount} | ${c.eastAsianCount} | ${c.creativeRatio}% | ${c.westernRatio}% | ${c.primaryCategory} | ${bioText} | ${sampleLinks || '-'} |`
    )
  })
  lines.push('')
  return lines.join('\n')
}

function runSelfTest() {
  assert.deepEqual(pickEvenlySpacedCommits(['a', 'b', 'c', 'd', 'e'], 3), ['a', 'c', 'e'])
  assert.equal(isVideoPrompt('Seedance 2.0 运镜视频', '', '10-second tracking shot, camera pans slowly'), true)
  assert.equal(isVideoPrompt('日系胶片少女写真', '', 'Portrait of a Japanese girl in cafe, 85mm lens'), false)
  assert.equal(isWesternOrNonEastAsianPrompt('Blonde European model', '', 'Caucasian woman with blonde hair and freckles in Paris'), true)
  assert.equal(isWesternOrNonEastAsianPrompt('金发二次元动漫少女', '', 'Anime girl with blonde hair in Tokyo street, cel-shaded'), false)
  assert.equal(isEastAsianOrAnimePrompt('汉服古风写真', '', 'Chinese woman wearing Hanfu'), true)

  const mockEntries = [
    {
      authorHandle: 'GoodJP',
      authorName: 'JP Creator',
      tweetId: '1',
      title: '日系咖啡馆胶片少女抓拍',
      description: '日系写真',
      prompt: 'Candid film portrait of a young Japanese woman in a Tokyo cafe, 85mm lens',
      featured: false,
      repoKey: 'nano-banana',
      canonicalTweetUrl: 'https://x.com/GoodJP/status/1',
    },
    {
      authorHandle: 'GoodJP',
      authorName: 'JP Creator',
      tweetId: '2',
      title: '二次元水手服少女插画',
      description: '动漫',
      prompt: 'Anime illustration of a girl in sailor uniform, cel-shaded',
      featured: true,
      repoKey: 'gpt-image-2',
      canonicalTweetUrl: 'https://x.com/GoodJP/status/2',
    },
    {
      authorHandle: 'VideoMaker',
      authorName: 'Vid',
      tweetId: '3',
      title: 'Seedance 电影运镜视频提示词',
      description: '视频',
      prompt: '10-second cinematic video, camera pans across neon street, 24fps',
      featured: false,
      repoKey: 'nano-banana',
      canonicalTweetUrl: 'https://x.com/VideoMaker/status/3',
    },
    {
      authorHandle: 'VideoMaker',
      authorName: 'Vid',
      tweetId: '4',
      title: 'Veo 3 慢动作视频',
      description: '视频',
      prompt: 'Slow-motion video tracking shot, drone flythrough',
      featured: false,
      repoKey: 'nano-banana',
      canonicalTweetUrl: 'https://x.com/VideoMaker/status/4',
    },
    {
      authorHandle: 'WestPortrait',
      authorName: 'West',
      tweetId: '5',
      title: '巴黎街头金发欧美模特',
      description: '时尚',
      prompt: 'Photorealistic Caucasian blonde woman with blue eyes and freckles in Paris street',
      featured: false,
      repoKey: 'nano-banana',
      canonicalTweetUrl: 'https://x.com/WestPortrait/status/5',
    },
    {
      authorHandle: 'WestPortrait',
      authorName: 'West',
      tweetId: '6',
      title: '纽约白人男模杂志大片',
      description: '时尚',
      prompt: 'European male model in Manhattan, Hollywood lighting',
      featured: false,
      repoKey: 'nano-banana',
      canonicalTweetUrl: 'https://x.com/WestPortrait/status/6',
    },
    {
      authorHandle: 'PosterGuy',
      authorName: 'Poster',
      tweetId: '7',
      title: '极简3D商品海报设计',
      description: '创意艺术',
      prompt: '3D render miniature product poster with bold typography',
      featured: false,
      repoKey: 'nano-banana',
      canonicalTweetUrl: 'https://x.com/PosterGuy/status/7',
    },
    {
      authorHandle: 'PosterGuy',
      authorName: 'Poster',
      tweetId: '8',
      title: '超现实建筑微缩纸艺',
      description: '创意艺术',
      prompt: 'Surreal architecture miniature diorama paper craft landscape',
      featured: false,
      repoKey: 'nano-banana',
      canonicalTweetUrl: 'https://x.com/PosterGuy/status/8',
    },
  ]

  const res = aggregateAndRankCreators(mockEntries, {
    top: 10,
    minArt: 2,
    maxInfographicRatio: 0.3,
    maxVideoRatio: 0.3,
    maxWesternRatio: 0.3,
    maxCreativeRatio: 0.4,
    requireEastAsianSignal: false,
    excludeHandles: new Set(),
    confirmedHandles: [],
  })
  assert.equal(res.creators.length, 1)
  assert.equal(res.creators[0].handle, 'GoodJP')
  assert.equal(res.filterStats.rejectedVideo, 1)
  assert.equal(res.filterStats.rejectedWestern, 1)
  assert.equal(res.filterStats.rejectedCreative, 1)
  console.log('[mine-x-creators] self-test passed (all assertions OK)')
}

async function fetchFxTwitterProfile(handle) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://api.fxtwitter.com/${encodeURIComponent(handle)}`, {
        headers: { 'User-Agent': 'castdeck-creator-verify/1.0' },
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450))
          continue
        }
        return { ok: false, status: res.status }
      }
      const data = await res.json()
      const u = data?.user
      if (!u) return { ok: false, status: 404 }
      return {
        ok: true,
        name: String(u.name || '').trim(),
        followers: Number(u.followers || 0),
        tweets: Number(u.tweets || 0),
        bio: String(u.description || '').replace(/\s+/g, ' ').trim(),
        location: String(u.location || '').trim(),
      }
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 450))
        continue
      }
      return { ok: false, status: 0 }
    }
  }
  return { ok: false, status: 0 }
}

function buildVideoCreatorCounts(videoEntries) {
  const tweetsByHandle = new Map()
  for (const item of videoEntries) {
    if (!item.authorHandle || !item.tweetId) continue
    const h = item.authorHandle.toLowerCase()
    if (!tweetsByHandle.has(h)) tweetsByHandle.set(h, new Set())
    tweetsByHandle.get(h).add(item.tweetId)
  }
  const counts = new Map()
  for (const [h, set] of tweetsByHandle.entries()) counts.set(h, set.size)
  return counts
}

async function verifyAndEnrichWithX(creators, videoRepoCounts, opts) {
  const kept = []
  const dropped = { deadOrPrivate: [], videoCreator: [] }
  const pool = creators.slice(0, Math.max(opts.top * 2, 80))

  // 并发 2 路 + 200ms 节流，避免 fxtwitter 突发并发返回误判 404
  for (let i = 0; i < pool.length; i += 2) {
    const chunk = pool.slice(i, i + 2)
    const profiles = await Promise.all(chunk.map((c) => fetchFxTwitterProfile(c.handle)))
    if (i + 2 < pool.length) await new Promise((r) => setTimeout(r, 200))
    for (let j = 0; j < chunk.length; j++) {
      const c = chunk[j]
      const p = profiles[j]
      const videoRepoHits = videoRepoCounts.get(c.handle.toLowerCase()) || 0
      if (!p.ok && p.status === 404) {
        dropped.deadOrPrivate.push(c.handle)
        continue
      }
      const bio = p.ok ? p.bio : ''
      const bioIsVideo = VIDEO_BIO_RE.test(`${p.name || ''} ${bio}`)
      const heavyVideoRepo = videoRepoHits >= 3 && videoRepoHits >= Math.ceil(c.artCount * 0.4)
      if (bioIsVideo || heavyVideoRepo) {
        dropped.videoCreator.push(`${c.handle}(vidRepo:${videoRepoHits}${bioIsVideo ? ',vidBio' : ''})`)
        continue
      }
      kept.push({
        ...c,
        followers: p.ok ? p.followers : null,
        bio: bio.slice(0, 140),
        videoRepoHits,
      })
    }
  }
  return { kept: kept.slice(0, opts.top), dropped }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.selfTest) {
    runSelfTest()
    return
  }

  const allEntries = []
  for (const cfg of MINE_REPOS) {
    process.stdout.write(`[mine-x-creators] 加载 ${cfg.repo} ... `)
    try {
      const res = mineRepoViaGit(cfg, opts.cacheDir, opts.refreshCache)
      console.log(
        `${res.fromCache ? '[缓存命中] ' : ''}总提交 ${res.totalCommits}，抽样 ${res.sampledCount} 份，提取 ${res.entries.length} 条`
      )
      allEntries.push(...res.entries)
    } catch (err) {
      console.log(`跳过（${err.message.split('\n')[0]}）`)
    }
  }

  const videoEntries = []
  if (opts.checkVideoRepos) {
    for (const cfg of VIDEO_REPOS) {
      process.stdout.write(`[mine-x-creators] 加载视频仓 ${cfg.repo} ... `)
      try {
        const res = mineRepoViaGit(cfg, opts.cacheDir, opts.refreshCache)
        console.log(
          `${res.fromCache ? '[缓存命中] ' : ''}总提交 ${res.totalCommits}，抽样 ${res.sampledCount} 份，提取 ${res.entries.length} 条`
        )
        videoEntries.push(...res.entries)
      } catch (err) {
        console.log(`跳过（${err.message.split('\n')[0]}）`)
      }
    }
  }
  const videoRepoCounts = buildVideoCreatorCounts(videoEntries)

  // 先拿更宽的候选池供 X 主页二次核验
  const preLimit = opts.verifyX ? Math.max(opts.top * 2, 100) : opts.top
  const summary = aggregateAndRankCreators(allEntries, { ...opts, top: preLimit })

  if (opts.verifyX) {
    console.log(`\n[mine-x-creators] 正在通过 fxtwitter 核验前 ${summary.creators.length} 位候选的 X 主页简介与视频仓重合度…`)
    const verified = await verifyAndEnrichWithX(summary.creators, videoRepoCounts, opts)
    summary.creators = verified.kept
    summary.xVerifyDropped = verified.dropped
    console.log(
      `[mine-x-creators] X 主页核验剔除：失效账号 ${verified.dropped.deadOrPrivate.length} 位 · 视频向博主 ${verified.dropped.videoCreator.length} 位`
    )
    if (verified.dropped.videoCreator.length > 0) {
      console.log(`  已剔除视频向博主: ${verified.dropped.videoCreator.join(', ')}`)
    }
  } else if (opts.checkVideoRepos) {
    summary.creators = summary.creators
      .filter((c) => {
        const hits = videoRepoCounts.get(c.handle.toLowerCase()) || 0
        return !(hits >= 3 && hits >= Math.ceil(c.artCount * 0.4))
      })
      .slice(0, opts.top)
  }

  if (summary.inspected.length > 0) {
    console.log('\n[mine-x-creators] 样本特征对照：')
    for (const c of summary.inspected) {
      console.log(
        `  @${c.handle.padEnd(18, ' ')} | 核心:${c.visualCoreCount}/${c.artCount} 东亚动漫:${c.eastAsianCount} 创意:${c.creativeRatio}% 欧美:${c.westernRatio}% 视频:${c.videoRatio}% 信息图:${c.infoRatio}% | ${c.primaryCategory}`
      )
    }
  }

  console.log('\n[mine-x-creators] 过滤统计:', summary.filterStats)
  console.log(
    `[mine-x-creators] 去重 ${summary.totalUniqueTweets} 条推文 / ${summary.totalDistinctCreators} 位作者 -> 初筛通过 ${summary.totalPassed} 位，最终精筛 Top ${summary.creators.length}：`
  )
  summary.creators.forEach((c, idx) => {
    const fol = typeof c.followers === 'number' ? ` 粉:${c.followers}` : ''
    console.log(
      `  ${String(idx + 1).padStart(2, ' ')}. @${c.handle.padEnd(20, ' ')} | 核心:${String(c.visualCoreCount).padStart(2, ' ')}/${String(c.artCount).padStart(2, ' ')} 东亚动漫:${String(c.eastAsianCount).padStart(2, ' ')} 创意:${String(c.creativeRatio).padStart(2, ' ')}% 欧美:${String(c.westernRatio).padStart(2, ' ')}%${fol} | ${c.primaryCategory}`
    )
  })

  if (opts.outDir) {
    fs.mkdirSync(opts.outDir, { recursive: true })
    const jsonPath = path.join(opts.outDir, 'x-creators-filtered.json')
    const mdPath = path.join(opts.outDir, 'x-creators-filtered.md')
    const sqlPath = path.join(opts.outDir, 'import-x-creators-filtered.sql')
    fs.writeFileSync(
      jsonPath,
      JSON.stringify({ ...summary, generatedAt: new Date().toISOString() }, null, 2),
      'utf8'
    )
    fs.writeFileSync(mdPath, buildMarkdownReport(summary, opts), 'utf8')
    fs.writeFileSync(
      sqlPath,
      buildIdempotentD1InsertSql(summary.confirmedProfiles, summary.creators, opts),
      'utf8'
    )
    console.log(`\n[mine-x-creators] 已输出：\n  - ${mdPath}\n  - ${sqlPath}\n  - ${jsonPath}`)
  }
}

main().catch((err) => {
  console.error('[mine-x-creators] 致命错误:', err)
  process.exit(1)
})
