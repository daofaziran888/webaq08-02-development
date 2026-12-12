// 附件检查专用请求。
//
// 普通附件登记、附件查询都不触发这条请求；只有首次进入附件检查视图时才开始请求一次，
// 请求发出后保持等待放行。签发、发布登记与重查都不等待这条请求，检查未放行也能落账。

export const ANNEX_CHECK_ENDPOINT = '/api/annex-check/resource'
const STORAGE_KEY = 'gazette-edit-desk:annex-check'

interface CheckState {
  started: boolean
  released: boolean
  startedAt: string
  requestCount: number
}

const INITIAL: CheckState = { started: false, released: false, startedAt: '', requestCount: 0 }

let state: CheckState = { ...INITIAL }
let loaded = false

function load(): void {
  if (loaded) return
  loaded = true
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) state = { ...INITIAL, ...(JSON.parse(raw) as CheckState) }
  } catch {
    state = { ...INITIAL }
  }
}

function persist(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}

const ANNEX_EVENT = 'gazette-annex-check-change'

function emit(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ANNEX_EVENT))
  }
}

export function onAnnexCheckChange(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(ANNEX_EVENT, listener)
  return () => window.removeEventListener(ANNEX_EVENT, listener)
}

export function annexCheckState(): CheckState {
  load()
  return { ...state }
}

/** 首次进入附件检查时调用；之后重复进入（含刷新）不会再次请求。 */
export function ensureAnnexCheckRequest(): void {
  load()
  if (state.started) return
  state = {
    started: true,
    released: false,
    startedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    requestCount: state.requestCount + 1,
  }
  persist()
  emit()
  if (typeof fetch !== 'function') return
  try {
    // 生产浏览器里这条专用请求保持挂起等待放行；业务动作不走这里。
    void fetch(ANNEX_CHECK_ENDPOINT, {
      method: 'GET',
      headers: { 'X-Check-Purpose': 'annex-table-header' },
      cache: 'no-store',
    }).catch(() => {
      // 检查资源不可达时由页面提示人工放行，不影响签发与发布登记
    })
  } catch {
    // 忽略同步网络异常
  }
}

/** 放行检查：此后表格仍按原有格式审查办理。 */
export function releaseAnnexCheck(): { ok: boolean; message: string } {
  load()
  if (!state.started) {
    return { ok: false, message: '尚未进入附件检查，未发起检查专用请求' }
  }
  if (state.released) return { ok: true, message: '检查已放行' }
  state = { ...state, released: true }
  persist()
  emit()
  return { ok: true, message: '检查已放行，表格可按原有格式审查办理' }
}

/** 测试与重开页面时复位这条专用请求（不影响业务台账）。 */
export function resetAnnexCheckRequest(): void {
  state = { ...INITIAL }
  loaded = true
  persist()
  emit()
}
