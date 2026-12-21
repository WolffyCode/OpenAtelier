/** `oaFileIcons` namespace dictionaries: the row of the general settings that chooses a file icon theme. */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Every dictionary, as the locale service takes them. */
export const dictionaries = {
  zh: { title: '文件图标' },
  en: { title: 'File icons' },
  ja: { title: 'ファイルアイコン' },
  es: { title: 'Iconos de archivo' },
  fr: { title: 'Icônes de fichiers' },
  de: { title: 'Dateisymbole' },
  ru: { title: 'Значки файлов' },
  pt: { title: 'Ícones de arquivo' },
} satisfies Record<string, Record<'title', string>>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The choice of a file icon theme. */
    oaFileIcons: 'title'
  }
}
