import {
  accessSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  type BigIntStats
} from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import {
  CODEX_HISTORY_NOTICE_BYTES,
  type CodexHistoryNoticeReading
} from '../../../../shared/diagnostics/perf-notice-signals'
import { isDefinitiveAbsence } from '../../../../shared/errors/definitive-filesystem-absence'
import { openDirectorySync } from '../../../../shared/open-directory'
import { WORKSPACE_CLEANUP_RULE_GRACE_MS } from '../../../../shared/workspace-cleanup/workspace-cleanup-evaluation'
import { extractString } from '../../../../shared/text/trimmed-string'
import { createAiVaultScopeCwdMatcher } from '../../../../shared/ai-vault/scanning/ai-vault-scope-cwd-match'
import { parseJsonObject } from '../../../ai-vault/parsing/session-json-object'
import { asRecord } from '../../../ai-vault/parsing/session-record-fields'
import { readCodexNonUserOrigin } from '../../../ai-vault/scanners/codex/session-scanner-codex-non-user-origin'
import { resolveHostCodexManagedHomeVerdict } from '../../../codex-accounts/managed-homes/host-codex-managed-home-ownership'
import { codexPhysicalRolloutId } from '../../../native-chat/transcript-history/codex/codex-rollout-history-source'
import {
  readZstdTranscriptSlice,
  zstdTranscriptStream
} from '../../../native-chat/transcript-streaming/transcript-zstd-decompression'
import {
  foldName,
  goneFolderKey,
  goneFolderOf,
  isStillGone,
  listedLinksUnchanged,
  resolveListedFolders,
  resolveWorkspaceParents,
  withWorkspaceFolderReadBudget
} from '../../../workspaces/cleanup/chat-history/deleted-workspace-folders'
import { settleCodexSessionMeta } from '../cleanup/codex-rollout-history-base-header'
import { createCodexRolloutForkLinks } from '../cleanup/codex-rollout-fork-links'
import { codexRolloutThreadId, rolloutStem } from '../cleanup/codex-rollout-names'
import {
  isOutsideProtectedRoots,
  resolveProtectedRoots
} from '../cleanup/codex-rollout-protected-roots'
import { extractCodexLockIds } from '../cleanup/codex-rollout-writer-lock'
import { WRITER_LOCKS } from '../shared-store/codex-thread-writer-locks'
import type { CodexHistoryPreviewRequest } from './codex-history-disk-usage-worker-protocol'

const METADATA_BYTES = 4096
const MAX_CANDIDATES = 20_000
const STOP = Symbol('preview budget exhausted')
const CHANGED = Symbol('preview inventory changed')

type Rollout = { path: string; stat: BigIntStats; stem: string | null }
const version = (stat: BigIntStats): string =>
  [stat.dev, stat.ino, stat.size, stat.nlink, stat.mtimeNs, stat.ctimeNs].join(':')

function copyGroup(name: string): string {
  return foldName(name.replace(/\.zst$|\.orca-legacy-copy\.(?:\d+|probe)$/i, ''))
}

