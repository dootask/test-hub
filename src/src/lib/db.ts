import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  DEMO_PROJECT_ID,
  DEMO_PROJECT_NAME,
  addDaysToIsoDate,
  todayIsoDate,
} from '#/lib/domain'

const DB_SYMBOL = Symbol.for('test-hub.db.singleton')

function resolveDbPath(): string {
  if (process.env.TESTHUB_DB_PATH) {
    return process.env.TESTHUB_DB_PATH
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'test-hub.db')
  }
  return path.join(process.cwd(), 'data', 'test-hub.db')
}

function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS test_modules (
      id TEXT PRIMARY KEY,
      project_id INTEGER NOT NULL,
      parent_id TEXT REFERENCES test_modules(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_modules_project
      ON test_modules(project_id, parent_id, sort_order ASC);

    CREATE TABLE IF NOT EXISTS test_cases (
      id TEXT PRIMARY KEY,
      project_id INTEGER NOT NULL,
      case_code TEXT NOT NULL,
      title TEXT NOT NULL,
      module_id TEXT REFERENCES test_modules(id) ON DELETE SET NULL,
      priority TEXT NOT NULL DEFAULT 'P1',
      case_type TEXT NOT NULL DEFAULT 'functional',
      preconditions TEXT NOT NULL DEFAULT '',
      steps_json TEXT NOT NULL DEFAULT '[]',
      owner_id INTEGER NOT NULL DEFAULT 1,
      owner_name TEXT NOT NULL DEFAULT '',
      owner_avatar TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      created_by INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, case_code)
    );

    CREATE INDEX IF NOT EXISTS idx_cases_project_module
      ON test_cases(project_id, module_id, priority);

    CREATE TABLE IF NOT EXISTS test_plans (
      id TEXT PRIMARY KEY,
      project_id INTEGER NOT NULL,
      project_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT 'v1.0.0',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      owner_id INTEGER NOT NULL DEFAULT 1,
      owner_name TEXT NOT NULL DEFAULT '',
      owner_avatar TEXT NOT NULL DEFAULT '',
      due_date TEXT,
      public_token TEXT UNIQUE,
      created_by INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_plans_project_status
      ON test_plans(project_id, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS test_plan_items (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL REFERENCES test_plans(id) ON DELETE CASCADE,
      source_case_id TEXT,
      case_code TEXT NOT NULL,
      title TEXT NOT NULL,
      module_name TEXT NOT NULL DEFAULT '',
      module_path TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'P1',
      case_type TEXT NOT NULL DEFAULT 'functional',
      preconditions TEXT NOT NULL DEFAULT '',
      steps_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'untested',
      actual_result TEXT NOT NULL DEFAULT '',
      step_results_json TEXT NOT NULL DEFAULT '[]',
      linked_bugs_json TEXT NOT NULL DEFAULT '[]',
      executed_by INTEGER,
      executed_by_name TEXT NOT NULL DEFAULT '',
      executed_at TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_plan_items_plan_status
      ON test_plan_items(plan_id, status, sort_order ASC);

    CREATE TABLE IF NOT EXISTS sys_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}

function seedDemoDataIfEmpty(db: Database.Database): void {
  if (process.env.TESTHUB_SKIP_SEED === 'true') return

  const caseCnt = (
    db.prepare('SELECT COUNT(*) AS cnt FROM test_cases').get() as { cnt: number }
  ).cnt
  const planCnt = (
    db.prepare('SELECT COUNT(*) AS cnt FROM test_plans').get() as { cnt: number }
  ).cnt
  if (caseCnt > 0 || planCnt > 0) return

  const nowIso = new Date().toISOString()
  const today = todayIsoDate()
  const dueDate = addDaysToIsoDate(today, 3)

  const insertModule = db.prepare(`
    INSERT INTO test_modules (id, project_id, parent_id, name, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)

  const insertCase = db.prepare(`
    INSERT INTO test_cases (
      id, project_id, case_code, title, module_id, priority, case_type,
      preconditions, steps_json, owner_id, owner_name, owner_avatar,
      tags_json, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertPlan = db.prepare(`
    INSERT INTO test_plans (
      id, project_id, project_name, title, version, description, status,
      owner_id, owner_name, owner_avatar, due_date, public_token,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertItem = db.prepare(`
    INSERT INTO test_plan_items (
      id, plan_id, source_case_id, case_code, title, module_name, module_path,
      priority, case_type, preconditions, steps_json, tags_json,
      status, actual_result, step_results_json, linked_bugs_json,
      executed_by, executed_by_name, executed_at, sort_order, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const demoCases = [
    {
      id: 'tc_demo_001',
      code: 'TC-001',
      title: '账号密码正常登录并签发双 Token',
      moduleId: 'mod_demo_auth',
      moduleName: '用户认证',
      modulePath: '用户认证',
      priority: 'P0',
      caseType: 'functional',
      preconditions: '已存在启用状态的测试账号 qa_user@demo.com，密码符合复杂度策略。',
      steps: [
        { id: 's1', action: '打开登录页并输入正确邮箱与密码', expected: '输入框无格式报错，登录按钮可点击' },
        { id: 's2', action: '点击「登录」按钮', expected: '返回 HTTP 200，签发 AccessToken 与 RefreshToken 并进入工作台' },
        { id: 's3', action: '刷新当前页面', expected: '登录态保持有效，顶部正常展示用户信息' },
      ],
      ownerName: '陈欣（QA）',
      tags: ['冒烟', '登录', '核心链路'],
      execStatus: 'passed',
      actualResult: '登录及刷新保活均正常，Token 有效期与签名校验通过。',
      linkedBugs: [],
    },
    {
      id: 'tc_demo_002',
      code: 'TC-002',
      title: '连续 5 次密码错误触发账号锁定与风控告警',
      moduleId: 'mod_demo_auth_sso',
      moduleName: 'SSO 与多端登录',
      modulePath: '用户认证 / SSO 与多端登录',
      priority: 'P1',
      caseType: 'security',
      preconditions: '账号当前处于未锁定状态，风控阈值配置为 15 分钟内失败 5 次锁定。',
      steps: [
        { id: 's1', action: '连续 4 次提交错误密码', expected: '每次提示「密码错误」并告知剩余尝试次数' },
        { id: 's2', action: '第 5 次提交错误密码', expected: '返回 429 锁定提示，禁止继续登录 15 分钟' },
        { id: 's3', action: '立即使用正确密码尝试登录', expected: '依然被拦截并保持锁定提示' },
      ],
      ownerName: '陈欣（QA）',
      tags: ['风控', '安全'],
      execStatus: 'passed',
      actualResult: '第 5 次失败后准确触发 15 分钟冷却，审计日志已落库。',
      linkedBugs: [],
    },
    {
      id: 'tc_demo_003',
      code: 'TC-003',
      title: '支付网关重复异步回调幂等性校验（防重复入账）',
      moduleId: 'mod_demo_pay',
      moduleName: '订单支付',
      modulePath: '订单支付',
      priority: 'P0',
      caseType: 'api',
      preconditions: '已创建待支付订单 ORD-20260901，金额 ¥1,280.00，支付通道回调密钥已配置。',
      steps: [
        { id: 's1', action: '发送第 1 次合法签名支付成功回调', expected: '订单状态变更为「已支付」，流水表新增 1 条入账记录' },
        { id: 's2', action: '并发重放 3 次相同 trade_no 的支付成功回调', expected: '接口返回成功 ACK，但不重复写账、不重复触发权益发放' },
        { id: 's3', action: '核对账务流水与积分余额', expected: '仅有 1 笔 ¥1,280.00 入账记录，无重复通知' },
      ],
      ownerName: '林致远（测试开发）',
      tags: ['支付', '幂等', 'P0核心'],
      execStatus: 'failed',
      actualResult: '并发 3 次回调在 50ms 窗口内穿透分布式锁，导致权益发放重复执行 2 次！已提 P0 缺陷单跟进修复。',
      linkedBugs: [
        {
          taskId: 8801,
          title: '[Bug] 支付回调高并发窗口重复发放权益（缺少唯一索引兜底）',
          completed: false,
          projectId: DEMO_PROJECT_ID,
          linkedAt: nowIso,
          syncedAt: nowIso,
        },
      ],
    },
    {
      id: 'tc_demo_004',
      code: 'TC-004',
      title: '优惠券叠加满减后实付金额精确到分且禁止负额',
      moduleId: 'mod_demo_pay',
      moduleName: '订单支付',
      modulePath: '订单支付',
      priority: 'P1',
      caseType: 'functional',
      preconditions: '账户拥有「满 200 减 50」与「无门槛 10 元」两张有效优惠券。',
      steps: [
        { id: 's1', action: '将总价 ¥209.90 商品加入结算页并勾选满减券', expected: '实付金额精确显示 ¥159.90，无浮点精度偏差' },
        { id: 's2', action: '将商品数量调整为 ¥19.90 并尝试叠加超过原价的抵扣券', expected: '最低实付金额兜底为 ¥0.01 或 ¥0.00，不出现负数' },
      ],
      ownerName: '林致远（测试开发）',
      tags: ['计价', '优惠券'],
      execStatus: 'passed',
      actualResult: '采用分（整数）运算，边界值 ¥0.01 与 ¥159.90 均校验通过。',
      linkedBugs: [],
    },
    {
      id: 'tc_demo_005',
      code: 'TC-005',
      title: '部分退款原路退回失败时自动进入补偿重试队列',
      moduleId: 'mod_demo_pay_refund',
      moduleName: '退款与对账',
      modulePath: '订单支付 / 退款与对账',
      priority: 'P1',
      caseType: 'api',
      preconditions: '已存在可退款订单，沙箱环境配置上游支付渠道超时模拟开关。',
      steps: [
        { id: 's1', action: '发起 ¥200.00 部分退款请求', expected: '退款单状态进入「退款处理中」' },
        { id: 's2', action: '上游网关返回 504 Timeout', expected: '系统自动入队按 1m/5m/15m 指数退避重试，状态不错误回滚为成功' },
        { id: 's3', action: '恢复网关响应后观察第 1 次补偿', expected: '退款单自动更新为「已退款」并发送对账凭证' },
      ],
      ownerName: '林致远（测试开发）',
      tags: ['退款', '高可用'],
      execStatus: 'blocked',
      actualResult: '测试环境微信沙箱证书今日过期导致退款通道不可达，等待运维更新证书后复测。',
      linkedBugs: [
        {
          taskId: 8802,
          title: '[环境阻塞] 更新预发环境支付沙箱商户证书',
          completed: false,
          projectId: DEMO_PROJECT_ID,
          linkedAt: nowIso,
          syncedAt: nowIso,
        },
      ],
    },
    {
      id: 'tc_demo_006',
      code: 'TC-006',
      title: '越权访问校验：普通成员不可读取他人项目私有接口',
      moduleId: 'mod_demo_sec',
      moduleName: '权限安全',
      modulePath: '权限安全',
      priority: 'P0',
      caseType: 'security',
      preconditions: '准备成员 A（项目 101 成员）与成员 B（非项目 101 成员）的合法 Bearer Token。',
      steps: [
        { id: 's1', action: '使用成员 B 的 Token 请求项目 101 的敏感配置导出接口', expected: '服务端返回 HTTP 403 Forbidden，响应体不泄露项目数据' },
        { id: 's2', action: '移除 Authorization 头直接请求内部接口', expected: '服务端严格返回 HTTP 401 Unauthorized' },
      ],
      ownerName: '周宁（安全测试）',
      tags: ['RBAC', '鉴权', '水平越权'],
      execStatus: 'passed',
      actualResult: '跨项目访问返回 403，无 Token 返回 401，符合安全基线。',
      linkedBugs: [],
    },
    {
      id: 'tc_demo_007',
      code: 'TC-007',
      title: '上传接口严格拦截 .html / .svg / .exe 危险文件防 XSS',
      moduleId: 'mod_demo_sec',
      moduleName: '权限安全',
      modulePath: '权限安全',
      priority: 'P1',
      caseType: 'security',
      preconditions: '准备 payload.svg、test.html 及伪造扩展名为 .xlsx 的文本文件。',
      steps: [
        { id: 's1', action: '尝试上传 payload.svg 与 test.html 到导入接口', expected: '服务端返回 HTTP 400 并拒绝解析' },
        { id: 's2', action: '尝试将 HTML 文件改名为 fake.xlsx 后上传', expected: '服务端校验文件魔数失败并返回格式错误提示' },
      ],
      ownerName: '周宁（安全测试）',
      tags: ['上传安全', 'XSS防护'],
      execStatus: 'untested',
      actualResult: '',
      linkedBugs: [],
    },
    {
      id: 'tc_demo_008',
      code: 'TC-008',
      title: 'iOS Safari 与移动端 390px 视口下核心表单零横向溢出',
      moduleId: 'mod_demo_auth_sso',
      moduleName: 'SSO 与多端登录',
      modulePath: '用户认证 / SSO 与多端登录',
      priority: 'P2',
      caseType: 'compatibility',
      preconditions: '使用 390×844 移动端视口（含顶部刘海安全区与深色模式）打开应用。',
      steps: [
        { id: 's1', action: '依次切换三个一级标签页并滚动列表', expected: '页面无横向滚动条，表格自动转为色块卡片布局' },
        { id: 's2', action: '点击输入框与下拉选择器', expected: '输入框字号 16px 不触发 iOS 缩放，下拉弹层避让安全区与胶囊' },
      ],
      ownerName: '陈欣（QA）',
      tags: ['移动端', '深色模式', '兼容性'],
      execStatus: 'untested',
      actualResult: '',
      linkedBugs: [],
    },
  ] as const

  const tx = db.transaction(() => {
    // 模块树（支持多级嵌套）
    insertModule.run('mod_demo_auth', DEMO_PROJECT_ID, null, '用户认证', 1, nowIso, nowIso)
    insertModule.run('mod_demo_auth_sso', DEMO_PROJECT_ID, 'mod_demo_auth', 'SSO 与多端登录', 1, nowIso, nowIso)
    insertModule.run('mod_demo_pay', DEMO_PROJECT_ID, null, '订单支付', 2, nowIso, nowIso)
    insertModule.run('mod_demo_pay_refund', DEMO_PROJECT_ID, 'mod_demo_pay', '退款与对账', 1, nowIso, nowIso)
    insertModule.run('mod_demo_sec', DEMO_PROJECT_ID, null, '权限安全', 3, nowIso, nowIso)

    // 8 条高质量结构化测试用例
    for (const c of demoCases) {
      insertCase.run(
        c.id,
        DEMO_PROJECT_ID,
        c.code,
        c.title,
        c.moduleId,
        c.priority,
        c.caseType,
        c.preconditions,
        JSON.stringify(c.steps),
        1,
        c.ownerName,
        '',
        JSON.stringify(c.tags),
        1,
        nowIso,
        nowIso,
      )
    }

    // 1 个进行中的发版回归测试计划
    insertPlan.run(
      'plan_demo_v250',
      DEMO_PROJECT_ID,
      DEMO_PROJECT_NAME,
      'v2.5.0 发版回归测试',
      'v2.5.0',
      '覆盖用户认证、订单支付与权限安全核心链路，发版前需保证 P0 零失败、核心模块通过率 ≥ 95%。',
      'active',
      1,
      '陈欣（QA）',
      '',
      dueDate,
      null,
      1,
      nowIso,
      nowIso,
    )

    // 快照 8 条用例执行明细（通过/失败/阻塞/未测混合状态）
    demoCases.forEach((c, idx) => {
      const executed = c.execStatus !== 'untested'
      insertItem.run(
        `pit_demo_${String(idx + 1).padStart(3, '0')}`,
        'plan_demo_v250',
        c.id,
        c.code,
        c.title,
        c.moduleName,
        c.modulePath,
        c.priority,
        c.caseType,
        c.preconditions,
        JSON.stringify(c.steps),
        JSON.stringify(c.tags),
        c.execStatus,
        c.actualResult,
        JSON.stringify(
          c.steps.map((s) => ({
            stepId: s.id,
            status: c.execStatus,
            actual: '',
          })),
        ),
        JSON.stringify(c.linkedBugs),
        executed ? 1 : null,
        executed ? c.ownerName : '',
        executed ? nowIso : null,
        idx + 1,
        nowIso,
      )
    })

    db.prepare(
      'INSERT OR REPLACE INTO sys_settings (key, value) VALUES (?, ?)',
    ).run(`case_seq_${DEMO_PROJECT_ID}`, '8')
  })

  tx()
}

export function getDb(): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    return g[DB_SYMBOL]!
  }

  const dbPath = resolveDbPath()
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }

  const db = new Database(dbPath)
  initSchema(db)
  seedDemoDataIfEmpty(db)

  g[DB_SYMBOL] = db
  return db
}

export function resetDbForTesting(options?: {
  seed?: boolean
}): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    try {
      g[DB_SYMBOL]!.close()
    } catch {
      // ignore
    }
  }
  const db = new Database(':memory:')
  initSchema(db)
  if (options?.seed) {
    seedDemoDataIfEmpty(db)
  }
  g[DB_SYMBOL] = db
  return db
}
