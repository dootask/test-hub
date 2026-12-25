import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import {
  computeModuleHealth,
  computePlanStats,
} from '#/lib/domain'
import { listCases } from '#/lib/repo/cases'
import { collectDescendantModuleIds } from '#/lib/repo/modules'
import type {
  AuthUser,
  BlockerIssueItem,
  CasePriority,
  CaseType,
  ExecutionStatus,
  LinkedBug,
  PlanStatus,
  PublicQualityReport,
  QualityReportSummary,
  StepResult,
  TestCase,
  TestPlan,
  TestPlanItem,
  TestStep,
} from '#/lib/types'

interface PlanRow {
  id: string
  project_id: number
  project_name: string
  title: string
  version: string
  description: string
  status: string
  owner_id: number
  owner_name: string
  owner_avatar: string
  due_date: string | null
  public_token: string | null
  created_by: number
  created_at: string
  updated_at: string
}

interface PlanItemRow {
  id: string
  plan_id: string
  source_case_id: string | null
  case_code: string
  title: string
  module_name: string
  module_path: string
  priority: string
  case_type: string
  preconditions: string
  steps_json: string
  tags_json: string
  status: string
  actual_result: string
  step_results_json: string
  linked_bugs_json: string
  executed_by: number | null
  executed_by_name: string
  executed_at: string | null
  sort_order: number
  updated_at: string
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function mapPlanItemRow(row: PlanItemRow): TestPlanItem {
  return {
    id: row.id,
    planId: row.plan_id,
    sourceCaseId: row.source_case_id,
    caseCode: row.case_code,
    title: row.title,
    moduleName: row.module_name || '未分组',
    modulePath: row.module_path || row.module_name || '未分组',
    priority: (row.priority as CasePriority) || 'P1',
    caseType: (row.case_type as CaseType) || 'functional',
    preconditions: row.preconditions || '',
    steps: parseJson<Array<TestStep>>(row.steps_json, []),
    tags: parseJson<Array<string>>(row.tags_json, []),
    status: (row.status as ExecutionStatus) || 'untested',
    actualResult: row.actual_result || '',
    stepResults: parseJson<Array<StepResult>>(row.step_results_json, []),
    linkedBugs: parseJson<Array<LinkedBug>>(row.linked_bugs_json, []),
    executedBy: row.executed_by,
    executedByName: row.executed_by_name || '',
    executedAt: row.executed_at,
    sortOrder: row.sort_order,
    updatedAt: row.updated_at,
  }
}

function getPlanItemsRaw(planId: string): Array<TestPlanItem> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT * FROM test_plan_items
       WHERE plan_id = ?
       ORDER BY sort_order ASC, case_code ASC`,
    )
    .all(planId) as Array<PlanItemRow>
  return rows.map(mapPlanItemRow)
}

function mapPlanRow(
  row: PlanRow,
  items: Array<TestPlanItem>,
  includeItems: boolean,
): TestPlan {
  const stats = computePlanStats(items)
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name || `项目 #${row.project_id}`,
    title: row.title,
    version: row.version,
    description: row.description || '',
    status: (row.status as PlanStatus) || 'active',
    ownerId: row.owner_id,
    ownerName: row.owner_name || `用户#${row.owner_id}`,
    ownerAvatar: row.owner_avatar || '',
    dueDate: row.due_date,
    publicToken: row.public_token,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    stats,
    ...(includeItems ? { items } : {}),
  }
}

export function listPlans(filter?: {
  projectId?: number | null
  status?: PlanStatus | 'all'
  keyword?: string
}): Array<TestPlan> {
  const db = getDb()
  const where: Array<string> = []
  const params: Array<unknown> = []

  if (filter?.projectId && filter.projectId > 0) {
    where.push('project_id = ?')
    params.push(filter.projectId)
  }
  if (filter?.status && filter.status !== 'all') {
    where.push('status = ?')
    params.push(filter.status)
  }

  const sql = `SELECT * FROM test_plans ${
    where.length ? `WHERE ${where.join(' AND ')}` : ''
  } ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END, updated_at DESC`

  const rows = db.prepare(sql).all(...params) as Array<PlanRow>
  let plans = rows.map((row) => {
    const items = getPlanItemsRaw(row.id)
    return mapPlanRow(row, items, false)
  })

  const kw = filter?.keyword?.trim().toLowerCase()
  if (kw) {
    plans = plans.filter(
      (p) =>
        p.title.toLowerCase().includes(kw) ||
        p.version.toLowerCase().includes(kw) ||
        p.projectName.toLowerCase().includes(kw) ||
        p.ownerName.toLowerCase().includes(kw),
    )
  }
  return plans
}

export function getPlanById(
  id: string,
  includeItems = true,
): TestPlan | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM test_plans WHERE id = ?')
    .get(id) as PlanRow | undefined
  if (!row) return null
  const items = getPlanItemsRaw(id)
  return mapPlanRow(row, items, includeItems)
}

