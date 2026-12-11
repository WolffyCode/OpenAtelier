/** 密钥的引用：`secret:<插件 id>/<名字>`，可以存进配置；只有存它的那个插件换得回明文（需求 0238，设计第 5.7 节）。 */
export type SecretRef = string & { readonly __brand: 'SecretRef' };

/** 列出来的一个密钥：名字、引用、最后改的时间。不带明文。 */
export interface SecretListing {
  readonly name: string;
  readonly ref: SecretRef;
  readonly updatedAt: string;
}

/** 后台部分的 `ctx.secrets`：每个插件只看得到自己的；前端部分没有这一项。 */
export interface SecretsApi {
  /** 存或覆盖；`name` 是插件自己起的名字。 */
  put(name: string, value: string): Promise<SecretRef>;
  /** 换回明文；不是这个插件存的就拒。 */
  resolve(ref: SecretRef): Promise<string>;
  delete(name: string): Promise<void>;
  list(): Promise<readonly SecretListing[]>;
}
