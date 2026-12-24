/**
 * One Dark Pro Flat, the code theme used unless another is picked: every rule of the theme's `OneDark-Pro-flat.json`, in
 * its order. Its colors are the `--dsw-code-*` variables of ui-theme's `code.css`, so it follows the palette; the other
 * themes (`highlight.ts`) bring colors of their own.
 *
 * Copyright (c) 2013-2022 Binaryify, MIT License (packages/oa/LICENSE-one-dark-pro-MIT.txt).
 */
import type { ThemeRegistrationRaw } from 'shiki/core'
import type { CodeThemeId } from '@deepseek-ai/dsh-util-code-language'

/** The colors One Dark Pro Flat draws code in, by hue; `invalid`, `dim`, `error` and `embedded` serve a few rules each. */
type CodeColor = 'foreground' | 'purple' | 'blue' | 'green' | 'comment' | 'orange' | 'red' | 'yellow' | 'cyan'
  | 'invalid' | 'dim' | 'error' | 'embedded'

function color(name: CodeColor): string {
  return `var(--dsw-code-${name})`
}

/** The theme's name in the highlighter; also the class shiki puts on its `pre`. */
export const CODE_THEME_NAME = 'one-dark-pro-flat' satisfies CodeThemeId

/** One scope rule of the theme. */
interface CodeThemeRule {
  readonly scope: string[]
  readonly settings: { readonly foreground?: string; readonly fontStyle?: string }
}

