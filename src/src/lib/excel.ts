import {
  CASE_TYPE_LABEL_ZH,
  EXECUTION_STATUS_LABEL_ZH,
  VERDICT_LABEL_ZH,
  autoCols,
  csvCell,
  normalizeSteps,
  normalizeTags,
} from '#/lib/domain'
import type {
  CasePriority,
  CaseType,
  ImportPreviewResult,
  ParsedImportRow,
  TestCase,
  TestPlan,
  TestPlanItem,
} from '#/lib/types'

async function loadXlsx(): Promise<typeof import('xlsx')> {
  const mod = (await import('xlsx')) as unknown as Record<string, unknown>
  return (mod.default ?? mod) as typeof import('xlsx')
}

function formatStepsToText(steps: Array<{ action: string; expected: string }>): {
  actionsText: string
  expectedText: string
} {
  if (!steps.length) return { actionsText: '', expectedText: '' }
  return {
    actionsText: steps.map((s, i) => `${i + 1}. ${s.action}`).join('\n'),
    expectedText: steps.map((s, i) => `${i + 1}. ${s.expected}`).join('\n'),
  }
}

function parseLinesToSteps(
  actionsRaw: string,
  expectedRaw: string,
): Array<{ action: string; expected: string }> {
  const stripNum = (s: string) => s.replace(/^\s*\d+[\.\)、\s]+/, '').trim()
  const actions = actionsRaw
    .split(/\r?\n/)
    .map(stripNum)
    .filter(Boolean)
  const expecteds = expectedRaw
    .split(/\r?\n/)
    .map(stripNum)
    .filter(Boolean)

  const count = Math.max(actions.length, expecteds.length)
  if (count === 0) return []
  const out: Array<{ action: string; expected: string }> = []
  for (let i = 0; i < count; i += 1) {
    out.push({
      action: actions[i] ?? '',
      expected: expecteds[i] ?? '',
    })
  }
  return out
}

function normalizePriority(raw: string): CasePriority {
  const v = raw.trim().toUpperCase()
  if (v === 'P0' || v === '高' || v === 'URGENT' || v === 'CRITICAL') return 'P0'
  if (v === 'P1' || v === '中高' || v === 'HIGH') return 'P1'
  if (v === 'P2' || v === '中' || v === 'MEDIUM') return 'P2'
  if (v === 'P3' || v === '低' || v === 'LOW') return 'P3'
  return 'P1'
}

function normalizeCaseType(raw: string): CaseType {
  const v = raw.trim().toLowerCase()
  if (v.includes('接口') || v === 'api') return 'api'
  if (v.includes('性能') || v.includes('perf')) return 'performance'
  if (v.includes('安全') || v.includes('sec')) return 'security'
  if (v.includes('兼容') || v.includes('compat')) return 'compatibility'
  return 'functional'
}

