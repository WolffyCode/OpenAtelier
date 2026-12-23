import { expect, it } from 'vitest'
import { highlightLines, patchPerlGrammar, subscribeGrammarLoaded } from '../src/client/markdown/highlight.ts'
import type { HighlightSpan } from '../src/client/markdown/highlight.ts'

const PERL_SOURCE = [
  'for my $doc (split /^---\\s*$/m, $rules) {',
  '  print "$1\\n" if $doc =~ /^id:\\s*(\\S+)/m;',
  '}',
  'my @hits = grep /x/, @list;',
  'my @parts = join(",", 1, /y/);',
  'my $half = $split / 2;',
  'return /done/ and /ok/;',
  'my $m = /x/ || !/z/;',
  'my $q = $a / $b + $o->return / 2;',
  'my @chars = split //, $w;',
  'my %re = (key => /k/);',
  '$a or /o/; not /n/; 1 while /w/; 1 until /u/;',
  'exit 0;',
].join('\n')

/** Tokens of one line, each tagged with its theme color. */
function colored(lines: HighlightSpan[][], index: number): string[] {
  return (lines[index] ?? []).flatMap(span => span.style.color === 'var(--dsw-code-foreground)'
    ? []
    : [`${span.text.trim()}:${String(span.style.color).replace('var(--dsw-code-', '').replace(')', '')}`])
}

it('ends bare Perl match patterns in list and expression contexts', async () => {
  const ready = Promise.withResolvers<undefined>()
  const dispose = subscribeGrammarLoaded(() => { ready.resolve(undefined) })
  const timer = setTimeout(() => { ready.reject(new Error('Perl grammar did not load within 10 seconds')) }, 10_000)
  try {
    if (highlightLines('1;', 'perl') === undefined) await ready.promise
  } finally {
    clearTimeout(timer)
    dispose()
  }
  const lines = highlightLines(PERL_SOURCE, 'perl') ?? []
  expect(PERL_SOURCE.split('\n').map((_, index) => colored(lines, index))).toMatchInlineSnapshot(`
    [
      [
        "for:purple",
        "my:purple",
        "$doc:red",
        "split:cyan",
        "/^---:red",
        "\\s:cyan",
        "*:red",
        "$:purple",
        "/:red",
        "m:purple",
        "$rules:red",
      ],
      [
        "print:cyan",
        "":green",
        "$1:red",
        "\\n:cyan",
        "":green",
        "if:purple",
        "$doc:red",
        "/^id::red",
        "\\s:cyan",
        "*(:red",
        "\\S:cyan",
        "+)/:red",
        "m:purple",
      ],
      [],
      [
        "my:purple",
        "@hits:red",
        "grep:cyan",
        "/x/:red",
        "@list:red",
      ],
      [
        "my:purple",
        "@parts:red",
        "join:cyan",
        "",":green",
        "/y/:red",
      ],
      [
        "my:purple",
        "$half:red",
        "$split:red",
      ],
      [
        "return:purple",
        "/done/:red",
        "and:cyan",
        "/ok/:red",
      ],
      [
        "my:purple",
        "$m:red",
        "/x/:red",
        "/z/:red",
      ],
      [
        "my:purple",
        "$q:red",
        "$a:red",
        "$b:red",
        "$o:red",
        "->:cyan",
      ],
      [
        "my:purple",
        "@chars:red",
        "split:cyan",
        "//:red",
        "$w:red",
      ],
      [
        "my:purple",
        "%re:red",
        "key:orange",
        "=>:cyan",
        "/k/:red",
      ],
      [
        "$a:red",
        "or:cyan",
        "/o/:red",
        "not:cyan",
        "/n/:red",
        "while:purple",
        "/w/:red",
        "until:purple",
        "/u/:red",
      ],
      [
        "exit:purple",
      ],
    ]
  `)
})

it('patches exactly the vendored match rule and rejects a grammar without it', async () => {
  const { default: grammars } = await import('@shikijs/langs/perl')
  const other = { name: 'perl-embedded', scopeName: 'source.perl.embedded', patterns: [], repository: {} }
  const index = grammars.findIndex(grammar => grammar.name === 'perl')
  const before = grammars[index]?.patterns
  const inputs = [...grammars, other]
  const patched = patchPerlGrammar(inputs)
  const changed = patched[index]?.patterns.flatMap((rule, at) => rule === before?.[at] ? [] : [[before?.[at]?.begin, rule.begin]])
  const words = ['if', 'unless', 'split', 'grep', 'and', 'or', 'not', 'return', 'while', 'until']
    .map(word => `[^\\w$@%&>:-]${word}|^${word}`).join('|')
  expect(changed).toEqual([['(?<=[\\&({|~]|if|unless|^)\\s*((/))', `(?<=[\\&({|~,!=]|=>|^|${words})\\s*((/))`]])
  expect(patched.map((grammar, at) => at === index || grammar === inputs[at])).toEqual(inputs.map(() => true))
  expect(() => patchPerlGrammar([{ name: 'perl', scopeName: 'source.perl', patterns: [], repository: {} }]))
    .toThrow('expected exactly one Perl match rule to patch, found 0')
  expect(() => patchPerlGrammar([other])).toThrow('found 0')
})
