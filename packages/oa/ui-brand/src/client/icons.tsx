/**
 * The one icon table of OpenAtelier (G4, S8 图标.html): every interface icon by its S8 name, so cards, menus, bars and
 * overlays draw the same set and no package keeps its own copy. Names with a slash are IntelliJ Platform expui icons
 * (OpenIDEA's own under `oi/`, see packages/oa/NOTICE); the rest are ours, drawn on the same rules. The kind glyphs
 * `g-*` are on a 24 grid for the grid tiles and tabs; `sync-cards` and `zoom-locked` on a 12 grid; the rest on 16.
 * Icons draw in `currentColor`, except the expui status, node and file type icons, the disconnected backend and the
 * conversation bubble, which keep their own colors as S8 and S9 show them. The parts that keep v1's look draw v1's
 * icons, `lucide/*` and the CLI marks `cli/*`, from the same table (v1-icons.tsx).
 * @module
 */
import type { ReactNode, SVGProps } from 'react'
import { LUCIDE_ROOT, V1_DRAWINGS, v1LineWidth } from './v1-icons.tsx'

interface IconDrawing {
  /** The grid the icon is drawn on, its size unless asked otherwise. */
  readonly grid: number
  /** Attributes every part of the icon shares. */
  readonly root: SVGProps<SVGSVGElement>
  readonly body: ReactNode
  /** The stroke width, in grid units, for the size it is drawn at; without it the line scales with the icon. */
  readonly lineWidth?: (pixels: number) => number
}

/* jscpd:ignore-start */
/** How the four arrows are stroked: a 1px line, round ends and joins. */
const ARROW_ROOT: SVGProps<SVGSVGElement> = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }

