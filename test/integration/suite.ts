// Runs inside the Extension Development Host. Uses a fake engine whose Build.bat records its arguments,
// and a copy of the CppGame fixture, both under paths with spaces.
import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { UeStationApi } from '../../src/extension';

const FAKE_BUILD_BAT = [
  '@echo off',
  'echo Fake UnrealBuildTool %*',
  'echo %*> "%~dp0last-args.txt"',
  'if "%UE_STATION_FAKE_FAIL%"=="1" (',
  '  echo C:\\Fake Source\\Broken.cpp^(12^): error C2065: x: undeclared identifier',
  '  exit /b 6',
  ')',
  'exit /b 0',
  '',
].join('\r\n');

export async function run(): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ue station '));
  const results: string[] = [];
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      results.push(`  ok   ${name}`);
    } catch (err) {
      results.push(`  FAIL ${name}`);
      console.log(results.join('\n'));
      throw err;
    }
  };

  try {
    const engineRoot = path.join(tmp, 'Fake Engine');
    const batchDir = path.join(engineRoot, 'Engine', 'Build', 'BatchFiles');
    fs.mkdirSync(batchDir, { recursive: true });
    fs.writeFileSync(path.join(batchDir, 'Build.bat'), FAKE_BUILD_BAT);
    fs.writeFileSync(
      path.join(engineRoot, 'Engine', 'Build', 'Build.version'),
      JSON.stringify({ MajorVersion: 5, MinorVersion: 7, PatchVersion: 9 }),
    );
    const argsFile = path.join(batchDir, 'last-args.txt');

    const fixtures = path.resolve(__dirname, '..', '..', '..', 'test', 'fixtures');
    const projectDir = path.join(tmp, 'My Projects', 'Cpp Game');
    fs.cpSync(path.join(fixtures, 'CppGame'), projectDir, { recursive: true });
    const uproject = path.join(projectDir, 'CppGame.uproject');

    const ext = vscode.extensions.getExtension<UeStationApi>('booobi.ue-station');
    assert.ok(ext, 'extension not found');
    const api = await ext.activate();

    await step('commands are registered', async () => {
      const all = await vscode.commands.getCommands(true);
      for (const id of [
        'ueStation.pickProject',
        'ueStation.switchProject',
        'ueStation.clearProject',
        'ueStation.openEditor',
        'ueStation.build',
        'ueStation.regenerateProjectFiles',
        'ueStation.openLog',
        'ueStation.locateEngine',
      ]) {
        assert.ok(all.includes(id), id);
      }
    });

    await step('selecting a project with an engine override resolves it', async () => {
      await api.state.selectProject(uproject);
      await api.state.setEngineOverride(uproject, engineRoot);
      const info = await api.current.refresh();
      assert.ok(info?.project);
      assert.equal(info.editorTarget, 'CppGameEditor');
      assert.ok(info.engine?.found);
      assert.equal(info.engine.engine.source, 'override');
      assert.equal(info.engine.engine.version, '5.7.9');
      assert.deepEqual(api.state.recentProjects, [uproject]);
    });

    await step('build runs Build.bat with the right arguments and records success', async () => {
      const ok = await vscode.commands.executeCommand<boolean>('ueStation.build');
      assert.equal(ok, true);
      assert.equal(
        fs.readFileSync(argsFile, 'utf8').trim(),
        `CppGameEditor Win64 Development -Project="${uproject}" -WaitMutex`,
      );
      const last = api.state.lastBuild(uproject);
      assert.equal(last?.source, 'task');
      assert.equal(last?.exitCode, 0);
      assert.equal(last?.target, 'CppGameEditor');
      assert.ok((last?.durationMs ?? -1) >= 0);
    });

    await step('a failed build records the exit code and reports problems', async () => {
      process.env.UE_STATION_FAKE_FAIL = '1';
      try {
        const ok = await vscode.commands.executeCommand<boolean>('ueStation.build');
        assert.equal(ok, false);
      } finally {
        delete process.env.UE_STATION_FAKE_FAIL;
      }
      assert.equal(api.state.lastBuild(uproject)?.exitCode, 6);
      assert.equal(api.state.getBuilds(uproject).length, 2);
      const diags = await waitFor(() => {
        const d = vscode.languages.getDiagnostics(vscode.Uri.file('C:\\Fake Source\\Broken.cpp'));
        return d.length > 0 ? d : undefined;
      }, 5000);
      assert.match(diags[0].message, /undeclared identifier/);
      assert.equal(diags[0].severity, vscode.DiagnosticSeverity.Error);
    });

    await step('newer DLLs from an outside build are recorded as an external build', async () => {
      const bin = path.join(projectDir, 'Binaries', 'Win64');
      fs.mkdirSync(bin, { recursive: true });
      const dll = path.join(bin, 'UnrealEditor-CppGame.dll');
      fs.writeFileSync(dll, '');
      const future = new Date(Date.now() + 120_000);
      fs.utimesSync(dll, future, future);
      await api.builds.syncExternalBuild();
      const last = api.state.lastBuild(uproject);
      assert.equal(last?.source, 'external');
      assert.equal(Math.round(last!.start / 1000), Math.round(future.getTime() / 1000));
      // Not recorded twice.
      await api.builds.syncExternalBuild();
      assert.equal(api.state.getBuilds(uproject).length, 3);
    });

    await step('regenerate project files runs Build.bat -projectfiles', async () => {
      const ok = await vscode.commands.executeCommand<boolean>('ueStation.regenerateProjectFiles');
      assert.equal(ok, true);
      assert.equal(
        fs.readFileSync(argsFile, 'utf8').trim(),
        `-projectfiles -project="${uproject}" -game -engine -vscode`,
      );
    });

    await step('open latest log opens Saved/Logs/<Name>.log', async () => {
      const logs = path.join(projectDir, 'Saved', 'Logs');
      fs.mkdirSync(logs, { recursive: true });
      fs.writeFileSync(path.join(logs, 'CppGame.log'), 'line 1\nline 2\n');
      await vscode.commands.executeCommand('ueStation.openLog');
      const doc = vscode.window.activeTextEditor?.document;
      assert.equal(doc?.uri.fsPath.toLowerCase(), path.join(logs, 'CppGame.log').toLowerCase());
    });

    await step('sidebar shows project, actions and recent builds', async () => {
      const top = api.sidebar.getChildren();
      assert.deepEqual(top.map((n) => n.label), ['CppGame', 'Actions', 'Recent Builds']);
      const project = api.sidebar.getChildren(top[0]);
      assert.deepEqual(project.map((n) => n.label), [projectDir, 'UE 5.7.9', 'Modules', 'CppGameEditor', 'Plugins']);
      assert.equal(api.sidebar.getChildren(project[2]).length, 2);
      assert.deepEqual(api.sidebar.getChildren(project[4]).map((n) => [n.label, n.description]), [
        ['ModelingToolsEditorMode', undefined],
        ['PythonScriptPlugin', undefined],
        ['OldPlugin', 'disabled'],
      ]);
      const actions = api.sidebar.getChildren(top[1]).map((n) => n.command?.command);
      assert.ok(actions.includes('ueStation.build') && actions.includes('ueStation.openEditor'));
      const builds = api.sidebar.getChildren(top[2]).map((n) => n.label);
      assert.deepEqual(builds, ['Built elsewhere', 'Failed (exit 6)', 'Succeeded']);
    });

    await step('a Blueprint-only project cannot be built', async () => {
      const bp = path.join(tmp, 'Bp Game', 'BlueprintGame.uproject');
      fs.cpSync(path.join(fixtures, 'BlueprintGame'), path.dirname(bp), { recursive: true });
      await api.state.selectProject(bp);
      await api.state.setEngineOverride(bp, engineRoot);
      const info = await api.current.refresh();
      assert.equal(info?.blueprintOnly, true);
      assert.equal(info?.editorTarget, undefined);
      assert.equal(await vscode.commands.executeCommand<boolean>('ueStation.build'), false);
      assert.deepEqual(api.state.recentProjects, [bp, uproject]);
    });

    await step('a missing engine is reported', async () => {
      await api.state.selectProject(uproject);
      await api.state.setEngineOverride(uproject, path.join(tmp, 'Nowhere'));
      const info = await api.current.refresh();
      assert.equal(info?.engine?.found, false);
      assert.equal(await vscode.commands.executeCommand<boolean>('ueStation.build'), false);
      assert.deepEqual(api.sidebar.getChildren(), [], 'tree is empty so the welcome view shows');
    });

    await step('clearing the project keeps the recent list', async () => {
      await vscode.commands.executeCommand('ueStation.clearProject');
      assert.equal(api.state.selectedProject, undefined);
      await waitFor(() => (api.current.info === undefined ? true : undefined), 2000);
      assert.equal(api.state.recentProjects.length, 2);
    });

    console.log(results.join('\n'));
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      // The DLL watcher may release its handle a moment after the project is cleared.
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (err) {
      console.log(`Could not remove ${tmp}: ${(err as Error).message}`);
    }
  }
}

async function waitFor<T>(fn: () => T | undefined, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 100));
  }
}
