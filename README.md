# UE Station

A VS Code extension to build, launch and track Unreal Engine projects.

- Pick any `.uproject` once; UE Station remembers it independently of the open folder.
- Status bar shows the picked project, engine version and when it was last built (and whether that build succeeded).
- One-click actions: open in Unreal Editor, build the editor target, regenerate project files, open the editor log.
- Finds the engine from the project's `EngineAssociation` (registry, Epic Games Launcher, source builds), with a manual override.

Windows first. Work in progress.

## Development

```
npm install
npm test                  # type-check, compile and run unit tests (node:test)
npm run test:integration  # run the extension inside a downloaded VS Code against a fake engine
npm run build             # bundle to dist/extension.js
npm run package           # produce ue-station-<version>.vsix
code --install-extension ue-station-0.0.1.vsix
```

Press F5 in VS Code to launch an Extension Development Host.

## Usage

Open the **UE Station** view in the activity bar and pick a `.uproject`, or click `No Unreal project` in the status
bar. Commands are under **UE Station:** in the Command Palette. Settings:

- `ueStation.buildConfiguration` — `Development` (default), `DebugGame` or `Shipping`.
- `ueStation.enginePathOverrides` — engine root per `.uproject` path or per `EngineAssociation`, for engines that
  automatic discovery cannot find. **Locate Engine…** sets the same thing per project from the UI.

## License

MIT, see [LICENSE](LICENSE).
