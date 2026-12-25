import { z } from 'zod'
import {
  badRequest,
  notFound,
  readJson,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import { DEMO_PROJECT_ID } from '#/lib/domain'
import {
  buildQualityReportMarkdown,
  fetchDooTaskTasks,
  listDooTaskGroups,
  listDooTaskProjects,
  resolveUsers,
  sendBotCardToGroup,
  sendBotCardToUser,
} from '#/lib/dootask-server'
import {
  buildCaseTemplateXlsx,
  buildCasesExportCsv,
  buildCasesExportXlsx,
  buildQualityReportCsv,
  buildQualityReportXlsx,
  parseCasesImportFile,
} from '#/lib/excel'
import {
  batchCasesAction,
  bulkImportCases,
  countAllCases,
  createCase,
  deleteCase,
  duplicateCase,
  getCaseById,
  listCases,
  updateCase,
} from '#/lib/repo/cases'
import {
  createModule,
  deleteModule,
  getModuleById,
  listModules,
  updateModule,
} from '#/lib/repo/modules'
import {
  createPlan,
  deletePlan,
  getGlobalOverviewCounts,
  getPlanById,
  getPublicReportByToken,
  getQualityReportSummary,
  listPlans,
  togglePlanPublicShare,
  updatePlan,
  updatePlanItem,
  updatePlanItemBugsSynced,
} from '#/lib/repo/plans'
import {
  consumeShortDownloadToken,
  createShortCsvDownloadToken,
  createShortXlsxDownloadToken,
  validateSpreadsheetUpload,
} from '#/lib/uploads'
import type {
  CasePriority,
  CaseType,
  PlanStatus,
} from '#/lib/types'

const priorityEnum = z.enum(['P0', 'P1', 'P2', 'P3'])
const caseTypeEnum = z.enum([
  'functional',
  'api',
  'performance',
  'security',
  'compatibility',
])
const execStatusEnum = z.enum([
  'untested',
  'passed',
  'failed',
  'blocked',
  'skipped',
])
const planStatusEnum = z.enum(['active', 'completed', 'archived'])

const stepSchema = z.object({
  id: z.string().max(64).optional(),
  action: z.string().max(1000).default(''),
  expected: z.string().max(1000).default(''),
})

const createModuleSchema = z.object({
  projectId: z.coerce.number().int().positive(),
  parentId: z.string().max(64).nullable().optional(),
  name: z.string().trim().min(1, '请输入模块名称').max(80),
})

const updateModuleSchema = z.object({
  name: z.string().trim().min(1, '模块名称不能为空').max(80).optional(),
  parentId: z.string().max(64).nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
})

const createCaseSchema = z.object({
  projectId: z.coerce.number().int().positive(),
  moduleId: z.string().max(64).nullable().optional(),
  title: z.string().trim().min(1, '请填写用例标题').max(200),
  priority: priorityEnum.default('P1'),
  caseType: caseTypeEnum.default('functional'),
  preconditions: z.string().max(2000).optional(),
  steps: z.array(stepSchema).max(50).optional(),
  ownerId: z.coerce.number().int().positive().optional(),
  ownerName: z.string().max(100).optional(),
  ownerAvatar: z.string().max(500).optional(),
  tags: z.array(z.string().max(32)).max(12).optional(),
})

const updateCaseSchema = createCaseSchema
  .omit({ projectId: true })
  .partial()

const batchCasesSchema = z.object({
  projectId: z.coerce.number().int().positive().optional(),
  ids: z.array(z.string().min(1)).min(1, '请至少勾选一条用例'),
  action: z.enum(['update_priority', 'move_module', 'delete']),
  priority: priorityEnum.optional(),
  moduleId: z.string().max(64).nullable().optional(),
})

const importCommitSchema = z.object({
  projectId: z.coerce.number().int().positive(),
  defaultModuleId: z.string().max(64).nullable().optional(),
  rows: z
    .array(
      z.object({
        modulePath: z.string().max(200).optional(),
        title: z.string().trim().min(1).max(200),
        priority: priorityEnum.default('P1'),
        caseType: caseTypeEnum.default('functional'),
        preconditions: z.string().max(2000).optional(),
        steps: z
          .array(
            z.object({
              action: z.string().max(1000).default(''),
              expected: z.string().max(1000).default(''),
            }),
          )
          .max(50)
          .optional(),
        tags: z.array(z.string().max(32)).max(12).optional(),
      }),
    )
    .min(1, '没有可导入的有效用例')
    .max(500),
})

const createPlanSchema = z.object({
  projectId: z.coerce.number().int().positive(),
  projectName: z.string().max(200).optional(),
  title: z.string().trim().min(1, '请填写测试计划名称').max(200),
  version: z.string().trim().min(1, '请填写版本号').max(60),
  description: z.string().max(2000).optional(),
  ownerId: z.coerce.number().int().positive().optional(),
  ownerName: z.string().max(100).optional(),
  ownerAvatar: z.string().max(500).optional(),
  dueDate: z.string().max(30).nullable().optional(),
  selectionMode: z.enum(['all', 'modules', 'priorities', 'cases']).default('all'),
  moduleIds: z.array(z.string()).optional(),
  priorities: z.array(priorityEnum).optional(),
  caseIds: z.array(z.string()).optional(),
})

const updatePlanSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  version: z.string().trim().min(1).max(60).optional(),
  description: z.string().max(2000).optional(),
  status: planStatusEnum.optional(),
  ownerId: z.coerce.number().int().positive().optional(),
  ownerName: z.string().max(100).optional(),
  ownerAvatar: z.string().max(500).optional(),
  dueDate: z.string().max(30).nullable().optional(),
})

