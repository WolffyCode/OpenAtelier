import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MODEL_SECRETS_FILE, readModelSecrets, toEngineProviders } from './custom-providers.ts';

const glm = {
  cli: 'claude',
  label: 'GLM',
  description: '走别家的模型服务',
  enabled: true,
  env: { BASE_URL_VARIABLE: 'https://models.example.test' },
  models: [
    {
      id: 'glm-5',
      label: 'GLM 5',
      isDefault: true,
      thinkingOptions: [{ id: 'high', label: 'High', isDefault: true }],
    },
  ],
};
const enabledClis = ['claude', 'codex'];

describe('自己配的模型提供方翻成引擎的自定义提供方', () => {
  test('扩展它的 CLI，名字、说明、模型和强度原样；环境变量是配置里的加上密钥文件里的', () => {
    const { providers, skipped } = toEngineProviders({
      providers: { 'my-glm': glm },
      secrets: { 'my-glm': { TOKEN_VARIABLE: 'not-a-real-token' } },
      enabledClis,
    });
    expect(skipped).toEqual([]);
    expect(providers).toEqual({
      'my-glm': {
        extends: 'claude',
        label: 'GLM',
        description: '走别家的模型服务',
        enabled: true,
        env: {
          BASE_URL_VARIABLE: 'https://models.example.test',
          TOKEN_VARIABLE: 'not-a-real-token',
        },
        models: glm.models,
      },
    });
  });

  test('同名的环境变量以密钥文件里的为准；没写说明的不带这一项', () => {
    const { providers } = toEngineProviders({
      providers: { 'my-glm': { ...glm, description: undefined, env: { SAME: 'from-config' } } },
      secrets: { 'my-glm': { SAME: 'from-secrets' } },
      enabledClis,
    });
    expect(providers['my-glm']?.env).toEqual({ SAME: 'from-secrets' });
    expect(providers['my-glm']).not.toHaveProperty('description');
  });

  test('属于没开的 CLI、跟内置的提供方重名的跳过，说出原因', () => {
    const { providers, skipped } = toEngineProviders({
      providers: { 'on-pi': { ...glm, cli: 'pi' }, codex: { ...glm, cli: 'codex' } },
      secrets: {},
      enabledClis,
    });
    expect(providers).toEqual({});
    expect(skipped.map(({ id }) => id)).toEqual(['on-pi', 'codex']);
  });

  test('关着的不交给引擎，也不算跳过：是用户自己关的，不是配错了', () => {
    const { providers, skipped } = toEngineProviders({
      providers: { 'my-glm': { ...glm, enabled: false } },
      secrets: {},
      enabledClis,
    });
    expect(providers).toEqual({});
    expect(skipped).toEqual([]);
  });
});

describe('密钥文件', () => {
  let home = '';

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'oa-model-secrets-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  test('没有这个文件：没有密钥', async () => {
    await expect(readModelSecrets(home)).resolves.toEqual({ secrets: {}, problem: undefined });
  });

  test('按提供方读出各自的环境变量', async () => {
    await writeFile(
      join(home, MODEL_SECRETS_FILE),
      JSON.stringify({ providers: { 'my-glm': { env: { TOKEN_VARIABLE: 'x' } } } }),
    );
    await expect(readModelSecrets(home)).resolves.toEqual({
      secrets: { 'my-glm': { TOKEN_VARIABLE: 'x' } },
      problem: undefined,
    });
  });

  test('读不懂：当没有密钥，说出原因（不带文件内容）', async () => {
    await writeFile(join(home, MODEL_SECRETS_FILE), '{ "providers": "should-not-leak"');
    const { secrets, problem } = await readModelSecrets(home);
    expect(secrets).toEqual({});
    expect(problem).toBeDefined();
    expect(problem).not.toContain('should-not-leak');
  });

  test('只读不建：host 给的密钥目录还不在时，不替用户建出来', async () => {
    const secretsDirectory = join(home, 'secrets');
    await expect(readModelSecrets(secretsDirectory)).resolves.toEqual({
      secrets: {},
      problem: undefined,
    });
    await expect(stat(secretsDirectory)).rejects.toThrow('ENOENT');
    expect(MODEL_SECRETS_FILE).toBe('model-providers.json');
  });
});
