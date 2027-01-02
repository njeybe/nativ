import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { DatabaseEnv } from '../db/types.js';
import { detectExampleDbKeys, resolveConnections } from '../db/env-parser.js';
import { resolveProjectRoot } from '../core/root-resolver.js';
import { Tier1Liaison, type Tier1LiaisonOptions } from '../core/tier1-liaison.js';
import { attachActivityLog } from '../runner/activity-bridge.js';
import {
  AgentSupervisor,
  type AgentSupervisorOptions,
  type RunnerRecord,
  type RunnerTokenUsageEvent,
} from '../runner/agent-supervisor.js';

import {
  HttpError,
  LOOPBACK_HOSTS,
  readJsonBody,
  sendError,
  sendJson,
  sendPipelineError,
} from './http-utils.js';
import { AI_DIR } from './plan-utils.js';
import { PlanSaveError, STATE_NAMES } from '../modules/state/index.js';
import { STUDIO_API_VERSION } from '../modules/studio-api/index.js';
import { packageVersion } from '../modules/release/index.js';
import { DEFAULT_HEARTBEAT_MS, PipelineEventHub, type PipelineEventName } from './event-hub.js';
import {
  StudioSession,
  handleConnect,
  handleDataDelete,
  handleDataGet,
  handleDataPost,
  handleDataPut,
  handleDiff,
  handleExportContract,
  handleSchema,
  handleStatus,
  handleTestGenerate,
} from './routes/db-routes.js';
import {
  handlePipelineStatus,
  handlePipelineTasks,
  handleTaskAbort,
  handleTaskAction,
  handleTaskDispatch,
  handleTaskLogs,
  handleTaskRuns,
  runView,
} from './routes/task-routes.js';
import {
  handleProviders, handleSettings, handleSettingsChecked, handleSettingsSave,
} from './routes/settings-routes.js';
import {
  handleProviderConnect, handleProviderDisconnect, handleProviderKey,
} from './routes/connect-routes.js';
import { handleAgents } from './routes/agents-routes.js';
import { handleReviewBulk, handleReviewBulkUndo } from './routes/review-bulk-routes.js';
import { handleAttention, handleAttentionAct } from './routes/attention-routes.js';
import { handleInbox, handleInboxSend } from './routes/inbox-routes.js';
import { handlePlanChangeDecide, handlePlanChanges } from './routes/plan-change-routes.js';
import { handleProofArtifact, handleProofDecide, handleProofs } from './routes/proof-routes.js';
import { handleRisk } from './routes/risk-routes.js';
import { ActivityFeed } from './activity-feed.js';
import {
  handleActivity, handleLaneTranscript, handleRunTranscript, handleTaskChanges,
} from './routes/activity-routes.js';
import {
  describeWorktrees,
  handleWorktreeAction,
  handleWorktreeDiff,
} from './routes/worktree-routes.js';
import {
  createBenchmarkRunner,
  handleBenchmarks,
  handleTelemetryDetailed,
} from './routes/telemetry-routes.js';
import {
  handleEscalationResolve,
  handleEscalations,
  handleTriageConfig,
  handleTriageEvaluate,
  runAutoTriageQueue,
  triageView,
} from './routes/triage-routes.js';
import {
  createAutoReview, handleDigest, handleDigestSeen, handleDigestUndo, handleReviewRun,
  handleSuggestedLessons,
} from './routes/digest-routes.js';
import { handleFont, isFontPath } from './routes/font-routes.js';
import {
  handleQueuePause, handleQueueStart, handleQueueStatus, handleQueueStop, handleStop, stopStudioQueue,
} from './routes/queue-routes.js';
import { queueOwnsLoop } from '../runner/orchestrator.js';
import {
  handleBenchmarksSummary, handleHomeStats, handleScorecard, handleScorecardTask, handleUsage,
} from './routes/scorecard-routes.js';
import { handleHome, handleHomeSave } from './routes/home-routes.js';
import { handleBusinessReport, handleUsageBreakdown } from './routes/report-routes.js';
import { handleExplanationRequest, handleExplanations } from './routes/explain-routes.js';
import {
  handleLearningDecide, handleLearnings, handleStyleDecide, handleTaskRelease,
} from './routes/decide-routes.js';
import {
  acceptLaunchKey,
  createStudioSession,
  requireHuman,
  sessionView,
  type HumanSession,
} from './studio-session.js';

