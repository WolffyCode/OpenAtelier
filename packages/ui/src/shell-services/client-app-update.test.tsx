// 读软件更新门面的钩子（需求 0288）：侧边栏齿轮上的小点、设置都照它读，门面推了新的样子就重画
import { APP_UPDATE_NOT_CONNECTED, type AppUpdateApi, type AppUpdateView } from '@openatelier/sdk';
import { act, type ReactNode } from 'react';
import { expect, test } from 'vitest';
import { renderForTest } from '../render-testing.tsx';
import { useAppUpdateView } from './client-app-update.ts';

const AVAILABLE: AppUpdateView = {
  ...APP_UPDATE_NOT_CONNECTED,
  state: { phase: 'available', current: '0.3.0-beta' },
  signal: 'info',
};

function fakeAppUpdate() {
  let view = APP_UPDATE_NOT_CONNECTED;
  const listeners = new Set<() => void>();
  const appUpdate: Pick<AppUpdateApi, 'view' | 'subscribe'> = {
    view: () => view,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    appUpdate,
    listeners,
    push: (next: AppUpdateView) => {
      view = next;
      act(() => listeners.forEach((listener) => listener()));
    },
  };
}

function Probe(props: { readonly appUpdate: Pick<AppUpdateApi, 'view' | 'subscribe'> }): ReactNode {
  const { signal, state } = useAppUpdateView(props.appUpdate);
  return <div data-probe data-signal={signal} data-phase={state?.phase ?? 'none'} />;
}

function probe(): { signal: string | null; phase: string | null } {
  const element = document.querySelector('[data-probe]');
  return {
    signal: element?.getAttribute('data-signal') ?? null,
    phase: element?.getAttribute('data-phase') ?? null,
  };
}

test('先读此刻的样子、订上门面，门面推了新的就重画', () => {
  const fake = fakeAppUpdate();
  renderForTest(<Probe appUpdate={fake.appUpdate} />);
  expect(probe()).toEqual({ signal: 'none', phase: 'none' });
  expect(fake.listeners.size).toBe(1);

  fake.push(AVAILABLE);
  expect(probe()).toEqual({ signal: 'info', phase: 'available' });
});
