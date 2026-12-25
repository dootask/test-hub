import {
  DEMO_PROJECT_ID,
  DEMO_PROJECT_NAME,
  VERDICT_LABEL_ZH,
} from '#/lib/domain'
import {
  getBotConfig,
  listLocalProjectIdsWithData,
  setBotConfig,
} from '#/lib/repo/settings'
import type {
  DooTaskDialogLite,
  DooTaskProjectLite,
  DooTaskTaskLite,
  TestPlan,
  UserLite,
} from '#/lib/types'

const TOKEN_TTL_MS = 60_000
const DEFAULT_BOT_NAME = '发版质检助手'

function serverUrl(): string {
  return (process.env.DOOTASK_SERVER || 'http://nginx').replace(/\/+$/, '')
}

function appId(): string {
  return process.env.DOOTASK_APP_ID || 'test-hub'
}

export function normalizeAvatar(raw?: string): string | undefined {
  if (!raw) return undefined
  let s = raw.trim()
  if (!s) return undefined
  s = s.replace(/^\{\{RemoteURL\}\}\/?/, '/')
  const origin = serverUrl().replace(/\/+$/, '')
  if (origin && s.startsWith(origin)) s = s.slice(origin.length)
  s = s.replace(/^https?:\/\/(nginx|localhost|127\.0\.0\.1)(:\d+)?/i, '')
  return s || undefined
}

type DTClient = {
  get: <T = unknown>(api: string, params?: unknown) => Promise<T>
  post: <T = unknown>(api: string, body?: unknown) => Promise<T>
  sendBotMessage: <T = unknown>(message: {
    userid: number
    text: string
    bot_type?: string
    bot_name?: string
    silence?: boolean
  }) => Promise<T>
  setAppBadge: (
    userid: number,
    options: { count?: number; dot?: boolean; menuKey?: string },
  ) => Promise<unknown>
  getUserBasic: (userid: number) => Promise<{
    userid: number
    nickname?: string
    email?: string
    userimg?: string
  }>
  getUserInfo: (noCache?: boolean) => Promise<{
    userid: number
    identity?: Array<string>
    nickname?: string
    email?: string
    userimg?: string
  }>
}

async function makeClient(
  token: string,
  extra?: { appid?: string; secret?: string },
): Promise<DTClient | null> {
  try {
    const mod = await import('@dootask/tools')
    const Ctor = (
      mod as unknown as { DooTaskClient: new (o: unknown) => DTClient }
    ).DooTaskClient
    return new Ctor({
      token,
      server: serverUrl(),
      timeoutMs: 8000,
      ...(extra ?? {}),
    })
  } catch {
    return null
  }
}

export interface VerifiedUser {
  userid: number
  nickname: string
  email?: string
  avatar?: string
  identity: Array<string>
}

interface ServerState {
  tokenCache: Map<string, { value: VerifiedUser; expiresAt: number }>
  userCache: Map<number, UserLite>
  customTokenVerifier: ((token: string) => Promise<VerifiedUser | null>) | null
  customProjectsFetcher:
    | ((token: string | null) => Promise<Array<DooTaskProjectLite>>)
    | null
  customTaskFetcher:
    | ((
        token: string | null,
        params: { projectId?: number; taskId?: number },
      ) => Promise<Array<DooTaskTaskLite>>)
    | null
  customGroupsFetcher:
    | ((token: string | null, query?: string) => Promise<Array<DooTaskDialogLite>>)
    | null
  customMessageSender:
    | ((params: {
        targetType: 'group' | 'user'
        targetId: number
        text: string
      }) => Promise<{ ok: boolean; error?: string }>)
    | null
}

const SERVER_STATE_KEY = Symbol.for('test-hub.server-state')

function serverState(): ServerState {
  const g = globalThis as unknown as Record<symbol, ServerState | undefined>
  return (g[SERVER_STATE_KEY] ??= {
    tokenCache: new Map(),
    userCache: new Map(),
    customTokenVerifier: null,
    customProjectsFetcher: null,
    customTaskFetcher: null,
    customGroupsFetcher: null,
    customMessageSender: null,
  })
}

