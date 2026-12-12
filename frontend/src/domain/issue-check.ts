// 正文单发核对：签发前确认正文能否脱离附件单独刊发，
// 发布登记只按实际签发的正文与随发材料办理，重查保留核对人与所核正文。
//
// 本文件的读写全部是同步的本地数据操作。附件检查页另有一条检查专用请求，
// 签发、发布和重查都不会等待它，检查请求仍挂起时也能落账。

import type { ActionResult, EntryRow } from '@/data/types'
import { listRows, saveRows, syncFromStorage } from '@/data/local-store'
import { checkProofingBeforeApproval } from './cross-module'

export type CheckMethod = '签发人当场' | '经办人补办'

export interface MaterialScopeItem {
  id: number
  name: string
  form: string
  ready: boolean
  reason: string
}

export interface StandaloneCheckResult {
  ok: boolean
  missing: string[]
  message: string
  body: string
  bodyHash: string
  materials: MaterialScopeItem[]
  sentMaterials: string[]
  excludedMaterials: string[]
  tableHeadersPending: boolean
}

export interface IssueState {
  code: string
  article: EntryRow | null
  annexes: EntryRow[]
  approvals: EntryRow[]
  body: string
  signed: EntryRow | null
  signedBody: string
  signedMaterials: string
  signedExcluded: string
  excludedMaterials: string[]
  check: StandaloneCheckResult
  corrections: EntryRow[]
  correctionPending: boolean
  bodyMismatch: boolean
}

export interface CheckOutcome extends ActionResult {
  code?: string
  missing?: string[]
  approval?: EntryRow
  signedBody?: string
}

// ====== helpers ======

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function rowsForCode(module: string, field: string, code: string): EntryRow[] {
  return listRows(module).filter((row) => text(row[field]) === code)
}

export function bodyHash(body: string): string {
  let hash = 0
  for (let i = 0; i < body.length; i++) {
    hash = ((hash << 5) - hash) + body.charCodeAt(i)
    hash = hash & hash
  }
  return `BODY-${Math.abs(hash).toString(16).padStart(8, '0')}`
}

export function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export function timestamp(): string {
  return new Date().toLocaleString('zh-CN', { hour12: false })
}

export function articleForCode(code: string): EntryRow | null {
  return listRows('article').find((row) =>
    text(row['公报编号']) === code || text(row['文稿标识']) === code,
  ) ?? null
}

export function annexesForCode(code: string): EntryRow[] {
  return listRows('annex').filter((row) => {
    const linked = text(row['公报编号'])
    if (linked) return linked === code
    return text(row['附件标识']).includes(code)
  })
}

function nextId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

function scopeItem(annex: EntryRow): MaterialScopeItem {
  const form = text(annex['附件形式'])
  const headerReview = text(annex['表头审查'])
  const headerPending = headerReview !== '' && !/已核准|通过|已完成/.test(headerReview)
  const approved = annex.status === '已核准' && !annex.abnormal && !annex.pending
  const ready = approved && !headerPending
  const reason = ready
    ? '可随发'
    : !approved
      ? `附件状态为${annex.status}`
      : `表头审查${headerReview || '未完成'}`
  return {
    id: Number(annex.id),
    name: text(annex['附件名称']) || `附件${annex.id}`,
    form,
    ready,
    reason,
  }
}

/**
 * 正文单发核对规则：
 * - 正文不得为空；
 * - 正文把数据交给附件（写“详见附件”），而同公报又有表格附件时，
 *   读者需要的合计必须留在正文里，不能只留在待审表格中。
 */
