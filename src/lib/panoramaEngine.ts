import type { StudioAspectRatio } from '../../shared/studio'

export interface PanoramaCameraState {
  /** 水平方位角（弧度），0 为全景中心正前方，正值向右转 */
  yaw: number
  /** 俯仰角（弧度），正值仰拍，负值俯拍 */
  pitch: number
  /** 35mm 等效焦距（毫米），范围 18 ~ 90 */
  focalMm: number
}

export interface PanoramaFrameRect {
  left: number
  top: number
  width: number
  height: number
  scaleY: number
}

export interface PanoramaShotCapture {
  blob: Blob
  dataUrl: string
  width: number
  height: number
}

export const PANORAMA_MIN_FOCAL_MM = 18
export const PANORAMA_MAX_FOCAL_MM = 90
export const PANORAMA_MAX_PITCH_RAD = (80 * Math.PI) / 180
/** 35mm 全画幅对角线长度（36mm × 24mm） */
const FULL_FRAME_DIAGONAL_MM = Math.hypot(36, 24)

export const PANORAMA_FOCAL_PRESETS: ReadonlyArray<{ mm: number; label: string }> = [
  { mm: 24, label: '24mm 广角' },
  { mm: 35, label: '35mm 人文' },
  { mm: 50, label: '50mm 标准' },
  { mm: 85, label: '85mm 特写' },
]

export const PANORAMA_SHOT_RATIOS: ReadonlyArray<{
  id: StudioAspectRatio
  label: string
  ratio: number
  captureSize: [number, number]
}> = [
  { id: '16:9', label: '16:9', ratio: 16 / 9, captureSize: [1920, 1080] },
  { id: '4:3', label: '4:3', ratio: 4 / 3, captureSize: [1920, 1440] },
  { id: '1:1', label: '1:1', ratio: 1, captureSize: [1600, 1600] },
  { id: '3:4', label: '3:4', ratio: 3 / 4, captureSize: [1440, 1920] },
  { id: '9:16', label: '9:16', ratio: 9 / 16, captureSize: [1080, 1920] },
]

export function getShotRatioMeta(ratioId: StudioAspectRatio) {
  return PANORAMA_SHOT_RATIOS.find((item) => item.id === ratioId) ?? PANORAMA_SHOT_RATIOS[0]!
}

export function clampFocalMm(mm: number): number {
  if (!Number.isFinite(mm)) return 35
  return Math.min(PANORAMA_MAX_FOCAL_MM, Math.max(PANORAMA_MIN_FOCAL_MM, mm))
}

export function clampPitchRad(pitch: number): number {
  if (!Number.isFinite(pitch)) return 0
  return Math.min(PANORAMA_MAX_PITCH_RAD, Math.max(-PANORAMA_MAX_PITCH_RAD, pitch))
}

