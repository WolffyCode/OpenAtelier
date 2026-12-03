/**
 * OpenAtelier 自己的 lint 规则，oxlint 经 jsPlugins 加载，规则名前缀是 `openatelier/`。
 * 每条规则对应 docs/code-style.md 里的一条规范；只查语法上能确定的情况，查不准的留给 PR 自查清单。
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

const plugin = {
  meta: { name: 'openatelier' },
  rules: {
    'boolean-naming': booleanNaming,
    'catch-must-handle': catchMustHandle,
    'no-unknown-cast': noUnknownCast,
    'require-export-jsdoc': requireExportJsdoc,
  },
};

export default plugin;