export function evaluateStandaloneBody(body: string, annexes: EntryRow[]): StandaloneCheckResult {
  const value = (body ?? '').trim()
  const materials = annexes.map(scopeItem)
  const missing: string[] = []
  if (!value) missing.push('正文为空')

  const mentionsAnnex = /详见附件|见附件/.test(value)
  const hasTotal = /合计|总计|总共/.test(value)
  const hasTable = materials.some((item) => item.form.includes('表格'))
  if (mentionsAnnex && hasTable && !hasTotal) {
    missing.push('正文中仍缺合计')
  }

  return {
    ok: missing.length === 0,
    missing,
    message: missing.length
      ? `正文单发核对未通过：${missing.join('；')}`
      : '正文单发核对通过，可脱离附件单独刊发',
    body: value,
    bodyHash: bodyHash(value),
    materials,
    sentMaterials: materials.filter((item) => item.ready).map((item) => `${item.name}（${item.form}）`),
    excludedMaterials: materials.filter((item) => !item.ready).map((item) => `${item.name}（${item.form}，${item.reason}）`),
    tableHeadersPending: materials.some((item) => item.form.includes('表格') && !item.ready),
  }
}

function signedApprovals(code: string): EntryRow[] {
  return rowsForCode('approval', '文稿编号', code)
    .filter((row) => row.status === '已核准' && !row.abnormal)
    .sort((a, b) => Number(a.id) - Number(b.id))
}

export function openCorrections(code: string): EntryRow[] {
  return listRows('retract').filter((row) => {
    if (row.status !== '已核准' || row.abnormal) return false
    if (/已重签/.test(text(row['重签状态']))) return false
    const linked = text(row['关联公报']) || text(row['更正事项'])
    return linked.includes(code)
  })
}

export function getIssueState(code: string): IssueState {
  syncFromStorage()
  const article = articleForCode(code)
  const annexes = annexesForCode(code)
  const approvals = rowsForCode('approval', '文稿编号', code)
  const signedList = signedApprovals(code)
  const signed = signedList.length ? signedList[signedList.length - 1] : null
  const body = text(article?.['正文内容']) || text(signed?.['所核正文']) || text(signed?.['送审正文'])
  const signedBody = signed ? (text(signed['所核正文']) || text(signed['送审正文']) || body) : ''
  const corrections = openCorrections(code)
  return {
    code,
    article,
    annexes,
    approvals,
    body,
    signed,
    signedBody,
    signedMaterials: text(signed?.['随发材料']),
    signedExcluded: text(signed?.['未随发材料']),
    excludedMaterials: annexes.filter((item) => !scopeItem(item).ready).map((item) => `${text(item['附件名称'])}（${text(item['附件形式'])}）`),
    check: evaluateStandaloneBody(body, annexes),
    corrections,
    correctionPending: corrections.length > 0,
    bodyMismatch: Boolean(signed && signedBody && body && signedBody !== body),
  }
}

// ====== 审签：正文单发核对 + 签发 ======

interface SignMaterialSnapshot {
  sent: string
  excluded: string
}

function materialSnapshot(signedMaterials: string, signedExcluded: string): SignMaterialSnapshot {
  return {
    sent: signedMaterials || '无（正文单发）',
    excluded: signedExcluded,
  }
}

function markApprovalCheckFailed(approval: EntryRow, body: string, result: StandaloneCheckResult, method: CheckMethod): void {
  const rows = listRows('approval')
  const index = rows.findIndex((row) => Number(row.id) === Number(approval.id))
  if (index < 0) return
  const updated: EntryRow = {
    ...rows[index],
    '送审正文': body,
    '核对方式': method,
    '核对状态': '待核对',
    '实际核对人': '',
    '所核正文': '',
    '核对意见': result.message,
    '核对时间': timestamp(),
  }
  const next = [...rows]
  next[index] = updated
  saveRows('approval', next)
}

