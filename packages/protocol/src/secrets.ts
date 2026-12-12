import { z } from 'zod';
import { isPluginId, type PluginId } from './ids.ts';

const SECRET_REF_PREFIX = 'secret:';
const REF_SEPARATOR = '/';

/**
 * 密钥的名字：插件自己起，小写字母或数字开头，最长 64 个字符（需求 0238「设计」第 7 条冻结）。不含 `/`，所以引用
 * 按第一个 `/` 就能拆开。
 */
export const secretNameSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);

/** 拆开的引用：哪个插件存的、叫什么。 */
export interface SecretRefParts {
  readonly pluginId: PluginId;
  readonly name: string;
}

/**
 * 密钥的引用 `secret:<插件 id>/<名字>`，可以存进配置；只有存它的那个插件换得回明文（需求 0238，设计第 5.7 节）。
 * 只核写法拆得开（{@link parseSecretRef}），不核是谁存的。
 */
export const secretRefSchema = z
  .string()
  .refine((text) => parseSecretRef(text) !== undefined, '要写成 secret:<插件 id>/<名字>')
  .brand<'SecretRef'>();

/** 密钥的引用，见 {@link secretRefSchema}。 */
export type SecretRef = z.output<typeof secretRefSchema>;

/**
 * 拼密钥的引用 `secret:<插件 id>/<名字>`（需求 0248）。报错不带传进来的值：把值当名字传进来时，明文会跟着错误进日志。
 * @throws 插件 id 或名字不合规时
 */
export function secretRefOf(pluginId: PluginId, name: string): SecretRef {
  if (!isPluginId(pluginId) || !secretNameSchema.safeParse(name).success) {
    throw new Error('拼不出密钥引用：插件 id 或名字不合规，要写成 secret:<插件 id>/<名字>');
  }
  return secretRefSchema.parse(`${SECRET_REF_PREFIX}${pluginId}${REF_SEPARATOR}${name}`);
}

/** 拆密钥的引用：去掉 `secret:` 以后按第一个 `/` 拆，前半核插件 id、后半核名字；拆不开或不合规回 `undefined`。 */
export function parseSecretRef(ref: string): SecretRefParts | undefined {
  if (!ref.startsWith(SECRET_REF_PREFIX)) {
    return undefined;
  }
  const body = ref.slice(SECRET_REF_PREFIX.length);
  const separatorAt = body.indexOf(REF_SEPARATOR);
  if (separatorAt === -1) {
    return undefined;
  }
  const pluginId = body.slice(0, separatorAt);
  const name = body.slice(separatorAt + 1);
  const isValid = isPluginId(pluginId) && secretNameSchema.safeParse(name).success;
  return isValid ? { pluginId, name } : undefined;
}
