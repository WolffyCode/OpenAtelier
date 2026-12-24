/** Identifiers and paths shared by desktop entry points. */
export type DesktopChannel = 'release' | 'beta' | 'alpha' | 'dev'
export interface DesktopIdentity {
  readonly channel: DesktopChannel
  readonly appName: string
  readonly documentsFolder: string
  readonly productName: string
  readonly productVersion: string
  readonly appId: string
  readonly protocol: string
  readonly copyright: string
  readonly welcomeBrand: string
  readonly icon: string
  readonly macIcon: string
  readonly portBase: number | undefined
  readonly developmentRoot: string | undefined
}
export interface DesktopPaths {
  readonly root: string
  readonly home: string
  readonly userData: string
  readonly logs: string
  readonly documents: string | undefined
}
export function desktopIdentity(channel?: string, appRoot?: string): DesktopIdentity
export const REPOSITORY_URL: string
export function desktopUpdateFeedUrl(channel: string | undefined, target: string): string
export function desktopPaths(identity: DesktopIdentity, home: string, override?: string): DesktopPaths
export function initializeDesktopRoot(identity: DesktopIdentity, paths: DesktopPaths, version: string): void
export function configureDesktopEnvironment(environment: Record<string, string | undefined>, identity: DesktopIdentity, paths: DesktopPaths, version: string): void
