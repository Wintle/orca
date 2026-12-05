import { expect, it } from 'vitest'
import { resolveAgentLaunchCommand } from '../startup/tui-agent-launch-command'
import { tokenizeStartupCommand } from '../startup/tui-agent-startup-shell'
import { checkAgentLaunchModelPreferences } from './agent-launch-model-preferences'

const agent = 'minimax-code'
const model = 'minimax/MiniMax-M4'

it('compiles a worker model override before the prompt and preserves a flag-shaped system prompt', () => {
  const launch = resolveAgentLaunchCommand({
    agent,
    cmdOverrides: {},
    platform: 'darwin',
    shell: 'posix',
    agentArgs: '--append-system-prompt -m -m minimax/MiniMax-M3.1-Flash -- --model',
    sessionOptions: { model },
    sessionOptionsOverrideAgentArgs: true
  })
  if (!launch.ok) {
    throw new Error(launch.error)
  }
  expect(launch.appliedSessionOptions).toEqual({ model })
  expect(tokenizeStartupCommand(launch.command, 'posix')).toMatchObject({
    tokens: ['mcode', '--append-system-prompt', '-m', '--model', model, '--', '--model']
  })
})

it('accepts provider/model on either surface and accepts only Chat effort levels', () => {
  expect(checkAgentLaunchModelPreferences({ agent, surface: 'terminal', model })).toEqual({
    preferences: { model }
  })
  expect(
    checkAgentLaunchModelPreferences({ agent, surface: 'chat', model, effort: 'high' })
  ).toEqual({
    preferences: { model, effort: 'high' }
  })
  expect(
    checkAgentLaunchModelPreferences({ agent, surface: 'terminal', model, effort: 'high' })
  ).toMatchObject({
    refusal: { message: expect.stringContaining('only supports --effort in Chat mode') }
  })
  expect(checkAgentLaunchModelPreferences({ agent, model, effort: 'turbo' })).toMatchObject({
    refusal: { message: expect.stringContaining('does not support effort turbo') }
  })
  expect(checkAgentLaunchModelPreferences({ agent, model: 'MiniMax-M4' })).toMatchObject({
    refusal: { message: expect.stringContaining('needs a provider/id model') }
  })
})
