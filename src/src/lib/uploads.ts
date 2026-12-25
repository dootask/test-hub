import crypto from 'node:crypto'
import path from 'node:path'

const ALLOWED_IMPORT_EXTENSIONS = new Set(['xlsx', 'csv'])

const FORBIDDEN_MIME_FRAGMENTS = [
  'html',
  'javascript',
  'svg',
  'php',
  'x-sh',
  'x-msdownload',
  'x-executable',
]

export function validateSpreadsheetUpload(params: {
  filename: string
  mimeType: string
  buffer: Buffer
  maxBytes?: number
}): { ext: 'xlsx' | 'csv'; safeName: string } {
  const maxBytes = params.maxBytes ?? 15 * 1024 * 1024
  const safeName = path.basename(params.filename || '').trim().slice(0, 180)
  if (!safeName) {
    throw new Error('文件名不能为空')
  }

  const dotIdx = safeName.lastIndexOf('.')
  const ext =
    dotIdx > 0 && dotIdx < safeName.length - 1
      ? safeName.slice(dotIdx + 1).toLowerCase()
      : ''

  if (!ALLOWED_IMPORT_EXTENSIONS.has(ext)) {
    throw new Error(
      `仅支持上传 .xlsx 或 .csv 用例文件，已拦截不安全的文件类型（.${ext || '未知'}）`,
    )
  }

  const lowerMime = (params.mimeType || '').toLowerCase()
  for (const bad of FORBIDDEN_MIME_FRAGMENTS) {
    if (lowerMime.includes(bad)) {
      throw new Error('文件 MIME 类型存在安全风险，已拒绝上传')
    }
  }

  if (params.buffer.length <= 0) {
    throw new Error('上传的文件为空')
  }
  if (params.buffer.length > maxBytes) {
    throw new Error(`上传文件不能超过 ${Math.round(maxBytes / 1024 / 1024)}MB`)
  }

  if (ext === 'xlsx') {
    // .xlsx 必须是标准 ZIP (OOXML) 魔数 PK\x03\x04
    const isZip =
      params.buffer.length >= 4 &&
      params.buffer[0] === 0x50 &&
      params.buffer[1] === 0x4b &&
      (params.buffer[2] === 0x03 || params.buffer[2] === 0x05) &&
      (params.buffer[3] === 0x04 || params.buffer[3] === 0x06)
    if (!isZip) {
      throw new Error('文件并非有效的 .xlsx 格式（文件头校验失败）')
    }
    return { ext: 'xlsx', safeName }
  }

  // .csv 简单校验避免二进制可执行体或 HTML 脚本注入
  const headText = params.buffer.subarray(0, 1024).toString('utf8').toLowerCase()
  if (
    params.buffer.includes(0x00) ||
    headText.includes('<script') ||
    headText.includes('<!doctype html') ||
    headText.includes('<html') ||
    headText.includes('<svg')
  ) {
    throw new Error('CSV 文件包含非法二进制或 HTML/脚本内容，已拦截')
  }

  return { ext: 'csv', safeName }
}

interface DownloadTokenEntry {
  kind: 'xlsx' | 'csv'
  buffer?: Buffer
  csvContent?: string
  filename: string
  expiresAt: number
}

const DOWNLOAD_TOKENS_KEY = Symbol.for('test-hub.download-tokens')

function tokenStore(): Map<string, DownloadTokenEntry> {
  const g = globalThis as unknown as Record<
    symbol,
    Map<string, DownloadTokenEntry> | undefined
  >
  return (g[DOWNLOAD_TOKENS_KEY] ??= new Map())
}

function sweepExpired(store: Map<string, DownloadTokenEntry>): void {
  const now = Date.now()
  for (const [k, v] of store.entries()) {
    if (v.expiresAt <= now) store.delete(k)
  }
}

/** 60 秒一次性短链下载令牌（用于 .xlsx） */
export function createShortXlsxDownloadToken(
  buffer: Buffer,
  filename: string,
  ttlMs = 60_000,
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, {
    kind: 'xlsx',
    buffer,
    filename,
    expiresAt: Date.now() + ttlMs,
  })
  return token
}

/** 60 秒一次性短链下载令牌（用于 .csv） */
export function createShortCsvDownloadToken(
  csvContent: string,
  filename: string,
  ttlMs = 60_000,
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, {
    kind: 'csv',
    csvContent,
    filename,
    expiresAt: Date.now() + ttlMs,
  })
  return token
}

/** 一次性消费短链令牌（过期或不存在返回 null） */
export function consumeShortDownloadToken(
  token: string,
): DownloadTokenEntry | null {
  const store = tokenStore()
  const entry = store.get(token)
  if (!entry) return null
  store.delete(token)
  if (entry.expiresAt <= Date.now()) {
    return null
  }
  return entry
}
