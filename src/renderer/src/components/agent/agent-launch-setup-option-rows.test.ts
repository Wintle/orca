import { expect, it } from 'vitest'
import {
  agentLaunchSetupCatalogState,
  agentLaunchSetupModelRows
} from './agent-launch-setup-option-rows'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

const REFUSED: AgentPickerEntry = {
  agent: 'codex',
  label: 'Codex',
  rows: [],
  surfaces: ['chat', 'terminal'],
  defaultSurface: 'chat',
  terminal: { options: {} },
  structured: { options: {} },
  catalog: { origin: 'unknown', unavailable: { reason: 'agentCommandNotRunnable' } },
  catalogRead: 'settled'
}

it('only a chat is told its Command is not a runnable program, with no Retry', () => {
  const chat = agentLaunchSetupCatalogState(REFUSED, [], undefined, 'chat')
  expect(chat.catalogMessage).toMatch(/^Codex's Command in Settings → Agents must start/)
  expect(chat.catalogRetryable).toBe(false)
  const terminal = agentLaunchSetupCatalogState(REFUSED, [], undefined, 'terminal')
  expect(terminal.catalogMessage).toBe('Codex models have not loaded.')
  expect(terminal.catalogRetryable).toBe(true)
})

it('shows pending and failed catalog status and formats MiniMax opaque saved models', () => {
  const savedModel = 'm:minimax:MiniMax-M4:v:'
  const pendingEntry: AgentPickerEntry = {
    agent: 'minimax-code',
    label: 'MiniMax Code',
    rows: [],
    surfaces: ['chat', 'terminal'],
    defaultSurface: 'chat',
    terminal: { options: {} },
    structured: { options: {} },
    catalog: { origin: 'unknown', listingInProgress: true },
    catalogRead: 'pending'
  }
  const pending = agentLaunchSetupCatalogState(pendingEntry, [], savedModel, 'chat')
  expect(pending.catalogPending).toBe(true)
  expect(pending.catalogMessage).toBe('Loading models…')

  const failedEntry: AgentPickerEntry = {
    ...pendingEntry,
    catalog: { origin: 'unknown' },
    catalogRead: 'failed'
  }
  const failed = agentLaunchSetupCatalogState(failedEntry, [], savedModel, 'chat')
  expect(failed.catalogMessage).toBe('Could not load MiniMax Code models.')
  expect(failed.catalogRetryable).toBe(true)

  const modelRows = agentLaunchSetupModelRows([], savedModel, '', false, false, 'minimax-code')
  expect(modelRows.rows).toEqual([{ id: savedModel, label: 'MiniMax-M4', unlisted: true }])
})
