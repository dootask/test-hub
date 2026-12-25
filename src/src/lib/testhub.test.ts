import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { resetDbForTesting } from '#/lib/db'
import { DEMO_PROJECT_ID } from '#/lib/domain'
import { setServerMocksForTesting } from '#/lib/dootask-server'
import {
  handleBatchCases,
  handleCaseImportCommit,
  handleCaseImportPreview,
  handleCaseTemplateDownload,
  handleCreateCase,
  handleCreateModule,
  handleCreatePlan,
  handleDeleteModule,
  handleDownloadByToken,
  handleDuplicateCase,
  handleExportCases,
  handleExportPlanReport,
  handleGetMe,
  handleGetPlan,
  handleGetPublicReport,
  handleGetReportsSummary,
  handleListCases,
  handleListModules,
  handleListPlans,
  handleNotifyPlanReport,
  handleSyncPlanBugs,
  handleTogglePlanShare,
  handleUpdateCase,
  handleUpdatePlanItem,
} from '#/lib/handlers/testhub'

const VALID_TOKEN = 'dta_valid_qa_token'

function authedRequest(
  url: string,
  init?: RequestInit & { token?: string | null },
): Request {
  const headers = new Headers(init?.headers)
  const token = init?.token === undefined ? VALID_TOKEN : init.token
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  return new Request(url, { ...init, headers })
}

