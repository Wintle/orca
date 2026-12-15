import { isAbsolute, join } from 'node:path'
import type { AgentJournalQuestion } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  isValidAgentSessionQuestionAnswers,
  legacyAgentSessionQuestionAnswers
} from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { AcpDialect, AcpRequestPresentation } from '../acp/acp-dialects/acp-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { deliverAppendSystemPromptFileInstructions } from '../acp/launch/acp-instructions'
import {
  ACP_FORM_ELICITATION_METHOD,
  acpFormElicitationPresentation
} from '../acp/requests/acp-form-elicitation'
import { isAcpUrlElicitation } from '../acp/requests/acp-url-elicitation'
import { AcpRpcError } from '../acp/transport/acp-errors'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import {
  miniMaxCodeListedSelection,
  resolveMiniMaxCodeChatModel
} from './minimax-code-model-selection'

const MINIMAX_DATA_DIR = 'MINIMAX_DATA_DIR'
const dataDirectory = (homePath: string) => join(homePath, '.minimax')
const dataDirBinding = directoryAccountBinding(MINIMAX_DATA_DIR, dataDirectory)

const account: AcpLaunchSpec['account'] = {
  ...dataDirBinding,
  resolve: async (input) => {
    const { launchEnv } = input
    const configured =
      (launchEnv.MINIMAX_DATA_DIR ?? process.env.MINIMAX_DATA_DIR)?.trim() ||
      (launchEnv.MAVIS_DATA_DIR ?? process.env.MAVIS_DATA_DIR)?.trim()
    // Relative overrides would select different accounts in a workspace and in a catalog probe.
    if (configured && !isAbsolute(configured)) {
      throw new Error(
        'MiniMax Code requires an absolute MINIMAX_DATA_DIR or MAVIS_DATA_DIR for chat'
      )
    }
    const home = launchEnv.HOME || launchEnv.USERPROFILE
    return dataDirBinding.resolve({
      ...input,
      launchEnv: { [MINIMAX_DATA_DIR]: configured || (home ? dataDirectory(home) : '') }
    })
  }
}

const differentWorkspace = 'Requested cwd does not match the persisted session workspace:'
const busyPrompt = 'A prompt is already active for this session.'

// mcode omits choice+__other steps from `required` and omits `minLength` on required text steps,
// yet its questionnaire validator rejects missing required steps or empty text by dismissing the ask.
function tightenMiniMaxQuestion(question: AgentJournalQuestion): AgentJournalQuestion {
  if (question.options.length > 0 && question.freeTextQuestionId) {
    const { skippable: _skippable, ...requiredQuestion } = question
    return requiredQuestion
  }
  if (!question.skippable && question.freeTextInput?.allowEmpty) {
    const { allowEmpty: _allowEmpty, ...freeTextInput } = question.freeTextInput
    const { freeTextInput: _prev, ...rest } = question
    return Object.keys(freeTextInput).length > 0 ? { ...rest, freeTextInput } : rest
  }
  return question
}

function miniMaxFormElicitationPresentation(params: unknown): AcpRequestPresentation {
  const base = acpFormElicitationPresentation(params)
  if (base.body.kind !== 'question' || !base.body.questions) {
    return base
  }
  const questions = base.body.questions.map(tightenMiniMaxQuestion)
  const first = questions.length === 1 && !questions[0]!.multiSelect ? questions[0]! : undefined
  const { freeTextInput: _prevFreeTextInput, ...baseBody } = base.body
  const body = {
    ...baseBody,
    ...(first?.freeTextInput ? { freeTextInput: first.freeTextInput } : {}),
    questions
  }
  return {
    body,
    reply: (response) => {
      if (response === null) {
        return base.reply(null)
      }
      const answers =
        response.kind === 'answers'
          ? response.answers
          : legacyAgentSessionQuestionAnswers(body, response.optionId)
      if (!answers || !isValidAgentSessionQuestionAnswers(questions, answers)) {
        throw new AcpRpcError(-32602, 'Question answer does not match the offered questions')
      }
      return base.reply(response)
    }
  }
}

const dialect: AcpDialect = {
  permissionConfig: { category: '_permission', defaultId: 'permissionMode' },
  // mcode's ask_user routes through ACP form elicitation; without it mcode dismisses every ask_user step.
  clientCapabilities: { elicitation: { form: {} } },
  request: (method, params) =>
    method === ACP_FORM_ELICITATION_METHOD && !isAcpUrlElicitation(params)
      ? miniMaxFormElicitationPresentation(params)
      : undefined,
  probesModelEfforts: 'eager',
  unlistedChatModel: resolveMiniMaxCodeChatModel,
  listedSelection: miniMaxCodeListedSelection,
  requiresOfferedEffort: true,
  sessionInOtherFolder: (error) =>
    error.code === -32602 && error.message.startsWith(differentWorkspace),
  reopenRefusedKeepSession: (error) =>
    error.code === -32602 &&
    (error.message === busyPrompt || error.message.startsWith(differentWorkspace)),
  sessionLost: (error, sessionId) =>
    error.code === -32002 &&
    typeof error.data === 'object' &&
    error.data !== null &&
    'uri' in error.data &&
    error.data.uri === sessionId,
  // The agent's /new can change its session id outside Orca's session lifecycle.
  withheldCommands: ['new']
}

export const MINIMAX_CODE_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'minimax-code',
  command: 'mcode',
  args: () => ['acp'],
  env: {},
  dialect,
  account,
  loginCommand: agentSessionSetupFor('minimax-code')?.loginCommand ?? [],
  installDirectories: ({ env, homePath }) => {
    const configured = env.MCODE_INSTALL_DIR?.trim()
    return [
      ...(configured && isAbsolute(configured) ? [join(configured, 'bin')] : []),
      join(homePath, '.minimax-code', 'bin')
    ]
  },
  minimumVersions: ['0.8.2'],
  permissionModeConfig: {
    values: { ask: 'default', auto: 'auto', 'full-access': 'bypassPermissions' },
    reopenReportsEnforcedMode: true
  },
  modelDiscovery: {
    kind: 'session',
    listingNamesConfiguredModel: false,
    inPrivateFolder: true,
    listsOnDemand: true,
    closeUnpromptedSession: true
  },
  modelConfigFiles: ({ env, homePath }) => {
    const home = env.MINIMAX_DATA_DIR ?? dataDirectory(homePath)
    return [
      join(home, 'config.yaml'),
      ...['cn', 'global'].map((region) =>
        join(home, 'auth', 'prod', region, 'mcode-public', 'auth.json')
      )
    ]
  },
  instructions: deliverAppendSystemPromptFileInstructions,
  transcriptImport: null,
  sessionHistory: {
    rowAgents: [],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: () => null
  }
}
