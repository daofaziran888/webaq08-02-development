<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <!-- Cross-module interaction panel -->
    <details class="cross-module-panel" open>
      <summary class="cm-header">跨模块数据流 · 安全审计 {{ crossState.length > 0 ? `(${crossState.length}项)` : '' }}</summary>
      <div class="cm-body">
        <div v-for="item in crossState" :key="item.key" class="cm-item" :class="item.severity">
          <span class="cm-label">{{ item.label }}</span>
          <span class="cm-value">{{ item.value }}</span>
          <span v-if="item.action" class="cm-action">
            <button class="link" type="button" @click="runCrossAction(item)">{{ item.action }}</button>
          </span>
        </div>
        <div v-if="!crossState.length" class="cm-empty">当前模块暂无跨模块数据流提示</div>
      </div>
    </details>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <section v-if="meta.key === 'approval' || meta.key === 'publish'" class="check-panel" data-testid="standalone-check-panel">
      <h3>正文单发核对视图</h3>
      <p class="muted">列出本次拟刊正文及随发材料；签发与发布登记都按这里核对过的正文办理。</p>
      <form class="check-form" @submit.prevent="loadCheck">
        <label class="filter-item">
          <span>公报编号</span>
          <input v-model="checkCode" data-testid="check-code" required />
        </label>
        <button class="btn" type="submit" data-testid="load-check">打开核对视图</button>
      </form>
      <p v-if="checkMessage" data-testid="check-message">{{ checkMessage }}</p>
      <template v-if="checkState">
        <p data-testid="check-verdict">正文 {{ checkState.check.ok ? '可脱离附件单独刊发' : '不能单独刊发' }}：{{ checkState.check.message }}</p>
        <div class="check-columns">
          <div>
            <h4>本次拟刊正文</h4>
            <pre class="body-preview" data-testid="check-preview">{{ checkState.signedBody || checkState.body || '（正文为空）' }}</pre>
            <p v-if="checkState.signed" class="muted">
              已签正文 {{ bodyHash(checkState.signedBody) }}；实际核对人：{{ checkState.signed['实际核对人'] }}；方式：{{ checkState.signed['核对方式'] }}
            </p>
            <label class="body-editor-label">
              <span>补正正文（补入读者所需合计等）</span>
              <textarea v-model="checkDraft" rows="3" data-testid="check-draft"></textarea>
            </label>
            <button class="btn" type="button" data-testid="check-save-body" @click="saveCheckBody">保存正文补正</button>
          </div>
          <div>
            <h4>随发材料</h4>
            <ul data-testid="check-material-list">
              <li v-for="item in checkState.check.materials" :key="item.id">
                {{ item.name }}（{{ item.form }}）— {{ item.ready ? '可随发' : `不随发：${item.reason}` }}
              </li>
              <li v-if="!checkState.check.materials.length">无附件材料，正文单发</li>
            </ul>
            <p v-if="checkState.correctionPending" class="warn">存在同号正文更正（待重签），原已签单发件暂未撤签。</p>
            <div v-if="meta.key === 'publish' && checkState.signedBody" class="adopt-list">
              <p class="muted">发布登记若预填了旧正文，可改用下列实际签发的正文：</p>
              <button
                v-for="row in checkState.approvals.filter(item => item.status === '已核准' && String(item['所核正文'] ?? '') === checkState!.signedBody)"
                :key="row.id"
                class="btn"
                type="button"
                :data-testid="`adopt-approval-${row.id}`"
                @click="adoptBody(row)"
              >
                采用 {{ row['审签标识'] || `审签#${row.id}` }} 的所核正文
              </button>
            </div>
          </div>
        </div>
      </template>
    </section>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="crossMessage" class="cross-info">{{ crossMessage }}</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import { listRows, saveRows } from '@/data/local-store'
import {
  bodyHash,
  confirmEditorCheck,
  getIssueState,
  registerPublish,
  recheckPublish,
  returnToEditorCheck,
  signApproval,
  updateArticleBody,
} from '@/domain/issue-check'
import {
  canPublishAfterApproval,
  checkProofingBeforeApproval,
  triggerArchiveAfterPublish,
  checkReferencedRetractions,
  updatePublishAfterRetract,
  verifyApprovalChain,
  getCrossModuleDashboard,
  syncArchiveCopiesFromDistribution,
  monthlyStatistics,
  getFormatChecksForAnnex,
} from '@/domain/cross-module'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const crossMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])

interface CrossItem { key: string; label: string; value: string; severity: 'info' | 'warn' | 'error'; action?: string; actionArgs?: Record<string, unknown> }

