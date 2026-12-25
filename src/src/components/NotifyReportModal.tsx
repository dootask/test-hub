import { useEffect, useState } from 'react'
import {
  CheckSquare,
  Search,
  Send,
  Square,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { VerdictBadge } from '#/components/TestBadges'
import { fetchDooTaskGroups, notifyPlanReportApi } from '#/lib/api'
import { useBackLayer } from '#/lib/back-intercept'
import { pickDooTaskUsers, showToast } from '#/lib/dootask'
import { useLocale } from '#/lib/i18n'
import { useAnimatedPresence } from '#/lib/use-animated-presence'
import type { DooTaskDialogLite, TestPlan, UserLite } from '#/lib/types'

interface NotifyReportModalProps {
  open: boolean
  plan: TestPlan | null
  onClose: () => void
}

export function NotifyReportModal({
  open,
  plan,
  onClose,
}: NotifyReportModalProps) {
  const { t } = useLocale()
  const { rendered, state: animState } = useAnimatedPresence(open, 180)
  useBackLayer(open, onClose)

  const [groups, setGroups] = useState<Array<DooTaskDialogLite>>([])
  const [loadingGroups, setLoadingGroups] = useState(false)
  const [groupQuery, setGroupQuery] = useState('')
  const [selectedGroupIds, setSelectedGroupIds] = useState<Array<number>>([])
  const [selectedUsers, setSelectedUsers] = useState<Array<UserLite>>([])
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  // 退出动画期间保留最后一份 plan，避免关闭时内容瞬间塌陷
  const [retainedPlan, setRetainedPlan] = useState<TestPlan | null>(plan)

  useEffect(() => {
    if (plan) {
      setRetainedPlan(plan)
    }
  }, [plan])

  useEffect(() => {
    if (!open) return
    setSelectedGroupIds([])
    setSelectedUsers([])
    setNote('')
    setGroupQuery('')
    let cancelled = false
    setLoadingGroups(true)
    void fetchDooTaskGroups()
      .then((res) => {
        if (!cancelled) setGroups(res.items ?? [])
      })
      .catch(() => {
        if (!cancelled) setGroups([])
      })
      .finally(() => {
        if (!cancelled) setLoadingGroups(false)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  const displayPlan = plan ?? retainedPlan
  if (!rendered || !displayPlan) return null

  const filteredGroups = groupQuery.trim()
    ? groups.filter((g) =>
        g.name.toLowerCase().includes(groupQuery.trim().toLowerCase()),
      )
    : groups

  function toggleGroup(id: number) {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  async function handlePickUsers() {
    const picked = await pickDooTaskUsers({
      selected: selectedUsers.map((u) => u.userid),
      max: 20,
    })
    if (picked) {
      setSelectedUsers(picked)
    }
  }

  async function handleSend() {
    if (!displayPlan) return
    if (selectedGroupIds.length === 0 && selectedUsers.length === 0) {
      await showToast('warning', '请至少选择一个 DooTask 群组或接收成员')
      return
    }
    setSending(true)
    try {
      const res = await notifyPlanReportApi(displayPlan.id, {
        dialogIds: selectedGroupIds,
        userIds: selectedUsers.map((u) => u.userid),
        note: note.trim() || undefined,
      })
      if (res.ok) {
        await showToast(
          'success',
          `已推送质检报告（${res.sentGroups} 个群组，${res.sentUsers} 位成员）`,
        )
        onClose()
      } else {
        await showToast(
          'error',
          res.errors[0] || '推送失败，请确认机器人权限或群组状态',
        )
      }
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setSending(false)
    }
  }

  const s = displayPlan.stats

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{
        paddingTop: 'calc(16px + var(--overlay-top))',
        paddingBottom: 'calc(16px + var(--safe-area-bottom))',
      }}
    >
      <div
        data-state={animState}
        onClick={onClose}
        className="th-backdrop fixed inset-0 bg-[var(--mask)]"
      />
      <div
        role="dialog"
        aria-modal="true"
        data-state={animState}
        className="th-modal-panel relative z-10 flex w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-[var(--block)]"
        style={{
          maxHeight:
            'calc(100dvh - 2rem - var(--overlay-top) - var(--safe-area-bottom))',
          boxShadow: 'var(--overlay-shadow)',
        }}
      >
        <div className="flex items-center justify-between border-b border-[var(--separator)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Send className="h-4 w-4 text-[var(--primary-text)]" />
            <h3 className="text-sm font-semibold text-[var(--text)]">
              推送发版质检验收报告
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-3)] transition th-hover-fill"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* 卡片摘要预览 */}
          <div className="rounded-2xl bg-[var(--block-2)] p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text)]">
                {displayPlan.title}（{displayPlan.version}）
              </span>
              <VerdictBadge verdict={s.verdict} />
            </div>
            <div className="mt-1.5 text-[var(--text-2)]">{s.verdictReason}</div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-3)]">
              <span>通过率 {s.passRate}%</span>
              <span>
                已执行 {s.executed}/{s.total}
              </span>
              <span>失败 {s.failed}</span>
              <span>阻塞 {s.blocked}</span>
              <span>未关闭 Bug {s.unresolvedBugCount}</span>
            </div>
            <div className="mt-2 inline-flex rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--primary-text)]">
              附带「打开测试计划查看明细」深链按钮（.open-micro-app）
            </div>
          </div>

          {/* 选择项目群 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                <Users className="h-3.5 w-3.5 text-[var(--primary-text)]" />
                <span>推送至 DooTask 项目群</span>
              </span>
              <span className="text-[11px] text-[var(--text-3)]">
                已选 {selectedGroupIds.length} 个群
              </span>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-3)]" />
              <input
                type="text"
                value={groupQuery}
                onChange={(e) => setGroupQuery(e.target.value)}
                placeholder="筛选项目群名称..."
                className="th-input with-icon"
              />
            </div>

            <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl bg-[var(--block-2)] p-2">
              {loadingGroups ? (
                <div className="py-4 text-center text-xs text-[var(--text-3)]">
                  正在拉取群组列表...
                </div>
              ) : filteredGroups.length === 0 ? (
                <div className="py-4 text-center text-xs text-[var(--text-3)]">
                  暂无可选群组（可直接选择下方指定成员推送）
                </div>
              ) : (
                filteredGroups.map((g) => {
                  const on = selectedGroupIds.includes(g.id)
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => toggleGroup(g.id)}
                      className="flex w-full items-center justify-between rounded-lg bg-[var(--block)] px-3 py-2 text-left text-xs transition th-hover-block"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {on ? (
                          <CheckSquare className="h-4 w-4 shrink-0 text-[var(--primary-text)]" />
                        ) : (
                          <Square className="h-4 w-4 shrink-0 text-[var(--text-4)]" />
                        )}
                        <span className="truncate font-medium text-[var(--text)]">
                          {g.name}
                        </span>
                      </span>
                      {g.people !== undefined && (
                        <span className="shrink-0 text-[11px] text-[var(--text-3)]">
                          {g.people} 人
                        </span>
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </div>

          {/* 选择接收成员 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text)]">
                推送至指定成员（私聊机器人卡片）
              </span>
              <button
                type="button"
                onClick={handlePickUsers}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--primary-soft)] px-2.5 text-xs font-medium text-[var(--primary-text)] transition hover:bg-[var(--primary-soft-hover)]"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>选择成员</span>
              </button>
            </div>
            {selectedUsers.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedUsers.map((u) => (
                  <span
                    key={u.userid}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-1 text-xs text-[var(--text)]"
                  >
                    <span>{u.nickname}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedUsers((prev) =>
                          prev.filter((x) => x.userid !== u.userid),
                        )
                      }
                      className="text-[var(--text-3)] hover:text-[var(--danger-text)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 附加发版说明 */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-2)]">
              附加发版备注（可选）
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：请相关研发优先修复 #8801 后复测发版..."
              className="th-textarea min-h-[60px]"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--separator)] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center justify-center rounded-full bg-[var(--fill-button)] px-4 text-xs font-medium text-[var(--text)]"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={
              sending ||
              (selectedGroupIds.length === 0 && selectedUsers.length === 0)
            }
            onClick={handleSend}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition th-hover-primary disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{sending ? '推送中...' : '立即推送'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
