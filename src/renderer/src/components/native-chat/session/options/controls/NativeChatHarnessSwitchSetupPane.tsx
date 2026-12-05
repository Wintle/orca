import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { AgentLaunchSetupPanel } from '../../../../agent/AgentLaunchSetupPanel'
import { useAgentPickerSetup } from '../../../../agent/agent-launch-picker-drafts'
import { agentPickerEffectiveChoices } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-effective-choices'
import type { TuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent'
import type {
  AgentPickerDraft,
  AgentPickerDraftOwner,
  AgentPickerEntry
} from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentSessionPendingProviderSwitchSummary } from '../../../../../../../shared/agent-session/agent-session-wire'
import {
  pendingDraftForEntry,
  switchOptionsFromChoices
} from './native-chat-harness-switcher-options'

/** Setup pane for switching to another chat harness tab inside the composer popover. */
export function NativeChatHarnessSwitchSetupPane({
  entry,
  draftScope,
  pendingSwitch,
  disabled,
  onCommit,
  onClose
}: {
  entry: AgentPickerEntry
  draftScope: AgentPickerDraftOwner
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | undefined
  disabled: boolean
  onCommit: (agent: TuiAgent, options: Record<string, string> | undefined) => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const seed = useMemo(() => pendingDraftForEntry(entry, pendingSwitch), [entry, pendingSwitch])
  const setup = useAgentPickerSetup({
    entry,
    initial: seed,
    seed,
    surface: 'chat',
    draftScope,
    mode: 'select',
    open: true
  })
  if (!setup.ready) {
    return null
  }
  const commitDraft = (draft: AgentPickerDraft, close: boolean): void => {
    const chatDraft: AgentPickerDraft = { ...draft, surface: 'chat' }
    if (!setup.accept(chatDraft, !close)) {
      return
    }
    const effective = agentPickerEffectiveChoices(entry, chatDraft)
    onCommit(entry.agent, switchOptionsFromChoices(effective))
    if (close) {
      onClose()
    }
  }
  return (
    <AgentLaunchSetupPanel
      entry={entry}
      mode="select"
      draft={setup.draft}
      getDraft={setup.getDraft}
      disabled={disabled}
      autoFocus
      onDraftChange={(next, edit) => {
        const previousOptions = setup.getDraft()?.choices.options
        setup.change(next)
        if (edit === 'choice' || edit === 'speed') {
          const effortPicked =
            edit === 'choice' &&
            (next.choices.options?.effort !== previousOptions?.effort ||
              next.choices.options?.thinkingEffort !== previousOptions?.thinkingEffort)
          commitDraft(next, effortPicked)
        }
      }}
      onPickModel={(next, close) => {
        setup.change(next)
        commitDraft(next, close)
      }}
      onUse={(next) => {
        commitDraft(next, true)
        return true
      }}
    >
      {entry.surfaces.includes('chat') ? (
        <div className="flex items-center justify-end border-t border-border px-2.5 py-2">
          <Button
            type="button"
            size="xs"
            disabled={disabled}
            onClick={() => {
              const current = setup.getDraft()
              if (current) {
                commitDraft(current, true)
              }
            }}
          >
            {t('components.native-chat.harnessSwitch.switchTo', 'Switch to {{agent}}', {
              agent: entry.label
            })}
          </Button>
        </div>
      ) : null}
    </AgentLaunchSetupPanel>
  )
}
