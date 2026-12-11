import { expect, test } from 'vitest';
import { testReportOf } from './test-report.ts';

const VITEST = `
 ❯ src/slide.test.ts (38 tests | 1 failed) 1180ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  |browser (chromium)| src/slide.test.ts > 滑动 > 输入框不跳
AssertionError: expected 'translateY(3px)' to be 'translateY(0px)' // Object.is equality

- Expected
+ Received

- translateY(0px)
+ translateY(3px)

 ❯ src/slide.test.ts:14:34
    12|
 ❯ src/helper.ts:3:1

 Test Files  1 failed | 4 passed (5)
      Tests  1 failed | 36 passed | 1 skipped (38)
   Start at  10:54:00
   Duration  4.10s (transform 1ms)
`;

const JEST = `
  ● 加法 › 两个正数

    expect(received).toBe(expected) // Object.is equality

    Expected: 4
    Received: 5

      at Object.<anonymous> (src/add.test.js:7:21)

Test Suites: 1 failed, 1 passed, 2 total
Tests:       1 failed, 2 passed, 3 total
Time:        1.2 s
`;

const PYTEST = `
=================================== FAILURES ===================================
___________________________________ test_add ___________________________________

    def test_add():
>       assert add(1, 2) == 4
E       assert 3 == 4
E        +  where 3 = add(1, 2)

tests/test_add.py:5: AssertionError
=========================== short test summary info ============================
FAILED tests/test_add.py::test_add - assert 3 == 4
========================= 1 failed, 12 passed in 0.12s =========================
`;

const PLAYWRIGHT = `
Running 3 tests using 1 worker

  1) [chromium] › chat.spec.ts:3:1 › 发一条消息 ─────────────────────────

    Error: expect(locator).toHaveText(expected) failed

    Expected: "你好"
    Received: "再见"

        at tests/chat.spec.ts:9:30

  1 failed
    [chromium] › chat.spec.ts:3:1 › 发一条消息 ───────────────────────────
  1 flaky
    [chromium] › chat.spec.ts:20:1 › 别的 ────────────────────────────
  1 passed (4.1s)
`;

const GO = `
=== RUN   TestAdd
    add_test.go:9: got 3, want 4
--- FAIL: TestAdd (0.00s)
--- PASS: TestSub (0.00s)
FAIL
`;

test('vitest：总数、用时，没过的名字、位置、想要和实际', () => {
  expect(testReportOf(VITEST)).toEqual({
    passed: 36,
    failed: 1,
    skipped: 1,
    duration: '4.10s',
    failures: [
      {
        name: 'src/slide.test.ts > 滑动 > 输入框不跳',
        location: 'src/slide.test.ts:14',
        expected: 'translateY(0px)',
        received: 'translateY(3px)',
      },
    ],
  });
});

test('jest、pytest、Playwright 也认', () => {
  expect(testReportOf(JEST)).toEqual({
    passed: 2,
    failed: 1,
    skipped: 0,
    duration: '1.2 s',
    failures: [
      { name: '加法 › 两个正数', location: 'src/add.test.js:7', expected: '4', received: '5' },
    ],
  });
  expect(testReportOf(PYTEST)).toEqual({
    passed: 12,
    failed: 1,
    skipped: 0,
    duration: '0.12s',
    failures: [{ name: 'test_add', location: 'tests/test_add.py:5', expected: '4', received: '3' }],
  });
  expect(testReportOf(PLAYWRIGHT)).toEqual({
    passed: 2,
    failed: 1,
    skipped: 0,
    duration: '4.1s',
    failures: [
      {
        name: '[chromium] › chat.spec.ts:3:1 › 发一条消息',
        location: 'tests/chat.spec.ts:9',
        expected: '"你好"',
        received: '"再见"',
      },
    ],
  });
});

test('go test -v：数每一条；没写想要、实际就没有', () => {
  expect(testReportOf(GO)).toMatchObject({
    passed: 1,
    failed: 1,
    failures: [{ name: 'TestAdd', expected: null, received: null }],
  });
});

test('全过的没有失败清单；不是测试的输出认不出来', () => {
  expect(testReportOf('      Tests  887 passed (887)\n')).toMatchObject({
    passed: 887,
    failed: 0,
    failures: [],
  });
  expect(testReportOf('3 files changed, 2 insertions(+)\nTests are great\n1 passed')).toBeNull();
  expect(testReportOf('')).toBeNull();
});
