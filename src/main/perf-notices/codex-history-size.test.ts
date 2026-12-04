import { it, expect, vi } from 'vitest'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import { readCodexHistoryForNotice } from './codex-history-size'

const fixture = vi.hoisted(() => ({
  scopePath: '',
  realpath: vi.fn<() => Promise<string>>()
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...fs,
    realpath: (...args: Parameters<typeof fs.realpath>) =>
      args[0] === fixture.scopePath ? fixture.realpath() : fs.realpath(...args)
  }
})

vi.mock('../codex/history/disk-usage/codex-history-disk-usage', () => ({
  getCodexHistoryDiskUsage: async () => ({ bytes: 12 * 1024 ** 3, rollouts: 100, complete: true }),
  releaseCodexHistoryDiskUsage: () => undefined
}))

vi.mock('../codex/history/cleanup/codex-host-rollout-homes', () => ({
  listHostCodexRolloutHomes: async () => ({ homes: [], protectedRoots: [] })
}))

vi.mock('../workspaces/cleanup/chat-history/deleted-workspace-folders', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../workspaces/cleanup/chat-history/deleted-workspace-folders')
  >()),
  readListedFolders: async () => ({ complete: true }),
  readWorkspaceParents: async () => ({ ids: new Set(['parent']), scopePaths: [fixture.scopePath] })
}))

vi.mock('../ai-vault/scan-service/session-scanner-background', () => ({
  scanAiVaultSessionsInBackground: async () => ({ sessions: [], issues: [] })
}))

it.skipIf(process.platform === 'win32')(
  'retires one slow scope read before admitting another notice',
  async () => {
    vi.useFakeTimers()
    fixture.scopePath = join(tmpdir(), 'orca-codex-notice-slow-scope')
    const started = Promise.withResolvers<void>()
    const pending = Promise.withResolvers<string>()
    fixture.realpath.mockResolvedValue(fixture.scopePath).mockImplementationOnce(() => {
      started.resolve()
      return pending.promise
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: storage is the fixture boundary
    const store = {
      getSettings: () => ({ deleteAgentTranscriptsWithWorkspace: false })
    } as unknown as RuntimeStore

    const first = readCodexHistoryForNotice(store, 1)
    try {
      await started.promise
      // With no window release or worker reply, only the notice deadline ends the caller's wait.
      await vi.advanceTimersByTimeAsync(3 * 60_000)
      expect(await first).toBeNull()

      for (let windowId = 2; windowId <= 11; windowId++) {
        expect(await readCodexHistoryForNotice(store, windowId)).toBeNull()
      }
      expect(fixture.realpath).toHaveBeenCalledTimes(1)

      pending.resolve(fixture.scopePath)
      await vi.advanceTimersByTimeAsync(0)
      expect(await readCodexHistoryForNotice(store, 12)).toEqual({
        status: 'large',
        freeableBytes: 0
      })
      expect(fixture.realpath).toHaveBeenCalledTimes(2)
    } finally {
      pending.resolve(fixture.scopePath)
      await vi.advanceTimersByTimeAsync(0)
      vi.useRealTimers()
    }
  }
)
