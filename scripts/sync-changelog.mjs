import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NOTES_PATH = path.join(repoRoot, 'docs', 'release-notes.json')
const D1_DB_NAME = 'ai-pose-gallery-db'

// 严格屏蔽内部架构、后台管理与合规敏感词，绝不把内部提交原文推给终端用户
const SKIP_TYPES = new Set(['chore', 'docs', 'ci', 'test', 'refactor', 'style', 'build'])
const INTERNAL_SCOPES = new Set([
  'admin',
  'worker',
  'db',
  'migration',
  'migrations',
  'collector',
  'nsfw',
  'cron',
  'relay',
  'infra',
  'prompt',
  'prompts',
  'sanitize',
  'scripts',
  'deps',
])
const SENSITIVE_PATTERN =
  /\b(nsfw|subrequests?|egress|relay|collector|linux\.do|supplier|key\s*pool|api\s*key|darkroom|thought\s*draft|wrangler|d1|r2|migrations?|userscript|oxlint|tsc|eslint|csrf|ssrf)\b/i

const SCOPE_LABELS = {
  studio: 'AI 创作台',
  gallery: '灵感画廊',
  canvas: '无限画布',
  extract: '灵感拆图',
  cast: '我的演员卡',
  kit: '角色设定与表情包',
  stickers: '表情包',
  'character-sheet': '角色设定',
  'group-shot': '多人合影',
  poses: '姿势库',
  costumes: '服装库',
  portraits: '人像库',
  blindbox: '灵感盲盒',
  home: '首页',
  community: '通知与社区',
  auth: '账号与登录',
  ui: '界面交互',
  mobile: '移动端体验',
  motion: '动效性能',
}

function sqlQuote(str) {
  return `'${String(str).replace(/'/g, "''")}'`
}

function parseConventionalCommit(subject) {
  const m = /^([a-z]+)(?:\(([^)]+)\))?!?:\s*(.+)$/i.exec(subject.trim())
  if (!m) return { type: '', scopes: [], summary: subject.trim() }
  const scopes = m[2]
    ? m[2]
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : []
  return {
    type: m[1].toLowerCase(),
    scopes,
    summary: m[3].trim(),
  }
}

function filterUserFacingCommits(commits) {
  return commits.filter((c) => {
    if (!c.subject || SENSITIVE_PATTERN.test(c.subject)) return false
    const parsed = parseConventionalCommit(c.subject)
    if (SKIP_TYPES.has(parsed.type)) return false
    if (parsed.scopes.length > 0 && parsed.scopes.every((s) => INTERNAL_SCOPES.has(s))) {
      return false
    }
    return true
  })
}

function buildSyncSql(releases) {
  const statements = []
  for (const item of releases) {
    if (!item || typeof item.id !== 'string' || !item.id.startsWith('rel:')) {
      throw new Error(`Invalid release note id (must start with "rel:"): ${item?.id}`)
    }
    const title = String(item.title || '').trim()
    const content = String(item.content || '').trim()
    if (!title || !content) {
      throw new Error(`Release note "${item.id}" is missing title or content`)
    }
    const ts = Number.isFinite(Number(item.publishedAt))
      ? Number(item.publishedAt)
      : Date.parse(String(item.publishedAt || ''))
    if (!Number.isFinite(ts)) {
      throw new Error(`Release note "${item.id}" has invalid publishedAt: ${item.publishedAt}`)
    }
    const pinned = item.pinned ? 1 : 0
    const published = item.published === false ? 0 : 1
    // ON CONFLICT DO UPDATE 仅更新标题/正文/发布状态，保留用户已读记录 announcement_reads
    statements.push(
      `INSERT INTO announcements (id, category, title, content, pinned, published, created_by, created_at, updated_at)
VALUES (${sqlQuote(item.id)}, 'system_update', ${sqlQuote(title)}, ${sqlQuote(content)}, ${pinned}, ${published}, NULL, ${ts}, ${ts})
ON CONFLICT(id) DO UPDATE SET
  title = excluded.title,
  content = excluded.content,
  pinned = excluded.pinned,
  published = excluded.published,
  updated_at = excluded.updated_at;`
    )
  }
  return statements.join('\n\n')
}