function applyCheckAndSign(
  approval: EntryRow,
  body: string,
  checkedBy: string,
  method: CheckMethod,
  result: StandaloneCheckResult,
): EntryRow {
  const rows = listRows('approval')
  const index = rows.findIndex((row) => Number(row.id) === Number(approval.id))
  const snapshot = materialSnapshot(result.sentMaterials.join('、'), result.excludedMaterials.join('、'))
  const updated: EntryRow = {
    ...rows[index],
    '送审正文': body,
    '所核正文': body,
    '实际核对人': checkedBy,
    '核对方式': method,
    '核对状态': '已核对',
    '核对时间': timestamp(),
    '核对意见': result.message,
    '随发材料': snapshot.sent,
    '未随发材料': snapshot.excluded,
    '签发日期': text(rows[index]['签发日期']) || today(),
    status: '已核准',
    pending: false,
    abnormal: false,
  }
  const next = [...rows]
  next[index] = updated
  saveRows('approval', next)
  return updated
}

/** 签发：未核对时由签发人对送审正文当场做单发核对，通过后一并签发。 */
export function signApproval(approvalId: number, checkedBy: string): CheckOutcome {
  syncFromStorage()
  const approval = listRows('approval').find((row) => Number(row.id) === approvalId)
  if (!approval) return { ok: false, message: `没有找到编号为 ${approvalId} 的审签记录` }
  if (approval.status === '已撤回') return { ok: false, message: '这条审签记录已撤回，不能签发' }
  if (approval.status === '已核准') {
    return { ok: true, message: '这条审签记录已签发', approval }
  }

  const code = text(approval['文稿编号'])
  const proof = checkProofingBeforeApproval(code)
  if (!proof.canApprove) return { ok: false, message: proof.message }

  const article = articleForCode(code)
  const annexes = annexesForCode(code)
  const awaitingEditor = text(approval['核对方式']) === '经办人补办' && text(approval['核对状态']) === '待核对'
  if (awaitingEditor) {
    return {
      ok: false,
      message: '已退回原经办人补办正文单发核对；经办人确认前只有这一笔待核对的送签，暂不能签发',
      code: 'WAITING_EDITOR_CHECK',
    }
  }
  const alreadyChecked = text(approval['核对状态']) === '已核对' && text(approval['所核正文']) !== ''
  const body = alreadyChecked
    ? text(approval['所核正文'])
    : text(approval['送审正文']) || text(article?.['正文内容'])
  const result = evaluateStandaloneBody(body, annexes)

  if (!result.ok) {
    markApprovalCheckFailed(approval, body, result, alreadyChecked ? (text(approval['核对方式']) as CheckMethod) || '签发人当场' : '签发人当场')
    return {
      ok: false,
      message: `${result.message}；审签仍保持待签`,
      code: result.missing.includes('正文中仍缺合计') ? 'MISSING_TOTAL' : 'CHECK_FAILED',
      missing: result.missing,
    }
  }

  if (alreadyChecked) {
    // 经办人已核对：按核对时的正文快照签发，不再取后来改过的正文
    const updated = applyCheckAndSign(approval, body, text(approval['实际核对人']) || checkedBy, text(approval['核对方式']) as CheckMethod || '经办人补办', result)
    return { ok: true, message: `已按经办人核对的正文签发（实际核对人：${text(updated['实际核对人'])}）`, approval: updated }
  }

  const signer = checkedBy || text(approval['签发人']) || '签发人'
  const updated = applyCheckAndSign(approval, body, signer, '签发人当场', result)
  return {
    ok: true,
    message: `签发人已当场完成正文单发核对并签发（所核正文 ${bodyHash(body)}）`,
    approval: updated,
  }
}

