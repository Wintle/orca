import { describe, expect, it } from 'vitest'
import { GENERIC_ACP_DIALECT } from '../acp-dialects/acp-dialect'
import { QODER_CN_ACP_DIALECT } from '../acp-dialects/qoder-cn-dialect'
import type { SessionConfigOption } from '../generated/acp-protocol.generated'
import type { AcpStructuredSession } from '../session/acp-structured-session-contract'
import { applyAcpMessageOptions } from '../turns/acp-message-execution-options'
import { MINIMAX_CODE_LAUNCH_SPEC } from '../../minimax/minimax-code-acp-launch-spec'
import { applyAcpSessionOption } from './acp-session-option-write'
import { AcpStructuredOptions } from './acp-structured-options'

const M4_THINKING = 'm:minimax:MiniMax-M4:v:thinking'
const FLASH_PLAIN = 'm:minimax:MiniMax-M3.1-Flash:v:'
const FLASH_THINKING = 'm:minimax:MiniMax-M3.1-Flash:v:thinking'
const CUSTOM_ONLY = 'm:minimax:MiniMax-Custom:v:custom'

function miniMaxConfig(currentModel: string, currentEffort = 'default'): SessionConfigOption[] {
  return [
    {
      type: 'select',
      id: 'model',
      category: 'model',
      name: 'Model',
      currentValue: currentModel,
      options: [
        { value: M4_THINKING, name: 'M4 · thinking' },
        { value: FLASH_PLAIN, name: 'M3.1-Flash' },
        { value: FLASH_THINKING, name: 'M3.1-Flash · thinking' },
        { value: CUSTOM_ONLY, name: 'Custom' }
      ]
    },
    {
      type: 'select',
      id: 'thinkingEffort',
      category: 'thought_level',
      name: 'Thinking effort',
      currentValue: currentEffort,
      options: [
        { value: 'default', name: 'Default' },
        { value: 'low', name: 'Low' },
        { value: 'high', name: 'High' }
      ]
    }
  ]
}

function createSession(
  agent: string,
  dialect: AcpStructuredOptions['dialect'],
  configFor: (model: string, effort: string) => SessionConfigOption[],
  initialModel: string,
  initialEffort = 'default'
) {
  let activeModel = initialModel
  let activeEffort = initialEffort
  const writes: string[] = []
  const options = new AcpStructuredOptions(dialect)
  options.adoptSession({ configOptions: configFor(activeModel, activeEffort) }, 'new')
  const connection = {
    setConfigOption: async (configId: string, value: string) => {
      writes.push(`${configId}=${value}`)
      if (configId === 'model') {
        activeModel = value
      } else {
        activeEffort = value
      }
      return { configOptions: configFor(activeModel, activeEffort) }
    },
    setModel: async () => {
      throw new Error('Unexpected setModel call when model configOption is present')
    }
  }
  return {
    options,
    writes,
    session: { spec: { agent }, connection, options }
  }
}

