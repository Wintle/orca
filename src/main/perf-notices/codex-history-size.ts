import {
  CODEX_HISTORY_NOTICE_BYTES,
  type CodexHistoryNoticeReading
} from '../../shared/diagnostics/perf-notice-signals'
import {
  getCodexHistoryDiskUsage,
  releaseCodexHistoryDiskUsage
} from '../codex/history/disk-usage/codex-history-disk-usage'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import { estimateDeletedWorkspaceCodexHistory } from '../workspaces/cleanup/chat-history/deleted-workspace-chat-history'

const NOTICE_READER = 'perf-notice-codex-history'
const READ_DEADLINE_MS = 3 * 60_000

let active: {
  controller: AbortController
  windows: Set<number>
  result: Promise<CodexHistoryNoticeReading | null>
} | null = null

export function releaseCodexHistoryNoticeReading(windowId: number): void {
  if (active?.windows.delete(windowId) && active.windows.size === 0) {
    active.controller.abort()
  }
}

async function measure(
  store: RuntimeStore,
  signal: AbortSignal
): Promise<CodexHistoryNoticeReading> {
  const usage = await getCodexHistoryDiskUsage(store.getSettings(), NOTICE_READER)
  signal.throwIfAborted()
  if (usage.bytes < CODEX_HISTORY_NOTICE_BYTES) {
    return { status: usage.complete ? 'small' : 'unknown' }
  }
  const freeableBytes = await estimateDeletedWorkspaceCodexHistory(store, signal)
  signal.throwIfAborted()
  return { status: 'large', freeableBytes }
}

/** Keeps one scan even if a disconnected window leaves it stuck on a filesystem call. */
export function readCodexHistoryForNotice(
  store: RuntimeStore,
  windowId: number
): Promise<CodexHistoryNoticeReading | null> {
  // Windows' directory reads are not bounded by the stat walk's time budget.
  if (process.platform === 'win32' || store.getSettings().deleteAgentTranscriptsWithWorkspace) {
    return Promise.resolve(null)
  }
  if (!active) {
    const controller = new AbortController()
    const { signal } = controller
    const abandoned = new Promise<null>((resolve) => {
      signal.addEventListener(
        'abort',
        () => {
          releaseCodexHistoryDiskUsage(NOTICE_READER)
          resolve(null)
        },
        { once: true }
      )
    })
    const timer = setTimeout(() => controller.abort(), READ_DEADLINE_MS)
    timer.unref?.()
    const running = measure(store, signal)
    active = {
      controller,
      windows: new Set(),
      result: Promise.race([running.catch(() => null), abandoned]).finally(() =>
        clearTimeout(timer)
      )
    }
    const finished = (): void => {
      active = null
    }
    void running.then(finished, finished)
  }
  if (active.controller.signal.aborted) {
    return Promise.resolve(null)
  }
  active.windows.add(windowId)
  return active.result
}
