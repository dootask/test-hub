import { getDb } from '#/lib/db'

export interface BotConfig {
  userid: number | null
  token: string | null
  name: string
}

const DEFAULT_BOT_NAME = '发版质检助手'

export function getBotConfig(): BotConfig {
  const db = getDb()
  const row = db
    .prepare("SELECT value FROM sys_settings WHERE key = 'bot_config'")
    .get() as { value: string } | undefined
  if (!row) {
    return { userid: null, token: null, name: DEFAULT_BOT_NAME }
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<BotConfig>
    return {
      userid:
        typeof parsed.userid === 'number' && parsed.userid > 0
          ? parsed.userid
          : null,
      token: typeof parsed.token === 'string' && parsed.token ? parsed.token : null,
      name:
        typeof parsed.name === 'string' && parsed.name.trim()
          ? parsed.name.trim()
          : DEFAULT_BOT_NAME,
    }
  } catch {
    return { userid: null, token: null, name: DEFAULT_BOT_NAME }
  }
}

export function setBotConfig(cfg: BotConfig): void {
  const db = getDb()
  db.prepare(
    "INSERT OR REPLACE INTO sys_settings (key, value) VALUES ('bot_config', ?)",
  ).run(JSON.stringify(cfg))
}

export function nextProjectCaseSeq(projectId: number): number {
  const db = getDb()
  const key = `case_seq_${projectId}`
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT value FROM sys_settings WHERE key = ?')
      .get(key) as { value: string } | undefined
    const current = row ? Number.parseInt(row.value, 10) || 0 : 0

    // 同时核对当前项目已有 TC-NNN 最大序号，确保绝不冲突
    const existing = db
      .prepare('SELECT case_code FROM test_cases WHERE project_id = ?')
      .all(projectId) as Array<{ case_code: string }>
    let maxExisting = 0
    for (const r of existing) {
      const m = /^TC-(\d+)$/i.exec(r.case_code.trim())
      if (m) {
        const n = Number.parseInt(m[1], 10)
        if (n > maxExisting) maxExisting = n
      }
    }

    const next = Math.max(current, maxExisting) + 1
    db.prepare(
      'INSERT OR REPLACE INTO sys_settings (key, value) VALUES (?, ?)',
    ).run(key, String(next))
    return next
  })
  return tx()
}

export function listLocalProjectIdsWithData(): Array<{
  projectId: number
  projectName: string
}> {
  const db = getDb()
  const map = new Map<number, string>()

  const plans = db
    .prepare(
      'SELECT DISTINCT project_id, project_name FROM test_plans ORDER BY project_id ASC',
    )
    .all() as Array<{ project_id: number; project_name: string }>
  for (const p of plans) {
    map.set(p.project_id, p.project_name || `项目 #${p.project_id}`)
  }

  const caseProjects = db
    .prepare('SELECT DISTINCT project_id FROM test_cases')
    .all() as Array<{ project_id: number }>
  for (const c of caseProjects) {
    if (!map.has(c.project_id)) {
      map.set(c.project_id, `项目 #${c.project_id}`)
    }
  }

  const modProjects = db
    .prepare('SELECT DISTINCT project_id FROM test_modules')
    .all() as Array<{ project_id: number }>
  for (const m of modProjects) {
    if (!map.has(m.project_id)) {
      map.set(m.project_id, `项目 #${m.project_id}`)
    }
  }

  return Array.from(map.entries()).map(([projectId, projectName]) => ({
    projectId,
    projectName,
  }))
}
