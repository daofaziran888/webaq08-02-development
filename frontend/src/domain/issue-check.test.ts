import { beforeEach, describe, expect, it } from 'vitest'

import { SEED_ROWS } from '@/data/seed'
import { listRows, saveRows, syncFromStorage } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { runAction } from '@/api/local-service'
import {
  acceptBodyCorrection,
  bodyHash,
  confirmEditorCheck,
  evaluateStandaloneBody,
  getIssueState,
  publishReadback,
  recheckPublish,
  registerPublish,
  resignCorrection,
  returnToEditorCheck,
  signApproval,
  submitTableHeaderOpinion,
  updateArticleBody,
} from './issue-check'

const CODE = 'GB2026-101'
const FULL_BODY = '北岭步道将于 2026 年 10 月 1 日对外开放。全线共设服务点 12 处，合计 12 处；其余安排详见附件。'
const EMPTY_BODY = '北岭步道将于 2026 年 10 月 1 日对外开放。沿线服务点位置、开放时段及停车安排详见附件。'

function reset(): void {
  saveRows('article', structuredClone(SEED_ROWS.article))
  saveRows('approval', structuredClone(SEED_ROWS.approval))
  saveRows('annex', structuredClone(SEED_ROWS.annex))
  saveRows('publish', structuredClone(SEED_ROWS.publish))
  saveRows('proofing', structuredClone(SEED_ROWS.proofing))
  saveRows('format', structuredClone(SEED_ROWS.format))
  saveRows('retract', structuredClone(SEED_ROWS.retract))
  syncFromStorage()
}

function approvalId(): number {
  const row = listRows('approval').find((item) => item['文稿编号'] === CODE)
  if (!row) throw new Error('缺少测试审签记录')
  return Number(row.id)
}

function publishId(): number {
  const row = listRows('publish').find((item) => item['公报编号'] === CODE)
  if (!row) throw new Error('缺少测试发布登记')
  return Number(row.id)
}

function setApproval(partial: Record<string, string | number | boolean>): void {
  const rows = listRows('approval')
  const index = rows.findIndex((row) => Number(row.id) === approvalId())
  const next = [...rows]
  next[index] = { ...rows[index], ...partial } as EntryRow
  saveRows('approval', next)
}

describe('annex format inspection', () => {
  beforeEach(reset)

  it('keeps the table pending when only the header opinion is submitted', () => {
    const outcome = submitTableHeaderOpinion(4, '表头单位与正文不一致', '孙格式')
    expect(outcome.ok).toBe(true)
    const annex = listRows('annex').find((row) => Number(row.id) === 4)!
    expect(annex['表头审查']).toContain('待审')
    expect(listRows('format').some((row) => row['备注']?.toString().includes('表头意见'))).toBe(true)
    // 表格仍待原有格式审查，正文单发时不能随发
    const issue = getIssueState(CODE)
    expect(issue.check.materials.find((item) => item.id === 4)?.ready).toBe(false)
  })
})

describe('standalone-body check', () => {
  beforeEach(reset)

  it('rejects a body that says 详见附件 without the reader total', () => {
    const annexes = listRows('annex').filter((row) => row['公报编号'] === CODE)
    const result = evaluateStandaloneBody(EMPTY_BODY, annexes)
    expect(result.ok).toBe(false)
    expect(result.missing).toContain('正文中仍缺合计')
  })

  it('accepts the same body once the total is kept', () => {
    const annexes = listRows('annex').filter((row) => row['公报编号'] === CODE)
    expect(evaluateStandaloneBody(FULL_BODY, annexes).ok).toBe(true)
  })

  it('accepts a body that never refers to the annex', () => {
    const annexes = listRows('annex').filter((row) => row['公报编号'] === CODE)
    expect(evaluateStandaloneBody('北岭步道开放。', annexes).ok).toBe(true)
  })
})