describe('applyAcpSessionOption', () => {
  it('resolves unlisted provider/model via dialect.unlistedChatModel and avoids redundant sends', async () => {
    const { options, writes, session } = createSession(
      MINIMAX_CODE_LAUNCH_SPEC.agent,
      MINIMAX_CODE_LAUNCH_SPEC.dialect,
      miniMaxConfig,
      M4_THINKING
    )
    const bound = { agent: MINIMAX_CODE_LAUNCH_SPEC.agent, timeoutMs: 1_000 }

    const reported = await applyAcpSessionOption(
      session,
      { key: 'model', value: 'minimax/MiniMax-M3.1-Flash' },
      bound
    )
    expect(writes).toEqual([`model=${FLASH_THINKING}`])
    expect(reported).toEqual({ model: FLASH_THINKING, effort: 'default' })
    expect(options.appliedInput.get('model')).toBe(FLASH_THINKING)

    // Subsequent send with the same provider/model reuses appliedInput without re-writing model.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: option application reads only spec and options
    const sendSession = { spec: MINIMAX_CODE_LAUNCH_SPEC, options } as AcpStructuredSession
    await expect(
      applyAcpMessageOptions(
        sendSession,
        { model: 'minimax/MiniMax-M3.1-Flash', effort: 'high' },
        (key, value) => applyAcpSessionOption(session, { key, value }, bound),
        () => true
      )
    ).resolves.toBe(true)
    expect(writes).toEqual([`model=${FLASH_THINKING}`, 'thinkingEffort=high'])

    // Already on the resolved :v:thinking variant: zero redundant wire writes.
    const satisfied = createSession(
      MINIMAX_CODE_LAUNCH_SPEC.agent,
      MINIMAX_CODE_LAUNCH_SPEC.dialect,
      miniMaxConfig,
      FLASH_THINKING
    )
    const satisfiedReported = await applyAcpSessionOption(
      satisfied.session,
      { key: 'model', value: 'minimax/MiniMax-M3.1-Flash' },
      bound
    )
    expect(satisfied.writes).toEqual([])
    expect(satisfiedReported).toEqual({ model: FLASH_THINKING, effort: 'default' })
    expect(satisfied.options.appliedInput.get('model')).toBe(FLASH_THINKING)
  })

  it('keeps explicitly listed model IDs untouched even when a dialect defines unlistedChatModel', async () => {
    const miniMax = createSession(
      MINIMAX_CODE_LAUNCH_SPEC.agent,
      MINIMAX_CODE_LAUNCH_SPEC.dialect,
      miniMaxConfig,
      M4_THINKING
    )
    const reported = await applyAcpSessionOption(
      miniMax.session,
      { key: 'model', value: FLASH_PLAIN },
      { agent: MINIMAX_CODE_LAUNCH_SPEC.agent, timeoutMs: 1_000 }
    )
    expect(miniMax.writes).toEqual([`model=${FLASH_PLAIN}`])
    expect(reported).toEqual({ model: FLASH_PLAIN, effort: 'default' })

    const qoderConfig = (currentModel: string): SessionConfigOption[] => [
      {
        type: 'select',
        id: 'model',
        category: 'model',
        name: 'Model',
        currentValue: currentModel,
        options: [
          { value: 'auto', name: 'Auto (default)' },
          { value: 'minimax-m4', name: 'MiniMax-M4' },
          { value: 'MiniMax-M4', name: 'MiniMax-M4 (custom)' }
        ]
      }
    ]
    const qoder = createSession('qoder-cn', QODER_CN_ACP_DIALECT, qoderConfig, 'auto')
    await applyAcpSessionOption(
      qoder.session,
      { key: 'model', value: 'MiniMax-M4' },
      { agent: 'qoder-cn', timeoutMs: 1_000 }
    )
    expect(qoder.writes).toEqual(['model=MiniMax-M4'])
  })

  it('passes through model values unchanged when unlistedChatModel is absent or returns null', async () => {
    const genericConfig = (currentModel: string): SessionConfigOption[] => [
      {
        type: 'select',
        id: 'model',
        category: 'model',
        name: 'Model',
        currentValue: currentModel,
        options: [
          { value: 'zcode/default', name: 'Default' },
          { value: 'zcode/pro', name: 'Pro' }
        ]
      }
    ]
    const generic = createSession('zcode', GENERIC_ACP_DIALECT, genericConfig, 'zcode/default')
    await applyAcpSessionOption(
      generic.session,
      { key: 'model', value: 'zcode/unlisted' },
      { agent: 'zcode', timeoutMs: 1_000 }
    )
    expect(generic.writes).toEqual(['model=zcode/unlisted'])

    const miniMax = createSession(
      MINIMAX_CODE_LAUNCH_SPEC.agent,
      MINIMAX_CODE_LAUNCH_SPEC.dialect,
      miniMaxConfig,
      M4_THINKING
    )
    await applyAcpSessionOption(
      miniMax.session,
      { key: 'model', value: 'minimax/MiniMax-Custom' },
      { agent: MINIMAX_CODE_LAUNCH_SPEC.agent, timeoutMs: 1_000 }
    )
    await applyAcpSessionOption(
      miniMax.session,
      { key: 'model', value: 'minimax/Unknown-Model' },
      { agent: MINIMAX_CODE_LAUNCH_SPEC.agent, timeoutMs: 1_000 }
    )
    expect(miniMax.writes).toEqual(['model=minimax/MiniMax-Custom', 'model=minimax/Unknown-Model'])
  })
})