export function normalizeYawRad(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0
  const twoPi = Math.PI * 2
  return ((((yaw + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI
}

export function yawRadToCompassDeg(yaw: number): number {
  const deg = Math.round(((yaw * 180) / Math.PI) % 360)
  return ((deg % 360) + 360) % 360
}

export function pitchRadToDeg(pitch: number): number {
  return Math.round((pitch * 180) / Math.PI)
}

/**
 * 基于 35mm 全画幅对角线计算指定画幅比例下的垂直半视场正切值，
 * 保证横幅与竖幅同一焦段拥有一致的视觉透视感。
 */
export function computeShotTanHalfV(focalMm: number, shotAspect: number): number {
  const safeFocal = clampFocalMm(focalMm)
  const safeAspect = Math.max(0.25, Math.min(4, shotAspect))
  const tanHalfDiag = (FULL_FRAME_DIAGONAL_MM * 0.5) / safeFocal
  return tanHalfDiag / Math.sqrt(1 + safeAspect * safeAspect)
}

/**
 * 在取景器画布内计算目标裁切框的精确像素矩形，并返回画布相对裁切框的高度缩放比 scaleY。
 * 用 canvasTanHalfV = shotTanHalfV * scaleY 渲染取景器，可确保亮线框内画面与导出机位 1:1 像素一致。
 */
export function computeViewfinderFrameRect(
  canvasWidth: number,
  canvasHeight: number,
  shotAspect: number,
  paddingRatio = 0.88
): PanoramaFrameRect {
  const w = Math.max(1, canvasWidth)
  const h = Math.max(1, canvasHeight)
  const availW = w * paddingRatio
  const availH = h * paddingRatio
  let frameW: number
  let frameH: number
  if (availW / availH > shotAspect) {
    frameH = availH
    frameW = frameH * shotAspect
  } else {
    frameW = availW
    frameH = frameW / shotAspect
  }
  return {
    left: (w - frameW) * 0.5,
    top: (h - frameH) * 0.5,
    width: frameW,
    height: frameH,
    scaleY: h / Math.max(1, frameH),
  }
}

/**
 * 纯函数球面射线投影（与片元着色器数学公式 1:1 一致，供测试校验）。
 */
export function projectRectilinearRayToEquirectUv(
  ndcX: number,
  ndcY: number,
  aspect: number,
  tanHalfV: number,
  yaw: number,
  pitch: number
): { u: number; v: number } {
  const rx = ndcX * aspect * tanHalfV
  const ry = ndcY * tanHalfV
  const rz = 1
  const invLen = 1 / Math.hypot(rx, ry, rz)
  const x0 = rx * invLen
  const y0 = ry * invLen
  const z0 = rz * invLen

  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const x1 = x0
  const y1 = y0 * cp + z0 * sp
  const z1 = -y0 * sp + z0 * cp

  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const x2 = x1 * cy + z1 * sy
  const y2 = y1
  const z2 = -x1 * sy + z1 * cy

  const rawU = Math.atan2(x2, z2) / (Math.PI * 2) + 0.5
  const u = ((rawU % 1) + 1) % 1
  const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, y2))) / Math.PI
  return { u, v }
}

const VERTEX_SHADER_SRC = `
attribute vec2 a_pos;
varying vec2 v_ndc;
void main() {
  v_ndc = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

const FRAGMENT_SHADER_SRC = `
precision highp float;
varying vec2 v_ndc;
uniform sampler2D u_tex;
uniform float u_aspect;
uniform float u_tanHalfV;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_seamBlend;
uniform vec2 u_invResolution;
uniform int u_supersample;

const float PI = 3.14159265358979323846;
const float TWO_PI = 6.28318530717958647692;

vec4 samplePanorama(float u, float v) {
  float vc = clamp(v, 0.0005, 0.9995);
  if (u_seamBlend < 0.5) {
    return texture2D(u_tex, vec2(fract(u), vc));
  }
  // 无缝羽化：将 0°/360° 两侧约 2.4% 边缘做平滑交叉叠化，消除 AI 全景首尾接缝
  float s = 0.024;
  float uOut = fract(u);
  float u1 = uOut * (1.0 - s) + 0.5 * s;
  float halfSpan = (0.5 * s) / (1.0 - s);
  float distToSeam = min(uOut, 1.0 - uOut);
  if (distToSeam >= halfSpan) {
    return texture2D(u_tex, vec2(u1, vc));
  }
  float alpha = 0.5 * (1.0 - smoothstep(0.0, halfSpan, distToSeam));
  float u2 = uOut < 0.5 ? (u1 + (1.0 - s)) : (u1 - (1.0 - s));
  vec4 c1 = texture2D(u_tex, vec2(clamp(u1, 0.0, 1.0), vc));
  vec4 c2 = texture2D(u_tex, vec2(clamp(u2, 0.0, 1.0), vc));
  return mix(c1, c2, alpha);
}

vec4 traceRay(vec2 ndc) {
  vec3 r = normalize(vec3(ndc.x * u_aspect * u_tanHalfV, ndc.y * u_tanHalfV, 1.0));
  float cp = cos(u_pitch);
  float sp = sin(u_pitch);
  vec3 rPitch = vec3(
    r.x,
    r.y * cp + r.z * sp,
    -r.y * sp + r.z * cp
  );
  float cy = cos(u_yaw);
  float sy = sin(u_yaw);
  vec3 dir = vec3(
    rPitch.x * cy + rPitch.z * sy,
    rPitch.y,
    -rPitch.x * sy + rPitch.z * cy
  );
  float u = atan(dir.x, dir.z) / TWO_PI + 0.5;
  float v = 0.5 - asin(clamp(dir.y, -1.0, 1.0)) / PI;
  return samplePanorama(u, v);
}

void main() {
  if (u_supersample == 0) {
    gl_FragColor = traceRay(v_ndc);
    return;
  }
  // 导出机位时启用 2x2 旋转网格超采样，抑制建筑线条锯齿
  vec2 px = u_invResolution * 2.0;
  vec4 acc = vec4(0.0);
  acc += traceRay(v_ndc + vec2(-0.375, -0.125) * px);
  acc += traceRay(v_ndc + vec2( 0.125, -0.375) * px);
  acc += traceRay(v_ndc + vec2( 0.375,  0.125) * px);
  acc += traceRay(v_ndc + vec2(-0.125,  0.375) * px);
  gl_FragColor = acc * 0.25;
}
`

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('无法创建 WebGL 着色器')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || '着色器编译失败'
    gl.deleteShader(shader)
    throw new Error(log)
  }
  return shader
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC)
  const program = gl.createProgram()
  if (!program) throw new Error('无法创建 WebGL 程序')
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'WebGL 程序链接失败'
    gl.deleteProgram(program)
    throw new Error(log)
  }
  return program
}

function prepareTextureSource(
  img: TexImageSource & { naturalWidth?: number; naturalHeight?: number; width: number; height: number },
  maxTexSize: number
): TexImageSource {
  const srcW = img.naturalWidth || img.width
  const srcH = img.naturalHeight || img.height
  const limit = Math.min(Math.max(2048, maxTexSize), 8192)
  if (srcW <= limit && srcH <= limit) {
    return img
  }
  const scale = Math.min(limit / srcW, limit / srcH)
  const w = Math.max(2, Math.round(srcW * scale))
  const h = Math.max(2, Math.round(srcH * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return img
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h)
  return canvas
}

export class PanoramaWebGLRenderer {
  private gl: WebGLRenderingContext
  private program: WebGLProgram
  private buffer: WebGLBuffer
  private texture: WebGLTexture | null = null
  private hasTexture = false
  private uniforms: {
    tex: WebGLUniformLocation | null
    aspect: WebGLUniformLocation | null
    tanHalfV: WebGLUniformLocation | null
    yaw: WebGLUniformLocation | null
    pitch: WebGLUniformLocation | null
    seamBlend: WebGLUniformLocation | null
    invResolution: WebGLUniformLocation | null
    supersample: WebGLUniformLocation | null
  }

  constructor(canvas: HTMLCanvasElement, preserveDrawingBuffer = false) {
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer,
    })
    if (!gl) {
      throw new Error('当前浏览器暂不支持 WebGL 全景取景器')
    }
    this.gl = gl
    this.program = createProgram(gl)
    const buffer = gl.createBuffer()
    if (!buffer) throw new Error('无法分配 WebGL 顶点缓冲')
    this.buffer = buffer

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    )

    const posLoc = gl.getAttribLocation(this.program, 'a_pos')
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

    this.uniforms = {
      tex: gl.getUniformLocation(this.program, 'u_tex'),
      aspect: gl.getUniformLocation(this.program, 'u_aspect'),
      tanHalfV: gl.getUniformLocation(this.program, 'u_tanHalfV'),
      yaw: gl.getUniformLocation(this.program, 'u_yaw'),
      pitch: gl.getUniformLocation(this.program, 'u_pitch'),
      seamBlend: gl.getUniformLocation(this.program, 'u_seamBlend'),
      invResolution: gl.getUniformLocation(this.program, 'u_invResolution'),
      supersample: gl.getUniformLocation(this.program, 'u_supersample'),
    }
  }

  setImage(
    img: HTMLImageElement | HTMLCanvasElement
  ): void {
    const { gl } = this
    const maxTexSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096
    const source = prepareTextureSource(img, maxTexSize)

    if (!this.texture) {
      this.texture = gl.createTexture()
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    this.hasTexture = true
  }

  render(params: {
    width: number
    height: number
    tanHalfV: number
    yaw: number
    pitch: number
    seamBlend: boolean
    supersample?: boolean
  }): void {
    if (!this.hasTexture || !this.texture) return
    const { gl } = this
    const w = Math.max(2, Math.round(params.width))
    const h = Math.max(2, Math.round(params.height))
    if (gl.canvas.width !== w || gl.canvas.height !== h) {
      gl.canvas.width = w
      gl.canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.uniform1i(this.uniforms.tex, 0)
    gl.uniform1f(this.uniforms.aspect, w / h)
    gl.uniform1f(this.uniforms.tanHalfV, params.tanHalfV)
    gl.uniform1f(this.uniforms.yaw, params.yaw)
    gl.uniform1f(this.uniforms.pitch, params.pitch)
    gl.uniform1f(this.uniforms.seamBlend, params.seamBlend ? 1 : 0)
    gl.uniform2f(this.uniforms.invResolution, 1 / w, 1 / h)
    gl.uniform1i(this.uniforms.supersample, params.supersample ? 1 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  flush(): void {
    this.gl.finish()
  }

  dispose(releaseContext = false): void {
    const { gl } = this
    if (this.texture) {
      gl.deleteTexture(this.texture)
      this.texture = null
    }
    gl.deleteBuffer(this.buffer)
    gl.deleteProgram(this.program)
    this.hasTexture = false
    if (releaseContext) {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}

/**
 * 以 2×2 超采样无畸变透视投影截取当前机位高清 PNG。
 * 渲染后显式 flush 并立即释放离屏 WebGL 上下文，避免连续拍多张时触发浏览器上下文上限。
 */
export async function capturePanoramaShot(
  source: HTMLImageElement | HTMLCanvasElement,
  camera: PanoramaCameraState,
  ratioId: StudioAspectRatio,
  seamBlend: boolean
): Promise<PanoramaShotCapture> {
  const ratioMeta = getShotRatioMeta(ratioId)
  const [outW, outH] = ratioMeta.captureSize
  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH

  const renderer = new PanoramaWebGLRenderer(canvas, true)
  try {
    renderer.setImage(source)
    renderer.render({
      width: outW,
      height: outH,
      tanHalfV: computeShotTanHalfV(camera.focalMm, outW / outH),
      yaw: camera.yaw,
      pitch: camera.pitch,
      seamBlend,
      supersample: true,
    })
    renderer.flush()
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9)
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b)
          else reject(new Error('导出机位图片失败'))
        },
        'image/png'
      )
    })
    return { blob, dataUrl, width: outW, height: outH }
  } finally {
    renderer.dispose(true)
  }
}

export interface LoadedPanoramaBitmap {
  surface: HTMLCanvasElement
  naturalWidth: number
  naturalHeight: number
}

/**
 * 加载可供 WebGL 反复采样的稳定内存画布（含同源 Cookie 与跨域 CORS 回退），
 * 避免临时 blob URL 释放后二次 WebGL 上传失效。
 */
export async function loadPanoramaBitmap(url: string): Promise<LoadedPanoramaBitmap> {
  const loadImg = (src: string, crossOrigin?: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      if (crossOrigin) img.crossOrigin = crossOrigin
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) resolve(img)
        else reject(new Error('全景图片尺寸异常'))
      }
      img.onerror = () => reject(new Error('全景图片加载失败'))
      img.src = src
    })

  const rasterizeToCanvas = (img: HTMLImageElement): LoadedPanoramaBitmap => {
    const naturalWidth = img.naturalWidth
    const naturalHeight = img.naturalHeight
    const maxEdge = 8192
    const scale = Math.min(1, maxEdge / Math.max(naturalWidth, naturalHeight))
    const w = Math.max(2, Math.round(naturalWidth * scale))
    const h = Math.max(2, Math.round(naturalHeight * scale))
    const surface = document.createElement('canvas')
    surface.width = w
    surface.height = h
    const ctx = surface.getContext('2d')
    if (!ctx) throw new Error('浏览器画布不可用')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, w, h)
    return { surface, naturalWidth, naturalHeight }
  }

  if (url.startsWith('/')) {
    const res = await fetch(url, { credentials: 'include' })
    if (!res.ok) throw new Error(`读取全景图失败（HTTP ${res.status}）`)
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    try {
      const img = await loadImg(objectUrl)
      return rasterizeToCanvas(img)
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
  }

  const img = await loadImg(
    url,
    url.startsWith('blob:') || url.startsWith('data:') ? undefined : 'anonymous'
  )
  return rasterizeToCanvas(img)
}

/**
 * 生成轻量级 2048×1024（精确 2:1）中性灰画布模板，
 * 配合留空 aspectRatio 让模型稳定输出标准 2:1 等距柱状全景图。
 */
export async function createPanoramaTemplateBlob(): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器画布不可用')
  ctx.fillStyle = '#808080'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b)
        else reject(new Error('生成 2:1 全景画布模板失败'))
      },
      'image/jpeg',
      0.75
    )
  })
}
