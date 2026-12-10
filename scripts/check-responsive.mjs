#!/usr/bin/env node
/**
 * check-responsive.mjs — 面向 CASTDECK 的零依赖移动端响应式静态门禁
 *
 * 拦截 4 类 tsc / oxlint 不会报错但手机端必现的 Tailwind 布局暗雷：
 *   1. flex-col + sm/md:flex-row 容器下，直接子按钮/链接误用裸 flex-1 + h-*（纵向 flex-basis:0% 压扁按钮）
 *   2. DialogContent 写裸 max-w-* 抹掉默认手机留白（缺 w-[...]）或被默认 sm:max-w-md 缩窄（缺 sm:max-w-*）
 *   3. 默认开启关闭键的 DialogContent 内，可见 DialogHeader 缺 pr-8+ 留白导致与右上角 × 重叠
 *   4. 双栏 DialogContent 外层 overflow-y-auto md:overflow-hidden，内层又写无断点 flex-1 overflow-y-auto（手机嵌套滚动）
 *
 * 用法：
 *   node scripts/check-responsive.mjs
 *   node scripts/check-responsive.mjs --self-test
 */

import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(process.cwd())
const SRC_DIR = join(ROOT, 'src')

function walkTsx(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (name === 'admin' || name === 'ui' || name === 'node_modules') continue
      walkTsx(full, out)
    } else if (name.endsWith('.tsx') && !name.startsWith('admin.')) {
      out.push(full)
    }
  }
  return out
}

function lineNumberAt(source, index) {
  let line = 1
  for (let i = 0; i < index; i++) {
    if (source.charCodeAt(i) === 10) line++
  }
  return line
}

function hasIgnoreComment(source, index) {
  const lineStart = source.lastIndexOf('\n', index) + 1
  const prevLineEnd = Math.max(0, lineStart - 1)
  const prevLineStart = source.lastIndexOf('\n', Math.max(0, prevLineEnd - 1)) + 1
  const windowText = source.slice(prevLineStart, source.indexOf('\n', index) === -1 ? source.length : source.indexOf('\n', index))
  return windowText.includes('responsive-check-ignore')
}

/**
 * 提取单个 JSX 开始标签（跳过 {...} 表达式内部的 >），返回 { attrs, end, selfClosing }
 */
function readOpeningTag(source, startIdx) {
  let i = startIdx
  let braceDepth = 0
  let quote = null
  while (i < source.length) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === quote) quote = null
      i++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      i++
      continue
    }
    if (ch === '{') {
      braceDepth++
      i++
      continue
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1)
      i++
      continue
    }
    if (braceDepth === 0 && ch === '>') {
      const selfClosing = source[i - 1] === '/'
      return {
        attrs: source.slice(startIdx, selfClosing ? i - 1 : i),
        end: i + 1,
        selfClosing,
      }
    }
    i++
  }
  return null
}

/**
 * 提取开始标签里的 className 文本（仅匹配独立属性 className=，不匹配 overlayClassName=）
 */
function extractClassName(attrs) {
  const m = attrs.match(/(?:^|[\s])className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([\s\S]*?)\}(?=\s+[a-zA-Z_$]|\s*$))/)
  if (!m) {
    // 处理多层括号的 cn(...) 写法
    const start = attrs.search(/(?:^|[\s])className\s*=\s*\{/)
    if (start === -1) return ''
    const bracePos = attrs.indexOf('{', start)
    let depth = 0
    for (let i = bracePos; i < attrs.length; i++) {
      if (attrs[i] === '{') depth++
      else if (attrs[i] === '}') {
        depth--
        if (depth === 0) return attrs.slice(bracePos + 1, i)
      }
    }
    return ''
  }
  return m[1] ?? m[2] ?? m[3] ?? ''
}

/**
 * 找到与当前开始标签匹配的闭合标签位置
 */
function findMatchingClose(source, tagName, afterOpenIdx) {
  const re = new RegExp(`<(\\/)?${tagName}(?=[\\s/>])`, 'g')
  re.lastIndex = afterOpenIdx
  let depth = 1
  let m
  while ((m = re.exec(source))) {
    if (m[1]) {
      depth--
      if (depth === 0) return m.index
    } else {
      const tag = readOpeningTag(source, m.index)
      if (tag && !tag.selfClosing) depth++
      if (tag) re.lastIndex = tag.end
    }
  }
  return source.length
}

/**
 * 扫描一个文件的响应式静态问题
 */
