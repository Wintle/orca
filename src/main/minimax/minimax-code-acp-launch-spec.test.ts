import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { readSessionModels } from '../acp/discovery/acp-listing-session-models'
import { acpLaunchInstructions } from '../acp/launch/acp-instructions'
import {
  applyAcpSessionOption,
  writeAcpSessionOption
} from '../acp/options/acp-session-option-write'
import { AcpStructuredOptions } from '../acp/options/acp-structured-options'
import type { AcpStructuredSession } from '../acp/session/acp-structured-session-contract'
import { AcpTimelineTranslator } from '../acp/timeline/acp-timeline-translator'
import { applyAcpMessageOptions } from '../acp/turns/acp-message-execution-options'
import type { SessionConfigOption } from '../acp/generated/acp-protocol.generated'
import { botSessionInstructions } from '../bots/bot-session-instructions'
import { MINIMAX_CODE_LAUNCH_SPEC as spec } from './minimax-code-acp-launch-spec'

const tempRoots: string[] = []

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('pins the legacy MiniMax data directory before a later launch changes accounts', async () => {
  const legacyPath = join(homedir(), 'minimax-legacy')
  const otherPath = join(homedir(), 'minimax-other')
  const pinned = await spec.account.resolve({
    launchEnv: { MINIMAX_DATA_DIR: ' ', MAVIS_DATA_DIR: legacyPath },
    stateDirectory: otherPath
  })
  expect(pinned).toEqual({ variable: 'MINIMAX_DATA_DIR', path: legacyPath })
  expect(spec.account.environment(pinned, { MINIMAX_DATA_DIR: otherPath })).toEqual({
    MINIMAX_DATA_DIR: legacyPath
  })
  await expect(
    spec.account.resolve({
      launchEnv: { MINIMAX_DATA_DIR: 'relative', MAVIS_DATA_DIR: legacyPath },
      stateDirectory: otherPath
    })
  ).rejects.toThrow('requires an absolute MINIMAX_DATA_DIR')
})

it('reads and switches opaque model choices, probes thinking efforts, and closes the listing session', async () => {
  const m3 = 'm:minimax:MiniMax-M3:v:'
  const m4Plain = 'm:minimax:MiniMax-M4:v:'
  const m4Thinking = 'm:minimax:MiniMax-M4:v:thinking'
  const fixtureThinking = 'm:custom_provider%3Afixture:fixture-model:v:thinking'
  const fixtureCustom = 'm:custom_provider%3Afixture:other-model:v:custom'
  const modelSelect: SessionConfigOption = {
    type: 'select',
    id: 'model',
    category: 'model',
    name: 'Model',
    currentValue: m3,
    options: [
      { value: m3, name: 'M3' },
      { value: m4Plain, name: 'M4' },
      { value: m4Thinking, name: 'M4 · thinking' },
      { value: fixtureThinking, name: 'Fixture · thinking' },
      { value: fixtureCustom, name: 'Other · custom' }
    ]
  }
  const effortSelect: SessionConfigOption = {
    type: 'select',
    id: 'thinkingEffort',
    category: 'thought_level',
    name: 'Thinking effort',
    currentValue: 'default',
    options: [
      { value: 'default', name: 'Default' },
      { value: 'low', name: 'Low' },
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' }
    ]
  }
  const response = { sessionId: 'listing-session', configOptions: [modelSelect] }
  const open = new Set<string>()
  const discovery = spec.modelDiscovery
  if (discovery.kind !== 'session') {
    throw new Error('Expected session model discovery')
  }
  const result = await readSessionModels(
    spec,
    discovery,
    {
      initialize: async () => ({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { close: {} } }
      }),
      start: async () => {
        open.add(response.sessionId)
        return { kind: 'new', sessionId: response.sessionId, response }
      },
      setConfigOption: async (_configId, value) => ({
        configOptions: [
          { ...modelSelect, currentValue: value },
          ...(value === m3 ? [] : [effortSelect])
        ]
      }),
      deleteSession: async () => {
        throw new Error('MiniMax Code does not implement session/delete')
      },
      closeSession: async (id) => open.delete(id),
      close: async () => {}
    },
    homedir()
  )
  const expectedEfforts = [
    { value: 'default', label: 'Default' },
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' }
  ]
  expect(result.models.map(({ id, efforts }) => ({ id, efforts }))).toEqual([
    { id: m3, efforts: [] },
    { id: m4Plain, efforts: expectedEfforts },
    { id: m4Thinking, efforts: expectedEfforts },
    { id: fixtureThinking, efforts: expectedEfforts },
    { id: fixtureCustom, efforts: expectedEfforts }
  ])
  expect(open.size).toBe(0)

  const options = new AcpStructuredOptions(spec.dialect)
  options.adoptSession(response, 'new')
  expect(options.refusesEffort('high')).toBe(true)
  expect(options.write('model', m4Thinking)).toEqual({
    method: 'config',
    configId: 'model',
    value: m4Thinking
  })
  options.adoptConfigOptions([{ ...modelSelect, currentValue: m4Thinking }, effortSelect])
  expect(options.offersEffort('low')).toBe(true)
  expect(options.offersEffort('medium')).toBe(true)
  expect(options.offersEffort('high')).toBe(true)
  expect(options.refusesEffort('high')).toBe(false)
  expect(options.refusesEffort('turbo')).toBe(true)
  expect(options.write('effort', 'high')).toEqual({
    method: 'config',
    configId: 'thinkingEffort',
    value: 'high'
  })

  expect(spec.dialect.unlistedChatModel?.('minimax/MiniMax-M4', result.models)).toEqual({
    model: m4Thinking
  })
  expect(spec.dialect.unlistedChatModel?.('minimax/MiniMax-M3', result.models)).toEqual({
    model: m3
  })
  expect(
    spec.dialect.unlistedChatModel?.('custom_provider:fixture/fixture-model', result.models)
  ).toEqual({
    model: fixtureThinking
  })
  expect(
    spec.dialect.unlistedChatModel?.('custom_provider:fixture/other-model', result.models)
  ).toBeNull()
  expect(
    spec.dialect.listedSelection?.({ model: 'minimax/MiniMax-M4', effort: 'high' }, result.models)
  ).toEqual({
    model: m4Thinking,
    effort: 'high'
  })
})

