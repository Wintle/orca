import type { StructuredAgentSessionTargetSelection } from '../../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import {
  displayNativeChatModelFallbackLabel,
  formatMiniMaxCodeModelFallbackLabel
} from '@/lib/agent-session/options/minimax-model-label'
import type { NativeChatComposerPickedSwitch } from './native-chat-harness-switcher-options'

/** The pill's model label, reading MiniMax Code's opaque ids while no catalog label names them. */
export function sessionOptionModelLabel(
  harnessSwitch:
    | {
        selectedAgent: string
        pendingSwitch: NativeChatComposerPickedSwitch | null
        pickedTargetSelection?: StructuredAgentSessionTargetSelection
        targetModelLabel?: string
      }
    | null
    | undefined,
  live: { label: string; model?: string; agentLabel: string | null }
): string {
  const agent = harnessSwitch ? harnessSwitch.selectedAgent : null
  const liveLabel = live.model
    ? displayNativeChatModelFallbackLabel(live.model, live.label, agent)
    : live.label
  const pendingModel =
    harnessSwitch?.pickedTargetSelection?.options?.model ?? harnessSwitch?.pendingSwitch?.model
  const formattedPending = pendingModel
    ? agent === 'minimax-code'
      ? formatMiniMaxCodeModelFallbackLabel(pendingModel)
      : pendingModel
    : undefined
  return (
    harnessSwitch?.targetModelLabel ??
    formattedPending ??
    (harnessSwitch?.pendingSwitch ? (live.agentLabel ?? liveLabel) : liveLabel)
  )
}
