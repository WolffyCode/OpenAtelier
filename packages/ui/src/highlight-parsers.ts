import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import type { CodeParser } from './highlight.ts';

/**
 * 找一种语言的解析器：先按语言名（`typescript`、`bash`），再当成文件名或扩展名（`py`、`Dockerfile`）。
 * 不认识的返回 `null`。每种语言的解析器各自一个包，用到才加载。
 */
export async function resolveParser(nameOrFile: string): Promise<CodeParser | null> {
  const description =
    LanguageDescription.matchLanguageName(languages, nameOrFile, false) ??
    LanguageDescription.matchFilename(languages, nameOrFile) ??
    LanguageDescription.matchFilename(languages, `x.${nameOrFile}`);
  if (description === null) {
    return null;
  }
  const support = await description.load();
  return support.language.parser;
}