/** 退回原经办人补办单发核对；同一公报同时只保留一笔待核对的送签。 */
export function returnToEditorCheck(approvalId: number, signer: string): CheckOutcome {
  syncFromStorage()
  const approval = listRows('approval').find((row) => Number(row.id) === approvalId)
  if (!approval) return { ok: false, message: `没有找到编号为 ${approvalId} 的审签记录` }
  if (approval.status === '已核准') return { ok: false, message: '这条审签记录已签发，不能再退回补办' }
  if (approval.status === '已撤回') return { ok: false, message: '这条审签记录已撤回，不能退回补办' }

  const code = text(approval['文稿编号'])
  const article = articleForCode(code)
  const body = text(approval['送审正文']) || text(article?.['正文内容'])
  const result = evaluateStandaloneBody(body, annexesForCode(code))

  const existing = listRows('approval').find((row) =>
    text(row['文稿编号']) === code &&
    row.status !== '已核准' && row.status !== '已撤回' &&
    text(row['核对方式']) === '经办人补办' &&
    text(row['核对状态']) === '待核对' &&
    Number(row.id) !== Number(approval.id),
  )
  if (existing) {
    return {
      ok: true,
      message: `已有一笔待核对的送签（实际核对人待经办人确认），未重复创建`,
      code: 'SINGLE_PENDING',
      approval: existing,
    }
  }

  const rows = listRows('approval')
  const index = rows.findIndex((row) => Number(row.id) === Number(approval.id))
  const updated: EntryRow = {
    ...rows[index],
    '送审正文': body,
    '核对方式': '经办人补办',
    '核对状态': '待核对',
    '实际核对人': '',
    '所核正文': '',
    '核对意见': result.ok ? `待经办人确认单发核对（${signer || '签发人'}退回）` : result.message,
    '核对时间': timestamp(),
    status: '待审读',
    pending: true,
    abnormal: false,
  }
  const next = [...rows]
  next[index] = updated
  saveRows('approval', next)
  return {
    ok: true,
    message: result.ok
      ? '已退回原经办人补办单发核对；经办人确认前只有这一笔待核对的送签'
      : `已退回原经办人补办单发核对；当前${result.message}`,
    approval: updated,
    missing: result.missing,
  }
}

/** 经办人补办完成单发核对并递交签发（不对应签发动作本身）。 */
export function confirmEditorCheck(approvalId: number, editor: string, bodyText?: string): CheckOutcome {
  syncFromStorage()
  const approval = listRows('approval').find((row) => Number(row.id) === approvalId)
  if (!approval) return { ok: false, message: `没有找到编号为 ${approvalId} 的审签记录` }
  if (approval.status === '已核准') return { ok: false, message: '这条审签记录已签发，无需再补办核对' }
  if (text(approval['核对方式']) !== '经办人补办') {
    return { ok: false, message: '这笔送签不是退回经办人补办的单发核对' }
  }

  const code = text(approval['文稿编号'])
  const article = articleForCode(code)
  const body = (bodyText ?? text(approval['送审正文']) ?? '').trim() || text(article?.['正文内容'])
  const result = evaluateStandaloneBody(body, annexesForCode(code))
  const rows = listRows('approval')
  const index = rows.findIndex((row) => Number(row.id) === Number(approval.id))

  if (!result.ok) {
    const failed: EntryRow = {
      ...rows[index],
      '送审正文': body,
      '实际核对人': editor,
      '核对状态': '待核对',
      '所核正文': '',
      '核对意见': result.message,
      '核对时间': timestamp(),
      pending: true,
    }
    const failedNext = [...rows]
    failedNext[index] = failed
    saveRows('approval', failedNext)
    return { ok: false, message: result.message, code: 'MISSING_TOTAL', missing: result.missing, approval: failed }
  }

  const updated: EntryRow = {
    ...rows[index],
    '送审正文': body,
    '所核正文': body,
    '实际核对人': editor,
    '核对方式': '经办人补办',
    '核对状态': '已核对',
    '核对时间': timestamp(),
    '核对意见': `${result.message}（经办人确认）`,
    '随发材料': result.sentMaterials.join('、') || '无（正文单发）',
    '未随发材料': result.excludedMaterials.join('、'),
    status: '待审读',
    pending: true,
    abnormal: false,
  }
  const next = [...rows]
  next[index] = updated
  saveRows('approval', next)
  return { ok: true, message: '经办人已完成单发核对，已递交签发（签发将采用所核正文）', approval: updated }
}

// ====== 正文版本与更正 ======

