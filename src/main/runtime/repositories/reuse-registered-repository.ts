import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
import type { Repo } from '../../../shared/repository/repo-types'
import { invalidateAuthorizedRootsCache } from '../../ipc/worktrees/removal/registered-worktree-roots-cache'
import type { RuntimeStore } from '../construction/runtime-store-contract'
import { assertWslMoveRepoWritable } from '../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard'

export async function reuseRegisteredRepository(
  store: RuntimeStore,
  existing: Repo,
  options: {
    reopen: boolean
    executionHostId?: ExecutionHostId | null
    projectGroupId?: string
    invalidate: (repoId: string) => void
    notifyReposChanged: () => void
  }
): Promise<Repo> {
  if (options.projectGroupId !== undefined) {
    assertWslMoveRepoWritable(store, existing)
    const updated = store.updateRepo(existing, { projectGroupId: options.projectGroupId })
    if (!updated) {
      throw new Error('repo_not_found')
    }
    options.notifyReposChanged()
    return updated
  }

  const previousKind = existing.kind
  let repo = existing
  if (options.reopen && !isFolderRepo(existing)) {
    const { reopenProjectAsFolder } =
      await import('../../workspaces/catalog/reopen-project-as-folder')
    repo = await reopenProjectAsFolder(store, existing)
  }
  const kindChanged = repo.kind !== previousKind
  if (kindChanged) {
    invalidateAuthorizedRootsCache()
  }
  const host = parseExecutionHostId(options.executionHostId)
  if (repo.executionHostId == null && host?.kind === 'runtime') {
    const adopted = store.updateRepo(repo, { executionHostId: host.id }) ?? {
      ...repo,
      executionHostId: host.id
    }
    options.invalidate(repo.id)
    return adopted
  }
  if (kindChanged) {
    options.notifyReposChanged()
  }
  return repo
}