export function setServerMocksForTesting(mocks: {
  tokenVerifier?: ServerState['customTokenVerifier']
  projectsFetcher?: ServerState['customProjectsFetcher']
  taskFetcher?: ServerState['customTaskFetcher']
  groupsFetcher?: ServerState['customGroupsFetcher']
  messageSender?: ServerState['customMessageSender']
}): void {
  const s = serverState()
  if ('tokenVerifier' in mocks) {
    s.customTokenVerifier = mocks.tokenVerifier ?? null
    s.tokenCache.clear()
  }
  if ('projectsFetcher' in mocks) {
    s.customProjectsFetcher = mocks.projectsFetcher ?? null
  }
  if ('taskFetcher' in mocks) {
    s.customTaskFetcher = mocks.taskFetcher ?? null
  }
  if ('groupsFetcher' in mocks) {
    s.customGroupsFetcher = mocks.groupsFetcher ?? null
  }
  if ('messageSender' in mocks) {
    s.customMessageSender = mocks.messageSender ?? null
  }
}

export async function verifyUserToken(
  token: string | null,
): Promise<VerifiedUser | null> {
  if (!token) return null
  const s = serverState()
  if (s.customTokenVerifier) {
    return s.customTokenVerifier(token)
  }

  const now = Date.now()
  const hit = s.tokenCache.get(token)
  if (hit && hit.expiresAt > now) {
    return hit.value
  }

  try {
    const client = await makeClient(token)
    if (!client) return null
    const info = await client.getUserInfo(true)
    const userid = Number(info.userid)
    if (!Number.isFinite(userid) || userid <= 0) return null

    const value: VerifiedUser = {
      userid,
      nickname: info.nickname?.trim() || `用户#${userid}`,
      email: info.email || undefined,
      avatar: normalizeAvatar(info.userimg),
      identity: Array.isArray(info.identity) ? info.identity : [],
    }
    for (const [k, v] of s.tokenCache) {
      if (v.expiresAt <= now) s.tokenCache.delete(k)
    }
    s.tokenCache.set(token, { value, expiresAt: now + TOKEN_TTL_MS })
    s.userCache.set(userid, {
      userid,
      nickname: value.nickname,
      email: value.email,
      avatar: value.avatar,
    })
    return value
  } catch {
    return null
  }
}

export async function resolveUsers(
  userIds: Array<number>,
  operatorToken?: string | null,
): Promise<Record<number, UserLite>> {
  const s = serverState()
  const result: Record<number, UserLite> = {}
  const missing: Array<number> = []

  for (const rawId of userIds) {
    const id = Number(rawId)
    if (!Number.isInteger(id) || id <= 0) continue
    const cached = s.userCache.get(id)
    if (cached) result[id] = cached
    else if (!missing.includes(id)) missing.push(id)
  }

  const effectiveToken = operatorToken || getBotConfig().token
  if (missing.length > 0 && effectiveToken) {
    const client = await makeClient(effectiveToken)
    if (client) {
      await Promise.all(
        missing.map(async (id) => {
          try {
            const u = await client.getUserBasic(id)
            const lite: UserLite = {
              userid: id,
              nickname: u.nickname?.trim() || `用户#${id}`,
              email: u.email,
              avatar: normalizeAvatar(u.userimg),
            }
            s.userCache.set(id, lite)
            result[id] = lite
          } catch {
            result[id] = { userid: id, nickname: `用户#${id}` }
          }
        }),
      )
    }
  }

  for (const id of missing) {
    if (!(id in result)) {
      result[id] = { userid: id, nickname: `用户#${id}` }
    }
  }
  return result
}