/** 修改正文：补入合计等。只同步尚未签发的送签正文，已签件快照保持不变。 */
export function updateArticleBody(articleId: number, bodyText: string, operator: string): CheckOutcome {
  syncFromStorage()
  const articles = listRows('article')
  const index = articles.findIndex((row) => Number(row.id) === articleId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${articleId} 的公报文稿` }
  const code = text(articles[index]['公报编号']) || text(articles[index]['文稿标识'])
  const next = [...articles]
  next[index] = {
    ...articles[index],
    '正文内容': bodyText,
    '备注': `${text(articles[index]['备注'])}${text(articles[index]['备注']) ? '；' : ''}正文于 ${timestamp()} 由${operator || '经办人'}补正`,
  }
  saveRows('article', next)

  const approvals = listRows('approval')
  const approvalNext = approvals.map((row) => {
    if (text(row['文稿编号']) !== code) return row
    if (row.status === '已核准' || row.status === '已撤回') return row
    return { ...row, '送审正文': bodyText }
  })
  saveRows('approval', approvalNext)
  return { ok: true, message: '正文已保存；未签发的送签正文已同步，已签件保持原样' }
}

/** 受理同号正文更正：更正件保持“待重签”，不覆盖已签件的所核正文。 */
export function acceptBodyCorrection(code: string, correctedBody: string, operator: string): CheckOutcome {
  syncFromStorage()
  const article = articleForCode(code)
  if (!article) return { ok: false, message: `没有找到公报 ${code}` }
  updateArticleBody(Number(article.id), correctedBody, operator)

  const retracts = listRows('retract')
  const existing = retracts.find((row) =>
    text(row['关联公报']) === code || text(row['更正事项']).includes(code),
  )
  const payload: Record<string, string | number | boolean> = {
    '关联公报': code,
    '更正事项': text(existing?.['更正事项']) || `${code} 同号正文更正`,
    '重签状态': '待重签',
    '更正日期': today(),
    '经手编辑': operator || '附件审查员',
    '登记日期': today(),
    '备注': '附件审查发现合计来自待审表格；原已签单发稿暂未撤签',
    status: '已核准',
    pending: false,
    abnormal: false,
  }
  const id = nextId(retracts)
  const entry: EntryRow = {
    id,
    status: '已核准',
    pending: false,
    abnormal: false,
    '撤回理由': '同号正文更正',
    '更正标识': `RET-${code}-${id}`,
    ...payload,
  }
  if (existing) {
    const index = retracts.findIndex((row) => Number(row.id) === Number(existing.id))
    const next = [...retracts]
    next[index] = { ...existing, ...payload }
    saveRows('retract', next)
  } else {
    saveRows('retract', [entry, ...retracts])
  }
  return { ok: true, message: `已受理 ${code} 的正文更正，更正件待重新核对签发；原签发稿仍可保留为本次单发` }
}

/** 更正件重新实签：新建一条已核准的审签记录，标记更正已重签。 */
export function resignCorrection(code: string, signer: string, bodyText?: string): CheckOutcome {
  syncFromStorage()
  const article = articleForCode(code)
  const body = (bodyText ?? text(article?.['正文内容'])).trim()
  const annexes = annexesForCode(code)
  const result = evaluateStandaloneBody(body, annexes)
  if (!result.ok) {
    return { ok: false, message: result.message, code: 'MISSING_TOTAL', missing: result.missing }
  }
  const approvals = listRows('approval')
  const id = nextId(approvals)
  const entry: EntryRow = {
    id,
    status: '已核准',
    pending: false,
    abnormal: false,
    '文稿编号': code,
    '签发人': signer || '签发人',
    '签发日期': today(),
    '送审正文': body,
    '所核正文': body,
    '随发材料': result.sentMaterials.join('、') || '无（正文单发）',
    '未随发材料': result.excludedMaterials.join('、'),
    '实际核对人': signer || '签发人',
    '核对方式': '签发人当场',
    '核对状态': '已核对',
    '核对时间': timestamp(),
    '核对意见': '更正件重新核对后签发',
    '审签标识': `APPR-${code}-${id}`,
    '经手编辑': signer || '签发人',
    '登记日期': today(),
    '备注': '同号更正件重新实签',
  }
  saveRows('approval', [...approvals, entry])

  const retracts = listRows('retract')
  const nextRetract = retracts.map((row) => {
    const linked = text(row['关联公报']) || text(row['更正事项'])
    if (!linked.includes(code) || row.status !== '已核准') return row
    return { ...row, '重签状态': '已重签', '重签审签标识': text(entry['审签标识']) }
  })
  saveRows('retract', nextRetract)
  return { ok: true, message: `更正件已重新核对并签发（${text(entry['审签标识'])}）`, approval: entry }
}

// ====== 附件表头意见：可在格式审查单独提交 ======

/**
 * 把表格表头意见送格式审查单独提交。
 * 只生成格式审查记录并回填附件上的“表头审查”，不代替附件核准，
 * 因此正文单发时这张表格仍会被列为“未随发、待格式审查”。
 */
export function submitTableHeaderOpinion(
  annexId: number,
  opinion: string,
  reviewer: string,
): ActionResult {
  syncFromStorage()
  const annex = listRows('annex').find((row) => Number(row.id) === annexId)
  if (!annex) return { ok: false, message: `没有找到编号为 ${annexId} 的附件` }
  const code = text(annex['公报编号']) || '未关联公报'
  const formats = listRows('format')
  const id = nextId(formats)
  const formatRow: EntryRow = {
    id,
    status: '已核准',
    pending: false,
    abnormal: false,
    '格式项目': `${code}-表头审查-${text(annex['附件名称']) || annex.id}`,
    '审查结论': opinion || '表头意见单独提交',
    '审查人': reviewer || '格式审查员',
    '审查标识': `FMT-${code}-${id}`,
    '经手编辑': reviewer || '格式审查员',
    '登记日期': today(),
    '备注': '附件表头意见单独提交；附件仍待原格式审查',
  }
  saveRows('format', [...formats, formatRow])

  const annexes = listRows('annex')
  const index = annexes.findIndex((row) => Number(row.id) === annexId)
  const next = [...annexes]
  next[index] = { ...annexes[index], '表头审查': '已提交格式审查（待审）', '表头意见': opinion || text(annexes[index]['表头意见']) }
  saveRows('annex', next)
  return { ok: true, message: `表头意见已单独送格式审查（${formatRow['审查标识']}）；表格仍待原有格式审查` }
}

// ====== 发布登记 ======

export interface PublishOptions {
  checkedBy?: string
  useSignedBody?: boolean
  decision?: 'keep-original' | 'hold'
}

/** 更正受理后的处置：保留原签发稿作为本次单发，或暂停本次单发留待重签。 */
export type CorrectionDecision = 'keep-original' | 'hold'

export function decideCorrection(publishId: number, decision: CorrectionDecision, checkedBy: string): CheckOutcome {
  syncFromStorage()
  const rows = listRows('publish')
  const index = rows.findIndex((row) => Number(row.id) === publishId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${publishId} 的发布登记` }
  const code = text(rows[index]['公报编号'])
  const state = getIssueState(code)
  if (!state.correctionPending) {
    return { ok: false, message: '当前没有待重签的同号正文更正' }
  }
  if (!state.signed) return { ok: false, message: '尚无已签发的单发稿可保留' }
  if (decision === 'hold') {
    return registerPublish(publishId, { decision: 'hold', checkedBy })
  }
  return registerPublish(publishId, { decision: 'keep-original', checkedBy })
}

