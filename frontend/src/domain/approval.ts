import type { EntryRow } from '@/data/types'

export const MODULE = 'approval'
export const ENTITY = '审签记录'
export const NAME = '审签记录'
export const OPERATION_TERM = "签发"
export const FIELDS = ["文稿编号", "签发人", "签发日期", "送审正文", "随发材料", "未随发材料", "实际核对人", "核对方式", "核对状态", "所核正文", "审签标识", "经手编辑", "登记日期", "备注"]
export const REQUIRED_FIELDS = ["文稿编号", "签发人", "签发日期"]
export const STATUS_ORDER = ["拟稿", "待审读", "已核准", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"签发": "已核准", "正文单发核对": "待审读", "退回经办人补办核对": "待审读", "送交审读": "待审读", "申请撤回": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
