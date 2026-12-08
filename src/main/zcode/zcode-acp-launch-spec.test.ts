import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentChatPermissionModes } from '../../shared/agent-launch/permissions/agent-chat-permission-support'
import { acpLaunchInstructions } from '../acp/launch/acp-instructions'
import { resolveAcpTextTaskAskWrite } from '../acp/launch/acp-launch-permission-modes'
import { acpLaunchSpecFor } from '../acp/launch/acp-launch-registry'
import { ZCODE_LAUNCH_SPEC } from './zcode-acp-launch-spec'

it('registers the ZCode ACP bridge and selects its mode before an Ask chat can prompt', async () => {
  const spec = acpLaunchSpecFor('zcode')
  expect(spec).toBe(ZCODE_LAUNCH_SPEC)
  if (!spec) {
    throw new Error('ZCode chat is not registered')
  }

  expect(spec.command).toBe('zcode-acp-server')
  expect(spec.args({ fullAccess: false, pluginDirs: [] })).toEqual(
    process.platform === 'win32' ? ['server'] : []
  )
  expect(spec.modelDiscovery.kind).toBe('session')
  expect(agentChatPermissionModes('zcode')?.modes).toEqual(['ask', 'accept-edits', 'full-access'])
  expect(spec.permissionModeConfig?.values).toEqual({
    ask: 'build',
    'accept-edits': 'edit',
    'full-access': 'yolo'
  })
  expect(resolveAcpTextTaskAskWrite(spec, [])).toEqual({ configId: 'mode', value: 'build' })

  const home = homedir()
  const account = await spec.account.resolve({
    launchEnv: { HOME: home, USERPROFILE: home, ZCODE_HOME: '' },
    stateDirectory: join(home, 'orca-state')
  })
  expect(account).toEqual({ variable: 'ZCODE_HOME', path: join(home, '.zcode') })
  expect(spec.account.environment(account, {})).toEqual({ ZCODE_HOME: join(home, '.zcode') })
})

it('writes standing instructions to AGENTS.md and preserves existing workspace rules', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'zcode-instructions-'))
  const path = join(cwd, 'AGENTS.md')
  const deliver = (text: string) =>
    acpLaunchInstructions(ZCODE_LAUNCH_SPEC, cwd, { sessionId: 'chat-1', text, env: {}, cwd })

  try {
    await deliver('Orca preamble')
    expect(await readFile(path, 'utf8')).toBe(
      '<!-- Orca writes this file for ZCode chats in this folder; edits are replaced. -->\n\nOrca preamble\n'
    )

    await writeFile(path, '# Workspace rules\n\nKeep these instructions.\n')
    await deliver('Orca preamble')
    expect(await readFile(path, 'utf8')).toBe(
      '# Workspace rules\n\nKeep these instructions.\n\n<!-- orca:begin -->\nOrca preamble\n<!-- orca:end -->\n'
    )

    await deliver('Updated preamble')
    expect(await readFile(path, 'utf8')).toBe(
      '# Workspace rules\n\nKeep these instructions.\n\n<!-- orca:begin -->\nUpdated preamble\n<!-- orca:end -->\n'
    )
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
