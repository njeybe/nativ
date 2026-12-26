// Starter checks for projects whose tests run through a native toolchain instead of npm.
// Matchers run in order; the first one that matches names the project.

export interface NativeContext {
  platform: NodeJS.Platform;
  fileExists: (relPath: string) => boolean;
  listNames: (relDir: string) => string[];
  readFile: (relPath: string) => string;
}

export interface NativeProfile {
  runtime: string;
  framework: string;
  projectType: string;
  manifests: string[];
  // null means the project has no real check to run.
  check: string | null;
  note?: string;
}

type NativeMatcher = (ctx: NativeContext) => NativeProfile | null;

const GRADLE_FILES = [
  'settings.gradle', 'settings.gradle.kts', 'gradlew', 'gradlew.bat',
  'build.gradle', 'build.gradle.kts',
  'app/build.gradle', 'app/build.gradle.kts',
  'shared/build.gradle', 'shared/build.gradle.kts',
];
const IOS_CONTAINER = /\.(xcodeproj|xcworkspace)$/;
const DOTNET_FILE = /\.(sln|slnx|csproj)$/;
const MAUI_PATTERN = /Microsoft\.Maui|<UseMaui>\s*true/;
const ASPNET_PATTERN = /Microsoft\.NET\.Sdk\.Web|Microsoft\.AspNetCore/;
const RAILS_GEM = /gem\s+['"]rails['"]/;
// Only letters, digits, spaces and . _ - @ + may reach a command; a name may not start with a dash.
const SAFE_NAME = /^[\p{L}\p{Nd} ._@+-]+$/u;
const PLAIN_NAME = /^[\w.@+-]+$/;

export function isSafeName(name: string): boolean {
  return SAFE_NAME.test(name) && !name.startsWith('-');
}

// Plain names stay bare; names with a space or other letters are double-quoted.
export function quoteName(name: string): string {
  return PLAIN_NAME.test(name) ? name : `"${name}"`;
}

function isGradleRoot(ctx: NativeContext): boolean {
  return ctx.fileExists('settings.gradle') || ctx.fileExists('settings.gradle.kts') || ctx.fileExists('gradlew');
}

function gradleCheck(ctx: NativeContext): string {
  if (!ctx.fileExists('gradlew')) return 'gradle test';
  return ctx.platform === 'win32' ? 'gradlew.bat test' : './gradlew test';
}

function gradleProfile(
  ctx: NativeContext,
  runtime: string,
  framework: string,
  projectType: string,
): NativeProfile {
  return {
    runtime,
    framework,
    projectType,
    manifests: GRADLE_FILES.filter((rel) => ctx.fileExists(rel)),
    check: gradleCheck(ctx),
  };
}

function matchKotlinMultiplatform(ctx: NativeContext): NativeProfile | null {
  if (!isGradleRoot(ctx) || !ctx.fileExists('shared')) return null;
  return gradleProfile(ctx, 'Kotlin Multiplatform', 'Kotlin Multiplatform', 'Kotlin Multiplatform App');
}

function matchAndroid(ctx: NativeContext): NativeProfile | null {
  if (!isGradleRoot(ctx) || !ctx.fileExists('app')) return null;
  return gradleProfile(ctx, 'Kotlin / Java (Android)', 'Android', 'Android Mobile App');
}

function matchSwiftPackage(ctx: NativeContext): NativeProfile | null {
  if (!ctx.fileExists('Package.swift')) return null;
  return {
    runtime: 'Swift',
    framework: 'Swift Package Manager',
    projectType: 'Swift Package',
    manifests: ['Package.swift'],
    check: 'swift test',
  };
}

function findScheme(ctx: NativeContext, container: string): string | undefined {
  const schemeFile = ctx
    .listNames(`${container}/xcshareddata/xcschemes`)
    .find((name) => name.endsWith('.xcscheme'));
  return schemeFile?.replace(/\.xcscheme$/, '');
}

function matchIosApp(ctx: NativeContext): NativeProfile | null {
  const containers = ctx.listNames('').filter((name) => IOS_CONTAINER.test(name) && ctx.fileExists(name));
  if (containers.length === 0) return null;
  const found = containers.map((container) => findScheme(ctx, container)).find(Boolean);
  // A scheme name that could not be typed safely in a command counts as no scheme.
  const scheme = found && isSafeName(found) ? found : undefined;
  const notes = ['xcodebuild runs only on macOS'];
  if (!scheme) notes.push('no shared scheme found in xcshareddata/xcschemes');
  return {
    runtime: 'Swift / Objective-C',
    framework: 'iOS Native',
    projectType: 'iOS Mobile App',
    manifests: containers,
    check: scheme ? `xcodebuild test -scheme ${quoteName(scheme)}` : null,
    note: notes.join('; '),
  };
}

// Only the folder itself counts: dotnet test runs where a solution or project file sits.
function dotnetFiles(ctx: NativeContext): string[] {
  return ctx.listNames('').filter((name) => DOTNET_FILE.test(name) && ctx.fileExists(name));
}

function dotnetProfile(files: string[], framework: string, projectType: string): NativeProfile {
  return {
    runtime: '.NET (C#)',
    framework,
    projectType,
    manifests: files,
    check: 'dotnet test',
  };
}

function matchDotnet(ctx: NativeContext): NativeProfile | null {
  const files = dotnetFiles(ctx);
  if (files.length === 0) return null;
  const projectXml = files
    .filter((file) => file.endsWith('.csproj'))
    .map((file) => ctx.readFile(file))
    .join('\n');
  if (MAUI_PATTERN.test(projectXml)) return dotnetProfile(files, 'MAUI', 'MAUI Mobile App');
  if (ASPNET_PATTERN.test(projectXml)) {
    return dotnetProfile(files, 'ASP.NET Core', 'ASP.NET Core Web Application');
  }
  return dotnetProfile(files, '.NET', '.NET Application');
}

function matchRails(ctx: NativeContext): NativeProfile | null {
  if (!ctx.fileExists('Gemfile') || !RAILS_GEM.test(ctx.readFile('Gemfile'))) return null;
  return {
    runtime: 'Ruby',
    framework: 'Ruby on Rails',
    projectType: 'Rails Web Application',
    manifests: ['Gemfile', 'Gemfile.lock'].filter((rel) => ctx.fileExists(rel)),
    check: ctx.fileExists('spec') ? 'bundle exec rspec' : 'bin/rails test',
  };
}

const NATIVE_MATCHERS: NativeMatcher[] = [
  matchKotlinMultiplatform,
  matchAndroid,
  matchSwiftPackage,
  matchIosApp,
  matchDotnet,
  matchRails,
];

export function detectNativeEcosystem(ctx: NativeContext): NativeProfile | null {
  for (const match of NATIVE_MATCHERS) {
    const profile = match(ctx);
    if (profile) return profile;
  }
  return null;
}

// Ionic and Capacitor keep the web project's runtime and check; only the framework name changes.
export function hybridFramework(deps: Record<string, string>): string | undefined {
  const hasIonic = Object.keys(deps).some((name) => name.startsWith('@ionic/'));
  const hasCapacitor = Boolean(deps['@capacitor/core']);
  if (hasIonic && hasCapacitor) return 'Ionic + Capacitor';
  if (hasIonic) return 'Ionic';
  if (hasCapacitor) return 'Capacitor';
  return undefined;
}
