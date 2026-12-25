import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import type { TestModule } from '#/lib/types'

interface ModuleRow {
  id: string
  project_id: number
  parent_id: string | null
  name: string
  sort_order: number
  created_at: string
  updated_at: string
}

export function listModules(projectId: number): Array<TestModule> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT m.*,
        (SELECT COUNT(*) FROM test_cases c WHERE c.module_id = m.id) AS case_count
       FROM test_modules m
       WHERE m.project_id = ?
       ORDER BY m.sort_order ASC, m.created_at ASC`,
    )
    .all(projectId) as Array<ModuleRow & { case_count: number }>

  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    parentId: r.parent_id,
    name: r.name,
    sortOrder: r.sort_order,
    caseCount: Number(r.case_count) || 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }))
}

export function getModuleById(id: string): TestModule | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT m.*,
        (SELECT COUNT(*) FROM test_cases c WHERE c.module_id = m.id) AS case_count
       FROM test_modules m
       WHERE m.id = ?`,
    )
    .get(id) as (ModuleRow & { case_count: number }) | undefined
  if (!row) return null
  return {
    id: row.id,
    projectId: row.project_id,
    parentId: row.parent_id,
    name: row.name,
    sortOrder: row.sort_order,
    caseCount: Number(row.case_count) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function buildModulePathMap(
  projectId: number,
): Map<string, { name: string; path: string }> {
  const modules = listModules(projectId)
  const byId = new Map(modules.map((m) => [m.id, m]))
  const out = new Map<string, { name: string; path: string }>()

  for (const m of modules) {
    const parts: Array<string> = [m.name]
    let cur = m.parentId ? byId.get(m.parentId) : undefined
    const guard = new Set<string>([m.id])
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id)
      parts.unshift(cur.name)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    out.set(m.id, { name: m.name, path: parts.join(' / ') })
  }
  return out
}

export function collectDescendantModuleIds(
  projectId: number,
  rootModuleId: string,
): Array<string> {
  const modules = listModules(projectId)
  const childrenMap = new Map<string | null, Array<string>>()
  for (const m of modules) {
    const list = childrenMap.get(m.parentId) ?? []
    list.push(m.id)
    childrenMap.set(m.parentId, list)
  }
  const result: Array<string> = []
  const queue: Array<string> = [rootModuleId]
  const seen = new Set<string>()
  while (queue.length > 0) {
    const id = queue.shift()!
    if (seen.has(id)) continue
    seen.add(id)
    result.push(id)
    const kids = childrenMap.get(id) ?? []
    for (const k of kids) queue.push(k)
  }
  return result
}

export function createModule(input: {
  projectId: number
  parentId?: string | null
  name: string
}): TestModule {
  const db = getDb()
  const name = input.name.trim()
  if (!name) throw new Error('模块名称不能为空')

  let parentId: string | null = input.parentId?.trim() || null
  if (parentId) {
    const parent = db
      .prepare('SELECT id, project_id FROM test_modules WHERE id = ?')
      .get(parentId) as { id: string; project_id: number } | undefined
    if (!parent || parent.project_id !== input.projectId) {
      throw new Error('父级模块不存在或不属于当前项目')
    }
  }

  const maxSort = (
    db
      .prepare(
        `SELECT COALESCE(MAX(sort_order), 0) AS m FROM test_modules
         WHERE project_id = ? AND ((parent_id IS NULL AND ? IS NULL) OR parent_id = ?)`,
      )
      .get(input.projectId, parentId, parentId) as { m: number }
  ).m

  const id = `mod_${crypto.randomBytes(6).toString('hex')}`
  const nowIso = new Date().toISOString()

  db.prepare(
    `INSERT INTO test_modules (id, project_id, parent_id, name, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, input.projectId, parentId, name, maxSort + 1, nowIso, nowIso)

  return {
    id,
    projectId: input.projectId,
    parentId,
    name,
    sortOrder: maxSort + 1,
    caseCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
}

export function updateModule(
  id: string,
  patch: { name?: string; parentId?: string | null; sortOrder?: number },
): TestModule | null {
  const db = getDb()
  const existing = getModuleById(id)
  if (!existing) return null

  const nextName =
    patch.name !== undefined ? patch.name.trim() : existing.name
  if (!nextName) throw new Error('模块名称不能为空')

  let nextParentId =
    patch.parentId !== undefined ? patch.parentId || null : existing.parentId

  if (nextParentId) {
    if (nextParentId === id) {
      throw new Error('模块不能将自身设为父级')
    }
    const descendants = collectDescendantModuleIds(existing.projectId, id)
    if (descendants.includes(nextParentId)) {
      throw new Error('不能将模块移动到其子模块下')
    }
    const parent = getModuleById(nextParentId)
    if (!parent || parent.projectId !== existing.projectId) {
      throw new Error('目标父级模块不存在')
    }
  }

  const nextSort =
    patch.sortOrder !== undefined ? patch.sortOrder : existing.sortOrder
  const nowIso = new Date().toISOString()

  db.prepare(
    `UPDATE test_modules
     SET name = ?, parent_id = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nextName, nextParentId, nextSort, nowIso, id)

  return getModuleById(id)
}

export function deleteModule(id: string): boolean {
  const db = getDb()
  const existing = getModuleById(id)
  if (!existing) return false

  const tx = db.transaction(() => {
    // 将子模块提升到被删除模块的父级，避免孤立
    db.prepare(
      'UPDATE test_modules SET parent_id = ?, updated_at = ? WHERE parent_id = ?',
    ).run(existing.parentId, new Date().toISOString(), id)
    // 将该模块下的用例归到父模块（或未分组）
    db.prepare(
      'UPDATE test_cases SET module_id = ?, updated_at = ? WHERE module_id = ?',
    ).run(existing.parentId, new Date().toISOString(), id)
    db.prepare('DELETE FROM test_modules WHERE id = ?').run(id)
  })
  tx()
  return true
}

/** 按路径（如 "用户认证 / SSO 登录"）确保创建多级模块并返回叶子模块 ID */
export function ensureModuleByPath(
  projectId: number,
  modulePath: string,
): string | null {
  const segments = modulePath
    .split(/[/\\>｜|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4)

  if (segments.length === 0) return null

  const db = getDb()
  let parentId: string | null = null

  for (const seg of segments) {
    const found = db
      .prepare(
        `SELECT id FROM test_modules
         WHERE project_id = ?
           AND ((parent_id IS NULL AND ? IS NULL) OR parent_id = ?)
           AND LOWER(name) = LOWER(?)
         LIMIT 1`,
      )
      .get(projectId, parentId, parentId, seg) as { id: string } | undefined

    if (found) {
      parentId = found.id
    } else {
      const created = createModule({ projectId, parentId, name: seg })
      parentId = created.id
    }
  }

  return parentId
}