const DRAWINGS = {
  'general/expandAll': {
    grid: 16, root: { fill: 'none' },
    body: <path d='M4.5 5.5L8 2L11.5 5.5 M4.5 10.5L8 14L11.5 10.5' stroke='currentColor' strokeLinecap='round' strokeLinejoin='round' />,
  },
  'general/collapseAll': {
    grid: 16, root: { fill: 'none' },
    body: <path d='M4.5 2.5L8 6L11.5 2.5 M4.5 13.5L8 10L11.5 13.5' stroke='currentColor' strokeLinecap='round' strokeLinejoin='round' />,
  },
  'general/pin': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M6.48057 5.70711L6.26727 7.20016C6.19763 7.68767 5.90122 8.07205 5.53634 8.29289C4.78518 8.74751 4.39847 9.41436 4.19857 10H11.8015C11.6016 9.41434 11.2149 8.74746 10.4637 8.29284C10.0988 8.07201 9.80236 7.68762 9.73272 7.20009L9.51943 5.70711C9.39072 4.80611 10.0899 4 11 4V3L5 3V4C5.91014 4 6.60928 4.80611 6.48057 5.70711ZM5.27732 7.05873C5.25463 7.2176 5.15585 7.35428 5.01856 7.43737C3.84968 8.14481 3.35768 9.22759 3.15058 10.0138C3.0099 10.5478 3.44776 11 4.00005 11H12C12.5523 11 12.9902 10.5478 12.8495 10.0138C12.6424 9.22757 12.1504 8.14475 10.9814 7.43732C10.8442 7.35423 10.7454 7.21754 10.7227 7.05867L10.5094 5.56569C10.4667 5.26712 10.6984 5 11 5C11.5523 5 12 4.55228 12 4V3C12 2.44772 11.5523 2 11 2H5C4.44772 2 4 2.44772 4 3V4C4 4.55228 4.44772 5 5 5C5.3016 5 5.53327 5.26712 5.49062 5.56569L5.27732 7.05873Z' fill='currentColor' /><path d='M7.5 11H8.5V14.5C8.5 14.7761 8.27614 15 8 15V15C7.72386 15 7.5 14.7761 7.5 14.5V11Z' fill='currentColor' /></> },
  'pin-filled': { grid: 16, root: { fill: 'none' }, body: <><path fill='currentColor' d='M5 2h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1 .5.5 0 0 0-.49.57l.21 1.49a.5.5 0 0 0 .24.36c1.17.71 1.66 1.79 1.87 2.58.14.53-.3.99-.85.99H4c-.55 0-.99-.46-.85-.99.21-.79.7-1.87 1.87-2.58a.5.5 0 0 0 .24-.36l.21-1.49A.5.5 0 0 0 5 5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z' /><path fill='currentColor' d='M7.5 11h1v3.5a.5.5 0 0 1-1 0z' /></> },
  'link-chain': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M6.9 9.1 9.1 6.9' /><path d='M8.2 4.3 9.3 3.2a2.75 2.75 0 0 1 3.9 3.9l-1.1 1.1' /><path d='M7.8 11.7 6.7 12.8a2.75 2.75 0 0 1-3.9-3.9l1.1-1.1' /></> },
  'unlink': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M8.2 4.3 9.3 3.2a2.75 2.75 0 0 1 3.9 3.9l-1.1 1.1' /><path d='M7.8 11.7 6.7 12.8a2.75 2.75 0 0 1-3.9-3.9l1.1-1.1' /><path d='M10.6 10.6 12.4 12.4M3.6 3.6l1.8 1.8' /></> },
  'general/add': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M7.5 1C7.77614 1 8 1.22386 8 1.5V7H13.5C13.7761 7 14 7.22386 14 7.5C14 7.77614 13.7761 8 13.5 8H8V13.5C8 13.7761 7.77614 14 7.5 14C7.22386 14 7 13.7761 7 13.5V8H1.5C1.22386 8 1 7.77614 1 7.5C1 7.22386 1.22386 7 1.5 7H7V1.5C7 1.22386 7.22386 1 7.5 1Z' fill='currentColor' /></> },
  'max-arrows': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M9.5 6.5 13 3M9.8 3H13v3.2M6.5 9.5 3 13M3 9.8V13h3.2' /></> },
  'restore-arrows': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M13 3 9.5 6.5M9.5 3.3v3.2h3.2M3 13l3.5-3.5M3.3 9.5h3.2v3.2' /></> },
  'general/close': { grid: 16, root: { fill: 'none' }, body: <><path d='M3.5 12.5L12.5 3.5M12.5 12.5L3.5 3.5' stroke='currentColor' strokeLinecap='round' /></> },
  'general/search': { grid: 16, root: { fill: 'none' }, body: <><circle cx='7' cy='7' r='4.5' stroke='currentColor' /><path d='M10.1992 10.2002L13.4992 13.4961' stroke='currentColor' strokeLinecap='round' /></> },
  'general/settings': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M3.22655 4.36961C2.92233 4.76924 2.66735 5.20781 2.47037 5.67626L3.30992 7.0943C3.6406 7.65283 3.6406 8.34718 3.30992 8.9057L2.47037 10.3237C2.66736 10.7922 2.92233 11.2308 3.22656 11.6304L4.87261 11.6124C5.52165 11.6053 6.12297 11.9524 6.44133 12.5181L7.24899 13.953C7.49593 13.984 7.74792 14 8.00408 14C8.2602 14 8.51214 13.984 8.75904 13.9531L9.56671 12.5181C9.88507 11.9524 10.4864 11.6053 11.1354 11.6124L12.7816 11.6304C13.0858 11.2308 13.3408 10.7923 13.5377 10.3239L12.6981 8.9057C12.3674 8.34718 12.3674 7.65283 12.6981 7.0943L13.5377 5.67613C13.3408 5.20773 13.0858 4.76921 12.7816 4.36961L11.1354 4.38764C10.4864 4.39475 9.88507 4.04758 9.56671 3.48194L8.75904 2.04693C8.51214 2.01599 8.2602 2 8.00408 2C7.74792 2 7.49594 2.016 7.24899 2.04695L6.44133 3.48194C6.12297 4.04758 5.52165 4.39475 4.87261 4.38764L3.22655 4.36961ZM10.655 8.00001C10.655 9.46412 9.46811 10.651 8.004 10.651C6.5399 10.651 5.353 9.46412 5.353 8.00001C5.353 6.53591 6.5399 5.34902 8.004 5.34902C9.46811 5.34902 10.655 6.53591 10.655 8.00001ZM4.88356 3.3877C5.16752 3.39081 5.4306 3.23892 5.56988 2.99146L6.43817 1.44875C6.54914 1.25159 6.7401 1.1101 6.96387 1.07676C7.30327 1.0262 7.65062 1 8.00408 1C8.3575 1 8.7048 1.02619 9.04414 1.07674C9.26792 1.11007 9.45889 1.25157 9.56986 1.44873L10.4382 2.99146C10.5774 3.23892 10.8405 3.39081 11.1245 3.3877L12.8938 3.36832C13.1196 3.36585 13.3372 3.46012 13.4781 3.63661C13.9099 4.17766 14.2632 4.78416 14.5207 5.43884C14.6034 5.6491 14.5763 5.88489 14.4612 6.07931L13.5586 7.60376C13.4139 7.84811 13.4139 8.15189 13.5586 8.39625L14.4612 9.92069C14.5763 10.1151 14.6034 10.3509 14.5207 10.5612C14.2632 11.2158 13.9099 11.8223 13.4781 12.3634C13.3372 12.5399 13.1196 12.6342 12.8938 12.6317L11.1245 12.6123C10.8405 12.6092 10.5774 12.7611 10.4382 13.0085L9.56986 14.5513C9.45889 14.7484 9.26792 14.8899 9.04414 14.9233C8.7048 14.9738 8.3575 15 8.00408 15C7.65062 15 7.30327 14.9738 6.96387 14.9232C6.7401 14.8899 6.54914 14.7484 6.43817 14.5512L5.56988 13.0085C5.4306 12.7611 5.16752 12.6092 4.88356 12.6123L3.1144 12.6317C2.8886 12.6342 2.67096 12.5399 2.5301 12.3634C2.09822 11.8223 1.74489 11.2158 1.48738 10.561C1.40469 10.3508 1.43184 10.115 1.54695 9.92057L2.44942 8.39625C2.5941 8.15189 2.5941 7.84811 2.44942 7.60376L1.54695 6.07944C1.43184 5.88502 1.40469 5.64924 1.48738 5.43898C1.74489 4.78425 2.09822 4.1777 2.53009 3.63661C2.67096 3.46012 2.8886 3.36585 3.1144 3.36832L4.88356 3.3877ZM9.655 8.00001C9.655 8.91183 8.91582 9.65101 8.004 9.65101C7.09218 9.65101 6.353 8.91183 6.353 8.00001C6.353 7.08819 7.09218 6.34902 8.004 6.34902C8.91582 6.34902 9.655 7.08819 9.655 8.00001Z' fill='currentColor' /></> },
  'oi/general/layers': { grid: 16, root: { fill: 'none' }, body: <><path d='M8 2L13.5 4.75L8 7.5L2.5 4.75L8 2Z' stroke='currentColor' strokeLinejoin='round' /><path d='M2.5 7.5L8 10.25L13.5 7.5M2.5 10.25L8 13L13.5 10.25' stroke='currentColor' strokeLinecap='round' strokeLinejoin='round' /></> },
  'general/chevronDown': { grid: 16, root: { fill: 'none' }, body: <><path d='M11.5 6.25L8 9.75L4.5 6.25' stroke='currentColor' strokeLinecap='round' /></> },
  'general/chevronUp': { grid: 16, root: { fill: 'none' }, body: <><path d='M4.5 9.75L8 6.25L11.5 9.75' stroke='currentColor' strokeLinecap='round' /></> },
  'general/moreHorizontal': { grid: 16, root: { fill: 'none' }, body: <><circle cx='3' cy='8' r='1' transform='rotate(-90 3 8)' fill='currentColor' /><circle cx='8' cy='8' r='1' transform='rotate(-90 8 8)' fill='currentColor' /><circle cx='13' cy='8' r='1' transform='rotate(-90 13 8)' fill='currentColor' /></> },
  'general/copy': { grid: 16, root: { fill: 'none' }, body: <><rect x='2.5' y='3.5' width='9' height='10' rx='1.5' stroke='currentColor' /><rect x='5' y='6' width='4' height='1' rx='0.5' fill='currentColor' /><rect x='5' y='8' width='4' height='1' rx='0.5' fill='currentColor' /><rect x='5' y='10' width='4' height='1' rx='0.5' fill='currentColor' /><path fillRule='evenodd' clipRule='evenodd' d='M11.0017 2H11.5998C12.373 2 12.9998 2.6268 12.9998 3.4V3.91081C13.0011 3.94038 13.0017 3.97011 13.0017 4V11.5482C13.6063 11.1124 13.9998 10.4021 13.9998 9.6V3.4C13.9998 2.07452 12.9253 1 11.5998 1H6.39978C5.59677 1 4.88587 1.39437 4.4502 2H6.39978H11.0017Z' fill='currentColor' /></> },
  'nodes/folder': { grid: 16, root: { fill: 'none' }, body: <><path d='M8.10584 4.34613L8.25344 4.5H8.46667H13C13.8284 4.5 14.5 5.17157 14.5 6V12.1333C14.5 12.9529 13.932 13.5 13.3667 13.5H2.63333C2.06804 13.5 1.5 12.9529 1.5 12.1333V3.86667C1.5 3.04707 2.06804 2.5 2.63333 2.5H6.1217C6.25792 2.5 6.38824 2.55557 6.48253 2.65387L8.10584 4.34613Z' fill='#43454A' stroke='#CED0D6' /></> },
  'general/edit': { grid: 16, root: { fill: 'none' }, body: <><path d='M11.5973 7.65471L13.6882 5.56049C14.1053 5.15406 14.1003 4.49602 13.6948 4.08627L12.0267 2.3136L12.0224 2.30932C11.6123 1.90004 10.942 1.89327 10.5331 2.31079L8.3867 4.44406M11.5973 7.65471L8.3867 4.44406M11.5973 7.65471L5.74041 13.5H2.50036L2.5 10.32L8.3867 4.44406' stroke='currentColor' strokeMiterlimit='10' /></> },
  'general/splitVertically': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M8.5 3H12C12.5523 3 13 3.44772 13 4V12C13 12.5523 12.5523 13 12 13H8.5V3ZM7.5 2H8.5H12C13.1046 2 14 2.89543 14 4V12C14 13.1046 13.1046 14 12 14H8.5H7.5H4C2.89543 14 2 13.1046 2 12V4C2 2.89543 2.89543 2 4 2H7.5ZM7.5 13H4C3.44772 13 3 12.5523 3 12V4C3 3.44772 3.44772 3 4 3H7.5V13Z' fill='currentColor' /></> },
  'oi/general/archive': { grid: 16, root: { fill: 'none' }, body: <><rect x='2' y='3' width='12' height='3' rx='1' stroke='currentColor' /><path d='M3 6v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 8.5h3' stroke='currentColor' strokeLinecap='round' /></> },
  'general/locate': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M8.5 5V2.02054C11.4149 2.26101 13.739 4.5851 13.9795 7.5H11C10.7239 7.5 10.5 7.72386 10.5 8C10.5 8.27614 10.7239 8.5 11 8.5H13.9795C13.739 11.4149 11.4149 13.739 8.5 13.9795V11C8.5 10.7239 8.27614 10.5 8 10.5C7.72386 10.5 7.5 10.7239 7.5 11V13.9795C4.5851 13.739 2.26101 11.4149 2.02054 8.5H5C5.27614 8.5 5.5 8.27614 5.5 8C5.5 7.72386 5.27614 7.5 5 7.5H2.02054C2.26101 4.5851 4.5851 2.26101 7.5 2.02054V5C7.5 5.27614 7.72386 5.5 8 5.5C8.27614 5.5 8.5 5.27614 8.5 5ZM1 8C1 4.13401 4.13401 1 8 1C11.866 1 15 4.13401 15 8C15 11.866 11.866 15 8 15C4.13401 15 1 11.866 1 8Z' fill='currentColor' /></> },
  'general/history': { grid: 16, root: { fill: 'none' }, body: <><circle cx='8' cy='8' r='6.5' stroke='currentColor' /><path d='M8 5V8L10.5 9.5' stroke='currentColor' strokeLinecap='round' strokeLinejoin='round' /></> },
  'general/undo': { grid: 16, root: { fill: 'none' }, body: <><path d='M1.62632 9.66782C1.44286 9.87421 1.46145 10.1902 1.66785 10.3737C1.87424 10.5572 2.19027 10.5386 2.37373 10.3322L1.62632 9.66782ZM14 10.5C14 10.7761 14.2239 11 14.5 11C14.7761 11 15 10.7761 15 10.5H14ZM2 7.5C2 7.22386 1.77614 7 1.5 7C1.22386 7 1 7.22386 1 7.5H2ZM1.5 10.5H1V11H1.5V10.5ZM4.5 11C4.77614 11 5 10.7761 5 10.5C5 10.2239 4.77614 10 4.5 10V11ZM2.00003 10C2.37373 10.3322 2.37368 10.3322 2.37364 10.3323C2.37364 10.3323 2.37362 10.3323 2.37363 10.3323C2.37366 10.3323 2.37375 10.3322 2.37389 10.332C2.37419 10.3317 2.37473 10.3311 2.3755 10.3302C2.37705 10.3285 2.37955 10.3257 2.38299 10.3219C2.38987 10.3142 2.40049 10.3025 2.41472 10.287C2.44318 10.2558 2.48606 10.2094 2.54224 10.15C2.65466 10.0309 2.82016 9.85969 3.03001 9.65366C3.45029 9.24102 4.04545 8.69176 4.74568 8.14375C6.17384 7.02606 7.93178 6 9.50003 6V5C7.56827 5 5.57621 6.22394 4.12937 7.35625C3.39211 7.93324 2.76851 8.50898 2.32942 8.94009C2.10958 9.15594 1.93524 9.33626 1.81523 9.46333C1.75521 9.52688 1.70873 9.57717 1.67689 9.61197C1.66096 9.62938 1.6487 9.64292 1.64023 9.65231C1.63599 9.65701 1.6327 9.66068 1.63038 9.66327C1.62922 9.66457 1.6283 9.6656 1.62762 9.66636C1.62728 9.66674 1.627 9.66705 1.62679 9.66729C1.62668 9.66742 1.62656 9.66755 1.62651 9.66761C1.62641 9.66772 1.62632 9.66782 2.00003 10ZM9.50003 6C10.6625 6 11.5012 6.28919 12.1133 6.69727C12.7285 7.10745 13.1449 7.65792 13.4278 8.22361C13.7116 8.79125 13.856 9.36494 13.9287 9.80095C13.9648 10.0178 13.9827 10.1974 13.9915 10.3208C13.9959 10.3824 13.998 10.4298 13.9991 10.4605C13.9996 10.4759 13.9998 10.487 13.9999 10.4937C14 10.4971 14 10.4993 14 10.5003C14 10.5009 14 10.5011 14 10.5011C14 10.501 14 10.5009 14 10.5008C14 10.5007 14 10.5005 14 10.5004C14 10.5002 14 10.5 14.5 10.5C15 10.5 15 10.4997 15 10.4995C15 10.4993 15 10.499 15 10.4988C15 10.4983 15 10.4978 15 10.4971C15 10.4959 15 10.4943 15 10.4924C14.9999 10.4887 14.9999 10.4837 14.9998 10.4776C14.9996 10.4654 14.9992 10.4485 14.9985 10.4272C14.9971 10.3847 14.9943 10.3246 14.989 10.2495C14.9782 10.0995 14.9571 9.88848 14.9151 9.63655C14.8315 9.13506 14.6634 8.45875 14.3222 7.77639C13.9801 7.09208 13.459 6.39255 12.668 5.86523C11.8739 5.33581 10.8375 5 9.50003 5V6ZM1 7.5V10.5H2V7.5H1ZM1.5 11H4.5V10H1.5V11Z' fill='currentColor' /></> },
  'general/delete': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M7 2H9C9.55228 2 10 2.44772 10 3H6C6 2.44772 6.44772 2 7 2ZM5 3C5 1.89543 5.89543 1 7 1H9C10.1046 1 11 1.89543 11 3H13C13.5523 3 14 3.44772 14 4V5V6H13V13C13 14.1046 12.1046 15 11 15H5C3.89543 15 3 14.1046 3 13V6H2V5V4C2 3.44772 2.44772 3 3 3H5ZM11 4H10H6H5H3V5H4H12H13V4H11ZM4 6H12V13C12 13.5523 11.5523 14 11 14H5C4.44772 14 4 13.5523 4 13V6ZM6.5 7C6.22386 7 6 7.22386 6 7.5V11.5C6 11.7761 6.22386 12 6.5 12C6.77614 12 7 11.7761 7 11.5V7.5C7 7.22386 6.77614 7 6.5 7ZM9 7.5C9 7.22386 9.22386 7 9.5 7C9.77614 7 10 7.22386 10 7.5V11.5C10 11.7761 9.77614 12 9.5 12C9.22386 12 9 11.7761 9 11.5V7.5Z' fill='currentColor' /></> },
  // Not in S8: the search panel's command rows (S12 三); a run triangle as in IntelliJ's actions/execute.
  'general/command': { grid: 16, root: { fill: 'none' }, body: <><path d='M5 3.5L12.5 8L5 12.5V3.5Z' stroke='currentColor' strokeLinejoin='round' /></> },
  'oi/general/newFile': { grid: 16, root: { fill: 'none' }, body: <><path d='M8 13.5H4.5C3.94772 13.5 3.5 13.0523 3.5 12.5V3.5C3.5 2.94772 3.94772 2.5 4.5 2.5H9L12.5 6V8' stroke='currentColor' strokeLinejoin='round' /><path d='M8.5 2.5V6.5H12.5' stroke='currentColor' strokeLinejoin='round' /><path d='M12 10V15M9.5 12.5H14.5' stroke='currentColor' strokeLinecap='round' /></> },
  'oi/toolwindows/agents': { grid: 16, root: { fill: 'none' }, body: <><path d='M6.5 2L7.73 5.27L11 6.5L7.73 7.73L6.5 11L5.27 7.73L2 6.5L5.27 5.27L6.5 2Z' stroke='currentColor' strokeLinejoin='round' /><path d='M11.5 9.5L12.2 11.3L14 12L12.2 12.7L11.5 14.5L10.8 12.7L9 12L10.8 11.3L11.5 9.5Z' stroke='currentColor' strokeLinejoin='round' /></> },
  'toolwindows/notifications': { grid: 16, root: { fill: 'none' }, body: <><path d='M6.95674 14.4579H9.04941C8.99287 14.5871 8.91235 14.7059 8.81068 14.8076C8.59649 15.0218 8.30599 15.1421 8.00308 15.1421C7.70016 15.1421 7.40966 15.0218 7.19547 14.8076C7.0938 14.7059 7.01329 14.5871 6.95674 14.4579Z' stroke='currentColor' strokeWidth='0.915741' /><path d='M3.9472 8.2236C3.98191 8.15418 3.99999 8.07762 3.99999 8V6C3.99999 4.29256 4.57108 3.18513 5.32407 2.50006C6.0881 1.80496 7.08663 1.50196 8.00113 1.50001L8.00388 1.5L8.00449 1.5L8.00462 1.5H8.00543L8.00617 1.5L8.00892 1.50001C8.92327 1.50196 9.91901 1.80486 10.6804 2.49958C11.431 3.1844 12 4.2919 12 6V8C12 8.07762 12.0181 8.15418 12.0528 8.2236L13.8492 11.8164C14.0062 12.1305 13.7779 12.5 13.4267 12.5H2.57326C2.22214 12.5 1.99376 12.1305 2.15079 11.8164L3.9472 8.2236Z' stroke='currentColor' strokeLinejoin='round' /></> },
  'general/locked': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M5 5C5 3.34315 6.34315 2 8 2C9.65685 2 11 3.34315 11 5V6C12.1046 6 13 6.89543 13 8V12C13 13.1046 12.1046 14 11 14H5C3.89543 14 3 13.1046 3 12V8C3 6.89543 3.89543 6 5 6V5ZM10 5V6H6V5C6 3.89543 6.89543 3 8 3C9.10457 3 10 3.89543 10 5ZM5 7C4.44772 7 4 7.44772 4 8V12C4 12.5523 4.44772 13 5 13H11C11.5523 13 12 12.5523 12 12V8C12 7.44772 11.5523 7 11 7H5ZM8 8.5C7.72386 8.5 7.5 8.72386 7.5 9V11C7.5 11.2761 7.72386 11.5 8 11.5C8.27614 11.5 8.5 11.2761 8.5 11V9C8.5 8.72386 8.27614 8.5 8 8.5Z' fill='currentColor' /></> },
  'general/refresh': { grid: 16, root: { fill: 'none' }, body: <><path d='M2.5 9V8C2.5 4.96243 4.96243 2.5 8 2.5C9.10679 2.5 10.1372 2.82692 11 3.38947' stroke='currentColor' strokeLinecap='round' /><path d='M5 12.6105C5.86278 13.1731 6.89321 13.5 8 13.5C11.0376 13.5 13.5 11.0376 13.5 8V7' stroke='currentColor' strokeLinecap='round' /><path d='M0.49997 7.50027L2.5 9.5L4.49998 7.50023' stroke='currentColor' strokeLinecap='round' /><path d='M11.5 8.49982L13.5 6.5L15.5 8.49982' stroke='currentColor' strokeLinecap='round' /></> },
  'status/warning': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M1.27603 10.8634L6.3028 1.98903C7.04977 0.670323 8.94893 0.670326 9.69589 1.98903L14.7227 10.8634C15.516 12.2639 14.5047 14 12.8956 14H3.10308C1.494 14 0.482737 12.2639 1.27603 10.8634Z' fill='#F2C55C' /><path d='M9 5C9 4.44772 8.55228 4 8 4C7.44772 4 7 4.44772 7 5V7.5C7 8.05229 7.44772 8.5 8 8.5C8.55229 8.5 9 8.05228 9 7.5L9 5Z' fill='#5E4D33' /><path d='M8 12C8.55228 12 9 11.5523 9 11C9 10.4477 8.55228 10 8 10C7.44772 10 7 10.4477 7 11C7 11.5523 7.44772 12 8 12Z' fill='#5E4D33' /></> },
  'status/error': { grid: 16, root: { fill: 'none' }, body: <><circle cx='8' cy='8' r='7' fill='#DB5C5C' /><path d='M9 5C9 4.44772 8.55228 4 8 4C7.44772 4 7 4.44772 7 5V7.5C7 8.05229 7.44772 8.5 8 8.5C8.55229 8.5 9 8.05228 9 7.5L9 5Z' fill='white' /><path d='M8 12C8.55228 12 9 11.5523 9 11C9 10.4477 8.55228 10 8 10C7.44772 10 7 10.4477 7 11C7 11.5523 7.44772 12 8 12Z' fill='white' /></> },
  'status/info': { grid: 16, root: { fill: 'none' }, body: <><circle cx='8' cy='8' r='7' fill='#548AF7' /><path d='M7 11C7 11.5523 7.44772 12 8 12C8.55228 12 9 11.5523 9 11L9 8.5C9 7.94771 8.55228 7.5 8 7.5C7.44771 7.5 7 7.94772 7 8.5L7 11Z' fill='white' /><path d='M8 4C7.44771 4 7 4.44772 7 5C7 5.55228 7.44771 6 8 6C8.55228 6 9 5.55228 9 5C9 4.44772 8.55228 4 8 4Z' fill='white' /></> },
  'status/success': { grid: 16, root: { fill: 'none' }, body: <><circle cx='8' cy='8' r='7' fill='#57965C' /><path d='M4.5 8L7 10.5L11.5 6' stroke='white' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' /></> },
  'canvas-infinite': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><rect x='2.5' y='2.5' width='11' height='11' rx='2' /><path d='M8 4.75v6.5M4.75 8h6.5M7 5.75l1-1 1 1M7 10.25l1 1 1-1M5.75 7l-1 1 1 1M10.25 7l1 1-1 1' /></> },
  'canvas-grow-right': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><rect x='2.5' y='2.5' width='11' height='11' rx='2' /><path d='M5 8h6M9.25 6.25 11 8l-1.75 1.75' /></> },
  'canvas-grow-down': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><rect x='2.5' y='2.5' width='11' height='11' rx='2' /><path d='M8 5v6M6.25 9.25 8 11l1.75-1.75' /></> },
  'canvas-fixed': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><rect x='2.5' y='2.5' width='11' height='11' rx='2' /><rect x='5' y='5' width='2.5' height='2.5' rx='.6' /><rect x='8.5' y='5' width='2.5' height='2.5' rx='.6' /><rect x='5' y='8.5' width='2.5' height='2.5' rx='.6' /><rect x='8.5' y='8.5' width='2.5' height='2.5' rx='.6' /></> },
  'session-new': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M7.5 2.5h-3a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-3' /><path d='M12 2.2a1.25 1.25 0 0 1 1.8 1.8L8.4 9.4 6.2 10l.6-2.2z' /></> },
  'canvas-default': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><rect x='2' y='2.5' width='6.5' height='5' rx='1.2' /><rect x='7.5' y='8.5' width='6.5' height='5' rx='1.2' /></> },
  // Two rounded cards one over the other, the front one lower left hiding a corner of the one behind (S11 1.2, 主人 12-18):
  // the zoom.
  'stack-cards': { grid: 16, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M5.5 6.5V5A1.5 1.5 0 0 1 7 3.5h5A1.5 1.5 0 0 1 13.5 5v3A1.5 1.5 0 0 1 12 9.5h-1.5' /><rect x='2.5' y='6.5' width='8' height='6' rx='1.5' /></> },
  'sync-cards': { grid: 12, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M4 3.5V2a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H8.5' /><rect x='1' y='3.5' width='7.5' height='7.5' rx='1' /></> },
  'zoom-locked': { grid: 12, root: { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M4 4.5V4a2 2 0 0 1 4 0v.5' /><rect x='2.5' y='4.5' width='7' height='6' rx='1' /><path d='M6 6.75v1.5' /></> },
  'general/layout': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M6.99988 3L3.99994 3C3.44765 3 2.99994 3.44772 2.99994 4L2.99994 12C2.99994 12.5523 3.44765 13 3.99994 13L6.99988 13L6.99988 8L6.99988 7L6.99988 3ZM7.99988 3L7.99988 7L12.9999 7L12.9999 4C12.9999 3.44772 12.5522 3 11.9999 3L7.99988 3ZM7.99988 8L7.99988 13L11.9999 13C12.5522 13 12.9999 12.5523 12.9999 12L12.9999 8L7.99988 8ZM3.99994 2C2.89537 2 1.99994 2.89543 1.99994 4L1.99994 12C1.99994 13.1046 2.89537 14 3.99994 14L11.9999 14C13.1045 14 13.9999 13.1046 13.9999 12L13.9999 4C13.9999 2.89543 13.1045 2 11.9999 2L3.99994 2Z' fill='currentColor' /></> },
  'g-chat': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M4.5 7a2.5 2.5 0 0 1 2.5-2.5h10A2.5 2.5 0 0 1 19.5 7v6.5A2.5 2.5 0 0 1 17 16h-6.5l-4 3.5V16H7a2.5 2.5 0 0 1-2.5-2.5z' /><path d='M8.5 9.5h7M8.5 12.5h4.5' /></> },
  'g-folder': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z' /><path d='M3.5 10.5h17' /></> },
  'g-code': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M8.5 8l-4 4 4 4M15.5 8l4 4-4 4M13.2 5.5l-2.4 13' /></> },
  'g-term': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><rect x='3.5' y='5' width='17' height='14' rx='2.5' /><path d='M7.5 10l3 2.5-3 2.5M12.5 15.5h4' /></> },
  'g-globe': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><circle cx='12' cy='12' r='8' /><path d='M4 12h16M12 4c2.6 2.6 2.6 13.4 0 16M12 4c-2.6 2.6-2.6 13.4 0 16' /></> },
  'g-git': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><circle cx='7' cy='6.5' r='2' /><circle cx='7' cy='17.5' r='2' /><circle cx='17' cy='8.5' r='2' /><path d='M7 8.5v7M17 10.5c0 3.2-3.5 3.6-8.3 5.6' /></> },
  'g-diff': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M8 4.5v7M4.5 8h7M13 16.5h7' /><path d='M6 19.5l12-15' opacity='.55' /></> },
  'g-list': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M9.5 7h9.5M9.5 12h9.5M9.5 17h9.5' /><circle cx='5.5' cy='7' r='1.1' fill='currentColor' stroke='none' /><circle cx='5.5' cy='12' r='1.1' fill='currentColor' stroke='none' /><circle cx='5.5' cy='17' r='1.1' fill='currentColor' stroke='none' /></> },
  'g-note': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M6 4.5h9l3.5 3.5v11.5H6z' /><path d='M9 11h6M9 14.5h6M9 8h3' /></> },
  'g-api': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><path d='M8.5 4.5c-2 0-2.5 1-2.5 2.5v2.5c0 1-.8 2-2 2.5 1.2.5 2 1.5 2 2.5V17c0 1.5.5 2.5 2.5 2.5M15.5 4.5c2 0 2.5 1 2.5 2.5v2.5c0 1 .8 2 2 2.5-1.2.5-2 1.5-2 2.5V17c0 1.5-.5 2.5-2.5 2.5' /></> },
  'g-board': { grid: 24, root: { fill: 'none', stroke: 'currentColor', strokeWidth: '1.7', strokeLinecap: 'round', strokeLinejoin: 'round' }, body: <><rect x='4' y='4.5' width='16' height='15' rx='2.5' /><path d='M7.5 15.5l3-3.5 2.5 2.5 2-2 2 3' /><circle cx='9' cy='9' r='1.2' /></> },
  'spinner': { grid: 16, root: {  }, body: <><g fill='currentColor'><circle cx='8' cy='2.5' r='1.3' /><circle cx='11.9' cy='4.1' r='1.2' opacity='.88' /><circle cx='13.5' cy='8' r='1.15' opacity='.76' /><circle cx='11.9' cy='11.9' r='1.1' opacity='.64' /><circle cx='8' cy='13.5' r='1.05' opacity='.52' /><circle cx='4.1' cy='11.9' r='1' opacity='.4' /><circle cx='2.5' cy='8' r='.95' opacity='.3' /><circle cx='4.1' cy='4.1' r='.9' opacity='.22' /></g></> },
  'general/chevronRight': { grid: 16, root: { fill: 'none' }, body: <><path d='M6 11.5L9.5 8L6 4.5' stroke='currentColor' strokeLinecap='round' /></> },
  'fileTypes/typeScript': { grid: 16, root: { fill: 'none' }, body: <><path d='M14 4C14 2.89543 13.1046 2 12 2H4C2.89543 2 2 2.89543 2 4V12C2 13.1046 2.89543 14 4 14H12C13.1046 14 14 13.1046 14 12V4Z' fill='#548AF7' /><path d='M3.13501 5.99999H7.87171V6.99999H6V12H5V6.99999H3.13501V5.99999Z' fill='white' /><path d='M10.6833 12.0902C10.2587 12.0902 9.8825 12.0133 9.55475 11.8594C9.227 11.7026 8.9705 11.486 8.78525 11.2096C8.6 10.9303 8.50595 10.6111 8.5031 10.252H9.51627C9.51627 10.4401 9.56615 10.6082 9.6659 10.7564C9.76565 10.9046 9.90387 11.02 10.0806 11.1027C10.2601 11.1825 10.4653 11.2224 10.6962 11.2224C10.9213 11.2224 11.1194 11.1853 11.2904 11.1112C11.4614 11.0371 11.5925 10.9331 11.6837 10.7992C11.7777 10.6624 11.8248 10.5056 11.8248 10.3289C11.8248 10.1066 11.7578 9.91567 11.6238 9.75607C11.4899 9.59362 11.3118 9.49387 11.0895 9.45682L10.0763 9.28582C9.7856 9.23452 9.53337 9.13192 9.31962 8.97802C9.10587 8.82412 8.94057 8.63175 8.82372 8.4009C8.70972 8.1672 8.65272 7.91212 8.65272 7.63567C8.65272 7.30507 8.73822 7.00867 8.90922 6.74647C9.08307 6.48142 9.3239 6.2748 9.6317 6.1266C9.9395 5.97555 10.2872 5.90002 10.6748 5.90002C11.0709 5.90002 11.4229 5.9727 11.7307 6.11805C12.0414 6.2634 12.2836 6.46575 12.4575 6.7251C12.6313 6.98445 12.7197 7.28085 12.7225 7.6143H11.7093C11.7093 7.45185 11.6666 7.3065 11.5811 7.17825C11.4956 7.04715 11.3759 6.94597 11.222 6.87472C11.0681 6.80347 10.89 6.76785 10.6876 6.76785C10.4853 6.76785 10.3071 6.80205 10.1532 6.87045C9.99935 6.93885 9.87965 7.03575 9.79415 7.16115C9.70865 7.28655 9.6659 7.4319 9.6659 7.5972C9.6659 7.791 9.7286 7.95915 9.854 8.10165C9.9794 8.2413 10.1433 8.32822 10.3456 8.36242L11.3417 8.52487C11.6352 8.57617 11.896 8.6859 12.124 8.85405C12.3549 9.0222 12.533 9.23167 12.6584 9.48247C12.7838 9.73327 12.8465 9.99975 12.8465 10.2819C12.8465 10.6239 12.7553 10.9331 12.5729 11.2096C12.3905 11.4832 12.1354 11.6983 11.8077 11.8551C11.4799 12.0118 11.1051 12.0902 10.6833 12.0902Z' fill='white' /></> },
  'fileTypes/markdown': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M12.5929 9.9438L12.5929 4.70001L13.7929 4.70002L13.7929 9.94379L15.0763 8.66037L15.9248 9.5089L13.1929 12.2409L10.4609 9.5089L11.3095 8.66037L12.5929 9.9438Z' fill='#548AF7' /><path d='M0.5 4.70001H2.94558L4.65385 9.14463L4.76288 9.60155L4.85635 9.14463L6.51269 4.70001H8.98423V11.9692H7.14096V7.59732L7.17212 7.12482L5.34442 11.9692H4.08269L2.31212 7.17155L2.34327 7.59732V11.9692H0.5V4.70001Z' fill='#548AF7' /></> },
  'image/fitContent': { grid: 16, root: { fill: 'none' }, body: <><rect x='11' y='7' width='1' height='4' rx='0.5' fill='currentColor' /><rect x='12' y='10' width='1' height='4' rx='0.5' transform='rotate(90 12 10)' fill='currentColor' /><rect x='4' y='5' width='1' height='4' rx='0.5' fill='currentColor' /><rect x='8' y='5' width='1' height='4' rx='0.5' transform='rotate(90 8 5)' fill='currentColor' /><rect x='1.5' y='2.5' width='13' height='11' rx='1.5' stroke='currentColor' /></> },
  'oi/general/web': { grid: 16, root: { fill: 'none' }, body: <><circle cx='8' cy='8' r='6.5' stroke='currentColor' /><ellipse cx='8' cy='8' rx='2.75' ry='6.5' stroke='currentColor' /><path d='M1.5 8H14.5M2.6 4.75H13.4M2.6 11.25H13.4' stroke='currentColor' /></> },
  'github/comment': { grid: 16, root: { fill: 'none' }, body: <><path d='M9.31235 10.6096C9.22369 10.5386 9.11354 10.5 9 10.5H4C3.17157 10.5 2.5 9.82843 2.5 9V4C2.5 3.17157 3.17157 2.5 4 2.5H12C12.8284 2.5 13.5 3.17157 13.5 4V13.9597L9.31235 10.6096Z' fill='#43454A' stroke='#CED0D6' strokeLinejoin='round' /></> },
  'toolwindows/terminal': { grid: 16, root: { fill: 'none' }, body: <><rect x='1.5' y='2.5' width='13' height='11' rx='1.5' stroke='currentColor' /><path d='M7.5 10.5L10.5 10.5' stroke='currentColor' strokeLinecap='round' /><path d='M4.5 9.5L6.5 7.5L4.5 5.5' stroke='currentColor' strokeLinecap='round' strokeLinejoin='round' /></> },
  'actions/checked': { grid: 16, root: { fill: 'none' }, body: <><path d='M2.5 8.25L6 11.75L13.5 4.25' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' /></> },
  'general/show': { grid: 16, root: { fill: 'none' }, body: <><circle cx='8' cy='8' r='2.5' stroke='currentColor' /><path d='M3.34803 11.4645C2.03281 10.5496 1.01443 9.31863 0.529751 8C1.01443 6.68137 2.03281 5.45039 3.34803 4.53545C4.71396 3.58524 6.36604 3 8 3C9.63396 3 11.286 3.58524 12.652 4.53545C13.9672 5.45039 14.9856 6.68137 15.4702 8C14.9856 9.31863 13.9672 10.5496 12.652 11.4645C11.286 12.4148 9.63396 13 8 13C6.36604 13 4.71396 12.4148 3.34803 11.4645Z' stroke='currentColor' /></> },
  'general/up': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M12.3536 6.34645C12.5488 6.54171 12.5488 6.85829 12.3536 7.05355C12.1583 7.24882 11.8417 7.24882 11.6464 7.05355L8.5 3.9071L8.5 13.5071C8.5 13.7832 8.27614 14.0071 8 14.0071C7.72386 14.0071 7.5 13.7832 7.5 13.5071L7.5 3.90711L4.35355 7.05355C4.15829 7.24882 3.84171 7.24882 3.64645 7.05355C3.45118 6.85829 3.45118 6.54171 3.64645 6.34645L7.64645 2.34644L8 1.99289L8.35355 2.34644L12.3536 6.34645Z' fill='currentColor' /></> },
  'general/openInToolWindow': { grid: 16, root: { fill: 'none' }, body: <><path d='M9 7L5.5 10.5' stroke='currentColor' strokeLinecap='round' strokeLinejoin='round' /><path d='M8.5 10.5L5.5 10.5L5.5 7.5' stroke='currentColor' strokeLinecap='round' strokeLinejoin='round' /><rect x='2.5' y='2.5' width='11' height='11' rx='1.5' stroke='currentColor' /></> },
  'oi/general/zoomIn': { grid: 16, root: { fill: 'none' }, body: <><circle cx='7' cy='7' r='4.5' stroke='currentColor' /><path d='M10.1992 10.2002L13.4992 13.4961' stroke='currentColor' strokeLinecap='round' /><path d='M5 7H9M7 5V9' stroke='currentColor' strokeLinecap='round' /></> },
  'oi/general/zoomOut': { grid: 16, root: { fill: 'none' }, body: <><circle cx='7' cy='7' r='4.5' stroke='currentColor' /><path d='M10.1992 10.2002L13.4992 13.4961' stroke='currentColor' strokeLinecap='round' /><path d='M5 7H9' stroke='currentColor' strokeLinecap='round' /></> },
  'oi/general/remote': { grid: 16, root: { fill: 'none' }, body: <><rect x='2.5' y='2.5' width='11' height='4.5' rx='1' stroke='currentColor' /><rect x='2.5' y='9' width='11' height='4.5' rx='1' stroke='currentColor' /><circle cx='5' cy='4.75' r='0.75' fill='currentColor' /><circle cx='5' cy='11.25' r='0.75' fill='currentColor' /><path d='M8 4.75H11M8 11.25H11' stroke='currentColor' strokeLinecap='round' /></> },
  'general/chevronLeft': { grid: 16, root: { fill: 'none' }, body: <><path d='M9.5 11.5L6 8L9.5 4.5' stroke='currentColor' strokeLinecap='round' /></> },
  'oi/database/disconnect': { grid: 16, root: { fill: 'none' }, body: <><path d='M8.5 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V3.5C2.5 2.95 2.95 2.5 3.5 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V8.5' stroke='#DB5C5C' /><path d='M10.5 10.5H12.5V14.5H10.5C9.95 14.5 9.5 14.05 9.5 13.5V11.5C9.5 10.95 9.95 10.5 10.5 10.5Z' stroke='#CED0D6' /><path d='M12.5 11.5H14.5M12.5 13.5H14.5M9.5 12.5H8' stroke='#CED0D6' strokeLinecap='round' /></> },
  'drag-grip': { grid: 16, root: { fill: 'currentColor' }, body: <><circle cx='6' cy='4' r='1' /><circle cx='10' cy='4' r='1' /><circle cx='6' cy='8' r='1' /><circle cx='10' cy='8' r='1' /><circle cx='6' cy='12' r='1' /><circle cx='10' cy='12' r='1' /></> },
  // Arrows: between the now and after sketches of a mode switch (S14 图 08), and the four ways ⇧⌘ + an arrow moves the
  // canvas in the search panel's commands; one drawing turned four ways.
  'arrow-right': { grid: 16, root: ARROW_ROOT, body: <path d='M3 8h9.5M9 4.5 12.5 8 9 11.5' /> },
  'arrow-left': { grid: 16, root: ARROW_ROOT, body: <path d='M13 8H3.5M7 4.5 3.5 8 7 11.5' /> },
  'arrow-up': { grid: 16, root: ARROW_ROOT, body: <path d='M8 13V3.5M4.5 7 8 3.5 11.5 7' /> },
  'arrow-down': { grid: 16, root: ARROW_ROOT, body: <path d='M8 3v9.5M4.5 9 8 12.5 11.5 9' /> },
  'lock': { grid: 16, root: { fill: 'none' }, body: <><rect x='3.5' y='7' width='9' height='6.5' rx='1.5' stroke='currentColor' /><path d='M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7' stroke='currentColor' /></> },
  'nodes/plugin': { grid: 16, root: { fill: 'none' }, body: <><path fillRule='evenodd' clipRule='evenodd' d='M11 4H7C5.34315 4 4 5.34315 4 7V9C4 10.6569 5.34315 12 7 12H11V11V10V6V5V4ZM12 5V4C12 3.44772 11.5523 3 11 3H7C5.13616 3 3.57006 4.27477 3.12602 6H1C0.447715 6 0 6.44772 0 7V9C0 9.55228 0.447715 10 1 10H3.12602C3.57006 11.7252 5.13616 13 7 13H11C11.5523 13 12 12.5523 12 12V11H15.5C15.7761 11 16 10.7761 16 10.5C16 10.2239 15.7761 10 15.5 10H12V6H15.5C15.7761 6 16 5.77614 16 5.5C16 5.22386 15.7761 5 15.5 5H12ZM3 7V9H1V7L3 7Z' fill='#CED0D6' /><path d='M11 12H7C5.34315 12 4 10.6569 4 9V7C4 5.34315 5.34315 4 7 4H11V12Z' fill='#43454A' /><path d='M3 9H1V7H3V9Z' fill='#43454A' /></> },
  'general/hide': { grid: 16, root: { fill: 'none' }, body: <><path d='M2 8.5C1.72386 8.5 1.5 8.27614 1.5 8C1.5 7.72386 1.72386 7.5 2 7.5L2 8.5ZM14 7.5C14.2761 7.5 14.5 7.72386 14.5 8C14.5 8.27614 14.2761 8.5 14 8.5L14 7.5ZM2 7.5L14 7.5L14 8.5L2 8.5L2 7.5Z' fill='currentColor' /></> },
  // GitHub's own mark in one color, on simple-icons' 24 grid (CC0).
  'brand/github': { grid: 24, root: { fill: 'currentColor' }, body: <path d='M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12' /> },
  ...V1_DRAWINGS,
} satisfies Record<string, IconDrawing>
/* jscpd:ignore-end */

