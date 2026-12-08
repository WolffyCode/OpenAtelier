import type { FilePicker, PickOptions, PickResult } from '@openatelier/sdk';

/** {@link createRecordingFilePicker} 的结果：假的文件选择器，和每次弹出时给的选项。 */
export interface RecordingFilePicker {
  readonly filePicker: FilePicker;
  readonly picks: readonly PickOptions[];
}

/** 不弹任何东西的文件选择器：记下每次弹出时给的选项，交回测试定好的结果（`null` 是用户取消）。交给 `createTestModel`。 */
export function createRecordingFilePicker(result: PickResult | null): RecordingFilePicker {
  const picks: PickOptions[] = [];
  const filePicker: FilePicker = {
    pick: (options) => {
      picks.push(options);
      return Promise.resolve(result);
    },
  };
  return { filePicker, picks };
}
