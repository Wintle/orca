import { join } from 'node:path'
import { z } from 'zod'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { AcpDialect, AcpRequestPresentation } from '../acp/acp-dialects/acp-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { deliverZcodeInstructions } from '../acp/launch/acp-instructions'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import {
  ACP_FORM_ELICITATION_METHOD,
  acpFormElicitationPresentation
} from '../acp/requests/acp-form-elicitation'
import { isAcpUrlElicitation } from '../acp/requests/acp-url-elicitation'
import { resumeInvocationFromOptions } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'

const zcodeHome = (homePath: string) => join(homePath, '.zcode')
// zcode-acp-server puts a generic count banner in `message` and appends a synthetic `__skip__` choice for dropdown-only clients.
const ZCODE_QUESTION_FORM_MESSAGE = /^Please answer (?:the question|\d+ questions)\.$/
const ZCODE_SKIP_OPTION = '__skip__'

const zcodeFormSchema = lazyZodSchema(() =>
  z.looseObject({
    mode: z.literal('form'),
    message: z.string(),
    requestedSchema: z.looseObject({
      properties: z.record(z.string(), z.looseObject({ oneOf: z.array(z.unknown()).optional() }))
    })
  })
)

function isSkipOption(choice: unknown): boolean {
  return (
    typeof choice === 'object' &&
    choice !== null &&
    'const' in choice &&
    choice.const === ZCODE_SKIP_OPTION
  )
}

function zcodeFormElicitationPresentation(params: unknown): AcpRequestPresentation {
  const parsed = zcodeFormSchema.safeParse(params)
  if (!parsed.success) {
    return acpFormElicitationPresentation(params)
  }
  const { message, requestedSchema } = parsed.data
  const properties = Object.fromEntries(
    Object.entries(requestedSchema.properties).map(([key, property]) => {
      if (!property.oneOf) {
        return [key, property]
      }
      const filtered = property.oneOf.filter((choice) => !isSkipOption(choice))
      return [key, filtered.length > 0 ? { ...property, oneOf: filtered } : property]
    })
  )
  return acpFormElicitationPresentation({
    ...parsed.data,
    message: ZCODE_QUESTION_FORM_MESSAGE.test(message) ? '' : message,
    requestedSchema: { ...requestedSchema, properties }
  })
}

const dialect: AcpDialect = {
  permissionConfig: { category: 'mode', defaultId: 'mode' },
  clientCapabilities: { elicitation: { form: {} } },
  request: (method, params) =>
    method === ACP_FORM_ELICITATION_METHOD && !isAcpUrlElicitation(params)
      ? zcodeFormElicitationPresentation(params)
      : undefined
}

export const ZCODE_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'zcode',
  command: 'zcode-acp-server',
  ignoreAgentCommandSetting: true,
  // Windows npm shims pass cli.js as argv[1], so the bridge needs the explicit subcommand.
  args: () => (process.platform === 'win32' ? ['server'] : []),
  // In 0.109.1, re-exec through Bun can leave session/new unanswered.
  env: { ZCODE_ACP_RUNTIME: 'node' },
  dialect,
  account: directoryAccountBinding('ZCODE_HOME', zcodeHome),
  loginCommand: agentSessionSetupFor('zcode')?.loginCommand ?? [],
  installDirectories: ({ env, homePath }) => [
    join(homePath, '.local', 'bin'),
    ...(process.platform === 'win32' && env.APPDATA ? [join(env.APPDATA, 'npm')] : [])
  ],
  minimumVersions: ['0.109.1'],
  instructions: deliverZcodeInstructions,
  instructionsInWorkspace: true,
  permissionModeConfig: {
    values: { ask: 'build', 'accept-edits': 'edit', 'full-access': 'yolo' }
  },
  modelDiscovery: {
    kind: 'session',
    listingNamesConfiguredModel: false,
    inPrivateFolder: true,
    listsOnDemand: true,
    unpromptedSessionLeavesNoHistory: true
  },
  modelConfigFiles: ({ env, homePath }) => {
    const root = join(env.ZCODE_HOME ?? zcodeHome(homePath), 'v2')
    return ['config.json', 'credentials.json', 'provider_config.json'].map((file) =>
      join(root, file)
    )
  },
  transcriptImport: null,
  sessionHistory: {
    rowAgents: ['zcode'],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: (args) =>
      resumeInvocationFromOptions(args, { targetless: [], markers: ['--resume'] })
  }
}