function jsonReq(
  url: string,
  method: string,
  body: unknown,
  token: string | null = VALID_TOKEN,
): Request {
  return authedRequest(url, {
    method,
    token,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  resetDbForTesting({ seed: true })
  setServerMocksForTesting({
    tokenVerifier: async (token) => {
      if (token === VALID_TOKEN) {
        return {
          userid: 101,
          nickname: '林质检',
          email: 'qa@company.com',
          avatar: '/uploads/qa.png',
          identity: ['admin'],
        }
      }
      return null
    },
    projectsFetcher: async () => [
      { id: 501, name: '电商交易核心系统' },
      { id: 502, name: '企业开放平台 API' },
    ],
    taskFetcher: async (_token, params) => {
      if (params.taskId === 8801 || params.projectId === DEMO_PROJECT_ID) {
        return [
          {
            id: 8801,
            projectId: DEMO_PROJECT_ID,
            name: '[Bug] 支付回调高并发窗口重复发放权益（已修复）',
            completeAt: '2026-12-25 10:00:00',
            completed: true,
          },
        ]
      }
      return []
    },
    groupsFetcher: async () => [
      { id: 3001, name: 'v2.5 发版质检群', type: 'group', people: 16 },
    ],
    messageSender: async () => ({ ok: true }),
  })
})

afterEach(() => {
  setServerMocksForTesting({
    tokenVerifier: null,
    projectsFetcher: null,
    taskFetcher: null,
    groupsFetcher: null,
    messageSender: null,
  })
})

describe('Authentication & Security Boundaries', () => {
  it('returns HTTP 401 on all internal APIs when Bearer token is missing or invalid', async () => {
    const endpoints = [
      () => handleGetMe(authedRequest('http://localhost/api/me', { token: null })),
      () =>
        handleListCases(
          authedRequest('http://localhost/api/cases?projectId=90001', {
            token: null,
          }),
        ),
      () =>
        handleListPlans(
          authedRequest('http://localhost/api/plans', { token: null }),
        ),
      () =>
        handleGetReportsSummary(
          authedRequest('http://localhost/api/reports/summary', {
            token: 'dta_invalid_token',
          }),
        ),
      () =>
        handleCaseTemplateDownload(
          authedRequest('http://localhost/api/cases/template', {
            method: 'POST',
            token: null,
          }),
        ),
    ]

    for (const call of endpoints) {
      const res = await call()
      expect(res.status).toBe(401)
    }
  })

  it('exposes only sanitized fields on /api/public/reports/:token without requiring Bearer auth', async () => {
    const toggleRes = await handleTogglePlanShare(
      jsonReq('http://localhost/api/plans/plan_demo_v250/share', 'POST', {
        enabled: true,
      }),
      'plan_demo_v250',
    )
    expect(toggleRes.status).toBe(200)
    const toggleData = (await toggleRes.json()) as {
      plan: { publicToken: string }
    }
    const pubToken = toggleData.plan.publicToken
    expect(pubToken).toBeTruthy()

    const pubRes = await handleGetPublicReport(pubToken)
    expect(pubRes.status).toBe(200)
    const pubBody = (await pubRes.json()) as { report: Record<string, unknown> }
    expect(pubBody.report.title).toBe('v2.5.0 发版回归测试')
    expect(pubBody.report.version).toBe('v2.5.0')
    expect(pubBody.report.stats).toBeTruthy()
    expect(pubBody.report.moduleHealth).toBeTruthy()
    // 严格不含用户敏感信息或原始执行明细备注
    expect(pubBody.report.ownerId).toBeUndefined()
    expect(pubBody.report.ownerName).toBeUndefined()
    expect(pubBody.report.items).toBeUndefined()

    // 关闭分享后立刻返回 404
    await handleTogglePlanShare(
      jsonReq('http://localhost/api/plans/plan_demo_v250/share', 'POST', {
        enabled: false,
      }),
      'plan_demo_v250',
    )
    const closedRes = await handleGetPublicReport(pubToken)
    expect(closedRes.status).toBe(404)
  })
})

describe('Demo Seed, Project Isolation, Case CRUD & Batch Operations', () => {
  it('seeds 1 multi-level module tree (8 test cases) and 1 active release plan with P0 block verdict', async () => {
    const casesRes = await handleListCases(
      authedRequest(
        `http://localhost/api/cases?projectId=${DEMO_PROJECT_ID}`,
      ),
    )
    expect(casesRes.status).toBe(200)
    const casesData = (await casesRes.json()) as {
      items: Array<{ caseCode: string }>
      modules: Array<{ id: string; parentId: string | null }>
    }
    expect(casesData.items.length).toBe(8)
    expect(casesData.items[0].caseCode).toBe('TC-001')
    expect(casesData.modules.some((m) => m.parentId !== null)).toBe(true)

    const planRes = await handleGetPlan(
      authedRequest('http://localhost/api/plans/plan_demo_v250'),
      'plan_demo_v250',
    )
    expect(planRes.status).toBe(200)
    const { plan } = (await planRes.json()) as {
      plan: {
        stats: {
          total: number
          passed: number
          failed: number
          blocked: number
          untested: number
          p0FailedCount: number
          verdict: string
        }
      }
    }
    expect(plan.stats.total).toBe(8)
    expect(plan.stats.passed).toBe(4)
    expect(plan.stats.failed).toBe(1)
    expect(plan.stats.blocked).toBe(1)
    expect(plan.stats.untested).toBe(2)
    expect(plan.stats.p0FailedCount).toBe(1)
    expect(plan.stats.verdict).toBe('block')
  })

  it('isolates modules and test cases by project, supports duplicate and batch operations', async () => {
    const modRes = await handleCreateModule(
      jsonReq('http://localhost/api/modules', 'POST', {
        projectId: 501,
        name: '下单引擎',
      }),
    )
    expect(modRes.status).toBe(201)
    const { module: rootMod } = (await modRes.json()) as {
      module: { id: string }
    }

    const subModRes = await handleCreateModule(
      jsonReq('http://localhost/api/modules', 'POST', {
        projectId: 501,
        parentId: rootMod.id,
        name: '库存预占',
      }),
    )
    expect(subModRes.status).toBe(201)
    const { module: subMod } = (await subModRes.json()) as {
      module: { id: string }
    }

    const createRes = await handleCreateCase(
      jsonReq('http://localhost/api/cases', 'POST', {
        projectId: 501,
        moduleId: subMod.id,
        title: '高并发秒杀防超卖校验',
        priority: 'P0',
        caseType: 'performance',
        steps: [
          { action: '100 并发请求扣减最后 1 件库存', expected: '仅 1 个请求成功，其余返回库存不足' },
        ],
        tags: ['秒杀', '高并发'],
      }),
    )
    expect(createRes.status).toBe(201)
    const { testCase: c1 } = (await createRes.json()) as {
      testCase: { id: string; caseCode: string; modulePath: string }
    }
    expect(c1.caseCode).toBe('TC-001')
    expect(c1.modulePath).toBe('下单引擎 / 库存预占')

    // 快速复制
    const dupRes = await handleDuplicateCase(
      authedRequest(`http://localhost/api/cases/${c1.id}/duplicate`, {
        method: 'POST',
      }),
      c1.id,
    )
    expect(dupRes.status).toBe(201)
    const { testCase: c2 } = (await dupRes.json()) as {
      testCase: { id: string; caseCode: string; title: string }
    }
    expect(c2.caseCode).toBe('TC-002')
    expect(c2.title).toContain('副本')

    // 批量修改优先级 & 移动模块
    const batchPrio = await handleBatchCases(
      jsonReq('http://localhost/api/cases/batch', 'POST', {
        projectId: 501,
        ids: [c1.id, c2.id],
        action: 'update_priority',
        priority: 'P2',
      }),
    )
    expect(batchPrio.status).toBe(200)
    expect(((await batchPrio.json()) as { affected: number }).affected).toBe(2)

    // 项目 502 不应看到项目 501 的用例
    const p502Res = await handleListCases(
      authedRequest('http://localhost/api/cases?projectId=502'),
    )
    const p502Data = (await p502Res.json()) as { items: Array<unknown> }
    expect(p502Data.items.length).toBe(0)

    // 删除子模块后，用例自动归属上级模块
    const delModRes = await handleDeleteModule(
      authedRequest(`http://localhost/api/modules/${subMod.id}`, {
        method: 'DELETE',
      }),
      subMod.id,
    )
    expect(delModRes.status).toBe(200)
    const mods501 = (await (
      await handleListModules(
        authedRequest('http://localhost/api/modules?projectId=501'),
      )
    ).json()) as { items: Array<{ id: string; caseCount: number }> }
    expect(mods501.items.find((m) => m.id === rootMod.id)?.caseCount).toBe(2)

    // 批量删除
    const batchDel = await handleBatchCases(
      jsonReq('http://localhost/api/cases/batch', 'POST', {
        projectId: 501,
        ids: [c1.id, c2.id],
        action: 'delete',
      }),
    )
    expect(batchDel.status).toBe(200)
  })
})

describe('Excel (.xlsx) Template, Security Import Validation & Export', () => {
  it('generates valid .xlsx template with one-time download link, parses import and rejects malicious files', async () => {
    // 1. 模板下载 + 一次性短链消费
    const tplRes = await handleCaseTemplateDownload(
      authedRequest('http://localhost/api/cases/template', { method: 'POST' }),
    )
    expect(tplRes.status).toBe(200)
    const tplJson = (await tplRes.json()) as { url: string; filename: string }
    const token = tplJson.url.split('/').pop()!

    const dlRes = await handleDownloadByToken(token)
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('content-type')).toContain('spreadsheetml')
    const buf = Buffer.from(await dlRes.arrayBuffer())
    expect(buf[0]).toBe(0x50) // 'P'
    expect(buf[1]).toBe(0x4b) // 'K'

    const wb = XLSX.read(buf, { type: 'buffer' })
    expect(wb.SheetNames).toEqual(['测试用例模板', '填写说明'])

    // 同一短链二次消费返回 404
    const dlAgain = await handleDownloadByToken(token)
    expect(dlAgain.status).toBe(404)

    // 2. 拦截恶意文件（.svg / .html / 伪造 .xlsx）
    for (const [fname, content, mime] of [
      ['xss.svg', '<svg onload=alert(1)></svg>', 'image/svg+xml'],
      ['evil.html', '<html><script>alert(1)</script></html>', 'text/html'],
      ['fake.xlsx', '<html>not a zip file</html>', 'application/octet-stream'],
    ] as const) {
      const form = new FormData()
      form.append('file', new File([content], fname, { type: mime }))
      const badRes = await handleCaseImportPreview(
        authedRequest('http://localhost/api/cases/import-preview', {
          method: 'POST',
          body: form,
        }),
      )
      expect(badRes.status).toBe(400)
    }

    // 3. 上传合法 .xlsx 模板进行预览并提交导入到项目 502
    const validForm = new FormData()
    validForm.append(
      'file',
      new File([buf], 'cases.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    )
    const previewRes = await handleCaseImportPreview(
      authedRequest('http://localhost/api/cases/import-preview', {
        method: 'POST',
        body: validForm,
      }),
    )
    expect(previewRes.status).toBe(200)
    const { preview } = (await previewRes.json()) as {
      preview: {
        validRows: number
        rows: Array<{
          valid: boolean
          modulePath: string
          title: string
          priority: string
          caseType: string
          preconditions: string
          steps: Array<{ action: string; expected: string }>
          tags: Array<string>
        }>
      }
    }
    expect(preview.validRows).toBe(2)

    const commitRes = await handleCaseImportCommit(
      jsonReq('http://localhost/api/cases/import-commit', 'POST', {
        projectId: 502,
        rows: preview.rows.filter((r) => r.valid),
      }),
    )
    expect(commitRes.status).toBe(201)
    const commitData = (await commitRes.json()) as { createdCount: number }
    expect(commitData.createdCount).toBe(2)

    // 4. 导出项目用例库 .xlsx 与 CSV 兼容
    const expXlsxRes = await handleExportCases(
      jsonReq('http://localhost/api/cases/export', 'POST', {
        projectId: 502,
        projectName: '企业开放平台 API',
      }),
    )
    expect(expXlsxRes.status).toBe(200)
    const expXlsxData = (await expXlsxRes.json()) as {
      url: string
      count: number
      format: string
    }
    expect(expXlsxData.count).toBe(2)
    expect(expXlsxData.format).toBe('xlsx')
    const expBuf = Buffer.from(
      await (
        await handleDownloadByToken(expXlsxData.url.split('/').pop()!)
      ).arrayBuffer(),
    )
    const expWb = XLSX.read(expBuf, { type: 'buffer' })
    expect(expWb.SheetNames).toContain('测试用例库')

    const expCsvRes = await handleExportCases(
      jsonReq('http://localhost/api/cases/export?format=csv', 'POST', {
        projectId: 502,
      }),
    )
    expect(expCsvRes.status).toBe(200)
    const expCsvData = (await expCsvRes.json()) as {
      url: string
      format: string
    }
    expect(expCsvData.format).toBe('csv')
  })
})

describe('Test Plan Snapshot Isolation, Bug Sync, Quality Report & Bot Push', () => {
  it('freezes immutable case snapshots, syncs DooTask bugs, exports 2-sheet report, and pushes bot card with deep link', async () => {
    // 1. 创建新测试计划快照
    const createPlanRes = await handleCreatePlan(
      jsonReq('http://localhost/api/plans', 'POST', {
        projectId: DEMO_PROJECT_ID,
        projectName: '演示项目',
        title: 'v2.6.0 冒烟验证',
        version: 'v2.6.0',
        selectionMode: 'priorities',
        priorities: ['P0'],
      }),
    )
    expect(createPlanRes.status).toBe(201)
    const { plan: createdPlan } = (await createPlanRes.json()) as {
      plan: {
        id: string
        items: Array<{ id: string; sourceCaseId: string; title: string }>
      }
    }
    expect(createdPlan.items.length).toBe(3) // TC-001, TC-003, TC-006 are P0
    const firstSnap = createdPlan.items[0]

    // 2. 修改用例库原用例标题 -> 验证历史计划快照不被破坏
    await handleUpdateCase(
      jsonReq(
        `http://localhost/api/cases/${firstSnap.sourceCaseId}`,
        'PATCH',
        { title: '【已修改的新标题】不应污染历史轮次' },
      ),
      firstSnap.sourceCaseId,
    )
    const recheckPlan = (await (
      await handleGetPlan(
        authedRequest(`http://localhost/api/plans/${createdPlan.id}`),
        createdPlan.id,
      )
    ).json()) as { plan: { items: Array<{ id: string; title: string }> } }
    expect(
      recheckPlan.plan.items.find((i) => i.id === firstSnap.id)?.title,
    ).toBe(firstSnap.title)

    // 3. 全部标记为 passed -> 发版结论转为 pass
    for (const item of createdPlan.items) {
      await handleUpdatePlanItem(
        jsonReq(
          `http://localhost/api/plans/${createdPlan.id}/items/${item.id}`,
          'PATCH',
          { status: 'passed', actualResult: '自动化与手工核对通过' },
        ),
        createdPlan.id,
        item.id,
      )
    }
    const passedPlan = (await (
      await handleGetPlan(
        authedRequest(`http://localhost/api/plans/${createdPlan.id}`),
        createdPlan.id,
      )
    ).json()) as {
      plan: { stats: { verdict: string; passRate: number } }
    }
    expect(passedPlan.plan.stats.verdict).toBe('pass')
    expect(passedPlan.plan.stats.passRate).toBe(100)

    // 4. 同步演示计划中的关联 Bug #8801 状态
    const syncRes = await handleSyncPlanBugs(
      authedRequest('http://localhost/api/plans/plan_demo_v250/sync-bugs', {
        method: 'POST',
      }),
      'plan_demo_v250',
    )
    expect(syncRes.status).toBe(200)
    const syncJson = (await syncRes.json()) as {
      syncedCount: number
      plan: {
        items: Array<{
          caseCode: string
          linkedBugs: Array<{ taskId: number; completed: boolean }>
        }>
      }
    }
    expect(syncJson.syncedCount).toBe(1)
    const tc003 = syncJson.plan.items.find((i) => i.caseCode === 'TC-003')
    expect(tc003?.linkedBugs[0].completed).toBe(true)

    // 5. 导出双工作表 .xlsx 发版测试报告
    const reportExpRes = await handleExportPlanReport(
      jsonReq('http://localhost/api/plans/plan_demo_v250/export', 'POST', {}),
      'plan_demo_v250',
    )
    expect(reportExpRes.status).toBe(200)
    const reportExpJson = (await reportExpRes.json()) as { url: string }
    const reportBuf = Buffer.from(
      await (
        await handleDownloadByToken(reportExpJson.url.split('/').pop()!)
      ).arrayBuffer(),
    )
    const reportWb = XLSX.read(reportBuf, { type: 'buffer' })
    expect(reportWb.SheetNames).toEqual([
      '测试计划总览',
      '用例执行明细与关联 Bug',
    ])

    // 6. 推送群机器人卡片（校验包含 .open-micro-app 深链）
    const sentMessages: Array<{
      targetType: string
      targetId: number
      text: string
    }> = []
    setServerMocksForTesting({
      messageSender: async (params) => {
        sentMessages.push(params)
        return { ok: true }
      },
    })

    const notifyRes = await handleNotifyPlanReport(
      jsonReq('http://localhost/api/plans/plan_demo_v250/notify', 'POST', {
        dialogIds: [3001],
        userIds: [101],
        note: '请优先跟进 P0 缺陷',
      }),
      'plan_demo_v250',
    )
    expect(notifyRes.status).toBe(200)
    const notifyJson = (await notifyRes.json()) as {
      ok: boolean
      sentGroups: number
      sentUsers: number
      markdown: string
    }
    expect(notifyJson.ok).toBe(true)
    expect(notifyJson.sentGroups).toBe(1)
    expect(notifyJson.sentUsers).toBe(1)
    expect(notifyJson.markdown).toContain('class="open-micro-app"')
    expect(notifyJson.markdown).toContain('data-app-id="test-hub"')
    expect(notifyJson.markdown).toContain('plan_demo_v250')
    expect(sentMessages.length).toBe(2)
  })
})
