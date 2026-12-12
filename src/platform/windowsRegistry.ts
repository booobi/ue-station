// Windows registry access via reg.exe (no native dependencies). Windows-only; callers check the platform.
import { execFile } from 'child_process';

export type RegistryValues = Record<string, string>;

/**
 * Read the values directly under a registry key. Resolves to an empty object when the key does not exist
 * or reg.exe fails. Uses the 64-bit view, where the Epic Games keys live.
 */
export function readRegistryValues(key: string): Promise<RegistryValues> {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      ['query', key, '/reg:64'],
      { windowsHide: true, timeout: 10_000, encoding: 'utf8' },
      (err, stdout) => resolve(err ? {} : parseRegQueryOutput(stdout)),
    );
  });
}

const VALUE_LINE = /^ {4}(.*?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/;

/** Parse `reg query <key>` output into value name → data. Subkey lines are ignored. */
export function parseRegQueryOutput(stdout: string): RegistryValues {
  const values: RegistryValues = {};
  for (const line of stdout.split(/\r?\n/)) {
    const m = VALUE_LINE.exec(line);
    if (m) values[m[1]] = (m[3] ?? '').trim();
  }
  return values;
}
