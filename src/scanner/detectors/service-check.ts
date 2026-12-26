import fs from 'node:fs';
import path from 'node:path';
import { detectEcosystems, NO_ECOSYSTEM_CHECK } from './ecosystem-detector.js';
import type { EcosystemProfile } from './ecosystem-detector.js';
import { isSafeName, quoteName } from './native-ecosystems.js';
import { listServiceFolders, matchesWorkspace } from './workspace-detector.js';

export interface ServiceCheckInput {
  rootCheck: string;
  declaredWorkspaces: string[];
}

export interface ServiceCheck {
  command: string;
  note?: string;
}

interface CheckPart {
  folder: string;
  check: string;
}

// A folder with a segment that is not a safe name is left out of the command.
function isSafeFolder(folder: string): boolean {
  return folder.split('/').every(isSafeName);
}

function profileOfFolder(root: string, folder: string): EcosystemProfile {
  const absolute = path.join(root, folder);
  return detectEcosystems(
    absolute,
    path.basename(absolute),
    (relPath) => fs.existsSync(path.join(absolute, relPath)),
    (filePath) => (fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : ''),
  );
}

function checkFolder(
  root: string,
  folder: string,
): { manifests: string[]; check: string; note?: string } {
  const profile = profileOfFolder(root, folder);
  return {
    manifests: profile.ecosystemManifests,
    check: profile.verificationCommand,
    note: profile.verificationNote,
  };
}

export interface NamedService {
  name: string;
  framework: string;
  projectType: string;
}

// Service folders with a native toolchain that the service list does not show, such as a lone .NET API.
export function nativeServices(root: string): NamedService[] {
  return listServiceFolders(root).flatMap((folder) => {
    const profile = profileOfFolder(root, folder);
    const isNamed = profile.ecosystemManifests.length > 0 && profile.framework !== 'None detected';
    if (!isNamed || !profile.projectType) return [];
    return [{ name: folder, framework: profile.framework, projectType: profile.projectType }];
  });
}

const NATIVE_SHELL_FOLDERS = ['android', 'ios', 'macos', 'windows', 'linux'];
const MOBILE_DEPENDENCY = /^(react-native|expo|@capacitor\/|@ionic\/)/;

// A broken package.json is not a mobile app here; the ecosystem detector reports it.
function hasMobileDependency(pkgPath: string): boolean {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    return Object.keys(deps).some((name) => MOBILE_DEPENDENCY.test(name));
  } catch {
    return false;
  }
}

function isMobileAppFolder(absolute: string): boolean {
  if (fs.existsSync(path.join(absolute, 'pubspec.yaml'))) return true;
  return hasMobileDependency(path.join(absolute, 'package.json'));
}

// The android or ios folder of a mobile app belongs to that app, not to the service list.
function isNativeShellOfMobileApp(root: string, folder: string): boolean {
  if (!NATIVE_SHELL_FOLDERS.includes(path.posix.basename(folder))) return false;
  const owner = path.join(root, path.posix.dirname(folder));
  return isMobileAppFolder(owner);
}

function isCoveredByRootCheck(root: string, folder: string, declared: string[]): boolean {
  const rootHasPackage = fs.existsSync(path.join(root, 'package.json'));
  const folderHasPackage = fs.existsSync(path.join(root, folder, 'package.json'));
  return rootHasPackage && folderHasPackage && matchesWorkspace(folder, declared);
}

// Each part leaves the folder it entered with "cd .." so the next one starts at the root.
function joinParts(parts: CheckPart[]): string {
  const steps: string[] = [];
  let inside: string[] = [];
  for (const part of parts) {
    const target = part.folder ? part.folder.split('/') : [];
    for (let level = 0; level < inside.length; level++) steps.push('cd ..');
    for (const segment of target) steps.push(`cd ${quoteName(segment)}`);
    steps.push(part.check);
    inside = target;
  }
  return steps.join(' && ');
}

export function buildServiceCheck(root: string, input: ServiceCheckInput): ServiceCheck {
  const { rootCheck, declaredWorkspaces } = input;
  const rootHasCheck = rootCheck !== NO_ECOSYSTEM_CHECK;
  const isWorkspaceRoot = fs.existsSync(path.join(root, 'package.json')) || declaredWorkspaces.length > 0;
  if (rootHasCheck && !isWorkspaceRoot) return { command: rootCheck };

  const parts: CheckPart[] = rootHasCheck ? [{ folder: '', check: rootCheck }] : [];
  const unknownFolders: string[] = [];
  const notes: string[] = [];
  for (const folder of listServiceFolders(root)) {
    if (isNativeShellOfMobileApp(root, folder)) continue;
    if (isCoveredByRootCheck(root, folder, declaredWorkspaces)) continue;
    const { manifests, check, note } = checkFolder(root, folder);
    if (manifests.length === 0) continue;
    if (note) notes.push(`${folder}: ${note}`);
    if (check === NO_ECOSYSTEM_CHECK || !isSafeFolder(folder)) {
      unknownFolders.push(folder);
    } else {
      parts.push({ folder, check });
    }
  }

  if (unknownFolders.length > 0) {
    notes.unshift(`No known check for ${unknownFolders.join(', ')}, so they are not checked.`);
  }
  const note = notes.length > 0 ? notes.join(' ') : undefined;
  if (parts.length === 0) return { command: NO_ECOSYSTEM_CHECK, note };
  return { command: joinParts(parts), note };
}
