// Finds backend code in languages nativ cannot read for routes: a web framework manifest plus source files.
import path from 'node:path';
import { listProjectFiles, readSource } from './source-files.js';

interface BackendLanguage {
  name: string;
  source: RegExp;
  manifest: RegExp;
  framework: RegExp;
}

const LANGUAGES: BackendLanguage[] = [
  {
    name: 'Python', source: /\.py$/i, manifest: /^(?:requirements\.txt|pyproject\.toml)$/i,
    framework: /\b(?:fastapi|django|flask|starlette|tornado|sanic|litestar|falcon|aiohttp)\b/i,
  },
  {
    name: 'Java', source: /\.java$/i, manifest: /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/i,
    framework: /spring-boot|springframework|quarkus|micronaut|javalin/i,
  },
  {
    name: 'Kotlin', source: /\.kt$/i, manifest: /^(?:build\.gradle(?:\.kts)?|pom\.xml)$/i,
    framework: /spring-boot|springframework|ktor|quarkus|micronaut/i,
  },
  {
    name: 'Go', source: /\.go$/i, manifest: /^go\.mod$/i,
    framework: /gin-gonic|labstack\/echo|gofiber|go-chi|gorilla\/mux/i,
  },
  {
    name: 'Ruby', source: /\.rb$/i, manifest: /^Gemfile$/,
    framework: /\b(?:rails|sinatra|roda|hanami)\b/i,
  },
  {
    name: 'PHP', source: /\.php$/i, manifest: /^composer\.json$/i,
    framework: /laravel\/framework|symfony\/|slim\/slim/i,
  },
  {
    name: 'C#', source: /\.cs$/i, manifest: /\.csproj$/i,
    framework: /Microsoft\.NET\.Sdk\.Web/,
  },
  {
    name: 'Rust', source: /\.rs$/i, manifest: /^Cargo\.toml$/,
    framework: /\b(?:axum|actix-web|rocket|warp)\b/i,
  },
];

/** A manifest covers the source files in its own folder and below. */
function under(dir: string, file: string): boolean {
  return dir === '.' || file.startsWith(`${dir}/`);
}

/** Names of the languages with a web framework manifest and source files, in a fixed order. */
export function unreadBackends(root: string): string[] {
  const files = listProjectFiles(root);
  const found: string[] = [];
  for (const lang of LANGUAGES) {
    const sources = files.filter((f) => lang.source.test(f));
    const manifests = files.filter((f) => lang.manifest.test(path.posix.basename(f)));
    const serving = manifests.some((m) => {
      const text = readSource(root, m);
      const dir = path.posix.dirname(m);
      return text !== null && lang.framework.test(text) && sources.some((s) => under(dir, s));
    });
    if (serving) found.push(lang.name);
  }
  return found;
}

/** `Python`, `Java and Kotlin`, `Go, Ruby and PHP`. */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function unsupportedReason(names: string[]): string {
  return `${joinNames(names)} ${names.length > 1 ? 'are' : 'is'} not supported`;
}