describe('signing with editor handoff', () => {
  beforeEach(reset)

  it('keeps the approval pending and points at the missing total on a direct sign attempt', () => {
    const id = approvalId()
    const outcome = signApproval(id, '赵签发')
    expect(outcome.ok).toBe(false)
    expect(outcome.code).toBe('MISSING_TOTAL')
    expect(outcome.message).toContain('正文中仍缺合计')
    expect(listRows('approval').find((row) => Number(row.id) === id)?.status).toBe('待审读')
  })

  it('waits for the editor confirmation and then signs the confirmed body', () => {
    const id = approvalId()
    const returned = returnToEditorCheck(id, '赵签发')
    expect(returned.ok).toBe(true)

    // 经办人确认前不能由签发人先行签发
    expect(signApproval(id, '赵签发').ok).toBe(false)

    updateArticleBody(Number(getIssueState(CODE).article?.id), FULL_BODY, '林经办')
    const confirmed = confirmEditorCheck(id, '林经办')
    expect(confirmed.ok).toBe(true)

    const signed = signApproval(id, '赵签发')
    expect(signed.ok).toBe(true)
    const record = listRows('approval').find((row) => Number(row.id) === id)!
    expect(record.status).toBe('已核准')
    expect(record['实际核对人']).toBe('林经办')
    expect(record['所核正文']).toBe(FULL_BODY)
  })

  it('only leaves one pending check request when returned twice', () => {
    const id = approvalId()
    returnToEditorCheck(id, '赵签发')
    const before = listRows('approval').filter((row) => row['核对方式'] === '经办人补办').length
    returnToEditorCheck(id, '赵签发')
    const after = listRows('approval').filter((row) => row['核对方式'] === '经办人补办').length
    expect(before).toBe(1)
    expect(after).toBe(1)
  })

  it('lets the signer check on the spot and sign in one step', () => {
    updateArticleBody(Number(getIssueState(CODE).article?.id), FULL_BODY, '林经办')
    const outcome = signApproval(approvalId(), '赵签发')
    expect(outcome.ok).toBe(true)
    const record = listRows('approval').find((row) => Number(row.id) === approvalId())!
    expect(record['核对方式']).toBe('签发人当场')
    expect(record['实际核对人']).toBe('赵签发')
    expect(record['所核正文']).toBe(FULL_BODY)
  })
})

describe('publish by actually signed material', () => {
  beforeEach(reset)

  function signNow(): void {
    updateArticleBody(Number(getIssueState(CODE).article?.id), FULL_BODY, '林经办')
    expect(signApproval(approvalId(), '赵签发').ok).toBe(true)
  }

  it('rejects a stale window registering the old unsigned body', () => {
    signNow()
    const id = publishId()
    const outcome = registerPublish(id)
    expect(outcome.ok).toBe(false)
    expect(outcome.code).toBe('BODY_MISMATCH')
    expect(listRows('publish').find((row) => Number(row.id) === id)?.status).toBe('拟稿')
  })

  it('uses a snapshot not signed in this window but signed elsewhere', () => {
    // 另一个窗口签发的正文已经落账，本窗口按旧 JSON 提交也应能识别
    updateArticleBody(Number(getIssueState(CODE).article?.id), FULL_BODY, '林经办')
    expect(signApproval(approvalId(), '赵签发').ok).toBe(true)
    const signed = listRows('approval').find((row) => Number(row.id) === approvalId())!
    // 冲刷模块缓存，模拟另一窗口从 localStorage 读到的最新数据
    syncFromStorage()
    expect(getIssueState(CODE).signedBody).toBe(String(signed['所核正文']))
  })

  it('registers at once after adopting the signed full body and keeps the excluded table', () => {
    signNow()
    const id = publishId()
    const adoptRows = listRows('publish')
    const index = adoptRows.findIndex((row) => Number(row.id) === id)
    const next = [...adoptRows]
    next[index] = { ...adoptRows[index], '所核正文': FULL_BODY }
    saveRows('publish', next)

    const outcome = registerPublish(id)
    expect(outcome.ok).toBe(true)
    const record = listRows('publish').find((row) => Number(row.id) === id)!
    expect(record.status).toBe('已核准')
    expect(record['实际核对人']).toBe('钱经办')
    expect(record['所核正文']).toBe(FULL_BODY)
    expect(String(record['未随发材料'])).toContain('步道服务点一览表')

    const readback = publishReadback(id)
    expect(readback.bodyHash).toBe(bodyHash(FULL_BODY))
    expect(readback.materials).toContain('无（正文单发）')
  })

  it('keeps the readback unchanged after reopening the finished record', () => {
    signNow()
    const id = publishId()
    const adoptRows = listRows('publish')
    const index = adoptRows.findIndex((row) => Number(row.id) === id)
    const next = [...adoptRows]
    next[index] = { ...adoptRows[index], '所核正文': FULL_BODY }
    saveRows('publish', next)
    registerPublish(id)
    const first = publishReadback(id)

    syncFromStorage()
    const again = publishReadback(id)
    expect(again.body).toBe(first.body)
    expect(again.materials).toBe(first.materials)
    expect(again.excluded).toBe(first.excluded)
    expect(again.checker).toBe(first.checker)
  })
})

