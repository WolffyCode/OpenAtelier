import type { CapabilityLine, ConfirmCard } from '@openatelier/protocol';
import { formatMessage } from '@openatelier/sdk';
import { joinClassNames } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { rowKey, usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type CardItem = ConfirmCard['items'][number];

const CHECKBOX = 'checkbox';

const RISK_CLASSES: Readonly<Record<string, string | undefined>> = {
  high: styles.riskHigh,
  mid: styles.riskMid,
};

/** 信任说明，一行一句（设计第 14.5 节）；认不出的原样写。 */
export function TrustLines(props: { readonly trust: readonly string[] }): ReactNode {
  const text = usePluginText();
  return (
    <>
      {props.trust.map((line) => (
        <span key={line} className={line === 'not-official' ? styles.warning : undefined}>
          {text.pick(`trust:${line}`, line)}
        </span>
      ))}
    </>
  );
}

/** 能力一行一条，左边按风险一个红、黄、灰点；新增的标「新增」。 */
export function CapabilityList(props: {
  readonly capabilities: readonly (CapabilityLine & { readonly isNew?: boolean })[];
}): ReactNode {
  const text = usePluginText();
  return (
    <ul className={styles.list}>
      {props.capabilities.map((line, index) => (
        <li key={rowKey(index, line.risk)} data-risk={line.risk}>
          <span
            className={joinClassNames(styles.risk, RISK_CLASSES[line.risk])}
            title={text.pick(`risk:${line.risk}`, line.risk)}
          />
          {text.display(line.text)}
          {line.isNew === true ? (
            <span className={styles.badge}>{text.texts.capabilityNew}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function changeText(text: ReturnType<typeof usePluginText>, item: CardItem): string {
  const template = text.pick(`change:${item.change}`, item.change);
  return formatMessage(template, { version: item.plugin.version, current: item.current ?? '' });
}

// 能力：新装的列全；更新的只列新增的，没变的收成一行（设置定稿第 4.4.7 节）
function ItemCapabilities(props: { readonly item: CardItem }): ReactNode {
  const { item } = props;
  const text = usePluginText();
  const isUpdate = item.change === 'update' || item.change === 'import';
  const fresh = isUpdate ? item.capabilities.filter((line) => line.isNew) : item.capabilities;
  const isAllSame = isUpdate && item.current !== undefined && fresh.length === 0;
  if (isAllSame) {
    return <span className={styles.muted}>{text.texts.capabilitiesSame}</span>;
  }
  return <CapabilityList capabilities={fresh} />;
}

function CardItemBlock(props: {
  readonly item: CardItem;
  readonly isChecked: boolean;
  readonly onCheck: (isChecked: boolean) => void;
}): ReactNode {
  const { item, isChecked, onCheck } = props;
  const text = usePluginText();
  const name = text.display(item.plugin.name);
  const comparison = item.imported?.comparison;
  const isFirstImport = comparison === 'new' && item.plugin.kind === 'personal';
  return (
    <section className={styles.block} aria-label={name} data-plugin-id={item.plugin.id}>
      <div className={styles.row}>
        {item.reason === 'changedTogether' ? (
          <input
            type={CHECKBOX}
            aria-label={name}
            checked={isChecked}
            onChange={(event) => onCheck(event.target.checked)}
          />
        ) : null}
        <strong>{name}</strong>
        <span className={styles.muted}>{changeText(text, item)}</span>
        <span className={styles.badge}>{text.pick(`reason:${item.reason}`, item.reason)}</span>
        {comparison === undefined ? null : (
          <span className={styles.badge}>{text.pick(`comparison:${comparison}`, comparison)}</span>
        )}
      </div>
      {item.imported === undefined ? null : (
        <span className={styles.muted}>
          {formatMessage(text.texts.importedFrom, { path: item.imported.path })}
        </span>
      )}
      {isFirstImport ? <span className={styles.warning}>{text.texts.firstImport}</span> : null}
      <TrustLines trust={item.trust} />
      {item.resets.length === 0 ? null : (
        <span>
          {formatMessage(text.texts.impactResets, {
            what: item.resets.map((reset) => reset.what).join('、'),
          })}
        </span>
      )}
      <ItemCapabilities item={item} />
      {item.changes.length === 0 ? null : (
        <ul className={styles.list}>
          {item.changes.map((change) => (
            <li key={rowKey(change.version, change.commit)}>{change.title}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 确认卡的主按钮：版本过低「强制覆盖」，导入「导入」，退回「回到上一个版本」，更新「更新（n 个）」，别的「安装」。 */
export function confirmLabelOf(
  text: ReturnType<typeof usePluginText>,
  card: ConfirmCard,
  checkedCount: number,
): string {
  const [first] = card.items;
  if (first?.imported?.comparison === 'downgrade') {
    return text.texts['confirm:downgrade'];
  }
  const change = first?.change ?? 'install';
  if (change === 'update') {
    return formatMessage(text.texts['confirm:update'], { count: checkedCount });
  }
  return text.pick(`confirm:${change}`, text.texts['confirm:install']);
}

/** 确认那一步：这个包（一起改过的带勾）→ 影响 → 改了什么 → 能力 → 装不上的原因（设置定稿第 4.4.7 节的顺序）。 */
export function ConfirmCardView(props: {
  readonly card: ConfirmCard;
  readonly unchecked: readonly string[];
  readonly onCheck: (id: string, isChecked: boolean) => void;
}): ReactNode {
  const { card, unchecked, onCheck } = props;
  const text = usePluginText();
  const nameOf = (id: string) => {
    const name = card.items.find((item) => item.plugin.id === id)?.plugin.name;
    return name === undefined ? id : text.display(name);
  };
  const isDowngrade = card.items.some((item) => item.imported?.comparison === 'downgrade');
  return (
    <>
      {isDowngrade ? <span className={styles.warning}>{text.texts.downgradeAsk}</span> : null}
      {card.items.map((item) => (
        <CardItemBlock
          key={item.plugin.id}
          item={item}
          isChecked={!unchecked.includes(item.plugin.id)}
          onCheck={(isChecked) => onCheck(item.plugin.id, isChecked)}
        />
      ))}
      <section className={styles.block} aria-label={text.texts.impactTitle}>
        <h3 className={styles.blockTitle}>{text.texts.impactTitle}</h3>
        <span>{text.texts.impactNoRestart}</span>
        {card.items.some((item) => item.interrupts !== undefined) ? (
          <span className={styles.warning}>{text.texts.impactInterrupts}</span>
        ) : null}
        {card.breaks.length === 0 ? null : (
          <span className={styles.warning}>
            {formatMessage(text.texts.breaksTitle, {
              names: card.breaks.map((each) => text.display(each.name)).join('、'),
            })}
          </span>
        )}
      </section>
      {card.problems.length === 0 ? null : (
        <section className={styles.block} aria-label={text.texts.problemsTitle}>
          <h3 className={styles.blockTitle}>{text.texts.problemsTitle}</h3>
          {card.problems.map(({ id, problem }) => (
            <span key={rowKey(id, problem.code)} className={styles.statusBad}>
              {formatMessage(text.texts.problemLine, {
                name: nameOf(id),
                problem: text.diagnostic(problem),
              })}
            </span>
          ))}
        </section>
      )}
    </>
  );
}
