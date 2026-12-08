import { expect, it } from 'vitest'
import type { AgentSessionModelCatalogResult } from '../../../../../shared/agent-session/agent-session-wire'
import { launchModelLabel } from '@/components/agent/agent-launch-model-label'
import { botSettingsModelLabel } from './bot-settings-model-label'

const catalog = {
  origin: 'probe',
  fetchedAt: 1,
  listingNamesConfiguredModel: true,
  models: [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', isDefault: true, efforts: [] },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra', isDefault: false, efforts: [] }
  ]
} satisfies AgentSessionModelCatalogResult

it('keeps a late Settings reply only when it agrees with the observed menu model', () => {
  expect(botSettingsModelLabel('codex', catalog, undefined, 'gpt-6.2-sol')).toEqual({
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2-Sol'
  })
  expect(botSettingsModelLabel('codex', catalog, 'gpt-6.2-astra', 'gpt-6.2-sol')).toBeUndefined()
})

it('formats MiniMax Code opaque model ids cleanly when no catalog label is loaded', () => {
  expect(botSettingsModelLabel('minimax-code', undefined, 'm:minimax:MiniMax-M4:v:')).toEqual({
    id: 'm:minimax:MiniMax-M4:v:',
    label: 'MiniMax-M4'
  })
  expect(launchModelLabel('minimax-code', 'm:minimax:MiniMax-M4:v:thinking')).toBe(
    'MiniMax-M4 · thinking'
  )
})