const updatePlanItemSchema = z.object({
  status: execStatusEnum.optional(),
  actualResult: z.string().max(4000).optional(),
  stepResults: z
    .array(
      z.object({
        stepId: z.string().min(1).max(64),
        status: execStatusEnum,
        actual: z.string().max(1000).default(''),
      }),
    )
    .optional(),
  linkedBugs: z
    .array(
      z.object({
        taskId: z.coerce.number().int().positive(),
        title: z.string().max(200).default(''),
        completed: z.boolean().default(false),
        projectId: z.coerce.number().int().positive().nullable().optional(),
        linkedAt: z.string().max(40).optional(),
        syncedAt: z.string().max(40).nullable().optional(),
      }),
    )
    .optional(),
})

const notifyPlanSchema = z.object({
  dialogIds: z.array(z.coerce.number().int().positive()).default([]),
  userIds: z.array(z.coerce.number().int().positive()).default([]),
  note: z.string().max(1000).optional(),
})

// ---- Identity & DooTask Integration ----

export async function handleGetMe(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const globalCounts = getGlobalOverviewCounts()
  return Response.json({
    user,
    version: process.env.TESTHUB_VERSION || '0.1.0',
    counts: {
      totalCases: countAllCases(),
      ...globalCounts,
    },
    demoProjectId: DEMO_PROJECT_ID,
  })
}

export async function handleListDooTaskProjects(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const token = tokenFrom(request)
  const items = await listDooTaskProjects(token)
  return Response.json({ items })
}

export async function handleListDooTaskTasks(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const projectId = Number(url.searchParams.get('projectId')) || undefined
  const taskId = Number(url.searchParams.get('taskId')) || undefined

  if (!projectId && !taskId) {
    return badRequest('请提供 projectId 或 taskId')
  }

  const token = tokenFrom(request)
  const items = await fetchDooTaskTasks(token, { projectId, taskId })
  return Response.json({ items })
}

export async function handleListDooTaskGroups(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const q = url.searchParams.get('q') || undefined
  const token = tokenFrom(request)
  const items = await listDooTaskGroups(token, q)
  return Response.json({ items })
}

// ---- Modules ----

export async function handleListModules(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const projectId = Number(url.searchParams.get('projectId')) || DEMO_PROJECT_ID
  const items = listModules(projectId)
  return Response.json({ items, projectId })
}

