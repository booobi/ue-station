# UE Station

A VS Code extension to build, launch and track Unreal Engine projects. Generic: it must work with any Unreal
project and never assume a specific one. Public repo: https://github.com/booobi/ue-station (MIT).

## Workflow

- Work on `main`. After each completed step of the plan below, commit and push (no need to ask).
- End commit messages with the attribution line the harness provides.
- GitHub CLI is at `C:\Program Files\GitHub CLI\gh.exe` (logged in as booobi); it may not be on PATH in the Bash tool.
- Development machine: Windows 11, Node 22, npm 10. Unreal Engine 5.5, 5.6, 5.7 installed (launcher builds) for
  testing engine discovery; a C++ test project is at `C:\work\Unreal Projects\MyProject2\MyProject2.uproject`.

## Behaviour

- **Setup screen, not workspace detection.** The user picks a `.uproject` with a file dialog. The choice is stored in
  global state (not tied to the open folder), with a recent-projects list. Switch or clear at any time.
- **Status bar:** `$(project) <Name> · UE <ver> · Built 12m ago ✓` — click opens a quick-pick (recent, pick another,
  clear). Separate `$(tools)` build button. With nothing picked: `$(project) No Unreal project` → opens setup.
- **Commands:** pick / switch / clear project, open in Unreal Editor, build editor target, regenerate project files,
  open latest editor log, locate engine.
- **Builds** run as VS Code tasks with the `$msCompile` problem matcher. Record start, duration, exit code. Watch
  `Binaries/Win64/*.dll` so builds made elsewhere update "last built". Warn (offer to close) if the editor has the
  project open, since Live Coding locks the DLLs.
- **Sidebar "UE Station":** welcome view (setup) when no project / engine missing; otherwise a tree with Project
  (path, engine, modules, plugins), Actions, Recent builds.
- **Activation:** `onStartupFinished`.
- Windows first; keep platform-specific code (registry, process query) isolated so macOS/Linux can be added.

## Engine discovery (from `EngineAssociation` in the .uproject)

1. Per-project override saved by the user ("Locate engine…") or the `ueStation.enginePathOverrides` setting.
2. Version string like `5.7`: `HKLM\SOFTWARE\EpicGames\Unreal Engine\5.7` → `InstalledDirectory`.
3. Fallback: `C:\ProgramData\Epic\UnrealEngineLauncher\LauncherInstalled.dat` (entry with `AppName: UE_5.7`).
4. GUID (source build): `HKCU\Software\Epic Games\Unreal Engine\Builds`.

Useful paths under the engine: `Engine\Binaries\Win64\UnrealEditor.exe`, `Engine\Build\BatchFiles\Build.bat`.
Build: `Build.bat <EditorTarget> Win64 <Config> -Project="<uproject>" -WaitMutex`.
Project files: `Build.bat -projectfiles -project="<uproject>" -game -engine -vscode`.
Editor target: the `Source/*.Target.cs` with `TargetType.Editor`, fallback `<Name>Editor`. No modules → Blueprint-only
project, building disabled.

## Files

- `package.json` — manifest: activation, commands (`ueStation.*`), view container + view, welcome-view content,
  settings (`ueStation.enginePathOverrides`, `ueStation.buildConfiguration` default Development), npm scripts.
- `tsconfig.json`, `esbuild.mjs` — bundle `src/` to `dist/extension.js`. `.vscodeignore` keeps sources out of the vsix.
- `.vscode/launch.json`, `tasks.json` — F5 runs the Extension Development Host.
- `src/extension.ts` — wiring only.
- `src/state.ts` — selected project, recent list (5), engine overrides, build history; `onDidChangeProject` event.
- `src/project.ts` — .uproject + Target.cs parsing, no `vscode` import (unit-testable).
- `src/engine.ts` — engine discovery, returns executable paths; registry/file access injectable for tests.
- `src/commands.ts` — command handlers.
- `src/build.ts` — build tasks, history, DLL watcher, editor-running check.
- `src/editorProcess.ts` — find/close `UnrealEditor.exe` processes for a given .uproject.
- `src/current.ts` — the selected project resolved once (.uproject, engine lookup, editor target); UI reads from it.
- `src/processTask.ts` — runs Build.bat as a VS Code task via a pseudoterminal (`cmd /s /c "…"`), so quoting of
  paths with spaces is exact and start/duration/exit code are known. `src/commandLine.ts` — quoting (no `vscode`).
- `src/format.ts` — relative times, durations, short engine version (no `vscode`).
- `src/platform/windowsRegistry.ts`, `src/platform/windowsProcesses.ts` — all Windows-specific access (reg.exe,
  PowerShell/CIM, taskkill).
- `src/views/statusBar.ts`, `src/views/sidebar.ts`, `src/views/setup.ts` — UI; setup sets context keys
  `ueStation.hasProject`, `ueStation.projectInvalid`, `ueStation.engineMissing`, `ueStation.canBuild`
  (build.ts sets `ueStation.building`).
- `test/` — `project.test.ts`, `engine.test.ts`, `format.test.ts`, `editorProcess.test.ts`, `fixtures/` (C++,
  Blueprint-only, GUID engine, malformed .uproject, sample LauncherInstalled.dat).
- `test/integration/` — runs inside a downloaded VS Code (`npm run test:integration`) against a fake engine whose
  Build.bat records its arguments; `activate()` returns `{ state, current, builds, sidebar }` for it.
- `State` keeps an in-memory copy of its values: globalState can briefly return an older snapshot after quick
  successive writes (seen in the integration test).
- `npm run package` builds the `.vsix` (vsce runs with `--experimental-require-module` for Node < 22.12).

Stack: TypeScript, esbuild, no runtime dependencies.

## Plan

1. Scaffold; `state.ts`, `project.ts`, `engine.ts` with unit tests.
2. Setup screen + status bar showing the picked project.
3. Commands: open editor, regenerate, open log, switch project.
4. Build + tracking + editor-running warning.
5. Sidebar tree; package and install the `.vsix`.

Not in v1: webviews, cook/package, macOS/Linux, Marketplace publishing.