const crossState = computed<CrossItem[]>(() => {
  const items: CrossItem[] = []
  const key = meta.key

  if (key === 'approval') {
    for (const row of rows.value) {
      const code = String(row['文稿编号'] ?? '')
      if (code) {
        const pf = checkProofingBeforeApproval(code)
        items.push({
          key: `proofing-${code}`,
          label: `校对→审签 (${code})`,
          value: pf.message,
          severity: pf.canApprove ? 'info' : 'warn',
          action: !pf.canApprove && pf.failed.length > 0 ? '查看校对失败详情' : undefined,
        })
      }
    }
  }

  if (key === 'publish') {
    for (const row of rows.value) {
      const code = String(row['公报编号'] ?? '')
      if (!code) continue
      const ap = canPublishAfterApproval(code)
      const issue = getIssueState(code)
      const value = issue.correctionPending
        ? `${ap.reason}；存在同号正文更正（待重签），登记只取实际签发正文`
        : ap.reason
      items.push({
        key: `approval-${code}`,
        label: `审签→发布 (${code})`,
        value,
        severity: ap.allowed ? 'info' : 'warn',
      })
    }
  }

  if (key === 'retract') {
    for (const row of rows.value) {
      if (row.status === '已核准') {
        const pid = Number(row.id)
        items.push({
          key: `retract-publish-${pid}`,
          label: `撤回→发布 (ID:${pid})`,
          value: '撤回完成后将更新发布登记状态',
          severity: 'warn',
          action: '执行关联发布更新',
          actionArgs: { fn: 'updatePublishAfterRetract', id: pid },
        })
      }
    }
    if (rows.value.length === 0) {
      for (const row of rows.value) {
        items.push({
          key: `ref-check`,
          label: '引用撤回检查',
          value: '检查被引用公报是否已撤回',
          severity: 'info',
        })
        break
      }
    }
  }

  if (key === 'archive') {
    for (const row of rows.value) {
      const code = String(row['档案标识'] ?? '') || String(row['备注'] ?? '')
      items.push({
        key: `dist-archive-${row.id}`,
        label: `分发→归档`,
        value: '分发完成后关联归档保存份数',
        severity: 'info',
        action: '同步分发份数',
        actionArgs: { fn: 'syncArchiveCopiesFromDistribution' },
      })
      break
    }
  }

  if (key === 'format') {
    items.push({
      key: 'format-approval-link',
      label: '格式审查→审签',
      value: '格式审查不合格则禁止签发',
      severity: 'info',
    })
  }

  if (key === 'schedule') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      items.push({
        key: `deadline-${row.id}`,
        label: `截稿日期`,
        value: `截稿日：${String(row['截稿日期'] ?? '-')}，检查文稿提交时限`,
        severity: 'info',
      })
      break
    }
  }

  if (key === 'handover') {
    items.push({
      key: 'handover-summary',
      label: '待处理汇总',
      value: '汇总所有待处理文稿、审签、校对与发布登记',
      severity: 'info',
    })
  }

  if (key === 'monthly') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      const month = String(row['统计月份'] ?? '')
      if (month) {
        const stats = monthlyStatistics(month)
        items.push({
          key: `stats-${month}`,
          label: `统计：${month}`,
          value: `刊发${stats.publishCount}篇，退稿率${stats.rejectRate}%`,
          severity: 'info',
        })
      }
      break
    }
  }

  if (key === 'audit') {
    items.push({
      key: 'audit-format-link',
      label: '质量检查→格式审查',
      value: '质量检查结论影响格式审查规则的严格程度',
      severity: 'info',
    })
  }

  // Security audit for article
  if (key === 'article') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      const code = String(row['公报编号'] ?? row['文稿标识'] ?? '')
      if (code) {
        const chain = verifyApprovalChain(code)
        items.push({
          key: `security-${code}`,
          label: `安全审核 (${code})`,
          value: chain.verified ? '审核链完整' : chain.missing.join('；'),
          severity: chain.verified ? 'info' : 'error',
        })
      }
    }
  }

  if (key === 'column') {
    items.push({
      key: 'column-article-link',
      label: '栏目→文稿',
      value: '栏目刊登类别决定文稿归类',
      severity: 'info',
    })
  }

  if (key === 'annex') {
    const seen = new Set<string>()
    for (const row of rows.value) {
      const { rules } = getFormatChecksForAnnex(Number(row.id))
      for (const rule of rules) {
        if (seen.has(rule)) continue
        seen.add(rule)
        items.push({
          key: `annex-format-${row.id}-${rule}`,
          label: `附件→格式审查（${String(row['附件名称'])}·${String(row['附件形式'])}）`,
          value: `${rule}（附件形式决定审查项目）`,
          severity: 'info',
        })
      }
    }
    items.push({
      key: 'annex-format-link',
      label: '附件→格式审查',
      value: '附件形式决定格式审查的审查项目；表头意见可在格式审查单独提交',
      severity: 'info',
    })
  }

  if (key === 'reference') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      const code = String(row['引用文号'] ?? '')
      if (code) {
        const rr = checkReferencedRetractions(code)
        items.push({
          key: `ref-retract-${code}`,
          label: `引用→撤回 (${code})`,
          value: rr.message,
          severity: rr.needsCorrection ? 'error' : 'info',
        })
      }
    }
  }

  if (key === 'notice') {
    items.push({
      key: 'notice-flow-link',
      label: '通知→审签/校对',
      value: '编务通知下达后影响审签和校对流程',
      severity: 'info',
    })
  }

  return items
})

