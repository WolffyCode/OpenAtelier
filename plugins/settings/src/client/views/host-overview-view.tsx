import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  Button,
  SettingsNotice,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  useDisplayText,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import { HOST_OVERVIEW_ROWS, type createHostOverviewModel } from '../models/host-overview.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import { usePluginText } from './plugin-text.ts';

type OverviewHandle = ModelHandleOf<ReturnType<typeof createHostOverviewModel>>;

const WARNING = 'warning';

/** 连接和版本：本机那句、版本（跟软件不一样时带「去更新」）、以安全模式起的。 */
function ConnectionAndVersion(props: { readonly model: OverviewHandle }): ReactNode {
  const { overview, isSameVersion, revealed } = useModelState(props.model);
  const text = useText(messages);
  return (
    <SettingsSection title={text.hostConnection}>
      <SettingsRow
        title={text.hostLocalConnection}
        revealCount={revealCountOf(revealed, HOST_OVERVIEW_ROWS.connection)}
      />
      {overview === undefined ? null : (
        <SettingsRow
          title={formatMessage(text.hostVersion, { version: overview.version })}
          description={isSameVersion ? text.hostVersionSame : undefined}
          revealCount={revealCountOf(revealed, HOST_OVERVIEW_ROWS.version)}
        >
          <Button onClick={() => void props.model.dispatch('openAbout', {})}>
            {text.hostGoUpdate}
          </Button>
        </SettingsRow>
      )}
      {overview?.isSafeMode === true ? (
        <SettingsNotice tone={WARNING} text={text.hostSafeMode} />
      ) : null}
    </SettingsSection>
  );
}

/** 这台主机上跑着的后台：每个一行，点了开到它在「界面插件」里的详情。 */
function Backends(props: { readonly model: OverviewHandle }): ReactNode {
  const { backends } = useModelState(props.model);
  const text = useText(messages);
  const displayText = useDisplayText();
  const pluginText = usePluginText();
  return (
    <SettingsSection title={text.hostBackends}>
      {backends.length === 0 ? <SettingsRow title={text.hostNoBackends} /> : null}
      {backends.map((backend) => (
        <SettingsRow
          key={backend.id}
          title={displayText(backend.name)}
          description={formatMessage(text.hostBackendState, {
            version: backend.version,
            state: pluginText.status(backend.status),
          })}
        >
          <Button onClick={() => void props.model.dispatch('openBackend', { id: backend.id })}>
            {text.hostOpenBackend}
          </Button>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}

/** 「主机 › 概览」（需求 0288）：连接和版本、跑着的后台、数据目录、操作；页名在目录条上（需求 0287）。 */
export function HostOverviewView(props: ViewProps<OverviewHandle>): ReactNode {
  const { model } = props;
  const { overview, canRevealData, failure, revealed } = useModelState(model);
  const text = useText(messages);
  return (
    <SettingsPane>
      {failure === null ? null : <SettingsNotice tone={WARNING} text={failure} />}
      <ConnectionAndVersion model={model} />
      <Backends model={model} />
      <SettingsSection title={text.hostData}>
        <SettingsRow
          title={text.hostDataDirectory}
          description={overview?.dataDirectory}
          revealCount={revealCountOf(revealed, HOST_OVERVIEW_ROWS.dataDirectory)}
        >
          {canRevealData ? (
            <Button onClick={() => void model.dispatch('revealData', {})}>
              {text.hostRevealData}
            </Button>
          ) : null}
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title={text.hostActions}>
        <SettingsRow
          title={text.hostCopyDiagnostics}
          revealCount={revealCountOf(revealed, HOST_OVERVIEW_ROWS.diagnostics)}
        >
          <Button onClick={() => void model.dispatch('copyDiagnostics', {})}>
            {text.hostCopyDiagnostics}
          </Button>
        </SettingsRow>
        <SettingsRow title={text.hostRestartLater} />
      </SettingsSection>
    </SettingsPane>
  );
}
