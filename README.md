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
npm test        # type-check, compile and run unit tests (node:test)
npm run build   # bundle to dist/extension.js
```

Press F5 in VS Code to launch an Extension Development Host.

## License

MIT, see [LICENSE](LICENSE).
