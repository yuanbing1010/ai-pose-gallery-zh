const STUDIO_MUTE_KEY = 'pose_atlas_studio_muted_v1'

let cachedMuted: boolean | null = null

export function getStudioMuted(): boolean {
  if (cachedMuted !== null) return cachedMuted
  try {
    cachedMuted = localStorage.getItem(STUDIO_MUTE_KEY) === '1'
  } catch {
    cachedMuted = false
  }
  return cachedMuted
}

export function setStudioMuted(muted: boolean): void {
  cachedMuted = muted
  try {
    localStorage.setItem(STUDIO_MUTE_KEY, muted ? '1' : '0')
  } catch {
    // ignore storage errors
  }
}
