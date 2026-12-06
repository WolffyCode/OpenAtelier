import type { FilePicker, FilePickerService, PickOptions, PickResult } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';

/**
 * 文件选择 `ctx.filePicker` 的实现（需求 0035）：外壳的核心服务，文件选择器插件往里登记真正弹出选择器的实现。
 * 做成核心服务而不是让插件自己 `provide`：页签的模型挂在画布模型下面、不在插件的 fiber 下，拿插件提供的服务要声明
 * inject，而 cordis 的 inject 是必需的——插件没装时模型建不起来，插件一重载模型就跟着重建、状态丢掉。
 */
export class FilePickerRegistryService extends Service implements FilePickerService {
  private implementation: FilePicker | undefined;

  constructor(ctx: Context) {
    super(ctx, 'filePicker');
  }

  pick(options: PickOptions): Promise<PickResult | null> {
    const { implementation } = this;
    if (implementation === undefined) {
      return Promise.reject(new Error('没有装文件选择器插件，ctx.filePicker.pick 弹不出选择器'));
    }
    return implementation.pick(options);
  }

  register(implementation: FilePicker): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.implementation !== undefined) {
        throw new Error('文件选择器已经登记过一个实现了');
      }
      this.implementation = implementation;
      return () => {
        if (this.implementation === implementation) {
          this.implementation = undefined;
        }
      };
    }, 'ctx.filePicker.register');
  }
}