function runCrossAction(item: CrossItem) {
  crossMessage.value = ''
  try {
    const fn = String(item.actionArgs?.fn ?? '')
    if (fn === 'updatePublishAfterRetract') {
      const result = updatePublishAfterRetract(Number(item.actionArgs?.id))
      crossMessage.value = result.message
    } else if (fn === 'syncArchiveCopiesFromDistribution') {
      const result = syncArchiveCopiesFromDistribution()
      crossMessage.value = `同步了${result.updated}条分发份数`
    }
    void reload()
  } catch (error) {
    crossMessage.value = error instanceof Error ? error.message : '跨模块操作失败'
  }
}
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    // 审签与发布的关键动作按正文单发核对规则办理
    if (meta.key === 'approval' && action === '签发') {
      const outcome = signApproval(Number(row.id), String(row['签发人'] ?? '') || '签发人')
      crossMessage.value = outcome.message
      if (!outcome.ok) throw new Error(outcome.message)
    } else if (meta.key === 'approval' && action === '退回经办人补办核对') {
      const outcome = returnToEditorCheck(Number(row.id), String(row['签发人'] ?? '') || '签发人')
      crossMessage.value = outcome.message
      if (!outcome.ok) throw new Error(outcome.message)
    } else if (meta.key === 'approval' && action === '正文单发核对') {
      const outcome = confirmEditorCheck(Number(row.id), String(row['经手编辑'] ?? '') || '经办人')
      crossMessage.value = outcome.message
      if (!outcome.ok) throw new Error(outcome.message)
    } else if (meta.key === 'publish' && action === '登记发布') {
      const outcome = registerPublish(Number(row.id), { checkedBy: String(row['经手编辑'] ?? '') })
      crossMessage.value = outcome.message
      if (!outcome.ok) throw new Error(outcome.message)
    } else if (meta.key === 'publish' && action === '重查发布') {
      const outcome = recheckPublish(Number(row.id), String(row['经手编辑'] ?? '') || '经办人')
      crossMessage.value = outcome.message
      if (!outcome.ok) throw new Error(outcome.message)
    } else {
      const result = await applyAction(meta.key, Number(row.id), action)
      if (!result.ok) throw new Error(result.message)
    }
    if (checkState.value) await loadCheck()
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

// ====== 正文单发核对视图 ======
const checkCode = ref('')
const checkState = ref<ReturnType<typeof getIssueState>>()
const checkMessage = ref('')
const checkDraft = ref('')

function loadCheck() {
  const code = checkCode.value.trim()
  if (!code) return
  checkState.value = getIssueState(code)
  checkDraft.value = checkState.value.body
  checkMessage.value = checkState.value.signed
    ? `已签发正文 ${bodyHash(checkState.value.signedBody)}（实际核对人：${String(checkState.value.signed['实际核对人'] ?? '—')}）`
    : '尚未签发'
}

function adoptBody(approval: EntryRow) {
  if (!checkState.value) return
  const rows = listRows('publish')
  const code = checkState.value.code
  const body = String(approval['所核正文'] ?? '')
  const next = rows.map((row) => (
    String(row['公报编号'] ?? '') === code && row.status !== '已核准'
      ? { ...row, '所核正文': body }
      : row
  ))
  saveRows('publish', next)
  checkMessage.value = `已把 ${String(approval['审签标识'] ?? approval.id)} 的所核正文带入未办结的发布登记`
  void reload()
}

function saveCheckBody() {  if (!checkState.value?.article) {
    checkMessage.value = '找不到对应公报文稿'
    return
  }
  const outcome = updateArticleBody(Number(checkState.value.article.id), checkDraft.value, '经办人')
  checkState.value = getIssueState(checkState.value.code)
  checkMessage.value = outcome.message
  void reload()
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
