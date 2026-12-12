<template>
  <section class="page">
    <header class="page-head">
      <div>
        <h2>刊发办理</h2>
        <p class="page-desc">按公报编号核对校对、正文单发、审签、发布和归档登记；发布只按实际签发的材料办理。</p>
      </div>
    </header>
    <form class="filter-bar" @submit.prevent="search">
      <label class="filter-item">
        <span>公报编号</span>
        <input v-model="query" required data-testid="workflow-query" />
      </label>
      <button class="btn" type="submit" data-testid="workflow-search">查找公报</button>
    </form>
    <p class="workflow-message" role="status" data-testid="workflow-message">{{ message }}</p>
    <template v-if="result">
      <h3>{{ result.code }}</h3>

      <section class="check-panel" data-testid="standalone-check">
        <h4>正文单发核对</h4>
        <p data-testid="check-status">正文 {{ result.issue.check.ok ? '可脱离附件单独刊发' : '不能单独刊发' }}：{{ result.issue.check.message }}</p>
        <p v-if="result.issue.signed" class="muted" data-testid="signed-summary">
          已签发正文 {{ hash(result.issue.signedBody) }}，实际核对人：{{ result.issue.signed['实际核对人'] }}。
        </p>
        <div class="check-columns">
          <div>
            <h5>本次拟刊正文</h5>
            <pre class="body-preview" data-testid="check-body">{{ result.issue.signedBody || result.issue.body || '（正文为空）' }}</pre>
          </div>
          <div>
            <h5>随发材料</h5>
            <ul data-testid="check-materials">
              <li v-for="item in result.issue.check.materials" :key="item.id">
                {{ item.name }}（{{ item.form }}）— {{ item.ready ? '可随发' : `不随发：${item.reason}` }}
              </li>
              <li v-if="!result.issue.check.materials.length">无附件材料，正文单发</li>
            </ul>
          </div>
        </div>
        <div class="body-editor">
          <label class="body-editor-label">
            <span>补正正文（补入读者所需合计等）</span>
            <textarea v-model="draftBody" rows="4" data-testid="body-draft"></textarea>
          </label>
          <button class="btn" type="button" data-testid="save-body" @click="saveBody">保存正文补正</button>
        </div>
        <p v-if="result.issue.correctionPending" class="warn" data-testid="correction-pending">
          存在同号正文更正（待重签），已签单发件暂未撤签。
        </p>
      </section>

      <div class="workflow-stages">
        <section class="workflow-stage" aria-label="校对记录">
          <h4>校对记录</h4>
          <p>{{ result.proofingResult.message }}</p>
          <ul v-if="result.proofing.length">
            <li v-for="row in result.proofing" :key="row.id">
              <strong>{{ row['校对人'] }}</strong> {{ row['校对意见'] }}（{{ row.status }}）
            </li>
          </ul>
          <RouterLink to="/proofing">打开校对记录</RouterLink>
        </section>
        <section class="workflow-stage" aria-label="审签记录">
          <h4>审签记录</h4>
          <p v-if="!result.approval.length">暂无该公报的审签记录</p>
          <ul v-else>
            <li v-for="row in result.approval" :key="row.id" :data-testid="`approval-${row.id}`">
              <strong>{{ row['签发人'] }}</strong> {{ row['签发日期'] }}（{{ row.status }}）
              <span v-if="row['核对状态']" class="muted">核对：{{ row['核对状态'] }} {{ row['实际核对人'] ? `· ${row['实际核对人']}` : '' }}</span>
              <button v-if="canSign(row)" class="link" type="button" data-testid="sign" @click="execute('sign', row.id)">签发（当场核对）</button>
              <button v-if="canReturn(row)" class="link" type="button" data-testid="return-check" @click="execute('return-check', row.id)">退回经办人补办核对</button>
              <button v-if="canConfirm(row)" class="link" type="button" data-testid="confirm-editor-check" @click="execute('confirm-editor-check', row.id)">经办人确认单发核对</button>
            </li>
          </ul>
          <RouterLink to="/approval">打开审签记录</RouterLink>
        </section>
        <section class="workflow-stage" aria-label="发布登记">
          <h4>发布登记</h4>
          <p>{{ result.approvalResult.reason }}</p>
          <p v-if="!result.publication.length">暂无该公报的发布登记</p>
          <ul v-else>
            <li v-for="row in result.publication" :key="row.id" :data-testid="`publish-${row.id}`">
              <strong>{{ row['发布渠道'] }}</strong> {{ row['发布日期'] }}（{{ row.status }}）
              <p v-if="row['所核正文']" class="muted" data-testid="publish-body">
                所核正文 {{ hash(String(row['所核正文'])) }}；随发材料：{{ row['随发材料'] || '无' }}{{ row['未随发材料'] ? `；本次未随发：${row['未随发材料']}` : '' }}
              </p>
              <button v-if="canOperate(row.status)" class="link" type="button" data-testid="publish" @click="execute('publish', row.id)">登记发布</button>
              <template v-if="canOperate(row.status) && result.issue.correctionPending">
                <button class="link" type="button" data-testid="keep-original" @click="decide(row.id, 'keep-original')">保留原签发稿作本次单发</button>
                <button class="link" type="button" data-testid="hold-issue" @click="decide(row.id, 'hold')">暂停本次单发待重签</button>
              </template>
              <button
                v-if="canOperate(row.status) && result.issue.signedBody && String(row['所核正文'] ?? '') !== result.issue.signedBody"
                class="link"
                type="button"
                data-testid="adopt-signed"
                @click="adopt(row.id)"
              >改用已签发的完整正文</button>
              <button v-if="row.status === '已核准'" class="link" type="button" data-testid="recheck" @click="execute('recheck', row.id)">重查发布</button>
              <button v-if="row.status === '已核准' && !row.abnormal && !result.archive.length" class="link" type="button" @click="execute('create-archive', row.id)">创建归档登记</button>
            </li>
          </ul>
          <RouterLink to="/publish">打开发布登记</RouterLink>
        </section>
        <section class="workflow-stage" aria-label="归档管理">
          <h4>归档管理</h4>
          <p v-if="!result.archive.length">暂无该公报的归档登记</p>
          <ul v-else>
            <li v-for="row in result.archive" :key="row.id">
              <strong>{{ row['档案位置'] }}</strong> {{ row['保存份数'] }} 份（{{ row.status }}）
              <button v-if="canOperate(row.status)" class="link" type="button" @click="execute('confirm-archive', row.id)">确认归档</button>
            </li>
          </ul>
          <RouterLink to="/archive">打开归档管理</RouterLink>
        </section>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { lookupPublication, runPublicationOperation, type WorkflowOperation } from '@/domain/publication-workflow'
