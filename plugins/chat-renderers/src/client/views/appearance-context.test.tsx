import { LIGHT_THEME_ID } from '@openatelier/sdk';
import { createMemoryConfig, createTestAppearance } from '@openatelier/testkit';
import { act, type ReactNode } from 'react';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../renderer-testing.tsx';
import { AppearanceProvider, useAppearance } from './appearance-context.tsx';

const TEST_ID = 'scheme';

function SchemeText(): ReactNode {
  return <span data-testid={TEST_ID}>{useAppearance().kind}</span>;
}

test('外观换了，用到外观的视图跟着重画：不靠别的东西碰巧让它重画', async () => {
  const config = createMemoryConfig();
  const { appearance } = createTestAppearance({ config });
  show(
    <AppearanceProvider service={appearance}>
      <SchemeText />
    </AppearanceProvider>,
  );
  await expect.element(page.getByTestId(TEST_ID)).toHaveTextContent('dark');

  act(() => config.write('appearance', { theme: LIGHT_THEME_ID }));
  await expect.element(page.getByTestId(TEST_ID)).toHaveTextContent('light');
});

test('视图外面没有包外观时直接报错，不画成默认的样子', () => {
  expect(() => show(<SchemeText />)).toThrow(/AppearanceProvider/u);
});
