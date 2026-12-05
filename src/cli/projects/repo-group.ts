import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import { getPresentStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { formatRepoShow } from './repo-format'

type GroupsResult = { groups: ProjectGroup[] }

export async function resolveRepoGroup(
  client: HandlerContext['client'],
  selector: string
): Promise<string> {
  const input = selector.trim()
  const explicitId = input.startsWith('id:')
  const explicitName = input.startsWith('name:')
  const value = (explicitId || explicitName ? input.slice(input.indexOf(':') + 1) : input).trim()
  if (!value) {
    throw new RuntimeClientError('invalid_argument', 'Pass a nonempty group name or id.')
  }
  const { groups } = (await client.call<GroupsResult>('projectGroup.list')).result
  const idMatch = !explicitName && groups.find((group) => group.id === value)
  if (idMatch) {
    return idMatch.id
  }
  const names = explicitId ? [] : groups.filter((group) => group.name === value)
  if (names.length > 1) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Group name "${value}" is ambiguous. Choose an id using orca repo group list.`
    )
  }
  if (names.length === 0) {
    throw new RuntimeClientError('invalid_argument', `Sidebar group "${selector}" was not found.`)
  }
  return names[0].id
}

export async function resolveRepoGroupUpdate(
  flags: HandlerContext['flags'],
  client: HandlerContext['client']
): Promise<string | null | undefined> {
  const selector = getPresentStringFlag(flags, 'group')
  if (flags.has('clear-group')) {
    if (flags.get('clear-group') !== true || selector !== undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Use --clear-group without a value or --group.'
      )
    }
    return null
  }
  return selector === undefined ? undefined : resolveRepoGroup(client, selector)
}

function groupName(flags: HandlerContext['flags']): string {
  const name = getRequiredStringFlag(flags, 'name').trim()
  if (!name) {
    throw new RuntimeClientError('invalid_argument', 'Pass a nonempty group name.')
  }
  return name
}

function formatGroup(group: ProjectGroup): string {
  return `${group.id}  ${group.name}${group.parentGroupId ? `  (parent: ${group.parentGroupId})` : ''}`
}

export const REPO_GROUP_HANDLERS: Record<string, CommandHandler> = {
  'repo group list': async ({ client, json }) => {
    const result = await client.call<GroupsResult>('projectGroup.list')
    printResult(
      result,
      json,
      ({ groups }) => groups.map(formatGroup).join('\n') || 'No groups found.'
    )
  },
  'repo group create': async ({ flags, client, json }) => {
    const result = await client.call<{ group: ProjectGroup }>('projectGroup.create', {
      name: groupName(flags)
    })
    printResult(result, json, ({ group }) => formatGroup(group))
  },
  'repo group rename': async ({ flags, client, json }) => {
    const name = groupName(flags)
    const groupId = await resolveRepoGroup(client, getRequiredStringFlag(flags, 'group'))
    const result = await client.call<{ group: ProjectGroup | null }>('projectGroup.update', {
      groupId,
      updates: { name }
    })
    const { group } = result.result
    if (!group) {
      throw new RuntimeClientError('invalid_argument', `Sidebar group "${groupId}" was not found.`)
    }
    printResult(result, json, () => formatGroup(group))
  },
  'repo group rm': async ({ flags, client, json }) => {
    const groupId = await resolveRepoGroup(client, getRequiredStringFlag(flags, 'group'))
    const result = await client.call<{ deleted: boolean }>('projectGroup.remove', { groupId })
    if (!result.result.deleted) {
      throw new RuntimeClientError('invalid_argument', `Sidebar group "${groupId}" was not found.`)
    }
    printResult(result, json, () => `Removed sidebar group ${groupId}.`)
  },
  'repo group assign': async ({ flags, client, json }) => {
    const repo = getRequiredStringFlag(flags, 'repo')
    const projectGroupId = await resolveRepoGroupUpdate(flags, client)
    if (projectGroupId === undefined) {
      throw new RuntimeClientError('invalid_argument', 'Pass --group or --clear-group.')
    }
    const result = await client.call<{ repo: Record<string, unknown> }>('repo.update', {
      repo,
      updates: { projectGroupId }
    })
    printResult(result, json, formatRepoShow)
  }
}
