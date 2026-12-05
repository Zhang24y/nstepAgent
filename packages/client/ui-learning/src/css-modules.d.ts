// Type declarations of the stylesheets this package imports: CSS Modules by default export, plain
// stylesheets for their side effect.
declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

declare module '*.css'
