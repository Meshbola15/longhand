// Runs at the end of `npm run mac:build`. It builds the widgets for macOS's own gallery, puts them inside Longhand.app and signs it.
// macOS ignores widgets in an app without a real signing certificate, so this uses the one Xcode made for you. Without one,
// or without Xcode, the app still works and keeps its own desktop widgets instead. LONGHAND_SIGN picks a certificate by its hash.
const { execFileSync } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });

function certificate() {
  if (process.env.LONGHAND_SIGN) return process.env.LONGHAND_SIGN;
  const all = run('security', ['find-identity', '-v', '-p', 'codesigning']).split('\n').map(l => /\b([0-9A-F]{40}) "(.+?):/.exec(l)).filter(Boolean);
  const best = all.find(m => m[2] === 'Developer ID Application') || all.find(m => m[2] === 'Apple Development'); return best && best[1];
}
exports.default = async ({ appOutDir, packager, arch }) => {
  const app = path.join(appOutDir, packager.appInfo.productFilename + '.app'), cpu = { 1: 'x86_64', 3: 'arm64' }[arch], sign = (what, ...more) => run('codesign', ['--force', ...more, '--sign', id, what]); let id;
  try { id = certificate(); run('xcrun', ['--find', 'xcodebuild']); } catch (e) { id = null; }
  if (!id || !cpu) { console.log('  • no widgets for the macOS gallery: this needs Xcode and a signing certificate (Xcode > Settings > Accounts)'); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'longhand-widgets-')), ext = path.join(app, 'Contents/PlugIns/LonghandWidgets.appex'), node = path.join(app, 'Contents/Resources/widgets.node');
  try {
    run('xcodebuild', ['-project', path.join(__dirname, 'Widgets.xcodeproj'), '-target', 'LonghandWidgets', '-configuration', 'Release', `SYMROOT=${tmp}/out`, `OBJROOT=${tmp}/obj`, `ARCHS=${cpu}`, `MARKETING_VERSION=${packager.appInfo.version}`, 'build']);
    run('xcrun', ['clang', '-O2', '-arch', cpu, '-mmacosx-version-min=14.0', '-c', path.join(__dirname, 'reload/addon.c'), '-o', `${tmp}/addon.o`]);
    run('xcrun', ['swiftc', '-O', '-target', cpu + '-apple-macos14.0', '-emit-library', '-module-name', 'LonghandReload', path.join(__dirname, 'reload/reload.swift'), `${tmp}/addon.o`, '-Xlinker', '-undefined', '-Xlinker', 'dynamic_lookup', '-o', node]);
    sign(node); sign(app, '--deep'); // everything Electron brought, before the widgets go in: they have permissions of their own that --deep would drop
    fs.mkdirSync(path.dirname(ext), { recursive: true }); run('ditto', [`${tmp}/out/Release/LonghandWidgets.appex`, ext]);
    sign(ext, '--options', 'runtime', '--entitlements', path.join(__dirname, 'Widgets.entitlements')); sign(app); run('codesign', ['--verify', '--deep', '--strict', app]);
    console.log('  • added the widgets for the macOS gallery');
  } catch (e) { throw new Error('The widgets could not be built.\n' + [e.stdout, e.stderr].join('\n').split('\n').filter(l => /error|failed/i.test(l)).slice(0, 12).join('\n') || e.message); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
};
