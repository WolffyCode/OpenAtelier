// 页面自己的代码 import 到的共享模块（需求 0237）：只给测试钩子用，端到端拿它跟运行时经 import map import 的比，看是不是同一份。
// 按 SharedModuleName 列全：共享模块表改了，这里不跟着改就过不了类型检查
import * as config from '@openatelier/config';
import * as protocol from '@openatelier/protocol';
import * as sdk from '@openatelier/sdk';
import type { SharedModuleName } from '@openatelier/sdk';
import * as ui from '@openatelier/ui';
import * as cordis from 'cordis';
import * as react from 'react';
import * as reactJsxDevRuntime from 'react/jsx-dev-runtime';
import * as reactJsxRuntime from 'react/jsx-runtime';
import * as reactDom from 'react-dom';
import * as reactDomClient from 'react-dom/client';
import * as zod from 'zod';

export const pageSharedModules: Readonly<Record<SharedModuleName, object>> = {
  react,
  'react/jsx-runtime': reactJsxRuntime,
  'react-dom': reactDom,
  'react-dom/client': reactDomClient,
  zod,
  cordis,
  '@openatelier/sdk': sdk,
  '@openatelier/ui': ui,
  '@openatelier/protocol': protocol,
  '@openatelier/config': config,
  'react/jsx-dev-runtime': reactJsxDevRuntime,
};
