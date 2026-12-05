/**
 * 跑真实引擎和 CLI 的测试（引擎契约测试、对话主链路验收）用的临时环境：临时的 HOME、OPENATELIER_HOME、claude 和 codex 的配置目录、一个测试项目，加一个
 * 假模型接口。基础环境从零拼出来，不从测试进程继承：用户正式的引擎数据目录、~/.claude、~/.codex 一个都
 * 碰不到，连 stat 都不会。
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startFakeModelServer, type FakeModelServer } from './fake-model-server.ts';

/** 一套跑完就删的临时环境。 */
export interface IsolatedEnvironment {
  readonly root: string;
  readonly home: string;
  readonly openatelierHome: string;
  readonly claudeConfigDirectory: string;
  readonly codexHome: string;
  readonly projectDirectory: string;
  readonly fakeModel: FakeModelServer;
  /** 交给运行时的基础环境。 */
  readonly baseEnvironment: Readonly<Record<string, string>>;
  dispose(): Promise<void>;
}

/** 写进各级 CLI 配置的标记：出现在发给模型的请求里，说明 CLI 读到了自己的配置。 */
export const CONFIG_MARKERS = {
  userClaudeMd: 'OAMARK_USER_CLAUDE_MD',
  projectClaudeMd: 'OAMARK_PROJECT_CLAUDE_MD',
  projectAgentsMd: 'OAMARK_PROJECT_AGENTS_MD',
} as const;

// codex 按 env_key 指的变量拿密钥；不能以 OPENATELIER_ 开头，运行时会把那些删掉
const FAKE_KEY_VARIABLE = 'FAKE_MODEL_API_KEY';
const FAKE_KEY = 'fake-key-for-tests';
const CLI_PROGRAMS: readonly string[] = ['node', 'claude', 'codex', 'git'];
const SYSTEM_PATH: readonly string[] = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];

function directoryOfProgram(program: string): string {
  const path = execFileSync('which', [program], { encoding: 'utf8' }).trim();
  return dirname(path);
}

function codexConfig(fakeModelUrl: string): string {
  return [
    'model = "fake-model"',
    'model_provider = "fake"',
    '[model_providers.fake]',
    'name = "fake"',
    `base_url = "${fakeModelUrl}/v1"`,
    'wire_api = "responses"',
    `env_key = "${FAKE_KEY_VARIABLE}"`,
    '',
  ].join('\n');
}

async function writeFiles(files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

// 临时 HOME 里放上用户全局位置的样子：引擎要是往这些地方写东西，前后快照就对不上
async function seedFiles(
  environment: Omit<IsolatedEnvironment, 'dispose' | 'baseEnvironment'>,
): Promise<void> {
  const skill = '---\nname: user-skill\ndescription: a user level skill\n---\nbody\n';
  const { home, claudeConfigDirectory, codexHome, projectDirectory } = environment;
  await writeFiles({
    [join(home, '.claude/settings.json')]: '{"env":{}}\n',
    [join(home, '.claude/skills/user-skill/SKILL.md')]: skill,
    [join(home, '.agents/skills/user-skill/SKILL.md')]: skill,
    [join(home, '.gemini/config/skills/user-skill/SKILL.md')]: skill,
    [join(home, '.codex/skills/user-skill/SKILL.md')]: skill,
    [join(home, '.codex/hooks.json')]: '{"hooks":{}}\n',
    [join(home, '.codex/config.toml')]: 'model = "untouched"\n',
    [join(claudeConfigDirectory, 'CLAUDE.md')]: `User rule: ${CONFIG_MARKERS.userClaudeMd}\n`,
    [join(claudeConfigDirectory, 'settings.json')]: '{"env":{}}\n',
    [join(claudeConfigDirectory, 'skills/user-skill/SKILL.md')]: skill,
    [join(codexHome, 'config.toml')]: codexConfig(environment.fakeModel.url),
    [join(codexHome, 'hooks.json')]: '{"hooks":{}}\n',
    [join(projectDirectory, 'CLAUDE.md')]: `Project rule: ${CONFIG_MARKERS.projectClaudeMd}\n`,
    [join(projectDirectory, 'AGENTS.md')]: `Project rule: ${CONFIG_MARKERS.projectAgentsMd}\n`,
    [join(projectDirectory, 'sub/README.md')]: 'a subdirectory\n',
  });
}

function buildBaseEnvironment(
  environment: Omit<IsolatedEnvironment, 'dispose' | 'baseEnvironment'>,
  inherited: Readonly<Record<string, string>>,
): Record<string, string> {
  const path = [...new Set([...CLI_PROGRAMS.map(directoryOfProgram), ...SYSTEM_PATH])].join(':');
  const user = process.env.USER ?? '';
  return {
    ...inherited,
    HOME: environment.home,
    USER: user,
    LOGNAME: user,
    SHELL: '/bin/zsh',
    TMPDIR: tmpdir(),
    LANG: 'en_US.UTF-8',
    PATH: path,
    CLAUDE_CONFIG_DIR: environment.claudeConfigDirectory,
    ANTHROPIC_BASE_URL: environment.fakeModel.url,
    ANTHROPIC_API_KEY: FAKE_KEY,
    DISABLE_TELEMETRY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CODEX_HOME: environment.codexHome,
    [FAKE_KEY_VARIABLE]: FAKE_KEY,
  };
}

/**
 * 建一套临时环境。inherited 里的变量原样放进基础环境，用来模拟「从别的引擎的终端里起 host」
 * 时继承来的变量。
 */
export async function createIsolatedEnvironment(
  inherited: Readonly<Record<string, string>> = {},
): Promise<IsolatedEnvironment> {
  // 目录名取短：macOS 的临时目录本身就有 49 字节，socket 路径超过 103 字节引擎就只能退回端口
  const root = await mkdtemp(join(tmpdir(), 'oa-ec-'));
  const fakeModel = await startFakeModelServer();
  const directories = {
    root,
    home: join(root, 'home'),
    openatelierHome: join(root, 'oa'),
    claudeConfigDirectory: join(root, 'claude'),
    codexHome: join(root, 'codex'),
    projectDirectory: join(root, 'proj'),
    fakeModel,
  };
  await seedFiles(directories);
  return {
    ...directories,
    baseEnvironment: buildBaseEnvironment(directories, inherited),
    dispose: async () => {
      await fakeModel.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
