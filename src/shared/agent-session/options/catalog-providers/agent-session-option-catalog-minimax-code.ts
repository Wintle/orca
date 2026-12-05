import { agentChoiceCliApply } from '../../../agent-launch/choices/agent-choice-cli-apply'
import type { AgentSessionOptionCatalog } from './agent-session-option-catalog-types'

export function isMiniMaxCodeModelSelector(value: string): boolean {
  return /^[^\s/-][^\s/]*\/[^\s/][^\s]*$/.test(value)
}

const modelApply = agentChoiceCliApply(
  'minimax-code',
  [
    {
      kind: 'value',
      names: ['-m', '--model'],
      lift: 'separate-and-long-equals',
      recognizes: isMiniMaxCodeModelSelector
    }
  ],
  '--model'
)

export const MINIMAX_CODE_LAUNCH_OPTION_CATALOG: AgentSessionOptionCatalog = {
  supportsWorkerLaunchPreferences: true,
  models: [],
  modelApply: {
    ...modelApply,
    // Saved chat picks can name ACP-only variants.
    launchArgs: (value) =>
      isMiniMaxCodeModelSelector(String(value)) ? ['--model', String(value)] : []
  },
  unknownModelOptions: [
    {
      id: 'effort',
      label: 'Thinking effort',
      category: 'thought_level',
      kind: {
        type: 'select',
        choices: ['default', 'low', 'medium', 'high', 'xhigh', 'max'].map((level) => ({
          value: level,
          label: level
        })),
        defaultValue: ''
      },
      apply: {}
    }
  ]
}
