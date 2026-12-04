import { defineCardType, defineComponent } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { counterModel } from './models/counter.ts';
import { brokenModel, faultyModel } from './models/faulty.ts';
import { noteModel } from './models/note.ts';
import { CounterView } from './views/counter-view.tsx';
import { FaultyView } from './views/faulty-view.tsx';
import { NoteView } from './views/note-view.tsx';

const TITLE_LENGTH = 24;

function failWhen(isBroken: boolean, part: string): void {
  if (isBroken) {
    throw new Error(`出错卡：${part}故意出错`);
  }
}

/** 便签：标题是保存过的第一行；改了没保存时页签上有未保存标记。 */
export const note = defineComponent({
  model: noteModel,
  views: { web: webView(NoteView) },
  tab: {
    title: (state) => state.saved.split('\n')[0]?.slice(0, TITLE_LENGTH) || messages.ref('note'),
    icon: () => 'sticky-note',
    isDirty: (state) => state.draft !== state.saved,
  },
});

/** 计数器：标题栏右键菜单里有「清零」，卡片有焦点时按 + - 加减。 */
export const counter = defineComponent({
  model: counterModel,
  views: { web: webView(CounterView) },
  tab: { title: (state) => `${state.count}`, icon: () => 'calculator', isDirty: () => false },
  menus: [{ id: 'reset', title: messages.ref('reset'), command: 'reset', input: {} }],
  shortcuts: [
    { key: '+', command: 'increment', input: {} },
    { key: '-', command: 'decrement', input: {} },
  ],
});

/** 出错卡：哪部分弄坏了，那部分的回调就抛错。 */
export const faulty = defineComponent({
  model: faultyModel,
  views: { web: webView(FaultyView) },
  tab: {
    title: (state) => {
      failWhen(state.brokenParts.includes('title'), '标题');
      return messages.ref('faulty');
    },
    icon: (state) => {
      failWhen(state.brokenParts.includes('icon'), '图标');
      return 'bug';
    },
    isDirty: (state) => {
      failWhen(state.brokenParts.includes('dirty'), '未保存标记');
      return false;
    },
  },
});

/** 建不起来的卡。 */
export const broken = defineComponent({
  model: brokenModel,
  views: { web: webView(FaultyView) },
  tab: { title: () => messages.ref('broken'), icon: () => 'triangle-alert', isDirty: () => false },
});

/** 示例卡片包登记的卡片类型。 */
export const cardTypes = [
  defineCardType({
    id: 'openatelier.demo/note',
    title: messages.ref('note'),
    icon: 'sticky-note',
    color: 'yellow',
    defaultSize: { w: 8, h: 8 },
    component: note.id,
  }),
  defineCardType({
    id: 'openatelier.demo/counter',
    title: messages.ref('counter'),
    icon: 'calculator',
    color: 'blue',
    defaultSize: { w: 8, h: 8 },
    component: counter.id,
  }),
  defineCardType({
    id: 'openatelier.demo/faulty',
    title: messages.ref('faulty'),
    icon: 'bug',
    color: 'red',
    defaultSize: { w: 8, h: 8 },
    component: faulty.id,
  }),
  defineCardType({
    id: 'openatelier.demo/broken',
    title: messages.ref('broken'),
    icon: 'triangle-alert',
    color: 'brown',
    defaultSize: { w: 8, h: 8 },
    component: broken.id,
  }),
];
