import { unlistedModelLabel } from '../../../../../shared/agent-session/options/model-catalog/model-id-label'

const MINIMAX_OPAQUE_MODEL_ID_PATTERN = /^m:([^:]+):(.+):v:(.*)$/u

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** Formats an opaque MiniMax Code ACP model id (`m:<provider>:<modelId>:v:<variant>`) for UI display when no catalog label is loaded. */
export function formatMiniMaxCodeModelFallbackLabel(modelId: string): string {
  const match = MINIMAX_OPAQUE_MODEL_ID_PATTERN.exec(modelId.trim())
  if (!match) {
    return modelId
  }
  const model = safeDecodeSegment(match[2]).trim()
  if (!model) {
    return modelId
  }
  const variant = safeDecodeSegment(match[3]).trim()
  return variant ? `${model} · ${variant}` : model
}

/** Replaces raw/mechanically-derived MiniMax opaque model fallback labels while preserving catalog-provided labels. */
export function displayNativeChatModelFallbackLabel(
  modelId: string,
  currentLabel: string,
  agent?: string | null
): string {
  if (agent && agent !== 'minimax-code') {
    return currentLabel
  }
  const formatted = formatMiniMaxCodeModelFallbackLabel(modelId)
  if (formatted === modelId) {
    return currentLabel
  }
  const normalizedLabel = currentLabel.trim()
  const rawId = modelId.trim()
  if (
    !normalizedLabel ||
    normalizedLabel === rawId ||
    normalizedLabel === unlistedModelLabel('minimax-code', rawId)
  ) {
    return formatted
  }
  return currentLabel
}
