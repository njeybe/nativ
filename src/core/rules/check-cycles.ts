import type { CheckInput, RuleCheck, RuleHit } from './rule-types.js';
import type { ResolvedRef } from './import-graph.js';

type Edge = ResolvedRef & { target: { kind: 'file'; path: string } };
type Reverse = Map<string, string[]>;

// First pass of Kosaraju's algorithm. Load only reachable files and record DFS finish order.
function reachable({ files, scope, graph }: CheckInput) {
  const allowed = new Set(scope);
  const reverse: Reverse = new Map();
  const edges = new Map<string, Edge[]>();
  const order: string[] = [];

  function enter(file: string) {
    const refs = graph.refs(file).filter((ref): ref is Edge =>
      !ref.typeOnly && ref.via !== 'dynamic' && ref.target.kind === 'file' && allowed.has(ref.target.path),
    );
    edges.set(file, refs);
    return { file, refs, index: 0 };
  }

  for (const file of files) {
    if (edges.has(file)) continue;
    const stack = [enter(file)];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const edge = frame.refs[frame.index++];
      if (!edge) {
        order.push(frame.file);
        stack.pop();
        continue;
      }
      const to = edge.target.path;
      const parents = reverse.get(to) ?? [];
      parents.push(frame.file);
      reverse.set(to, parents);
      if (!edges.has(to)) stack.push(enter(to));
    }
  }
  return { reverse, edges, order };
}

function components(order: string[], reverse: Reverse) {
  const group = new Map<string, string>();
  for (const root of order.reverse()) {
    if (group.has(root)) continue;
    const stack = [root];
    group.set(root, root);
    while (stack.length) {
      for (const parent of reverse.get(stack.pop()!) ?? []) {
        if (group.has(parent)) continue;
        group.set(parent, root);
        stack.push(parent);
      }
    }
  }
  return group;
}

// One backwards breadth-first search gives shortest routes for all imports of this file.
function routes(file: string, reverse: Reverse, group: Map<string, string>) {
  const queue = [file];
  const next = new Map([[file, file]]);
  for (const current of queue) {
    for (const parent of reverse.get(current) ?? []) {
      if (next.has(parent) || group.get(parent) !== group.get(file)) continue;
      next.set(parent, current);
      queue.push(parent);
    }
  }
  return next;
}

export const checkCycles: RuleCheck = (input) => {
  const { reverse, edges, order } = reachable(input);
  const group = components(order, reverse);
  const hits: RuleHit[] = [];
  for (const file of input.files) {
    let next;
    for (const { target, line, text } of edges.get(file)!) {
      const what = target.path;
      if (group.get(what) !== group.get(file)) continue;
      next ??= routes(file, reverse, group);
      const path = [file, what];
      while (path[path.length - 1] !== file) path.push(next.get(path[path.length - 1])!);
      hits.push({ file, line, text, what, path, message: 'imports ' + what + ', which leads back to this file' });
    }
  }
  return hits;
};
