import { formatMessage, type CapabilityLine } from '@openatelier/sdk';
import { joinClassNames } from '@openatelier/ui';
import type { ReactNode } from 'react';
import type { ConfirmStepView } from '../models/plugin-confirm.ts';
import { rowKey, usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

const CHECKBOX = 'checkbox';

const RISK_CLASSES: Readonly<Record<string, string | undefined>> = {
  high: styles.riskHigh,
  mid: styles.riskMid,
};
// 不是官方插件那一句写黄字（定稿第 4.4.6 节）
const TRUST_CLASSES: Readonly<Record<string, string | undefined>> = {
  'not-official': styles.warning,
};

/** 信任说明，一行一句（设计第 14.5 节）；认不出的原样写。 */
export function TrustLines(props: { readonly trust: readonly string[] }): ReactNode {
  const text = usePluginText();
  return (
    <>
      {props.trust.map((line) => (
        <span key={line} className={TRUST_CLASSES[line]}>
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

type ConfirmPackage = ConfirmStepView['packages'][number];
type Text = ReturnType<typeof usePluginText>;

function changeText(text: Text, item: ConfirmPackage): string {
  const template = text.pick(`change:${item.change}`, item.change);
  return formatMessage(template, { version: item.version, current: item.current ?? '' });
}

function PackageBlock(props: {
  readonly item: ConfirmPackage;
  readonly onCheck: (isChecked: boolean) => void;
}): ReactNode {
  const { item, onCheck } = props;
  const text = usePluginText();
  const name = text.display(item.name);
  return (
    <div className={styles.block} aria-label={name} data-plugin-id={item.id}>
      <div className={styles.row}>
        {item.isCheckable ? (
          <input
            type={CHECKBOX}
            aria-label={name}
            checked={item.isChecked}
            onChange={(event) => onCheck(event.target.checked)}
          />
        ) : null}
        <strong>{name}</strong>
        <span className={styles.muted}>{changeText(text, item)}</span>
        <span className={styles.badge}>{text.pick(`reason:${item.reason}`, item.reason)}</span>
        {item.comparison === undefined ? null : (
          <span className={styles.badge}>
            {text.pick(`comparison:${item.comparison}`, item.comparison)}
          </span>
        )}
      </div>
      {item.importedPath === undefined ? null : (
        <span className={styles.muted}>
          {formatMessage(text.texts.importedFrom, { path: item.importedPath })}
        </span>
      )}
      {item.isFirstImport ? <span className={styles.warning}>{text.texts.firstImport}</span> : null}
    </div>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return (
    <section className={styles.block} aria-label={props.title}>
      <h3 className={styles.blockTitle}>{props.title}</h3>
      {props.children}
    </section>
  );
}

function ImpactSection(props: { readonly impact: ConfirmStepView['impact'] }): ReactNode {
  const { impact } = props;
  const text = usePluginText();
  const breaks = impact.breaks.map((name) => text.display(name)).join('、');
  return (
    <Section title={text.texts.impactTitle}>
      <span>{text.texts.impactNoRestart}</span>
      {impact.shouldReloadUi ? (
        <span className={styles.warning}>{text.texts.impactReloadsUi}</span>
      ) : null}
      {impact.isInterrupting ? (
        <span className={styles.warning}>{text.texts.impactInterrupts}</span>
      ) : null}
      {impact.resets.length === 0 ? null : (
        <span>{formatMessage(text.texts.impactResets, { what: impact.resets.join('、') })}</span>
      )}
      {breaks === '' ? null : (
        <span className={styles.warning}>
          {formatMessage(text.texts.breaksTitle, { names: breaks })}
        </span>
      )}
    </Section>
  );
}

function ChangesSection(props: { readonly changes: ConfirmStepView['changes'] }): ReactNode {
  const text = usePluginText();
  if (props.changes.length === 0) {
    return null;
  }
  return (
    <Section title={text.texts.changesTitle}>
      {props.changes.map((each) => (
        <div key={each.id}>
          <strong>{text.display(each.name)}</strong>
          <ul className={styles.list}>
            {each.changes.map((change) => (
              <li key={rowKey(change.version, change.commit)}>{change.title}</li>
            ))}
          </ul>
        </div>
      ))}
    </Section>
  );
}

function CapabilitiesSection(props: {
  readonly capabilities: ConfirmStepView['capabilities'];
}): ReactNode {
  const text = usePluginText();
  return (
    <Section title={text.texts.capabilitiesTitle}>
      {props.capabilities.map((each) => (
        <div key={each.id} className={styles.block} data-plugin-id={each.id}>
          <strong>{text.display(each.name)}</strong>
          <TrustLines trust={each.trust} />
          {each.isAllSame ? (
            <span className={styles.muted}>{text.texts.capabilitiesSame}</span>
          ) : (
            <CapabilityList capabilities={each.lines} />
          )}
        </div>
      ))}
    </Section>
  );
}

function RequirementsSection(props: { readonly problems: ConfirmStepView['problems'] }): ReactNode {
  const text = usePluginText();
  return (
    <Section title={text.texts.requirements}>
      {props.problems.length === 0 ? (
        <span className={styles.muted}>{text.texts.requirementsAllMet}</span>
      ) : null}
      {props.problems.map(({ id, name, problem }) => (
        <span key={rowKey(id, problem.code)} className={styles.statusBad}>
          {formatMessage(text.texts.problemLine, {
            name: text.display(name),
            problem: text.diagnostic(problem),
          })}
        </span>
      ))}
    </Section>
  );
}

/** 确认那一步（设置定稿第 4.4.7 节的顺序）：这个包 → 一起改过的 → 影响 → 改了什么 → 能力 → 要求。 */
export function ConfirmCardView(props: {
  readonly confirm: ConfirmStepView;
  readonly onCheck: (id: string, isChecked: boolean) => void;
}): ReactNode {
  const { confirm, onCheck } = props;
  const text = usePluginText();
  return (
    <>
      {confirm.isDowngrade ? (
        <span className={styles.warning}>{text.texts.downgradeAsk}</span>
      ) : null}
      <Section title={text.texts.packageTitle}>
        {confirm.packages.map((item) => (
          <PackageBlock
            key={item.id}
            item={item}
            onCheck={(isChecked) => onCheck(item.id, isChecked)}
          />
        ))}
      </Section>
      {confirm.together.length === 0 ? null : (
        <Section title={text.texts.togetherTitle}>
          {confirm.together.map((item) => (
            <PackageBlock
              key={item.id}
              item={item}
              onCheck={(isChecked) => onCheck(item.id, isChecked)}
            />
          ))}
        </Section>
      )}
      <ImpactSection impact={confirm.impact} />
      <ChangesSection changes={confirm.changes} />
      <CapabilitiesSection capabilities={confirm.capabilities} />
      <RequirementsSection problems={confirm.problems} />
    </>
  );
}

/** 确认那一步的主按钮：强制覆盖、导入、回到上一个版本、更新（n 个）、安装。 */
export function confirmLabelOf(
  text: Text,
  confirm: Pick<ConfirmStepView, 'label' | 'checkedCount'>,
): string {
  return formatMessage(text.texts[`confirm:${confirm.label}`], { count: confirm.checkedCount });
}
