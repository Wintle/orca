import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import {
  displayNativeChatModelFallbackLabel,
  formatMiniMaxCodeModelFallbackLabel
} from '@/lib/agent-session/options/minimax-model-label'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  nativeChatModelPillLabel,
  nativeChatOptionsPillTitle,
  nativeChatOptionValuesLabel,
  nativeChatSessionChoiceLabel,
  nativeChatSessionChoiceShortLabel,
  nativeChatSessionOptionDisabledReason,
  selectedNativeChatChoice
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'

/** A descriptor write in flight; its value shows until it settles. */
export type PendingSessionOptionPick = { id: string; value?: SessionOptionValue }
export const NO_PENDING_SESSION_OPTION_PICKS: ReadonlyMap<string, PendingSessionOptionPick> =
  new Map()

export function withPendingSessionOptionValue(
  descriptor: SessionOptionDescriptor,
  pending: PendingSessionOptionPick | null
): SessionOptionDescriptor {
  if (pending?.id !== descriptor.id) {
    return descriptor
  }
  const { kind } = descriptor
  if (kind.type === 'select' && typeof pending.value === 'string') {
    return {
      ...descriptor,
      valueSource: 'dispatched',
      kind: { ...kind, currentValue: pending.value }
    }
  }
  if (kind.type === 'boolean' && typeof pending.value === 'boolean') {
    return {
      ...descriptor,
      valueSource: 'dispatched',
      kind: { ...kind, currentValue: pending.value }
    }
  }
  return descriptor
}

// Keep visible value text inside the accessible name for voice control (WCAG 2.5.3).
function pillAccessibleName(title: string, value: string, t: Translate = translate): string {
  return value === title
    ? title
    : t('components.native-chat.composer.pillAccessibleName', '{{value0}} {{value1}}', {
        value0: title,
        value1: value
      })
}

/** Computes display labels, tooltips, and disabled reasons for the composer session option pill. */
export function buildSessionOptionPillSummary({
  model,
  options,
  harnessSwitch,
  t
}: {
  model: SessionOptionDescriptor
  options: readonly SessionOptionDescriptor[]
  harnessSwitch: NativeChatHarnessSwitchControl | null | undefined
  t: Translate
}) {
  const modelTitle = t('components.native-chat.composer.model', 'Model')
  const effort = options.find(
    (option) => option.id === 'effort' || option.category === 'thought_level'
  )
  const effortChoice =
    effort && effort.valueSource !== 'unknown' ? selectedNativeChatChoice(effort) : null
  const knownModel = model.valueSource !== 'unknown' && selectedNativeChatChoice(model)
  const pendingSwitch = harnessSwitch?.pendingSwitch ?? null
  const shownAgent = harnessSwitch ? harnessSwitch.selectedAgent : null
  const shownAgentLabel = shownAgent ? structuredAgentLabel(shownAgent) : null
  const rawLiveModelLabel = nativeChatModelPillLabel(model, say)
  const liveModelLabel = knownModel
    ? displayNativeChatModelFallbackLabel(knownModel.value, rawLiveModelLabel, shownAgent)
    : model.fallbackModel
      ? displayNativeChatModelFallbackLabel(model.fallbackModel, rawLiveModelLabel, shownAgent)
      : rawLiveModelLabel
  const pendingModelLabel = pendingSwitch?.model
    ? shownAgent === 'minimax-code'
      ? formatMiniMaxCodeModelFallbackLabel(pendingSwitch.model)
      : pendingSwitch.model
    : null
  const modelLabel = pendingSwitch
    ? (pendingModelLabel ?? shownAgentLabel ?? liveModelLabel)
    : liveModelLabel
  const liveOptionsLabel = nativeChatOptionValuesLabel(options, say)
  const optionsLabel = pendingSwitch
    ? pendingSwitch.effort
      ? nativeChatSessionChoiceShortLabel(
          { value: pendingSwitch.effort, label: pendingSwitch.effort },
          say,
          'effort'
        )
      : ''
    : liveOptionsLabel
  const baseTooltipLabel = pendingSwitch
    ? [modelLabel, shownAgentLabel !== modelLabel ? shownAgentLabel : null, optionsLabel || null]
        .filter(Boolean)
        .join(' · ')
    : knownModel
      ? [
          modelLabel,
          shownAgentLabel && shownAgentLabel !== modelLabel ? shownAgentLabel : null,
          effortChoice
            ? nativeChatSessionChoiceLabel(effortChoice, say, effort?.id ?? 'effort')
            : null
        ]
          .filter(Boolean)
          .join(' · ')
      : (shownAgentLabel ?? t('components.native-chat.composer.modelAndEffort', 'Model and effort'))
  const pendingSwitchHint = pendingSwitch
    ? t(
        'components.native-chat.harnessSwitch.pendingNextTurn',
        'Switches to {{agent}} for your next message',
        { agent: structuredAgentLabel(pendingSwitch.agent) }
      )
    : null
  const modelName =
    knownModel || pendingSwitch
      ? pillAccessibleName(modelTitle, baseTooltipLabel, t)
      : baseTooltipLabel
  const optionsTitle = nativeChatOptionsPillTitle(options, say)
  const modelReason = nativeChatSessionOptionDisabledReason(model.disabledReason, say)
  const optionsReason =
    options.length > 0 && options.every((descriptor) => !descriptor.settable)
      ? nativeChatSessionOptionDisabledReason(options[0]?.disabledReason, say)
      : null
  return {
    shownAgent,
    shownAgentLabel,
    pendingSwitch,
    modelLabel,
    optionsLabel,
    baseTooltipLabel,
    pendingSwitchHint,
    accessibleName:
      optionsLabel && !pendingSwitch
        ? `${modelName}, ${pillAccessibleName(optionsTitle, optionsLabel, t)}`
        : modelName,
    modelReason,
    optionsReason
  }
}
