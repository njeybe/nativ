// Review page: in-place Details and Decide for one item, calling the existing decide routes.
export const reviewDecideScript = String.raw`  // ─── Review: Details and Decide in place ───
  var open = {};
  var busy = {};
  var gone = {};
  var reasons = {};

  function source(i) {
    var list = i.kind === 'lesson' ? pipe.lessons : (i.kind === 'escalation' ? pipe.escalations : pipe.planChanges);
    return (list || []).filter(function (x) { return (x.id || x.taskId) === i.id; })[0] || {};
  }

  function diffLines(change) {
    return Object.keys(change || {}).map(function (k) {
      return k + ': ' + (typeof change[k] === 'string' ? change[k] : JSON.stringify(change[k]));
    });
  }

  // The text and diff the owner reads before deciding.
  function detailLines(i) {
    var s = source(i);
    if (i.kind === 'lesson') return [s.insight || i.text].concat(s.details ? [s.details] : []);
    if (i.kind === 'escalation') {
      return [s.reason || s.details || i.text].concat(diffLines(s.proposedPatch));
    }
    return [s.reason || i.text].concat(diffLines(s.change));
  }

  function detailHtml(i) {
    return '<div class="rv-detail">' + detailLines(i).map(function (l) {
      return '<div class="rv-detail-line">' + esc(l) + '</div>';
    }).join('') + '</div>';
  }

  function choiceHtml(i) {
    var id = esc(i.id);
    var btn = function (act, text, variant) {
      return Studio.ui.button({ text: text, variant: variant, data: { name: 'id', value: i.id } })
        .replace('<button ', '<button data-act="' + act + '" ');
    };
    return '<div class="rv-choices"><input class="rv-reason" data-id="' + id + '" value="' +
      esc(reasons[i.id] || '') + '" placeholder="Reason (optional)" aria-label="Reason">' +
      btn('rv-approve', 'Approve', 'primary') + btn('rv-reject', 'Reject', 'outline') + '</div>';
  }

  function expandHtml(i) {
    var mode = open[i.id];
    if (busy[i.id]) return '<div class="rv-detail">Working...</div>';
    if (mode === 'details') return detailHtml(i);
    if (mode === 'decide') return detailHtml(i) + choiceHtml(i);
    return '';
  }

  function payload(i, decision) {
    var note = reasons[i.id] || '';
    var s = source(i);
    if (i.kind === 'escalation') {
      return ['/api/pipeline/escalations/resolve', { escalationId: i.id, decision: decision, notes: note, seen: s.seen }];
    }
    var route = i.kind === 'lesson' ? 'learnings' : 'plan-changes';
    return ['/api/pipeline/' + route + '/decide', { id: i.id, decision: decision, seen: s.seen, note: note }];
  }

  function itemOf(id) {
    return Studio.reviewItems().filter(function (x) { return x.id === id; })[0];
  }

  // The row leaves now and comes back, with the reason, if the server refuses.
  function decide(id, decision) {
    var i = itemOf(id);
    if (!i || busy[id]) return;
    var call = payload(i, decision);
    busy[id] = true;
    gone[id] = true;
    Studio.repaint('review');
    postJson(call[0], call[1]).then(function () {
      delete busy[id];
      toast(id + (decision === 'approve' ? ' approved' : ' rejected'), 'ok');
      return fetchPipeline(['lessons', 'planChanges', 'escalations', 'digest']);
    }, function (err) {
      delete busy[id];
      delete gone[id];
      toast(err.message);
    }).then(function () {
      delete gone[id];
      Studio.repaint('review');
    });
  }

  function toggle(el, mode) {
    var id = el.getAttribute('data-id');
    open[id] = open[id] === mode ? '' : mode;
    Studio.repaint('review');
  }
`;
