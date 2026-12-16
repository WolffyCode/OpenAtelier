/**
 * Icons of the conversation plugin: IntelliJ Platform expui github/comment, general/add, general/search,
 * general/locate, general/pin, general/chevronDown and nodes/folder (dark), and OpenIDEA toolwindows/agents and general/archive,
 * adapted to JSX and theme colors. See packages/oa/NOTICE.
 * @module
 */
/** Dots of the busy spinner, each a step dimmer going backwards (演示页 01-基础.js SPIN_DOTS). */
const SPINNER_DOTS = 8
const SPINNER_RADIUS = 5.2
const SPINNER_CENTER = 8
const SPINNER_DOT_RADIUS = 1.45
const SPINNER_FAINTEST = 0.18
const SPINNER_STEP = 0.1

export function ChatIcon({ size }: { readonly size: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path d="M9.31235 10.6096C9.22369 10.5386 9.11354 10.5 9 10.5H4C3.17157 10.5 2.5 9.82843 2.5 9V4C2.5 3.17157 3.17157 2.5 4 2.5H12C12.8284 2.5 13.5 3.17157 13.5 4V13.9597L9.31235 10.6096Z" stroke="currentColor" strokeLinejoin="round" />
  </svg>
}

export function SessionsIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path d="M6.5 2L7.73 5.27L11 6.5L7.73 7.73L6.5 11L5.27 7.73L2 6.5L5.27 5.27L6.5 2Z" stroke="currentColor" strokeLinejoin="round" />
    <path d="M11.5 9.5L12.2 11.3L14 12L12.2 12.7L11.5 14.5L10.8 12.7L9 12L10.8 11.3L11.5 9.5Z" stroke="currentColor" strokeLinejoin="round" />
  </svg>
}

export function AddIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path fillRule="evenodd" clipRule="evenodd" d="M7.5 1C7.77614 1 8 1.22386 8 1.5V7H13.5C13.7761 7 14 7.22386 14 7.5C14 7.77614 13.7761 8 13.5 8H8V13.5C8 13.7761 7.77614 14 7.5 14C7.22386 14 7 13.7761 7 13.5V8H1.5C1.22386 8 1 7.77614 1 7.5C1 7.22386 1.22386 7 1.5 7H7V1.5C7 1.22386 7.22386 1 7.5 1Z" fill="currentColor" />
  </svg>
}

export function SearchIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <circle cx="7" cy="7" r="4.5" stroke="currentColor" />
    <path d="M10.1992 10.2002L13.4992 13.4961" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

export function LocateIcon({ label }: { readonly label: string }) {
  return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" role="img" aria-label={label}>
    <path fillRule="evenodd" clipRule="evenodd" d="M8.5 5V2.02054C11.4149 2.26101 13.739 4.5851 13.9795 7.5H11C10.7239 7.5 10.5 7.72386 10.5 8C10.5 8.27614 10.7239 8.5 11 8.5H13.9795C13.739 11.4149 11.4149 13.739 8.5 13.9795V11C8.5 10.7239 8.27614 10.5 8 10.5C7.72386 10.5 7.5 10.7239 7.5 11V13.9795C4.5851 13.739 2.26101 11.4149 2.02054 8.5H5C5.27614 8.5 5.5 8.27614 5.5 8C5.5 7.72386 5.27614 7.5 5 7.5H2.02054C2.26101 4.5851 4.5851 2.26101 7.5 2.02054V5C7.5 5.27614 7.72386 5.5 8 5.5C8.27614 5.5 8.5 5.27614 8.5 5ZM1 8C1 4.13401 4.13401 1 8 1C11.866 1 15 4.13401 15 8C15 11.866 11.866 15 8 15C4.13401 15 1 11.866 1 8Z" fill="currentColor" />
  </svg>
}

export function PinIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path fillRule="evenodd" clipRule="evenodd" d="M6.48057 5.70711L6.26727 7.20016C6.19763 7.68767 5.90122 8.07205 5.53634 8.29289C4.78518 8.74751 4.39847 9.41436 4.19857 10H11.8015C11.6016 9.41434 11.2149 8.74746 10.4637 8.29284C10.0988 8.07201 9.80236 7.68762 9.73272 7.20009L9.51943 5.70711C9.39072 4.80611 10.0899 4 11 4V3L5 3V4C5.91014 4 6.60928 4.80611 6.48057 5.70711ZM5.27732 7.05873C5.25463 7.2176 5.15585 7.35428 5.01856 7.43737C3.84968 8.14481 3.35768 9.22759 3.15058 10.0138C3.0099 10.5478 3.44776 11 4.00005 11H12C12.5523 11 12.9902 10.5478 12.8495 10.0138C12.6424 9.22757 12.1504 8.14475 10.9814 7.43732C10.8442 7.35423 10.7454 7.21754 10.7227 7.05867L10.5094 5.56569C10.4667 5.26712 10.6984 5 11 5C11.5523 5 12 4.55228 12 4V3C12 2.44772 11.5523 2 11 2H5C4.44772 2 4 2.44772 4 3V4C4 4.55228 4.44772 5 5 5C5.3016 5 5.53327 5.26712 5.49062 5.56569L5.27732 7.05873Z" fill="currentColor" />
    <path d="M7.5 11H8.5V14.5C8.5 14.7761 8.27614 15 8 15C7.72386 15 7.5 14.7761 7.5 14.5V11Z" fill="currentColor" />
  </svg>
}

export function ChevronDownIcon() {
  return <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path d="M11.5 6.25L8 9.75L4.5 6.25" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

export function FolderIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path d="M8.10584 4.34613L8.25344 4.5H8.46667H13C13.8284 4.5 14.5 5.17157 14.5 6V12.1333C14.5 12.9529 13.932 13.5 13.3667 13.5H2.63333C2.06804 13.5 1.5 12.9529 1.5 12.1333V3.86667C1.5 3.04707 2.06804 2.5 2.63333 2.5H6.1217C6.25792 2.5 6.38824 2.55557 6.48253 2.65387L8.10584 4.34613Z" fill="var(--oa-folder-fill)" stroke="currentColor" />
  </svg>
}

export function ArchiveIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <rect x="2" y="3" width="12" height="3" rx="1" stroke="currentColor" />
    <path d="M3 6v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 8.5h3" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

/**
 * The busy spinner: eight dots, the class it receives turns it a step at a time.
 * @param props - the class that animates it.
 * @returns the spinner.
 */
export function Spinner({ className }: { readonly className: string | undefined }) {
  const dots = Array.from({ length: SPINNER_DOTS }, (_, index) => {
    const angle = (index / SPINNER_DOTS) * Math.PI * 2 - Math.PI / 2
    const x = SPINNER_CENTER + Math.cos(angle) * SPINNER_RADIUS
    const y = SPINNER_CENTER + Math.sin(angle) * SPINNER_RADIUS
    return <circle key={index} cx={x} cy={y} r={SPINNER_DOT_RADIUS} fill="currentColor" opacity={SPINNER_FAINTEST + index * SPINNER_STEP} />
  })
  return <svg className={className} width="16" height="16" viewBox="0 0 16 16" aria-hidden='true'>{dots}</svg>
}