import { bodyHash, adoptSignedBody, decideCorrection, updateArticleBody } from '@/domain/issue-check'

const query = ref('')
const result = ref<ReturnType<typeof lookupPublication>>()
const message = ref('')
const draftBody = ref('')

// 另一窗口可能刚签发、刚受理更正；停留本页时定期重读台账，原记录始终反映最新核对状态。
const timer = window.setInterval(() => {
  if (result.value) result.value = lookupPublication(result.value.code)
}, 1500)
onBeforeUnmount(() => window.clearInterval(timer))

function hash(body: string) {
  return body ? bodyHash(body) : '—'
}

function search() {
  const code = query.value.trim()
  if (!code) return
  message.value = ''
  result.value = lookupPublication(code)
  draftBody.value = result.value.issue.body
}

function saveBody() {
  if (!result.value?.issue.article) {
    message.value = '找不到对应公报文稿，无法保存正文'
    return
  }
  const outcome = updateArticleBody(Number(result.value.issue.article.id), draftBody.value, '林经办')
  result.value = lookupPublication(result.value.code)
  message.value = outcome.message
}

function canOperate(status: string) {
  return status === '拟稿' || status === '待审读'
}

function canSign(row: Record<string, string | number | boolean>) {
  return row.status !== '已核准' && row.status !== '已撤回'
}

function canReturn(row: Record<string, string | number | boolean>) {
  return row.status !== '已核准' && row.status !== '已撤回' && row['核对方式'] !== '经办人补办'
}

function canConfirm(row: Record<string, string | number | boolean>) {
  return row.status !== '已核准' && row.status !== '已撤回' && row['核对方式'] === '经办人补办' && row['核对状态'] === '待核对'
}

function adopt(rowId: number) {
  const outcome = adoptSignedBody(rowId)
  result.value = lookupPublication(result.value!.code)
  message.value = outcome.message
}

function decide(rowId: number, decision: 'keep-original' | 'hold') {
  const outcome = decideCorrection(rowId, decision, '钱经办')
  result.value = lookupPublication(result.value!.code)
  message.value = outcome.message
}

function execute(operation: WorkflowOperation, rowId: number) {  if (!result.value) return
  const code = result.value.code
  const outcome = runPublicationOperation(code, operation, rowId)
  // 重新读回：另一窗口刚办过的签发/更正也会反映出来
  result.value = lookupPublication(code)
  message.value = outcome.message
}
</script>

<style scoped>
.workflow-stages {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
  gap: 1rem;
}
.workflow-stage {
  min-width: 0;
  padding: 1rem;
  border: 1px solid #d7e0ea;
  border-radius: .5rem;
  overflow-wrap: anywhere;
}
.workflow-stage h4 {
  margin: 0 0 .75rem;
}
.workflow-stage li {
  margin-bottom: .75rem;
}
.workflow-message {
  min-height: 1.5em;
}
.check-panel {
  padding: 1rem;
  border: 1px solid #cfdbd5;
  border-radius: .5rem;
  background: #fff;
  margin-bottom: 1rem;
}
.check-panel h4 { margin: 0 0 .5rem; }
.check-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
  gap: 1rem;
  margin-top: .75rem;
}
.check-columns h5 { margin: 0 0 .5rem; }
.body-preview {
  margin: 0;
  padding: .75rem;
  background: #f5f8f5;
  border-radius: .4rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.muted { color: #50665e; font-size: .85em; }
.warn { color: #8a5a12; }
.body-editor { margin-top: .75rem; display: flex; flex-wrap: wrap; gap: .75rem; align-items: flex-end; }
.body-editor-label { flex: 1 1 22rem; }
.body-editor-label span { display: block; color: #50665e; font-size: .8em; margin-bottom: .35rem; }
.body-editor textarea { width: 100%; font: inherit; padding: .5rem; border: 1px solid #9eafa4; border-radius: .4rem; }
</style>
