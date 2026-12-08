import { defineModel, z, type Context } from '@openatelier/sdk';

/** 便签的状态：正在写的和已保存的。两者不一样就是有未保存的改动。 */
interface NoteState {
  readonly draft: string;
  readonly saved: string;
}

const notePersisted = z.object({ draft: z.string(), saved: z.string() });

/** 便签模型：写字、保存。正在写的和已保存的都存下来，刷新、重启后照旧。 */
export const noteModel = defineModel({
  type: 'alice.test-cards/note',
  params: z.object({}),
  persisted: notePersisted,
  persistedVersion: 1,
  commands: {
    write: {
      input: z.object({ text: z.string() }),
      output: z.void(),
      describe: '把便签正在写的内容换成 text',
      visibility: 'internal',
      risk: 'safe',
    },
    save: {
      input: z.object({}),
      output: z.void(),
      describe: '保存便签正在写的内容',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>, persisted: NoteState | undefined) {
    const state: NoteState = persisted ?? { draft: '', saved: '' };
    return {
      state,
      snapshot: ({ draft, saved }) => ({ draft, saved }),
      commands: {
        write: ({ text }, { getState, setState }) => setState({ ...getState(), draft: text }),
        save: (_input, { getState, setState }) =>
          setState({ ...getState(), saved: getState().draft }),
      },
    };
  },
});
