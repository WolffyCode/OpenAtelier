import {
  formatMessage,
  isPluginServiceName,
  PLUGIN_SERVICES,
  type ModelHandleOf,
} from '@openatelier/sdk';
import {
  Button,
  SettingsNotice,
  SettingsPane,
  SettingsTitle,
  useDisplayText,
  useModelState,
  useText,
  VersionTag,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { PluginDetail } from '../models/plugin-data.ts';
import type { pluginDetailModel } from '../models/plugins.ts';
import { useAlertLines, usePluginText } from './plugin-text.ts';
import { ActionFailureNotice, PluginIcon, StateText } from './plugins-view.tsx';
import styles from './plugins-view.module.css';

type DetailHandle = ModelHandleOf<typeof pluginDetailModel>;

const ENTRY_SEPARATOR = ' · ';

function Fact(props: { readonly label: string; readonly children: ReactNode }): ReactNode {
  return (
    <div className={styles.fact}>
      <dt>{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

function ServiceTags(props: { readonly services: readonly string[] }): ReactNode {
  const display = useDisplayText();
  return props.services.map((service) => (
    <span key={service} className={styles.tag}>
      {isPluginServiceName(service) ? display(PLUGIN_SERVICES[service].title) : service}
    </span>
  ));
}

// 只画有数据的行：没有的（只有后台半的插件没有接口级别、没有会加的东西）整行不画
function Facts(props: { readonly detail: PluginDetail }): ReactNode {
  const { detail } = props;
  const text = useText(messages);
  const { kindLabel, stateLabel } = usePluginText();
  const adds = detail.addedKinds
    .map(({ kind, count }) => formatMessage(text.addsEntry, { label: kindLabel(kind), count }))
    .join(ENTRY_SEPARATOR);
  return (
    <dl className={styles.facts}>
      {detail.version === '' ? null : (
        <Fact label={text.detailVersion}>
          <VersionTag version={detail.version} appChannel={detail.appChannel} />
          {detail.isAheadOfApp ? (
            <span className={styles.note}>
              {formatMessage(text.detailAheadOfApp, { channel: detail.appChannel })}
            </span>
          ) : null}
        </Fact>
      )}
      {detail.requiredApi === undefined ? null : (
        <Fact label={text.detailApi}>
          {formatMessage(text.apiLevels, {
            required: detail.requiredApi,
            available: detail.appApi,
          })}
        </Fact>
      )}
      {detail.addedKinds.length === 0 ? null : <Fact label={text.detailAdds}>{adds}</Fact>}
      {detail.services.length === 0 ? null : (
        <Fact label={text.detailServices}>
          <ServiceTags services={detail.services} />
        </Fact>
      )}
      {detail.source === null ? null : (
        <Fact label={text.detailSource}>
          {detail.source === 'bundled' ? text.sourceBundled : text.sourceLocal}
        </Fact>
      )}
      {detail.halves === null ? null : (
        <Fact label={text.detailHalves}>
          {formatMessage(text.halvesState, {
            client: stateLabel(detail.halves.client),
            host: stateLabel(detail.halves.host),
          })}
        </Fact>
      )}
    </dl>
  );
}

function Alerts(props: { readonly detail: PluginDetail }): ReactNode {
  const alertLines = useAlertLines();
  return props.detail.alerts.map((alert) => (
    <SettingsNotice
      key={alert.kind}
      tone={alert.kind === 'failed' ? 'danger' : 'warning'}
      text={
        <div className={styles.alertLines}>
          {alertLines(alert).map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      }
    />
  ));
}

function Actions(props: {
  readonly detail: PluginDetail;
  readonly model: DetailHandle;
}): ReactNode {
  const { detail, model } = props;
  const text = useText(messages);
  const { reloadBlockText } = usePluginText();
  return (
    <div className={styles.actions}>
      {detail.isLocked ? null : (
        <Button
          disabled={!detail.canToggle}
          onClick={() => void model.dispatch('setEnabled', { isEnabled: !detail.isOn })}
        >
          {detail.isOn ? text.actionDisable : text.actionEnable}
        </Button>
      )}
      <Button disabled={!detail.canReload} onClick={() => void model.dispatch('reload', {})}>
        {text.actionReload}
      </Button>
      {detail.reloadBlock === null ? null : (
        <span className={styles.note}>{reloadBlockText(detail.reloadBlock)}</span>
      )}
    </div>
  );
}

/**
 * 一个插件的详情卡：名字、id、状态和角色；失败、不兼容、停用时顶上写原因；版本、接口级别、会加的东西、用到的服务、
 * 来源；停用或启用、重新加载。
 */
export function PluginDetailView(props: ViewProps<DetailHandle>): ReactNode {
  const { detail, failure } = useModelState(props.model);
  const text = useText(messages);
  const display = useDisplayText();
  const { roleLabel } = usePluginText();
  if (detail === null) {
    return (
      <SettingsPane>
        <SettingsTitle title={text.pluginGone} />
      </SettingsPane>
    );
  }
  return (
    <SettingsPane>
      <div className={styles.hero}>
        <PluginIcon icon={detail.icon} isLarge />
        <div className={styles.heroText}>
          <h2 className={styles.heroName}>{display(detail.name)}</h2>
          <div className={styles.heroId}>{detail.id}</div>
        </div>
        <div className={styles.heroSide}>
          <StateText state={detail.state} />
          <span>{roleLabel(detail.role)}</span>
        </div>
      </div>
      <Alerts detail={detail} />
      <ActionFailureNotice failure={failure} />
      <Facts detail={detail} />
      <Actions detail={detail} model={props.model} />
    </SettingsPane>
  );
}
