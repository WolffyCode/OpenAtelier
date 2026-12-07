import { isPluginId } from '@openatelier/protocol';
import { assertConfigCategory } from './definition.ts';

/** 配置文件位置相对 host 数据目录；schema 引用相对该配置文件。两种分类共用这一条路径规则。 */
export function configPaths(category: string): {
  readonly file: string;
  readonly schema: string;
  readonly schemaReference: string;
} {
  assertConfigCategory(category);
  const isPlugin = isPluginId(category);
  const directory = isPlugin ? 'config/plugins' : 'config';
  const schema = `schemas/${category}.schema.json`;
  return {
    file: `${directory}/${category}.json`,
    schema,
    schemaReference: `${isPlugin ? '../..' : '..'}/${schema}`,
  };
}
