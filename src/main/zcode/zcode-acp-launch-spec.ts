import { join } from 'node:path'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { deliverZcodeInstructions } from '../acp/launch/acp-instructions'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { resumeInvocationFromOptions } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'

const zcodeHome = (homePath: string) => join(homePath, '.zcode')

export const ZCODE_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'zcode',
  command: 'zcode-acp-server',
  ignoreAgentCommandSetting: true,
  // Windows npm shims pass cli.js as argv[1], so the bridge needs the explicit subcommand.
  args: () => (process.platform === 'win32' ? ['server'] : []),
  // In 0.109.1, re-exec through Bun can leave session/new unanswered.
  env: { ZCODE_ACP_RUNTIME: 'node' },
  dialect: { permissionConfig: { category: 'mode', defaultId: 'mode' } },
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