export const DEFAULT_STUDIO_PORT = 4983;

// Re-exports for backwards compatibility
export { DEFAULT_HEARTBEAT_MS, PipelineEventHub } from './event-hub.js';
export { writeContractSchema } from './routes/db-routes.js';
export { HttpError } from './http-utils.js';

export interface StudioServerOptions {
  port?: number;
  host?: string;
  cwd?: string;
  /** Dashboard HTML served at `/`. */
  html?: string | (() => string);
  /** Pre-seeded connection URLs; defaults to those resolved from .env files. */
  connections?: Partial<Record<DatabaseEnv, string | null>>;
  /** Interval between `heartbeat` events on /api/events. Defaults to 15s. */
  heartbeatMs?: number;
  /** Agent supervisor tuning (runner command, timeout budget, log buffer size). `cwd` is always the project root. */
  supervisor?: Omit<AgentSupervisorOptions, 'cwd'>;
  /** Tier 1 strategist transport (API key, model, fetch). Defaults to GEMINI_API_KEY and native fetch. */
  triage?: Tier1LiaisonOptions;
  /** Session key for human decisions. Defaults to a headless session that refuses every decision. */
  human?: HumanSession;
}

export interface StudioServerHandle {
  server: http.Server;
  url: string;
  port: number;
  close(): Promise<void>;
}

// The optional ?provider=<id> filter; absent stays undefined.
// The base branch comes from the route's own result; every entry carries the same one.
async function worktreesBody(root: string, feed: Parameters<typeof describeWorktrees>[1]) {
  const worktrees = await describeWorktrees(root, feed);
  return { ok: true, worktrees, baseBranch: worktrees[0]?.baseBranch ?? null };
}

function providerParam(url: URL): Record<string, unknown> {
  const value = url.searchParams.get('provider');
  return value === null ? {} : { provider: value };
}

function hostnameOf(value: string): string {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return '';
  }
}

/** Blocks DNS-rebinding and cross-site requests: only loopback Host/Origin are accepted. */
function assertLocalRequest(req: http.IncomingMessage): void {
  const host = hostnameOf(String(req.headers.host ?? ''));
  if (!LOOPBACK_HOSTS.has(host)) throw new HttpError(403, 'FORBIDDEN_HOST', 'Studio only accepts requests addressed to localhost');
  const origin = req.headers.origin;
  if (origin && origin !== 'null' && !LOOPBACK_HOSTS.has(hostnameOf(origin))) {
    throw new HttpError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed');
  }
}

