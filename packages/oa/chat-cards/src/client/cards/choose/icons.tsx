/** The icons an agent can name for an option. */
import type { ReactNode } from 'react'
import {
  IconLayersOutlineRegular, IconEyeOffOutlineRegular, IconEyeOutlineRegular, IconCodeOutlineRegular,
  IconDatabaseOutlineRegular, IconGlobeOutlineRegular, IconClockOutlineRegular, IconGaugeOutlineRegular,
  IconShieldOutlineRegular, IconTerminalOutlineRegular, IconFolderOpenOutlineRegular, IconSearchOutlineRegular,
  IconEditOutlineRegular, IconBranchOutlineRegular, IconUserOutlineRegular, IconSettingsOutlineRegular,
  IconTableGridOutlineRegular, IconFlatListOutlineRegular, IconLinkOutlineRegular, IconKeyboardOutlineRegular,
  IconGoalOutlineRegular, IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'

const SIZE = 20
const ICONS: Readonly<Record<string, ReactNode>> = {
  layers: <IconLayersOutlineRegular size={SIZE} />,
  hide: <IconEyeOffOutlineRegular size={SIZE} />,
  show: <IconEyeOutlineRegular size={SIZE} />,
  code: <IconCodeOutlineRegular size={SIZE} />,
  data: <IconDatabaseOutlineRegular size={SIZE} />,
  web: <IconGlobeOutlineRegular size={SIZE} />,
  time: <IconClockOutlineRegular size={SIZE} />,
  speed: <IconGaugeOutlineRegular size={SIZE} />,
  safe: <IconShieldOutlineRegular size={SIZE} />,
  terminal: <IconTerminalOutlineRegular size={SIZE} />,
  folder: <IconFolderOpenOutlineRegular size={SIZE} />,
  search: <IconSearchOutlineRegular size={SIZE} />,
  edit: <IconEditOutlineRegular size={SIZE} />,
  branch: <IconBranchOutlineRegular size={SIZE} />,
  user: <IconUserOutlineRegular size={SIZE} />,
  settings: <IconSettingsOutlineRegular size={SIZE} />,
  table: <IconTableGridOutlineRegular size={SIZE} />,
  list: <IconFlatListOutlineRegular size={SIZE} />,
  link: <IconLinkOutlineRegular size={SIZE} />,
  keyboard: <IconKeyboardOutlineRegular size={SIZE} />,
  goal: <IconGoalOutlineRegular size={SIZE} />,
  refresh: <IconRefreshOutlineRegular size={SIZE} />,
}

/**
 * Find the icon of an option.
 * @param icon - the name the agent gave.
 * @param name - the option's name.
 * @returns the icon; the first letter of the name when there is no such icon.
 */
export function optionIcon(icon: string | undefined, name: string): ReactNode {
  const known = icon !== undefined && Object.hasOwn(ICONS, icon) ? ICONS[icon] : undefined
  return known ?? Array.from(name)[0]?.toUpperCase()
}