function credentialForBody(code: string, body: string): EntryRow | null {
  const list = signedApprovals(code).filter((row) => text(row['所核正文']) === body)
  return list.length ? list[list.length - 1] : null
}

export function adoptSignedBody(publishId: number): CheckOutcome {
  syncFromStorage()
  const rows = listRows('publish')
  const index = rows.findIndex((row) => Number(row.id) === publishId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${publishId} 的发布登记` }
  const code = text(rows[index]['公报编号'])
  const state = getIssueState(code)
  if (!state.signed || !state.signedBody) return { ok: false, message: '尚无已签发的正文，无法改用' }
  const next = [...rows]
  next[index] = { ...rows[index], '所核正文': state.signedBody }
  saveRows('publish', next)
  return { ok: true, message: '已改用实际签发的完整正文', signedBody: state.signedBody }
}

/**
 * 按实际签发的材料登记发布。
 * - 只接受已被签发过（存在于某条已核准审签的所核正文）的正文；
 * - 未重签的更正件不能作为正式发布；
 * - 缺省保留原签发稿作为本次单发，明确选择 hold 时暂停本次单发、留待重签。
 */
export function registerPublish(publishId: number, options: PublishOptions = {}): CheckOutcome {
  syncFromStorage()
  const rows = listRows('publish')
  const index = rows.findIndex((row) => Number(row.id) === publishId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${publishId} 的发布登记` }
  const row = rows[index]
  if (row.status === '已撤回') return { ok: false, message: '这条发布登记已撤回，不能办理' }
  if (row.status === '已核准' && !row.abnormal) return { ok: true, message: '这条发布登记已办结' }

  const code = text(row['公报编号'])
  const state = getIssueState(code)
  if (!state.signed) {
    return { ok: false, message: `${code} 尚无完成正文单发核对并签发的记录，不能登记发布`, code: 'NO_SIGNED' }
  }

  const awaitingResign = /未重签/.test(text(row['正文版本']))
  let requested = text(row['所核正文'])
  let credential: EntryRow | null
  if (options.decision === 'hold') {
    const checker = options.checkedBy || text(row['经手编辑']) || '经办人'
    const held: EntryRow = {
      ...row,
      '所核正文': state.signedBody,
      '正文版本': '更正件（未重签）',
      '实际核对人': checker,
      '核查时间': timestamp(),
      '核对意见': '本次单发暂停：原签发凭据保留，更正件待重新核对签发',
      '备注': '本次单发暂停，留待更正件重新核对签发后办理；原签发凭据仍保留在记录中',
      '签发凭据': text(state.signed['审签标识']) || `审签#${state.signed.id}`,
      '随发材料': text(state.signed['随发材料']) || '无（正文单发）',
      '未随发材料': text(state.signed['未随发材料']) || state.excludedMaterials.join('、'),
      status: '待审读',
      pending: true,
      abnormal: false,
    }
    const next = [...rows]
    next[index] = held
    saveRows('publish', next)
    return { ok: true, message: '本次单发已暂停并落账：原签发凭据与更正件均保留，更正实签前不能登记', code: 'HELD', approval: held }
  }

  if (awaitingResign) {
    if (state.correctionPending) {      return { ok: false, message: '本次单发已暂停，更正件尚未重新签发，不能登记发布', code: 'WAITING_RESIGN' }
    }
    requested = state.signedBody
    credential = credentialForBody(code, requested)
  } else {
    if (options.useSignedBody || !requested) {
      requested = state.signedBody
    }
    credential = credentialForBody(code, requested)
    if (!credential && state.correctionPending) {
      // 更正受理后，经办人从原记录点登记：只要预填的不是更正正文本身，
      // 就按原签发稿作为本次单发（更正留待下次）。
      const isCorrectionBody = Boolean(state.body) && requested === state.body
      if (!isCorrectionBody) {
        requested = state.signedBody
        credential = credentialForBody(code, requested)
      }
    }
    if (!credential) {
      return {
        ok: false,
        message: '发布登记所核正文与实际签发的正文不一致，请改用已经签发的完整正文；不能用未重签的更正件登记发布',
        code: 'BODY_MISMATCH',
        signedBody: state.signedBody,
      }
    }
  }

  // 所核正文必须是实际签发过的正文（可以是较早的原签件，不能是未重签的更正件）
  if (requested !== state.signedBody && !credential) {
    return {
      ok: false,
      message: '发布登记所核正文不是实际签发的正文，不能把未重签的更正件作为正式发布',
      code: 'BODY_MISMATCH',
      signedBody: state.signedBody,
    }
  }

  const check = evaluateStandaloneBody(requested, state.annexes)
  if (!check.ok) {
    return { ok: false, message: check.message, code: 'CHECK_FAILED', missing: check.missing }
  }

  const checker = options.checkedBy || text(row['经手编辑']) || text(credential?.['实际核对人']) || '经办人'
  const sent = text(credential?.['随发材料']) || '无（正文单发）'
  const excluded = text(credential?.['未随发材料']) || check.excludedMaterials.join('、')
  const unresolvedCorrection = state.correctionPending && state.bodyMismatch
  const noteParts = [text(row['备注'])]
  if (unresolvedCorrection) {
    noteParts.push('同号更正未重签，留待下次办理；本次按原签发正文刊发')
  }
  const published: EntryRow = {
    ...row,
    '所核正文': requested,
    '正文版本': bodyHash(requested),
    '随发材料': sent,
    '未随发材料': excluded,
    '实际核对人': checker,
    '签发凭据': text(credential?.['审签标识']) || (credential ? `审签#${credential.id}` : ''),
    '核查时间': timestamp(),
    '核对意见': `按实际签发正文办理（${bodyHash(requested)}）`,
    '备注': noteParts.filter(Boolean).join('；'),
    status: '已核准',
    pending: false,
    abnormal: false,
  }
  const next = [...rows]
  next[index] = published
  saveRows('publish', next)

  return {
    ok: true,
    message: `发布登记已办结：刊发所核正文 ${bodyHash(requested)}；随发材料：${sent}${excluded ? `；本次未随发：${excluded}` : ''}`,
    approval: published,
    signedBody: requested,
  }
}

