/**
 * OpenAtelier 自己的 lint 规则，oxlint 经 jsPlugins 加载，规则名前缀是 `openatelier/`。
 * 每条规则对应 docs/code-style.md 或 docs/testing.md 里的一条规范；只查语法上能确定的情况，查不准的留给 PR 自查清单。
 */
import type { RuleTester } from 'oxlint/plugins-dev';

type Rule = Parameters<RuleTester['run']>[1];

interface AstNode {
  readonly type: string;
  range: [number, number];
}

type DescendScope = 'current-function' | 'all';

const FUNCTION_NODE_TYPES: ReadonlySet<string> = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
]);
const COMPARISON_OPERATORS: ReadonlySet<string> = new Set([
  '===',
  '!==',
  '==',
  '!=',
  '<',
  '>',
  '<=',
  '>=',
  'instanceof',
  'in',
]);
const BOOLEAN_NAME_PATTERN = /^(is|has|can|should)[A-Z0-9]|^(IS|HAS|CAN|SHOULD)_/;
const IGNORED_NAME_PREFIX = '_';

function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'range' in value
  );
}

function childNodesOf(node: AstNode): AstNode[] {
  const children: AstNode[] = [];
  const entries: [string, unknown][] = Object.entries(node);
  for (const [key, value] of entries) {
    // parent 指回上层，跟着走会绕圈
    if (key === 'parent') {
      continue;
    }
    const candidates: unknown[] = Array.isArray(value) ? value : [value];
    children.push(...candidates.filter(isAstNode));
  }
  return children;
}

function hasDescendant(
  root: AstNode,
  matches: (node: AstNode) => boolean,
  scope: DescendScope,
): boolean {
  const pending = childNodesOf(root);
  let node = pending.pop();
  while (node !== undefined) {
    if (matches(node)) {
      return true;
    }
    const isSkippedFunction = scope === 'current-function' && FUNCTION_NODE_TYPES.has(node.type);
    if (!isSkippedFunction) {
      pending.push(...childNodesOf(node));
    }
    node = pending.pop();
  }
  return false;
}

function isIdentifierNamed(node: AstNode, name: string): boolean {
  return node.type === 'Identifier' && 'name' in node && node.name === name;
}

function isBooleanAnnotation(annotation: unknown): boolean {
  if (!isAstNode(annotation) || !('typeAnnotation' in annotation)) {
    return false;
  }
  const annotatedType = annotation.typeAnnotation;
  return isAstNode(annotatedType) && annotatedType.type === 'TSBooleanKeyword';
}

const BOOLEAN_EXPRESSION_CHECKS: Readonly<Record<string, (expression: AstNode) => boolean>> = {
  Literal: (expression) => 'value' in expression && typeof expression.value === 'boolean',
  UnaryExpression: (expression) => 'operator' in expression && expression.operator === '!',
  BinaryExpression: (expression) =>
    'operator' in expression &&
    typeof expression.operator === 'string' &&
    COMPARISON_OPERATORS.has(expression.operator),
  CallExpression: (expression) =>
    'callee' in expression &&
    isAstNode(expression.callee) &&
    isIdentifierNamed(expression.callee, 'Boolean'),
};

function isBooleanExpression(expression: unknown): boolean {
  if (!isAstNode(expression)) {
    return false;
  }
  const check = BOOLEAN_EXPRESSION_CHECKS[expression.type];
  return check !== undefined && check(expression);
}

function isBooleanNameAllowed(name: string): boolean {
  return name.startsWith(IGNORED_NAME_PREFIX) || BOOLEAN_NAME_PATTERN.test(name);
}

const BOOLEAN_NAMING_MESSAGE =
  '布尔值的名字要以 is、has、can、should 开头（常量用 IS_、HAS_、CAN_、SHOULD_），读名字就知道是真假';

const booleanNaming: Rule = {
  create(context) {
    function reportIfMisnamed(node: AstNode, name: string): void {
      if (!isBooleanNameAllowed(name)) {
        context.report({ node, message: `${BOOLEAN_NAMING_MESSAGE}：${name}` });
      }
    }
    function checkParams(params: readonly AstNode[]): void {
      for (const param of params) {
        const isBooleanParam =
          param.type === 'Identifier' &&
          'typeAnnotation' in param &&
          isBooleanAnnotation(param.typeAnnotation);
        if (isBooleanParam && 'name' in param && typeof param.name === 'string') {
          reportIfMisnamed(param, param.name);
        }
      }
    }
    return {
      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier') {
          return;
        }
        const isBoolean =
          isBooleanAnnotation(node.id.typeAnnotation) || isBooleanExpression(node.init);
        if (isBoolean) {
          reportIfMisnamed(node.id, node.id.name);
        }
      },
      FunctionDeclaration: (node) => checkParams(node.params),
      FunctionExpression: (node) => checkParams(node.params),
      ArrowFunctionExpression: (node) => checkParams(node.params),
      PropertyDefinition(node) {
        if (node.key.type !== 'Identifier') {
          return;
        }
        const isBoolean =
          isBooleanAnnotation(node.typeAnnotation) || isBooleanExpression(node.value);
        if (isBoolean) {
          reportIfMisnamed(node.key, node.key.name);
        }
      },
      TSPropertySignature(node) {
        if (node.key.type !== 'Identifier') {
          return;
        }
        if (isBooleanAnnotation(node.typeAnnotation)) {
          reportIfMisnamed(node.key, node.key.name);
        }
      },
    };
  },
};

