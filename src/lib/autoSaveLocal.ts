import { idbGet, idbWrite } from '@/lib/idbStorage'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import type { GenerationHistoryItem } from '@/types/gallery'

const PREF_KEY = 'castdeck_auto_save_pref_v1'
const HANDLE_IDB_KEY = 'castdeck_auto_save_dir_handle_v1'

interface DirectoryHandleWithPerm extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
}

interface WindowWithDirPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string
    mode?: 'read' | 'readwrite'
    startIn?: 'desktop' | 'documents' | 'downloads' | 'pictures'
  }) => Promise<DirectoryHandleWithPerm>
}

export interface AutoSaveState {
  supported: boolean
  enabled: boolean
  directoryName: string | null
  permission: 'granted' | 'prompt' | 'denied' | 'none'
}

interface PersistedPref {
  enabled: boolean
  directoryName: string | null
}

const savedJobIds = new Set<string>()
let permissionWarnedInSession = false
const listeners = new Set<() => void>()

function emitChange() {
  for (const fn of listeners) fn()
}

export function subscribeAutoSaveChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function isAutoSaveSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDirPicker).showDirectoryPicker === 'function'
  )
}

function readPref(): PersistedPref {
  try {
    const raw = localStorage.getItem(PREF_KEY)
    if (!raw) return { enabled: false, directoryName: null }
    const parsed = JSON.parse(raw) as Partial<PersistedPref>
    return {
      enabled: parsed.enabled === true,
      directoryName: typeof parsed.directoryName === 'string' && parsed.directoryName ? parsed.directoryName : null,
    }
  } catch {
    return { enabled: false, directoryName: null }
  }
}

function writePref(pref: PersistedPref) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(pref))
  } catch {
    // ignore storage quota errors
  }
  emitChange()
}

export async function getAutoSaveState(): Promise<AutoSaveState> {
  const supported = isAutoSaveSupported()
  const pref = readPref()
  if (!supported) {
    return { supported: false, enabled: false, directoryName: null, permission: 'none' }
  }
  const handle = await idbGet<DirectoryHandleWithPerm>(HANDLE_IDB_KEY)
  if (!handle) {
    return {
      supported: true,
      enabled: false,
      directoryName: null,
      permission: 'none',
    }
  }
  let permission: AutoSaveState['permission'] = 'prompt'
  try {
    if (typeof handle.queryPermission === 'function') {
      const state = await handle.queryPermission({ mode: 'readwrite' })
      permission = state
    } else {
      permission = 'granted'
    }
  } catch {
    permission = 'prompt'
  }
  return {
    supported: true,
    enabled: pref.enabled,
    directoryName: handle.name || pref.directoryName,
    permission,
  }
}

export async function pickAutoSaveDirectory(): Promise<AutoSaveState | null> {
  if (!isAutoSaveSupported()) {
    toast.error('当前浏览器不支持本地文件夹自动保存，请使用桌面版 Chrome 或 Edge')
    return null
  }
  try {
    const picker = (window as WindowWithDirPicker).showDirectoryPicker!
    const handle = await picker({
      id: 'castdeck-exports',
      mode: 'readwrite',
      startIn: 'pictures',
    })
    if (typeof handle.requestPermission === 'function') {
      const perm = await handle.requestPermission({ mode: 'readwrite' })
      if (perm !== 'granted') {
        toast.error('未获得文件夹写入权限')
        return await getAutoSaveState()
      }
    }
    await idbWrite(HANDLE_IDB_KEY, handle)
    permissionWarnedInSession = false
    writePref({ enabled: true, directoryName: handle.name })
    toast.success(`已绑定本地文件夹「${handle.name}」，出图后将自动保存`)
    return await getAutoSaveState()
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null
    }
    toast.error(err instanceof Error ? err.message : '选择文件夹失败')
    return null
  }
}

export async function reauthorizeAutoSaveDirectory(): Promise<AutoSaveState> {
  const handle = await idbGet<DirectoryHandleWithPerm>(HANDLE_IDB_KEY)
  if (!handle) {
    return (await pickAutoSaveDirectory()) ?? (await getAutoSaveState())
  }
  try {
    if (typeof handle.requestPermission === 'function') {
      const perm = await handle.requestPermission({ mode: 'readwrite' })
      if (perm === 'granted') {
        permissionWarnedInSession = false
        writePref({ enabled: true, directoryName: handle.name })
        toast.success(`已重新授权文件夹「${handle.name}」`)
      } else {
        toast.error('未授予写入权限')
      }
    }
  } catch {
    toast.error('重新授权失败，请重新选择文件夹')
  }
  return await getAutoSaveState()
}

export async function setAutoSaveEnabled(enabled: boolean): Promise<AutoSaveState> {
  const pref = readPref()
  if (enabled) {
    const handle = await idbGet<DirectoryHandleWithPerm>(HANDLE_IDB_KEY)
    if (!handle) {
      const picked = await pickAutoSaveDirectory()
      return picked ?? (await getAutoSaveState())
    }
    if (typeof handle.queryPermission === 'function') {
      const perm = await handle.queryPermission({ mode: 'readwrite' })
      if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
        const req = await handle.requestPermission({ mode: 'readwrite' })
        if (req !== 'granted') {
          toast.error('需要文件夹写入权限才能开启自动保存')
          return await getAutoSaveState()
        }
      }
    }
    permissionWarnedInSession = false
    writePref({ enabled: true, directoryName: handle.name || pref.directoryName })
    return await getAutoSaveState()
  }
  writePref({ enabled: false, directoryName: pref.directoryName })
  return await getAutoSaveState()
}

export async function clearAutoSaveDirectory(): Promise<AutoSaveState> {
  await idbWrite(HANDLE_IDB_KEY, null)
  writePref({ enabled: false, directoryName: null })
  toast.info('已解除本地自动保存文件夹绑定')
  return await getAutoSaveState()
}

function guessExtensionFromMime(mime: string | null): string {
  if (!mime) return 'png'
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
  return 'png'
}

export async function tryAutoSaveJobImage(job: GenerationHistoryItem): Promise<boolean> {
  if (!job?.id || job.status !== 'succeeded' || !job.imageUrl) return false
  if (savedJobIds.has(job.id)) return false
  if (!isAutoSaveSupported()) return false

  const pref = readPref()
  if (!pref.enabled) return false

  const handle = await idbGet<DirectoryHandleWithPerm>(HANDLE_IDB_KEY)
  if (!handle) return false

  try {
    if (typeof handle.queryPermission === 'function') {
      const perm = await handle.queryPermission({ mode: 'readwrite' })
      if (perm !== 'granted') {
        if (!permissionWarnedInSession) {
          permissionWarnedInSession = true
          toast.info('本地自动保存权限已过期，请在「个人账户」重新授权文件夹')
        }
        return false
      }
    }

    savedJobIds.add(job.id)
    const res = await fetch(job.imageUrl, { credentials: 'include' })
    if (!res.ok) {
      savedJobIds.delete(job.id)
      return false
    }
    const blob = await res.blob()
    const ext = guessExtensionFromMime(blob.type || res.headers.get('content-type'))
    const baseName = downloadFileName(job.recipeSummary || 'castdeck', job.imageUrl, ext).replace(
      /\.[^.]+$/,
      ''
    )
    const shortId = job.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6)
    const fileName = `${baseName}-${shortId}.${ext}`

    const fileHandle = await handle.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(blob)
    await writable.close()
    toast.success(`已自动保存到本地「${handle.name}/${fileName}」`)
    return true
  } catch {
    savedJobIds.delete(job.id)
    return false
  }
}
