export interface ZipEntryInput {
  name: string
  data: Uint8Array
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * 零依赖标准 PKZIP (STORE, UTF-8 文件名) 打包器，用于前端将 9 张表情包 PNG 打包下载。
 */
export function buildZipBytes(entries: ReadonlyArray<ZipEntryInput>): Uint8Array {
  const encoder = new TextEncoder()
  const prepared = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name)
    return {
      nameBytes,
      data: entry.data,
      crc: crc32(entry.data),
      offset: 0,
    }
  })

  let offset = 0
  for (const item of prepared) {
    item.offset = offset
    offset += 30 + item.nameBytes.length + item.data.length
  }

  const centralStart = offset
  let centralSize = 0
  for (const item of prepared) {
    centralSize += 46 + item.nameBytes.length
  }

  const totalSize = centralStart + centralSize + 22
  const out = new Uint8Array(totalSize)
  const view = new DataView(out.buffer)

  const now = new Date()
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f)
  const dosDate =
    ((Math.max(0, now.getFullYear() - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f)

  // 1. Local file headers + raw PNG data
  let pos = 0
  for (const item of prepared) {
    view.setUint32(pos, 0x04034b50, true) // signature
    view.setUint16(pos + 4, 20, true) // version needed (2.0)
    view.setUint16(pos + 6, 0x0800, true) // UTF-8 filename flag
    view.setUint16(pos + 8, 0, true) // compression = STORE
    view.setUint16(pos + 10, dosTime, true) // mod time
    view.setUint16(pos + 12, dosDate, true) // mod date
    view.setUint32(pos + 14, item.crc, true)
    view.setUint32(pos + 18, item.data.length, true)
    view.setUint32(pos + 22, item.data.length, true)
    view.setUint16(pos + 26, item.nameBytes.length, true)
    view.setUint16(pos + 28, 0, true) // extra len
    out.set(item.nameBytes, pos + 30)
    out.set(item.data, pos + 30 + item.nameBytes.length)
    pos += 30 + item.nameBytes.length + item.data.length
  }

  // 2. Central directory headers
  for (const item of prepared) {
    view.setUint32(pos, 0x02014b50, true)
    view.setUint16(pos + 4, 20, true) // version made by
    view.setUint16(pos + 6, 20, true) // version needed
    view.setUint16(pos + 8, 0x0800, true) // UTF-8 flag
    view.setUint16(pos + 10, 0, true) // STORE
    view.setUint16(pos + 12, dosTime, true)
    view.setUint16(pos + 14, dosDate, true)
    view.setUint32(pos + 16, item.crc, true)
    view.setUint32(pos + 20, item.data.length, true)
    view.setUint32(pos + 24, item.data.length, true)
    view.setUint16(pos + 28, item.nameBytes.length, true)
    view.setUint16(pos + 30, 0, true) // extra
    view.setUint16(pos + 32, 0, true) // comment
    view.setUint16(pos + 34, 0, true) // disk start
    view.setUint16(pos + 36, 0, true) // internal attrs
    view.setUint32(pos + 38, 0, true) // external attrs
    view.setUint32(pos + 42, item.offset, true)
    out.set(item.nameBytes, pos + 46)
    pos += 46 + item.nameBytes.length
  }

  // 3. End of central directory record
  view.setUint32(pos, 0x06054b50, true)
  view.setUint16(pos + 4, 0, true)
  view.setUint16(pos + 6, 0, true)
  view.setUint16(pos + 8, prepared.length, true)
  view.setUint16(pos + 10, prepared.length, true)
  view.setUint32(pos + 12, centralSize, true)
  view.setUint32(pos + 16, centralStart, true)
  view.setUint16(pos + 20, 0, true)

  return out
}

export function buildZipBlob(entries: ReadonlyArray<ZipEntryInput>): Blob {
  const bytes = buildZipBytes(entries)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Blob([copy], { type: 'application/zip' })
}
