// Run a command line as a VS Code task through a pseudoterminal, so we control quoting (paths with spaces,
// `-Project="…"`) and get the exact start time, duration and exit code.
import { spawn, type ChildProcess } from 'child_process';
import * as vscode from 'vscode';
import { commandLine } from './commandLine';

export { quote } from './commandLine';

export const TASK_TYPE = 'ueStation';

export interface TaskResult {
  start: number;
  durationMs: number;
  /** Undefined when the user stopped the task. */
  exitCode: number | undefined;
}

export interface CommandTask {
  /** Task name shown in the terminal tab and task list. */
  name: string;
  /** Distinguishes task kinds in the task definition, e.g. `build`. */
  action: string;
  /** Executable; quoted for cmd.exe automatically. */
  command: string;
  /** Arguments, passed to cmd.exe as written: quote paths yourself with `quote()`. */
  args: string[];
  cwd?: string;
  problemMatchers?: string[];
  reveal?: vscode.TaskRevealKind;
}

/** Start the task; resolves when it has finished. */
export async function runCommandTask(spec: CommandTask): Promise<TaskResult> {
  let resolveResult!: (r: TaskResult) => void;
  const result = new Promise<TaskResult>((r) => (resolveResult = r));

  const execution = new vscode.CustomExecution(async () => new ProcessPty(commandLine(spec.command, spec.args), spec.cwd, resolveResult));
  const task = new vscode.Task(
    { type: TASK_TYPE, action: spec.action },
    vscode.workspace.workspaceFolders?.[0] ?? vscode.TaskScope.Workspace,
    spec.name,
    'UE Station',
    execution,
    spec.problemMatchers ?? [],
  );
  task.presentationOptions = {
    reveal: spec.reveal ?? vscode.TaskRevealKind.Always,
    panel: vscode.TaskPanelKind.Dedicated,
    clear: true,
    showReuseMessage: false,
  };
  await vscode.tasks.executeTask(task);
  return result;
}

/** Show the terminal of a task started with runCommandTask. */
export function revealTaskTerminal(name: string): boolean {
  const term = vscode.window.terminals.find((t) => t.name === name || t.name.endsWith(name));
  term?.show();
  return !!term;
}

class ProcessPty implements vscode.Pseudoterminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private readonly closeEmitter = new vscode.EventEmitter<number | void>();
  readonly onDidWrite = this.writeEmitter.event;
  readonly onDidClose = this.closeEmitter.event;
  private child: ChildProcess | undefined;
  private start = 0;
  private finished = false;

  constructor(
    private readonly line: string,
    private readonly cwd: string | undefined,
    private readonly done: (r: TaskResult) => void,
  ) {}

  open(): void {
    this.start = Date.now();
    this.writeEmitter.fire(`\x1b[2m> ${this.line}\x1b[0m\r\n\r\n`);
    try {
      // /s + outer quotes: cmd keeps everything between them verbatim.
      this.child = spawn('cmd.exe', ['/d', '/s', '/c', `"${this.line}"`], {
        cwd: this.cwd,
        windowsVerbatimArguments: true,
        windowsHide: true,
        env: process.env,
      });
    } catch (err) {
      this.finish(1, `Failed to start: ${(err as Error).message}`);
      return;
    }
    const write = (data: Buffer) => this.writeEmitter.fire(data.toString('utf8').replace(/\r?\n/g, '\r\n'));
    this.child.stdout?.on('data', write);
    this.child.stderr?.on('data', write);
    this.child.on('error', (err) => this.finish(1, `Failed to start: ${err.message}`));
    this.child.on('close', (code) => this.finish(code ?? 1));
  }

  /** Terminal closed or task terminated by the user. */
  close(): void {
    if (this.finished) return;
    if (this.child?.pid) killTree(this.child.pid);
    this.finished = true;
    this.done({ start: this.start, durationMs: Date.now() - this.start, exitCode: undefined });
  }

  handleInput(data: string): void {
    if (data === '\x03') this.close(); // Ctrl+C
  }

  private finish(code: number, message?: string): void {
    if (this.finished) return;
    this.finished = true;
    if (message) this.writeEmitter.fire(`\r\n\x1b[31m${message}\x1b[0m\r\n`);
    const colour = code === 0 ? '32' : '31';
    this.writeEmitter.fire(`\r\n\x1b[${colour}mExited with code ${code}\x1b[0m\r\n`);
    this.done({ start: this.start, durationMs: Date.now() - this.start, exitCode: code });
    this.closeEmitter.fire(code);
  }
}

function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(pid);
    } catch {
      // already gone
    }
  }
}
