<template>
  <section class="page">
    <header class="page-head">
      <div>
        <h2>附件检查</h2>
        <p class="page-desc">
          附件形式决定格式审查的审查项目；表格表头意见可在格式审查单独提交，正文须能脱离附件单独刊发。
        </p>
      </div>
    </header>

    <form class="filter-bar" @submit.prevent="search">
      <label class="filter-item">
        <span>公报编号</span>
        <input v-model="query" required data-testid="annex-check-query" />
      </label>
      <button class="btn" type="submit" data-testid="annex-check-search">打开附件检查</button>
    </form>

    <p class="workflow-message" role="status" data-testid="annex-check-message">{{ message }}</p>

    <section class="panel" data-testid="annex-check-resource">
      <h3>检查资源</h3>
      <p data-testid="annex-check-resource-state">
        {{ resource.started ? `检查专用请求已发起（${resource.startedAt}），当前${resource.released ? '已放行' : '等待放行中'}` : '尚未发起检查专用请求' }}
      </p>
      <button class="btn" type="button" data-testid="release-check" :disabled="resource.released" @click="release">
        放行检查
      </button>
      <p class="muted">检查等待期间，签发、发布登记与重查都可以照常落账，不依赖这条请求。</p>
    </section>

    <template v-if="state">
      <table class="data-table">
        <thead>
          <tr>
            <th>附件名称</th>
            <th>附件形式</th>
            <th>关联公报</th>
            <th>表头意见</th>
            <th>表头审查</th>
            <th>附件状态</th>
            <th>随发判断</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="annex in state.annexes" :key="annex.id" :data-testid="`annex-row-${annex.id}`">
            <td>{{ annex['附件名称'] }}</td>
            <td>{{ annex['附件形式'] }}</td>
            <td>{{ annex['公报编号'] || '—' }}</td>
            <td>
              <input v-model="opinions[annex.id]" :data-testid="`header-opinion-${annex.id}`" placeholder="表头意见" />
            </td>
            <td>{{ annex['表头审查'] || '未提交' }}</td>
            <td>{{ annex.status }}</td>
            <td>{{ annex.status === '已核准' && !String(annex['表头审查'] ?? '').includes('待审') ? '可随发' : '暂不随发（待格式审查）' }}</td>
          </tr>
          <tr v-if="!state.annexes.length">
            <td colspan="7" class="empty-state">该公报没有登记附件，正文按单发办理</td>
          </tr>
        </tbody>
      </table>

      <div class="page-actions">
        <button
          v-for="annex in state.annexes.filter(item => String(item['附件形式'] ?? '').includes('表格'))"
          :key="annex.id"
          class="btn"
          type="button"
          :data-testid="`submit-header-${annex.id}`"
          @click="submitHeader(annex.id)"
        >
          表头意见单独送格式审查（{{ annex['附件名称'] }}）
        </button>
      </div>

      <section class="panel" data-testid="correction-panel">
        <h3>同号正文更正</h3>
        <p v-if="state.correctionPending" data-testid="correction-state">
          已受理同号正文更正（{{ state.corrections[0]['重签状态'] }}）；原已签单发件暂未撤签。
        </p>
        <p v-else class="muted">尚未受理同号正文更正。</p>
        <label class="body-editor-label">
          <span>更正后的正文</span>
          <textarea v-model="correctedBody" rows="3" data-testid="correction-body"></textarea>
        </label>
        <div class="page-actions">
          <button class="btn" type="button" data-testid="accept-correction" @click="acceptCorrection">
            受理同号正文更正
          </button>
          <button class="btn" type="button" data-testid="resign-correction" :disabled="!state.correctionPending" @click="resign">
            更正件重新核对并签发
          </button>
        </div>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'

import { getIssueState, resignCorrection, submitTableHeaderOpinion, acceptBodyCorrection } from '@/domain/issue-check'
import {
  annexCheckState,
  ensureAnnexCheckRequest,
  onAnnexCheckChange,
  releaseAnnexCheck,
} from '@/data/annex-check-service'

const query = ref('')
const message = ref('')
const state = ref<ReturnType<typeof getIssueState>>()
const opinions = reactive<Record<number, string>>({})
const correctedBody = ref('')
const resource = reactive(annexCheckState())
let stopListening: (() => void) | null = null

function refreshResource() {
  Object.assign(resource, annexCheckState())
}

onMounted(() => {
  // 只有首次进入附件检查时才发起检查专用请求
  ensureAnnexCheckRequest()
  refreshResource()
  stopListening = onAnnexCheckChange(refreshResource)
})

onBeforeUnmount(() => {
  stopListening?.()
})

function search() {
  const code = query.value.trim()
  if (!code) return
  message.value = ''
  state.value = getIssueState(code)
  correctedBody.value = state.value.body
  for (const key of Object.keys(opinions)) delete opinions[Number(key)]
  for (const annex of state.value.annexes) {
    opinions[Number(annex.id)] = String(annex['表头意见'] ?? '')
  }
}

function release() {
  message.value = releaseAnnexCheck().message
  refreshResource()
}

function submitHeader(annexId: number) {
  if (!state.value) return
  const outcome = submitTableHeaderOpinion(annexId, String(opinions[annexId] ?? ''), '格式审查员')
  message.value = outcome.message
  state.value = getIssueState(state.value.code)
}

function acceptCorrection() {
  if (!state.value) return
  const outcome = acceptBodyCorrection(state.value.code, correctedBody.value, '附件审查员')
  message.value = outcome.message
  state.value = getIssueState(state.value.code)
}

function resign() {
  if (!state.value) return
  const outcome = resignCorrection(state.value.code, '赵签发', correctedBody.value)
  message.value = outcome.message
  state.value = getIssueState(state.value.code)
}
</script>

<style scoped>
.panel { padding: 1rem; border: 1px solid #cfdbd5; border-radius: .5rem; background: #fff; margin-bottom: 1rem; }
.panel h3 { margin: 0 0 .5rem; }
.workflow-message { min-height: 1.5em; }
.muted { color: #50665e; font-size: .85em; }
</style>
