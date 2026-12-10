/**
 * 严格的 SVG 安全消毒器（前后端共享，纯字符串/正则实现，兼容 Cloudflare Workers 无 DOM 环境）。
 * 用于清洗 Nano Banana 3 生成的分层 SVG：保留向量形状、滤镜、渐变、活体 <text> 与安全的内嵌光栅 <image>，
 * 彻底移除任何脚本、事件处理器、外部资源加载与 foreignObject 注入风险。
 */

const DANGEROUS_PAIRED_TAGS = [
  'script',
  'foreignObject',
  'iframe',
  'object',
  'embed',
  'applet',
  'audio',
  'video',
  'canvas',
  'animate',
  'animateTransform',
  'animateMotion',
  'set',
  'handler',
  'listener',
]

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i

export function sanitizeLayeredSvg(rawSvg: string): string {
  if (typeof rawSvg !== 'string') return ''
  let svg = rawSvg.trim()
  if (!svg) return ''

  // 剥离可能的 markdown 代码围栏或 XML/DOCTYPE 声明（防止 XXE / 实体扩展）
  svg = svg
    .replace(/^```(?:svg|xml)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
    .trim()

  const startIdx = svg.search(/<svg\b/i)
  const endIdx = svg.search(/<\/svg>\s*$/i)
  if (startIdx < 0) return ''
  svg = endIdx >= 0 ? svg.slice(startIdx, endIdx + 6) : svg.slice(startIdx)
  if (!/<\/svg>\s*$/i.test(svg)) {
    const lastClose = svg.toLowerCase().lastIndexOf('</svg>')
    if (lastClose < 0) return ''
    svg = svg.slice(0, lastClose + 6)
  }

  // 迭代剥离注释、高危标签（含命名空间前缀如 <s:script>）及内联事件属性（含斜杠分隔 <svg/onload=...>），防止嵌套拼装绕过
  for (let pass = 0; pass < 4; pass++) {
    const before = svg
    svg = svg.replace(/<!--[\s\S]*?-->/g, '')
    for (const tag of DANGEROUS_PAIRED_TAGS) {
      const pairedRe = new RegExp(
        `<(?:[a-z0-9_-]+:)?${tag}\\b[\\s\\S]*?<\\/(?:[a-z0-9_-]+:)?${tag}\\s*>`,
        'gi'
      )
      const selfRe = new RegExp(`<(?:[a-z0-9_-]+:)?${tag}\\b[^>]*\\/?>`, 'gi')
      svg = svg.replace(pairedRe, '').replace(selfRe, '')
    }
    svg = svg.replace(/(?:[\s/]+)on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    if (svg === before) break
  }

  // 清洗 <style> 内危险的 @import / expression() / url(javascript:...) / 外部 url(http...)
  svg = svg.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_match, css: string) => {
    const cleanedCss = css
      .replace(/@import\b[^;]*;?/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/url\s*\(\s*(['"]?)(?!#)[^)]*\1\s*\)/gi, 'none')
    return `<style>${cleanedCss}</style>`
  })

  // 清洗 style 属性中的外部 url(...) 与 expression(...)
  svg = svg.replace(/(?:[\s/]+)style\s*=\s*("([^"]*)"|'([^']*)')/gi, (_m, _q, dq?: string, sq?: string) => {
    const val = (dq ?? sq ?? '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/url\s*\(\s*(['"]?)(?!#)[^)]*\1\s*\)/gi, 'none')
    return ` style="${val.replace(/"/g, '&quot;')}"`
  })

  // 清洗 href / xlink:href：仅允许页内锚点 #id 或安全位图 data:image/(png|jpeg|webp|gif);base64,...
  svg = svg.replace(
    /(?:[\s/]+)((?:xlink:)?href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (_m, attr: string, v1?: string, v2?: string, v3?: string) => {
      const rawVal = (v1 ?? v2 ?? v3 ?? '').trim()
      if (!rawVal) return ''
      if (rawVal.startsWith('#') && /^#[a-zA-Z0-9_.:-]+$/.test(rawVal)) {
        return ` ${attr}="${rawVal}"`
      }
      if (SAFE_DATA_IMAGE_RE.test(rawVal)) {
        return ` ${attr}="${rawVal.replace(/\s+/g, '')}"`
      }
      return ''
    }
  )

  return svg.trim()
}

export interface EditableSvgTextEntry {
  index: number
  text: string
  fill: string
  fontSize: number
}

/**
 * 纯函数预检 SVG 中可编辑的 <text> 元素列表（用于服务端摘要或测试自检；前端实时编辑直接操作 DOM）。
 */