export async function handleCreateModule(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = createModuleSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  try {
    const mod = createModule(parsed.data)
    return Response.json({ module: mod }, { status: 201 })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleUpdateModule(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updateModuleSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  try {
    const mod = updateModule(id, parsed.data)
    if (!mod) return notFound('模块不存在')
    return Response.json({ module: mod })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleDeleteModule(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getModuleById(id)
  if (!existing) return notFound('模块不存在')
  deleteModule(id)
  return Response.json({ ok: true })
}

// ---- Test Cases ----

export async function handleListCases(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const projectId = Number(url.searchParams.get('projectId')) || DEMO_PROJECT_ID
  const moduleId = url.searchParams.get('moduleId') || 'all'
  const priority = (url.searchParams.get('priority') || 'all') as
    | CasePriority
    | 'all'
  const caseType = (url.searchParams.get('caseType') || 'all') as
    | CaseType
    | 'all'
  const keyword = url.searchParams.get('keyword') || ''

  const items = listCases({
    projectId,
    moduleId,
    priority,
    caseType,
    keyword,
  })
  const modules = listModules(projectId)
  const allProjectCasesCount = listCases({ projectId }).length

  return Response.json({
    items,
    total: items.length,
    allProjectCasesCount,
    modules,
    projectId,
  })
}

export async function handleCreateCase(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = createCaseSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const data = parsed.data
  const token = tokenFrom(request)
  const ownerId = data.ownerId ?? user.userid
  let ownerName = data.ownerName
  let ownerAvatar = data.ownerAvatar
  if (!ownerName && ownerId !== user.userid) {
    const resolved = await resolveUsers([ownerId], token)
    ownerName = resolved[ownerId]?.nickname
    ownerAvatar = resolved[ownerId]?.avatar
  }

  try {
    const created = createCase(
      {
        ...data,
        ownerId,
        ownerName: ownerName || user.nickname,
        ownerAvatar: ownerAvatar ?? user.avatar ?? '',
      },
      user,
    )
    return Response.json({ testCase: created }, { status: 201 })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleGetCase(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const testCase = getCaseById(id)
  if (!testCase) return notFound('测试用例不存在')
  return Response.json({ testCase })
}

export async function handleUpdateCase(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getCaseById(id)
  if (!existing) return notFound('测试用例不存在')

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updateCaseSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  try {
    const updated = updateCase(id, parsed.data)
    if (!updated) return notFound('测试用例不存在')
    return Response.json({ testCase: updated })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleDeleteCase(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const ok = deleteCase(id)
  if (!ok) return notFound('测试用例不存在')
  return Response.json({ ok: true })
}

export async function handleDuplicateCase(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const duplicated = duplicateCase(id, user)
  if (!duplicated) return notFound('测试用例不存在')
  return Response.json({ testCase: duplicated }, { status: 201 })
}

export async function handleBatchCases(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = batchCasesSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  try {
    const result = batchCasesAction(parsed.data)
    return Response.json({ ok: true, ...result })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

// ---- Excel Template / Import / Export ----

export async function handleCaseTemplateDownload(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const buf = await buildCaseTemplateXlsx()
  const filename = 'test-hub-cases-template.xlsx'
  const dlToken = createShortXlsxDownloadToken(buf, filename)
  return Response.json({
    url: `/apps/test-hub/api/downloads/${dlToken}`,
    filename,
    format: 'xlsx',
  })
}

export async function handleCaseImportPreview(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  try {
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return badRequest('未找到上传文件字段 file')
    }
    const buf = Buffer.from(await file.arrayBuffer())
    const { safeName } = validateSpreadsheetUpload({
      filename: file.name,
      mimeType: file.type,
      buffer: buf,
    })

    const preview = await parseCasesImportFile(buf, safeName)
    return Response.json({ preview })
  } catch (e) {
    return badRequest((e as Error).message, 'INVALID_IMPORT_FILE')
  }
}

export async function handleCaseImportCommit(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = importCommitSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '导入数据校验失败',
      'VALIDATION_ERROR',
    )
  }

  try {
    const result = bulkImportCases({
      projectId: parsed.data.projectId,
      defaultModuleId: parsed.data.defaultModuleId ?? null,
      rows: parsed.data.rows,
      actor: user,
    })
    return Response.json(
      {
        ok: true,
        createdCount: result.createdCount,
        cases: result.cases,
      },
      { status: 201 },
    )
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleExportCases(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const body =
    (await readJson<{
      projectId?: number
      projectName?: string
      moduleId?: string
      priority?: CasePriority | 'all'
      caseType?: CaseType | 'all'
      keyword?: string
      format?: 'xlsx' | 'csv'
    }>(request)) ?? {}

  const projectId = Number(body.projectId) || DEMO_PROJECT_ID
  const format =
    url.searchParams.get('format') === 'csv' || body.format === 'csv'
      ? 'csv'
      : 'xlsx'

  const items = listCases({
    projectId,
    moduleId: body.moduleId || 'all',
    priority: body.priority || 'all',
    caseType: body.caseType || 'all',
    keyword: body.keyword || '',
  })

  const dateStr = new Date().toISOString().slice(0, 10)
  if (format === 'csv') {
    const csv = buildCasesExportCsv(items)
    const filename = `test-cases-${projectId}-${dateStr}.csv`
    const dlToken = createShortCsvDownloadToken(csv, filename)
    return Response.json({
      url: `/apps/test-hub/api/downloads/${dlToken}`,
      filename,
      count: items.length,
      format: 'csv',
    })
  }

  const xlsxBuf = await buildCasesExportXlsx(
    items,
    body.projectName || `项目 #${projectId}`,
  )
  const filename = `test-cases-${projectId}-${dateStr}.xlsx`
  const dlToken = createShortXlsxDownloadToken(xlsxBuf, filename)
  return Response.json({
    url: `/apps/test-hub/api/downloads/${dlToken}`,
    filename,
    count: items.length,
    format: 'xlsx',
  })
}

// ---- Test Plans & Execution ----

export async function handleListPlans(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const projectIdRaw = url.searchParams.get('projectId')
  const projectId =
    projectIdRaw && projectIdRaw !== 'all' ? Number(projectIdRaw) : null
  const status = (url.searchParams.get('status') || 'all') as PlanStatus | 'all'
  const keyword = url.searchParams.get('keyword') || ''

  const items = listPlans({ projectId, status, keyword })
  return Response.json({ items, total: items.length })
}

export async function handleCreatePlan(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = createPlanSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const data = parsed.data
  const token = tokenFrom(request)
  const ownerId = data.ownerId ?? user.userid
  let ownerName = data.ownerName
  let ownerAvatar = data.ownerAvatar
  if (!ownerName && ownerId !== user.userid) {
    const resolved = await resolveUsers([ownerId], token)
    ownerName = resolved[ownerId]?.nickname
    ownerAvatar = resolved[ownerId]?.avatar
  }

  try {
    const plan = createPlan(
      {
        ...data,
        ownerId,
        ownerName: ownerName || user.nickname,
        ownerAvatar: ownerAvatar ?? user.avatar ?? '',
      },
      user,
    )
    return Response.json({ plan }, { status: 201 })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleGetPlan(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const plan = getPlanById(id, true)
  if (!plan) return notFound('测试计划不存在')
  return Response.json({ plan })
}

export async function handleUpdatePlan(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updatePlanSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  try {
    const plan = updatePlan(id, parsed.data)
    if (!plan) return notFound('测试计划不存在')
    return Response.json({ plan })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleDeletePlan(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const ok = deletePlan(id)
  if (!ok) return notFound('测试计划不存在')
  return Response.json({ ok: true })
}

export async function handleUpdatePlanItem(
  request: Request,
  planId: string,
  itemId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updatePlanItemSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const nowIso = new Date().toISOString()
  const linkedBugs = parsed.data.linkedBugs?.map((b) => ({
    ...b,
    linkedAt: b.linkedAt || nowIso,
    syncedAt: b.syncedAt ?? nowIso,
  }))

  const updated = updatePlanItem(
    planId,
    itemId,
    {
      status: parsed.data.status,
      actualResult: parsed.data.actualResult,
      stepResults: parsed.data.stepResults,
      linkedBugs,
    },
    user,
  )
  if (!updated) return notFound('测试计划或用例执行项不存在')
  return Response.json(updated)
}

export async function handleSyncPlanBugs(
  request: Request,
  planId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const plan = getPlanById(planId, true)
  if (!plan) return notFound('测试计划不存在')

  const taskIds = new Set<number>()
  for (const item of plan.items ?? []) {
    for (const b of item.linkedBugs) {
      if (b.taskId > 0) taskIds.add(b.taskId)
    }
  }

  const token = tokenFrom(request)
  const syncedMap = new Map<number, { title: string; completed: boolean }>()

  if (taskIds.size > 0) {
    // 优先拉取项目任务列表批量匹配，未命中再按 taskId 单查
    const projectTasks = await fetchDooTaskTasks(token, {
      projectId: plan.projectId,
    })
    for (const t of projectTasks) {
      if (taskIds.has(t.id)) {
        syncedMap.set(t.id, { title: t.name, completed: t.completed })
      }
    }
    const missing = Array.from(taskIds).filter((id) => !syncedMap.has(id))
    await Promise.all(
      missing.map(async (tid) => {
        const res = await fetchDooTaskTasks(token, { taskId: tid })
        const found = res[0]
        if (found) {
          syncedMap.set(tid, { title: found.name, completed: found.completed })
        }
      }),
    )
  }

  const refreshed = updatePlanItemBugsSynced(planId, syncedMap) ?? plan
  return Response.json({
    plan: refreshed,
    syncedCount: syncedMap.size,
  })
}

export async function handleExportPlanReport(
  request: Request,
  planId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const plan = getPlanById(planId, true)
  if (!plan) return notFound('测试计划不存在')

  const url = new URL(request.url)
  const body =
    (await readJson<{ format?: 'xlsx' | 'csv' }>(request)) ?? {}
  const format =
    url.searchParams.get('format') === 'csv' || body.format === 'csv'
      ? 'csv'
      : 'xlsx'

  const items = plan.items ?? []
  const safeVer = plan.version.replace(/[^a-zA-Z0-9._-]/g, '_')
  const dateStr = new Date().toISOString().slice(0, 10)

  if (format === 'csv') {
    const csv = buildQualityReportCsv(plan, items)
    const filename = `qa-report-${safeVer}-${dateStr}.csv`
    const dlToken = createShortCsvDownloadToken(csv, filename)
    return Response.json({
      url: `/apps/test-hub/api/downloads/${dlToken}`,
      filename,
      count: items.length,
      format: 'csv',
    })
  }

  const xlsxBuf = await buildQualityReportXlsx(plan, items)
  const filename = `qa-report-${safeVer}-${dateStr}.xlsx`
  const dlToken = createShortXlsxDownloadToken(xlsxBuf, filename)
  return Response.json({
    url: `/apps/test-hub/api/downloads/${dlToken}`,
    filename,
    count: items.length,
    format: 'xlsx',
  })
}

export async function handleNotifyPlanReport(
  request: Request,
  planId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const plan = getPlanById(planId, true)
  if (!plan) return notFound('测试计划不存在')

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = notifyPlanSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const { dialogIds, userIds, note } = parsed.data
  if (dialogIds.length === 0 && userIds.length === 0) {
    return badRequest('请至少选择一个目标群组或接收成员')
  }

  const token = tokenFrom(request)
  const markdown = buildQualityReportMarkdown(plan, note)

  let sentGroups = 0
  let sentUsers = 0
  const errors: Array<string> = []

  for (const dialogId of Array.from(new Set(dialogIds))) {
    const res = await sendBotCardToGroup(dialogId, markdown, token)
    if (res.ok) sentGroups += 1
    else if (res.error) errors.push(`群#${dialogId}: ${res.error}`)
  }

  for (const uid of Array.from(new Set(userIds))) {
    const res = await sendBotCardToUser(uid, markdown, token)
    if (res.ok) sentUsers += 1
    else if (res.error) errors.push(`成员#${uid}: ${res.error}`)
  }

  return Response.json({
    ok: sentGroups + sentUsers > 0,
    sentGroups,
    sentUsers,
    errors,
    markdown,
  })
}

export async function handleTogglePlanShare(
  request: Request,
  planId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = (await readJson<{ enabled?: boolean }>(request)) ?? {}
  const enabled = body.enabled !== false
  const plan = togglePlanPublicShare(planId, enabled)
  if (!plan) return notFound('测试计划不存在')

  return Response.json({
    plan,
    publicUrl: plan.publicToken
      ? `/apps/test-hub/api/public/reports/${plan.publicToken}`
      : null,
  })
}

// ---- Quality Reports Summary ----

export async function handleGetReportsSummary(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const projectIdRaw = url.searchParams.get('projectId')
  const projectId =
    projectIdRaw && projectIdRaw !== 'all' ? Number(projectIdRaw) : null
  const planId = url.searchParams.get('planId') || null

  const summary = getQualityReportSummary({ projectId, planId })
  return Response.json(summary)
}

// ---- Short-lived Authenticated Downloads ----

export async function handleDownloadByToken(token: string): Promise<Response> {
  const entry = consumeShortDownloadToken(token)
  if (!entry) {
    return notFound('下载链接已过期或已使用，请重新导出')
  }

  const encodedName = encodeURIComponent(entry.filename)
  if (entry.kind === 'csv') {
    return new Response(entry.csvContent ?? '', {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${entry.filename}"; filename*=UTF-8''${encodedName}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  return new Response(new Uint8Array(entry.buffer ?? Buffer.alloc(0)), {
    status: 200,
    headers: {
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${entry.filename}"; filename*=UTF-8''${encodedName}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

// ---- Public Sanitized Quality Report ----

export async function handleGetPublicReport(token: string): Promise<Response> {
  const report = getPublicReportByToken(token)
  if (!report) {
    return notFound('公开质检报告不存在或已关闭分享')
  }
  return Response.json(
    { report },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  )
}
