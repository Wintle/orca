import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const REPO_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['repo', 'list'],
    summary: 'List repos registered in Orca',
    usage: 'orca repo list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['repo', 'add'],
    summary: 'Add a project to Orca by filesystem path',
    usage: 'orca repo add --path <path> [--kind git|folder] [--group <name|id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'path', 'kind', 'group'],
    notes: [
      'Defaults to git. Use --kind folder for an ordinary directory, including a parent of separate Git repositories; worktrees attached to a folder workspace appear in its Source Control panel, one section each.',
      'With --environment, --path must be an absolute path on that Orca server.',
      '--group on an already registered path moves the existing project and keeps its current kind.'
    ],
    examples: ['orca repo add --path /abs/path/to/folder --kind folder --json']
  },
  {
    path: ['repo', 'show'],
    summary: 'Show one registered repo',
    usage: 'orca repo show --repo <selector> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo']
  },
  {
    path: ['repo', 'set'],
    summary: "Set a repo's sidebar group, worktree visibility, or browser profile",
    usage:
      'orca repo set --repo <selector> [--group <name|id> | --clear-group] [--external-worktree-visibility show|hide|inherit] [--browser-profile <id>|inherit] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'repo',
      'group',
      'clear-group',
      'external-worktree-visibility',
      'browser-profile'
    ],
    notes: [
      'show and hide override the global non-Orca worktree visibility default for this repo; inherit clears the override.',
      'Per-worktree visibility rules still apply.',
      'Omit both group flags to keep the current membership. Use --clear-group to move the repo out of its group.',
      "--browser-profile picks the profile new browser tabs in this repo use, overriding the Browser setting's profile for new tabs; inherit clears it. Ids come from `orca tab profile list`; `default` is the Default profile."
    ],
    examples: [
      'orca repo set --repo path:/path/to/repo --external-worktree-visibility show --json',
      'orca repo set --repo name:acme-web --browser-profile <profileId> --json'
    ]
  },
  {
    path: ['repo', 'group', 'list'],
    summary: 'List sidebar project groups',
    usage: 'orca repo group list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['repo', 'group', 'create'],
    summary: 'Create a sidebar project group',
    usage: 'orca repo group create --name <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name']
  },
  {
    path: ['repo', 'group', 'rename'],
    summary: 'Rename a sidebar project group',
    usage: 'orca repo group rename --group <name|id> --name <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'group', 'name']
  },
  {
    path: ['repo', 'group', 'rm'],
    destructive: true,
    summary: 'Remove a sidebar group and move its projects out of the group',
    usage: 'orca repo group rm --group <name|id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'group'],
    notes: [
      'Removes nested groups too. Registered repos and folder projects stay registered.',
      'Refuses if the group or any nested group contains a standalone folder workspace.'
    ]
  },
  {
    path: ['repo', 'group', 'assign'],
    summary: 'Move a registered Git or folder project into or out of a sidebar group',
    usage: 'orca repo group assign --repo <selector> (--group <name|id> | --clear-group) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'group', 'clear-group'],
    notes: [
      'Group names are case-sensitive. Use id:<id> when more than one group has the same name.'
    ]
  },
  {
    path: ['repo', 'hide'],
    summary: "Hide a project from Orca's sidebar",
    usage: 'orca repo hide --repo <selector> [--host <host>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'host'],
    notes: [
      'Only the view changes: open terminals, agents, automations and scripts keep running, and repo list still lists the repo with hiddenAt set.',
      "Hiding applies to one host's copy; with --host, it picks which copy of a repo set up on several hosts.",
      'On a paired Orca server the flag lives on that server, so it hides the project for everyone connected to it.'
    ],
    examples: ['orca repo hide --repo name:orca --json']
  },
  {
    path: ['repo', 'unhide'],
    summary: "Show a hidden project in Orca's sidebar again",
    usage: 'orca repo unhide --repo <selector> [--host <host>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'host'],
    notes: ["Shows one host's copy again; on a paired Orca server, for everyone connected to it."]
  },
  {
    path: ['repo', 'set-base-ref'],
    summary: "Set the repo's default base ref for future worktrees",
    usage: 'orca repo set-base-ref --repo <selector> --ref <ref> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'ref']
  },
  {
    path: ['repo', 'search-refs'],
    summary: 'Search branch/tag refs within a repo',
    usage: 'orca repo search-refs --repo <selector> --query <text> [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'query', 'limit']
  }
]
