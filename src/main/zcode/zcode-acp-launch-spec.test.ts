import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentChatPermissionModes } from '../../shared/agent-launch/permissions/agent-chat-permission-support'
import { acpLaunchInstructions } from '../acp/launch/acp-instructions'
import { resolveAcpTextTaskAskWrite } from '../acp/launch/acp-launch-permission-modes'
import { acpLaunchSpecFor } from '../acp/launch/acp-launch-registry'
import { AcpTimelineTranslator } from '../acp/timeline/acp-timeline-translator'
import { ZCODE_LAUNCH_SPEC } from './zcode-acp-launch-spec'

it('registers the ZCode ACP bridge and selects its mode before an Ask chat can prompt', async () => {
  const spec = acpLaunchSpecFor('zcode')
  expect(spec).toBe(ZCODE_LAUNCH_SPEC)
  if (!spec) {
    throw new Error('ZCode chat is not registered')
  }

  expect(spec.command).toBe('zcode-acp-server')
  expect(spec.args({ fullAccess: false, pluginDirs: [] })).toEqual(
    process.platform === 'win32' ? ['server'] : []
  )
  expect(spec.modelDiscovery.kind).toBe('session')
  expect(agentChatPermissionModes('zcode')?.modes).toEqual(['ask', 'accept-edits', 'full-access'])
  expect(spec.permissionModeConfig?.values).toEqual({
    ask: 'build',
    'accept-edits': 'edit',
    'full-access': 'yolo'
  })
  expect(resolveAcpTextTaskAskWrite(spec, [])).toEqual({ configId: 'mode', value: 'build' })

  const home = homedir()
  const account = await spec.account.resolve({
    launchEnv: { HOME: home, USERPROFILE: home, ZCODE_HOME: '' },
    stateDirectory: join(home, 'orca-state')
  })
  expect(account).toEqual({ variable: 'ZCODE_HOME', path: join(home, '.zcode') })
  expect(spec.account.environment(account, {})).toEqual({ ZCODE_HOME: join(home, '.zcode') })
})

