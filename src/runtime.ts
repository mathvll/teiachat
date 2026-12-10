// Are we running inside the compiled single-file binary?
// Note: `import.meta.dir` of bundled modules keeps the *build machine's* source path, so it can't be used for this.
// `Bun.main` is the real entry point: "/$bunfs/root/…" (macOS/Linux) or "B:\~BUN\root\…" (Windows) when compiled.
export const IS_COMPILED = Bun.main.startsWith("/$bunfs/") || /[\\/]~BUN[\\/]/.test(Bun.main);

/** Command name to show in hints: the installed binary is `teiachat`, the dev CLI from source is `teia`. */
export const CLI = IS_COMPILED ? "teiachat" : "teia";