export interface CreatePlanInput {
  projectId: number
  projectName?: string
  title: string
  version: string
  description?: string
  ownerId?: number
  ownerName?: string
  ownerAvatar?: string
  dueDate?: string | null
  selectionMode?: 'all' | 'modules' | 'priorities' | 'cases'
  moduleIds?: Array<string>
  priorities?: Array<CasePriority>
  caseIds?: Array<string>
}

export function createPlan(input: CreatePlanInput, actor: AuthUser): TestPlan {
  const db = getDb()
  const title = input.title.trim()
  if (!title) throw new Error('测试计划名称不能为空')
  const version = input.version.trim() || 'v1.0.0'

  const allCases = listCases({ projectId: input.projectId })
  let selected: Array<TestCase> = []
  const mode = input.selectionMode ?? 'all'

  if (mode === 'cases' && input.caseIds && input.caseIds.length > 0) {
    const idSet = new Set(input.caseIds)
    selected = allCases.filter((c) => idSet.has(c.id))
  } else if (mode === 'modules' && input.moduleIds && input.moduleIds.length > 0) {
    const expanded = new Set<string>()
    for (const mId of input.moduleIds) {
      for (const id of collectDescendantModuleIds(input.projectId, mId)) {
        expanded.add(id)
      }
    }
    selected = allCases.filter((c) => c.moduleId && expanded.has(c.moduleId))
  } else if (
    mode === 'priorities' &&
    input.priorities &&
    input.priorities.length > 0
  ) {
    const pSet = new Set(input.priorities)
    selected = allCases.filter((c) => pSet.has(c.priority))
  } else {
    selected = allCases
  }

  if (selected.length === 0) {
    throw new Error('所选条件下没有可纳入的测试用例，请先添加用例或调整筛选条件')
  }

  const planId = `plan_${crypto.randomBytes(8).toString('hex')}`
  const nowIso = new Date().toISOString()

  const insertPlan = db.prepare(`
    INSERT INTO test_plans (
      id, project_id, project_name, title, version, description, status,
      owner_id, owner_name, owner_avatar, due_date, public_token,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, ?, ?, ?)
  `)

  const insertItem = db.prepare(`
    INSERT INTO test_plan_items (
      id, plan_id, source_case_id, case_code, title, module_name, module_path,
      priority, case_type, preconditions, steps_json, tags_json,
      status, actual_result, step_results_json, linked_bugs_json,
      executed_by, executed_by_name, executed_at, sort_order, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untested', '', ?, '[]', NULL, '', NULL, ?, ?)
  `)

  const tx = db.transaction(() => {
    insertPlan.run(
      planId,
      input.projectId,
      (input.projectName ?? '').trim() || `项目 #${input.projectId}`,
      title,
      version,
      (input.description ?? '').trim(),
      input.ownerId ?? actor.userid,
      (input.ownerName ?? actor.nickname).trim() || actor.nickname,
      input.ownerAvatar ?? actor.avatar ?? '',
      input.dueDate?.trim() || null,
      actor.userid,
      nowIso,
      nowIso,
    )

    selected.forEach((c, idx) => {
      const itemId = `pit_${crypto.randomBytes(8).toString('hex')}`
      const initialStepResults: Array<StepResult> = c.steps.map((s) => ({
        stepId: s.id,
        status: 'untested',
        actual: '',
      }))
      insertItem.run(
        itemId,
        planId,
        c.id,
        c.caseCode,
        c.title,
        c.moduleName,
        c.modulePath,
        c.priority,
        c.caseType,
        c.preconditions,
        JSON.stringify(c.steps),
        JSON.stringify(c.tags),
        JSON.stringify(initialStepResults),
        idx + 1,
        nowIso,
      )
    })
  })

  tx()
  return getPlanById(planId, true)!
}

