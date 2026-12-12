// Launch VS Code with the extension and run suite.ts inside it.
// Downloads VS Code stable into .vscode-test, or uses VSCODE_EXECUTABLE if set.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  const root = path.resolve(__dirname, '..', '..', '..');
  // Downloaded into .vscode-test unless VSCODE_EXECUTABLE points at a local Code.exe.
  const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE || undefined;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ue-station-vscode-'));
  delete process.env.ELECTRON_RUN_AS_NODE;
  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(__dirname, 'suite'),
      launchArgs: [
        '--disable-extensions',
        `--user-data-dir=${userDataDir}`,
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--new-window',
      ],
    });
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
