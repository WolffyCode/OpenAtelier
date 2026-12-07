/** 工作区里有哪些包、谁依赖谁：按改动挑测试（affected.ts）照这个依赖图往上找。 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 工作区里的一个包：目录（相对仓库根，不带结尾的 /）和它依赖的工作区包的目录。 */
export interface WorkspacePackage {
  readonly dir: string;
  readonly dependencies: readonly string[];
}

interface Manifest {
  readonly name: string;
  readonly dependencyNames: readonly string[];
}

const PACKAGES_KEY = 'packages:';
const LIST_ITEM = /^\s+-\s+['"]?([^'"]+)['"]?\s*$/;
const DIRECTORY_GLOB = '/*';
const WORKSPACE_PROTOCOL = 'workspace:';
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies'] as const;

/** pnpm-workspace.yaml 里 packages 一节列的目录，如 `plugins/*`。 */
export function workspacePatternsOf(yaml: string): string[] {
  const lines = yaml.split('\n');
  const start = lines.findIndex((line) => line.trim() === PACKAGES_KEY);
  if (start === -1) {
    return [];
  }
  const block = lines.slice(start + 1);
  const end = block.findIndex((line) => line.length > 0 && !/^\s/.test(line));
  return (end === -1 ? block : block.slice(0, end))
    .map((line) => LIST_ITEM.exec(line)?.[1])
    .filter((pattern): pattern is string => pattern !== undefined);
}

type DependencyField = (typeof DEPENDENCY_FIELDS)[number];
type RawManifest = { readonly name?: string } & Partial<
  Record<DependencyField, Readonly<Record<string, string>>>
>;

function readManifest(path: string): Manifest {
  const parsed: RawManifest = JSON.parse(readFileSync(path, 'utf8'));
  const dependencyNames = DEPENDENCY_FIELDS.flatMap((field) =>
    Object.entries(parsed[field] ?? {})
      .filter(([, version]) => version.startsWith(WORKSPACE_PROTOCOL))
      .map(([name]) => name),
  );
  return { name: parsed.name ?? path, dependencyNames };
}

/** 一个 `<目录>/*` 底下有 package.json 的子目录。 */
function packageDirsOf(root: string, pattern: string): string[] {
  const parent = pattern.endsWith(DIRECTORY_GLOB) ? pattern.slice(0, -DIRECTORY_GLOB.length) : '';
  if (parent === '' || !existsSync(join(root, parent))) {
    return [];
  }
  return readdirSync(join(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${parent}/${entry.name}`)
    .filter((dir) => existsSync(join(root, dir, 'package.json')));
}

/** 读工作区里所有的包和它们之间的依赖；依赖换成目录，只留工作区里的包。 */
export function readWorkspacePackages(root: string): WorkspacePackage[] {
  const yaml = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const dirs = workspacePatternsOf(yaml).flatMap((pattern) => packageDirsOf(root, pattern));
  const manifests = new Map(
    dirs.map((dir) => [dir, readManifest(join(root, dir, 'package.json'))]),
  );
  const dirOfName = new Map([...manifests].map(([dir, manifest]) => [manifest.name, dir]));
  return [...manifests].map(([dir, manifest]) => ({
    dir,
    dependencies: manifest.dependencyNames
      .map((name) => dirOfName.get(name))
      .filter((dependency): dependency is string => dependency !== undefined),
  }));
}