export function updatePlan(
  id: string,
  patch: {
    title?: string
    version?: string
    description?: string
    status?: PlanStatus
    ownerId?: number
    ownerName?: string
    ownerAvatar?: string
    dueDate?: string | null
  },
): TestPlan | null {
  const db = getDb()
  const existing = getPlanById(id, false)
  if (!existing) return null

  const title = patch.title !== undefined ? patch.title.trim() : existing.title
  if (!title) throw new Error('测试计划名称不能为空')

  const nowIso = new Date().toISOString()
  db.prepare(
    `UPDATE test_plans SET
      title = ?,
      version = ?,
      description = ?,
      status = ?,
      owner_id = ?,
      owner_name = ?,
      owner_avatar = ?,
      due_date = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    title,
    patch.version !== undefined ? patch.version.trim() || existing.version : existing.version,
    patch.description !== undefined ? patch.description.trim() : existing.description,
    patch.status ?? existing.status,
    patch.ownerId ?? existing.ownerId,
    patch.ownerName !== undefined ? patch.ownerName : existing.ownerName,
    patch.ownerAvatar !== undefined ? patch.ownerAvatar : existing.ownerAvatar,
    patch.dueDate !== undefined ? patch.dueDate || null : existing.dueDate,
    nowIso,
    id,
  )

  return getPlanById(id, true)
}

export function deletePlan(id: string): boolean {
  const db = getDb()
  const res = db.prepare('DELETE FROM test_plans WHERE id = ?').run(id)
  return res.changes > 0
}

export function updatePlanItem(
  planId: string,
  itemId: string,
  patch: {
    status?: ExecutionStatus
    actualResult?: string
    stepResults?: Array<StepResult>
    linkedBugs?: Array<LinkedBug>
  },
  actor: AuthUser,
): { item: TestPlanItem; plan: TestPlan } | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM test_plan_items WHERE id = ? AND plan_id = ?')
    .get(itemId, planId) as PlanItemRow | undefined
  if (!row) return null

  const existing = mapPlanItemRow(row)
  const nowIso = new Date().toISOString()

  const nextStatus = patch.status ?? existing.status
  const statusChanged = patch.status !== undefined && patch.status !== existing.status
  const nextExecutedBy =
    nextStatus === 'untested'
      ? null
      : statusChanged || !existing.executedBy
        ? actor.userid
        : existing.executedBy
  const nextExecutedByName =
    nextStatus === 'untested'
      ? ''
      : statusChanged || !existing.executedByName
        ? actor.nickname
        : existing.executedByName
  const nextExecutedAt =
    nextStatus === 'untested'
      ? null
      : statusChanged || !existing.executedAt
        ? nowIso
        : existing.executedAt

  // 去重并规范化 linkedBugs
  let nextBugs = existing.linkedBugs
  if (patch.linkedBugs !== undefined) {
    const seen = new Set<number>()
    nextBugs = []
    for (const b of patch.linkedBugs) {
      if (!Number.isInteger(b.taskId) || b.taskId <= 0 || seen.has(b.taskId)) {
        continue
      }
      seen.add(b.taskId)
      nextBugs.push({
        taskId: b.taskId,
        title: (b.title || `任务 #${b.taskId}`).trim().slice(0, 200),
        completed: Boolean(b.completed),
        projectId: b.projectId ?? null,
        linkedAt: b.linkedAt || nowIso,
        syncedAt: b.syncedAt ?? nowIso,
      })
    }
  }

  db.prepare(
    `UPDATE test_plan_items SET
      status = ?,
      actual_result = ?,
      step_results_json = ?,
      linked_bugs_json = ?,
      executed_by = ?,
      executed_by_name = ?,
      executed_at = ?,
      updated_at = ?
     WHERE id = ? AND plan_id = ?`,
  ).run(
    nextStatus,
    patch.actualResult !== undefined ? patch.actualResult : existing.actualResult,
    JSON.stringify(patch.stepResults ?? existing.stepResults),
    JSON.stringify(nextBugs),
    nextExecutedBy,
    nextExecutedByName,
    nextExecutedAt,
    nowIso,
    itemId,
    planId,
  )

  db.prepare('UPDATE test_plans SET updated_at = ? WHERE id = ?').run(
    nowIso,
    planId,
  )

  const updatedRow = db
    .prepare('SELECT * FROM test_plan_items WHERE id = ?')
    .get(itemId) as PlanItemRow
  const plan = getPlanById(planId, true)!
  return { item: mapPlanItemRow(updatedRow), plan }
}

export function updatePlanItemBugsSynced(
  planId: string,
  syncedMap: Map<number, { title: string; completed: boolean }>,
): TestPlan | null {
  const db = getDb()
  const plan = getPlanById(planId, true)
  if (!plan || !plan.items) return null

  const nowIso = new Date().toISOString()
  const stmt = db.prepare(
    'UPDATE test_plan_items SET linked_bugs_json = ?, updated_at = ? WHERE id = ?',
  )

  const tx = db.transaction(() => {
    for (const item of plan.items!) {
      if (item.linkedBugs.length === 0) continue
      let changed = false
      const nextBugs = item.linkedBugs.map((b) => {
        const remote = syncedMap.get(b.taskId)
        if (!remote) return b
        changed = true
        return {
          ...b,
          title: remote.title || b.title,
          completed: remote.completed,
          syncedAt: nowIso,
        }
      })
      if (changed) {
        stmt.run(JSON.stringify(nextBugs), nowIso, item.id)
      }
    }
  })

  tx()
  return getPlanById(planId, true)
}

