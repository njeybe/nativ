import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectEcosystems, NO_ECOSYSTEM_CHECK } from '../src/scanner/detectors/ecosystem-detector.ts';
import { detectProject } from '../src/scanner/detector.ts';
import { checkTools, isPlaceholderCheck } from '../src/scanner/detectors/placeholder-check.ts';
import { checkReportLines } from '../src/tools/init.ts';

const made = [];
const gradleTest = process.platform === 'win32' ? 'gradlew.bat test' : './gradlew test';

function makeProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-starter-'));
  made.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function profileOf(files, options = {}) {
  const dir = makeProject(files);
  const fileExists = (rel) => fs.existsSync(path.join(dir, rel));
  const readFileSafe = (abs) => (fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '');
  return detectEcosystems(dir, path.basename(dir), fileExists, readFileSafe, options);
}

try {
  const android = profileOf({
    'settings.gradle.kts': '',
    gradlew: '',
    'app/build.gradle.kts': '',
  }, { platform: 'linux' });
  assert.equal(android.framework, 'Android');
  assert.equal(android.projectType, 'Android Mobile App');
  assert.equal(android.verificationCommand, './gradlew test');
  assert.ok(android.ecosystemManifests.includes('app/build.gradle.kts'));

  const androidWindows = profileOf(
    { 'settings.gradle.kts': '', gradlew: '', 'app/build.gradle.kts': '' },
    { platform: 'win32' },
  );
  assert.equal(androidWindows.verificationCommand, 'gradlew.bat test');

  const gradleNoWrapper = profileOf({ 'settings.gradle': '', 'app/build.gradle': '' });
  assert.equal(gradleNoWrapper.verificationCommand, 'gradle test');

  const kmp = profileOf({
    'settings.gradle.kts': '',
    gradlew: '',
    'shared/build.gradle.kts': '',
    'app/build.gradle.kts': '',
  }, { platform: 'linux' });
  assert.equal(kmp.framework, 'Kotlin Multiplatform');
  assert.equal(kmp.verificationCommand, './gradlew test');

  const swift = profileOf({ 'Package.swift': '' });
  assert.equal(swift.projectType, 'Swift Package');
  assert.equal(swift.verificationCommand, 'swift test');

  const ios = profileOf({
    'App.xcodeproj/project.pbxproj': '',
    'App.xcodeproj/xcshareddata/xcschemes/Shop.xcscheme': '',
  });
  assert.equal(ios.framework, 'iOS Native');
  assert.equal(ios.verificationCommand, 'xcodebuild test -scheme Shop');
  assert.match(ios.verificationNote, /macOS/);

  const iosNoScheme = profileOf({ 'App.xcodeproj/project.pbxproj': '' });
  assert.equal(iosNoScheme.verificationCommand, NO_ECOSYSTEM_CHECK);
  assert.notEqual(iosNoScheme.verificationCommand, 'test');

  const iosSpacedScheme = profileOf({
    'App.xcodeproj/project.pbxproj': '',
    'App.xcodeproj/xcshareddata/xcschemes/My Shop.xcscheme': '',
  });
  assert.equal(iosSpacedScheme.verificationCommand, 'xcodebuild test -scheme "My Shop"');

  const iosUnsafeScheme = profileOf({
    'App.xcodeproj/project.pbxproj': '',
    'App.xcodeproj/xcshareddata/xcschemes/$(touch x).xcscheme': '',
  });
  assert.equal(iosUnsafeScheme.verificationCommand, NO_ECOSYSTEM_CHECK, 'an unsafe scheme reached the command');
  assert.match(iosUnsafeScheme.verificationNote, /no shared scheme/);

  const iosUnsafeThenSafe = profileOf({
    'App.xcodeproj/project.pbxproj': '',
    'App.xcodeproj/xcshareddata/xcschemes/$(touch x).xcscheme': '',
    'App.xcodeproj/xcshareddata/xcschemes/Shop.xcscheme': '',
  });
  assert.equal(iosUnsafeThenSafe.verificationCommand, 'xcodebuild test -scheme Shop', 'the safe scheme was skipped');
  assert.doesNotMatch(iosUnsafeThenSafe.verificationNote ?? '', /no shared scheme/);

  const aspnet = profileOf({
    'Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
  });
  assert.equal(aspnet.framework, 'ASP.NET Core');
  assert.equal(aspnet.verificationCommand, 'dotnet test');

  const maui = profileOf({
    'App.csproj': '<Project><PropertyGroup><UseMaui>true</UseMaui></PropertyGroup></Project>',
  });
  assert.equal(maui.projectType, 'MAUI Mobile App');
  assert.equal(maui.verificationCommand, 'dotnet test');

  const dotnetBelow = profileOf({
    'Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
  });
  assert.equal(dotnetBelow.verificationCommand, NO_ECOSYSTEM_CHECK, 'a folder one level down set the root check');

  const rails = profileOf({
    Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 7.1'\n",
    'spec/models/user_spec.rb': '',
  });
  assert.equal(rails.framework, 'Ruby on Rails');
  assert.equal(rails.verificationCommand, 'bundle exec rspec');

  const railsNoSpec = profileOf({ Gemfile: "gem 'rails'\n" });
  assert.equal(railsNoSpec.verificationCommand, 'bin/rails test');

  const capacitor = profileOf({
    'package.json': JSON.stringify({
      name: 'shop',
      dependencies: { '@capacitor/core': '7.0.0', react: '19.0.0' },
      devDependencies: { '@ionic/react': '8.0.0' },
      scripts: { build: 'vite build' },
    }),
  });
  assert.equal(capacitor.framework, 'Ionic + Capacitor');
  assert.equal(capacitor.verificationCommand, 'npm run build');

  const empty = profileOf({});
  assert.equal(empty.verificationCommand, NO_ECOSYSTEM_CHECK);

  const androidRoot = makeProject({
    'settings.gradle.kts': '',
    gradlew: '',
    'app/build.gradle.kts': '',
    'app/src/main/AndroidManifest.xml': '',
  });
  const info = detectProject(androidRoot);
  assert.equal(info.verificationCommand, gradleTest);
  assert.notEqual(info.repositoryType, 'Polyrepo / Multi-Service Workspace');
  assert.ok(!info.framework.startsWith('Services detected'));

  const twoServices = detectProject(makeProject({
    'web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
    'api/pyproject.toml': '[project]\nname = "api"\n',
  }));
  assert.equal(twoServices.verificationCommand, 'cd api && pytest && cd .. && cd web && npm test');
  assert.equal(twoServices.verificationNote, undefined);

  const spacedFolder = detectProject(makeProject({
    'my app/package.json': JSON.stringify({ name: 'app', scripts: { test: 'node --test' } }),
  }));
  assert.equal(spacedFolder.verificationCommand, 'cd "my app" && npm test');

  const script = JSON.stringify({ name: 'svc', scripts: { test: 'node --test' } });
  const unsafeNames = ['pay$(x)', 'a`b', '100%', "it's", '-flag', 'semi;colon'];
  const unsafeFiles = Object.fromEntries(unsafeNames.map((name) => [`${name}/package.json`, script]));
  const unsafeProject = detectProject(makeProject({
    'web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
    ...unsafeFiles,
  }));
  assert.equal(unsafeProject.verificationCommand, 'cd web && npm test', 'unsafe folders reached the command');
  for (const name of unsafeNames) {
    assert.ok(unsafeProject.verificationNote.includes(name), `note misses ${name}`);
  }

  if (process.platform !== 'win32') {
    const quoted = detectProject(makeProject({
      'web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
      'say "hi"/package.json': script,
      'back\\slash/package.json': script,
    }));
    assert.equal(quoted.verificationCommand, 'cd web && npm test', 'quote or backslash reached the command');
    assert.ok(quoted.verificationNote.includes('say "hi"'), 'note misses the quoted folder');
  }

  const dotnetService = detectProject(makeProject({
    'web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
    'Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
  }));
  assert.equal(dotnetService.verificationCommand, 'cd Api && dotnet test && cd .. && cd web && npm test');

  const dotnetOnly = detectProject(makeProject({
    'Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
  }));
  assert.equal(dotnetOnly.verificationCommand, 'cd Api && dotnet test');
  assert.equal(dotnetOnly.framework, 'Services detected: Api (ASP.NET Core)');
  assert.equal(dotnetOnly.projectType, 'ASP.NET Core Web Application');

  const dotnetInMonorepo = detectProject(makeProject({
    'package.json': JSON.stringify({ name: 'mono', workspaces: ['apps/*'], scripts: { test: 'node --test' } }),
    'apps/api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
  }));
  assert.equal(dotnetInMonorepo.verificationCommand, 'npm test && cd apps && cd api && dotnet test');

  const iosWithWeb = detectProject(makeProject({
    'web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
    'ios/App.xcodeproj/project.pbxproj': '',
    'ios/App.xcodeproj/xcshareddata/xcschemes/Shop.xcscheme': '',
  }));
  assert.equal(iosWithWeb.verificationCommand, 'cd ios && xcodebuild test -scheme Shop && cd .. && cd web && npm test');
  assert.match(iosWithWeb.verificationNote, /ios: xcodebuild runs only on macOS/);

  if (process.platform !== 'win32') {
    const danglingRoot = makeProject({
      'web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
      'apps/api/pyproject.toml': '[project]\nname = "api"\n',
    });
    fs.symlinkSync(path.join(danglingRoot, 'missing'), path.join(danglingRoot, 'broken'));
    fs.symlinkSync(path.join(danglingRoot, 'missing'), path.join(danglingRoot, 'apps', 'broken'));
    fs.symlinkSync(path.join(danglingRoot, 'missing'), path.join(danglingRoot, 'apps', 'api', 'broken'));
    const withDangling = detectProject(danglingRoot);
    assert.equal(
      withDangling.verificationCommand,
      'cd web && npm test && cd .. && cd apps && cd api && pytest',
    );
    assert.equal(withDangling.verificationNote, undefined);
  }

  const monorepo = detectProject(makeProject({
    'package.json': JSON.stringify({ name: 'mono', workspaces: ['packages/*'], scripts: { test: 'node --test' } }),
    'packages/ui/package.json': JSON.stringify({ name: 'ui', scripts: { test: 'vitest run' } }),
    'apps/web/pubspec.yaml': 'name: web\n',
    'services/api/pyproject.toml': '[project]\nname = "api"\n',
  }));
  assert.equal(
    monorepo.verificationCommand,
    'npm test && cd apps && cd web && flutter test && cd .. && cd .. && cd services && cd api && pytest',
  );
  assert.ok(!monorepo.verificationCommand.includes('packages/ui'), 'root check already runs the JS workspace');

  const withUnknown = detectProject(makeProject({
    'web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
    'docs/README.md': '',
    'ios/App.xcodeproj/project.pbxproj': '',
  }));
  assert.equal(withUnknown.verificationCommand, 'cd web && npm test');
  assert.match(withUnknown.verificationNote, /ios/);
  assert.doesNotMatch(withUnknown.verificationNote, /docs/);

  const noKnownCheck = detectProject(makeProject({ 'docs/README.md': '' }));
  assert.equal(noKnownCheck.verificationCommand, 'git diff --check');

  const capacitorApp = detectProject(makeProject({
    'package.json': JSON.stringify({
      name: 'shop',
      dependencies: { '@capacitor/core': '7.0.0', react: '19.0.0' },
      scripts: { build: 'vite build' },
    }),
    'android/settings.gradle.kts': '',
    'android/gradlew': '',
    'android/app/build.gradle.kts': '',
    'ios/App.xcodeproj/project.pbxproj': '',
    'ios/App.xcodeproj/xcshareddata/xcschemes/Shop.xcscheme': '',
  }));
  assert.equal(capacitorApp.verificationCommand, 'npm run build');
  assert.equal(capacitorApp.verificationNote, undefined);

  const webWithNativeFolder = detectProject(makeProject({
    'package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
    'android/settings.gradle.kts': '',
    'android/gradlew': '',
    'android/app/build.gradle.kts': '',
  }));
  assert.equal(webWithNativeFolder.verificationCommand, `npm test && cd android && ${gradleTest}`);

  const appsFlutterShell = detectProject(makeProject({
    'apps/shop/pubspec.yaml': 'name: shop\n',
    'apps/shop/android/settings.gradle.kts': '',
    'apps/shop/android/gradlew': '',
    'apps/shop/android/app/build.gradle.kts': '',
    'apps/shop/ios/App.xcodeproj/project.pbxproj': '',
    'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
  }));
  assert.equal(
    appsFlutterShell.verificationCommand,
    'cd apps && cd shop && flutter test && cd .. && cd .. && cd apps && cd web && npm test',
  );
  assert.equal(appsFlutterShell.verificationNote, undefined);

  assert.equal(isPlaceholderCheck('git diff --check'), true);
  assert.equal(isPlaceholderCheck('npm test'), false);
  assert.equal(isPlaceholderCheck(undefined), false);
  assert.deepEqual(checkTools('cd api && pytest && cd .. && cd web && npm test'), ['pytest', 'npm']);
  assert.deepEqual(checkTools('./gradlew test'), []);
  assert.deepEqual(checkTools('xcodebuild test -scheme Shop'), ['xcodebuild']);

  const allTools = () => true;
  assert.deepEqual(checkReportLines(twoServices, allTools), [], 'a real check prints nothing new');
  const placeholderLines = checkReportLines(noKnownCheck, allTools).join('\n');
  assert.match(placeholderLines, /No real check found for this project/);
  assert.match(placeholderLines, /nativ plan edit/);
  const npmMissing = checkReportLines(withUnknown, (name) => name !== 'npm').join('\n');
  assert.match(npmMissing, /The check needs npm, which is not installed/);

  console.log('starter checks ok');
} finally {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
}
