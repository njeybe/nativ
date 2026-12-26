// The previous Studio (nativ studio --legacy) says it is deprecated on every page and still serves its pages.
// Run with `node --import tsx tests/test-studio-deprecation.mjs`: the renderer and server load from source.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

import { renderStudioHtml } from '../src/server/studio-ui.ts';
import { startStudioServer } from '../src/server/studio-server.ts';

const VERSION = '9.8.7-deprecation-test';
const NOTE = 'This is the previous Studio. It still works and will be removed in a later release. Run nativ studio for the new one.';
const NOTE_TAG = '<p class="muted" id="legacy-note">' + NOTE + '</p>';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-studio-deprecation-')));
let studio = null;

try {
  // 1. The note is in the page body, once, inside the main area that every page shares.
  {
    const html = renderStudioHtml({ version: VERSION });
    assert.equal(html.split(NOTE).length - 1, 1, 'the deprecation line must appear exactly once');
    assert.ok(html.includes(NOTE_TAG), 'the line must be a quiet paragraph with the legacy-note id');
    const mainStart = html.indexOf('<main ');
    const mainEnd = html.indexOf('</main>');
    const at = html.indexOf('id="legacy-note"');
    assert.ok(mainStart !== -1 && mainStart < at && at < mainEnd, 'the line must sit inside the main area');
    console.log('✔ The previous Studio renders the deprecation line once, inside the shared main area');
  }

  // 2. The previous Studio still serves its pages with the line in place.
  {
    fs.mkdirSync(path.join(dir, '.ai'));
    fs.writeFileSync(path.join(dir, '.ai', 'context.md'), '# Context\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, '.ai', 'master_plan.json'),
      JSON.stringify({
        version: '1.0.0',
        projectName: 'deprecation-fixture',
        lastUpdated: new Date().toISOString(),
        overallStatus: 'pending',
        activeMilestoneId: 'm1',
        milestones: [],
      }, null, 2),
      'utf8',
    );

    studio = await startStudioServer({
      port: 0,
      cwd: dir,
      connections: { dev: null, prod: null },
      html: () => renderStudioHtml({ version: VERSION }),
    });
    const res = await fetch(`${studio.url}/`);
    const served = await res.text();
    assert.equal(res.status, 200, 'GET / must still answer 200');
    assert.ok(served.includes(NOTE_TAG), 'GET / must serve the deprecation line');
    assert.ok(served.includes('new EventSource') && served.includes(VERSION), 'GET / must serve the dashboard');
    console.log('✔ The previous Studio still serves its dashboard with the deprecation line');
  }

  console.log('\nSTUDIO DEPRECATION TESTS PASSED');
} finally {
  if (studio) await studio.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
