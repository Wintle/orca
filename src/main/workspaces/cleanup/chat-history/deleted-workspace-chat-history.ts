import type { RuntimeStore } from '../../../runtime/construction/runtime-store-contract'
import {
  AI_VAULT_SCOPE_PATHS_MAX_COUNT,
  type AiVaultAgent,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { WORKSPACE_CLEANUP_RULE_GRACE_MS } from '../../../../shared/workspace-cleanup/workspace-cleanup-evaluation'
import { isDeleteAgentTranscriptsEnabled } from '../../../../shared/settings/workspace-chat-history-settings'
import { listAiVaultSessions } from '../../../ai-vault/listing/cached-session-list'
import { deleteHostAiVaultSessionsPermanently } from '../../../ai-vault/deletion/host-session-delete'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { readListedFolders, readWorkspaceParents } from './deleted-workspace-folders'
import {
  sweepGoneWorkspaceFolderGroups,
  type ChatHistorySweepResult,
  type GoneFolderGroupKeptCounts
} from './gone-workspace-folder-groups'
import {
  forgetHostNativeChats,
  listHostNativeChats,
  nativeChatWorkspaceFolder
} from './deleted-workspace-native-chats'
import { isChatStillIdleInGoneFolder } from './transcript-last-cwd'
import { checkCodexRolloutStillIdleInGoneFolder } from './codex-rollout-last-cwd'
import { parseWslUncPath } from '../../../../shared/file-access/wsl-paths'
import {
  createCodexRolloutDeleteKeptCounts,
  deleteCodexRolloutsPermanently,
  type CodexRolloutDeleteKeptCounts
} from '../../../codex/history/cleanup/codex-rollout-permanent-delete'
import { listHostCodexRolloutHomes } from '../../../codex/history/cleanup/codex-host-rollout-homes'
import { createCodexRolloutHistoryReferencesClient } from '../../../codex/history/cleanup/codex-rollout-history-references-client'
import {
  createCodexWriterLockSession,
  prepareCodexRolloutWriterLocks
} from '../../../codex/history/cleanup/codex-rollout-writer-lock'
import {
  buildChatHistorySweepSummary,
  logChatHistorySweepSummary,
  type ChatHistorySweepKeptCounts,
  type ChatHistorySweepSummary
} from './chat-history-sweep-summary'

export type { ChatHistorySweepKeptCounts, ChatHistorySweepResult, ChatHistorySweepSummary }
export type ChatHistorySweepParts = {
  transcripts: ChatHistorySweepResult
  orcaChats: ChatHistorySweepResult
}
export type ChatHistoryTarget = Pick<AiVaultSession, 'agent' | 'filePath'>

export type SweptSession = Pick<
  AiVaultSession,
  | 'agent'
  | 'filePath'
  | 'cwd'
  | 'createdAt'
  | 'modifiedAt'
  | 'executionHostId'
  | 'structuredSession'
>

export type ChatHistorySweepDeps = {
  store: RuntimeStore
  now: number
  signal?: AbortSignal
  listSessions: (scopePaths: string[], signal?: AbortSignal) => Promise<AiVaultSession[]>
  deleteSessions: (
    targets: ChatHistoryTarget[],
    shouldDelete: (target: ChatHistoryTarget) => Promise<boolean>,
    stillGone: () => Promise<boolean>
  ) => Promise<ChatHistorySweepResult>
  listNativeChats?: () => readonly AgentSessionRecord[]
  forgetNativeChats?: (
    chats: AgentSessionRecord[],
    shouldForget: (chat: AgentSessionRecord) => Promise<boolean>
  ) => Promise<ChatHistorySweepResult>
  isEnabled: () => boolean
  isOrcaChatsEnabled?: () => boolean
  codexKept?: CodexRolloutDeleteKeptCounts
  prepareTargets?: (targets: readonly ChatHistoryTarget[]) => Promise<void>
  onSummary?: (summary: ChatHistorySweepSummary) => void
}

const SWEPT_AGENTS: ReadonlySet<AiVaultAgent> = new Set(['claude', 'codex'])

export function isSweepableAgentSession(session: SweptSession): boolean {
  return isLocalTranscript(session) && Number.isFinite(Date.parse(session.modifiedAt))
}

function isLocalTranscript(session: SweptSession): boolean {
  return (
    normalizeExecutionHostId(session.executionHostId) === LOCAL_EXECUTION_HOST_ID &&
    SWEPT_AGENTS.has(session.agent) &&
    !parseWslUncPath(session.filePath)
  )
}

function classifySession(
  session: SweptSession,
  now: number
): 'sweepable' | 'idleGrace' | 'ignored' {
  if (!isLocalTranscript(session)) {
    return 'ignored'
  }
  const modifiedAt = Date.parse(session.modifiedAt)
  return !Number.isFinite(modifiedAt) || now - modifiedAt < WORKSPACE_CLEANUP_RULE_GRACE_MS
    ? 'idleGrace'
    : 'sweepable'
}

export async function listInScope(
  deps: ChatHistorySweepDeps,
  scopePaths: string[]
): Promise<SweptSession[]> {
  const sessions = new Map<string, SweptSession>()
  for (let start = 0; start < scopePaths.length; start += AI_VAULT_SCOPE_PATHS_MAX_COUNT) {
    const batch = scopePaths.slice(start, start + AI_VAULT_SCOPE_PATHS_MAX_COUNT)
    for (const {
      agent,
      filePath,
      cwd,
      createdAt,
      modifiedAt,
      executionHostId,
      structuredSession
    } of await deps.listSessions(batch, deps.signal)) {
      sessions.set(filePath, {
        agent,
        filePath,
        cwd,
        createdAt,
        modifiedAt,
        executionHostId,
        structuredSession
      })
    }
  }
  return [...sessions.values()]
}

export function deleteTranscriptTargets(
  deps: ChatHistorySweepDeps,
  key: string,
  targets: ChatHistoryTarget[],
  stillGone: () => Promise<boolean>
): Promise<ChatHistorySweepResult> {
  return deps.deleteSessions(
    targets,
    async (target) => {
      const idle =
        target.agent === 'codex'
          ? (await checkCodexRolloutStillIdleInGoneFolder(target.filePath, key, Date.now())) ===
            'eligible'
          : await isChatStillIdleInGoneFolder(target.filePath, key, Date.now())
      return idle && stillGone()
    },
    stillGone
  )
}

/** Deletes Orca chats and, under their own setting, transcripts whose Orca workspace folder is gone, however the workspace was deleted. */
export async function sweepDeletedWorkspaceChatHistory(
  deps: ChatHistorySweepDeps
): Promise<ChatHistorySweepParts> {
  const result: ChatHistorySweepResult = { deleted: 0, failed: 0, freedBytes: 0 }
  const listed = await readListedFolders(deps.store)
  if (!listed.complete) {
    console.info('[workspace-cleanup] Chat history sweep skipped: listed folders incomplete')
    return { transcripts: result, orcaChats: result }
  }
  const parents = await readWorkspaceParents(deps.store, listed)
  if (parents.ids.size === 0) {
    if (deps.isEnabled()) {
      console.info('[workspace-cleanup] Chat history sweep skipped: no workspace parent folders')
    }
    return { transcripts: result, orcaChats: result }
  }
  const groupKept: GoneFolderGroupKeptCounts = {
    stillExists: 0,
    notInParent: 0,
    listedClaim: 0,
    stillAllowedFalse: 0
  }
  let idleGrace = 0
  let resumedElsewhere = 0
  let unreadable = 0
  const scope = { ...deps, listed, parentIds: parents.ids, kept: groupKept }
  const sessions = deps.isEnabled() ? await listInScope(deps, parents.scopePaths) : []
  const candidates: { path: string; chat: ChatHistoryTarget }[] = []
  for (const session of sessions) {
    if (!session.cwd) {
      continue
    }
    const status = classifySession(session, deps.now)
    if (status === 'sweepable') {
      candidates.push({
        path: session.cwd,
        chat: { agent: session.agent, filePath: session.filePath }
      })
    } else if (status === 'idleGrace') {
      idleGrace += 1
    }
  }
  const transcripts = await sweepGoneWorkspaceFolderGroups(
    scope,
    candidates,
    (key, targets, stillGone) =>
      deps.deleteSessions(
        targets,
        async (target) => {
          if (target.agent === 'codex') {
            const verdict = await checkCodexRolloutStillIdleInGoneFolder(
              target.filePath,
              key,
              Date.now()
            )
            if (verdict !== 'eligible') {
              if (verdict === 'idleGrace') {
                idleGrace += 1
              } else if (verdict === 'resumedElsewhere') {
                resumedElsewhere += 1
              } else {
                unreadable += 1
              }
              return false
            }
            if (!(await stillGone())) {
              groupKept.stillAllowedFalse += 1
              return false
            }
            return true
          }
          return (
            (await isChatStillIdleInGoneFolder(target.filePath, key, Date.now())) && stillGone()
          )
        },
        stillGone
      ),
    deps.prepareTargets ? (groups) => deps.prepareTargets?.(groups.flat()) : undefined
  )
  if (deps.isEnabled()) {
    const summary = buildChatHistorySweepSummary({
      listed: sessions.length,
      transcripts,
      groupKept,
      idleGrace,
      resumedElsewhere,
      unreadable,
      codexKept: deps.codexKept
    })
    if (deps.onSummary) {
      deps.onSummary(summary)
    } else {
      logChatHistorySweepSummary(summary)
    }
  }
  const { listNativeChats, forgetNativeChats, isOrcaChatsEnabled } = deps
  const nativeChats =
    listNativeChats && forgetNativeChats && isOrcaChatsEnabled?.()
      ? await sweepGoneWorkspaceFolderGroups(
          {
            store: deps.store,
            signal: deps.signal,
            listed,
            parentIds: parents.ids,
            isEnabled: isOrcaChatsEnabled
          },
          listNativeChats().flatMap((record) => {
            const path = nativeChatWorkspaceFolder(record, deps.now)
            return path ? [{ path, chat: record }] : []
          }),
          (_key, chats, stillGone) => forgetNativeChats(chats, stillGone)
        )
      : result
  return { transcripts, orcaChats: nativeChats }
}

export function createHostTranscriptSweepDeps(
  store: RuntimeStore,
  signal: AbortSignal | undefined,
  getReferences: () => ReturnType<typeof createCodexRolloutHistoryReferencesClient>,
  isEnabled: () => boolean
): Pick<
  ChatHistorySweepDeps,
  | 'store'
  | 'now'
  | 'signal'
  | 'listSessions'
  | 'deleteSessions'
  | 'isEnabled'
  | 'prepareTargets'
  | 'codexKept'
> {
  const writerLocks = createCodexWriterLockSession()
  const codexKept = createCodexRolloutDeleteKeptCounts()
  const listCodexHomes = () => listHostCodexRolloutHomes(store.getSettings())
  return {
    store,
    now: Date.now(),
    signal,
    codexKept,
    prepareTargets: (targets) =>
      prepareCodexRolloutWriterLocks(writerLocks, targets, listCodexHomes, signal),
    listSessions: async (scopePaths, scanSignal) =>
      (
        await listAiVaultSessions(
          { unlimited: true, scopePaths, scopeOnly: true },
          { signal: scanSignal }
        )
      ).sessions,
    deleteSessions: async (targets, shouldDelete, stillGone) => {
      const isCodex = (target: ChatHistoryTarget): boolean => target.agent === 'codex'
      const others = targets.filter((target) => !isCodex(target))
      const codex = targets.filter(isCodex)
      const empty: ChatHistorySweepResult = { deleted: 0, failed: 0, freedBytes: 0 }
      const swept =
        others.length > 0 ? await deleteHostAiVaultSessionsPermanently(others, shouldDelete) : empty
      const rollouts =
        codex.length > 0
          ? await deleteCodexRolloutsPermanently(
              codex,
              shouldDelete,
              listCodexHomes,
              getReferences(),
              stillGone,
              { referenceScope: 'backfill', writerLocks, kept: codexKept, signal }
            )
          : empty
      return {
        deleted: swept.deleted + rollouts.deleted,
        failed: swept.failed + rollouts.failed,
        freedBytes: swept.freedBytes + rollouts.freedBytes
      }
    },
    isEnabled
  }
}

/** The sweep against this host's real session history: AI Vault's listing and its validated delete. */
export function deleteChatHistoryOfDeletedWorkspaces(
  store: RuntimeStore,
  signal: AbortSignal,
  options?: {
    onlyOrcaChats?: ReadonlySet<string>
    includeTranscripts?: boolean
    includeOrcaChats?: boolean
  }
): Promise<ChatHistorySweepParts> {
  const onlyOrcaChats = options?.onlyOrcaChats
  const includeTranscripts = options?.includeTranscripts === true && !onlyOrcaChats
  const includeOrcaChats = options?.includeOrcaChats !== false
  // One fork index for the whole sweep, created lazily only when Codex rollouts are actually deleted.
  let references: ReturnType<typeof createCodexRolloutHistoryReferencesClient> | null = null
  const getReferences = (): ReturnType<typeof createCodexRolloutHistoryReferencesClient> => {
    references ??= createCodexRolloutHistoryReferencesClient(signal)
    return references
  }
  return sweepDeletedWorkspaceChatHistory({
    ...createHostTranscriptSweepDeps(
      store,
      signal,
      getReferences,
      () => includeTranscripts && isDeleteAgentTranscriptsEnabled(store.getSettings())
    ),
    // A retry of chats left for later lists no transcripts and checks only those chats.
    listNativeChats: onlyOrcaChats
      ? () => listHostNativeChats().filter((chat) => onlyOrcaChats.has(chat.sessionId))
      : listHostNativeChats,
    forgetNativeChats: forgetHostNativeChats,
    isOrcaChatsEnabled: () =>
      includeOrcaChats && store.getSettings().deleteOrcaChatsWithWorkspace === true
  }).finally(async () => {
    if (references) {
      await references.save()
      await references.close()
    }
  })
}
