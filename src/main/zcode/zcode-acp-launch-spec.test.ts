import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentChatPermissionModes } from '../../shared/agent-launch/permissions/agent-chat-permission-support'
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