/** 拉取真实 DooTask 项目列表（路径带 /api/ 前缀），并合并本地已有数据的演示/历史项目 */
export async function listDooTaskProjects(
  token: string | null,
): Promise<Array<DooTaskProjectLite>> {
  const custom = serverState().customProjectsFetcher
  let remote: Array<DooTaskProjectLite> = []

  if (custom) {
    remote = await custom(token)
  } else if (token) {
    try {
      const client = await makeClient(token)
      if (client) {
        const res = await client.get<{
          data?: Array<{ id?: number; name?: string; desc?: string }>
          list?: Array<{ id?: number; name?: string; desc?: string }>
        }>('/api/project/lists', {
          archived: 'no',
          getstatistics: 'no',
          pagesize: 100,
        })

        const rawList = Array.isArray(res?.data)
          ? res.data
          : Array.isArray(res?.list)
            ? res.list
            : Array.isArray(res)
              ? (res as Array<{ id?: number; name?: string; desc?: string }>)
              : []

        remote = rawList
          .filter((p) => Number(p.id) > 0 && p.name)
          .map((p) => ({
            id: Number(p.id),
            name: String(p.name),
            desc: p.desc ? String(p.desc) : undefined,
          }))
      }
    } catch (e) {
      console.error('[test-hub] listDooTaskProjects failed:', (e as Error).message)
    }
  }

  const seen = new Set(remote.map((p) => p.id))
  const localProjects = listLocalProjectIdsWithData()
  const merged: Array<DooTaskProjectLite> = [...remote]

  for (const lp of localProjects) {
    if (!seen.has(lp.projectId)) {
      seen.add(lp.projectId)
      merged.push({
        id: lp.projectId,
        name:
          lp.projectId === DEMO_PROJECT_ID
            ? DEMO_PROJECT_NAME
            : lp.projectName,
        isDemo: lp.projectId === DEMO_PROJECT_ID,
      })
    }
  }

  // 若列表仍为空，提供演示项目入口
  if (merged.length === 0) {
    merged.push({
      id: DEMO_PROJECT_ID,
      name: DEMO_PROJECT_NAME,
      isDemo: true,
    })
  }

  return merged
}

/** 查询 DooTask 项目任务列表或单条任务详情（用于 Bug 双向关联与状态同步） */
export async function fetchDooTaskTasks(
  token: string | null,
  params: { projectId?: number; taskId?: number },
): Promise<Array<DooTaskTaskLite>> {
  const custom = serverState().customTaskFetcher
  if (custom) return custom(token, params)

  if (!token) return []
  const client = await makeClient(token)
  if (!client) return []

  if (params.taskId && params.taskId > 0) {
    try {
      const res = await client.get<{
        id?: number
        project_id?: number
        name?: string
        complete_at?: string | null
        data?: {
          id?: number
          project_id?: number
          name?: string
          complete_at?: string | null
        }
      }>('/api/project/task/one', { task_id: params.taskId })
      const task = res?.id ? res : res?.data
      if (task && Number(task.id) > 0) {
        return [
          {
            id: Number(task.id),
            projectId: Number(task.project_id) || params.projectId || 0,
            name: String(task.name || `任务 #${task.id}`),
            completeAt: task.complete_at ?? null,
            completed: Boolean(task.complete_at),
          },
        ]
      }
    } catch {
      // fallback below if projectId given
    }
  }

  if (params.projectId && params.projectId > 0) {
    try {
      const res = await client.get<{
        data?: Array<{
          id?: number
          project_id?: number
          name?: string
          complete_at?: string | null
        }>
        list?: Array<{
          id?: number
          project_id?: number
          name?: string
          complete_at?: string | null
        }>
      }>('/api/project/task/lists', {
        project_id: params.projectId,
        archived: 'no',
        deleted: 'no',
        pagesize: 100,
      })

      const rawList = Array.isArray(res?.data)
        ? res.data
        : Array.isArray(res?.list)
          ? res.list
          : Array.isArray(res)
            ? (res as Array<{
                id?: number
                project_id?: number
                name?: string
                complete_at?: string | null
              }>)
            : []

      const mapped = rawList
        .filter((t) => Number(t.id) > 0 && t.name)
        .map((t) => ({
          id: Number(t.id),
          projectId: Number(t.project_id) || params.projectId!,
          name: String(t.name),
          completeAt: t.complete_at ?? null,
          completed: Boolean(t.complete_at),
        }))

      if (params.taskId && params.taskId > 0) {
        return mapped.filter((t) => t.id === params.taskId)
      }
      return mapped
    } catch (e) {
      console.error('[test-hub] fetchDooTaskTasks failed:', (e as Error).message)
    }
  }

  return []
}