/** The name of an icon of the table. */
type TableIconName = keyof typeof DRAWINGS
/** A drawing a plugin brings along, whole in its name, so that it goes wherever the name of an icon does. */
type DrawnIconName = `drawn:${'fill' | 'line'}:${string}`

/** An icon's S8 name, or a plugin's own drawing by {@link drawnIcon}. */
export type IconName = TableIconName | DrawnIconName

/** Every icon name, in the S8 table's order. */
export const ICON_NAMES = Object.keys(DRAWINGS) as readonly TableIconName[]

/** What a name outside the table shows. */
const UNKNOWN_ICON: IconName = 'status/warning'

/**
 * The drawing a name stands for, checked at run time: a plugin built against another table may name one this one
 * lacks, and draws the warning there instead of breaking what shows it.
 * @param name - an icon name from outside this package.
 * @returns the name when the table has it, else `status/warning`.
 */
export function iconNamed(name: string): IconName {
  return ICON_NAMES.find(known => known === name) ?? (isDrawnName(name) ? name : UNKNOWN_ICON)
}

/** Path data of SVG and nothing else, one outline or several with `|` between them. */
const DRAWN_NAME = /^drawn:(?:fill|line):[MmZzLlHhVvCcSsQqTtAaEe0-9 ,.+|\n\r\t-]+$/u
/** A plugin draws on the grid of the `g-*` glyphs. */
const DRAWN_GRID = 24