/** 生成标准 .xlsx 测试用例导入模板 */
export async function buildCaseTemplateXlsx(): Promise<Buffer> {
  const XLSX = await loadXlsx()
  const wb = XLSX.utils.book_new()

  const templateAoa: Array<Array<string | number>> = [
    [
      '所属模块',
      '用例标题',
      '优先级',
      '用例类型',
      '前置条件',
      '操作步骤',
      '预期结果',
      '标签',
    ],
    [
      '用户认证 / 登录',
      '手机号验证码正常登录',
      'P0',
      '功能测试',
      '手机号已注册且短信通道正常',
      '1. 输入手机号并点击获取验证码\n2. 输入收到的 6 位验证码并点击登录',
      '1. 60 秒内收到短信验证码\n2. 登录成功并进入工作台首页',
      '冒烟,登录',
    ],
    [
      '订单支付',
      '超时未支付订单自动关闭并释放库存',
      'P1',
      '接口测试',
      '商品 SKU 库存为 10，下单锁库存 1 件',
      '1. 创建订单但不发起支付\n2. 等待 15 分钟超时任务触发',
      '1. 订单状态变更为「已关闭」\n2. 商品可用库存恢复为 10',
      '订单,库存',
    ],
  ]

  const guideAoa: Array<Array<string | number>> = [
    ['字段名称', '是否必填', '填报说明'],
    ['所属模块', '选填', '支持用「 / 」表示多级模块路径，如「用户认证 / 登录」；留空则导入到所选目标模块'],
    ['用例标题', '必填', '简明描述验证场景，不超过 200 字'],
    ['优先级', '选填', '支持 P0 / P1 / P2 / P3（默认 P1）'],
    ['用例类型', '选填', '功能测试 / 接口测试 / 性能测试 / 安全测试 / 兼容性测试（默认功能测试）'],
    ['前置条件', '选填', '执行用例前需具备的账号、数据或环境条件'],
    ['操作步骤', '选填', '多条步骤按换行分隔（如 1. ...\\n2. ...），系统自动拆分为结构化步骤'],
    ['预期结果', '选填', '与操作步骤逐行对应，按换行分隔'],
    ['标签', '选填', '多个标签用英文或中文逗号分隔，如：冒烟,回归'],
  ]

  const wsTemplate = XLSX.utils.aoa_to_sheet(templateAoa)
  wsTemplate['!cols'] = autoCols(templateAoa, 12, 50)
  XLSX.utils.book_append_sheet(wb, wsTemplate, '测试用例模板')

  const wsGuide = XLSX.utils.aoa_to_sheet(guideAoa)
  wsGuide['!cols'] = autoCols(guideAoa, 14, 62)
  XLSX.utils.book_append_sheet(wb, wsGuide, '填写说明')

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return Buffer.from(out)
}

/** 导出项目测试用例库为真 .xlsx */
export async function buildCasesExportXlsx(
  cases: Array<TestCase>,
  projectName: string,
): Promise<Buffer> {
  const XLSX = await loadXlsx()
  const wb = XLSX.utils.book_new()

  const aoa: Array<Array<string | number>> = [
    [
      '用例编号',
      '所属模块',
      '用例标题',
      '优先级',
      '用例类型',
      '前置条件',
      '操作步骤',
      '预期结果',
      '负责人',
      '标签',
      '更新时间',
    ],
  ]

  for (const c of cases) {
    const { actionsText, expectedText } = formatStepsToText(c.steps)
    aoa.push([
      c.caseCode,
      c.modulePath || c.moduleName || '未分组',
      c.title,
      c.priority,
      CASE_TYPE_LABEL_ZH[c.caseType] ?? c.caseType,
      c.preconditions,
      actionsText,
      expectedText,
      c.ownerName,
      c.tags.join(', '),
      c.updatedAt.slice(0, 19).replace('T', ' '),
    ])
  }

  const wsCases = XLSX.utils.aoa_to_sheet(aoa)
  wsCases['!cols'] = autoCols(aoa, 10, 52)
  XLSX.utils.book_append_sheet(wb, wsCases, '测试用例库')

  const summaryAoa: Array<Array<string | number>> = [
    ['项目名称', projectName || '未命名项目'],
    ['导出时间', new Date().toISOString().slice(0, 19).replace('T', ' ')],
    ['用例总数', cases.length],
    ['P0 数量', cases.filter((c) => c.priority === 'P0').length],
    ['P1 数量', cases.filter((c) => c.priority === 'P1').length],
    ['P2 数量', cases.filter((c) => c.priority === 'P2').length],
    ['P3 数量', cases.filter((c) => c.priority === 'P3').length],
  ]
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa)
  wsSummary['!cols'] = autoCols(summaryAoa, 14, 48)
  XLSX.utils.book_append_sheet(wb, wsSummary, '用例库统计')

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return Buffer.from(out)
}