const catchMustHandle: Rule = {
  create(context) {
    return {
      CatchClause(node) {
        const isRethrown = hasDescendant(
          node.body,
          (child) => child.type === 'ThrowStatement',
          'current-function',
        );
        const param = node.param;
        // 解构出来的字段本身就是在用这个错误
        const isErrorUsed =
          param !== null &&
          (param.type !== 'Identifier' ||
            hasDescendant(node.body, (child) => isIdentifierNamed(child, param.name), 'all'));
        const hasExplanation = context.sourceCode.getCommentsInside(node.body).length > 0;
        if (isRethrown || isErrorUsed || hasExplanation) {
          return;
        }
        context.report({
          node,
          message:
            'catch 里要么往上抛，要么用到捕获的错误（记日志、转成返回值），要么写注释说明为什么可以忽略',
        });
      },
    };
  },
};

const NO_UNKNOWN_CAST_MESSAGE =
  '不要断言成 unknown 再转成别的类型；用带类型的值，或者在边界上做校验';

const noUnknownCast: Rule = {
  create(context) {
    return {
      TSAsExpression(node) {
        if (node.typeAnnotation.type === 'TSUnknownKeyword') {
          context.report({ node, message: NO_UNKNOWN_CAST_MESSAGE });
        }
      },
      TSTypeAssertion(node) {
        if (node.typeAnnotation.type === 'TSUnknownKeyword') {
          context.report({ node, message: NO_UNKNOWN_CAST_MESSAGE });
        }
      },
    };
  },
};

const REQUIRE_EXPORT_JSDOC_MESSAGE = '公开包的导出要写 JSDoc（/** … */），说明契约里不显然的部分';

const requireExportJsdoc: Rule = {
  create(context) {
    function hasJsdocBefore(
      node: Parameters<typeof context.sourceCode.getCommentsBefore>[0],
    ): boolean {
      const comments = context.sourceCode.getCommentsBefore(node);
      const lastComment = comments.at(-1);
      return lastComment?.type === 'Block' && lastComment.value.startsWith('*');
    }
    return {
      ExportNamedDeclaration(node) {
        // 只转导出的列表，文档写在原声明上
        if (node.declaration === null) {
          return;
        }
        if (!hasJsdocBefore(node)) {
          context.report({ node, message: REQUIRE_EXPORT_JSDOC_MESSAGE });
        }
      },
      ExportDefaultDeclaration(node) {
        if (!hasJsdocBefore(node)) {
          context.report({ node, message: REQUIRE_EXPORT_JSDOC_MESSAGE });
        }
      },
    };
  },
};

// Playwright 这些操作会先把元素滚进视野；元素没停稳、被挡住时还会重试，从第 2 次起依次按 end、center、start
// 对齐调 scrollIntoView，把画布视口滚走。按坐标操作的 mouse、touchscreen 不滚，不在此列
const AUTO_SCROLLING_ACTIONS: ReadonlySet<string> = new Set([
  'click',
  'dblclick',
  'hover',
  'tap',
  'check',
  'uncheck',
  'setChecked',
  'dragTo',
  'dragAndDrop',
]);
// 这些操作没有不滚动的选项：它们先调不带 preventScroll 的 focus()，元素没整个露在视口里时浏览器会把画布滚过去。
// 端到端里改用 WorkbenchPage 的 fillWithoutScrolling、focusWithoutScrolling。type、clear 跟别的 API 撞名，不收
const FOCUSING_ACTIONS: ReadonlySet<string> = new Set([
  'fill',
  'press',
  'pressSequentially',
  'focus',
  'selectText',
  'selectOption',
  'scrollIntoViewIfNeeded',
]);
// 按坐标点的 mouse、touchscreen 和直接发按键的 keyboard 都不碰元素，不会滚
const RAW_INPUTS: ReadonlySet<string> = new Set(['mouse', 'touchscreen', 'keyboard']);
const NO_SCROLL_OPTIONS_NAME = 'WITHOUT_SCROLLING';
const SCROLL_OPTION_KEY = 'scroll';
const NO_SCROLL_VALUE = 'none';
const PREVENT_SCROLL_KEY = 'preventScroll';
const STEAL_FOCUS_KEY = 'steal';

function propertyNameOf(node: unknown): string | undefined {
  if (!isAstNode(node)) {
    return undefined;
  }
  if (node.type === 'Identifier' && 'name' in node && typeof node.name === 'string') {
    return node.name;
  }
  if (node.type === 'Literal' && 'value' in node && typeof node.value === 'string') {
    return node.value;
  }
  return undefined;
}

function isTrueLiteral(node: unknown): boolean {
  return isAstNode(node) && node.type === 'Literal' && 'value' in node && node.value === true;
}

