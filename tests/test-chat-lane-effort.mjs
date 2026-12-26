import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fromHookPayload } from '../src/core/activity/normalize.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-lane-effort-'));

const toolCall = (agent_type, effort) => fromHookPayload(
  {
    hook_event_name: 'PostToolUse',
    session_id: 's1',
    agent_id: 'a1',
    agent_type,
    cwd: root,
    tool_name: 'Read',
    tool_input: {},
    ...(effort === undefined ? {} : { effort }),
  },
  {},
);

assert.equal(toolCall('worker', { level: 'high' }).lane.effort, 'high');
assert.equal(toolCall('worker', { level: 'xhigh' }).lane.effort, 'xhigh');
assert.equal('effort' in toolCall('verifier').lane, false);
assert.equal('effort' in toolCall('Explore', { level: 'bogus' }).lane, false);
assert.equal('effort' in toolCall('Explore', { level: 1 }).lane, false);
console.log('chat-lane-effort: ok');