const RULES: CodeThemeRule[] = [
  { scope: ['meta.embedded'], settings: { foreground: color('foreground') } },
  {
    scope: [
      'punctuation.definition.delayed.unison', 'punctuation.definition.list.begin.unison',
      'punctuation.definition.list.end.unison', 'punctuation.definition.ability.begin.unison',
      'punctuation.definition.ability.end.unison', 'punctuation.operator.assignment.as.unison',
      'punctuation.separator.pipe.unison', 'punctuation.separator.delimiter.unison', 'punctuation.definition.hash.unison',
    ],
    settings: { foreground: color('red') },
  },
  { scope: ['variable.other.generic-type.haskell'], settings: { foreground: color('purple') } },
  { scope: ['storage.type.haskell'], settings: { foreground: color('orange') } },
  { scope: ['support.variable.magic.python'], settings: { foreground: color('red') } },
  {
    scope: [
      'punctuation.separator.period.python', 'punctuation.separator.element.python', 'punctuation.parenthesis.begin.python',
      'punctuation.parenthesis.end.python',
    ],
    settings: { foreground: color('foreground') },
  },
  { scope: ['variable.parameter.function.language.special.self.python'], settings: { foreground: color('yellow') } },
  { scope: ['variable.parameter.function.language.special.cls.python'], settings: { foreground: color('yellow') } },
  { scope: ['storage.modifier.lifetime.rust'], settings: { foreground: color('foreground') } },
  { scope: ['support.function.std.rust'], settings: { foreground: color('blue') } },
  { scope: ['entity.name.lifetime.rust'], settings: { foreground: color('yellow') } },
  { scope: ['variable.language.rust'], settings: { foreground: color('red') } },
  { scope: ['support.constant.edge'], settings: { foreground: color('purple') } },
  { scope: ['constant.other.character-class.regexp'], settings: { foreground: color('red') } },
  {
    scope: [
      'keyword.operator.word', 'keyword.operator.wordlike', 'keyword.operator.wordlike keyword.operator',
    ],
    settings: { foreground: color('purple') },
  },
  { scope: ['keyword.operator.quantifier.regexp'], settings: { foreground: color('orange') } },
  { scope: ['variable.parameter.function'], settings: { foreground: color('foreground') } },
  { scope: ['comment markup.link'], settings: { foreground: color('dim') } },
  { scope: ['markup.changed.diff', 'markup.changed.git-commit'], settings: { foreground: color('yellow') } },
  {
    scope: [
      'meta.diff.header.from-file', 'meta.diff.header.to-file', 'punctuation.definition.from-file.diff',
      'punctuation.definition.to-file.diff',
    ],
    settings: { foreground: color('blue') },
  },
  { scope: ['markup.inserted.diff', 'markup.inserted.git-commit'], settings: { foreground: color('green') } },
  { scope: ['markup.deleted.diff', 'markup.deleted.git-commit'], settings: { foreground: color('red') } },
  { scope: ['meta.function.c', 'meta.function.cpp'], settings: { foreground: color('red') } },
  {
    scope: [
      'punctuation.section.block.begin.bracket.curly.cpp', 'punctuation.section.block.end.bracket.curly.cpp',
      'punctuation.terminator.statement.c', 'punctuation.section.block.begin.bracket.curly.c',
      'punctuation.section.block.end.bracket.curly.c', 'punctuation.section.parens.begin.bracket.round.c',
      'punctuation.section.parens.end.bracket.round.c', 'punctuation.section.parameters.begin.bracket.round.c',
      'punctuation.section.parameters.end.bracket.round.c',
    ],
    settings: { foreground: color('foreground') },
  },
  { scope: ['punctuation.separator.key-value'], settings: { foreground: color('foreground') } },
  { scope: ['keyword.operator.expression.import'], settings: { foreground: color('blue') } },
  { scope: ['support.constant.math'], settings: { foreground: color('yellow') } },
  { scope: ['support.constant.property.math'], settings: { foreground: color('orange') } },
  { scope: ['variable.other.constant'], settings: { foreground: color('yellow') } },
  { scope: ['storage.type.annotation.java', 'storage.type.object.array.java'], settings: { foreground: color('yellow') } },
  { scope: ['source.java'], settings: { foreground: color('red') } },
  {
    scope: [
      'punctuation.section.block.begin.java', 'punctuation.section.block.end.java',
      'punctuation.definition.method-parameters.begin.java', 'punctuation.definition.method-parameters.end.java',
      'meta.method.identifier.java', 'punctuation.section.method.begin.java', 'punctuation.section.method.end.java',
      'punctuation.terminator.java', 'punctuation.section.class.begin.java', 'punctuation.section.class.end.java',
      'punctuation.section.inner-class.begin.java', 'punctuation.section.inner-class.end.java', 'meta.method-call.java',
      'punctuation.section.class.begin.bracket.curly.java', 'punctuation.section.class.end.bracket.curly.java',
      'punctuation.section.method.begin.bracket.curly.java', 'punctuation.section.method.end.bracket.curly.java',
      'punctuation.separator.period.java', 'punctuation.bracket.angle.java', 'punctuation.definition.annotation.java',
      'meta.method.body.java',
    ],
    settings: { foreground: color('foreground') },
  },
  { scope: ['meta.method.java'], settings: { foreground: color('blue') } },
  {
    scope: [
      'storage.modifier.import.java', 'storage.type.java', 'storage.type.generic.java',
    ],
    settings: { foreground: color('yellow') },
  },
  { scope: ['keyword.operator.instanceof.java'], settings: { foreground: color('purple') } },
  { scope: ['meta.definition.variable.name.java'], settings: { foreground: color('red') } },
  { scope: ['keyword.operator.logical'], settings: { foreground: color('cyan') } },
  { scope: ['keyword.operator.bitwise'], settings: { foreground: color('cyan') } },
  { scope: ['keyword.operator.channel'], settings: { foreground: color('cyan') } },
  {
    scope: [
      'support.constant.property-value.scss', 'support.constant.property-value.css',
    ],
    settings: { foreground: color('orange') },
  },
  { scope: ['keyword.operator.css', 'keyword.operator.scss', 'keyword.operator.less'], settings: { foreground: color('cyan') } },
  {
    scope: [
      'support.constant.color.w3c-standard-color-name.css', 'support.constant.color.w3c-standard-color-name.scss',
    ],
    settings: { foreground: color('orange') },
  },
  { scope: ['punctuation.separator.list.comma.css'], settings: { foreground: color('foreground') } },
  { scope: ['support.constant.color.w3c-standard-color-name.css'], settings: { foreground: color('orange') } },
  { scope: ['support.type.vendored.property-name.css'], settings: { foreground: color('cyan') } },
  {
    scope: [
      'support.module.node', 'support.type.object.module', 'support.module.node',
    ],
    settings: { foreground: color('yellow') },
  },
  { scope: ['entity.name.type.module'], settings: { foreground: color('yellow') } },
  {
    scope: [
      'variable.other.readwrite', 'meta.object-literal.key', 'support.variable.property', 'support.variable.object.process',
      'support.variable.object.node',
    ],
    settings: { foreground: color('red') },
  },
  { scope: ['support.constant.json'], settings: { foreground: color('orange') } },
  {
    scope: [
      'keyword.operator.expression.instanceof', 'keyword.operator.new', 'keyword.operator.ternary',
      'keyword.operator.optional', 'keyword.operator.expression.keyof',
    ],
    settings: { foreground: color('purple') },
  },
  { scope: ['support.type.object.console'], settings: { foreground: color('red') } },
  { scope: ['support.variable.property.process'], settings: { foreground: color('orange') } },
  { scope: ['entity.name.function', 'support.function.console'], settings: { foreground: color('blue') } },
  { scope: ['keyword.operator.misc.rust'], settings: { foreground: color('foreground') } },
  { scope: ['keyword.operator.sigil.rust'], settings: { foreground: color('purple') } },
  { scope: ['keyword.operator.delete'], settings: { foreground: color('purple') } },
  { scope: ['support.type.object.dom'], settings: { foreground: color('cyan') } },
  { scope: ['support.variable.dom', 'support.variable.property.dom'], settings: { foreground: color('red') } },
  {
    scope: [
      'keyword.operator.arithmetic', 'keyword.operator.comparison', 'keyword.operator.decrement',
      'keyword.operator.increment', 'keyword.operator.relational',
    ],
    settings: { foreground: color('cyan') },
  },
  {
    scope: [
      'keyword.operator.assignment.c', 'keyword.operator.comparison.c', 'keyword.operator.c', 'keyword.operator.increment.c',
      'keyword.operator.decrement.c', 'keyword.operator.bitwise.shift.c', 'keyword.operator.assignment.cpp',
      'keyword.operator.comparison.cpp', 'keyword.operator.cpp', 'keyword.operator.increment.cpp',
      'keyword.operator.decrement.cpp', 'keyword.operator.bitwise.shift.cpp',
    ],
    settings: { foreground: color('purple') },
  },
  { scope: ['punctuation.separator.delimiter'], settings: { foreground: color('foreground') } },
  { scope: ['punctuation.separator.c', 'punctuation.separator.cpp'], settings: { foreground: color('purple') } },
  { scope: ['support.type.posix-reserved.c', 'support.type.posix-reserved.cpp'], settings: { foreground: color('cyan') } },
  { scope: ['keyword.operator.sizeof.c', 'keyword.operator.sizeof.cpp'], settings: { foreground: color('purple') } },
  { scope: ['variable.parameter.function.language.python'], settings: { foreground: color('orange') } },
  { scope: ['support.type.python'], settings: { foreground: color('cyan') } },
  { scope: ['keyword.operator.logical.python'], settings: { foreground: color('purple') } },
  { scope: ['variable.parameter.function.python'], settings: { foreground: color('orange') } },
  {
    scope: [
      'punctuation.definition.arguments.begin.python', 'punctuation.definition.arguments.end.python',
      'punctuation.separator.arguments.python', 'punctuation.definition.list.begin.python',
      'punctuation.definition.list.end.python',
    ],
    settings: { foreground: color('foreground') },
  },
  { scope: ['meta.function-call.generic.python'], settings: { foreground: color('blue') } },
  { scope: ['constant.character.format.placeholder.other.python'], settings: { foreground: color('orange') } },
  { scope: ['keyword.operator'], settings: { foreground: color('foreground') } },
  { scope: ['keyword.operator.assignment.compound'], settings: { foreground: color('purple') } },
  {
    scope: [
      'keyword.operator.assignment.compound.js', 'keyword.operator.assignment.compound.ts',
    ],
    settings: { foreground: color('cyan') },
  },
  { scope: ['keyword'], settings: { foreground: color('purple') } },
  { scope: ['entity.name.namespace'], settings: { foreground: color('yellow') } },
  { scope: ['variable'], settings: { foreground: color('red') } },
  { scope: ['variable.c'], settings: { foreground: color('foreground') } },
  { scope: ['variable.language'], settings: { foreground: color('yellow') } },
  { scope: ['token.variable.parameter.java'], settings: { foreground: color('foreground') } },
  { scope: ['import.storage.java'], settings: { foreground: color('yellow') } },
  { scope: ['token.package.keyword'], settings: { foreground: color('purple') } },
  { scope: ['token.package'], settings: { foreground: color('foreground') } },
  {
    scope: [
      'entity.name.function', 'meta.require', 'support.function.any-method', 'variable.function',
    ],
    settings: { foreground: color('blue') },
  },
  { scope: ['entity.name.type.namespace'], settings: { foreground: color('yellow'), fontStyle: 'bold' } },
  { scope: ['support.class', 'entity.name.type.class'], settings: { foreground: color('yellow') } },
  { scope: ['entity.name.class.identifier.namespace.type'], settings: { foreground: color('yellow') } },
  {
    scope: [
      'entity.name.class', 'variable.other.class.js', 'variable.other.class.ts',
    ],
    settings: { foreground: color('yellow') },
  },
  { scope: ['variable.other.class.php'], settings: { foreground: color('red') } },
  { scope: ['entity.name.type'], settings: { foreground: color('yellow') } },
  { scope: ['keyword.control'], settings: { foreground: color('purple') } },
  { scope: ['control.elements', 'keyword.operator.less'], settings: { foreground: color('orange') } },
  { scope: ['keyword.other.special-method'], settings: { foreground: color('blue') } },
  { scope: ['storage'], settings: { foreground: color('purple') } },
  { scope: ['token.storage'], settings: { foreground: color('purple') } },
  {
    scope: [
      'keyword.operator.expression.delete', 'keyword.operator.expression.in', 'keyword.operator.expression.of',
      'keyword.operator.expression.instanceof', 'keyword.operator.new', 'keyword.operator.expression.typeof',
      'keyword.operator.expression.void',
    ],
    settings: { foreground: color('purple') },
  },
  { scope: ['token.storage.type.java'], settings: { foreground: color('yellow') } },
  { scope: ['support.function'], settings: { foreground: color('cyan') } },
  { scope: ['support.type.property-name'], settings: { foreground: color('foreground') } },
  {
    scope: [
      'support.type.property-name.toml', 'support.type.property-name.table.toml', 'support.type.property-name.array.toml',
    ],
    settings: { foreground: color('red') },
  },
  { scope: ['support.constant.property-value'], settings: { foreground: color('foreground') } },
  { scope: ['support.constant.font-name'], settings: { foreground: color('orange') } },
  { scope: ['meta.tag'], settings: { foreground: color('foreground') } },
  { scope: ['string'], settings: { foreground: color('green') } },
  { scope: ['constant.other.symbol'], settings: { foreground: color('cyan') } },
  { scope: ['constant.numeric'], settings: { foreground: color('orange') } },
  { scope: ['constant'], settings: { foreground: color('orange') } },
  { scope: ['punctuation.definition.constant'], settings: { foreground: color('orange') } },
  { scope: ['entity.name.tag'], settings: { foreground: color('red') } },
  { scope: ['entity.other.attribute-name'], settings: { foreground: color('orange') } },
  { scope: ['entity.other.attribute-name.id'], settings: { foreground: color('blue') } },
  { scope: ['entity.other.attribute-name.class.css'], settings: { foreground: color('orange') } },
  { scope: ['meta.selector'], settings: { foreground: color('purple') } },
  { scope: ['markup.heading'], settings: { foreground: color('red'), fontStyle: 'bold' } },
  { scope: ['markup.heading punctuation.definition.heading', 'entity.name.section'], settings: { foreground: color('blue') } },
  { scope: ['keyword.other.unit'], settings: { foreground: color('red') } },
  { scope: ['markup.bold', 'todo.bold'], settings: { foreground: color('orange'), fontStyle: 'bold' } },
  { scope: ['punctuation.definition.bold'], settings: { foreground: color('yellow') } },
  { scope: ['markup.italic', 'punctuation.definition.italic', 'todo.emphasis'], settings: { foreground: color('purple') } },
  { scope: ['emphasis md'], settings: { foreground: color('purple') } },
  { scope: ['entity.name.section.markdown'], settings: { foreground: color('red') } },
  { scope: ['punctuation.definition.heading.markdown'], settings: { foreground: color('red') } },
  { scope: ['punctuation.definition.list.begin.markdown'], settings: { foreground: color('yellow') } },
  { scope: ['markup.heading.setext'], settings: { foreground: color('foreground') } },
  { scope: ['punctuation.definition.bold.markdown'], settings: { foreground: color('orange') } },
  { scope: ['markup.inline.raw.markdown'], settings: { foreground: color('green') } },
  { scope: ['markup.inline.raw.string.markdown'], settings: { foreground: color('green') } },
  { scope: ['punctuation.definition.raw.markdown'], settings: { foreground: color('yellow') } },
  { scope: ['punctuation.definition.list.markdown'], settings: { foreground: color('yellow') } },
  {
    scope: [
      'punctuation.definition.string.begin.markdown', 'punctuation.definition.string.end.markdown',
      'punctuation.definition.metadata.markdown',
    ],
    settings: { foreground: color('red') },
  },
  { scope: ['beginning.punctuation.definition.list.markdown'], settings: { foreground: color('red') } },
  { scope: ['punctuation.definition.metadata.markdown'], settings: { foreground: color('red') } },
  {
    scope: [
      'markup.underline.link.markdown', 'markup.underline.link.image.markdown',
    ],
    settings: { foreground: color('purple') },
  },
  {
    scope: [
      'string.other.link.title.markdown', 'string.other.link.description.markdown',
    ],
    settings: { foreground: color('blue') },
  },
  { scope: ['markup.raw.monospace.asciidoc'], settings: { foreground: color('green') } },
  { scope: ['punctuation.definition.asciidoc'], settings: { foreground: color('yellow') } },
  { scope: ['markup.list.asciidoc'], settings: { foreground: color('yellow') } },
  { scope: ['markup.link.asciidoc', 'markup.other.url.asciidoc'], settings: { foreground: color('purple') } },
  { scope: ['string.unquoted.asciidoc', 'markup.other.url.asciidoc'], settings: { foreground: color('blue') } },
  { scope: ['string.regexp'], settings: { foreground: color('cyan') } },
  { scope: ['punctuation.section.embedded', 'variable.interpolation'], settings: { foreground: color('red') } },
  {
    scope: [
      'punctuation.section.embedded.begin', 'punctuation.section.embedded.end',
    ],
    settings: { foreground: color('purple') },
  },
  { scope: ['invalid.illegal'], settings: { foreground: color('invalid') } },
  { scope: ['invalid.illegal.bad-ampersand.html'], settings: { foreground: color('foreground') } },
  { scope: ['invalid.illegal.unrecognized-tag.html'], settings: { foreground: color('red') } },
  { scope: ['invalid.broken'], settings: { foreground: color('invalid') } },
  { scope: ['invalid.deprecated'], settings: { foreground: color('invalid') } },
  { scope: ['invalid.deprecated.entity.other.attribute-name.html'], settings: { foreground: color('orange') } },
  {
    scope: [
      'invalid.deprecated.line-too-long.git-commit', 'invalid.illegal.line-too-long.git-commit',
    ],
    settings: { foreground: color('red') },
  },
  { scope: ['invalid.unimplemented'], settings: { foreground: color('invalid') } },
  { scope: ['source.json meta.structure.dictionary.json > string.quoted.json'], settings: { foreground: color('red') } },
  {
    scope: [
      'source.json meta.structure.dictionary.json > string.quoted.json > punctuation.string',
    ],
    settings: { foreground: color('red') },
  },
  {
    scope: [
      'source.json meta.structure.dictionary.json > value.json > string.quoted.json',
      'source.json meta.structure.array.json > value.json > string.quoted.json',
      'source.json meta.structure.dictionary.json > value.json > string.quoted.json > punctuation',
      'source.json meta.structure.array.json > value.json > string.quoted.json > punctuation',
    ],
    settings: { foreground: color('green') },
  },
  {
    scope: [
      'source.json meta.structure.dictionary.json > constant.language.json',
      'source.json meta.structure.array.json > constant.language.json',
    ],
    settings: { foreground: color('cyan') },
  },
  { scope: ['support.type.property-name.json'], settings: { foreground: color('red') } },
  { scope: ['support.type.property-name.json punctuation'], settings: { foreground: color('red') } },
  {
    scope: [
      'text.html.laravel-blade source.php.embedded.line.html entity.name.tag.laravel-blade',
    ],
    settings: { foreground: color('purple') },
  },
  {
    scope: [
      'text.html.laravel-blade source.php.embedded.line.html support.constant.laravel-blade',
    ],
    settings: { foreground: color('purple') },
  },
  {
    scope: [
      'support.other.namespace.use.php', 'support.other.namespace.use-as.php', 'entity.other.alias.php', 'meta.interface.php',
    ],
    settings: { foreground: color('yellow') },
  },
  { scope: ['keyword.operator.error-control.php'], settings: { foreground: color('purple') } },
  { scope: ['keyword.operator.type.php'], settings: { foreground: color('purple') } },
  { scope: ['punctuation.section.array.begin.php'], settings: { foreground: color('foreground') } },
  { scope: ['punctuation.section.array.end.php'], settings: { foreground: color('foreground') } },
  { scope: ['invalid.illegal.non-null-typehinted.php'], settings: { foreground: color('error') } },
  {
    scope: [
      'storage.type.php', 'meta.other.type.phpdoc.php', 'keyword.other.type.php', 'keyword.other.array.phpdoc.php',
    ],
    settings: { foreground: color('yellow') },
  },
  {
    scope: [
      'meta.function-call.php', 'meta.function-call.object.php', 'meta.function-call.static.php',
    ],
    settings: { foreground: color('blue') },
  },
  {
    scope: [
      'punctuation.definition.parameters.begin.bracket.round.php', 'punctuation.definition.parameters.end.bracket.round.php',
      'punctuation.separator.delimiter.php', 'punctuation.section.scope.begin.php', 'punctuation.section.scope.end.php',
      'punctuation.terminator.expression.php', 'punctuation.definition.arguments.begin.bracket.round.php',
      'punctuation.definition.arguments.end.bracket.round.php', 'punctuation.definition.storage-type.begin.bracket.round.php',
      'punctuation.definition.storage-type.end.bracket.round.php', 'punctuation.definition.array.begin.bracket.round.php',
      'punctuation.definition.array.end.bracket.round.php', 'punctuation.definition.begin.bracket.round.php',
      'punctuation.definition.end.bracket.round.php', 'punctuation.definition.begin.bracket.curly.php',
      'punctuation.definition.end.bracket.curly.php', 'punctuation.definition.section.switch-block.end.bracket.curly.php',
      'punctuation.definition.section.switch-block.start.bracket.curly.php',
      'punctuation.definition.section.switch-block.begin.bracket.curly.php',
      'punctuation.definition.section.switch-block.end.bracket.curly.php',
    ],
    settings: { foreground: color('foreground') },
  },
  { scope: ['support.constant.core.rust'], settings: { foreground: color('orange') } },
  {
    scope: [
      'support.constant.ext.php', 'support.constant.std.php', 'support.constant.core.php',
      'support.constant.parser-token.php',
    ],
    settings: { foreground: color('orange') },
  },
  { scope: ['entity.name.goto-label.php', 'support.other.php'], settings: { foreground: color('blue') } },
  {
    scope: [
      'keyword.operator.logical.php', 'keyword.operator.bitwise.php', 'keyword.operator.arithmetic.php',
    ],
    settings: { foreground: color('cyan') },
  },
  { scope: ['keyword.operator.regexp.php'], settings: { foreground: color('purple') } },
  { scope: ['keyword.operator.comparison.php'], settings: { foreground: color('cyan') } },
  { scope: ['keyword.operator.heredoc.php', 'keyword.operator.nowdoc.php'], settings: { foreground: color('purple') } },
  { scope: ['meta.function.decorator.python'], settings: { foreground: color('blue') } },
  {
    scope: [
      'support.token.decorator.python', 'meta.function.decorator.identifier.python',
    ],
    settings: { foreground: color('cyan') },
  },
  { scope: ['function.parameter'], settings: { foreground: color('foreground') } },
  { scope: ['function.brace'], settings: { foreground: color('foreground') } },
  { scope: ['function.parameter.ruby', 'function.parameter.cs'], settings: { foreground: color('foreground') } },
  { scope: ['constant.language.symbol.ruby'], settings: { foreground: color('cyan') } },
  { scope: ['constant.language.symbol.hashkey.ruby'], settings: { foreground: color('cyan') } },
  { scope: ['rgb-value'], settings: { foreground: color('cyan') } },
  { scope: ['inline-color-decoration rgb-value'], settings: { foreground: color('orange') } },
  { scope: ['less rgb-value'], settings: { foreground: color('orange') } },
  { scope: ['selector.sass'], settings: { foreground: color('red') } },
  {
    scope: [
      'support.type.primitive.ts', 'support.type.builtin.ts', 'support.type.primitive.tsx', 'support.type.builtin.tsx',
    ],
    settings: { foreground: color('yellow') },
  },
  { scope: ['block.scope.end', 'block.scope.begin'], settings: { foreground: color('foreground') } },
  { scope: ['storage.type.cs'], settings: { foreground: color('yellow') } },
  { scope: ['entity.name.variable.local.cs'], settings: { foreground: color('red') } },
  { scope: ['token.info-token'], settings: { foreground: color('blue') } },
  { scope: ['token.warn-token'], settings: { foreground: color('orange') } },
  { scope: ['token.error-token'], settings: { foreground: color('error') } },
  { scope: ['token.debug-token'], settings: { foreground: color('purple') } },
  {
    scope: [
      'punctuation.definition.template-expression.begin', 'punctuation.definition.template-expression.end',
      'punctuation.section.embedded',
    ],
    settings: { foreground: color('purple') },
  },
  { scope: ['meta.template.expression'], settings: { foreground: color('foreground') } },
  { scope: ['keyword.operator.module'], settings: { foreground: color('purple') } },
  { scope: ['support.type.type.flowtype'], settings: { foreground: color('blue') } },
  { scope: ['support.type.primitive'], settings: { foreground: color('yellow') } },
  { scope: ['meta.property.object'], settings: { foreground: color('red') } },
  { scope: ['variable.parameter.function.js'], settings: { foreground: color('red') } },
  { scope: ['keyword.other.template.begin'], settings: { foreground: color('green') } },
  { scope: ['keyword.other.template.end'], settings: { foreground: color('green') } },
  { scope: ['keyword.other.substitution.begin'], settings: { foreground: color('green') } },
  { scope: ['keyword.other.substitution.end'], settings: { foreground: color('green') } },
  { scope: ['keyword.operator.assignment'], settings: { foreground: color('cyan') } },
  { scope: ['keyword.operator.assignment.go'], settings: { foreground: color('yellow') } },
  { scope: ['keyword.operator.arithmetic.go', 'keyword.operator.address.go'], settings: { foreground: color('purple') } },
  { scope: ['keyword.operator.arithmetic.c', 'keyword.operator.arithmetic.cpp'], settings: { foreground: color('purple') } },
  { scope: ['entity.name.package.go'], settings: { foreground: color('yellow') } },
  { scope: ['support.type.prelude.elm'], settings: { foreground: color('cyan') } },
  { scope: ['support.constant.elm'], settings: { foreground: color('orange') } },
  { scope: ['punctuation.quasi.element'], settings: { foreground: color('purple') } },
  { scope: ['constant.character.entity'], settings: { foreground: color('red') } },
  {
    scope: [
      'entity.other.attribute-name.pseudo-element', 'entity.other.attribute-name.pseudo-class',
    ],
    settings: { foreground: color('cyan') },
  },
  { scope: ['entity.global.clojure'], settings: { foreground: color('yellow') } },
  { scope: ['meta.symbol.clojure'], settings: { foreground: color('red') } },
  { scope: ['constant.keyword.clojure'], settings: { foreground: color('cyan') } },
  { scope: ['meta.arguments.coffee', 'variable.parameter.function.coffee'], settings: { foreground: color('red') } },
  { scope: ['source.ini'], settings: { foreground: color('green') } },
  { scope: ['meta.scope.prerequisites.makefile'], settings: { foreground: color('red') } },
  { scope: ['source.makefile'], settings: { foreground: color('yellow') } },
  { scope: ['storage.modifier.import.groovy'], settings: { foreground: color('yellow') } },
  { scope: ['meta.method.groovy'], settings: { foreground: color('blue') } },
  { scope: ['meta.definition.variable.name.groovy'], settings: { foreground: color('red') } },
  { scope: ['meta.definition.class.inherited.classes.groovy'], settings: { foreground: color('green') } },
  { scope: ['support.variable.semantic.hlsl'], settings: { foreground: color('yellow') } },
  {
    scope: [
      'support.type.texture.hlsl', 'support.type.sampler.hlsl', 'support.type.object.hlsl', 'support.type.object.rw.hlsl',
      'support.type.fx.hlsl', 'support.type.object.hlsl',
    ],
    settings: { foreground: color('purple') },
  },
  { scope: ['text.variable', 'text.bracketed'], settings: { foreground: color('red') } },
  { scope: ['support.type.swift', 'support.type.vb.asp'], settings: { foreground: color('yellow') } },
  { scope: ['entity.name.function.xi'], settings: { foreground: color('yellow') } },
  { scope: ['entity.name.class.xi'], settings: { foreground: color('cyan') } },
  { scope: ['constant.character.character-class.regexp.xi'], settings: { foreground: color('red') } },
  { scope: ['constant.regexp.xi'], settings: { foreground: color('purple') } },
  { scope: ['keyword.control.xi'], settings: { foreground: color('cyan') } },
  { scope: ['invalid.xi'], settings: { foreground: color('foreground') } },
  { scope: ['beginning.punctuation.definition.quote.markdown.xi'], settings: { foreground: color('green') } },
  { scope: ['beginning.punctuation.definition.list.markdown.xi'], settings: { foreground: color('comment') } },
  { scope: ['constant.character.xi'], settings: { foreground: color('blue') } },
  { scope: ['accent.xi'], settings: { foreground: color('blue') } },
  { scope: ['wikiword.xi'], settings: { foreground: color('orange') } },
  { scope: ['constant.other.color.rgb-value.xi'], settings: { foreground: color('invalid') } },
  { scope: ['punctuation.definition.tag.xi'], settings: { foreground: color('dim') } },
  {
    scope: [
      'entity.name.label.cs', 'entity.name.scope-resolution.function.call',
      'entity.name.scope-resolution.function.definition',
    ],
    settings: { foreground: color('yellow') },
  },
  {
    scope: [
      'entity.name.label.cs', 'markup.heading.setext.1.markdown', 'markup.heading.setext.2.markdown',
    ],
    settings: { foreground: color('red') },
  },
  { scope: ['meta.brace.square'], settings: { foreground: color('foreground') } },
  { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: color('comment') } },
  { scope: ['markup.quote.markdown'], settings: { foreground: color('dim') } },
  { scope: ['punctuation.definition.block.sequence.item.yaml'], settings: { foreground: color('foreground') } },
  {
    scope: [
      'constant.language.symbol.elixir', 'constant.language.symbol.double-quoted.elixir',
    ],
    settings: { foreground: color('cyan') },
  },
  { scope: ['entity.name.variable.parameter.cs'], settings: { foreground: color('yellow') } },
  { scope: ['entity.name.variable.field.cs'], settings: { foreground: color('red') } },
  { scope: ['markup.deleted'], settings: { foreground: color('red') } },
  { scope: ['markup.inserted'], settings: { foreground: color('green') } },
  { scope: ['markup.underline'], settings: { fontStyle: 'underline' } },
  {
    scope: [
      'punctuation.section.embedded.begin.php', 'punctuation.section.embedded.end.php',
    ],
    settings: { foreground: color('embedded') },
  },
  { scope: ['support.other.namespace.php'], settings: { foreground: color('foreground') } },
  { scope: ['variable.parameter.function.latex'], settings: { foreground: color('red') } },
  { scope: ['variable.other.object'], settings: { foreground: color('yellow') } },
  { scope: ['variable.other.constant.property'], settings: { foreground: color('red') } },
  { scope: ['entity.other.inherited-class'], settings: { foreground: color('yellow') } },
  { scope: ['variable.other.readwrite.c'], settings: { foreground: color('red') } },
  {
    scope: [
      'entity.name.variable.parameter.php', 'punctuation.separator.colon.php', 'constant.other.php',
    ],
    settings: { foreground: color('foreground') },
  },
  { scope: ['constant.numeric.decimal.asm.x86_64'], settings: { foreground: color('purple') } },
  { scope: ['support.other.parenthesis.regexp'], settings: { foreground: color('orange') } },
  { scope: ['constant.character.escape'], settings: { foreground: color('cyan') } },
  { scope: ['string.regexp'], settings: { foreground: color('red') } },
  { scope: ['log.info'], settings: { foreground: color('green') } },
  { scope: ['log.warning'], settings: { foreground: color('yellow') } },
  { scope: ['log.error'], settings: { foreground: color('red') } },
  { scope: ['keyword.operator.expression.is'], settings: { foreground: color('purple') } },
  { scope: ['entity.name.label'], settings: { foreground: color('red') } },
  {
    scope: [
      'support.class.math.block.environment.latex', 'constant.other.general.math.tex',
    ],
    settings: { foreground: color('blue') },
  },
  { scope: ['constant.character.math.tex'], settings: { foreground: color('green') } },
  { scope: ['markup.bold'], settings: { fontStyle: 'bold' } },
  { scope: ['entity.name.section'], settings: { fontStyle: 'bold' } },
  { scope: ['keyword.other.important'], settings: { fontStyle: 'bold' } },
  {
    scope: [
      'entity.name.function', 'meta.require', 'support.function.any-method', 'variable.function',
    ],
    settings: { fontStyle: 'bold' },
  },
  { scope: ['markup.bold.markdown'], settings: { fontStyle: 'bold' } },
]