describe('correction received while the old signed issue is untouched', () => {
  beforeEach(reset)

  function signNow(): void {
    updateArticleBody(Number(getIssueState(CODE).article?.id), FULL_BODY, '林经办')
    expect(signApproval(approvalId(), '赵签发').ok).toBe(true)
  }

  it('allows keeping the original signed body for this issue and defers the correction', () => {
    signNow()
    const signedId = approvalId()
    acceptBodyCorrection(CODE, `${FULL_BODY}（更正后补记）`, '附件审查员')

    const state = getIssueState(CODE)
    expect(state.correctionPending).toBe(true)
    // 原窗口仍停在原已签件上
    expect(state.signed?.id).toBe(signedId)

    const id = publishId()
    const outcome = registerPublish(id)
    expect(outcome.ok).toBe(true)
    const record = listRows('publish').find((row) => Number(row.id) === id)!
    expect(record['所核正文']).toBe(FULL_BODY)
    expect(record['签发凭据']).toContain('APPR-GB2026-101')
    expect(record['备注']).toContain('留待下次办理')

    // 更正件仍未重签
    expect(getIssueState(CODE).corrections[0]['重签状态']).toBe('待重签')
  })

  it('allows holding the issue with both credentials kept, blocked until resigned', () => {
    signNow()
    acceptBodyCorrection(CODE, `${FULL_BODY}（更正后补记）`, '附件审查员')
    const id = publishId()
    const held = registerPublish(id, { decision: 'hold' })
    expect(held.ok).toBe(true)
    expect(held.code).toBe('HELD')

    const record = listRows('publish').find((row) => Number(row.id) === id)!
    expect(record.status).toBe('待审读')
    expect(record['正文版本']).toContain('未重签')
    expect(record['签发凭据']).toContain('APPR-GB2026-101')

    // 更正实签前不能登记
    expect(registerPublish(id).code).toBe('WAITING_RESIGN')

    // 更正件重新实签后可登记
    const resigned = resignCorrection(CODE, '赵签发')
    expect(resigned.ok).toBe(true)
    const done = registerPublish(id)
    expect(done.ok).toBe(true)
    expect(listRows('publish').find((row) => Number(row.id) === id)?.status).toBe('已核准')

    const recheck = recheckPublish(id, '钱经办')
    expect(recheck.ok).toBe(true)
    expect(recheck.signedBody).toBe(`${FULL_BODY}（更正后补记）`)
    expect(recheck.excluded).toContain('步道服务点一览表')
  })

  it('refuses to publish the corrected but unsigned body', () => {
    signNow()
    acceptBodyCorrection(CODE, `${FULL_BODY}（更正后补记）`, '附件审查员')
    const id = publishId()
    const rows = listRows('publish')
    const index = rows.findIndex((row) => Number(row.id) === id)
    const next = [...rows]
    next[index] = { ...rows[index], '所核正文': `${FULL_BODY}（更正后补记）` }
    saveRows('publish', next)

    const outcome = registerPublish(id)
    expect(outcome.ok).toBe(false)
    expect(outcome.code).toBe('BODY_MISMATCH')
    expect(listRows('publish').find((row) => Number(row.id) === id)?.status).toBe('拟稿')
  })

  it('rechecks using the original signed body, not the correction', () => {
    signNow()
    acceptBodyCorrection(CODE, `${FULL_BODY}（更正后补记）`, '附件审查员')
    const id = publishId()
    const rows = listRows('publish')
    const index = rows.findIndex((row) => Number(row.id) === id)
    const next = [...rows]
    next[index] = { ...rows[index], '所核正文': FULL_BODY }
    saveRows('publish', next)
    expect(registerPublish(id).ok).toBe(true)

    const recheck = recheckPublish(id, '钱经办')
    expect(recheck.signedBody).toBe(FULL_BODY)
    expect(recheck.excluded).toContain('步道服务点一览表')
  })
})

describe('control article with the total already in the body', () => {
  beforeEach(reset)

  it('signs and publishes without special handling', () => {
    const code = 'GB2026-102'
    const approval = listRows('approval').find((row) => row['文稿编号'] === code)!
    expect(signApproval(Number(approval.id), '赵签发').ok).toBe(true)

    const publish = listRows('publish').find((row) => row['公报编号'] === code)!
    const outcome = registerPublish(Number(publish.id))
    expect(outcome.ok).toBe(true)
    const record = listRows('publish').find((row) => Number(row.id) === Number(publish.id))!
    expect(record['实际核对人']).toBe('钱经办')
    expect(String(record['未随发材料'])).toBe('')
  })
})

describe('module action wiring', () => {
  beforeEach(reset)

  it('routes 签发 and 登记发布 through the standalone check', () => {
    const id = approvalId()
    const failed = runAction('approval', id, '签发')
    expect(failed.ok).toBe(false)
    expect(failed.message).toContain('正文中仍缺合计')

    updateArticleBody(Number(getIssueState(CODE).article?.id), FULL_BODY, '林经办')
    expect(runAction('approval', id, '签发').ok).toBe(true)

    const publish = listRows('publish').find((row) => row['公报编号'] === CODE)!
    const publishResult = runAction('publish', Number(publish.id), '登记发布')
    // 预填的旧正文被拒绝，须改用实际签发的正文
    expect(publishResult.ok).toBe(false)
    expect(publishResult.message).toContain('改用已经签发的完整正文')

    const adoptRows = listRows('publish')
    const index = adoptRows.findIndex((row) => Number(row.id) === Number(publish.id))
    const next = [...adoptRows]
    next[index] = { ...adoptRows[index], '所核正文': FULL_BODY }
    saveRows('publish', next)
    expect(runAction('publish', Number(publish.id), '登记发布').ok).toBe(true)
  })
})