/** A single bounded read-only inventory. The existing sweep rechecks independently before unlink. */
export async function previewCodexHistory(
  request: CodexHistoryPreviewRequest,
  maxCandidates = MAX_CANDIDATES,
  minimumBytes = CODEX_HISTORY_NOTICE_BYTES
): Promise<CodexHistoryNoticeReading> {
  const now = Date.now()
  const deadline = now + request.budget.timeMs
  let stopAt = deadline
  let entries = 0
  let total = 0
  let freeableBytes = 0
  const checkpoint = (): void => {
    if (Atomics.load(request.cancelled, 0) || Date.now() >= stopAt) {
      throw STOP
    }
  }
  const probe = <T>(operation: () => T): T => {
    checkpoint()
    return operation()
  }
  const optional = <T>(operation: () => T): T | null => {
    try {
      return probe(operation)
    } catch (error) {
      if (isDefinitiveAbsence(error)) {
        return null
      }
      throw error
    }
  }
  function* directory(path: string) {
    const handle = probe(() => openDirectorySync(path))
    try {
      for (;;) {
        if (entries >= request.budget.maxEntries) {
          throw STOP
        }
        const entry = probe(() => handle.readSync())
        if (!entry) {
          return
        }
        entries++
        yield entry
      }
    } finally {
      handle.closeSync()
    }
  }
  const aliases = new Map<string, string | null>()
  const directoryVersions = new Map<string, string>()
  const resolve = (path: string): string | null => {
    const real = optional(() => realpathSync(path))
    aliases.set(path, real)
    return real
  }
  const rememberDirectory = (path: string): void => {
    const stat = probe(() => lstatSync(path, { bigint: true }))
    if (!stat.isDirectory() || probe(() => realpathSync(path)) !== path) {
      throw CHANGED
    }
    const stamp = version(stat)
    if (directoryVersions.has(path) && directoryVersions.get(path) !== stamp) {
      throw CHANGED
    }
    directoryVersions.set(path, stamp)
  }
  const slab = Buffer.allocUnsafe(METADATA_BYTES)
  const read = (path: string, stat?: BigIntStats, offset = 0): Buffer => {
    const fd = probe(() =>
      openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    )
    try {
      const current = probe(() => fstatSync(fd, { bigint: true }))
      if (!current.isFile() || (stat && version(current) !== version(stat))) {
        throw CHANGED
      }
      const size = Number(current.size)
      const length = Math.min(METADATA_BYTES, size - offset)
      const count = probe(() => readSync(fd, slab, 0, length, offset))
      if (count !== length) {
        throw CHANGED
      }
      return slab.subarray(0, count)
    } finally {
      closeSync(fd)
    }
  }
  const listedNames = new Map<string, Set<string>>()
  const siblingNames = {
    holds: async (parent: string, name: string): Promise<boolean> => {
      let names = listedNames.get(parent)
      if (!names) {
        const real = probe(() => realpathSync(parent))
        rememberDirectory(real)
        names = new Set<string>()
        for (const entry of directory(real)) {
          names.add(foldName(entry.name.trim()))
        }
        listedNames.set(parent, names)
      }
      return names.has(name)
    }
  }
  try {
    const discoveredHomes = [request.primaryHome, request.managedHome]
    const homes = new Set([...discoveredHomes, request.systemHome])
    for (const root of request.accountRoots) {
      const accounts = resolve(root)
      if (!accounts) {
        continue
      }
      rememberDirectory(accounts)
      for (const entry of directory(accounts)) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) {
          continue
        }
        const candidatePath = join(root, entry.name, 'home')
        const verdict = resolveHostCodexManagedHomeVerdict(
          {
            candidatePath,
            managedAccountsRoot: root,
            systemCodexHomePath: request.systemHome,
            expectedAccountId: entry.name
          },
          {
            checkpoint,
            readMarker: (path) => {
              const marker = read(path)
              return marker.length < METADATA_BYTES ? marker.toString('utf8') : ''
            }
          }
        )
        if (verdict.kind === 'indeterminate') {
          throw verdict.error
        }
        if (verdict.kind === 'owned') {
          homes.add(candidatePath)
        }
      }
    }
    const discovered = new Set(discoveredHomes)
    const roots = new Map<string, { sessions: boolean; owned: boolean; home: string }>()
    for (const home of [...homes, ...(request.importHome ? [request.importHome] : [])]) {
      for (const subdir of ['sessions', 'archived_sessions', '.orca-set-aside-rollouts']) {
        const root = resolve(join(home, subdir))
        if (root && (!roots.has(root) || (subdir === 'sessions' && discovered.has(home)))) {
          roots.set(root, {
            sessions: subdir === 'sessions' && discovered.has(home),
            owned: homes.has(home) && subdir !== '.orca-set-aside-rollouts',
            home: dirname(root)
          })
        }
      }
    }

    const inodes = new Set<string>()
    const names = new Map<string, number>()
    const walked = new Set<string>()
    const rollouts: Rollout[] = []
    let referenceInventoryComplete = true
    for (const [root, source] of roots) {
      for (const pending = [root]; pending.length > 0;) {
        const folder = pending.pop()!
        if (walked.has(folder)) {
          referenceInventoryComplete = false
          continue
        }
        walked.add(folder)
        rememberDirectory(folder)
        for (const entry of directory(folder)) {
          const path = join(folder, entry.name)
          const id = codexPhysicalRolloutId(entry.name)
          if (entry.isDirectory()) {
            pending.push(path)
            if (!id) {
              continue
            }
          }
          if (entry.isSymbolicLink() && source.owned && !id) {
            // A junction under an owned history directory can conceal extra names for a stem.
            referenceInventoryComplete = false
          }
          if (!id && !entry.name.includes('.orca-legacy-copy.')) {
            continue
          }
          const key = copyGroup(entry.name)
          names.set(key, (names.get(key) ?? 0) + 1)
          if (!entry.isFile()) {
            continue
          }
          const stat = optional(() => lstatSync(path, { bigint: true }))
          if (!stat?.isFile()) {
            referenceInventoryComplete = false
            continue
          }
          const inode = stat.ino === 0n ? path : `${stat.dev}:${stat.ino}`
          if (!inodes.has(inode)) {
            inodes.add(inode)
            total += Number(stat.blocks * 512n)
          }
          if (source.owned && id) {
            rollouts.push({
              path,
              stat,
              stem: source.sessions ? rolloutStem([source.home], path) : null
            })
          }
        }
      }
    }
    if (total < minimumBytes) {
      return { status: 'small' }
    }
    if (!referenceInventoryComplete) {
      throw CHANGED
    }

    const locks = new Set<string>()
    let lockFolders = 0
    for (const home of homes) {
      const path = join(home, WRITER_LOCKS)
      const entry = optional(() => lstatSync(path))
      const folder = resolve(path)
      if (entry && !folder) {
        throw CHANGED
      }
      if (folder && !directoryVersions.has(folder)) {
        rememberDirectory(folder)
        lockFolders++
        for (const entry of directory(folder)) {
          locks.add(entry.name)
        }
      }
    }
    if (lockFolders === 0) {
      throw CHANGED
    }

    const forkLinks = createCodexRolloutForkLinks()
    const candidates: { file: Rollout; cwd: string }[] = []
    for (const file of rollouts) {
      const compressed = file.path.endsWith('.zst')
      const bytes = read(file.path, file.stat)
      // Bound both the compressed input and decoded prefix. An incomplete frame cannot prove links.
      const head = compressed
        ? await readZstdTranscriptSlice(
            zstdTranscriptStream(Readable.from([bytes])),
            METADATA_BYTES
          )
        : bytes
      const firstBreak = head.indexOf(10)
      const record =
        firstBreak > 0 && parseJsonObject(head.subarray(0, firstBreak).toString('utf8'))
      const payload = record && record.type === 'session_meta' && asRecord(record.payload)
      const links = payload && settleCodexSessionMeta(payload)
      if (!payload || !links) {
        throw CHANGED
      }
      const id = codexPhysicalRolloutId(file.path)!
      const thread = codexRolloutThreadId(file.path)!
      forkLinks.link(id, links.base, links.attachedTo, thread)
      const cwd = extractString(payload.cwd)
      if (
        file.stem &&
        cwd &&
        isAbsolute(cwd) &&
        !readCodexNonUserOrigin(payload) &&
        now - Number(file.stat.mtimeMs) >= WORKSPACE_CLEANUP_RULE_GRACE_MS &&
        file.stat.nlink === 1n &&
        file.stat.ino !== 0n &&
        extractCodexLockIds(file.stem).every((lock) => !locks.has(`${lock}.lock`)) &&
        !compressed &&
        names.get(foldName(basename(file.stem))) === 1
      ) {
        candidates.push({ file, cwd })
      }
    }

    const listed = await withWorkspaceFolderReadBudget(checkpoint, () =>
      resolveListedFolders(request.listed)
    )
    if (!listed.complete) {
      throw CHANGED
    }
    const parents = await withWorkspaceFolderReadBudget(checkpoint, () =>
      resolveWorkspaceParents(request.parents, listed)
    )
    const inScope = createAiVaultScopeCwdMatcher(parents.scopePaths)
    const gone = new Map<string, string | null>()
    const protectedFolders = new Map<string, boolean>()
    const homesToSweep = {
      homes: [...homes],
      protectedRoots: request.importHome ? [request.importHome] : []
    }
    const group = (cwd: string): Promise<string | null> =>
      withWorkspaceFolderReadBudget(checkpoint, async () => {
        if (!gone.has(cwd)) {
          const folder = await goneFolderOf(cwd)
          const key = folder && goneFolderKey(folder)
          gone.set(
            cwd,
            folder &&
              key &&
              inScope(cwd) &&
              parents.ids.has(folder.ancestorId) &&
              !listed.claims.has(key) &&
              (await isStillGone(folder, siblingNames))
              ? key
              : null
          )
        }
        return gone.get(cwd) ?? null
      })

    // Reserve part of the same deadline for validating the snapshot after a partial tally.
    stopAt = deadline - Math.min(500, request.budget.timeMs / 5)
    let checked = 0
    for (const { file, cwd } of candidates) {
      try {
        checkpoint()
        if (
          forkLinks.isReferenced(codexPhysicalRolloutId(file.path)!) ||
          forkLinks.hasAttachedChild(codexRolloutThreadId(file.path)!)
        ) {
          continue
        }
        if (++checked > maxCandidates) {
          throw STOP
        }
        const origin = await group(cwd)
        if (!origin) {
          continue
        }
        const offset = Math.max(0, Number(file.stat.size) - METADATA_BYTES)
        const tail = read(file.path, file.stat, offset).toString('utf8')
        const lastCwd = lastTurnCwd(tail, offset > 0)
        if (!lastCwd || (await group(lastCwd)) !== origin) {
          continue
        }
        const folder = dirname(file.path)
        if (!protectedFolders.has(folder)) {
          const roots = await resolveProtectedRoots(homesToSweep, file.stem!, checkpoint)
          const outside = await isOutsideProtectedRoots(file.path, roots, checkpoint)
          const removable = outside && !(probe(() => lstatSync(folder)).mode & 0o1000)
          if (removable) {
            probe(() => accessSync(folder, constants.W_OK | constants.X_OK))
          }
          protectedFolders.set(folder, !removable)
        }
        const latest = optional(() => lstatSync(file.path, { bigint: true }))
        if (!protectedFolders.get(folder) && latest && version(latest) === version(file.stat)) {
          freeableBytes += Number(latest.blocks * 512n)
        }
      } catch (error) {
        if (error === STOP) {
          break
        }
      }
    }
    stopAt = deadline
    for (const [path, observed] of aliases) {
      if (optional(() => realpathSync(path)) !== observed) {
        throw CHANGED
      }
    }
    for (const [path, observed] of directoryVersions) {
      if (version(probe(() => lstatSync(path, { bigint: true }))) !== observed) {
        throw CHANGED
      }
    }
    if (!(await withWorkspaceFolderReadBudget(checkpoint, () => listedLinksUnchanged(listed)))) {
      throw CHANGED
    }
    checkpoint()
    return { status: 'large', freeableBytes }
  } catch {
    return total >= minimumBytes ? { status: 'large', freeableBytes: 0 } : { status: 'unknown' }
  }
}

/** The sweep needs the latest recorded cwd. A bounded tail with no complete location cannot prove it. */
function lastTurnCwd(tail: string, startsMidFile: boolean): string | null {
  const lines = tail.split('\n')
  for (let index = lines.length - 1; index >= (startsMidFile ? 1 : 0); index--) {
    const line = lines[index]
    if (!line.includes('"cwd"')) {
      continue
    }
    const record = parseJsonObject(line)
    if (record?.type !== 'turn_context' && record?.type !== 'session_meta') {
      continue
    }
    const cwd = asRecord(record.payload)?.cwd
    if (typeof cwd === 'string') {
      // AI Vault picks the latest turn location, while unlink also checks later session metadata.
      return record.type === 'turn_context' && isAbsolute(cwd) && extractString(cwd) === cwd
        ? cwd
        : null
    }
  }
  return null
}