function isDrawnName(name: string): name is DrawnIconName {
  return DRAWN_NAME.test(name)
}

/**
 * The name of a drawing that is in no table: outlines on a 24 grid, drawn in `currentColor` like the others.
 * @param paths - the path data of each outline; anything but path data gives the warning.
 * @param isFilled - whether the outlines are filled; else they are lines.
 * @returns a name for {@link Icon} and everything that takes one.
 */
export function drawnIcon(paths: readonly string[], isFilled: boolean): IconName {
  return iconNamed(`drawn:${isFilled ? 'fill' : 'line'}:${paths.join('|')}`)
}

function isTableName(name: IconName): name is TableIconName {
  return Object.hasOwn(DRAWINGS, name)
}

function drawingOf(name: IconName): IconDrawing {
  if (isTableName(name)) return DRAWINGS[name]
  const [, style, ...outlines] = name.split(/[:|]/u)
  const root = style === 'fill' ? { fill: 'currentColor' } : LUCIDE_ROOT
  return { grid: DRAWN_GRID, root, body: outlines.map((outline, index) => <path key={index} d={outline} />), ...style === 'fill' ? {} : { lineWidth: v1LineWidth } }
}

/** What to draw. */
export interface IconProps {
  readonly name: IconName
  /** Pixels; the icon's own grid when left out. */
  readonly size?: number
  readonly className?: string | undefined
  /** What the icon says when nothing beside it does; without it the icon is hidden from assistive technology. */
  readonly label?: string
}

