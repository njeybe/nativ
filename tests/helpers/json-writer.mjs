import { pathToFileURL } from 'node:url';

import { mutateJsonFileSync } from '../../dist/core/lock-manager.js';

// Adds each key, with its own name as value, in its own locked read-modify-write.
export function writeKeys(file, keys) {
  for (const key of keys) {
    mutateJsonFileSync(file, (current) => {
      current[key] = key;
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeKeys(process.argv[2], JSON.parse(process.argv[3]));
}