export function createStudioServer(options: StudioServerOptions = {}): http.Server {
  const cwd = options.cwd ?? process.cwd();
  const resolved = options.connections ? null : resolveConnections(cwd);
  const initialMeta = resolved
    ? {
        dev: resolved.dev
          ? {
              sourceKey: resolved.dev.sourceKey,
              detectedFromExample: resolved.dev.detectedFromExample,
              exampleFile: resolved.dev.exampleFile,
              synthesized: resolved.dev.synthesized,
            }
          : null,
        prod: resolved.prod
          ? {
              sourceKey: resolved.prod.sourceKey,
              detectedFromExample: resolved.prod.detectedFromExample,
              exampleFile: resolved.prod.exampleFile,
              synthesized: resolved.prod.synthesized,
            }
          : null,
      }
    : undefined;
  const session = new StudioSession(
    options.connections ?? { dev: resolved?.dev?.url ?? null, prod: resolved?.prod?.url ?? null },
    cwd,
    initialMeta,
  );

  const human = options.human ?? createStudioSession({ headless: true });

  const renderHtml = () => {
    if (typeof options.html === 'function') return options.html();
    return options.html ?? '<!doctype html><title>nativ DB Studio</title><p>Studio API is running. See /api/status.</p>';
  };

  // Pipeline endpoints read the project that owns .ai/ (climbing out of .worktrees/task-* when needed).
  const root = resolveProjectRoot(cwd);
  // Tier 1 strategist: counters live for this server session; settings save to .nativ/config.json.
  const liaison = new Tier1Liaison(root, options.triage);
  const triageInFlight = new Map<string, Promise<ReturnType<typeof triageView>>>();

  let autoTriageTimer: NodeJS.Timeout | null = null;
  const scheduleAutoTriage = () => {
    if (autoTriageTimer) clearTimeout(autoTriageTimer);
    autoTriageTimer = setTimeout(() => {
      autoTriageTimer = null;
      runAutoTriageQueue(root, liaison, triageInFlight).catch(() => {});
    }, 150);
    autoTriageTimer.unref();
  };

  const scheduleAutoReview = createAutoReview(root);
  const REVIEW_TRIGGERS = (['planChanges', 'learnings', 'escalations', 'codeStyle'] as const)
    .map((name) => path.basename(STATE_NAMES[name].rel));

  const heartbeatMs = options.heartbeatMs && options.heartbeatMs > 0 ? options.heartbeatMs : DEFAULT_HEARTBEAT_MS;
  const events = new PipelineEventHub(path.join(root, AI_DIR), heartbeatMs, (file) => {
    if (file === path.basename(STATE_NAMES.escalations.rel)) {
      scheduleAutoTriage();
    }
    if (REVIEW_TRIGGERS.includes(file) && !queueOwnsLoop(root)) scheduleAutoReview();
  });

  // Only called when a provider's state really changed.
  const publishProviderChange = (): void => {
    events.publishChange('provider_change', { at: new Date().toISOString() });
  };

  const feed = new ActivityFeed(root, (count) => {
    events.publishChange('activity_change', { at: new Date().toISOString(), count });
  });

  // Background agent runs: lifecycle phases, stdout/stderr chunks and per-turn token usage
  // (native engine) fan out over /api/events.
  const supervisor = new AgentSupervisor({ ...options.supervisor, cwd: root });
  attachActivityLog(supervisor, root);
  supervisor.on('runner_status', (record: RunnerRecord) => events.publish('runner_status', runView(record)));
  supervisor.on('runner_log', (entry: unknown) => events.publish('runner_log', entry));
  supervisor.on('runner_token_usage', (usage: RunnerTokenUsageEvent) => events.publish('runner_token_usage', usage));

  // Concurrent "Run Benchmark" requests share one in-flight run.
  const runBenchmarkSuite = createBenchmarkRunner(root);

  const server = http.createServer(async (req, res) => {
    let pathname = '';
    try {
      assertLocalRequest(req);
      const url = new URL(req.url ?? '/', 'http://localhost');
      pathname = url.pathname;
      const fresh = url.searchParams.get('refresh') === '1';
      const route = `${req.method ?? 'GET'} ${url.pathname.replace(/\/+$/, '') || '/'}`;

      if (isFontPath(url.pathname)) return handleFont(req, res, url.pathname);

      switch (route) {
        case 'GET /':
        case 'GET /index.html': {
          if (acceptLaunchKey(res, url, human)) return;
          const html = renderHtml();
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': Buffer.byteLength(html),
            'Cache-Control': 'no-store',
            'X-Frame-Options': 'DENY',
            // https: images are allowed for media thumbnails; never leak the studio URL to those hosts.
            'Referrer-Policy': 'no-referrer',
            'Content-Security-Policy':
              "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'",
          });
          res.end(html);
          return;
        }
        case 'GET /api/status':
          return sendJson(res, 200, await handleStatus(session, fresh));
        case 'GET /api/env-info': {
          // fragmentedConfig is display-safe: host, port, user, database, hasPassword and a masked URL only.
          const info = detectExampleDbKeys(cwd);
          return sendJson(res, 200, { ...info, fragmentedDetected: info.fragmentedDetected ?? false, fragmentedConfig: info.fragmentedConfig ?? null });
        }
        case 'GET /api/schema':
          return sendJson(res, 200, await handleSchema(session, url.searchParams.get('env'), fresh));
        case 'GET /api/diff':
          return sendJson(res, 200, await handleDiff(session, cwd, url.searchParams.get('target'), fresh));
        case 'POST /api/connect':
          requireHuman(req, human);
          return sendJson(res, 200, await handleConnect(session, await readJsonBody(req)));
        case 'POST /api/export-contract':
          requireHuman(req, human);
          return sendJson(res, 200, await handleExportContract(session, cwd, await readJsonBody(req)));
        case 'GET /api/data':
          requireHuman(req, human);
          return sendJson(res, 200, await handleDataGet(session, url.searchParams));
        case 'POST /api/data':
          requireHuman(req, human);
          return sendJson(res, 200, await handleDataPost(session, cwd, await readJsonBody(req), req));
        case 'PUT /api/data':
          requireHuman(req, human);
          return sendJson(res, 200, await handleDataPut(session, cwd, await readJsonBody(req), req));
        case 'DELETE /api/data':
          requireHuman(req, human);
          return sendJson(res, 200, await handleDataDelete(session, cwd, await readJsonBody(req), req));
        case 'POST /api/tests/generate':
          requireHuman(req, human);
          return sendJson(res, 200, handleTestGenerate(cwd, await readJsonBody(req)));
        case 'GET /api/events':
          events.subscribe(res);
          return;
        case 'GET /api/pipeline/status':
          return sendJson(res, 200, handlePipelineStatus(root));
        case 'GET /api/pipeline/tasks':
          return sendJson(res, 200, handlePipelineTasks(root));
        case 'POST /api/pipeline/tasks/action':
          requireHuman(req, human);
          return sendJson(res, 200, await handleTaskAction(root, await readJsonBody(req)));
        case 'POST /api/pipeline/tasks/dispatch':
          requireHuman(req, human);
          return sendJson(res, 200, await handleTaskDispatch(supervisor, await readJsonBody(req), root));
        case 'POST /api/pipeline/tasks/abort':
          requireHuman(req, human);
          return sendJson(res, 200, await handleTaskAbort(supervisor, await readJsonBody(req)));
        case 'GET /api/pipeline/tasks/runs':
          return sendJson(res, 200, handleTaskRuns(supervisor, url.searchParams));
        case 'GET /api/pipeline/tasks/logs':
          return sendJson(res, 200, handleTaskLogs(supervisor, url.searchParams));
        case 'GET /api/pipeline/activity':
          return sendJson(res, 200, handleActivity(feed, url.searchParams));
        case 'GET /api/pipeline/tasks/changes':
          return sendJson(res, 200, await handleTaskChanges(root, url.searchParams));
        case 'GET /api/pipeline/risk':
          return sendJson(res, 200, await handleRisk(root, url.searchParams));
        case 'GET /api/pipeline/transcripts/lane':
          return sendJson(res, 200, handleLaneTranscript(root, url.searchParams));
        case 'GET /api/pipeline/runs/transcript':
          return sendJson(res, 200, handleRunTranscript(root, url.searchParams));
        case 'GET /api/pipeline/worktrees':
          return sendJson(res, 200, await worktreesBody(root, feed));
        case 'POST /api/pipeline/worktrees/action':
          requireHuman(req, human);
          return sendJson(res, 200, await handleWorktreeAction(root, await readJsonBody(req)));
        case 'GET /api/pipeline/worktrees/diff':
          return sendJson(res, 200, await handleWorktreeDiff(root, url.searchParams));
        case 'GET /api/pipeline/benchmarks':
          return sendJson(res, 200, handleBenchmarks(root));
        case 'POST /api/pipeline/benchmarks/run':
          requireHuman(req, human);
          return sendJson(res, 200, { ok: true, report: await runBenchmarkSuite() });
        case 'GET /api/pipeline/telemetry/detailed':
          return sendJson(res, 200, handleTelemetryDetailed(root, supervisor));
        case 'GET /api/pipeline/escalations':
          return sendJson(res, 200, handleEscalations(root, url.searchParams));
        case 'GET /api/pipeline/version':
          return sendJson(res, 200, { api: STUDIO_API_VERSION, core: packageVersion() });
        case 'GET /api/pipeline/session':
          return sendJson(res, 200, sessionView(req, human));
        case 'GET /api/pipeline/plan-changes':
          return sendJson(res, 200, handlePlanChanges(root, url.searchParams, req, human));
        case 'POST /api/pipeline/plan-changes/decide':
          requireHuman(req, human);
          return sendJson(res, 200, handlePlanChangeDecide(root, await readJsonBody(req)));
        case 'GET /api/pipeline/scorecard':
          return sendJson(res, 200, handleScorecard(root, url.searchParams));
        case 'GET /api/pipeline/scorecard/task':
          return sendJson(res, 200, handleScorecardTask(root, url.searchParams));
        case 'GET /api/pipeline/report':
          return sendJson(res, 200, handleBusinessReport(root, url.searchParams));
        case 'GET /api/pipeline/explanations':
          return sendJson(res, 200, handleExplanations(root, url.searchParams));
        case 'POST /api/pipeline/explanations/request':
          requireHuman(req, human);
          return sendJson(res, 200, handleExplanationRequest(root, await readJsonBody(req)));
        case 'GET /api/pipeline/usage':
          return sendJson(res, 200, handleUsage(root));
        case 'GET /api/pipeline/usage/breakdown':
          return sendJson(res, 200, handleUsageBreakdown(root, url.searchParams));
        case 'GET /api/pipeline/digest':
          return sendJson(res, 200, handleDigest(root, url.searchParams));
        case 'GET /api/pipeline/lessons/suggested':
          return sendJson(res, 200, handleSuggestedLessons(root));
        case 'POST /api/pipeline/digest/undo':
          requireHuman(req, human);
          return sendJson(res, 200, handleDigestUndo(root, await readJsonBody(req)));
        case 'POST /api/pipeline/digest/seen':
          requireHuman(req, human);
          return sendJson(res, 200, handleDigestSeen(root, await readJsonBody(req)));
        case 'POST /api/pipeline/review/run':
          requireHuman(req, human);
          return sendJson(res, 202, handleReviewRun(root, await readJsonBody(req)));
        case 'POST /api/pipeline/escalations/resolve':
          requireHuman(req, human);
          return sendJson(res, 200, await handleEscalationResolve(root, await readJsonBody(req)));
        case 'POST /api/pipeline/triage/evaluate':
          requireHuman(req, human);
          return sendJson(res, 200, await handleTriageEvaluate(root, liaison, triageInFlight, await readJsonBody(req)));
        case 'GET /api/pipeline/triage/status':
          return sendJson(res, 200, liaison.getStatus());
        case 'GET /api/pipeline/learnings':
          return sendJson(res, 200, handleLearnings(root, url.searchParams));
        case 'POST /api/pipeline/learnings/decide':
          requireHuman(req, human);
          return sendJson(res, 200, handleLearningDecide(root, await readJsonBody(req)));
        case 'POST /api/pipeline/style/decide':
          requireHuman(req, human);
          return sendJson(res, 200, handleStyleDecide(root, await readJsonBody(req)));
        case 'POST /api/pipeline/tasks/release':
          requireHuman(req, human);
          return sendJson(res, 200, handleTaskRelease(root, await readJsonBody(req)));
        case 'POST /api/pipeline/triage/config':
          requireHuman(req, human);
          return sendJson(res, 200, handleTriageConfig(liaison, await readJsonBody(req), scheduleAutoTriage));
        case 'GET /api/pipeline/queue':
          return sendJson(res, 200, handleQueueStatus(root));
        case 'POST /api/pipeline/queue/start':
          requireHuman(req, human);
          return sendJson(res, 200, handleQueueStart(root, supervisor, await readJsonBody(req)));
        case 'POST /api/pipeline/queue/pause':
          requireHuman(req, human);
          return sendJson(res, 200, handleQueuePause(root, await readJsonBody(req)));
        case 'POST /api/pipeline/queue/stop':
          requireHuman(req, human);
          return sendJson(res, 200, handleQueueStop(root, await readJsonBody(req)));
        case 'GET /api/pipeline/proofs':
          return sendJson(res, 200, handleProofs(root, url.searchParams));
        case 'GET /api/pipeline/proofs/artifact': {
          requireHuman(req, human);
          const artifact = handleProofArtifact(root, url.searchParams);
          const bytes = fs.readFileSync(artifact.file);
          res.writeHead(200, {
            'Content-Type': artifact.contentType,
            'Content-Length': bytes.length,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(bytes);
          return;
        }
        case 'POST /api/pipeline/proofs/decide':
          requireHuman(req, human);
          return sendJson(res, 200, handleProofDecide(root, await readJsonBody(req)));
        case 'GET /api/pipeline/agents':
          return sendJson(res, 200, handleAgents(root, feed));
        case 'GET /api/pipeline/attention':
          return sendJson(res, 200, handleAttention(root));
        case 'POST /api/pipeline/attention/act': {
          requireHuman(req, human);
          const reply = await handleAttentionAct(root, await readJsonBody(req), supervisor);
          events.publishChange('attention_change', { at: new Date().toISOString() });
          return sendJson(res, 200, reply);
        }
        case 'POST /api/pipeline/review/bulk':
          requireHuman(req, human);
          return sendJson(res, 200, handleReviewBulk(root, await readJsonBody(req)));
        case 'POST /api/pipeline/review/bulk/undo':
          requireHuman(req, human);
          return sendJson(res, 200, handleReviewBulkUndo(root, await readJsonBody(req)));
        case 'GET /api/pipeline/inbox':
          return sendJson(res, 200, handleInbox(root, url.searchParams));
        case 'POST /api/pipeline/inbox': {
          requireHuman(req, human);
          const reply = handleInboxSend(root, await readJsonBody(req));
          events.publishChange('inbox_change', { at: reply.message.at });
          return sendJson(res, 200, reply);
        }
        case 'GET /api/pipeline/providers':
          return sendJson(res, 200, await handleProviders(root, false, {}, providerParam(url), true));
        case 'POST /api/pipeline/providers/refresh':
          requireHuman(req, human);
          return sendJson(res, 200, await handleProviders(root, true, {}, await readJsonBody(req)));
        case 'GET /api/pipeline/benchmarks/summary':
          return sendJson(res, 200, handleBenchmarksSummary(root, url.searchParams));
        case 'GET /api/pipeline/studio/home':
          return sendJson(res, 200, handleHome(root));
        case 'GET /api/pipeline/studio/home/stats':
          return sendJson(res, 200, handleHomeStats(root));
        case 'PUT /api/pipeline/studio/home':
          requireHuman(req, human);
          return sendJson(res, 200, handleHomeSave(root, await readJsonBody(req)));
        case 'GET /api/pipeline/settings':
          if (url.searchParams.get('check') === '0') return sendJson(res, 200, handleSettings(root));
          return sendJson(res, 200, await handleSettingsChecked(root));
        case 'PUT /api/pipeline/settings': {
          requireHuman(req, human);
          const reply = await handleSettingsSave(root, await readJsonBody(req));
          if (reply.status === 200) events.publishChange('settings_change', { at: new Date().toISOString() });
          return sendJson(res, reply.status, reply.body);
        }
        case 'POST /api/pipeline/providers/connect': {
          requireHuman(req, human);
          const reply = await handleProviderConnect(root, await readJsonBody(req));
          if (reply.body.state === 'connected') publishProviderChange();
          return sendJson(res, reply.status, reply.body);
        }
        case 'POST /api/pipeline/providers/key': {
          requireHuman(req, human);
          const reply = await handleProviderKey(root, await readJsonBody(req));
          if (reply.body.ok === true) publishProviderChange();
          return sendJson(res, reply.status, reply.body);
        }
        case 'POST /api/pipeline/providers/disconnect': {
          requireHuman(req, human);
          const reply = await handleProviderDisconnect(root, await readJsonBody(req));
          if (reply.body.removed === true) publishProviderChange();
          return sendJson(res, reply.status, reply.body);
        }
        case 'POST /api/pipeline/stop':
          requireHuman(req, human);
          return sendJson(res, 200, handleStop(root, await readJsonBody(req)));
        case 'GET /favicon.ico':
          res.writeHead(204).end();
          return;
      }

      if (url.pathname.startsWith('/api/')) {
        const known = [
          '/api/status', '/api/env-info', '/api/schema', '/api/diff', '/api/connect', '/api/export-contract', '/api/data', '/api/tests/generate',
          '/api/events', '/api/pipeline/status', '/api/pipeline/tasks', '/api/pipeline/tasks/action', '/api/pipeline/tasks/dispatch',
          '/api/pipeline/tasks/abort', '/api/pipeline/tasks/runs', '/api/pipeline/tasks/logs', '/api/pipeline/worktrees',
          '/api/pipeline/worktrees/action', '/api/pipeline/worktrees/diff', '/api/pipeline/benchmarks', '/api/pipeline/benchmarks/run',
          '/api/pipeline/telemetry/detailed', '/api/pipeline/escalations', '/api/pipeline/escalations/resolve',
          '/api/pipeline/triage/evaluate', '/api/pipeline/triage/status', '/api/pipeline/triage/config',
          '/api/pipeline/activity', '/api/pipeline/tasks/changes', '/api/pipeline/risk', '/api/pipeline/runs/transcript',
          '/api/pipeline/transcripts/lane',
          '/api/pipeline/version', '/api/pipeline/session', '/api/pipeline/plan-changes', '/api/pipeline/plan-changes/decide',
          '/api/pipeline/digest', '/api/pipeline/digest/undo', '/api/pipeline/digest/seen',
          '/api/pipeline/lessons/suggested',
          '/api/pipeline/review/run', '/api/pipeline/learnings', '/api/pipeline/learnings/decide',
          '/api/pipeline/style/decide', '/api/pipeline/tasks/release',
          '/api/pipeline/scorecard', '/api/pipeline/scorecard/task', '/api/pipeline/usage',
          '/api/pipeline/usage/breakdown',
          '/api/pipeline/report', '/api/pipeline/explanations', '/api/pipeline/explanations/request',
          '/api/pipeline/queue', '/api/pipeline/queue/start', '/api/pipeline/queue/stop', '/api/pipeline/queue/pause', '/api/pipeline/stop',
          '/api/pipeline/agents', '/api/pipeline/inbox',
          '/api/pipeline/proofs', '/api/pipeline/proofs/artifact', '/api/pipeline/proofs/decide',
          '/api/pipeline/review/bulk', '/api/pipeline/review/bulk/undo',
          '/api/pipeline/attention', '/api/pipeline/attention/act', '/api/pipeline/providers',
          '/api/pipeline/providers/refresh', '/api/pipeline/settings',
          '/api/pipeline/providers/connect', '/api/pipeline/providers/key',
          '/api/pipeline/providers/disconnect',
          '/api/pipeline/benchmarks/summary', '/api/pipeline/studio/home',
          '/api/pipeline/studio/home/stats',
        ];
        if (known.includes(url.pathname.replace(/\/+$/, ''))) throw new HttpError(405, 'METHOD_NOT_ALLOWED', `${req.method} not allowed on ${url.pathname}`);
        throw new HttpError(404, 'NOT_FOUND', `No route for ${url.pathname}`);
      }
      throw new HttpError(404, 'NOT_FOUND', 'Not found');
    } catch (err) {
      const send = pathname.startsWith('/api/pipeline/') ? sendPipelineError : sendError;
      if (err instanceof HttpError) return send(res, err.status, err.code, err.message);
      // The owner needs the reason; a plan that could not be saved does not end the session.
      if (err instanceof PlanSaveError) return send(res, 500, 'PLAN_NOT_SAVED', err.message);
      // Unexpected failures: generic message only, to avoid echoing anything credential-bearing.
      session.invalidate();
      return send(res, 500, 'INTERNAL_ERROR', 'Unexpected studio server error');
    }
  });

  // Open SSE streams and in-flight agent runners would otherwise keep close() waiting forever.
  const closeServer = server.close.bind(server);
  server.close = ((callback?: (err?: Error) => void) => {
    stopStudioQueue(root);
    supervisor.shutdown('Studio server shutting down');
    feed.close();
    events.close();
    return closeServer(callback);
  }) as typeof server.close;

  return server;
}

/** Starts the studio on loopback, trying up to 10 consecutive ports if the preferred one is busy. */
export async function startStudioServer(options: StudioServerOptions = {}): Promise<StudioServerHandle> {
  const host = options.host ?? '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(hostnameOf(host))) throw new Error('Studio server may only bind to a loopback address');
  const basePort = options.port ?? DEFAULT_STUDIO_PORT;
  const server = createStudioServer(options);

  for (let attempt = 0; attempt < 10; attempt++) {
    const port = basePort === 0 ? 0 : basePort + attempt;
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
      });
      const actualPort = (server.address() as AddressInfo).port;
      return {
        server,
        port: actualPort,
        url: `http://localhost:${actualPort}`,
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || basePort === 0) throw err;
    }
  }
  throw new Error(`No free port found in range ${basePort}-${basePort + 9}`);
}
