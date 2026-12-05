// ==UserScript==
// @name         CASTDECK 灵感画廊采集器 (X / Linux.do / 通用提示词站)
// @namespace    https://castdeck.local/gallery-collector
// @version      1.6.1
// @description  在 X 推文、Linux.do 帖子以及 aiart.pics / meigen.ai / youmind.com / promptsref.com 等提示词画廊中一键采集图文（支持选成品图/参考图与网页吸管点选），交由 CASTDECK 后台多模态 AI 自动解析并上架。
// @author       CASTDECK
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://linux.do/t/*
// @match        https://aiart.pics/*
// @match        https://www.meigen.ai/*
// @match        https://meigen.ai/*
// @match        https://youmind.com/*
// @match        https://promptsref.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      localhost
// @connect      127.0.0.1
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict'

  const DEFAULT_ORIGIN = '__CASTDECK_ORIGIN__'
  const DEFAULT_INGEST_KEY = '__CASTDECK_INGEST_KEY__'
  const STORE_ORIGIN_KEY = 'castdeck_collector_origin'
  const STORE_KEY_KEY = 'castdeck_collector_ingest_key'
  const STORE_AUTO_PUBLISH_KEY = 'castdeck_collector_auto_publish'
  const MAX_BATCH_FLOORS = 20
  const MAX_IMAGES_PER_CHUNK = 8
  const MAX_CHUNK_BASE64_BYTES = 14 * 1024 * 1024

  function getConfig() {
    const fallbackOrigin =
      DEFAULT_ORIGIN && !DEFAULT_ORIGIN.includes('__CASTDECK_ORIGIN__')
        ? DEFAULT_ORIGIN
        : 'http://localhost:5173'
    const fallbackKey =
      DEFAULT_INGEST_KEY && !DEFAULT_INGEST_KEY.includes('__CASTDECK_INGEST_KEY__')
        ? DEFAULT_INGEST_KEY
        : ''
    const origin = String(GM_getValue(STORE_ORIGIN_KEY, fallbackOrigin) || fallbackOrigin)
      .trim()
      .replace(/\/+$/, '')
    const storedKey = String(GM_getValue(STORE_KEY_KEY, '') || '').trim()
    const ingestKey = storedKey || fallbackKey
    const autoPublish = Boolean(GM_getValue(STORE_AUTO_PUBLISH_KEY, true))
    return { origin, ingestKey, autoPublish }
  }

  function saveConfig(next) {
    GM_setValue(STORE_ORIGIN_KEY, String(next.origin || '').trim().replace(/\/+$/, ''))
    GM_setValue(STORE_KEY_KEY, String(next.ingestKey || '').trim())
    GM_setValue(STORE_AUTO_PUBLISH_KEY, Boolean(next.autoPublish))
  }

  // ---------------------------------------------------------------------------
  // 通用通知与设置浮窗
  // ---------------------------------------------------------------------------
  let hudEl = null
  let hudTimer = null

  function showHud(message, kind = 'info', sticky = false) {
    if (!hudEl) {
      hudEl = document.createElement('div')
      hudEl.id = 'castdeck-collector-hud'
      Object.assign(hudEl.style, {
        position: 'fixed',
        right: '18px',
        bottom: '72px',
        zIndex: '2147483647',
        maxWidth: '380px',
        padding: '10px 14px',
        borderRadius: '12px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '13px',
        lineHeight: '1.5',
        boxShadow: '0 14px 36px rgba(0,0,0,0.28)',
        border: '1px solid rgba(255,255,255,0.16)',
        color: '#faf8f4',
        background: '#161513',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      })
      document.body.appendChild(hudEl)
    }
    if (hudTimer) {
      clearTimeout(hudTimer)
      hudTimer = null
    }
    const accent =
      kind === 'ok'
        ? '#19857b'
        : kind === 'err'
          ? '#d9381e'
          : kind === 'warn'
            ? '#c78f00'
            : '#52525b'
    hudEl.style.borderLeft = `4px solid ${accent}`
    hudEl.textContent = message
    hudEl.style.display = 'block'
    if (!sticky) {
      hudTimer = setTimeout(() => {
        if (hudEl) hudEl.style.display = 'none'
      }, 4600)
    }
  }

  function openSettingsModal() {
    const existing = document.getElementById('castdeck-collector-modal')
    if (existing) existing.remove()

    const cfg = getConfig()
    const overlay = document.createElement('div')
    overlay.id = 'castdeck-collector-modal'
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483647',
      background: 'rgba(10,10,10,0.62)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    })

    const box = document.createElement('div')
    Object.assign(box.style, {
      width: '100%',
      maxWidth: '420px',
      background: '#faf8f4',
      color: '#141311',
      borderRadius: '14px',
      padding: '18px',
      boxShadow: '0 24px 60px rgba(0,0,0,0.35)',
    })

    box.innerHTML = `
      <div style="font-weight:700;font-size:15px;margin-bottom:4px;">CASTDECK 灵感画廊采集器配置</div>
      <div style="font-size:12px;color:#52525b;margin-bottom:14px;">配置目标站点地址与管理后台的 GALLERY_INGEST_KEY。</div>
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">站点地址（不含末尾斜杠）</label>
      <input id="cd-origin" type="text" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d4d0c8;border-radius:8px;font-size:13px;margin-bottom:12px;" />
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">GALLERY_INGEST_KEY（或留空复用本站管理员 Cookie）</label>
      <input id="cd-key" type="password" placeholder="Bearer 密钥" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d4d0c8;border-radius:8px;font-size:13px;margin-bottom:12px;" />
      <label style="display:flex;align-items:center;gap:8px;font-size:12px;margin-bottom:16px;cursor:pointer;">
        <input id="cd-auto" type="checkbox" />
        <span>入库后直接上架公开（不勾选则先进入后台「待审核」）</span>
      </label>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button id="cd-cancel" type="button" style="padding:7px 14px;border:1px solid #d4d0c8;background:#fff;border-radius:999px;font-size:12px;cursor:pointer;">取消</button>
        <button id="cd-save" type="button" style="padding:7px 16px;border:none;background:#c42f16;color:#fff;font-weight:600;border-radius:999px;font-size:12px;cursor:pointer;">保存配置</button>
      </div>
    `

    overlay.appendChild(box)
    document.body.appendChild(overlay)

    const originInput = box.querySelector('#cd-origin')
    const keyInput = box.querySelector('#cd-key')
    const autoInput = box.querySelector('#cd-auto')
    originInput.value = cfg.origin
    keyInput.value = cfg.ingestKey
    autoInput.checked = cfg.autoPublish

    box.querySelector('#cd-cancel').onclick = () => overlay.remove()
    overlay.onclick = (e) => {
      if (e.target === overlay) overlay.remove()
    }
    box.querySelector('#cd-save').onclick = () => {
      saveConfig({
        origin: originInput.value,
        ingestKey: keyInput.value,
        autoPublish: autoInput.checked,
      })
      overlay.remove()
      showHud('已保存 CASTDECK 采集器配置', 'ok')
    }
  }

  GM_registerMenuCommand('⚙️ 配置 CASTDECK 站点与密钥', openSettingsModal)

  // ---------------------------------------------------------------------------
  // 跨域 POST 工具（GM_xmlhttpRequest）与浏览器内图片转 Base64
  // ---------------------------------------------------------------------------
  function rawGmPost(url, headers, payload) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url,
        headers,
        data: JSON.stringify(payload),
        timeout: 90000,
        onload(resp) {
          let data = null
          try {
            data = JSON.parse(resp.responseText || '{}')
          } catch {
            data = null
          }
          if (resp.status >= 200 && resp.status < 300) {
            resolve(data || {})
          } else {
            const msg =
              data?.error?.message ||
              (resp.status === 401
                ? '鉴权失败（401）：请点击右下角 ⚙ 检查 GALLERY_INGEST_KEY'
                : `请求失败（HTTP ${resp.status}）`)
            const err = new Error(msg)
            err.httpStatus = resp.status
            reject(err)
          }
        },
        onerror(resp) {
          const detail = resp?.error || resp?.statusText || ''
          const err = new Error(
            `无法连接 ${url}${detail ? `（${detail}）` : ''}`
          )
          err.isNetworkError = true
          reject(err)
        },
        ontimeout() {
          reject(new Error('后端 AI 解析或图片转存超时，请稍后重试'))
        },
      })
    })
  }

  async function apiPostJson(path, payload) {
    const cfg = getConfig()
    if (!cfg.origin) {
      openSettingsModal()
      throw new Error('请先配置 CASTDECK 站点地址')
    }
    const headers = { 'Content-Type': 'application/json' }
    if (cfg.ingestKey) {
      headers.Authorization = `Bearer ${cfg.ingestKey}`
    }

    // 本地开发时 Windows 上 Vite 可能仅监听 localhost(::1) 而 Wrangler 监听 127.0.0.1:8787，自动回退探测
    const candidates = [cfg.origin]
    if (/^http:\/\/(127\.0\.0\.1|localhost):(5173|8700|8787)$/i.test(cfg.origin)) {
      for (const alt of [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://127.0.0.1:8700',
        'http://127.0.0.1:8787',
      ]) {
        if (!candidates.includes(alt)) candidates.push(alt)
      }
    }

    let lastErr = null
    for (let i = 0; i < candidates.length; i++) {
      const base = candidates[i]
      try {
        const res = await rawGmPost(`${base}${path}`, headers, payload)
        if (base !== cfg.origin) {
          saveConfig({ ...cfg, origin: base })
        }
        return res
      } catch (err) {
        lastErr = err
        if (!err?.isNetworkError) throw err
      }
    }

    throw new Error(
      `${lastErr?.message || `无法连接 ${cfg.origin}`}。\n若在本地联调，请确认已运行 pnpm dev，或点右下角 ⚙ 将站点地址改为你的线上 HTTPS 域名 / http://127.0.0.1:8787`
    )
  }

  function blobToDataUrl(blob) {
    if (!blob || blob.size === 0 || blob.size > 16 * 1024 * 1024) {
      return Promise.reject(new Error('图片为空或超过 16MB'))
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('读取图片数据失败'))
      reader.readAsDataURL(blob)
    })
  }

  function fetchBlobViaGm(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'blob',
        timeout: 25000,
        onload(resp) {
          if (resp.status >= 200 && resp.status < 300 && resp.response) {
            resolve(resp.response)
          } else {
            reject(new Error(`GM 拉取图片失败 HTTP ${resp.status}`))
          }
        },
        onerror() {
          reject(new Error('GM 拉取图片网络错误'))
        },
        ontimeout() {
          reject(new Error('GM 拉取图片超时'))
        },
      })
    })
  }

  async function fetchImageAsBase64InBrowser(url) {
    try {
      const resp = await fetch(url, { credentials: 'include' })
      if (resp.ok) {
        return await blobToDataUrl(await resp.blob())
      }
    } catch {
      // 跨域 CDN 图床走 GM_xmlhttpRequest 绕过 CORS
    }
    const gmBlob = await fetchBlobViaGm(url)
    return blobToDataUrl(gmBlob)
  }

  function ensureFloatingDock(extraButtons = []) {
    let dock = document.getElementById('castdeck-collector-dock')
    if (dock) return dock
    dock = document.createElement('div')
    dock.id = 'castdeck-collector-dock'
    Object.assign(dock.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483646',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    })

    for (const btnSpec of extraButtons) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = btnSpec.label
      Object.assign(b.style, {
        padding: '8px 14px',
        borderRadius: '999px',
        border: '1px solid rgba(229,169,24,0.45)',
        background: '#161513',
        color: '#faf8f4',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
        boxShadow: '0 10px 26px rgba(0,0,0,0.28)',
      })
      b.onclick = () => btnSpec.onClick(b)
      dock.appendChild(b)
    }

    const gear = document.createElement('button')
    gear.type = 'button'
    gear.title = '配置 CASTDECK 采集器'
    gear.textContent = '⚙ CASTDECK'
    Object.assign(gear.style, {
      padding: '8px 12px',
      borderRadius: '999px',
      border: '1px solid rgba(255,255,255,0.2)',
      background: '#22211e',
      color: '#e5e0d5',
      fontSize: '12px',
      fontWeight: '600',
      cursor: 'pointer',
      boxShadow: '0 10px 26px rgba(0,0,0,0.24)',
    })
    gear.onclick = openSettingsModal
    dock.appendChild(gear)
    document.body.appendChild(dock)
    return dock
  }

  // ---------------------------------------------------------------------------
  // 1. X / Twitter 采集逻辑（自动抓取主推 + 评论区作者自回 + 隔离引用推文）
  // ---------------------------------------------------------------------------
  function upgradeTwitterImageUrl(rawUrl) {
    try {
      const u = new URL(rawUrl)
      if (u.hostname.includes('pbs.twimg.com') && u.pathname.includes('/media/')) {
        u.searchParams.set('name', 'large')
        return u.toString()
      }
      return rawUrl
    } catch {
      return rawUrl
    }
  }

  function extractXArticleData(article) {
    // 找原推文链接与 handle
    let postUrl = ''
    let handle = ''
    let tweetId = ''
    const timeLink = article.querySelector('time')?.closest('a')
    const links = timeLink ? [timeLink] : Array.from(article.querySelectorAll('a[href*="/status/"]'))
    for (const a of links) {
      const href = a.getAttribute('href') || ''
      const m = href.match(/^\/([^/]+)\/status\/(\d{10,25})/)
      if (m) {
        handle = m[1]
        tweetId = m[2]
        postUrl = `https://x.com/${handle}/status/${tweetId}`
        break
      }
    }

    const userNameBox = article.querySelector('[data-testid="User-Name"]')
    const authorName =
      userNameBox?.querySelector('span span')?.textContent?.trim() ||
      (handle ? `@${handle}` : 'X 创作者')
    const avatarImg = article.querySelector('[data-testid="Tweet-User-Avatar"] img')
    const authorAvatar = avatarImg?.src?.startsWith('https://') ? avatarImg.src : null

    // 区分主推正文与引用推文（Quote Tweet）正文，避免误把被引用内容当提示词
    const allTextNodes = Array.from(article.querySelectorAll('[data-testid="tweetText"]'))
    const mainText = (allTextNodes[0]?.innerText || '').trim()
    const quoteText =
      allTextNodes.length > 1
        ? allTextNodes
            .slice(1)
            .map((el) => (el.innerText || '').trim())
            .filter(Boolean)
            .join('\n')
        : ''

    // 只收集非引用区内的配图（若都在同一容器则按 media URL 去重）
    const quoteContainer = allTextNodes.length > 1 ? allTextNodes[1].closest('[role="link"]') : null
    const images = []
    const seen = new Set()
    const imgEls = Array.from(article.querySelectorAll('img[src*="pbs.twimg.com/media/"]'))
    for (const img of imgEls) {
      if (quoteContainer && quoteContainer.contains(img)) continue
      const upgraded = upgradeTwitterImageUrl(img.src)
      if (seen.has(upgraded)) continue
      seen.add(upgraded)
      images.push({
        url: upgraded,
        width: img.naturalWidth || undefined,
        height: img.naturalHeight || undefined,
        alt: img.alt && img.alt !== 'Image' ? img.alt.trim() : undefined,
      })
    }

    return { postUrl, handle, tweetId, authorName, authorAvatar, mainText, quoteText, images }
  }

  function collectAuthorSelfRepliesOnX(targetArticle, authorHandle) {
    if (!authorHandle) return { replies: [], extraImages: [] }
    const allArticles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'))
    const idx = allArticles.indexOf(targetArticle)
    if (idx === -1) return { replies: [], extraImages: [] }

    const replies = []
    const extraImages = []
    const lowerHandle = authorHandle.toLowerCase()
    for (let i = idx + 1; i < allArticles.length && replies.length < 4; i++) {
      const nextData = extractXArticleData(allArticles[i])
      if (nextData.handle && nextData.handle.toLowerCase() === lowerHandle) {
        if (nextData.mainText) replies.push(nextData.mainText)
        for (const img of nextData.images) extraImages.push(img)
      } else if (replies.length > 0) {
        break
      }
    }
    return { replies, extraImages }
  }

  async function handleCollectXTweet(article, btn) {
    const data = extractXArticleData(article)
    if (!data.tweetId) {
      showHud('未识别到推文 ID，请点进推文详情页后再收录', 'warn')
      return
    }
    const { replies, extraImages } = collectAuthorSelfRepliesOnX(article, data.handle)
    const images = data.images.length > 0 ? data.images : extraImages
    if (images.length === 0) {
      showHud('该推文未检测到图片（若配图在评论区，请向下滚动加载评论后再点收录）', 'warn')
      return
    }

    const prevText = btn.textContent
    btn.disabled = true
    btn.textContent = 'AI解析中…'
    showHud(
      `正在提交 @${data.handle}（${images.length} 张图${replies.length > 0 ? ` + ${replies.length} 条作者自回` : ''}）给多模态 AI 解析…`,
      'info',
      true
    )

    try {
      const cfg = getConfig()
      const res = await apiPostJson('/api/gallery/ingest-raw', {
        platform: 'x',
        postUrl: data.postUrl,
        externalId: `x:${data.tweetId}`,
        authorHandle: data.handle,
        authorName: data.authorName,
        authorAvatar: data.authorAvatar,
        mainText: data.mainText,
        authorReplies: replies,
        quoteText: data.quoteText || undefined,
        images,
        autoPublish: cfg.autoPublish,
      })

      if (res.status === 'skipped_duplicate') {
        btn.textContent = '已收录'
        showHud('⏭ 该条推文已在画廊中，已自动跳过', 'warn')
      } else if (res.status === 'skipped_non_art') {
        btn.textContent = '非提示词'
        showHud(`ℹ️ AI 判定跳过：${res.skipReason || '未检测到可用提示词'}`, 'warn')
      } else {
        const first = res.items?.[0]
        const kindLabel =
          first?.creationKind === 'i2i_redraw'
            ? '参考图转绘'
            : first?.creationKind === 'visual_ref'
              ? '纯图参考'
              : '文生图'
        btn.textContent = '✅ 已收录'
        showHud(
          `✅ 成功收录 ${res.created || 1} 条（${kindLabel}）\n标题：${first?.title || '已入库'}\n状态：${cfg.autoPublish ? '已直接上架' : '已入待审核队列'}`,
          'ok'
        )
      }
    } catch (err) {
      btn.textContent = prevText
      showHud(`❌ 收录失败：${err.message}`, 'err')
    } finally {
      btn.disabled = false
    }
  }

  function injectXButtons() {
    const articles = document.querySelectorAll('article[data-testid="tweet"]')
    for (const article of articles) {
      if (article.dataset.castdeckInjected === '1') continue
      const actionBar = article.querySelector('[role="group"]')
      if (!actionBar) continue
      article.dataset.castdeckInjected = '1'

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = '收录'
      btn.title = '一键采集该推文（自动附带作者评论区自回）并由 CASTDECK AI 解析入库'
      Object.assign(btn.style, {
        marginLeft: '8px',
        padding: '2px 10px',
        height: '26px',
        alignSelf: 'center',
        borderRadius: '999px',
        border: '1px solid rgba(196,47,22,0.45)',
        background: 'rgba(196,47,22,0.1)',
        color: '#c42f16',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      })
      btn.onclick = (e) => {
        e.preventDefault()
        e.stopPropagation()
        void handleCollectXTweet(article, btn)
      }
      actionBar.appendChild(btn)
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Linux.do 采集逻辑（单楼收录 + 楼主合集帖一键增量扫描）
  // ---------------------------------------------------------------------------
  function getLinuxDoTopicId() {
    const m = location.pathname.match(/^\/t\/(?:[^/]+\/)?(\d+)/)
    return m ? m[1] : null
  }

  function extractLinuxDoPromptBlocks(cookedElOrHtml) {
    const container = document.createElement('div')
    container.innerHTML =
      typeof cookedElOrHtml === 'string' ? cookedElOrHtml : cookedElOrHtml?.innerHTML || ''
    for (const sel of ['aside.quote', '.codeblock-buttons', 'button', 'svg']) {
      for (const el of container.querySelectorAll(sel)) el.remove()
    }
    const blocks = []
    const seen = new Set()
    const pushBlock = (raw, minLen) => {
      const clean = String(raw || '')
        .replace(/\r\n?/g, '\n')
        .trim()
        .slice(0, 8000)
      if (clean.length < minLen || seen.has(clean)) return
      seen.add(clean)
      blocks.push(clean)
    }

    for (const pre of container.querySelectorAll('pre')) {
      const code = pre.querySelector('code') || pre
      pushBlock(code.textContent, 15)
      if (blocks.length >= 12) return blocks
    }

    for (const details of container.querySelectorAll('details')) {
      if (details.querySelector('pre')) continue
      const clone = details.cloneNode(true)
      for (const sel of ['summary', '.lightbox-wrapper', '.meta', 'img']) {
        for (const el of clone.querySelectorAll(sel)) el.remove()
      }
      for (const br of clone.querySelectorAll('br')) br.replaceWith('\n')
      for (const block of clone.querySelectorAll('p, div, li, blockquote, h1, h2, h3, h4, h5, h6')) {
        block.append('\n')
      }
      const text = (clone.textContent || '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
      pushBlock(text, 24)
      if (blocks.length >= 12) break
    }
    return blocks
  }

  function extractLinuxDoCookedText(cookedElOrHtml) {
    const container = document.createElement('div')
    container.innerHTML =
      typeof cookedElOrHtml === 'string' ? cookedElOrHtml : cookedElOrHtml?.innerHTML || ''
    // 剔除引用他人发言的 quote 块、图片灯箱尺寸角标与按钮噪音，保留折叠 <details> 与 <pre><code> 中的完整提示词
    for (const sel of [
      'aside.quote',
      '.lightbox-wrapper .meta',
      '.codeblock-buttons',
      'button',
      'svg',
    ]) {
      for (const el of container.querySelectorAll(sel)) el.remove()
    }
    for (const br of container.querySelectorAll('br')) br.replaceWith('\n')
    for (const block of container.querySelectorAll('p, div, li, blockquote, pre, summary, h1, h2, h3, h4, h5, h6')) {
      block.append('\n')
    }
    return (container.textContent || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  function extractImagesFromLinuxDoCooked(cookedElOrHtml) {
    let container
    if (typeof cookedElOrHtml === 'string') {
      container = document.createElement('div')
      container.innerHTML = cookedElOrHtml
    } else {
      container = cookedElOrHtml
    }
    const imgs = []
    const seen = new Set()

    // 1. 优先读 lightbox 高清原图链接（排除引用块内的他人附图）
    for (const a of container.querySelectorAll('a.lightbox[href]')) {
      if (a.closest('aside.quote')) continue
      const href = a.getAttribute('href') || ''
      const abs = href.startsWith('/') ? `${location.origin}${href}` : href
      if (!abs.startsWith('http') || seen.has(abs)) continue
      seen.add(abs)
      const innerImg = a.querySelector('img')
      const thumbSrc = innerImg?.getAttribute('src') || ''
      const absThumb = thumbSrc
        ? thumbSrc.startsWith('/')
          ? `${location.origin}${thumbSrc}`
          : thumbSrc
        : abs
      imgs.push({
        origIndex: imgs.length,
        url: abs,
        thumbUrl: absThumb,
        width: Number(innerImg?.getAttribute('width')) || innerImg?.naturalWidth || undefined,
        height: Number(innerImg?.getAttribute('height')) || innerImg?.naturalHeight || undefined,
        alt: innerImg?.getAttribute('alt') || undefined,
      })
    }

    // 2. 补充普通 img（跳过已在 a.lightbox 内的缩略图、引用块、emoji / avatar / site-icon）
    for (const img of container.querySelectorAll('img[src]')) {
      if (img.closest('a.lightbox') || img.closest('aside.quote')) continue
      const cls = img.className || ''
      const src = img.getAttribute('src') || ''
      if (
        /emoji|avatar|site-icon|thumbnail/i.test(cls) ||
        /\/images\/emoji\/|\/user_avatar\/|\/letter_avatar/i.test(src)
      ) {
        continue
      }
      const abs = src.startsWith('/') ? `${location.origin}${src}` : src
      if (!abs.startsWith('http') || seen.has(abs)) continue
      seen.add(abs)
      imgs.push({
        origIndex: imgs.length,
        url: abs,
        thumbUrl: abs,
        width: Number(img.getAttribute('width')) || img.naturalWidth || undefined,
        height: Number(img.getAttribute('height')) || img.naturalHeight || undefined,
        alt: img.getAttribute('alt') || undefined,
      })
    }
    return imgs
  }

  async function ingestSingleLinuxDoPost(postMeta, onProgress) {
    const cfg = getConfig()
    const prepared = []
    for (let i = 0; i < postMeta.images.length; i++) {
      const img = postMeta.images[i]
      const idx = typeof img.origIndex === 'number' ? img.origIndex : i
      const perImageExternalId = postMeta.externalId ? `${postMeta.externalId}:img${idx}` : undefined
      if (typeof onProgress === 'function') {
        onProgress(`正在读取图片 ${i + 1}/${postMeta.images.length}…`)
      }
      try {
        const b64 = await fetchImageAsBase64InBrowser(img.url)
        prepared.push({
          base64: b64,
          width: img.width,
          height: img.height,
          alt: img.alt,
          externalId: perImageExternalId,
        })
      } catch {
        // 个别图片拉取失败时保留 URL 兜底
        prepared.push({
          url: img.url,
          width: img.width,
          height: img.height,
          alt: img.alt,
          externalId: perImageExternalId,
        })
      }
    }
    if (prepared.length === 0) {
      return { status: 'skipped_no_image', created: 0, skipped: 0, items: [] }
    }

    // 按张数与请求体体积安全分批，支持单楼任意张数（不设 10 张上限且不超 28MB 限制）
    const chunks = []
    let currChunk = []
    let currBytes = 0
    for (const item of prepared) {
      const itemBytes = item.base64 ? item.base64.length : 512
      if (
        currChunk.length > 0 &&
        (currChunk.length >= MAX_IMAGES_PER_CHUNK || currBytes + itemBytes > MAX_CHUNK_BASE64_BYTES)
      ) {
        chunks.push(currChunk)
        currChunk = []
        currBytes = 0
      }
      currChunk.push(item)
      currBytes += itemBytes
    }
    if (currChunk.length > 0) chunks.push(currChunk)

    let totalCreated = 0
    let skippedDupBatches = 0
    let skippedNonArtBatches = 0
    let lastSkipReason = ''
    const allItems = []

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const chunk = chunks[cIdx]
      if (typeof onProgress === 'function') {
        onProgress(
          chunks.length > 1
            ? `正在提交第 ${cIdx + 1}/${chunks.length} 批（本批 ${chunk.length} 图，已入库 ${totalCreated} 张）给 AI 解析…`
            : `正在提交 ${chunk.length} 张图给 AI 解析…`
        )
      }
      const res = await apiPostJson('/api/gallery/ingest-raw', {
        platform: 'linux_do',
        postUrl: postMeta.postUrl,
        externalId: postMeta.externalId,
        authorHandle: postMeta.authorHandle,
        authorName: postMeta.authorName,
        authorAvatar: postMeta.authorAvatar,
        title: postMeta.topicTitle,
        mainText: postMeta.mainText,
        promptBlocks:
          Array.isArray(postMeta.promptBlocks) && postMeta.promptBlocks.length > 0
            ? postMeta.promptBlocks
            : undefined,
        images: chunk,
        autoPublish: cfg.autoPublish,
      })
      if (res.status === 'created') {
        totalCreated += res.created || (res.items?.length ?? 0)
        if (Array.isArray(res.items)) allItems.push(...res.items)
      } else if (res.status === 'skipped_duplicate') {
        skippedDupBatches += 1
      } else if (res.status === 'skipped_non_art') {
        skippedNonArtBatches += 1
        if (res.skipReason) lastSkipReason = res.skipReason
      }
    }

    if (totalCreated > 0) {
      return {
        status: 'created',
        created: totalCreated,
        items: allItems,
        batches: chunks.length,
      }
    }
    if (skippedDupBatches === chunks.length) {
      return { status: 'skipped_duplicate', created: 0, items: [] }
    }
    return {
      status: 'skipped_non_art',
      created: 0,
      items: [],
      skipReason: lastSkipReason || '未检测到可收录的作品',
    }
  }

  function extractLinuxDoFloorMeta(articleEl) {
    const topicId = getLinuxDoTopicId()
    if (!topicId) return null
    const postNumber = Number(articleEl.getAttribute('data-post-number') || articleEl.id?.replace('post_', '') || '1')
    const cooked = articleEl.querySelector('.cooked')
    if (!cooked) return null

    const images = extractImagesFromLinuxDoCooked(cooked)
    const topicTitle =
      document.querySelector('.fancy-title, h1 .fancy-title, h1')?.textContent?.trim() || ''
    const authorHandle =
      articleEl.querySelector('.names .username a, .username a')?.textContent?.trim() || ''
    const authorName =
      articleEl.querySelector('.names .full-name a')?.textContent?.trim() || authorHandle
    const avatarSrc = articleEl.querySelector('.post-avatar img.avatar')?.getAttribute('src') || ''
    const authorAvatar = avatarSrc
      ? avatarSrc.startsWith('/')
        ? `${location.origin}${avatarSrc}`
        : avatarSrc
      : null

    const externalId = postNumber > 1 ? `linux_do:${topicId}:${postNumber}` : `linux_do:${topicId}`
    const postUrl =
      postNumber > 1
        ? `https://linux.do/t/topic/${topicId}/${postNumber}`
        : `https://linux.do/t/topic/${topicId}`

    return {
      postNumber,
      postUrl,
      externalId,
      authorHandle,
      authorName,
      authorAvatar,
      topicTitle,
      mainText: extractLinuxDoCookedText(cooked),
      promptBlocks: extractLinuxDoPromptBlocks(cooked),
      images,
    }
  }

  async function runLinuxDoFloorCollect(floorMeta, selectedImages, btn) {
    const prevText = btn.textContent
    btn.disabled = true
    btn.textContent = '解析中…'
    showHud(
      `第 ${floorMeta.postNumber} 楼：准备收录 ${selectedImages.length} 张图…`,
      'info',
      true
    )

    try {
      const res = await ingestSingleLinuxDoPost(
        { ...floorMeta, images: selectedImages },
        (msg) => showHud(`第 ${floorMeta.postNumber} 楼：${msg}`, 'info', true)
      )
      if (res.status === 'skipped_duplicate') {
        btn.textContent = '已收录'
        showHud(`⏭ 第 ${floorMeta.postNumber} 楼所选图片均已在画廊中，已跳过`, 'warn')
      } else if (res.status === 'skipped_non_art') {
        btn.textContent = prevText
        showHud(`ℹ️ AI 跳过第 ${floorMeta.postNumber} 楼：${res.skipReason || '无可用作品'}`, 'warn')
      } else {
        const first = res.items?.[0]
        const count = res.created || res.items?.length || 1
        const kindLabel =
          first?.creationKind === 'i2i_redraw'
            ? '参考转绘'
            : first?.creationKind === 'visual_ref'
              ? '纯图参考'
              : '文生图'
        btn.textContent = `✅ 已收${count}图`
        showHud(
          `✅ 第 ${floorMeta.postNumber} 楼收录成功：共 ${count} 张（${kindLabel}）\n首条标题：${first?.title || ''}`,
          'ok'
        )
      }
    } catch (err) {
      btn.textContent = prevText
      showHud(`❌ 第 ${floorMeta.postNumber} 楼收录失败：${err.message}`, 'err')
    } finally {
      btn.disabled = false
    }
  }

  async function handleCollectLinuxDoFloor(articleEl, btn) {
    const floorMeta = extractLinuxDoFloorMeta(articleEl)
    if (!floorMeta) return
    if (floorMeta.images.length === 0) {
      showHud(`第 ${floorMeta.postNumber} 楼未检测到可收录的作品图片`, 'warn')
      return
    }
    await runLinuxDoFloorCollect(floorMeta, floorMeta.images, btn)
  }

  function openLinuxDoImagePickerModal(articleEl, triggerBtn) {
    const floorMeta = extractLinuxDoFloorMeta(articleEl)
    if (!floorMeta) return
    if (floorMeta.images.length === 0) {
      showHud(`第 ${floorMeta.postNumber} 楼未检测到可收录的作品图片`, 'warn')
      return
    }

    const prevModal = document.getElementById('castdeck-image-picker-modal')
    if (prevModal) prevModal.remove()

    const selectedSet = new Set(floorMeta.images.map((img) => img.origIndex))
    const existingSet = new Set()

    const overlay = document.createElement('div')
    overlay.id = 'castdeck-image-picker-modal'
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483647',
      background: 'rgba(10,10,10,0.68)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '18px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    })

    const box = document.createElement('div')
    Object.assign(box.style, {
      width: '100%',
      maxWidth: '780px',
      maxHeight: '88vh',
      display: 'flex',
      flexDirection: 'column',
      background: '#faf8f4',
      color: '#141311',
      borderRadius: '16px',
      overflow: 'hidden',
      boxShadow: '0 24px 64px rgba(0,0,0,0.42)',
    })

    const header = document.createElement('div')
    Object.assign(header.style, {
      padding: '14px 18px',
      borderBottom: '1px solid #e6e1d7',
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '10px',
    })

    const titleWrap = document.createElement('div')
    const titleEl = document.createElement('div')
    titleEl.style.fontWeight = '700'
    titleEl.style.fontSize = '15px'
    titleEl.textContent = `自选收录 · 第 ${floorMeta.postNumber} 楼（共 ${floorMeta.images.length} 张）`
    const subEl = document.createElement('div')
    subEl.style.fontSize = '12px'
    subEl.style.color = '#52525b'
    subEl.style.marginTop = '2px'
    subEl.textContent = floorMeta.mainText
      ? '已检测到本楼文本，点击图片即可勾选或取消（无张数上限，自动分批提交）'
      : '本楼未附文本提示词，收录后将作为无词参考图入库（仅自动建检索词）'
    titleWrap.appendChild(titleEl)
    titleWrap.appendChild(subEl)

    const tools = document.createElement('div')
    Object.assign(tools.style, { display: 'flex', flexWrap: 'wrap', gap: '6px' })
    const makeToolBtn = (label, onClick) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = label
      Object.assign(b.style, {
        padding: '4px 10px',
        borderRadius: '999px',
        border: '1px solid #d4d0c8',
        background: '#fff',
        color: '#27272a',
        fontSize: '12px',
        fontWeight: '500',
        cursor: 'pointer',
      })
      b.onclick = onClick
      return b
    }

    const grid = document.createElement('div')
    Object.assign(grid.style, {
      padding: '16px 18px',
      overflowY: 'auto',
      flex: '1',
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))',
      gap: '12px',
      alignContent: 'start',
    })

    const footer = document.createElement('div')
    Object.assign(footer.style, {
      padding: '12px 18px',
      borderTop: '1px solid #e6e1d7',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '10px',
      background: '#f4f0e8',
    })

    const statusHint = document.createElement('div')
    statusHint.style.fontSize = '12px'
    statusHint.style.color = '#52525b'

    const footerActions = document.createElement('div')
    Object.assign(footerActions.style, { display: 'flex', gap: '8px' })

    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.textContent = '取消'
    Object.assign(cancelBtn.style, {
      padding: '7px 14px',
      borderRadius: '999px',
      border: '1px solid #d4d0c8',
      background: '#fff',
      color: '#18181b',
      fontSize: '12px',
      cursor: 'pointer',
    })
    cancelBtn.onclick = () => overlay.remove()

    const submitBtn = document.createElement('button')
    submitBtn.type = 'button'
    Object.assign(submitBtn.style, {
      padding: '7px 16px',
      borderRadius: '999px',
      border: 'none',
      background: '#c42f16',
      color: '#fff',
      fontSize: '12px',
      fontWeight: '700',
      cursor: 'pointer',
    })

    const cardEls = new Map()

    function syncUi() {
      const count = selectedSet.size
      const existCount = existingSet.size
      statusHint.textContent =
        existCount > 0
          ? `已选 ${count} / ${floorMeta.images.length} 张（其中本楼已有 ${existCount} 张入库）`
          : `已选 ${count} / ${floorMeta.images.length} 张`
      submitBtn.textContent = count > 0 ? `收录已选（${count} 张）` : '请至少选择 1 张'
      submitBtn.disabled = count === 0
      submitBtn.style.opacity = count === 0 ? '0.45' : '1'
      submitBtn.style.cursor = count === 0 ? 'not-allowed' : 'pointer'

      for (const [idx, refs] of cardEls.entries()) {
        const checked = selectedSet.has(idx)
        const existed = existingSet.has(idx)
        refs.card.style.borderColor = checked ? '#c42f16' : '#ddd7cc'
        refs.card.style.boxShadow = checked ? '0 0 0 2px rgba(196,47,22,0.22)' : 'none'
        refs.check.textContent = checked ? '✓' : ''
        refs.check.style.background = checked ? '#c42f16' : 'rgba(20,19,17,0.55)'
        refs.check.style.borderColor = checked ? '#c42f16' : 'rgba(255,255,255,0.75)'
        refs.existedBadge.style.display = existed ? 'inline-block' : 'none'
      }
    }

    for (const img of floorMeta.images) {
      const card = document.createElement('button')
      card.type = 'button'
      Object.assign(card.style, {
        position: 'relative',
        padding: '0',
        border: '2px solid #c42f16',
        borderRadius: '10px',
        overflow: 'hidden',
        background: '#e7e3da',
        aspectRatio: '4 / 5',
        cursor: 'pointer',
        textAlign: 'left',
      })

      const pic = document.createElement('img')
      pic.src = img.thumbUrl || img.url
      pic.loading = 'lazy'
      Object.assign(pic.style, {
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
      })

      const idxBadge = document.createElement('span')
      idxBadge.textContent = `#${img.origIndex + 1}`
      Object.assign(idxBadge.style, {
        position: 'absolute',
        left: '6px',
        bottom: '6px',
        padding: '2px 6px',
        borderRadius: '6px',
        background: 'rgba(15,14,12,0.72)',
        color: '#fff',
        fontSize: '11px',
        fontWeight: '600',
      })

      const existedBadge = document.createElement('span')
      existedBadge.textContent = '已收录'
      Object.assign(existedBadge.style, {
        display: 'none',
        position: 'absolute',
        left: '6px',
        top: '6px',
        padding: '2px 6px',
        borderRadius: '6px',
        background: 'rgba(25,133,123,0.92)',
        color: '#fff',
        fontSize: '11px',
        fontWeight: '600',
      })

      const check = document.createElement('span')
      Object.assign(check.style, {
        position: 'absolute',
        right: '6px',
        top: '6px',
        width: '22px',
        height: '22px',
        borderRadius: '999px',
        border: '2px solid #c42f16',
        background: '#c42f16',
        color: '#fff',
        fontSize: '12px',
        fontWeight: '700',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      })

      card.onclick = () => {
        if (selectedSet.has(img.origIndex)) selectedSet.delete(img.origIndex)
        else selectedSet.add(img.origIndex)
        syncUi()
      }

      card.appendChild(pic)
      card.appendChild(idxBadge)
      card.appendChild(existedBadge)
      card.appendChild(check)
      grid.appendChild(card)
      cardEls.set(img.origIndex, { card, check, existedBadge })
    }

    tools.appendChild(
      makeToolBtn('全选', () => {
        for (const img of floorMeta.images) selectedSet.add(img.origIndex)
        syncUi()
      })
    )
    tools.appendChild(
      makeToolBtn('仅选未收录', () => {
        selectedSet.clear()
        for (const img of floorMeta.images) {
          if (!existingSet.has(img.origIndex)) selectedSet.add(img.origIndex)
        }
        syncUi()
      })
    )
    tools.appendChild(
      makeToolBtn('反选', () => {
        for (const img of floorMeta.images) {
          if (selectedSet.has(img.origIndex)) selectedSet.delete(img.origIndex)
          else selectedSet.add(img.origIndex)
        }
        syncUi()
      })
    )
    tools.appendChild(
      makeToolBtn('清空', () => {
        selectedSet.clear()
        syncUi()
      })
    )

    submitBtn.onclick = () => {
      if (selectedSet.size === 0) return
      const picked = floorMeta.images.filter((img) => selectedSet.has(img.origIndex))
      overlay.remove()
      void runLinuxDoFloorCollect(floorMeta, picked, triggerBtn)
    }

    header.appendChild(titleWrap)
    header.appendChild(tools)
    footerActions.appendChild(cancelBtn)
    footerActions.appendChild(submitBtn)
    footer.appendChild(statusHint)
    footer.appendChild(footerActions)
    box.appendChild(header)
    box.appendChild(grid)
    box.appendChild(footer)
    overlay.appendChild(box)
    overlay.onclick = (e) => {
      if (e.target === overlay) overlay.remove()
    }
    document.body.appendChild(overlay)
    syncUi()

    // 异步前置查重：标记本楼已入库图片并默认取消勾选，避免重复点选
    const checkIds = floorMeta.images.map((img) => `${floorMeta.externalId}:img${img.origIndex}`)
    apiPostJson('/api/gallery/check-existing', { externalIds: checkIds })
      .then((res) => {
        const hitSet = new Set(res?.existingIds || [])
        if (hitSet.size === 0) return
        for (const img of floorMeta.images) {
          const id = `${floorMeta.externalId}:img${img.origIndex}`
          if (hitSet.has(id)) {
            existingSet.add(img.origIndex)
            selectedSet.delete(img.origIndex)
          }
        }
        syncUi()
      })
      .catch(() => {})
  }

  let scanningTopic = false
  async function handleScanLinuxDoOpFloors(btn) {
    if (scanningTopic) return
    const topicId = getLinuxDoTopicId()
    if (!topicId) return

    scanningTopic = true
    const origLabel = btn.textContent
    btn.textContent = '扫描帖子中…'
    showHud('正在通过当前登录会话读取楼主全部楼层列表…', 'info', true)

    try {
      const topicResp = await fetch(`${location.origin}/t/${topicId}.json`, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
      if (!topicResp.ok) throw new Error(`读取帖子信息失败 HTTP ${topicResp.status}`)
      const topicData = await topicResp.json()
      const topicTitle = topicData.title || ''
      const opUsername =
        topicData.details?.created_by?.username ||
        topicData.post_stream?.posts?.[0]?.username ||
        ''

      // 优先使用 Discourse 原生 username_filters 只拉楼主楼层，避免热帖扫全楼触发 429
      let targetPostIds = Array.isArray(topicData.post_stream?.stream)
        ? topicData.post_stream.stream
        : []
      if (opUsername) {
        try {
          const opResp = await fetch(
            `${location.origin}/t/${topicId}.json?username_filters=${encodeURIComponent(opUsername)}`,
            {
              credentials: 'same-origin',
              headers: { Accept: 'application/json' },
            }
          )
          if (opResp.ok) {
            const opData = await opResp.json()
            if (Array.isArray(opData.post_stream?.stream) && opData.post_stream.stream.length > 0) {
              targetPostIds = opData.post_stream.stream
            }
          }
        } catch {
          // 降级走全帖 stream 过滤
        }
      }

      // 分批拉取楼主楼层详情并筛出含图楼层
      const opPosts = []
      const chunkSize = 20
      for (let i = 0; i < targetPostIds.length; i += chunkSize) {
        const chunk = targetPostIds.slice(i, i + chunkSize)
        const qs = chunk.map((id) => `post_ids[]=${encodeURIComponent(id)}`).join('&')
        const pResp = await fetch(`${location.origin}/t/${topicId}/posts.json?${qs}`, {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        })
        if (!pResp.ok) continue
        const pJson = await pResp.json()
        const posts = pJson.post_stream?.posts || []
        for (const p of posts) {
          if (opUsername && p.username !== opUsername) continue
          const imgs = extractImagesFromLinuxDoCooked(p.cooked || '')
          if (imgs.length === 0) continue
          const postNumber = Number(p.post_number || 1)
          const externalId =
            postNumber > 1 ? `linux_do:${topicId}:${postNumber}` : `linux_do:${topicId}`
          const rawAvatar = String(p.avatar_template || '').replace('{size}', '120')
          opPosts.push({
            postNumber,
            externalId,
            postUrl:
              postNumber > 1
                ? `https://linux.do/t/topic/${topicId}/${postNumber}`
                : `https://linux.do/t/topic/${topicId}`,
            authorHandle: p.username || opUsername,
            authorName: p.name || p.username || opUsername,
            authorAvatar: rawAvatar
              ? rawAvatar.startsWith('http')
                ? rawAvatar
                : `${location.origin}${rawAvatar}`
              : null,
            topicTitle,
            mainText: extractLinuxDoCookedText(p.cooked || ''),
            promptBlocks: extractLinuxDoPromptBlocks(p.cooked || ''),
            images: imgs,
          })
        }
        showHud(`已扫描楼主 ${Math.min(i + chunkSize, targetPostIds.length)}/${targetPostIds.length} 楼，发现含图楼层 ${opPosts.length} 个…`, 'info', true)
        if (i + chunkSize < targetPostIds.length) {
          await new Promise((r) => setTimeout(r, 250))
        }
      }

      if (opPosts.length === 0) {
        showHud('未在该帖中发现楼主发布的含图楼层', 'warn')
        return
      }

      // 前置批量查重（省去已入库楼层的图片上传与 AI 解析费）
      const checkRes = await apiPostJson('/api/gallery/check-existing', {
        externalIds: opPosts.map((p) => p.externalId),
      })
      const existingSet = new Set(checkRes.existingIds || [])
      const todo = opPosts.filter((p) => !existingSet.has(p.externalId))

      if (todo.length === 0) {
        showHud(`✅ 楼主全部 ${opPosts.length} 个含图楼层均已收录，无需重复同步`, 'ok')
        return
      }

      const batch = todo.slice(0, MAX_BATCH_FLOORS)
      let okCount = 0
      let skipCount = 0
      let errCount = 0
      let lastErrMsg = ''

      for (let idx = 0; idx < batch.length; idx++) {
        const post = batch[idx]
        btn.textContent = `同步 ${idx + 1}/${batch.length}…`
        showHud(
          `增量同步楼主楼层 ${idx + 1}/${batch.length}（第 ${post.postNumber} 楼，共 ${post.images.length} 图）\n累计：新增 ${okCount} · 跳过 ${skipCount} · 失败 ${errCount}`,
          'info',
          true
        )
        try {
          const res = await ingestSingleLinuxDoPost(post)
          if (res.status === 'created') okCount += res.created || 1
          else skipCount += 1
        } catch (err) {
          errCount += 1
          lastErrMsg = err?.message || '未知错误'
        }
      }

      const rest = todo.length - batch.length
      showHud(
        `🎉 本轮增量扫描完成！\n新增收录：${okCount} 条 · 跳过/非作品：${skipCount} · 失败：${errCount}${lastErrMsg ? `\n最近报错：${lastErrMsg}` : ''}${rest > 0 ? `\n还有 ${rest} 个新楼层，可再次点击继续增量同步` : ''}`,
        okCount > 0 ? 'ok' : 'warn'
      )
    } catch (err) {
      showHud(`❌ 整帖扫描失败：${err.message}`, 'err')
    } finally {
      scanningTopic = false
      btn.textContent = origLabel
    }
  }

  function injectLinuxDoButtons() {
    const posts = document.querySelectorAll('article.boxed[data-post-id], .topic-post article[data-post-number]')
    for (const post of posts) {
      if (post.dataset.castdeckInjected === '1') continue
      const actions = post.querySelector('.post-controls .actions, .post-menu-area .actions, .post-infos')
      if (!actions) continue
      post.dataset.castdeckInjected = '1'

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = '收录本楼'
      btn.title = '一键采集本楼全部图片（无张数上限，自动分批）并由 CASTDECK AI 自动解析入库'
      Object.assign(btn.style, {
        marginLeft: '8px',
        padding: '3px 10px',
        borderRadius: '999px',
        border: '1px solid rgba(25,133,123,0.5)',
        background: 'rgba(25,133,123,0.12)',
        color: '#116e65',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      })
      btn.onclick = (e) => {
        e.preventDefault()
        e.stopPropagation()
        void handleCollectLinuxDoFloor(post, btn)
      }

      const pickBtn = document.createElement('button')
      pickBtn.type = 'button'
      pickBtn.textContent = '选图收录'
      pickBtn.title = '打开本楼缩略图选图窗，勾选任意张图片收录到 CASTDECK'
      Object.assign(pickBtn.style, {
        marginLeft: '6px',
        padding: '3px 10px',
        borderRadius: '999px',
        border: '1px solid rgba(196,47,22,0.42)',
        background: 'rgba(196,47,22,0.08)',
        color: '#c42f16',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      })
      pickBtn.onclick = (e) => {
        e.preventDefault()
        e.stopPropagation()
        openLinuxDoImagePickerModal(post, pickBtn)
      }

      actions.appendChild(btn)
      actions.appendChild(pickBtn)
    }
  }

  // ---------------------------------------------------------------------------
  // 通用提示词画廊采集器（aiart.pics / meigen.ai / youmind.com / promptsref.com 等）
  // ---------------------------------------------------------------------------
  function fnv1aHex(str) {
    let h = 0x811c9dc5
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    return (h >>> 0).toString(16).padStart(8, '0')
  }

  function extractCssBackgroundImageUrl(el) {
    if (!el || !(el instanceof Element)) return ''
    const bg = getComputedStyle(el).backgroundImage || ''
    const m = bg.match(/url\(["']?(https?:\/\/[^"')]+)["']?\)/i)
    return m ? m[1] : ''
  }

  function unwrapNextImageProxyUrl(rawUrl) {
    try {
      const u = new URL(rawUrl, location.href)
      if (u.pathname.includes('/_next/image')) {
        const inner = u.searchParams.get('url')
        if (inner) {
          return new URL(inner, location.origin).toString()
        }
      }
      return u.toString()
    } catch {
      return rawUrl
    }
  }

  function isElementVisible(el) {
    if (!el || !(el instanceof Element)) return false
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  function getActiveUniversalScope() {
    const dialogSelectors = [
      '[role="dialog"]',
      'dialog[open]',
      '[aria-modal="true"]',
      '[data-state="open"]',
      '.modal',
    ]
    const candidates = []
    for (const sel of dialogSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.id && el.id.startsWith('castdeck-')) continue
        if (!isElementVisible(el)) continue
        const rect = el.getBoundingClientRect()
        if (rect.width < 320 || rect.height < 240) continue
        if (el.querySelectorAll('img').length > 0) {
          candidates.push({ el, area: rect.width * rect.height })
        }
      }
    }
    if (candidates.length > 0) {
      // 优先取最上层（DOM 中靠后）的详情弹窗
      return candidates[candidates.length - 1].el
    }
    return document.querySelector('main, article') || document.body
  }

  function isIgnoredImageUrl(url, el) {
    if (!url || /^data:image\/svg/i.test(url)) return true
    if (/\.svg(?:$|\?)|img\.shields\.io|favicon|\/avatar|profile_images|_next\/static\/media\/logo/i.test(url)) {
      return true
    }
    const cls = `${el?.className || ''} ${el?.getAttribute?.('alt') || ''}`.toLowerCase()
    if (/\b(avatar|logo|icon|badge|emoji)\b/.test(cls)) {
      const rect = el?.getBoundingClientRect?.()
      if (!rect || Math.max(rect.width, rect.height) < 180) return true
    }
    return false
  }

  function scanUniversalPageImages(scope) {
    const roots = scope && scope !== document.body ? [scope, document.body] : [document.body]
    const seen = new Set()
    const results = []
    const vw = window.innerWidth || 1280
    const vh = window.innerHeight || 800

    for (let rIdx = 0; rIdx < roots.length; rIdx++) {
      const root = roots[rIdx]
      const inPrimaryScope = rIdx === 0
      for (const img of root.querySelectorAll('img')) {
        if (img.closest('[id^="castdeck-"]')) continue
        const rawUrl = img.currentSrc || img.src || img.getAttribute('data-src') || ''
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue
        if (isIgnoredImageUrl(rawUrl, img)) continue

        const rect = img.getBoundingClientRect()
        const natW = img.naturalWidth || 0
        const natH = img.naturalHeight || 0
        const dispW = Math.round(rect.width)
        const dispH = Math.round(rect.height)
        const bestW = Math.max(natW, dispW)
        const bestH = Math.max(natH, dispH)
        if (bestW < 160 || bestH < 160) continue

        const canonicalUrl = unwrapNextImageProxyUrl(rawUrl)
        const dedupKey = canonicalUrl.split('?')[0]
        if (seen.has(dedupKey)) continue
        seen.add(dedupKey)

        const visibleInViewport =
          dispW > 0 &&
          dispH > 0 &&
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < vh &&
          rect.left < vw

        results.push({
          fetchUrl: rawUrl,
          canonicalUrl,
          width: natW || dispW || undefined,
          height: natH || dispH || undefined,
          alt: (img.alt || '').trim(),
          inPrimaryScope,
          visibleInViewport,
          area: bestW * bestH,
        })
      }
      if (inPrimaryScope && results.length >= 6) break
    }

    results.sort((a, b) => {
      if (a.inPrimaryScope !== b.inPrimaryScope) return a.inPrimaryScope ? -1 : 1
      if (a.visibleInViewport !== b.visibleInViewport) return a.visibleInViewport ? -1 : 1
      return b.area - a.area
    })
    return results.slice(0, 24)
  }

  function detectUniversalPromptText(scope) {
    const selected = String(window.getSelection?.()?.toString() || '').trim()
    if (selected.length >= 12) return selected.slice(0, 8000)

    const root = scope || document.body
    const promptSelectors = [
      'textarea',
      'pre',
      'code',
      '[data-testid*="prompt" i]',
      '[class*="prompt" i]',
      '[id*="prompt" i]',
    ]
    let best = ''
    let bestScore = 0

    for (const sel of promptSelectors) {
      for (const el of root.querySelectorAll(sel)) {
        if (el.closest('[id^="castdeck-"]')) continue
        if (!isElementVisible(el)) continue
        const text = String(el.tagName === 'TEXTAREA' ? el.value : el.innerText || '').trim()
        if (text.length < 30 || text.length > 8000) continue
        // 排除整页导航/脚本代码
        if (/^(?:function|import|const|var|\{|<)/i.test(text) && !/"prompt"|"subject"|"style"/i.test(text)) {
          continue
        }
        const tagBonus = el.tagName === 'PRE' || el.tagName === 'CODE' || el.tagName === 'TEXTAREA' ? 300 : 120
        const score = Math.min(text.length, 2500) + tagBonus
        if (score > bestScore) {
          bestScore = score
          best = text
        }
      }
    }
    if (best) return best

    // 兜底：在弹窗/主体内找最像自然语言描述的长段落
    for (const el of root.querySelectorAll('p, div')) {
      if (el.closest('[id^="castdeck-"]')) continue
      if (el.children.length > 4 || !isElementVisible(el)) continue
      const text = String(el.innerText || '').trim()
      if (text.length >= 60 && text.length <= 4000 && text.length > best.length) {
        best = text
      }
    }
    return best
  }

  function detectUniversalSourceMeta(scope) {
    const root = scope || document.body
    const tweetRe = /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([a-zA-Z0-9_]{1,30})\/status(?:es)?\/(\d{10,25})/i
    let detectedTweetUrl = ''
    let detectedHandle = ''
    for (const a of root.querySelectorAll('a[href]')) {
      if (a.closest('[id^="castdeck-"]')) continue
      const href = a.href || ''
      const m = href.match(tweetRe)
      if (m) {
        detectedHandle = m[1]
        detectedTweetUrl = `https://x.com/${m[1]}/status/${m[2]}`
        break
      }
    }

    const headingEl = root.querySelector('h1, h2')
    const rawHeading = headingEl && isElementVisible(headingEl) ? headingEl.innerText.trim() : ''
    const cleanDocTitle = (document.title || '').replace(/\s*[-|–—]\s*[^-|–—]+$/, '').trim()
    const title = (rawHeading || cleanDocTitle).slice(0, 80)

    const siteHost = location.hostname.replace(/^www\./i, '')
    return {
      postUrl: detectedTweetUrl || location.href,
      authorHandle: detectedHandle,
      authorName: detectedHandle ? `@${detectedHandle}` : siteHost,
      title,
    }
  }

  function startUniversalElementImagePicker(onPicked, onCancel) {
    const banner = document.createElement('div')
    banner.id = 'castdeck-picker-banner'
    Object.assign(banner.style, {
      position: 'fixed',
      top: '16px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      padding: '10px 18px',
      borderRadius: '999px',
      background: '#161513',
      color: '#faf8f4',
      fontSize: '13px',
      fontWeight: '600',
      boxShadow: '0 14px 36px rgba(0,0,0,0.35)',
      border: '1px solid rgba(196,47,22,0.7)',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      pointerEvents: 'none',
    })
    banner.textContent = '🎯 吸管模式：直接点击网页上任意图片加入候选（按 Esc 取消）'
    document.body.appendChild(banner)

    const highlight = document.createElement('div')
    highlight.id = 'castdeck-picker-highlight'
    Object.assign(highlight.style, {
      position: 'fixed',
      zIndex: '2147483646',
      border: '3px solid #c42f16',
      background: 'rgba(196,47,22,0.12)',
      borderRadius: '8px',
      pointerEvents: 'none',
      display: 'none',
    })
    document.body.appendChild(highlight)

    function resolveImageTarget(startEl) {
      let cur = startEl
      for (let depth = 0; depth < 6 && cur && cur instanceof Element; depth++) {
        if (cur.tagName === 'IMG') {
          const url = cur.currentSrc || cur.src || ''
          if (/^https?:\/\//i.test(url)) return { el: cur, url }
        }
        const nestedImg = depth === 0 ? cur.querySelector?.('img') : null
        if (nestedImg) {
          const url = nestedImg.currentSrc || nestedImg.src || ''
          if (/^https?:\/\//i.test(url)) return { el: nestedImg, url }
        }
        const bgUrl = extractCssBackgroundImageUrl(cur)
        if (bgUrl) return { el: cur, url: bgUrl }
        cur = cur.parentElement
      }
      return null
    }

    function cleanup() {
      banner.remove()
      highlight.remove()
      document.removeEventListener('mousemove', onMove, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }

    function onMove(e) {
      const hit = resolveImageTarget(e.target)
      if (!hit) {
        highlight.style.display = 'none'
        return
      }
      const r = hit.el.getBoundingClientRect()
      highlight.style.display = 'block'
      highlight.style.left = `${r.left}px`
      highlight.style.top = `${r.top}px`
      highlight.style.width = `${r.width}px`
      highlight.style.height = `${r.height}px`
    }

    function onClick(e) {
      const hit = resolveImageTarget(e.target)
      e.preventDefault()
      e.stopPropagation()
      cleanup()
      if (hit) {
        const rect = hit.el.getBoundingClientRect()
        onPicked({
          fetchUrl: hit.url,
          canonicalUrl: unwrapNextImageProxyUrl(hit.url),
          width: hit.el.naturalWidth || Math.round(rect.width) || undefined,
          height: hit.el.naturalHeight || Math.round(rect.height) || undefined,
          alt: (hit.el.getAttribute?.('alt') || '').trim(),
          inPrimaryScope: true,
          visibleInViewport: true,
          area: rect.width * rect.height,
        })
      } else {
        onCancel?.()
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault()
        cleanup()
        onCancel?.()
      }
    }

    document.addEventListener('mousemove', onMove, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKeyDown, true)
  }

  function openUniversalCollectorModal(presetState = null) {
    const existing = document.getElementById('castdeck-universal-modal')
    if (existing) existing.remove()

    const scope = getActiveUniversalScope()
    const scannedImages = scanUniversalPageImages(scope)
    const meta = detectUniversalSourceMeta(scope)
    const initialPrompt = presetState?.promptText ?? detectUniversalPromptText(scope)
    const initialTitle = presetState?.title ?? meta.title
    const initialPostUrl = presetState?.postUrl ?? meta.postUrl
    const initialAuthorName = presetState?.authorName ?? meta.authorName

    // 合并手动吸管点选的图片到最前面
    const images = []
    const seenKeys = new Set()
    for (const img of [...(presetState?.extraImages || []), ...scannedImages]) {
      const key = (img.canonicalUrl || img.fetchUrl).split('?')[0]
      if (!key || seenKeys.has(key)) continue
      seenKeys.add(key)
      images.push({ ...img, key })
    }

    // 角色映射：img.key -> 'result' | 'reference'（避免吸管新增去重时索引错位）
    const roleMap = new Map(presetState?.roleEntries || [])
    if (roleMap.size === 0 && images.length > 0) {
      roleMap.set(images[0].key, 'result')
    }

    const overlay = document.createElement('div')
    overlay.id = 'castdeck-universal-modal'
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483647',
      background: 'rgba(12,11,10,0.68)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    })

    const box = document.createElement('div')
    Object.assign(box.style, {
      width: '100%',
      maxWidth: '780px',
      maxHeight: '90vh',
      background: '#faf8f4',
      color: '#141311',
      borderRadius: '16px',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      boxShadow: '0 24px 64px rgba(0,0,0,0.42)',
    })

    // 顶栏
    const header = document.createElement('div')
    Object.assign(header.style, {
      padding: '14px 18px',
      borderBottom: '1px solid #e6e1d7',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '10px',
    })
    header.innerHTML = `
      <div>
        <div style="font-weight:700;font-size:15px;">CASTDECK 通用网页点选采集</div>
        <div style="font-size:12px;color:#52525b;margin-top:2px;">点 1 下选为「成品图」 · 再点 1 下标为「参考原图」 · 第 3 下取消（AI 自动清洗并转存 R2）</div>
      </div>
    `
    const headerTools = document.createElement('div')
    Object.assign(headerTools.style, { display: 'flex', alignItems: 'center', gap: '8px' })

    function makeSmallBtn(label, onClick, accent = false) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = label
      Object.assign(b.style, {
        padding: '6px 11px',
        borderRadius: '999px',
        border: accent ? '1px solid rgba(196,47,22,0.45)' : '1px solid #d4d0c8',
        background: accent ? 'rgba(196,47,22,0.08)' : '#fff',
        color: accent ? '#c42f16' : '#18181b',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      })
      b.onclick = onClick
      return b
    }

    const bodyScroll = document.createElement('div')
    Object.assign(bodyScroll.style, {
      padding: '14px 18px',
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: '14px',
      flex: '1',
    })

    // 图片网格
    const grid = document.createElement('div')
    Object.assign(grid.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(116px, 1fr))',
      gap: '10px',
    })

    const cardEls = new Map()

    if (images.length === 0) {
      const empty = document.createElement('div')
      empty.textContent = '未自动扫到高清大图，请点击右上角「🎯 吸管点选」直接点击网页图片，或直接填提示词纯文收录。'
      Object.assign(empty.style, {
        gridColumn: '1 / -1',
        padding: '14px',
        borderRadius: '10px',
        background: '#f2eee6',
        fontSize: '12px',
        color: '#52525b',
      })
      grid.appendChild(empty)
    }

    // 表单区
    const formWrap = document.createElement('div')
    Object.assign(formWrap.style, {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gap: '10px',
    })

    const promptHeader = document.createElement('div')
    Object.assign(promptHeader.style, {
      gridColumn: '1 / -1',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
    })
    const promptLabel = document.createElement('label')
    promptLabel.textContent = '提示词正文（留空也可提交，将作为无词参考图入库并仅建检索词）'
    Object.assign(promptLabel.style, { fontSize: '12px', fontWeight: '600', color: '#27272a' })

    const pasteBtn = makeSmallBtn('📋 粘贴剪贴板', async () => {
      try {
        const clip = await navigator.clipboard.readText()
        if (clip && clip.trim()) {
          promptArea.value = clip.trim()
          syncUi()
          showHud('已粘贴剪贴板提示词', 'ok')
        } else {
          showHud('剪贴板为空', 'warn')
        }
      } catch {
        showHud('浏览器拦截了剪贴板读取，请直接在下方文本框按 Ctrl+V 粘贴', 'warn')
      }
    })
    promptHeader.appendChild(promptLabel)
    promptHeader.appendChild(pasteBtn)

    const promptArea = document.createElement('textarea')
    promptArea.rows = 5
    promptArea.placeholder = '已自动探测页面提示词；也可以先点原站「Copy Prompt」，再点右上角「粘贴剪贴板」…'
    promptArea.value = initialPrompt
    Object.assign(promptArea.style, {
      gridColumn: '1 / -1',
      width: '100%',
      boxSizing: 'border-box',
      padding: '10px 12px',
      border: '1px solid #d4d0c8',
      borderRadius: '10px',
      background: '#fff',
      color: '#141311',
      fontSize: '12px',
      lineHeight: '1.5',
      resize: 'vertical',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    })

    function makeField(labelText, value, placeholder) {
      const wrap = document.createElement('div')
      const lbl = document.createElement('label')
      lbl.textContent = labelText
      Object.assign(lbl.style, {
        display: 'block',
        fontSize: '12px',
        fontWeight: '600',
        color: '#27272a',
        marginBottom: '4px',
      })
      const inp = document.createElement('input')
      inp.type = 'text'
      inp.value = value
      inp.placeholder = placeholder
      Object.assign(inp.style, {
        width: '100%',
        boxSizing: 'border-box',
        padding: '7px 10px',
        border: '1px solid #d4d0c8',
        borderRadius: '8px',
        background: '#fff',
        color: '#141311',
        fontSize: '12px',
      })
      wrap.appendChild(lbl)
      wrap.appendChild(inp)
      return { wrap, inp }
    }

    const titleField = makeField('作品标题（可选）', initialTitle, '留空由 AI 生成')
    const authorField = makeField('作者 / 来源名', initialAuthorName, '例如 @author 或站点名')
    const urlField = makeField('来源链接（含 X 原帖时自动按推文去重）', initialPostUrl, 'https://...')
    urlField.wrap.style.gridColumn = '1 / -1'

    formWrap.appendChild(promptHeader)
    formWrap.appendChild(promptArea)
    formWrap.appendChild(titleField.wrap)
    formWrap.appendChild(authorField.wrap)
    formWrap.appendChild(urlField.wrap)

    // 底栏
    const footer = document.createElement('div')
    Object.assign(footer.style, {
      padding: '12px 18px',
      borderTop: '1px solid #e6e1d7',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '10px',
      background: '#f4f0e8',
    })
    const statusHint = document.createElement('div')
    Object.assign(statusHint.style, { fontSize: '12px', color: '#52525b' })

    const footerActions = document.createElement('div')
    Object.assign(footerActions.style, { display: 'flex', gap: '8px' })
    const cancelBtn = makeSmallBtn('取消', () => overlay.remove())
    const submitBtn = document.createElement('button')
    submitBtn.type = 'button'
    Object.assign(submitBtn.style, {
      padding: '7px 16px',
      borderRadius: '999px',
      border: 'none',
      background: '#c42f16',
      color: '#fff',
      fontSize: '12px',
      fontWeight: '700',
      cursor: 'pointer',
    })

    function syncUi() {
      let resultCount = 0
      let refCount = 0
      for (const role of roleMap.values()) {
        if (role === 'result') resultCount += 1
        else if (role === 'reference') refCount += 1
      }
      statusHint.textContent =
        refCount > 0
          ? `已选成品图 ${resultCount} 张 · 参考原图 ${refCount} 张（将识别为转绘作品）`
          : `已选成品图 ${resultCount} 张（共扫描 ${images.length} 张候选图）`
      const canSubmit = resultCount > 0 || promptArea.value.trim().length >= 20
      submitBtn.textContent =
        resultCount > 0 ? `收录到 CASTDECK（${resultCount + refCount} 图）` : '纯提示词收录'
      submitBtn.disabled = !canSubmit
      submitBtn.style.opacity = canSubmit ? '1' : '0.45'
      submitBtn.style.cursor = canSubmit ? 'pointer' : 'not-allowed'

      for (const [key, refs] of cardEls.entries()) {
        const role = roleMap.get(key) || ''
        if (role === 'result') {
          refs.card.style.borderColor = '#c42f16'
          refs.card.style.boxShadow = '0 0 0 2px rgba(196,47,22,0.22)'
          refs.badge.textContent = '✓ 成品'
          refs.badge.style.background = '#c42f16'
        } else if (role === 'reference') {
          refs.card.style.borderColor = '#19857b'
          refs.card.style.boxShadow = '0 0 0 2px rgba(25,133,123,0.22)'
          refs.badge.textContent = 'REF 原图'
          refs.badge.style.background = '#19857b'
        } else {
          refs.card.style.borderColor = '#ddd7cc'
          refs.card.style.boxShadow = 'none'
          refs.badge.textContent = ''
          refs.badge.style.background = 'rgba(20,19,17,0.45)'
        }
      }
    }

    images.forEach((img, idx) => {
      const card = document.createElement('button')
      card.type = 'button'
      Object.assign(card.style, {
        position: 'relative',
        padding: '0',
        border: '2px solid #ddd7cc',
        borderRadius: '10px',
        overflow: 'hidden',
        background: '#e7e3da',
        aspectRatio: '4 / 5',
        cursor: 'pointer',
      })
      const pic = document.createElement('img')
      pic.src = img.fetchUrl
      pic.loading = 'lazy'
      Object.assign(pic.style, {
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
      })
      const dimBadge = document.createElement('span')
      dimBadge.textContent = img.width && img.height ? `${img.width}×${img.height}` : `#${idx + 1}`
      Object.assign(dimBadge.style, {
        position: 'absolute',
        left: '6px',
        bottom: '6px',
        padding: '2px 6px',
        borderRadius: '6px',
        background: 'rgba(15,14,12,0.72)',
        color: '#fff',
        fontSize: '10px',
        fontWeight: '600',
      })
      const badge = document.createElement('span')
      Object.assign(badge.style, {
        position: 'absolute',
        right: '6px',
        top: '6px',
        minWidth: '20px',
        height: '20px',
        padding: '0 6px',
        borderRadius: '999px',
        color: '#fff',
        fontSize: '11px',
        fontWeight: '700',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      })
      card.onclick = () => {
        const cur = roleMap.get(img.key) || ''
        if (!cur) roleMap.set(img.key, 'result')
        else if (cur === 'result') roleMap.set(img.key, 'reference')
        else roleMap.delete(img.key)
        syncUi()
      }
      card.appendChild(pic)
      card.appendChild(dimBadge)
      card.appendChild(badge)
      grid.appendChild(card)
      cardEls.set(img.key, { card, badge })
    })

    promptArea.oninput = syncUi

    headerTools.appendChild(
      makeSmallBtn(
        '🎯 吸管点选图片',
        () => {
          const snapshot = {
            promptText: promptArea.value,
            title: titleField.inp.value,
            postUrl: urlField.inp.value,
            authorName: authorField.inp.value,
            extraImages: [...(presetState?.extraImages || [])],
            roleEntries: Array.from(roleMap.entries()),
          }
          overlay.remove()
          startUniversalElementImagePicker(
            (pickedImg) => {
              const pickedKey = (pickedImg.canonicalUrl || pickedImg.fetchUrl).split('?')[0]
              snapshot.extraImages.unshift(pickedImg)
              snapshot.roleEntries.push([pickedKey, 'result'])
              openUniversalCollectorModal(snapshot)
            },
            () => openUniversalCollectorModal(snapshot)
          )
        },
        true
      )
    )
    headerTools.appendChild(
      makeSmallBtn('×', () => overlay.remove())
    )
    header.appendChild(headerTools)

    submitBtn.onclick = async () => {
      const imgByKey = new Map(images.map((im) => [im.key, im]))
      const selectedEntries = Array.from(roleMap.entries())
        .map(([key, role]) => ({ img: imgByKey.get(key), role }))
        .filter((x) => Boolean(x.img))
      const promptText = promptArea.value.trim()
      if (selectedEntries.length === 0 && promptText.length < 20) return

      submitBtn.disabled = true
      submitBtn.textContent = '上传并 AI 解析中…'
      showHud(`正在浏览器内读取 ${selectedEntries.length} 张图片并交由 CASTDECK AI 解析…`, 'info', true)

      try {
        const encodedImages = []
        for (let i = 0; i < selectedEntries.length; i++) {
          const { img, role } = selectedEntries[i]
          const roleAlt =
            role === 'reference'
              ? '参考原图 / Source Reference Image (Before)'
              : '成品图 / Final Generated Artwork Result (After)'
          const mergedAlt = [roleAlt, img.alt].filter(Boolean).join(' · ').slice(0, 380)
          let base64 = ''
          try {
            base64 = await fetchImageAsBase64InBrowser(img.fetchUrl)
          } catch {
            base64 = ''
          }
          encodedImages.push({
            base64: base64 || undefined,
            url: base64 ? undefined : img.canonicalUrl || img.fetchUrl,
            width: img.width,
            height: img.height,
            alt: mergedAlt,
          })
        }

        const postUrl = urlField.inp.value.trim() || location.href
        const tweetMatch = postUrl.match(
          /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([a-zA-Z0-9_]{1,30})\/status(?:es)?\/(\d{10,25})/i
        )
        const siteSlug = location.hostname.replace(/^www\./i, '').replace(/[^a-zA-Z0-9.-]/g, '').toLowerCase()
        const firstImgKey = selectedEntries[0]?.img?.canonicalUrl || postUrl
        const externalId = tweetMatch
          ? `x:${tweetMatch[2]}`
          : `web:${siteSlug}:${fnv1aHex(`${postUrl}|${firstImgKey}`)}`

        const cfg = getConfig()
        const res = await apiPostJson('/api/gallery/ingest-raw', {
          platform: tweetMatch ? 'x' : 'editorial',
          postUrl,
          externalId,
          authorHandle: tweetMatch ? tweetMatch[1] : undefined,
          authorName: authorField.inp.value.trim() || (tweetMatch ? `@${tweetMatch[1]}` : siteSlug),
          title: titleField.inp.value.trim() || undefined,
          mainText: promptText,
          images: encodedImages,
          autoPublish: cfg.autoPublish,
        })

        overlay.remove()
        if (res.status === 'skipped_duplicate') {
          showHud('该作品已在 CASTDECK 画廊中（已自动去重跳过）', 'warn')
        } else if (res.status === 'skipped_non_art') {
          showHud(`AI 判定跳过：${res.skipReason || '非可用作品'}`, 'warn')
        } else {
          showHud(`✅ 已收录 ${res.created || 1} 条作品到 CASTDECK！`, 'ok')
        }
      } catch (err) {
        submitBtn.disabled = false
        syncUi()
        showHud(`❌ 收录失败：${err.message}`, 'err')
      }
    }

    footerActions.appendChild(cancelBtn)
    footerActions.appendChild(submitBtn)
    footer.appendChild(statusHint)
    footer.appendChild(footerActions)

    bodyScroll.appendChild(grid)
    bodyScroll.appendChild(formWrap)
    box.appendChild(header)
    box.appendChild(bodyScroll)
    box.appendChild(footer)
    overlay.appendChild(box)
    overlay.onclick = (e) => {
      if (e.target === overlay) overlay.remove()
    }
    document.body.appendChild(overlay)
    syncUi()
  }

  GM_registerMenuCommand('✨ 采集当前网页作品 (Alt+C)', () => openUniversalCollectorModal())

  // ---------------------------------------------------------------------------
  // 启动观察器
  // ---------------------------------------------------------------------------
  const isX = /(^|\.)(x|twitter)\.com$/i.test(location.hostname)
  const isLinuxDo = /(^|\.)linux\.do$/i.test(location.hostname)

  if (isX) {
    ensureFloatingDock([])
    injectXButtons()
    const obs = new MutationObserver(() => injectXButtons())
    obs.observe(document.body, { childList: true, subtree: true })
  } else if (isLinuxDo) {
    ensureFloatingDock([
      {
        label: '📥 扫描楼主新楼层',
        onClick: (b) => void handleScanLinuxDoOpFloors(b),
      },
    ])
    injectLinuxDoButtons()
    const obs = new MutationObserver(() => injectLinuxDoButtons())
    obs.observe(document.body, { childList: true, subtree: true })
  } else {
    ensureFloatingDock([
      {
        label: '✨ 采集当前作品',
        onClick: () => openUniversalCollectorModal(),
      },
    ])
    document.addEventListener('keydown', (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
        if (document.getElementById('castdeck-universal-modal')) return
        e.preventDefault()
        openUniversalCollectorModal()
      }
    })
  }
})()