/** 导出项目测试用例库为 CSV（兼容 ?format=csv） */
export function buildCasesExportCsv(cases: Array<TestCase>): string {
  const headers = [
    '用例编号',
    '所属模块',
    '用例标题',
    '优先级',
    '用例类型',
    '前置条件',
    '操作步骤',
    '预期结果',
    '负责人',
    '标签',
  ]
  const lines = [headers.map(csvCell).join(',')]
  for (const c of cases) {
    const { actionsText, expectedText } = formatStepsToText(c.steps)
    lines.push(
      [
        c.caseCode,
        c.modulePath || c.moduleName || '未分组',
        c.title,
        c.priority,
        CASE_TYPE_LABEL_ZH[c.caseType] ?? c.caseType,
        c.preconditions,
        actionsText,
        expectedText,
        c.ownerName,
        c.tags.join(', '),
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return `\uFEFF${lines.join('\r\n')}`
}

/** 解析上传的 .xlsx / .csv 测试用例文件并返回预览数据 */
export async function parseCasesImportFile(
  buffer: Buffer,
  filename: string,
): Promise<ImportPreviewResult> {
  const XLSX = await loadXlsx()
  const wb = XLSX.read(buffer, { type: 'buffer' })
  const firstSheetName = wb.SheetNames[0]
  if (!firstSheetName) {
    throw new Error('文件中未找到任何工作表')
  }
  const sheet = wb.Sheets[firstSheetName]
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  })

  if (rawRows.length === 0) {
    throw new Error('工作表内容为空，请使用标准模板填写测试用例后重试')
  }

  const maxRows = 500
  const sliced = rawRows.slice(0, maxRows)

  const pick = (row: Record<string, unknown>, keys: Array<string>): string => {
    for (const key of keys) {
      for (const [k, v] of Object.entries(row)) {
        if (k.trim().toLowerCase() === key.toLowerCase()) {
          return String(v ?? '').trim()
        }
      }
    }
    return ''
  }

  const parsedRows: Array<ParsedImportRow> = sliced.map((row, idx) => {
    const rowNumber = idx + 2
    const modulePath = pick(row, ['所属模块', '模块', 'module', 'modulePath'])
    const title = pick(row, ['用例标题', '标题', 'title', '名称'])
    const priorityRaw = pick(row, ['优先级', 'priority', '等级'])
    const typeRaw = pick(row, ['用例类型', '类型', 'type', 'caseType'])
    const preconditions = pick(row, ['前置条件', 'preconditions', '前提'])
    const actionsRaw = pick(row, ['操作步骤', '步骤', 'steps', 'actions'])
    const expectedRaw = pick(row, ['预期结果', '预期', 'expected'])
    const tagsRaw = pick(row, ['标签', 'tags'])

    const errors: Array<string> = []
    if (!title) {
      errors.push('缺少必填字段「用例标题」')
    } else if (title.length > 200) {
      errors.push('用例标题不能超过 200 字符')
    }

    const steps = normalizeSteps(parseLinesToSteps(actionsRaw, expectedRaw))
    return {
      rowNumber,
      modulePath,
      title,
      priority: normalizePriority(priorityRaw),
      caseType: normalizeCaseType(typeRaw),
      preconditions,
      steps,
      tags: normalizeTags(tagsRaw),
      valid: errors.length === 0,
      errors,
    }
  })

  const validRows = parsedRows.filter((r) => r.valid).length
  return {
    filename,
    totalRows: parsedRows.length,
    validRows,
    invalidRows: parsedRows.length - validRows,
    rows: parsedRows,
  }
}

/** 导出真 Excel（.xlsx）发版测试报告（双工作表：测试计划总览 + 用例执行明细与关联 Bug） */
export async function buildQualityReportXlsx(
  plan: TestPlan,
  items: Array<TestPlanItem>,
): Promise<Buffer> {
  const XLSX = await loadXlsx()
  const wb = XLSX.utils.book_new()

  const s = plan.stats
  const overviewAoa: Array<Array<string | number>> = [
    ['指标项', '数值 / 详情'],
    ['测试计划名称', plan.title],
    ['关联项目', plan.projectName || `项目 #${plan.projectId}`],
    ['发版版本号', plan.version],
    ['计划负责人', plan.ownerName || '-'],
    ['截止日期', plan.dueDate || '-'],
    ['发版质检结论', VERDICT_LABEL_ZH[s.verdict] ?? s.verdict],
    ['结论依据', s.verdictReason],
    ['总用例数', s.total],
    ['已执行数', `${s.executed}（${s.executionRate}%）`],
    ['通过（Passed）', s.passed],
    ['失败（Failed）', s.failed],
    ['阻塞（Blocked）', s.blocked],
    ['跳过（Skipped）', s.skipped],
    ['未测（Untested）', s.untested],
    ['通过率', `${s.passRate}%`],
    ['未解决 P0 失败/阻塞', `${s.p0FailedCount} 失败 / ${s.p0BlockedCount} 阻塞`],
    ['关联缺陷总数', s.linkedBugCount],
    ['未关闭缺陷数', s.unresolvedBugCount],
    ['报告导出时间', new Date().toISOString().slice(0, 19).replace('T', ' ')],
  ]

  const detailAoa: Array<Array<string | number>> = [
    [
      '用例编号',
      '所属模块',
      '用例标题',
      '优先级',
      '用例类型',
      '执行状态',
      '实际结果与备注',
      '关联 Bug 任务',
      '执行人',
      '执行时间',
    ],
  ]

  for (const item of items) {
    const bugsText =
      item.linkedBugs.length > 0
        ? item.linkedBugs
            .map(
              (b) =>
                `#${b.taskId} ${b.title} [${b.completed ? '已完成' : '处理中'}]`,
            )
            .join('\n')
        : ''
    detailAoa.push([
      item.caseCode,
      item.modulePath || item.moduleName || '未分组',
      item.title,
      item.priority,
      CASE_TYPE_LABEL_ZH[item.caseType] ?? item.caseType,
      EXECUTION_STATUS_LABEL_ZH[item.status] ?? item.status,
      item.actualResult,
      bugsText,
      item.executedByName || '-',
      item.executedAt ? item.executedAt.slice(0, 19).replace('T', ' ') : '-',
    ])
  }

  const wsOverview = XLSX.utils.aoa_to_sheet(overviewAoa)
  wsOverview['!cols'] = autoCols(overviewAoa, 18, 56)
  XLSX.utils.book_append_sheet(wb, wsOverview, '测试计划总览')

  const wsDetails = XLSX.utils.aoa_to_sheet(detailAoa)
  wsDetails['!cols'] = autoCols(detailAoa, 12, 52)
  XLSX.utils.book_append_sheet(wb, wsDetails, '用例执行明细与关联 Bug')

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return Buffer.from(out)
}

/** CSV 兼容导出发版测试报告（?format=csv） */
export function buildQualityReportCsv(
  plan: TestPlan,
  items: Array<TestPlanItem>,
): string {
  const headers = [
    '测试计划',
    '版本号',
    '用例编号',
    '所属模块',
    '用例标题',
    '优先级',
    '执行状态',
    '实际结果',
    '关联 Bug',
    '执行人',
  ]
  const lines = [headers.map(csvCell).join(',')]
  for (const item of items) {
    const bugsText = item.linkedBugs
      .map((b) => `#${b.taskId} ${b.title}(${b.completed ? '已完成' : '处理中'})`)
      .join('; ')
    lines.push(
      [
        plan.title,
        plan.version,
        item.caseCode,
        item.modulePath || item.moduleName || '未分组',
        item.title,
        item.priority,
        EXECUTION_STATUS_LABEL_ZH[item.status] ?? item.status,
        item.actualResult,
        bugsText,
        item.executedByName,
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return `\uFEFF${lines.join('\r\n')}`
}
