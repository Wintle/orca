import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readSessionModels } from '../acp/discovery/acp-listing-session-models'
import { AcpStructuredOptions } from '../acp/options/acp-structured-options'
import type { SessionConfigOption } from '../acp/generated/acp-protocol.generated'
import { MINIMAX_CODE_LAUNCH_SPEC as spec } from './minimax-code-acp-launch-spec'

it('pins the legacy MiniMax data directory before a later launch changes accounts', async () => {
  const legacyPath = join(homedir(), 'minimax-legacy')
  const otherPath = join(homedir(), 'minimax-other')
  const pinned = await spec.account.resolve({
    launchEnv: { MINIMAX_DATA_DIR: ' ', MAVIS_DATA_DIR: legacyPath },
    stateDirectory: otherPath
  })
  expect(pinned).toEqual({ variable: 'MINIMAX_DATA_DIR', path: legacyPath })
  expect(spec.account.environment(pinned, { MINIMAX_DATA_DIR: otherPath })).toEqual({
    MINIMAX_DATA_DIR: legacyPath
  })
  await expect(
    spec.account.resolve({
      launchEnv: { MINIMAX_DATA_DIR: 'relative', MAVIS_DATA_DIR: legacyPath },
      stateDirectory: otherPath
    })
  ).rejects.toThrow('requires an absolute MINIMAX_DATA_DIR')
})

it('reads and switches opaque model choices, then closes the unprompted listing session', async () => {
  const first = 'm:minimax:MiniMax-M4:v:'
  const second = 'm:custom_provider%3Afixture:fixture-model:v:thinking'
  const modelSelect: SessionConfigOption = {
    type: 'select',
    id: 'model',
    category: 'model',
    name: 'Model',
    currentValue: first,
    options: [
      { value: first, name: 'M4' },
      { value: second, name: 'Fixture · thinking' }
    ]
  }
  const response = { sessionId: 'listing-session', configOptions: [modelSelect] }
  const open = new Set<string>()
  const discovery = spec.modelDiscovery
  if (discovery.kind !== 'session') {
    throw new Error('Expected session model discovery')
  }
  const result = await readSessionModels(
    spec,
    discovery,
    {
      initialize: async () => ({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { close: {} } }
      }),
      start: async () => {
        open.add(response.sessionId)
        return { kind: 'new', sessionId: response.sessionId, response }
      },
      setConfigOption: async (_configId, value) => ({
        configOptions: [
          { ...modelSelect, currentValue: value },
          {
            type: 'select',
            id: 'thinkingEffort',
            category: 'thought_level',
            name: 'Thinking effort',
            currentValue: 'high',
            options: [{ value: 'high', name: 'High' }]
          }
        ]
      }),
      deleteSession: async () => {
        throw new Error('MiniMax Code does not implement session/delete')
      },
      closeSession: async (id) => open.delete(id),
      close: async () => {}
    },
    homedir()
  )
  expect(result.models.map(({ id, efforts }) => ({ id, efforts }))).toEqual([
    { id: first, efforts: [] },
    { id: second, efforts: [{ value: 'high', label: 'High' }] }
  ])
  expect(open.size).toBe(0)

  const options = new AcpStructuredOptions(spec.dialect)
  options.adoptSession(response, 'new')
  expect(options.write('model', second)).toEqual({
    method: 'config',
    configId: 'model',
    value: second
  })
})