/** What stands behind and between the colored runs. */
export const CODE_THEME_SURFACE = { background: 'var(--dsw-alias-markdown-code-block)', foreground: color('foreground') } as const

/** The theme as the highlighter takes it. */
export const CODE_THEME: ThemeRegistrationRaw = {
  name: CODE_THEME_NAME,
  type: 'dark',
  fg: CODE_THEME_SURFACE.foreground,
  bg: CODE_THEME_SURFACE.background,
  // The highlighter adds its default rule to the list it is given.
  settings: [...RULES],
}

/** One color rule as a highlighter holds it; a scope is a selector, several in one string, or a list. */
export interface ScopeColorRule {
  readonly scope?: string | string[] | undefined
  readonly settings: { readonly foreground?: string | undefined }
}

/** Whether a rule's selector names the scope or one of its parents; selectors with ancestors never match a lone scope. */
function matchesScope(selector: string, scope: string): boolean {
  return scope === selector || scope.startsWith(`${selector}.`)
}

function selectorsOf({ scope }: ScopeColorRule): readonly string[] {
  if (scope === undefined) return []
  const groups = typeof scope === 'string' ? [scope] : scope
  return groups.flatMap(group => group.split(',')).map(selector => selector.trim())
}

/**
 * The color a theme's rules give one TextMate scope, for highlighters that do not run TextMate grammars.
 * @param rules - the theme's rules in their order.
 * @param scope - the scope, for example `entity.name.type`.
 * @returns the color; undefined when no rule names the scope.
 */
export function colorOfScope(rules: readonly ScopeColorRule[], scope: string): string | undefined {
  let closest: string | undefined
  let closestLength = 0
  for (const rule of rules) {
    if (rule.settings.foreground === undefined) continue
    const length = Math.max(0, ...selectorsOf(rule).filter(selector => matchesScope(selector, scope)).map(selector => selector.length))
    // Of equally close rules the later one wins, as in the highlighter.
    if (length === 0 || length < closestLength) continue
    closest = rule.settings.foreground
    closestLength = length
  }
  return closest
}