/** 重查发布：只读回原记录所核正文与材料范围，并补充实际核对人。 */
export function recheckPublish(publishId: number, checkedBy: string): CheckOutcome & { materials?: string; excluded?: string } {
  syncFromStorage()
  const rows = listRows('publish')
  const index = rows.findIndex((row) => Number(row.id) === publishId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${publishId} 的发布登记` }
  const row = rows[index]
  if (row.status !== '已核准' || row.abnormal) {
    return { ok: false, message: '只有已办结的发布登记才能重查' }
  }
  const body = text(row['所核正文'])
  if (!body) return { ok: false, message: '这条发布记录缺少所核正文，不能重查' }

  const updated: EntryRow = {
    ...row,
    '实际核对人': checkedBy || text(row['实际核对人']) || '经办人',
    '重查时间': timestamp(),
    '重查意见': `重查确认刊发正文 ${bodyHash(body)}，材料范围保持不变`,
  }
  const next = [...rows]
  next[index] = updated
  saveRows('publish', next)
  return {
    ok: true,
    message: `重查完成：正文 ${bodyHash(body)}；随发材料：${text(row['随发材料']) || '无'}${text(row['未随发材料']) ? `；本次未随发：${text(row['未随发材料'])}` : ''}`,
    approval: updated,
    signedBody: body,
    materials: text(row['随发材料']),
    excluded: text(row['未随发材料']),
  }
}

/** 供页面读回已经办结的发布记录。 */
export function publishReadback(publishId: number): {
  row: EntryRow | null
  body: string
  bodyHash: string
  materials: string
  excluded: string
  checker: string
} {
  syncFromStorage()
  const row = listRows('publish').find((item) => Number(item.id) === publishId) ?? null
  const body = text(row?.['所核正文'])
  return {
    row,
    body,
    bodyHash: body ? bodyHash(body) : '',
    materials: text(row?.['随发材料']),
    excluded: text(row?.['未随发材料']),
    checker: text(row?.['实际核对人']),
  }
}
