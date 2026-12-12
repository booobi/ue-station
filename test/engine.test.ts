import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { describe, it } from 'node:test';
import {
  enginePaths,
  findEngine,
  LAUNCHER_INSTALLED_DAT,
  normalizeEngineRoot,
  parseBuildVersion,
  parseLauncherInstalled,
  pickEngineOverride,
  REGISTRY_BUILDS_KEY,
  REGISTRY_INSTALLED_KEY,
  type EngineHost,
} from '../src/engine';
import { parseRegQueryOutput } from '../src/platform/windowsRegistry';

const fixtures = path.join(__dirname, '..', '..', 'test', 'fixtures');
const launcherDat = fs.readFileSync(path.join(fixtures, 'LauncherInstalled.dat'), 'utf8');

const buildVersion = (major: number, minor: number, patch: number) =>
  JSON.stringify({ MajorVersion: major, MinorVersion: minor, PatchVersion: patch, BranchName: 'x' });

/** In-memory host: registry keys → values, files → contents. Paths are compared case-insensitively. */
function fakeHost(opts: {
  registry?: Record<string, Record<string, string>>;
  files?: Record<string, string>;
  platform?: NodeJS.Platform;
}): EngineHost & { readFiles: string[] } {
  const norm = (p: string) => path.resolve(p).toLowerCase();
  const files = new Map(Object.entries(opts.files ?? {}).map(([k, v]) => [norm(k), v]));
  const registry = new Map(Object.entries(opts.registry ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const readFiles: string[] = [];
  return {
    platform: opts.platform ?? 'win32',
    readFiles,
    registryValues: async (key) => registry.get(key.toLowerCase()) ?? {},
    readFile: async (p) => {
      readFiles.push(p);
      return files.get(norm(p));
    },
    fileExists: async (p) => files.has(norm(p)),
  };
}

/** Files that make `root` a valid engine install. */
function engineFiles(root: string, version?: [number, number, number]): Record<string, string> {
  const p = enginePaths(root);
  return {
    [p.buildBat]: '@echo off',
    [p.editorExe]: '',
    ...(version ? { [p.buildVersionFile]: buildVersion(...version) } : {}),
  };
}

const UE57 = path.resolve('C:\\Engines\\UE_5.7');
const UE55 = path.resolve('C:\\Engines\\UE_5.5');
const SRC = path.resolve('D:\\Src\\UnrealEngine');
const project = (engineAssociation: string, p = 'C:\\Projects\\Game\\Game.uproject') => ({
  path: path.resolve(p),
  engineAssociation,
});

describe('findEngine', () => {
  it('finds a launcher engine through the HKLM registry', async () => {
    const host = fakeHost({
      registry: { [`${REGISTRY_INSTALLED_KEY}\\5.7`]: { InstalledDirectory: UE57 } },
      files: engineFiles(UE57, [5, 7, 4]),
    });
    const r = await findEngine(project('5.7'), {}, host);
    assert.ok(r.found);
    assert.equal(r.engine.root, UE57);
    assert.equal(r.engine.source, 'registry');
    assert.equal(r.engine.version, '5.7.4');
    assert.equal(r.engine.editorExe, path.join(UE57, 'Engine', 'Binaries', 'Win64', 'UnrealEditor.exe'));
    assert.equal(r.engine.buildBat, path.join(UE57, 'Engine', 'Build', 'BatchFiles', 'Build.bat'));
  });

  it('falls back to LauncherInstalled.dat when the registry has no entry', async () => {
    const host = fakeHost({
      files: { [LAUNCHER_INSTALLED_DAT]: launcherDat, ...engineFiles(UE57) },
    });
    const r = await findEngine(project('5.7'), {}, host);
    assert.ok(r.found);
    assert.equal(r.engine.source, 'launcher');
    assert.equal(r.engine.root, UE57);
    assert.equal(r.engine.version, undefined);
    assert.deepEqual(r.tried.map((t) => t.source), ['registry', 'launcher']);
  });

  it('skips a registry entry whose folder is an uninstalled leftover', async () => {
    const host = fakeHost({
      registry: { [`${REGISTRY_INSTALLED_KEY}\\5.7`]: { InstalledDirectory: path.resolve('C:\\Gone\\UE_5.7') } },
      files: { [LAUNCHER_INSTALLED_DAT]: launcherDat, ...engineFiles(UE57) },
    });
    const r = await findEngine(project('5.7'), {}, host);
    assert.ok(r.found);
    assert.equal(r.engine.source, 'launcher');
    assert.match(r.tried[0].detail, /incomplete: Build\.bat missing/);
  });

  it('reports what it tried when the version is not installed', async () => {
    const host = fakeHost({
      registry: { [`${REGISTRY_INSTALLED_KEY}\\5.5`]: { InstalledDirectory: UE55 } },
      files: { [LAUNCHER_INSTALLED_DAT]: launcherDat, ...engineFiles(UE55) },
    });
    const r = await findEngine(project('5.6'), {}, host);
    assert.ok(!r.found);
    assert.equal(r.reason, 'Could not find Unreal Engine 5.6 on this machine.');
    assert.deepEqual(r.tried.map((t) => t.source), ['registry', 'launcher', 'sourceBuild']);
  });

  it('finds a source build by GUID, with or without braces and in any case', async () => {
    for (const [assoc, regName] of [
      ['{A1B2C3D4-1111-2222-3333-444455556666}', '{A1B2C3D4-1111-2222-3333-444455556666}'],
      ['a1b2c3d4-1111-2222-3333-444455556666', '{A1B2C3D4-1111-2222-3333-444455556666}'],
      ['{A1B2C3D4-1111-2222-3333-444455556666}', 'a1b2c3d4-1111-2222-3333-444455556666'],
    ]) {
      const host = fakeHost({
        // Source builds register forward-slash paths.
        registry: { [REGISTRY_BUILDS_KEY]: { [regName]: SRC.replace(/\\/g, '/') } },
        files: engineFiles(SRC, [5, 6, 1]),
      });
      const r = await findEngine(project(assoc), {}, host);
      assert.ok(r.found, assoc);
      assert.equal(r.engine.source, 'sourceBuild');
      assert.equal(r.engine.root, SRC);
      assert.equal(r.engine.version, '5.6.1');
    }
  });

  it('finds a source build registered under a custom name', async () => {
    const host = fakeHost({
      registry: { [REGISTRY_BUILDS_KEY]: { StudioEngine: SRC } },
      files: engineFiles(SRC),
    });
    const r = await findEngine(project('StudioEngine'), {}, host);
    assert.ok(r.found);
    assert.equal(r.engine.source, 'sourceBuild');
  });

  it('reports an unregistered GUID', async () => {
    const r = await findEngine(project('{A1B2C3D4-1111-2222-3333-444455556666}'), {}, fakeHost({}));
    assert.ok(!r.found);
    assert.match(r.reason, /engine build "\{A1B2C3D4-/);
    assert.deepEqual(r.tried.map((t) => t.source), ['sourceBuild']);
  });

  it('uses an override before anything else', async () => {
    const host = fakeHost({
      registry: { [`${REGISTRY_INSTALLED_KEY}\\5.7`]: { InstalledDirectory: UE57 } },
      files: { ...engineFiles(UE57), ...engineFiles(SRC) },
    });
    const r = await findEngine(project('5.7'), { override: SRC }, host);
    assert.ok(r.found);
    assert.equal(r.engine.source, 'override');
    assert.equal(r.engine.root, SRC);
  });

  it('accepts an override pointing at the Engine subfolder', async () => {
    const host = fakeHost({ files: engineFiles(SRC) });
    const r = await findEngine(project('5.7'), { override: path.join(SRC, 'Engine') }, host);
    assert.ok(r.found);
    assert.equal(r.engine.root, SRC);
  });

  it('does not silently fall back when the override is invalid', async () => {
    const host = fakeHost({
      registry: { [`${REGISTRY_INSTALLED_KEY}\\5.7`]: { InstalledDirectory: UE57 } },
      files: engineFiles(UE57),
    });
    const r = await findEngine(project('5.7'), { override: path.resolve('C:\\Wrong') }, host);
    assert.ok(!r.found);
    assert.match(r.reason, /not a valid Unreal Engine install/);
  });

  it('finds an engine enclosing the project when the association is empty', async () => {
    const host = fakeHost({ files: engineFiles(SRC) });
    const r = await findEngine(project('', path.join(SRC, 'Games', 'Game', 'Game.uproject')), {}, host);
    assert.ok(r.found);
    assert.equal(r.engine.source, 'enclosing');
    assert.equal(r.engine.root, SRC);
  });

  it('reports an empty association outside an engine tree', async () => {
    const r = await findEngine(project(''), {}, fakeHost({}));
    assert.ok(!r.found);
    assert.match(r.reason, /no EngineAssociation/);
  });

  it('does not query the registry on other platforms', async () => {
    const host = fakeHost({ platform: 'linux', registry: { [`${REGISTRY_INSTALLED_KEY}\\5.7`]: { InstalledDirectory: UE57 } } });
    const r = await findEngine(project('5.7'), {}, host);
    assert.ok(!r.found);
    assert.match(r.reason, /not supported on linux/);
  });
});

describe('pickEngineOverride', () => {
  const p = project('5.7', 'C:\\Projects\\Game\\Game.uproject');

  it('matches a .uproject path key case-insensitively on Windows', { skip: process.platform !== 'win32' }, () => {
    assert.equal(pickEngineOverride({ 'c:/projects/GAME/game.uproject': 'X' }, p), 'X');
  });

  it('matches an association key, GUIDs ignoring braces and case', () => {
    assert.equal(pickEngineOverride({ '5.7': 'X' }, p), 'X');
    assert.equal(pickEngineOverride({ '5.6': 'X' }, p), undefined);
    assert.equal(
      pickEngineOverride({ 'a1b2c3d4-1111-2222-3333-444455556666': 'G' }, project('{A1B2C3D4-1111-2222-3333-444455556666}')),
      'G',
    );
  });

  it('prefers the path key and ignores empty values', () => {
    assert.equal(pickEngineOverride({ '5.7': 'ByVersion', [p.path]: 'ByPath' }, p), 'ByPath');
    assert.equal(pickEngineOverride({ [p.path]: '  ', '5.7': 'ByVersion' }, p), 'ByVersion');
    assert.equal(pickEngineOverride(undefined, p), undefined);
  });
});

describe('parsers', () => {
  it('parses LauncherInstalled.dat', () => {
    const list = parseLauncherInstalled(launcherDat);
    assert.equal(list.length, 3);
    assert.deepEqual(list[1], { appName: 'UE_5.7', installLocation: 'C:\\Engines\\UE_5.7' });
    assert.deepEqual(parseLauncherInstalled('not json'), []);
    assert.deepEqual(parseLauncherInstalled('{}'), []);
  });

  it('parses Build.version', () => {
    assert.equal(parseBuildVersion(buildVersion(5, 7, 4)), '5.7.4');
    assert.equal(parseBuildVersion('{"MajorVersion":5,"MinorVersion":6}'), '5.6');
    assert.equal(parseBuildVersion('{}'), undefined);
    assert.equal(parseBuildVersion('garbage'), undefined);
  });

  it('normalizes engine roots', () => {
    assert.equal(normalizeEngineRoot(path.join(UE57, 'Engine')), UE57);
    assert.equal(normalizeEngineRoot(UE57 + path.sep), UE57);
    assert.equal(normalizeEngineRoot(UE57), UE57);
  });

  it('parses reg query output', () => {
    const out = [
      '',
      'HKEY_CURRENT_USER\\Software\\Epic Games\\Unreal Engine\\Builds',
      '    {A1B2C3D4-1111-2222-3333-444455556666}    REG_SZ    D:/Src/UnrealEngine',
      '    My Engine    REG_SZ    E:\\Engines\\Custom Build',
      '    Empty    REG_SZ',
      '',
      'HKEY_CURRENT_USER\\Software\\Epic Games\\Unreal Engine\\Builds\\SubKey',
      '',
    ].join('\r\n');
    assert.deepEqual(parseRegQueryOutput(out), {
      '{A1B2C3D4-1111-2222-3333-444455556666}': 'D:/Src/UnrealEngine',
      'My Engine': 'E:\\Engines\\Custom Build',
      Empty: '',
    });
  });
});
