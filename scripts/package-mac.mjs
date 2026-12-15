import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

const APP_NAME = 'RunEar';
const BUNDLE_ID = 'com.yldance.runear';
const VERSION = pkg.version || '0.2.0';
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x64';

const distDir = path.join(rootDir, 'dist');
const buildAssetsDir = path.join(rootDir, 'build');
const appBundlePath = path.join(distDir, `${APP_NAME}.app`);
const dmgPath = path.join(distDir, `RunEar-v${VERSION}-mac-${ARCH}.dmg`);
const electronAppSrc = path.join(rootDir, 'node_modules', 'electron', 'dist', 'Electron.app');

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

function generateIcns() {
  fs.mkdirSync(buildAssetsDir, { recursive: true });
  const icnsPath = path.join(buildAssetsDir, 'AppIcon.icns');
  const png1024 = path.join(buildAssetsDir, 'icon-1024.png');
  const iconsetDir = path.join(buildAssetsDir, 'AppIcon.iconset');

  run('/usr/bin/swift', [path.join(__dirname, 'generate-icon.swift'), png1024]);

  fs.rmSync(iconsetDir, { recursive: true, force: true });
  fs.mkdirSync(iconsetDir, { recursive: true });

  const sizes = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
    [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'],
    [1024, 'icon_512x512@2x.png'],
  ];

  for (const [px, filename] of sizes) {
    run('/usr/bin/sips', ['-z', String(px), String(px), png1024, '--out', path.join(iconsetDir, filename)], {
      stdio: 'ignore',
    });
  }

  run('/usr/bin/iconutil', ['-c', 'icns', iconsetDir, '-o', icnsPath]);
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  return icnsPath;
}

function collectRuntimeDeps(rootPkgNames) {
  const visited = new Set();
  const queue = [...rootPkgNames];

  while (queue.length > 0) {
    const name = queue.shift();
    if (!name || visited.has(name)) continue;
    const pkgDir = path.join(rootDir, 'node_modules', name);
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) continue;

    visited.add(name);
    const meta = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    const deps = { ...(meta.dependencies || {}), ...(meta.optionalDependencies || {}) };
    for (const depName of Object.keys(deps)) {
      if (!visited.has(depName)) {
        queue.push(depName);
      }
    }
  }

  return [...visited];
}

