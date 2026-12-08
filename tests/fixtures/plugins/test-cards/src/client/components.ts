import { defineCardType, defineComponent } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { counterModel } from './models/counter.ts';
import { brokenModel, faultyModel } from './models/faulty.ts';
import { KINDS, linksModel } from './models/links.ts';
import { noteModel } from './models/note.ts';
import { textPageModel, webPageModel } from './models/page.ts';
import { CounterView } from './views/counter-view.tsx';
import { FaultyView } from './views/faulty-view.tsx';
import { LinksView } from './views/links-view.tsx';
import { NoteView } from './views/note-view.tsx';
import { PageView } from './views/page-view.tsx';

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
    {
      id: 'increment',
      title: messages.ref('increment'),
      keys: ['+'],
      command: 'increment',
      input: {},
    },
    {
      id: 'decrement',
      title: messages.ref('decrement'),
      keys: ['-'],
      command: 'decrement',
      input: {},
    },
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

/**
 * 链接卡：会打开文本、网页，出厂都是「新增后固定」、在同一组 companion，进同一张卡；
 * 视频每次新增，但没有卡片能显示它，用来验「没有能显示它的卡片」。
 */
export const links = defineComponent({
  model: linksModel,
  views: { web: webView(LinksView) },
  tab: { title: () => messages.ref('links'), icon: () => 'link', isDirty: () => false },
  opens: {
    [KINDS.text]: { target: 'bound', group: 'companion' },
    [KINDS.web]: { target: 'bound', group: 'companion' },
    [KINDS.video]: { target: 'new' },
  },
});

const PAGE_TITLE_LENGTH = 24;

/** 文本页：接链接卡打开的文本，标题就是收到的标题。 */
export const textPage = defineComponent({
  model: textPageModel,
  views: { web: webView(PageView) },
  tab: {
    title: (state) => state.title.slice(0, PAGE_TITLE_LENGTH) || messages.ref('textPage'),
    icon: () => 'file-text',
    isDirty: () => false,
  },
  accepts: [KINDS.text],
});

/** 网页：接链接卡打开的网页。 */
export const webPage = defineComponent({
  model: webPageModel,
  views: { web: webView(PageView) },
  tab: {
    title: (state) => state.title.slice(0, PAGE_TITLE_LENGTH) || messages.ref('webPage'),
    icon: () => 'globe',
    isDirty: () => false,
  },
  accepts: [KINDS.web],
});

/** 卡片夹具包登记的卡片类型。 */
export const cardTypes = [
  defineCardType({
    id: 'alice.test-cards/note',
    title: messages.ref('note'),
    icon: 'sticky-note',
    color: 'yellow',
    defaultSize: { w: 8, h: 8 },
    component: note.id,
  }),
  defineCardType({
    id: 'alice.test-cards/counter',
    title: messages.ref('counter'),
    icon: 'calculator',
    color: 'blue',
    defaultSize: { w: 8, h: 8 },
    component: counter.id,
  }),
  defineCardType({
    id: 'alice.test-cards/faulty',
    title: messages.ref('faulty'),
    icon: 'bug',
    color: 'red',
    defaultSize: { w: 8, h: 8 },
    component: faulty.id,
  }),
  defineCardType({
    id: 'alice.test-cards/links',
    title: messages.ref('links'),
    icon: 'link',
    color: 'purple',
    defaultSize: { w: 6, h: 9 },
    component: links.id,
  }),
  defineCardType({
    id: 'alice.test-cards/text-page',
    title: messages.ref('textPage'),
    icon: 'file-text',
    color: 'teal',
    defaultSize: { w: 8, h: 7 },
    component: textPage.id,
  }),
  defineCardType({
    id: 'alice.test-cards/web-page',
    title: messages.ref('webPage'),
    icon: 'globe',
    color: 'green',
    defaultSize: { w: 9, h: 8 },
    component: webPage.id,
  }),
  defineCardType({
    id: 'alice.test-cards/broken',
    title: messages.ref('broken'),
    icon: 'triangle-alert',
    color: 'brown',
    defaultSize: { w: 8, h: 8 },
    component: broken.id,
  }),
];
