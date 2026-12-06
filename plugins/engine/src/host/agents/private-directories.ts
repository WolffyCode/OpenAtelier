/**
 * 不带目录新建的对话，各有一个私有目录：`$OPENATELIER_HOME/private/<agentId>/`。几个对话不共用一个工作目录，
 * agent 写的文件才不会互相看见。私有目录跟引擎归档对话时一样不删，清理以后单独做。
 */
import { chmod, mkdir, realpath } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { PRIVATE_WORKSPACES_DIRECTORY } from '@openatelier/sdk';

const PRIVATE_DIRECTORY_MODE = 0o700;

/** 私有目录的根在哪。 */
export function privateRootOf(openatelierHome: string): string {
  return join(openatelierHome, PRIVATE_WORKSPACES_DIRECTORY);
}

// 建好（已有就用已有的），返回真实路径
async function makePrivateDirectory(path: string): Promise<string> {
  await mkdir(path, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  // mode 只在新建时生效、还要被 umask 削一道；已有的、权限被改过的也收回来
  await chmod(path, PRIVATE_DIRECTORY_MODE);
  return realpath(path);
}

/**
 * 私有目录的根，以及按路径认出私有目录。根在会话开始时取一次真实路径（比如 macOS 的临时目录在 `/var` 下，
 * 真实路径在 `/private/var` 下）；私有目录都按真实路径交给引擎，所以目录的路径在根下面就是私有目录，不另外存。
 */
export class PrivateDirectories {
  /** 根目录的真实路径。 */
  readonly root: string;

  private constructor(root: string) {
    this.root = root;
  }

  /** 建好根目录（0700），取它的真实路径。 */
  static async prepare(root: string): Promise<PrivateDirectories> {
    return new PrivateDirectories(await makePrivateDirectory(root));
  }

  /**
   * 给对话建它的私有目录（0700），已有就用已有的，返回真实路径。
   * @throws `agentId` 会跳出根目录时（协议按 UUID 校验过，这里只防别的调用方）
   */
  async create(agentId: string): Promise<string> {
    const path = join(this.root, agentId);
    if (dirname(path) !== this.root) {
      throw new Error(`对话 id 不能当私有目录的名字：${agentId}`);
    }
    return makePrivateDirectory(path);
  }

  /** 这个路径是不是某个对话的私有目录。 */
  contains(path: string): boolean {
    return path.startsWith(`${this.root}${sep}`);
  }
}
