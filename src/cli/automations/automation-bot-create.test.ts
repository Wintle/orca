import { describe, expect, it } from 'vitest'
import { applyBotAgentSetupEdit, getBotAgentSetupEdit } from './automation-bot-create'

describe('applyBotAgentSetupEdit', () => {
  it('refuses a Pi model without its provider, which Pi chats cannot select', () => {
    for (const [base, edit] of [
      [{ agent: 'pi' }, { kind: 'set', model: 'gpt-6.2-sol' }],
      [{ agent: 'claude' }, { kind: 'set', agent: 'pi', model: 'gpt-6.2-sol' }],
      [
        { agent: 'pi', launch: { model: 'gpt-6.2-sol' } },
        { kind: 'set', effort: 'high' }
      ]
    ] as const) {
      expect(() => applyBotAgentSetupEdit(base, edit)).toThrow(/provider\/id/)
    }
    expect(
      applyBotAgentSetupEdit({ agent: 'pi' }, { kind: 'set', model: 'openai-codex/gpt-6.2-sol' })
    ).toEqual({ agent: 'pi', launch: { model: 'openai-codex/gpt-6.2-sol' } })
  })

  it('accepts minimax-code in automation --agent setup', () => {
    expect(getBotAgentSetupEdit(new Map([['agent', 'minimax-code']]))).toEqual({
      kind: 'set',
      agent: 'minimax-code',
      model: undefined,
      effort: undefined
    })
    expect(
      applyBotAgentSetupEdit(
        { agent: 'claude' },
        { kind: 'set', agent: 'minimax-code', model: 'm:minimax:MiniMax-M4:v:' }
      )
    ).toEqual({
      agent: 'minimax-code',
      launch: { model: 'm:minimax:MiniMax-M4:v:' }
    })
  })
})
