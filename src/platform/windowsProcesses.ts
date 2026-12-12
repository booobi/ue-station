// Windows process queries via PowerShell/CIM and taskkill. Windows-only; callers check the platform.
import { execFile } from 'child_process';

export interface ProcessInfo {
  pid: number;
  commandLine: string;
}

/** Processes with the given image name (e.g. `UnrealEditor.exe`) and their command lines. */
export function listProcesses(imageName: string): Promise<ProcessInfo[]> {
  const script =
    `Get-CimInstance Win32_Process -Filter "Name='${imageName.replace(/'/g, "''")}'" | ` +
    'Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress';
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20_000, encoding: 'utf8' },
      (err, stdout) => resolve(err ? [] : parseProcessJson(stdout)),
    );
  });
}

export function parseProcessJson(stdout: string): ProcessInfo[] {
  const text = stdout.trim();
  if (!text) return [];
  try {
    const json = JSON.parse(text);
    const list = Array.isArray(json) ? json : [json];
    return list
      .filter((p) => typeof p?.ProcessId === 'number')
      .map((p) => ({ pid: p.ProcessId, commandLine: typeof p.CommandLine === 'string' ? p.CommandLine : '' }));
  } catch {
    return [];
  }
}

/** Ask processes to close (WM_CLOSE), or kill them with force. */
export function killProcesses(pids: number[], force: boolean): Promise<void> {
  if (pids.length === 0) return Promise.resolve();
  const args = pids.flatMap((pid) => ['/PID', String(pid)]);
  if (force) args.push('/F');
  return new Promise((resolve) => {
    execFile('taskkill.exe', args, { windowsHide: true, timeout: 20_000 }, () => resolve());
  });
}