/** 列出当前用户所在的 DooTask 群组会话（供推送发版验收报告） */
export async function listDooTaskGroups(
  token: string | null,
  query?: string,
): Promise<Array<DooTaskDialogLite>> {
  const custom = serverState().customGroupsFetcher
  if (custom) return custom(token, query)

  if (!token) return []
  const client = await makeClient(token)
  if (!client) return []

  try {
    let rawList: Array<Record<string, unknown>> = []
    if (query?.trim()) {
      const res = await client.get<unknown>('/api/dialog/search', {
        key: query.trim(),
        dialog_only: 1,
      })
      if (Array.isArray(res)) {
        rawList = res as Array<Record<string, unknown>>
      } else if (res && typeof res === 'object') {
        const obj = res as Record<string, unknown>
        if (Array.isArray(obj.data)) rawList = obj.data as Array<Record<string, unknown>>
        else if (Array.isArray(obj.list)) rawList = obj.list as Array<Record<string, unknown>>
      }
    } else {
      const res = await client.get<{
        data?: Array<Record<string, unknown>>
        list?: Array<Record<string, unknown>>
      }>('/api/dialog/lists', { pagesize: 100 })
      rawList = Array.isArray(res?.data)
        ? res.data
        : Array.isArray(res?.list)
          ? res.list
          : []
    }

    return rawList
      .filter((d) => {
        const id = Number(d.id)
        const type = String(d.type ?? '').toLowerCase()
        return Number.isFinite(id) && id > 0 && type === 'group'
      })
      .map((d) => ({
        id: Number(d.id),
        name: String(d.name ?? `群组 #${d.id}`),
        type: 'group' as const,
        avatar: normalizeAvatar(typeof d.avatar === 'string' ? d.avatar : undefined),
        people: typeof d.people === 'number' ? d.people : undefined,
      }))
  } catch (e) {
    console.error('[test-hub] listDooTaskGroups failed:', (e as Error).message)
    return []
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function fetchBotToken(
  client: DTClient,
  botUserId: number,
): Promise<string | null> {
  try {
    const dlg = await client.post<{ id?: number }>('/api/dialog/open/user', {
      userid: botUserId,
    })
    const dialogId = Number(dlg.id) || null
    if (!dialogId) return null

    await client.post('/api/dialog/msg/sendtext', {
      dialog_id: dialogId,
      text: '/token',
    })

    for (let i = 0; i < 6; i++) {
      await delay(1500)
      const res = await client.get<{
        list?: Array<{
          type?: string
          msg?: { type?: string; data?: { token?: string } }
        }>
      }>('/api/dialog/msg/list', { dialog_id: dialogId, take: 10 })
      const list = Array.isArray(res.list) ? res.list : []
      for (const m of list) {
        if (
          m.type === 'template' &&
          m.msg?.type === '/token' &&
          m.msg.data?.token
        ) {
          return String(m.msg.data.token)
        }
      }
    }
    return null
  } catch (e) {
    console.error('[test-hub] fetchBotToken failed:', (e as Error).message)
    return null
  }
}

let ensureBotInFlight: Promise<{
  userid: number | null
  token: string
} | null> | null = null

export async function ensureBot(
  operatorToken: string | null,
): Promise<{ userid: number | null; token: string } | null> {
  const cached = getBotConfig()
  if (cached.token) {
    return { userid: cached.userid, token: cached.token }
  }
  if (!operatorToken) return null

  if (ensureBotInFlight) return ensureBotInFlight

  ensureBotInFlight = (async () => {
    try {
      const client = await makeClient(operatorToken)
      if (!client) return null
      const name = cached.name || DEFAULT_BOT_NAME

      let botId: number | null = null
      try {
        const list = await client.get<{
          list?: Array<{ id?: number; name?: string }>
        }>('/api/users/bot/list')
        const found = (list.list ?? []).find((b) => b.name === name)
        if (found) botId = Number(found.id) || null
      } catch {
        // fallback to create
      }

      if (!botId) {
        const created = await client.post<{ id?: number }>(
          '/api/users/bot/edit',
          { name },
        )
        botId = Number(created.id) || null
      }
      if (!botId) return null

      const token = await fetchBotToken(client, botId)
      if (!token) return null

      setBotConfig({ userid: botId, token, name })
      return { userid: botId, token }
    } catch (e) {
      console.error('[test-hub] ensureBot failed:', (e as Error).message)
      return null
    } finally {
      ensureBotInFlight = null
    }
  })()

  return ensureBotInFlight
}

export async function sendBotCardToUser(
  userid: number,
  text: string,
  operatorToken: string | null = null,
): Promise<{ ok: boolean; error?: string }> {
  if (!userid || userid <= 0) return { ok: false, error: '无效的目标成员 ID' }
  const s = serverState()
  if (s.customMessageSender) {
    return s.customMessageSender({ targetType: 'user', targetId: userid, text })
  }

  try {
    const bot = await ensureBot(operatorToken)
    if (bot?.token) {
      const client = await makeClient(bot.token)
      if (client) {
        const dlg = await client.post<{ id?: number }>(
          '/api/dialog/open/user',
          { userid },
        )
        const dialogId = Number(dlg.id) || null
        if (dialogId) {
          await client.post('/api/dialog/msg/sendtext', {
            dialog_id: dialogId,
            text,
            text_type: 'md',
          })
          return { ok: true }
        }
      }
    }

    if (operatorToken) {
      const client = await makeClient(operatorToken)
      if (client) {
        await client.sendBotMessage({
          userid,
          text,
          bot_name: DEFAULT_BOT_NAME,
        })
        return { ok: true }
      }
    }

    return { ok: false, error: '机器人通道尚未就绪' }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export async function sendBotCardToGroup(
  dialogId: number,
  text: string,
  operatorToken: string | null = null,
): Promise<{ ok: boolean; error?: string }> {
  if (!dialogId || dialogId <= 0) return { ok: false, error: '无效的群组 ID' }
  const s = serverState()
  if (s.customMessageSender) {
    return s.customMessageSender({
      targetType: 'group',
      targetId: dialogId,
      text,
    })
  }

  try {
    const bot = await ensureBot(operatorToken)
    if (bot?.userid && operatorToken) {
      // 尝试将机器人拉入群聊（若已在群内主程序会忽略或返回已存在）
      const opClient = await makeClient(operatorToken)
      if (opClient) {
        await opClient
          .post('/api/dialog/group/adduser', {
            dialog_id: dialogId,
            userids: [bot.userid],
          })
          .catch(() => {})
      }
    }

    if (bot?.token) {
      const botClient = await makeClient(bot.token)
      if (botClient) {
        await botClient.post('/api/dialog/msg/sendtext', {
          dialog_id: dialogId,
          text,
          text_type: 'md',
        })
        return { ok: true }
      }
    }

    // 兜底：使用当前操作人身份直接发送 Markdown 卡片到该群
    if (operatorToken) {
      const opClient = await makeClient(operatorToken)
      if (opClient) {
        await opClient.post('/api/dialog/msg/sendtext', {
          dialog_id: dialogId,
          text,
          text_type: 'md',
        })
        return { ok: true }
      }
    }

    return { ok: false, error: '无法发送消息至目标群组' }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** 构造 DooTask 机器人卡片内的 .open-micro-app 深链按钮（直达指定测试计划） */
export function buildOpenPlanCard(planId: string, label: string): string {
  const id = appId()
  const encoded = JSON.stringify({ tab: 'plans', planId })
  return `> <div class="open-micro-app" data-app-id="${id}" data-app-key="home" data-app-query='${encoded}'>${label}</div>`
}

/** 构造发版质检验收报告 Markdown 卡片 */
export function buildQualityReportMarkdown(
  plan: TestPlan,
  extraNote?: string,
): string {
  const s = plan.stats
  const verdictIcon =
    s.verdict === 'pass' ? '✅' : s.verdict === 'block' ? '⛔' : '⚠️'
  const verdictLabel = VERDICT_LABEL_ZH[s.verdict] ?? s.verdict

  const lines = [
    `**${verdictIcon}【发版质检报告】${plan.title}（${plan.version}）**`,
    `- **关联项目**：${plan.projectName}`,
    `- **质检结论**：**${verdictLabel}**（${s.verdictReason}）`,
    `- **执行进度**：${s.executed}/${s.total}（${s.executionRate}%）｜ **通过率**：${s.passRate}%`,
    `- **结果分布**：通过 ${s.passed} ｜ 失败 ${s.failed} ｜ 阻塞 ${s.blocked} ｜ 跳过 ${s.skipped} ｜ 未测 ${s.untested}`,
    `- **关联缺陷**：共 ${s.linkedBugCount} 个（未关闭 ${s.unresolvedBugCount} 个，P0 失败 ${s.p0FailedCount} 个）`,
    `- **计划负责人**：${plan.ownerName || '-'}`,
  ]
  if (extraNote?.trim()) {
    lines.push(`- **发版备注**：${extraNote.trim()}`)
  }
  lines.push('', buildOpenPlanCard(plan.id, '打开测试计划查看明细'))
  return lines.join('\n')
}
