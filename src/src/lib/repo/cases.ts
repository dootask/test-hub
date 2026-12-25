import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import {
  formatCaseCode,
  normalizeSteps,
  normalizeTags,
} from '#/lib/domain'
import {
  buildModulePathMap,
  collectDescendantModuleIds,
  ensureModuleByPath,
  getModuleById,
} from '#/lib/repo/modules'
import { nextProjectCaseSeq } from '#/lib/repo/settings'
import type {
  AuthUser,
  CasePriority,
  CaseType,
  TestCase,
  TestStep,
} from '#/lib/types'

interface CaseRow {
  id: string
  project_id: number
  case_code: string
  title: string
  module_id: string | null
  priority: string
  case_type: string
  preconditions: string
  steps_json: string
  owner_id: number
  owner_name: string
  owner_avatar: string
  tags_json: string
  created_by: number
  created_at: string
  updated_at: string
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function mapCaseRow(
  row: CaseRow,
  modMap: Map<string, { name: string; path: string }>,
): TestCase {
  const mod = row.module_id ? modMap.get(row.module_id) : undefined
  return {
    id: row.id,
    projectId: row.project_id,
    caseCode: row.case_code,
    title: row.title,
    moduleId: row.module_id,
    moduleName: mod?.name ?? '未分组',
    modulePath: mod?.path ?? '未分组',
    priority: (row.priority as CasePriority) || 'P1',
    caseType: (row.case_type as CaseType) || 'functional',
    preconditions: row.preconditions || '',
    steps: parseJson<Array<TestStep>>(row.steps_json, []),
    ownerId: row.owner_id,
    ownerName: row.owner_name || `用户#${row.owner_id}`,
    ownerAvatar: row.owner_avatar || '',
    tags: parseJson<Array<string>>(row.tags_json, []),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export interface ListCasesFilter {
  projectId: number
  moduleId?: string | null
  priority?: CasePriority | 'all'
  caseType?: CaseType | 'all'
  keyword?: string
}

export function listCases(filter: ListCasesFilter): Array<TestCase> {
  const db = getDb()
  const modMap = buildModulePathMap(filter.projectId)

  const where: Array<string> = ['project_id = ?']
  const params: Array<unknown> = [filter.projectId]

  if (filter.moduleId && filter.moduleId !== 'all') {
    if (filter.moduleId === 'unassigned') {
      where.push('module_id IS NULL')
    } else {
      const ids = collectDescendantModuleIds(filter.projectId, filter.moduleId)
      where.push(`module_id IN (${ids.map(() => '?').join(',')})`)
      params.push(...ids)
    }
  }

  if (filter.priority && filter.priority !== 'all') {
    where.push('priority = ?')
    params.push(filter.priority)
  }

  if (filter.caseType && filter.caseType !== 'all') {
    where.push('case_type = ?')
    params.push(filter.caseType)
  }

  const rows = db
    .prepare(
      `SELECT * FROM test_cases
       WHERE ${where.join(' AND ')}
       ORDER BY case_code ASC, created_at ASC`,
    )
    .all(...params) as Array<CaseRow>

  let items = rows.map((r) => mapCaseRow(r, modMap))

  const kw = filter.keyword?.trim().toLowerCase()
  if (kw) {
    items = items.filter(
      (c) =>
        c.caseCode.toLowerCase().includes(kw) ||
        c.title.toLowerCase().includes(kw) ||
        c.modulePath.toLowerCase().includes(kw) ||
        c.ownerName.toLowerCase().includes(kw) ||
        c.tags.some((t) => t.toLowerCase().includes(kw)),
    )
  }

  return items
}

export function getCaseById(id: string): TestCase | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM test_cases WHERE id = ?')
    .get(id) as CaseRow | undefined
  if (!row) return null
  const modMap = buildModulePathMap(row.project_id)
  return mapCaseRow(row, modMap)
}

export interface CreateCaseInput {
  projectId: number
  moduleId?: string | null
  title: string
  priority?: CasePriority
  caseType?: CaseType
  preconditions?: string
  steps?: Array<{ id?: string; action?: string; expected?: string }>
  ownerId?: number
  ownerName?: string
  ownerAvatar?: string
  tags?: Array<string>
}

export function createCase(input: CreateCaseInput, actor: AuthUser): TestCase {
  const db = getDb()
  const title = input.title.trim()
  if (!title) throw new Error('用例标题不能为空')

  let moduleId: string | null = input.moduleId?.trim() || null
  if (moduleId) {
    const mod = getModuleById(moduleId)
    if (!mod || mod.projectId !== input.projectId) {
      moduleId = null
    }
  }

  const id = `tc_${crypto.randomBytes(8).toString('hex')}`
  const seq = nextProjectCaseSeq(input.projectId)
  const caseCode = formatCaseCode(seq)
  const steps = normalizeSteps(input.steps ?? [])
  const tags = normalizeTags(input.tags)
  const nowIso = new Date().toISOString()

  db.prepare(
    `INSERT INTO test_cases (
      id, project_id, case_code, title, module_id, priority, case_type,
      preconditions, steps_json, owner_id, owner_name, owner_avatar,
      tags_json, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    caseCode,
    title,
    moduleId,
    input.priority ?? 'P1',
    input.caseType ?? 'functional',
    (input.preconditions ?? '').trim(),
    JSON.stringify(steps),
    input.ownerId ?? actor.userid,
    (input.ownerName ?? actor.nickname).trim() || actor.nickname,
    input.ownerAvatar ?? actor.avatar ?? '',
    JSON.stringify(tags),
    actor.userid,
    nowIso,
    nowIso,
  )

  return getCaseById(id)!
}

export interface UpdateCaseInput {
  moduleId?: string | null
  title?: string
  priority?: CasePriority
  caseType?: CaseType
  preconditions?: string
  steps?: Array<{ id?: string; action?: string; expected?: string }>
  ownerId?: number
  ownerName?: string
  ownerAvatar?: string
  tags?: Array<string>
}

export function updateCase(id: string, patch: UpdateCaseInput): TestCase | null {
  const db = getDb()
  const existing = getCaseById(id)
  if (!existing) return null

  const title =
    patch.title !== undefined ? patch.title.trim() : existing.title
  if (!title) throw new Error('用例标题不能为空')

  let moduleId =
    patch.moduleId !== undefined ? patch.moduleId || null : existing.moduleId
  if (moduleId) {
    const mod = getModuleById(moduleId)
    if (!mod || mod.projectId !== existing.projectId) {
      throw new Error('目标模块不存在或不属于当前项目')
    }
  }

  const steps =
    patch.steps !== undefined ? normalizeSteps(patch.steps) : existing.steps
  const tags =
    patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags
  const nowIso = new Date().toISOString()

  db.prepare(
    `UPDATE test_cases SET
      title = ?,
      module_id = ?,
      priority = ?,
      case_type = ?,
      preconditions = ?,
      steps_json = ?,
      owner_id = ?,
      owner_name = ?,
      owner_avatar = ?,
      tags_json = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    title,
    moduleId,
    patch.priority ?? existing.priority,
    patch.caseType ?? existing.caseType,
    patch.preconditions !== undefined
      ? patch.preconditions.trim()
      : existing.preconditions,
    JSON.stringify(steps),
    patch.ownerId ?? existing.ownerId,
    patch.ownerName !== undefined ? patch.ownerName : existing.ownerName,
    patch.ownerAvatar !== undefined ? patch.ownerAvatar : existing.ownerAvatar,
    JSON.stringify(tags),
    nowIso,
    id,
  )

  return getCaseById(id)
}

export function deleteCase(id: string): boolean {
  const db = getDb()
  const res = db.prepare('DELETE FROM test_cases WHERE id = ?').run(id)
  return res.changes > 0
}

export function duplicateCase(id: string, actor: AuthUser): TestCase | null {
  const source = getCaseById(id)
  if (!source) return null

  const baseTitle = source.title.replace(/（副本\d*）$/, '')
  return createCase(
    {
      projectId: source.projectId,
      moduleId: source.moduleId,
      title: `${baseTitle}（副本）`,
      priority: source.priority,
      caseType: source.caseType,
      preconditions: source.preconditions,
      steps: source.steps.map((s) => ({
        action: s.action,
        expected: s.expected,
      })),
      ownerId: source.ownerId,
      ownerName: source.ownerName,
      ownerAvatar: source.ownerAvatar,
      tags: source.tags,
    },
    actor,
  )
}

export function batchCasesAction(params: {
  ids: Array<string>
  action: 'update_priority' | 'move_module' | 'delete'
  priority?: CasePriority
  moduleId?: string | null
  projectId?: number
}): { affected: number } {
  const db = getDb()
  const cleanIds = Array.from(new Set(params.ids.filter(Boolean)))
  if (cleanIds.length === 0) return { affected: 0 }

  const placeholders = cleanIds.map(() => '?').join(',')
  const nowIso = new Date().toISOString()

  if (params.action === 'delete') {
    const res = db
      .prepare(`DELETE FROM test_cases WHERE id IN (${placeholders})`)
      .run(...cleanIds)
    return { affected: res.changes }
  }

  if (params.action === 'update_priority') {
    if (!params.priority) throw new Error('请选择目标优先级')
    const res = db
      .prepare(
        `UPDATE test_cases SET priority = ?, updated_at = ? WHERE id IN (${placeholders})`,
      )
      .run(params.priority, nowIso, ...cleanIds)
    return { affected: res.changes }
  }

  if (params.action === 'move_module') {
    const targetModId = params.moduleId?.trim() || null
    if (targetModId) {
      const mod = getModuleById(targetModId)
      if (!mod) throw new Error('目标模块不存在')
      if (params.projectId && mod.projectId !== params.projectId) {
        throw new Error('目标模块不属于当前项目')
      }
    }
    const res = db
      .prepare(
        `UPDATE test_cases SET module_id = ?, updated_at = ? WHERE id IN (${placeholders})`,
      )
      .run(targetModId, nowIso, ...cleanIds)
    return { affected: res.changes }
  }

  return { affected: 0 }
}

export function bulkImportCases(params: {
  projectId: number
  defaultModuleId?: string | null
  rows: Array<{
    modulePath?: string
    title: string
    priority: CasePriority
    caseType: CaseType
    preconditions?: string
    steps?: Array<{ action: string; expected: string }>
    tags?: Array<string>
  }>
  actor: AuthUser
}): { createdCount: number; cases: Array<TestCase> } {
  const db = getDb()
  const createdIds: Array<string> = []

  const tx = db.transaction(() => {
    for (const row of params.rows) {
      if (!row.title?.trim()) continue
      const resolvedModId = row.modulePath?.trim()
        ? ensureModuleByPath(params.projectId, row.modulePath.trim())
        : params.defaultModuleId ?? null

      const c = createCase(
        {
          projectId: params.projectId,
          moduleId: resolvedModId,
          title: row.title.trim(),
          priority: row.priority,
          caseType: row.caseType,
          preconditions: row.preconditions ?? '',
          steps: row.steps ?? [],
          tags: row.tags ?? [],
        },
        params.actor,
      )
      createdIds.push(c.id)
    }
  })

  tx()

  const modMap = buildModulePathMap(params.projectId)
  const cases = createdIds
    .map((id) => {
      const r = db
        .prepare('SELECT * FROM test_cases WHERE id = ?')
        .get(id) as CaseRow | undefined
      return r ? mapCaseRow(r, modMap) : null
    })
    .filter((c): c is TestCase => Boolean(c))

  return { createdCount: cases.length, cases }
}

export function countAllCases(): number {
  const db = getDb()
  return (
    db.prepare('SELECT COUNT(*) AS cnt FROM test_cases').get() as { cnt: number }
  ).cnt
}