function readNotesFile() {
  const raw = readFileSync(NOTES_PATH, 'utf8')
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed.releases)) {
    throw new Error('docs/release-notes.json must contain a "releases" array')
  }
  return parsed
}

function gitOutput(args) {
  const res = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${res.stderr || res.stdout}`)
  }
  return (res.stdout || '').trim()
}

async function polishWithLlm(commits) {
  const commitLines = commits.map((c) => `- [${c.date}] ${c.subject}`).join('\n')
  const systemPrompt = [
    '你是 CASTDECK（AI 视觉创作平台）的产品运营文案编辑。',
    '请将以下开发提交记录整理成 1 条面向普通创作者的简体中文「系统更新」公告，返回纯 JSON：{"title":"不超过28字标题","content":"2到5条以 · 开头的简洁中文更新亮点，用\\n分隔"}。',
    '严格禁令：绝不可出现任何英文代码名、接口名、数据库/Worker/R2/D1/后台管理/采集器/中转/审核过滤词/「暗房/显影/冲印」等术语；只写用户可感知的新功能、体验优化与问题修复。',
  ].join('\n')

  const geminiKey = process.env.GEMINI_API_KEY?.trim()
  if (geminiKey) {
    const model = process.env.CHANGELOG_GEMINI_MODEL?.trim() || 'gemini-2.5-flash'
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: commitLines }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
      }),
    })
    if (resp.ok) {
      const json = await resp.json()
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text
      if (text) return JSON.parse(text)
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim()
  if (openaiKey) {
    const base = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '')
    const model = process.env.CHANGELOG_OPENAI_MODEL?.trim() || 'gpt-4o-mini'
    const resp = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: commitLines },
        ],
      }),
    })
    if (resp.ok) {
      const json = await resp.json()
      const text = json?.choices?.[0]?.message?.content
      if (text) return JSON.parse(text)
    }
  }

  return null
}

function buildFallbackDraft(commits) {
  const buckets = new Map()
  for (const c of commits) {
    const parsed = parseConventionalCommit(c.subject)
    const label =
      parsed.scopes.map((s) => SCOPE_LABELS[s]).find(Boolean) ||
      (parsed.type === 'fix' ? '体验修复' : '功能更新')
    if (!buckets.has(label)) buckets.set(label, [])
    buckets.get(label).push(parsed.summary)
  }
  const labels = Array.from(buckets.keys())
  const title = `${labels.slice(0, 2).join('与')}更新`
  const lines = Array.from(buckets.entries())
    .slice(0, 5)
    .map(([label, items]) => `· ${label}：${items.slice(0, 2).join('；')}`)
  return { title, content: lines.join('\n') }
}

async function runDraft(autoPublish) {
  const data = readNotesFile()
  const headShort = gitOutput(['rev-parse', '--short', 'HEAD'])
  const range = data.lastSyncedCommit ? `${data.lastSyncedCommit}..HEAD` : '-n 15'
  const logArgs = data.lastSyncedCommit
    ? ['log', range, '--pretty=format:%h|%ad|%s', '--date=short']
    : ['log', '-n', '15', '--pretty=format:%h|%ad|%s', '--date=short']

  const rawLog = gitOutput(logArgs)
  if (!rawLog) {
    console.log(`[changelog] No new commits since ${data.lastSyncedCommit || 'start'}.`)
    return
  }

  const allCommits = rawLog
    .split('\n')
    .map((line) => {
      const [hash, date, ...rest] = line.split('|')
      return { hash, date, subject: rest.join('|').trim() }
    })
    .filter((c) => c.hash && c.subject)

  const userCommits = filterUserFacingCommits(allCommits)
  if (userCommits.length === 0) {
    console.log(
      `[changelog] ${allCommits.length} new commit(s) were internal/maintenance only; updating lastSyncedCommit -> ${headShort}.`
    )
    data.lastSyncedCommit = headShort
    writeFileSync(NOTES_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    return
  }

  let polished = null
  try {
    polished = await polishWithLlm(userCommits)
  } catch (err) {
    console.warn(`[changelog] LLM polish skipped (${err instanceof Error ? err.message : String(err)}), using local draft.`)
  }
  const draft = polished?.title && polished?.content ? polished : buildFallbackDraft(userCommits)
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const id = `rel:${today}`

  const entry = {
    id,
    title: String(draft.title).trim().slice(0, 80),
    content: String(draft.content).trim(),
    publishedAt: new Date().toISOString(),
    pinned: false,
    // 未经 AI 润色的英文 fallback 默认生成为草稿，防英文开发日志误推线上
    published: Boolean(autoPublish || polished),
  }

  const existingIdx = data.releases.findIndex((r) => r.id === id)
  if (existingIdx >= 0) {
    data.releases[existingIdx] = entry
  } else {
    data.releases.unshift(entry)
  }
  data.lastSyncedCommit = headShort
  writeFileSync(NOTES_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8')

  console.log(
    `[changelog] Generated ${id} (${polished ? 'AI-polished' : 'local draft'}, published=${entry.published}) from ${userCommits.length} user-facing commit(s).`
  )
  console.log(`  Title: ${entry.title}`)
  if (!entry.published) {
    console.log('  Tip: 请先在 docs/release-notes.json 润色为中文并将 published 设为 true，再执行同步。')
  }
}

function runSync({ remote, dryRun }) {
  const data = readNotesFile()
  const activeReleases = data.releases.filter((r) => r && typeof r.id === 'string')
  if (activeReleases.length === 0) {
    console.log('[changelog] No release notes to sync.')
    return
  }
  const sql = buildSyncSql(activeReleases)
  if (dryRun) {
    console.log(sql)
    return
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'castdeck-changelog-'))
  const sqlFile = path.join(tmpDir, 'sync-changelog.sql')
  try {
    writeFileSync(sqlFile, sql, 'utf8')
    const targetFlag = remote ? '--remote' : '--local'
    const wranglerBin = path.join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
    const res = spawnSync(
      process.execPath,
      [wranglerBin, 'd1', 'execute', D1_DB_NAME, targetFlag, '--yes', '--file', sqlFile],
      {
        cwd: repoRoot,
        stdio: 'inherit',
      }
    )
    if (res.status !== 0) {
      process.exit(res.status ?? 1)
    }
    console.log(
      `[changelog] Synced ${activeReleases.length} release note(s) to ${remote ? 'REMOTE' : 'LOCAL'} D1 (${D1_DB_NAME}).`
    )
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

function runSelfTest() {
  const sample = [
    { hash: '1', date: '2026-12-06', subject: 'feat(cast): add character cast deck' },
    { hash: '2', date: '2026-12-06', subject: 'chore(admin): tweak collector script' },
    { hash: '3', date: '2026-12-06', subject: 'fix(worker): raise Worker subrequests to 10000' },
    { hash: '4', date: '2026-12-06', subject: 'fix(nsfw): add US egress relay' },
    { hash: '5', date: '2026-12-06', subject: 'feat(admin): add batch edit' },
  ]
  const filtered = filterUserFacingCommits(sample)
  assert.equal(filtered.length, 1)
  assert.equal(filtered[0].hash, '1')

  const sql = buildSyncSql([
    {
      id: 'rel:2026-12-06',
      title: "Test 'Quote'",
      content: '· 第一条',
      publishedAt: '2026-12-06T12:00:00+08:00',
      pinned: false,
      published: true,
    },
  ])
  assert.match(sql, /'Test ''Quote'''/)
  assert.match(sql, /ON CONFLICT\(id\) DO UPDATE SET/)
  assert.throws(() => buildSyncSql([{ id: 'manual-1', title: 'x', content: 'y', publishedAt: 1 }]))
  console.log('[changelog] self-test passed.')
}

const args = process.argv.slice(2)
const cmd = args[0]

if (cmd === '--self-test') {
  runSelfTest()
} else if (cmd === 'draft') {
  await runDraft(args.includes('--publish'))
} else if (cmd === 'sync') {
  runSync({
    remote: args.includes('--remote'),
    dryRun: args.includes('--dry-run'),
  })
} else {
  console.log(
    'Usage:\n  node scripts/sync-changelog.mjs draft [--publish]\n  node scripts/sync-changelog.mjs sync [--local|--remote] [--dry-run]\n  node scripts/sync-changelog.mjs --self-test'
  )
}
