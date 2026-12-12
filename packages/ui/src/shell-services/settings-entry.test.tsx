// 读设置入口的钩子（0264 审核 S1，需求 0283）：提供方不在时给默认值、不抛；提供方来了、走了跟着变
import type { ServiceStatus } from '@openatelier/protocol';
import type { PageFacade, SettingsEntryApi, SettingsEntryBadge } from '@openatelier/sdk';
import { act, type ReactNode } from 'react';
import { expect, test } from 'vitest';
import { renderForTest } from '../render-testing.tsx';
import { useIsSettingsOpen, useSettingsEntryBadge } from './settings-entry.ts';

const ONLINE: ServiceStatus = { state: 'online' };
const MISSING: ServiceStatus = { state: 'missing', reason: '设置插件还没起来' };

/** 一个能换提供方的门面：提供方不在时调接口的方法就抛，跟真的门面一样。 */
function switchableEntry() {
  let status = MISSING;
  let isOpen = false;
  let badge: SettingsEntryBadge = null;
  const statusListeners = new Set<(status: ServiceStatus) => void>();
  const listeners = new Set<() => void>();
  const unlessOnline = <Result,>(read: () => Result): Result => {
    if (status.state !== 'online') {
      throw new Error('UNAVAILABLE：设置入口没人提供');
    }
    return read();
  };
  const subscribe = (listener: () => void): (() => void) =>
    unlessOnline(() => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    });
  const entry: PageFacade<SettingsEntryApi> = {
    isOpen: () => unlessOnline(() => isOpen),
    subscribe,
    toggle: () => undefined,
    close: () => undefined,
    badge: () => unlessOnline(() => badge),
    subscribeBadge: subscribe,
    openPlugins: () => Promise.resolve(),
    openPluginDetail: () => Promise.resolve(),
    installPlugin: () => Promise.resolve(),
    reportAnchor: () => undefined,
    status: () => status,
    onStatus: (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
  };
  const notify = (): void => {
    act(() => listeners.forEach((listener) => listener()));
  };
  return {
    entry,
    setStatus: (next: ServiceStatus) => {
      status = next;
      act(() => statusListeners.forEach((listener) => listener(next)));
    },
    open: () => {
      isOpen = true;
      badge = 'alert';
      notify();
    },
  };
}

function Probe(props: { readonly entry: PageFacade<SettingsEntryApi> }): ReactNode {
  const isOpen = useIsSettingsOpen(props.entry);
  const badge = useSettingsEntryBadge(props.entry);
  return <div data-probe data-open={String(isOpen)} data-badge={String(badge)} />;
}

function probe(): { open: string | null; badge: string | null } {
  const element = document.querySelector('[data-probe]');
  return {
    open: element?.getAttribute('data-open') ?? null,
    badge: element?.getAttribute('data-badge') ?? null,
  };
}

test('提供方不在：当没开、没有角标，不抛；来了跟着读，开了就变；又走了回到默认值', () => {
  const switchable = switchableEntry();
  renderForTest(<Probe entry={switchable.entry} />);
  expect(probe()).toEqual({ open: 'false', badge: 'null' });
  switchable.setStatus(ONLINE);
  switchable.open();
  expect(probe()).toEqual({ open: 'true', badge: 'alert' });
  switchable.setStatus(MISSING);
  expect(probe()).toEqual({ open: 'false', badge: 'null' });
});