export function extractEditableSvgTexts(svg: string): EditableSvgTextEntry[] {
  const out: EditableSvgTextEntry[] = []
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi
  let match: RegExpExecArray | null
  let idx = 0
  while ((match = re.exec(svg)) !== null) {
    const attrs = match[1] || ''
    const inner = (match[2] || '').replace(/<[^>]+>/g, '').trim()
    if (!inner) continue
    const fillMatch = attrs.match(/\bfill\s*=\s*["']([^"']+)["']/i)
    const sizeMatch = attrs.match(/\bfont-size\s*=\s*["']?([\d.]+)/i)
    out.push({
      index: idx++,
      text: inner,
      fill: fillMatch?.[1] || '#18181B',
      fontSize: sizeMatch ? Number(sizeMatch[1]) || 32 : 32,
    })
  }
  return out
}

/**
 * 尝试将 base64 字符串解码为 UTF-8 SVG 源码（OpenAI GPT Image 2.6 output_format="svg" 时
 * 往往将 UTF-8 SVG 文本编码进 b64_json / result 字段）；若内容为 PNG/JPEG 等光栅位图则返回 null。
 */
export function decodeSvgTextFromBase64(b64: string): string | null {
  if (typeof b64 !== 'string') return null
  const clean = b64.trim().replace(/^data:image\/svg\+xml(?:;charset=[^;,]+)?;base64,/i, '').replace(/\s+/g, '')
  if (!clean || clean.length < 16) return null
  try {
    const bin = atob(clean)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i)
    }
    // 快速拒绝常见光栅头（PNG / JPEG / GIF / WebP）
    if (
      (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ||
      (bytes[0] === 0xff && bytes[1] === 0xd8) ||
      (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) ||
      (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)
    ) {
      return null
    }
    const text = new TextDecoder('utf-8').decode(bytes)
    if (/<svg\b/i.test(text) && /<\/svg>/i.test(text)) {
      return text
    }
    return null
  } catch {
    return null
  }
}

export interface OpenAiSvgCandidate {
  rawSvg: string | null
  rasterB64: string | null
  externalUrl: string | null
}

/**
 * 从 OpenAI /v1/images/*、/v1/responses 或 Codex OAuth SSE JSON 中统一提取
 * 原生 SVG 源码、光栅 base64 预览或外部资源 URL。
 */
export function extractOpenAiSvgCandidate(json: unknown): OpenAiSvgCandidate {
  let rawSvg: string | null = null
  let rasterB64: string | null = null
  let externalUrl: string | null = null

  const inspectString = (val: unknown) => {
    if (typeof val !== 'string') return
    const trimmed = val.trim()
    if (!trimmed) return

    if (!rawSvg && /<svg\b/i.test(trimmed) && /<\/svg>/i.test(trimmed)) {
      const m = trimmed.match(/<svg\b[\s\S]*?<\/svg>/i)
      if (m) {
        rawSvg = m[0]
        return
      }
    }
    if (/^data:image\/svg\+xml/i.test(trimmed)) {
      const commaIdx = trimmed.indexOf(',')
      if (commaIdx > 0) {
        const meta = trimmed.slice(0, commaIdx)
        const payload = trimmed.slice(commaIdx + 1)
        const decoded = /;base64/i.test(meta)
          ? decodeSvgTextFromBase64(payload)
          : (() => {
              try {
                return decodeURIComponent(payload)
              } catch {
                return payload
              }
            })()
        if (decoded && !rawSvg) rawSvg = decoded
      }
      return
    }
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
      const commaIdx = trimmed.indexOf(',')
      if (commaIdx > 0 && !rasterB64) {
        rasterB64 = trimmed.slice(commaIdx + 1).trim()
      }
      return
    }
    if (/^https?:\/\//i.test(trimmed)) {
      if (!externalUrl) externalUrl = trimmed
      return
    }
    // 裸 base64 字段：先判是否 UTF-8 SVG，否则视作光栅 base64
    if (/^[A-Za-z0-9+/=\r\n]{24,}$/.test(trimmed)) {
      const maybeSvg = decodeSvgTextFromBase64(trimmed)
      if (maybeSvg) {
        if (!rawSvg) rawSvg = maybeSvg
      } else if (!rasterB64) {
        rasterB64 = trimmed.replace(/\s+/g, '')
      }
    }
  }

  const root = json && typeof json === 'object' ? (json as Record<string, unknown>) : null
  if (!root) return { rawSvg, rasterB64, externalUrl }

  if (Array.isArray(root.data)) {
    for (const item of root.data) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      inspectString(obj.svg)
      inspectString(obj.b64_json)
      inspectString(obj.url)
    }
  }

  if (Array.isArray(root.output)) {
    for (const item of root.output) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      if (obj.type === 'image_generation_call') {
        inspectString(obj.result)
      }
      if (Array.isArray(obj.content)) {
        for (const part of obj.content) {
          if (part && typeof part === 'object') {
            inspectString((part as Record<string, unknown>).text)
            inspectString((part as Record<string, unknown>).result)
          }
        }
      }
    }
  }

  inspectString(root.output_text)
  if (Array.isArray(root.choices)) {
    for (const ch of root.choices) {
      const msg = ch && typeof ch === 'object' ? (ch as Record<string, unknown>).message : null
      if (msg && typeof msg === 'object') {
        inspectString((msg as Record<string, unknown>).content)
      }
    }
  }

  return { rawSvg, rasterB64, externalUrl }
}
