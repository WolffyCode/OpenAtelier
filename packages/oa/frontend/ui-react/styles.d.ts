/** What styles.mjs makes of a stylesheet: the name each of its classes has in the page. */
declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>
  export default classes
}
