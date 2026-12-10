/**
 * 同一时间只装一次（需求 0226）：判能不能装要几秒（问 host、核包），这期间再点「重启并安装」或「回到上一个版本」、
 * 或者用户按了 ⌘Q 让应用开始退出，都不能再起一次换包。两个换包脚本同时跑会互相删对方的「试用中」、盖对方的结果。
 * 判断都是同步的：在任何 await 之前占上，两次调用就不会都过这道闸。
 */

/** 没人在装 → 在判 → 判下来要装（之后应用退出）；应用开始退出以后关上，不再接。 */
type GateState = 'open' | 'deciding' | 'committed' | 'closed';

export class InstallGate {
  private state: GateState = 'open';

  /** 占上闸门，开始判能不能装。已经在判、在装、或者应用在退出，给出原因，没占上。 */
  claim(): string | undefined {
    if (this.state === 'deciding') {
      return '正在准备安装，请稍候';
    }
    if (this.state === 'committed') {
      return '正在装，应用马上就退出';
    }
    if (this.state === 'closed') {
      return '应用正在退出，这次不装';
    }
    this.state = 'deciding';
    return undefined;
  }

  /** 判下来要装：从此不再放开。判的时候应用已经开始退出了，就不装，返回 false。 */
  commit(): boolean {
    if (this.state !== 'deciding') {
      return false;
    }
    this.state = 'committed';
    return true;
  }

  /** 判完了（不装、出错）：放开，下次还能再点。已经要装、或者应用在退出，不动。 */
  release(): void {
    if (this.state === 'deciding') {
      this.state = 'open';
    }
  }

  /** 应用开始退出：不再接新的装更新。已经判下来要装的，照常装（就是它让应用退出的）。 */
  close(): void {
    if (this.state !== 'committed') {
      this.state = 'closed';
    }
  }
}