function setPlistKey(plistPath, key, value) {
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plistPath], {
      stdio: 'ignore',
    });
  } catch {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string ${value}`, plistPath], {
      stdio: 'ignore',
    });
  }
}

function createDmg() {
  const stagingDir = path.join(buildAssetsDir, 'dmg-staging');
  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  run('/bin/cp', ['-R', appBundlePath, path.join(stagingDir, `${APP_NAME}.app`)]);
  fs.symlinkSync('/Applications', path.join(stagingDir, 'Applications'));
  fs.writeFileSync(
    path.join(stagingDir, '首次安装说明.txt'),
    [
      'RunEar（润耳）安装说明 — Listen quietly, run smoothly.',
      '======================================================',
      '',
      '1. 将左侧的 "RunEar.app" 拖入右侧的 "Applications" 文件夹。',
      '',
      '2. 若首次打开时 macOS 提示“无法验证开发者”或“应用已损坏”，',
      '   这是因为本开源软件未购买 Apple 付费公证证书。请打开「终端」执行一次放行命令：',
      '',
      '   xattr -cr "/Applications/RunEar.app"',
      '',
      '3. 之后即可像普通 macOS 应用一样双击打开，或固定到 Dock 使用！',
      '',
      '全局快捷键：',
      '  ⌥+Space 播放/暂停 | ⌥+→ 下一个 | ⌥+R 重听 | ⌥+M 标模糊 | ⌥+B 盲听遮罩 | ⌥+H 显示/隐藏悬浮窗',
      '',
    ].join('\n'),
  );

  fs.rmSync(dmgPath, { force: true });
  run('/usr/bin/hdiutil', [
    'create',
    '-volname',
    APP_NAME,
    '-srcfolder',
    stagingDir,
    '-ov',
    '-format',
    'ULMO',
    dmgPath,
  ]);
  fs.rmSync(stagingDir, { recursive: true, force: true });
}

console.log('1/6 Building Electron & React bundles...');
run('npm', ['run', 'build'], { cwd: rootDir });

if (!fs.existsSync(electronAppSrc)) {
  throw new Error('Electron.app not found in node_modules/electron/dist. Run npm install first.');
}

console.log('2/6 Preparing macOS AppIcon.icns (Electron atom icon)...');
const electronIcnsPath = path.join(electronAppSrc, 'Contents', 'Resources', 'electron.icns');
const icnsPath = fs.existsSync(electronIcnsPath) ? electronIcnsPath : generateIcns();

console.log('3/6 Assembling standalone macOS .app bundle...');
fs.mkdirSync(distDir, { recursive: true });
fs.rmSync(appBundlePath, { recursive: true, force: true });
run('/bin/cp', ['-R', electronAppSrc, appBundlePath]);

const resourcesDir = path.join(appBundlePath, 'Contents', 'Resources');
const defaultAsar = path.join(resourcesDir, 'default_app.asar');
if (fs.existsSync(defaultAsar)) {
  fs.unlinkSync(defaultAsar);
}

const appDir = path.join(resourcesDir, 'app');
fs.mkdirSync(appDir, { recursive: true });

run('/bin/cp', ['-R', path.join(rootDir, 'out'), path.join(appDir, 'out')]);

fs.writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      productName: APP_NAME,
      version: VERSION,
      main: './out/main/index.js',
    },
    null,
    2,
  ),
);

const runtimeDeps = collectRuntimeDeps([
  'sql.js',
  'msedge-tts',
  'https-proxy-agent',
  'onnxruntime-web',
  'phonemizer',
]);
console.log(`    Bundling ${runtimeDeps.length} runtime dependencies + Kokoro voice embeddings...`);
const targetNodeModules = path.join(appDir, 'node_modules');
fs.mkdirSync(targetNodeModules, { recursive: true });

for (const dep of runtimeDeps) {
  const src = path.join(rootDir, 'node_modules', dep);
  const dest = path.join(targetNodeModules, dep);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  run('/bin/cp', ['-RL', src, dest]);
}

// Copy Kokoro voice embeddings + package.json (without dragging unused transformers/node binaries)
const kokoroSrcDir = path.join(rootDir, 'node_modules', 'kokoro-js');
const kokoroDestDir = path.join(targetNodeModules, 'kokoro-js');
fs.mkdirSync(kokoroDestDir, { recursive: true });
fs.copyFileSync(path.join(kokoroSrcDir, 'package.json'), path.join(kokoroDestDir, 'package.json'));
run('/bin/cp', ['-R', path.join(kokoroSrcDir, 'voices'), path.join(kokoroDestDir, 'voices')]);

fs.copyFileSync(icnsPath, path.join(resourcesDir, 'AppIcon.icns'));

console.log('4/6 Updating Info.plist metadata...');
const plistPath = path.join(appBundlePath, 'Contents', 'Info.plist');
setPlistKey(plistPath, 'CFBundleName', APP_NAME);
setPlistKey(plistPath, 'CFBundleDisplayName', APP_NAME);
setPlistKey(plistPath, 'CFBundleIdentifier', BUNDLE_ID);
setPlistKey(plistPath, 'CFBundleVersion', VERSION);
setPlistKey(plistPath, 'CFBundleShortVersionString', VERSION);
setPlistKey(plistPath, 'CFBundleIconFile', 'electron.icns');

console.log('5/6 Ad-hoc codesigning .app for Apple Silicon macOS...');
run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', appBundlePath]);

console.log('6/6 Creating drag-and-drop macOS .dmg installer...');
createDmg();

console.log(`\nDone!\n  App: ${appBundlePath}\n  DMG: ${dmgPath}`);
