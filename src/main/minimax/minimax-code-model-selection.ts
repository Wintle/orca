import type { StructuredAgentListedSelection } from '../native-chat/agent-session-wire/providers/structured-agent-definition'
import type { AcpListedChatModel } from '../acp/acp-dialects/acp-dialect'

export function resolveMiniMaxCodeChatModel(
  value: string,
  listed: readonly { id: string; label?: string }[]
): AcpListedChatModel | null {
  const slash = value.indexOf('/')
  if (slash <= 0 || slash === value.length - 1) {
    return null
  }
  const prefix = `m:${encodeURIComponent(value.slice(0, slash))}:${encodeURIComponent(value.slice(slash + 1))}`
  const ids = new Set(listed.map(({ id }) => id))
  const model = [`${prefix}:u`, `${prefix}:v:`].find((id) => ids.has(id))
  return model ? { model } : null
}

export const miniMaxCodeListedSelection: StructuredAgentListedSelection = (options, listed) => {
  const match = options.model && resolveMiniMaxCodeChatModel(options.model, listed)
  return match ? { ...options, model: match.model } : null
}