it('writes standing instructions to AGENTS.md and preserves existing workspace rules', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'zcode-instructions-'))
  const path = join(cwd, 'AGENTS.md')
  const deliver = (text: string) =>
    acpLaunchInstructions(ZCODE_LAUNCH_SPEC, cwd, { sessionId: 'chat-1', text, env: {}, cwd })

  try {
    await deliver('Orca preamble')
    expect(await readFile(path, 'utf8')).toBe(
      '<!-- Orca writes this file for ZCode chats in this folder; edits are replaced. -->\n\nOrca preamble\n'
    )

    await writeFile(path, '# Workspace rules\n\nKeep these instructions.\n')
    await deliver('Orca preamble')
    expect(await readFile(path, 'utf8')).toBe(
      '# Workspace rules\n\nKeep these instructions.\n\n<!-- orca:begin -->\nOrca preamble\n<!-- orca:end -->\n'
    )

    await deliver('Updated preamble')
    expect(await readFile(path, 'utf8')).toBe(
      '# Workspace rules\n\nKeep these instructions.\n\n<!-- orca:begin -->\nUpdated preamble\n<!-- orca:end -->\n'
    )
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

it('advertises form elicitation and translates ZCode AskUserQuestion and ExitPlanMode forms', () => {
  expect(ZCODE_LAUNCH_SPEC.dialect.clientCapabilities?.elicitation?.form).toEqual({})

  // Matches zcode-acp-server 0.116.5 buildAskUserElicitationForm().
  const askRequest = {
    mode: 'form',
    sessionId: 'zcode-session-1',
    toolCallId: 'call_ask_1',
    message: 'Please answer 2 questions.',
    requestedSchema: {
      type: 'object',
      properties: {
        q_0: {
          type: 'string',
          title: 'Which database should we use?',
          oneOf: [
            { const: 'PostgreSQL', title: 'PostgreSQL' },
            { const: 'SQLite', title: 'SQLite' },
            { const: '__skip__', title: 'Skip this question' }
          ]
        },
        q_0_other: {
          type: 'string',
          title: '↳    or type a custom value (overrides the selection)'
        },
        q_1: {
          type: 'array',
          title: 'Which features do you want?',
          items: {
            anyOf: [
              { const: 'Auth', title: 'Auth' },
              { const: 'Cache', title: 'Cache' }
            ]
          }
        },
        q_1_other: {
          type: 'string',
          title: '↳    or add a custom value (combined with the selection)'
        }
      },
      required: []
    }
  }

  const translator = new AcpTimelineTranslator({
    sessionId: 'zcode-session-1',
    dialect: ZCODE_LAUNCH_SPEC.dialect
  })
  const askTranslated = translator.request('elicitation/create', askRequest, 1)
  const askPresentation = askTranslated.presentation
  expect(askPresentation?.body.kind).toBe('question')
  if (!askPresentation || askPresentation.body.kind !== 'question') {
    throw new Error('Expected AskUserQuestion presentation')
  }
  const questions = askPresentation.body.questions ?? []
  expect(questions).toHaveLength(2)
  expect(questions[0]?.question).toBe('Which database should we use?')
  expect(questions[0]?.options.map((option) => option.label)).toEqual(['PostgreSQL', 'SQLite'])
  expect(questions[0]?.skippable).toBe(true)
  expect(questions[0]?.freeTextQuestionId).toBe('q1')
  expect(questions[1]?.multiSelect).toBe(true)
  expect(questions[1]?.freeTextQuestionId).toBe('q2')

  // Skipping q_0 omits it from content; zcode-acp-server treats omitted keys identically to __skip__.
  expect(
    askPresentation.reply({
      kind: 'answers',
      answers: [
        { questionId: 'q1', optionIds: [] },
        { questionId: 'q2', optionIds: ['o1'], other: 'Rate limit' }
      ]
    })
  ).toEqual({
    action: 'accept',
    content: {
      q_1: ['Auth'],
      q_1_other: 'Rate limit'
    }
  })
  expect(
    askPresentation.reply({
      kind: 'answers',
      answers: [
        { questionId: 'q1', optionIds: [], other: 'DuckDB' },
        { questionId: 'q2', optionIds: ['o2'] }
      ]
    })
  ).toEqual({
    action: 'accept',
    content: {
      q_0_other: 'DuckDB',
      q_1: ['Cache']
    }
  })
  expect(askPresentation.reply(null)).toEqual({ action: 'cancel' })

  // Matches zcode-acp-server 0.116.5 buildPlanApprovalElicitationForm().
  const planRequest = {
    mode: 'form',
    sessionId: 'zcode-session-1',
    toolCallId: 'call_plan_1',
    message: 'Approve plan?',
    requestedSchema: {
      type: 'object',
      properties: {
        approval: {
          type: 'string',
          title: 'Plan decision',
          description: '# Implementation Plan\n1. Update adapter',
          oneOf: [
            { const: 'approve', title: 'Approve' },
            { const: 'reject', title: 'Reject' }
          ]
        }
      },
      required: ['approval']
    }
  }
  const planTranslated = translator.request('elicitation/create', planRequest, 2)
  const planPresentation = planTranslated.presentation
  expect(planPresentation?.body.kind).toBe('question')
  if (!planPresentation || planPresentation.body.kind !== 'question') {
    throw new Error('Expected ExitPlanMode presentation')
  }
  expect(planPresentation.body.question).toContain('# Implementation Plan')
  expect(planPresentation.body.questions?.[0]?.skippable).toBeUndefined()
  expect(planPresentation.reply({ kind: 'option', optionId: 'o1' })).toEqual({
    action: 'accept',
    content: { approval: 'approve' }
  })
  expect(planPresentation.reply(null)).toEqual({ action: 'cancel' })
})