export function togglePlanPublicShare(
  planId: string,
  enable: boolean,
): TestPlan | null {
  const db = getDb()
  const existing = getPlanById(planId, false)
  if (!existing) return null

  const nextToken = enable
    ? existing.publicToken || crypto.randomBytes(16).toString('base64url')
    : null
  db.prepare(
    'UPDATE test_plans SET public_token = ?, updated_at = ? WHERE id = ?',
  ).run(nextToken, new Date().toISOString(), planId)

  return getPlanById(planId, true)
}

/** 对外公开报告：严格脱敏，仅返回最小统计与模块健康度，不含任何用户敏感信息或内部备注 */
export function getPublicReportByToken(
  token: string,
): PublicQualityReport | null {
  if (!token || token.length < 12) return null
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM test_plans WHERE public_token = ?')
    .get(token) as PlanRow | undefined
  if (!row) return null

  const items = getPlanItemsRaw(row.id)
  const stats = computePlanStats(items)
  const moduleHealth = computeModuleHealth(items)

  return {
    title: row.title,
    version: row.version,
    projectName: row.project_name || `项目 #${row.project_id}`,
    status: (row.status as PlanStatus) || 'active',
    dueDate: row.due_date,
    updatedAt: row.updated_at,
    stats,
    moduleHealth,
  }
}

export function getQualityReportSummary(filter?: {
  projectId?: number | null
  planId?: string | null
}): QualityReportSummary {
  const plans = listPlans({
    projectId: filter?.projectId ?? null,
    status: 'all',
  })

  let totalExecutions = 0
  let totalPassed = 0
  let totalEffective = 0
  const bugMap = new Map<number, boolean>()
  let blockedPlansCount = 0

  const allItems: Array<{ plan: TestPlan; items: Array<TestPlanItem> }> = []
  for (const p of plans) {
    const items = getPlanItemsRaw(p.id)
    allItems.push({ plan: p, items })
    totalExecutions += p.stats.total
    totalPassed += p.stats.passed
    totalEffective += p.stats.passed + p.stats.failed + p.stats.blocked
    if (p.stats.verdict === 'block') blockedPlansCount += 1
    for (const item of items) {
      for (const b of item.linkedBugs) {
        const prev = bugMap.get(b.taskId)
        bugMap.set(b.taskId, prev === undefined ? b.completed : prev && b.completed)
      }
    }
  }

  let unresolvedBugs = 0
  for (const completed of bugMap.values()) {
    if (!completed) unresolvedBugs += 1
  }

  const overallPassRate =
    totalEffective > 0
      ? Math.round((totalPassed / totalEffective) * 1000) / 10
      : 0

  const selectedPlanId = filter?.planId || plans[0]?.id || null
  const selectedPlan = selectedPlanId ? getPlanById(selectedPlanId, true) : null

  const scopeItems = selectedPlan?.items ?? allItems.flatMap((x) => x.items)
  const moduleHealth = computeModuleHealth(scopeItems)

  const blockers: Array<BlockerIssueItem> = []
  const blockerSources = selectedPlan
    ? [{ plan: selectedPlan, items: selectedPlan.items ?? [] }]
    : allItems

  for (const { plan, items } of blockerSources) {
    for (const item of items) {
      if (item.status === 'failed' || item.status === 'blocked') {
        blockers.push({
          planId: plan.id,
          planTitle: plan.title,
          version: plan.version,
          itemId: item.id,
          caseCode: item.caseCode,
          title: item.title,
          modulePath: item.modulePath,
          priority: item.priority,
          status: item.status,
          actualResult: item.actualResult,
          linkedBugs: item.linkedBugs,
        })
      }
    }
  }

  const priorityRank: Record<CasePriority, number> = {
    P0: 0,
    P1: 1,
    P2: 2,
    P3: 3,
  }
  blockers.sort(
    (a, b) =>
      priorityRank[a.priority] - priorityRank[b.priority] ||
      (a.status === 'failed' ? 0 : 1) - (b.status === 'failed' ? 0 : 1),
  )

  return {
    overview: {
      totalPlans: plans.length,
      activePlans: plans.filter((p) => p.status === 'active').length,
      totalExecutions,
      overallPassRate,
      totalLinkedBugs: bugMap.size,
      unresolvedBugs,
      blockedPlansCount,
    },
    plans,
    selectedPlan,
    moduleHealth,
    blockers,
  }
}

export function getGlobalOverviewCounts(): {
  activePlans: number
  failedOrBlockedCount: number
  blockedReleasePlans: number
} {
  const plans = listPlans({ status: 'active' })
  let failedOrBlockedCount = 0
  let blockedReleasePlans = 0
  for (const p of plans) {
    failedOrBlockedCount += p.stats.failed + p.stats.blocked
    if (p.stats.verdict === 'block') blockedReleasePlans += 1
  }
  return {
    activePlans: plans.length,
    failedOrBlockedCount,
    blockedReleasePlans,
  }
}
