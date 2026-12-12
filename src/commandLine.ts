// Command-line quoting for cmd.exe. No `vscode` import.

/** Double-quote for cmd.exe if needed. Windows paths cannot contain `"`. */
export function quote(s: string): string {
  return /[\s&()^%!,;=]/.test(s) && !/^".*"$/.test(s) ? `"${s}"` : s;
}

/** Executable (quoted if needed) followed by arguments as written. */
export function commandLine(command: string, args: string[]): string {
  return [quote(command), ...args].join(' ');
}