export function checkSource(source, fileLabel = '<memory>') {
  const issues = []

  // 规则 1：flex-col(-reverse) + (sm|md|lg|xl):flex-row 下的直接子按钮/链接误用裸 flex-1 + h-*
  const divRe = /<(div|form|section|footer)\b/g
  let m
  while ((m = divRe.exec(source))) {
    const tag = readOpeningTag(source, m.index)
    if (!tag || tag.selfClosing) continue
    const cls = extractClassName(tag.attrs)
    if (!/\bflex-col(?:-reverse)?\b/.test(cls) || !/\b(?:sm|md|lg|xl):flex-row\b/.test(cls)) {
      continue
    }
    const closeIdx = findMatchingClose(source, m[1], tag.end)
    const body = source.slice(tag.end, closeIdx)
    // 遍历直接子元素（depth === 0）
    let depth = 0
    const childRe = /<(\/)?([A-Za-z][A-Za-z0-9.]*)(?=[\s/>])/g
    let cm
    while ((cm = childRe.exec(body))) {
      if (cm[1]) {
        depth = Math.max(0, depth - 1)
        continue
      }
      const childTag = readOpeningTag(body, cm.index)
      if (!childTag) continue
      const isControl = /^(Button|button|Link|a|input)$/.test(cm[2])
      if (depth === 0 && isControl) {
        const childCls = extractClassName(childTag.attrs)
        const hasBareFlex1 = /(?:^|[\s'"`])flex-1(?=$|[\s'"`])/.test(childCls)
        const hasHeight = /(?:^|[\s'"`])h-(?:\d|\[)/.test(childCls)
        const absPos = tag.end + cm.index
        if (hasBareFlex1 && hasHeight && !hasIgnoreComment(source, absPos)) {
          issues.push({
            rule: 'flex-col-squished-control',
            file: fileLabel,
            line: lineNumberAt(source, absPos),
            message: `<${cm[2]}> 在 flex-col 容器内同时使用裸 flex-1 与固定高度（手机端会被压扁），请改为 sm:flex-1 或 md:flex-1`,
          })
        }
      }
      if (!childTag.selfClosing) depth++
      childRe.lastIndex = childTag.end
    }
  }

  // 规则 2 / 3 / 4：DialogContent 审计
  const dialogRe = /<DialogContent\b/g
  while ((m = dialogRe.exec(source))) {
    const tag = readOpeningTag(source, m.index)
    if (!tag || tag.selfClosing) continue
    if (hasIgnoreComment(source, m.index)) continue

    const cls = extractClassName(tag.attrs)
    const hideClose = /showCloseButton\s*=\s*\{\s*false\s*\}/.test(tag.attrs)
    const closeIdx = findMatchingClose(source, 'DialogContent', tag.end)
    const body = source.slice(tag.end, closeIdx)

    // 规则 2a：裸 max-w-* 抹掉 dialog.tsx 默认 max-w-[calc(100%-2rem)] 却未指定 w-[...]
    const hasBareMaxW = /(?:^|[\s'"`])max-w-(?:sm|md|lg|xl|2xl|3xl|4xl|5xl|\[\d+px\])/.test(cls)
    const hasExplicitW = /(?:^|[\s'"`])w-\[/.test(cls)
    if (hasBareMaxW && !hasExplicitW) {
      issues.push({
        rule: 'dialog-mobile-margin-wipeout',
        file: fileLabel,
        line: lineNumberAt(source, m.index),
        message: 'DialogContent 使用了裸 max-w-* 却未配 w-[calc(100%-...)]，会覆盖默认手机边距导致左右贴屏',
      })
    }

    // 规则 2b：宽度大于 md 的裸 max-w-* 缺少 sm:max-w-*（会被 dialog.tsx 默认 sm:max-w-md 缩窄）
    const hasWiderThanMd = /(?:^|[\s'"`])max-w-(?:lg|xl|2xl|3xl|4xl|5xl|\[\d+px\])/.test(cls)
    const hasSmMaxW = /\bsm:max-w-/.test(cls)
    if (hasWiderThanMd && !hasSmMaxW) {
      issues.push({
        rule: 'dialog-sm-maxw-override',
        file: fileLabel,
        line: lineNumberAt(source, m.index),
        message: 'DialogContent 写了宽于 md 的 max-w-* 却未补 sm:max-w-*，桌面端会被 dialog.tsx 默认 sm:max-w-md 覆盖',
      })
    }

    // 规则 3：开启默认关闭键时，可见 DialogHeader 需给右上角 × 预留 pr-8+
    if (!hideClose) {
      const hdrMatch = body.match(/<DialogHeader\b/)
      if (hdrMatch && hdrMatch.index !== undefined) {
        const hdrTag = readOpeningTag(body, hdrMatch.index)
        if (hdrTag) {
          const hdrCls = extractClassName(hdrTag.attrs)
          const hdrClose = findMatchingClose(body, 'DialogHeader', hdrTag.end)
          const hdrBody = body.slice(hdrTag.end, hdrClose)
          const isSrOnly = /\bsr-only\b/.test(hdrCls)
          const hasClearance = /\bpr-(?:7|8|9|10|11|12)\b/.test(hdrCls) || /\bpr-(?:7|8|9|10|11|12)\b/.test(hdrBody)
          const absHdrPos = tag.end + hdrMatch.index
          if (!isSrOnly && !hasClearance && !hasIgnoreComment(source, absHdrPos)) {
            issues.push({
              rule: 'dialog-header-close-collision',
              file: fileLabel,
              line: lineNumberAt(source, absHdrPos),
              message: 'DialogHeader 未给默认关闭按钮 × 预留 pr-8+ 留白，手机端标题或操作项可能与 × 重叠',
            })
          }
        }
      }
    }

    // 规则 4：外层 overflow-y-auto + md/lg:overflow-hidden，内层又写无断点 flex-1 overflow-y-auto
    if (/\boverflow-y-auto\b/.test(cls) && /\b(?:md|lg):overflow-hidden\b/.test(cls)) {
      const innerRe = /<div\b/g
      let im
      while ((im = innerRe.exec(body))) {
        const innerTag = readOpeningTag(body, im.index)
        if (!innerTag) continue
        const innerCls = extractClassName(innerTag.attrs)
        const hasBareScroll = /(?:^|[\s'"`])overflow-y-auto(?=$|[\s'"`])/.test(innerCls)
        const hasBareFlex1 = /(?:^|[\s'"`])flex-1(?=$|[\s'"`])/.test(innerCls)
        const absInnerPos = tag.end + im.index
        if (hasBareScroll && hasBareFlex1 && !hasIgnoreComment(source, absInnerPos)) {
          issues.push({
            rule: 'dialog-nested-mobile-scroll',
            file: fileLabel,
            line: lineNumberAt(source, absInnerPos),
            message: '外层 DialogContent 已在手机端 overflow-y-auto，内层容器不应再写无断点 flex-1 overflow-y-auto（请改为 md:flex-1 md:overflow-y-auto）',
          })
        }
      }
    }
  }

  return issues
}

function runSelfTest() {
  // 1. 应拦截 flex-col sm:flex-row 下直接子 Button 用裸 flex-1 + h-10
  const badBtn = `<div className="flex flex-col gap-2 sm:flex-row"><Button className="h-10 flex-1">提交</Button></div>`
  assert.equal(checkSource(badBtn)[0]?.rule, 'flex-col-squished-control')

  // 1b. 应放行 sm:flex-1 或嵌套在横向子容器内的 flex-1
  const okBtn = `<div className="flex flex-col gap-2 sm:flex-row"><Button className="h-10 w-full sm:flex-1">提交</Button><div className="flex items-center"><input className="h-10 flex-1" /></div></div>`
  assert.equal(checkSource(okBtn).length, 0)

  // 2. 应拦截 DialogContent 裸 max-w-[620px] 无 w-[...] 且无 sm:max-w-*
  const badDialog = `<DialogContent className="max-w-[620px]"><DialogHeader><DialogTitle>标题</DialogTitle></DialogHeader></DialogContent>`
  const badDialogRules = checkSource(badDialog).map((x) => x.rule)
  assert.ok(badDialogRules.includes('dialog-mobile-margin-wipeout'))
  assert.ok(badDialogRules.includes('dialog-sm-maxw-override'))
  assert.ok(badDialogRules.includes('dialog-header-close-collision'))

  // 3. 应拦截手机端嵌套滚动
  const badScroll = `<DialogContent showCloseButton={false} className="w-[96vw] max-w-4xl sm:max-w-4xl overflow-y-auto md:overflow-hidden"><div className="min-h-0 flex-1 overflow-y-auto"></div></DialogContent>`
  assert.equal(checkSource(badScroll)[0]?.rule, 'dialog-nested-mobile-scroll')

  // 3b. 应放行 md:overflow-y-auto
  const okScroll = `<DialogContent showCloseButton={false} className="w-[96vw] max-w-4xl sm:max-w-4xl overflow-y-auto md:overflow-hidden"><div className="md:min-h-0 md:flex-1 md:overflow-y-auto"></div></DialogContent>`
  assert.equal(checkSource(okScroll).length, 0)

  console.log('check-responsive self-test: PASS')
}

if (process.argv.includes('--self-test')) {
  runSelfTest()
  process.exit(0)
}

const files = walkTsx(SRC_DIR)
const allIssues = []
for (const file of files) {
  const source = readFileSync(file, 'utf8')
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  allIssues.push(...checkSource(source, rel))
}

if (allIssues.length > 0) {
  console.error(`\n发现 ${allIssues.length} 处移动端响应式静态问题：\n`)
  for (const issue of allIssues) {
    console.error(`  [${issue.rule}] ${issue.file}:${issue.line}`)
    console.error(`    ${issue.message}`)
  }
  console.error('')
  process.exit(1)
}

console.log(`check-responsive: PASS (${files.length} 个用户端组件无已知手机端布局暗雷)`)