// 选项对象里哪个键写成什么就算关掉了滚动：scroll: 'none'、DOM 的 focus({ preventScroll: true })；
// Electron 的 app.focus({ steal: true }) 激活的是整个应用，跟页面元素无关，也算
const NO_SCROLL_OPTION_CHECKS: Readonly<Record<string, (value: unknown) => boolean>> = {
  [SCROLL_OPTION_KEY]: (value) => propertyNameOf(value) === NO_SCROLL_VALUE,
  [PREVENT_SCROLL_KEY]: isTrueLiteral,
  [STEAL_FOCUS_KEY]: isTrueLiteral,
};

// 一个选项对象里关掉了滚动：展开了 WITHOUT_SCROLLING，或者写了上面那几个键
function isNoScrollEntry(entry: AstNode): boolean {
  if (entry.type === 'SpreadElement') {
    return 'argument' in entry && isAstNode(entry.argument) && isNoScrollArgument(entry.argument);
  }
  if (!('key' in entry) || !('value' in entry)) {
    return false;
  }
  const check = NO_SCROLL_OPTION_CHECKS[propertyNameOf(entry.key) ?? ''];
  return check !== undefined && check(entry.value);
}

function isNoScrollArgument(argument: AstNode): boolean {
  if (isIdentifierNamed(argument, NO_SCROLL_OPTIONS_NAME)) {
    return true;
  }
  if (argument.type !== 'ObjectExpression' || !('properties' in argument)) {
    return false;
  }
  const entries: unknown[] = Array.isArray(argument.properties) ? argument.properties : [];
  return entries.some((entry) => isAstNode(entry) && isNoScrollEntry(entry));
}

// `page.mouse.click(x, y)`、`mouse.click(x, y)`、`page.keyboard.press(key)` 这类不碰元素的操作
function isRawInput(target: unknown): boolean {
  if (!isAstNode(target)) {
    return false;
  }
  if (target.type === 'MemberExpression' && 'property' in target) {
    return RAW_INPUTS.has(propertyNameOf(target.property) ?? '');
  }
  return RAW_INPUTS.has(propertyNameOf(target) ?? '');
}

const AUTO_SCROLL_MESSAGE =
  "端到端里的点、悬停、拖要带上 WITHOUT_SCROLLING（或 scroll: 'none'）：不带的话元素没停稳时 Playwright 会自己滚画布，见 docs/testing.md「测试纪律」";
const FOCUS_SCROLL_MESSAGE =
  '端到端里不直接调 fill、press、focus 这类会聚焦的操作：它们聚焦时会把没整个露出来的元素滚进视野。用 WorkbenchPage 的 fillWithoutScrolling、focusWithoutScrolling，按键用 page.keyboard，见 docs/testing.md「测试纪律」';

function scrollMessageFor(action: string): string | undefined {
  if (AUTO_SCROLLING_ACTIONS.has(action)) {
    return AUTO_SCROLL_MESSAGE;
  }
  if (FOCUSING_ACTIONS.has(action)) {
    return FOCUS_SCROLL_MESSAGE;
  }
  return undefined;
}

const e2eNoAutoScroll: Rule = {
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== 'MemberExpression' || callee.computed) {
          return;
        }
        const message = scrollMessageFor(propertyNameOf(callee.property) ?? '');
        if (message === undefined || isRawInput(callee.object)) {
          return;
        }
        const isScrollTurnedOff = node.arguments.some(
          (argument) => isAstNode(argument) && isNoScrollArgument(argument),
        );
        if (!isScrollTurnedOff) {
          context.report({ node, message });
        }
      },
    };
  },
};

const PAGE_NAME = 'page';
const RAW_MOUSE_NAME = 'mouse';
const SYNCED_POINTER_MESSAGE =
  '端到端里按坐标操作鼠标用 WorkbenchPage 的 mouse，不直接用 page.mouse：它每发一个事件都等页面收到了再发下一个，见 docs/testing.md「测试纪律」';

// `page`、`this.page`、`workbench.page` 这类名字叫 page 的对象：Playwright 的页面
function isPageObject(node: unknown): boolean {
  if (!isAstNode(node)) {
    return false;
  }
  if (node.type === 'MemberExpression' && 'property' in node) {
    return propertyNameOf(node.property) === PAGE_NAME;
  }
  return propertyNameOf(node) === PAGE_NAME;
}

const e2eSyncedPointer: Rule = {
  create(context) {
    return {
      MemberExpression(node) {
        const isRawMouse =
          !node.computed &&
          propertyNameOf(node.property) === RAW_MOUSE_NAME &&
          isPageObject(node.object);
        if (isRawMouse) {
          context.report({ node, message: SYNCED_POINTER_MESSAGE });
        }
      },
    };
  },
};

const plugin = {
  meta: { name: 'openatelier' },
  rules: {
    'boolean-naming': booleanNaming,
    'catch-must-handle': catchMustHandle,
    'e2e-no-auto-scroll': e2eNoAutoScroll,
    'e2e-synced-pointer': e2eSyncedPointer,
    'no-unknown-cast': noUnknownCast,
    'require-export-jsdoc': requireExportJsdoc,
  },
};

export default plugin;
