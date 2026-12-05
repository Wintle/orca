import { describe, expect, it } from 'vitest'
import { unlistedModelLabel } from '../../../../../shared/agent-session/options/model-catalog/model-id-label'
import {
  displayNativeChatModelFallbackLabel,
  formatMiniMaxCodeModelFallbackLabel
} from './minimax-model-label'

describe('minimax-model-label', () => {
  it('formats MiniMax opaque model ids with and without variants', () => {
    expect(formatMiniMaxCodeModelFallbackLabel('m:minimax:MiniMax-M4:v:')).toBe('MiniMax-M4')
    expect(
      formatMiniMaxCodeModelFallbackLabel('m:custom_provider%3Afixture:fixture-model:v:thinking')
    ).toBe('fixture-model · thinking')
    expect(formatMiniMaxCodeModelFallbackLabel('m:minimax:MiniMax-M2.5%3AFast:v:high')).toBe(
      'MiniMax-M2.5:Fast · high'
    )
    expect(formatMiniMaxCodeModelFallbackLabel('MiniMax-M4')).toBe('MiniMax-M4')
  })

  it('replaces raw and shared unlisted fallback labels without overriding catalog labels', () => {
    const id = 'm:minimax:MiniMax-M4:v:'
    expect(displayNativeChatModelFallbackLabel(id, id, 'minimax-code')).toBe('MiniMax-M4')
    expect(
      displayNativeChatModelFallbackLabel(
        id,
        unlistedModelLabel('minimax-code', id),
        'minimax-code'
      )
    ).toBe('MiniMax-M4')
    expect(displayNativeChatModelFallbackLabel(id, 'MiniMax M4 Preview', 'minimax-code')).toBe(
      'MiniMax M4 Preview'
    )
    expect(displayNativeChatModelFallbackLabel(id, id, 'codex')).toBe(id)
  })
})