/**
 * One icon of the table.
 * @param props - which icon, how big, and what it says.
 * @returns the icon.
 */
export function Icon({ name, size, className, label }: IconProps) {
  const drawing = drawingOf(name)
  const pixels = size ?? drawing.grid
  const meaning = label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label }
  return <svg
    {...drawing.root}
    {...(drawing.lineWidth === undefined ? {} : { strokeWidth: drawing.lineWidth(pixels) })}
    {...meaning}
    className={className}
    width={pixels}
    height={pixels}
    viewBox={`0 0 ${String(drawing.grid)} ${String(drawing.grid)}`}
    data-oa-icon={name}
  >{drawing.body}</svg>
}

/** The mark of each CLI that has one, by the CLI's icon in the agent catalog: on its own, and among the steps of a conversation. */
const CLI_MARKS: ReadonlyMap<string, { readonly plain: IconName; readonly quiet: IconName }> = new Map([
  ['claude', { plain: 'cli/claude', quiet: 'cli/claude-quiet' }],
  // Underneath it is Claude Code.
  ['reclaude', { plain: 'cli/claude', quiet: 'cli/claude-quiet' }],
  ['codex', { plain: 'cli/codex', quiet: 'cli/codex-quiet' }],
  ['deepseek', { plain: 'cli/deepseek', quiet: 'cli/deepseek' }],
])
const UNKNOWN_CLI = { plain: 'lucide/bot', quiet: 'lucide/bot' } as const