it('applies provider/model via :v:thinking with explicit effort without writing :v:', async () => {
  const m4Plain = 'm:minimax:MiniMax-M4:v:'
  const m4Thinking = 'm:minimax:MiniMax-M4:v:thinking'
  const flashPlain = 'm:minimax:MiniMax-M3.1-Flash:v:'
  const flashThinking = 'm:minimax:MiniMax-M3.1-Flash:v:thinking'
  const buildConfig = (currentModel: string, currentEffort: string): SessionConfigOption[] => [
    {
      type: 'select',
      id: 'model',
      category: 'model',
      name: 'Model',
      currentValue: currentModel,
      options: [
        { value: m4Plain, name: 'M4' },
        { value: m4Thinking, name: 'M4 · thinking' },
        { value: flashPlain, name: 'M3.1-Flash' },
        { value: flashThinking, name: 'M3.1-Flash · thinking' }
      ]
    },
    {
      type: 'select',
      id: 'thinkingEffort',
      category: 'thought_level',
      name: 'Thinking effort',
      currentValue: currentEffort,
      options: [
        { value: 'default', name: 'Default' },
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' }
      ]
    }
  ]

  let activeModel = m4Thinking
  let activeEffort = 'default'
  const writes: string[] = []
  const options = new AcpStructuredOptions(spec.dialect)
  options.adoptSession({ configOptions: buildConfig(activeModel, activeEffort) }, 'new')
  const connection = {
    setConfigOption: async (configId: string, value: string) => {
      writes.push(`${configId}=${value}`)
      if (configId === 'model') {
        activeModel = value
      } else if (configId === 'thinkingEffort') {
        activeEffort = value
      }
      return { configOptions: buildConfig(activeModel, activeEffort) }
    },
    setModel: async () => {
      throw new Error('MiniMax Code uses configOptions for model selection')
    }
  }
  const setOption = async (key: string, value: string): Promise<void> => {
    options.notePick(key)
    await writeAcpSessionOption(connection, options, options.write(key, value)!, {
      agent: spec.agent,
      timeoutMs: 1000,
      key,
      value
    })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: option application reads only spec and options
  const session = { spec, options } as AcpStructuredSession

  await expect(
    applyAcpMessageOptions(
      session,
      { model: 'minimax/MiniMax-M3.1-Flash', effort: 'high' },
      setOption,
      () => true
    )
  ).resolves.toBe(true)
  expect(writes).toEqual([`model=${flashThinking}`, 'thinkingEffort=high'])
  expect(options.reported()).toEqual({ model: flashThinking, effort: 'high' })

  // A session already opened on :v:thinking satisfies provider/model with zero redundant writes.
  const sameModelOptions = new AcpStructuredOptions(spec.dialect)
  sameModelOptions.adoptSession({ configOptions: buildConfig(flashThinking, 'default') }, 'new')
  const sameWrites: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: option application reads only spec and options
  const sameSession = { spec, options: sameModelOptions } as AcpStructuredSession
  await expect(
    applyAcpMessageOptions(
      sameSession,
      { model: 'minimax/MiniMax-M3.1-Flash' },
      async (key, value) => {
        sameWrites.push(`${key}=${value}`)
      },
      () => true
    )
  ).resolves.toBe(true)
  expect(sameWrites).toEqual([])

  // Direct setOption(key='model') also translates provider/model through dialect.unlistedChatModel.
  let directModel = m4Thinking
  const directWrites: string[] = []
  const directOptions = new AcpStructuredOptions(spec.dialect)
  directOptions.adoptSession({ configOptions: buildConfig(directModel, 'default') }, 'new')
  const directConnection = {
    setConfigOption: async (configId: string, value: string) => {
      directWrites.push(`${configId}=${value}`)
      if (configId === 'model') {
        directModel = value
      }
      return { configOptions: buildConfig(directModel, 'default') }
    },
    setModel: async () => {
      throw new Error('MiniMax Code uses configOptions for model selection')
    }
  }
  await expect(
    applyAcpSessionOption(
      { spec, connection: directConnection, options: directOptions },
      { key: 'model', value: 'minimax/MiniMax-M3.1-Flash' },
      { agent: spec.agent, timeoutMs: 1000 }
    )
  ).resolves.toEqual({ model: flashThinking, effort: 'default' })
  expect(directWrites).toEqual([`model=${flashThinking}`])
})

it('delivers bot SOUL, MEMORY, and linked skills via --append-system-prompt-file on each start', async () => {
  const root = await mkdtemp(join(tmpdir(), 'minimax-bot-instructions-'))
  tempRoots.push(root)
  const botHome = join(root, 'bot-home')
  const dataDirectory = join(root, 'data')
  await mkdir(botHome, { recursive: true })
  await writeFile(join(botHome, 'SOUL.md'), 'Be concise. CANARY_SOUL=V1')
  await writeFile(join(botHome, 'MEMORY.md'), '- 2026-12-05 CANARY_MEM=V1')

  const bot = { id: 'b1', name: 'Scout', agent: 'minimax-code' as const, folderWorkspaceId: 'home' }
  const context = { launched: () => {}, linkedSkillsLaunched: () => {} }
  const firstText = await botSessionInstructions(
    context,
    [bot],
    {
      sessionId: 'chat-1',
      provider: 'minimax-code',
      location: { workspaceId: folderWorkspaceKey('home') },
      providerHandleChain: [],
      instructionsEachStart: spec.instructions?.eachStart ?? false
    },
    botHome,
    '## Skills from linked projects\n\n- repo: skill-one → /repo/.agents/skills/skill-one/SKILL.md'
  )
  const firstLaunch = await acpLaunchInstructions(spec, dataDirectory, {
    sessionId: 'chat-1',
    text: firstText,
    env: {},
    cwd: botHome
  })
  expect(firstLaunch?.args).toHaveLength(2)
  expect(firstLaunch?.args?.[0]).toBe('--append-system-prompt-file')
  const filePath = firstLaunch!.args![1]!
  const written1 = await readFile(filePath, 'utf8')
  expect(written1).toContain('CANARY_SOUL=V1')
  expect(written1).toContain('CANARY_MEM=V1')
  expect(written1).toContain('skill-one')

  await writeFile(join(botHome, 'SOUL.md'), 'Be concise. CANARY_SOUL=V2')
  await writeFile(join(botHome, 'MEMORY.md'), '- 2026-12-05 CANARY_MEM=V2')
  const secondText = await botSessionInstructions(
    context,
    [bot],
    {
      sessionId: 'chat-1',
      provider: 'minimax-code',
      location: { workspaceId: folderWorkspaceKey('home') },
      providerHandleChain: [{ nativeId: 'mvs_existing' }],
      instructionsEachStart: spec.instructions?.eachStart ?? false
    },
    botHome
  )
  const secondLaunch = await acpLaunchInstructions(spec, dataDirectory, {
    sessionId: 'chat-1',
    text: secondText,
    env: {},
    cwd: botHome
  })
  expect(secondLaunch?.args).toEqual(['--append-system-prompt-file', filePath])
  const written2 = await readFile(filePath, 'utf8')
  expect(written2).toContain('CANARY_SOUL=V2')
  expect(written2).toContain('CANARY_MEM=V2')
  expect(written2).not.toContain('CANARY_SOUL=V1')
})

it('advertises form elicitation and translates mcode ask_user forms with required-answer guards', () => {
  expect(spec.dialect.clientCapabilities?.elicitation?.form).toEqual({})

  // Matches mcode 0.8.2 xI(): single+__other, multi+__other (omitted from required), and required text.
  const request = {
    mode: 'form',
    sessionId: 'mvs_session_1',
    message: 'Confirm recipe details',
    requestedSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          title: 'Which scope should we implement?',
          oneOf: [
            { const: 'scope_opt1', title: 'Lines A+B', description: 'Fastest path' },
            { const: 'scope_opt2', title: 'All three lines' }
          ]
        },
        scope__other: {
          type: 'string',
          title: 'Which scope should we implement? — Other',
          description: 'Others...'
        },
        checks: {
          type: 'array',
          title: 'Which checks to run?',
          items: {
            anyOf: [
              { const: 'checks_opt1', title: 'Unit tests' },
              { const: 'checks_opt2', title: 'Smoke test' }
            ]
          }
        },
        checks__other: {
          type: 'string',
          title: 'Which checks to run? — Other',
          description: 'Others...'
        },
        weight: {
          type: 'string',
          title: 'Final cooked weight (g)?',
          description: 'Needed for kcal per 100g'
        }
      },
      required: ['weight']
    }
  }

  const translator = new AcpTimelineTranslator({
    sessionId: 'mvs_session_1',
    dialect: spec.dialect
  })
  const translated = translator.request('elicitation/create', request, 7)
  const presentation = translated.presentation
  expect(presentation?.body.kind).toBe('question')
  if (!presentation || presentation.body.kind !== 'question') {
    throw new Error('Expected question presentation')
  }

  const questions = presentation.body.questions ?? []
  expect(questions).toHaveLength(3)
  expect(questions.map((question) => question.freeTextQuestionId)).toEqual(['q1', 'q2', 'q3'])
  expect(questions.map((question) => question.multiSelect)).toEqual([false, true, false])
  expect(questions.map((question) => question.skippable)).toEqual([undefined, undefined, undefined])
  expect(questions[2]?.freeTextInput?.allowEmpty).toBeUndefined()

  expect(presentation.reply(null)).toEqual({ action: 'cancel' })
  expect(
    presentation.reply({
      kind: 'answers',
      answers: [
        { questionId: 'q1', optionIds: [], other: 'Custom scope' },
        { questionId: 'q2', optionIds: ['o1', 'o2'], other: 'Manual check' },
        { questionId: 'q3', optionIds: [], other: '320g' }
      ]
    })
  ).toEqual({
    action: 'accept',
    content: {
      scope__other: 'Custom scope',
      checks: ['checks_opt1', 'checks_opt2'],
      checks__other: 'Manual check',
      weight: '320g'
    }
  })

  // Skipping a choice+__other step or submitting blank text for a required text step would make mcode dismiss.
  expect(() =>
    presentation.reply({
      kind: 'answers',
      answers: [
        { questionId: 'q1', optionIds: ['o1'] },
        { questionId: 'q2', optionIds: [] },
        { questionId: 'q3', optionIds: [], other: '320g' }
      ]
    })
  ).toThrow(/does not match/)
  expect(() =>
    presentation.reply({
      kind: 'answers',
      answers: [
        { questionId: 'q1', optionIds: ['o1'] },
        { questionId: 'q2', optionIds: ['o1'] },
        { questionId: 'q3', optionIds: [], other: '   ' }
      ]
    })
  ).toThrow(/does not match/)
})
