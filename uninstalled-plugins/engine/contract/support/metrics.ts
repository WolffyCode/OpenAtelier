/** 把实测数字写进测试输出，并追加到 test-results/engine-contract/metrics.jsonl，不设阈值。 */
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const METRICS_DIRECTORY = 'test-results/engine-contract';
const METRICS_FILE = 'metrics.jsonl';

/** 记一条实测。 */
export async function recordMetric(
  name: string,
  values: Readonly<Record<string, number | string>>,
): Promise<void> {
  const line = JSON.stringify({ at: new Date().toISOString(), name, ...values });
  process.stdout.write(`[引擎实测] ${line}\n`);
  await mkdir(METRICS_DIRECTORY, { recursive: true });
  await appendFile(join(METRICS_DIRECTORY, METRICS_FILE), `${line}\n`);
}