/**
 * The mark of a CLI, or a bot for one without a mark or not known yet.
 * @param props.cliId - the CLI's icon in the agent catalog.
 * @param props.size - its square size in px.
 * @param props.isQuiet - drawn thinner and less bright, for a line among the steps of a conversation.
 * @returns the mark.
 */
export function CliMark({ cliId, size, isQuiet = false }: {
  readonly cliId: string | undefined
  readonly size: number
  readonly isQuiet?: boolean
}) {
  const { plain, quiet } = CLI_MARKS.get(cliId ?? '') ?? UNKNOWN_CLI
  return <Icon name={isQuiet ? quiet : plain} size={size} />
}

/** The context-menu icon key under which a row's icon is drawn by its name in this table, given as the icon's `value`. */
export const NAMED_MENU_ICON = 'openatelier.brand.icon'

/**
 * A menu row's icon drawn by its name in this table.
 * @param name - the icon's name.
 * @returns the row's icon, for a menu action's `icon`.
 */
export function namedMenuIcon(name: IconName): { readonly key: typeof NAMED_MENU_ICON; readonly value: IconName } {
  return { key: NAMED_MENU_ICON, value: name }
}

/** Menu rows draw their icons 16 square (卡片实现规格 9.1). */
const MENU_ICON_SIZE = 16

/**
 * A menu row's icon by its name in the table; a name the table lacks draws the warning.
 * @param props - the captured icon, whose value is the name.
 * @param props.icon - the icon the row was given.
 * @returns the icon.
 */
export function NamedMenuIcon({ icon }: { readonly icon: { readonly value?: string | undefined } }) {
  return <Icon name={iconNamed(icon.value ?? '')} size={MENU_ICON_SIZE} />
}
