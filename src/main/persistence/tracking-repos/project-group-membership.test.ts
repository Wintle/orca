import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeTestStores, createStore, makeRepo, testState } from '../persistence-test-harness'

beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'orca-group-membership-'))
})

afterEach(async () => {
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

it('ungroups registered repos and refuses a later update using the deleted group id', () => {
  const store = createStore()
  const group = store.createProjectGroup({ name: 'Client work', createdFrom: 'manual' })
  const first = makeRepo({ path: join(testState.dir, 'git') })
  const second = makeRepo({ id: 'folder', path: join(testState.dir, 'folder'), kind: 'folder' })
  store.addRepo(first)
  store.addRepo(second)

  store.updateRepo(first, { projectGroupId: group.id })
  store.updateRepo(second, { projectGroupId: group.id })
  expect(store.getRepo(second.id)?.projectGroupOrder).toBe(1)
  expect(store.deleteProjectGroup(group.id, { preserveFolderWorkspaces: true })).toBe(true)

  expect(() =>
    store.updateRepo(second, { projectGroupId: group.id, displayName: 'Stale change' })
  ).toThrow('was not found')
  expect(store.getRepo(first.id)?.projectGroupId).toBeNull()
  expect(store.getRepo(second.id)).toMatchObject({ projectGroupId: null, displayName: 'test' })
})

it('refuses to remove a group with a standalone folder workspace in its subtree', () => {
  const store = createStore()
  const root = store.createProjectGroup({ name: 'Parent', createdFrom: 'manual' })
  const nested = store.createProjectGroup({
    name: 'Child',
    parentGroupId: root.id,
    createdFrom: 'manual'
  })
  const workspace = store.createFolderWorkspace({
    projectGroupId: nested.id,
    folderPath: testState.dir
  })

  expect(() => store.deleteProjectGroup(root.id, { preserveFolderWorkspaces: true })).toThrow(
    'contains standalone folder workspaces'
  )
  expect(store.getProjectGroup(nested.id)?.parentGroupId).toBe(root.id)
  expect(store.getFolderWorkspace(workspace.id)?.projectGroupId).toBe(nested.id)
})
