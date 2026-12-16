import { describe, expect, it } from 'vitest'
import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  miniMaxCodeListedSelection,
  resolveMiniMaxCodeChatModel
} from './minimax-code-model-selection'

function option(id: string, label = id): AgentSessionModelOption {
  return { id, label, isDefault: false, efforts: [] }
}

describe('resolveMiniMaxCodeChatModel', () => {
  it('prefers :u over :v:thinking and :v: when all variants are listed', () => {
    const listed = [
      { id: 'm:minimax:MiniMax-M4:v:', label: 'M4' },
      { id: 'm:minimax:MiniMax-M4:v:thinking', label: 'M4 · thinking' },
      { id: 'm:minimax:MiniMax-M4:u', label: 'M4 (unvarianted)' }
    ]
    expect(resolveMiniMaxCodeChatModel('minimax/MiniMax-M4', listed)).toEqual({
      model: 'm:minimax:MiniMax-M4:u'
    })
  })

  it('prefers :v:thinking over :v: when both are listed in mcode order', () => {
    const listed = [
      { id: 'm:minimax:MiniMax-M3.1-Flash:v:', label: 'M3.1-Flash' },
      { id: 'm:minimax:MiniMax-M3.1-Flash:v:thinking', label: 'M3.1-Flash · thinking' },
      { id: 'm:minimax:MiniMax-M3:v:', label: 'M3' },
      { id: 'm:minimax:MiniMax-M3:v:thinking', label: 'M3 · thinking' }
    ]
    expect(resolveMiniMaxCodeChatModel('minimax/MiniMax-M3.1-Flash', listed)).toEqual({
      model: 'm:minimax:MiniMax-M3.1-Flash:v:thinking'
    })
    expect(resolveMiniMaxCodeChatModel('minimax/MiniMax-M3', listed)).toEqual({
      model: 'm:minimax:MiniMax-M3:v:thinking'
    })
  })

  it('falls back to :v: when neither :u nor :v:thinking is listed', () => {
    const listed = [{ id: 'm:minimax:MiniMax-Legacy:v:', label: 'Legacy' }]
    expect(resolveMiniMaxCodeChatModel('minimax/MiniMax-Legacy', listed)).toEqual({
      model: 'm:minimax:MiniMax-Legacy:v:'
    })
  })

  it('encodes special characters in provider and model segments', () => {
    const listed = [
      { id: 'm:custom_provider%3Afixture:fixture-model:v:thinking', label: 'Fixture · thinking' },
      { id: 'm:openrouter:anthropic%2Fclaude-sonnet:v:thinking', label: 'Claude · thinking' }
    ]
    expect(resolveMiniMaxCodeChatModel('custom_provider:fixture/fixture-model', listed)).toEqual({
      model: 'm:custom_provider%3Afixture:fixture-model:v:thinking'
    })
    expect(resolveMiniMaxCodeChatModel('openrouter/anthropic/claude-sonnet', listed)).toEqual({
      model: 'm:openrouter:anthropic%2Fclaude-sonnet:v:thinking'
    })
  })

  it('returns null for unknown variants, missing models, opaque ids, or invalid selectors', () => {
    const listed = [
      { id: 'm:minimax:MiniMax-M4:v:custom', label: 'M4 · custom' },
      { id: 'm:minimax:MiniMax-M3:v:', label: 'M3' },
      { id: 'm:minimax:MiniMax-M3:v:thinking', label: 'M3 · thinking' },
      { id: 'literal/model', label: 'Literal' }
    ]
    expect(resolveMiniMaxCodeChatModel('minimax/MiniMax-M4', listed)).toBeNull()
    expect(resolveMiniMaxCodeChatModel('minimax/Missing', listed)).toBeNull()
    expect(resolveMiniMaxCodeChatModel('m:minimax:MiniMax-M3:v:', listed)).toBeNull()
    expect(resolveMiniMaxCodeChatModel('MiniMax-M3', listed)).toBeNull()
    expect(resolveMiniMaxCodeChatModel('/MiniMax-M3', listed)).toBeNull()
    expect(resolveMiniMaxCodeChatModel('minimax/', listed)).toBeNull()
    expect(resolveMiniMaxCodeChatModel('literal/model', listed)).toBeNull()
  })
})

describe('miniMaxCodeListedSelection', () => {
  it('maps provider/model to :v:thinking while preserving effort and leaving explicit opaque picks intact', () => {
    const listed = [
      option('m:minimax:MiniMax-M3.1-Flash:v:', 'M3.1-Flash'),
      option('m:minimax:MiniMax-M3.1-Flash:v:thinking', 'M3.1-Flash · thinking'),
      option('m:minimax:MiniMax-M3:v:', 'M3'),
      option('m:minimax:MiniMax-M3:v:thinking', 'M3 · thinking')
    ]
    expect(
      miniMaxCodeListedSelection({ model: 'minimax/MiniMax-M3.1-Flash', effort: 'high' }, listed)
    ).toEqual({
      model: 'm:minimax:MiniMax-M3.1-Flash:v:thinking',
      effort: 'high'
    })
    expect(miniMaxCodeListedSelection({ model: 'm:minimax:MiniMax-M3:v:' }, listed)).toBeNull()
    expect(miniMaxCodeListedSelection({ effort: 'high' }, listed)).toBeNull()
    expect(miniMaxCodeListedSelection({ model: 'minimax/Unknown' }, listed)).toBeNull()
  })
})
