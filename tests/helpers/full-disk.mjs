// Loaded into a child process with NODE_OPTIONS=--import: a plan save fails as on a full disk, other writes work.
import fs from 'node:fs';
import path from 'node:path';

const realWriteFileSync = fs.writeFileSync;

fs.writeFileSync = function writeFileSync(file, ...rest) {
  if (/^master_plan\.json\..+\.tmp$/.test(path.basename(String(file)))) {
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  }
  return realWriteFileSync.call(this, file, ...rest);
};
