// Renders both TestForge views from state sent by the extension.
// All text goes through textContent, so project code can never become markup.
(() => {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  const view = document.body.dataset.view;
  let state = null;
  let selected = null; // id of the mutant being inspected
  let logOpen = false;

  const run = (command, ...args) => () => vscode.postMessage({ command, args });

  /** h('div.muted', { title }, ...children) */
  function h(spec, props, ...children) {
    const [tag, ...classes] = spec.split('.');
    const node = document.createElement(tag);
    if (classes.length) node.className = classes.join(' ');
    for (const [key, value] of Object.entries(props || {})) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }

  const button = (label, onclick, props = {}, kind = '') => h(`button${kind && '.' + kind}`, { type: 'button', onclick, ...props }, label);
  const percent = (value) => (value === null || value === undefined ? 'n/a' : `${value}%`);

  /** Bars are SVG because the content policy forbids inline styles. */
  function bar(value, color, label) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 100 1');
    svg.setAttribute('preserveAspectRatio', 'none');
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('width', String(value || 0));
    rect.setAttribute('height', '1');
    rect.setAttribute('class', `fill-${color}`);
    svg.append(rect);
    return h('div.track', { role: 'img', 'aria-label': label }, svg);
  }

  // ---- Sidebar -------------------------------------------------------------

  function sidebar({ project, environment, activity, note, coverage, functions, review }) {
    if (!project) {
      return [h('div.stack', null, h('p', null, 'Open a folder with a Python project to see what is untested.'))];
    }
    const untested = functions.filter((f) => f.percent !== null && f.percent < 100).sort((a, b) => a.percent - b.percent);
    const verified = functions.filter((f) => f.verified);
    return [
      activity && busy(activity),
      coverage ? overview(coverage, note, activity) : firstRun(environment, activity),
      review && !activity && lastReview(review),
      coverage && h('section', null,
        h('h2.heading', null, h('span', null, 'Needs tests'), h('span.muted', null, String(untested.length))),
        untested.length
          ? h('ul', null, untested.map((f) => functionRow(f, activity)))
          : h('p.muted', null, 'Every measurable function is fully covered.')),
      verified.length > 0 && h('section', null,
        h('h2.heading', null, h('span', null, 'Verified'), h('span.muted', null, String(verified.length))),
        h('ul', null, verified.map(verifiedRow))),
      environment && setup(environment, activity),
    ];
  }

  function busy(activity) {
    const { title, progress } = activity;
    return h('div.busy', { role: 'status' }, h('span.pulse'),
      h('div', null, h('div', null, title), progress && h('div.muted', null, progress.message)),
      button('Cancel', run('cancel')));
  }

  function overview(coverage, note, activity) {
    const when = coverage.timestamp ? new Date(coverage.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : null;
    return h('section.stack', null,
      h('div', null,
        h('div.total', null, h('strong', null, percent(coverage.percent)), h('span.muted', null, `${coverage.coveredLines} of ${coverage.totalLines} lines covered`)),
        bar(coverage.percent, 'blue', `Coverage ${percent(coverage.percent)}`)),
      when && h('p.muted', null, `Measured ${when}`),
      coverage.stale > 0 && h('p.warn', null, `${coverage.stale} file(s) changed since then.`),
      note && h('p.warn', null, note),
      button('Refresh Coverage', run('refreshCoverage'), { disabled: Boolean(activity) }));
  }

  function firstRun(environment, activity) {
    const ready = environment && environment.python && !environment.pythonProblem;
    return h('section.stack', null,
      h('p', null, 'No coverage yet. TestForge runs your existing tests once to find functions that nothing tests.'),
      button('Measure Coverage', run('refreshCoverage'), { disabled: !ready || Boolean(activity) }, 'primary'));
  }

  const VERDICTS = {
    verified: ['Verified', 'good'],
    weak: ['Weak evidence', 'warn'],
    failed: ['Failed verification', 'bad'],
  };

  function lastReview(review) {
    const [label, tone] = VERDICTS[review.verdict];
    const mutants = review.valid ? ` · ${review.killed}/${review.valid} killed` : '';
    return h('section', null,
      h('h2.heading', null, review.decision === 'pending' ? 'Waiting for your review' : `Last review: ${review.decision}`),
      h('div.row', null, h('span.name', null, review.qualname), button('Open', run('openReview')), h(`span.where.${tone}`, null, label + mutants)));
  }

  function functionRow(f, activity) {
    return h('li.row', null,
      button(f.qualname, run('openFunction', f.uri, f.line), { title: `Go to ${f.file}:${f.line}` }, 'link.name'),
      button('Generate', run('generateTests', f.uri, f.qualname), { disabled: Boolean(activity), 'aria-label': `Generate tests for ${f.qualname}` }),
      h('span.where.muted', null, `${f.file} · ${f.percent === 0 ? 'untested' : `${f.percent}% covered`}`));
  }

  function verifiedRow(f) {
    const strong = f.verified.verdict === 'verified';
    return h('li.row', null,
      button(f.qualname, run('openFunction', f.uri, f.line), {}, 'link.name'),
      h(`span.${strong ? 'good' : 'warn'}`, null, `${f.verified.killed}/${f.verified.valid} killed`),
      h('span.where.muted', null, f.file));
  }

  function setup(environment, activity) {
    const item = (ok, name, detail, fix) =>
      h('li', null, h(`span.${ok ? 'good' : 'warn'}`, { 'aria-hidden': 'true' }, ok ? '✓' : '!'),
        h('div', null, name, detail && h('div.muted', null, detail), fix));
    const { python, pythonProblem, ollama, ollamaProblem, model, recommended } = environment;
    return h('section', null,
      h('h2.heading', null, h('span', null, 'Setup'), button('Check again', run('checkEnvironment'), { disabled: Boolean(activity) }, 'link')),
      h('ul.checks', null,
        item(python && !pythonProblem, python ? `Python ${python.version}` : 'Python',
          pythonProblem || `pytest ${python.pytest}, coverage ${python.coverage}`,
          python && pythonProblem && button('Install them', run('installPackages'), {}, 'link')),
        item(Boolean(ollama), ollama ? `Ollama ${ollama}` : 'Ollama', ollama ? null : ollamaProblem),
        ollama && item(Boolean(model), model || 'Model', model ? 'Runs on this computer' : `${ollamaProblem}. Recommended: ${recommended}`,
          button(model ? 'Change' : 'Choose a model', run('selectModel'), {}, 'link'))));
  }

  // ---- Review --------------------------------------------------------------

  const STAGES = [
    ['context', 'Read'], ['generate', 'Write tests'], ['validate', 'Check safety'],
    ['execute', 'Run on original'], ['coverage', 'Coverage'], ['mutate', 'Plant bugs'],
  ];

  function reviewView({ activity, result, decision, operators }) {
    if (activity) return [running(activity)];
    if (!result) {
      return [h('div.empty', null, h('h1', null, 'Nothing to review yet'),
        h('p.muted', null, 'Click “Generate Tests” above a function. The tests and the evidence for them will show up here.'),
        button('Measure Coverage', run('refreshCoverage')))];
    }
    const [label, tone] = VERDICTS[result.verdict];
    return [
      h('header.top', null,
        h('h1', null, result.qualname.replace(/#\d+$/, '')),
        h('p.muted', null, `${result.file} · ${result.source}${result.repaired ? ' · repaired once' : ''}`),
        h('div.verdict', null, h(`strong.${tone}`, null, label), h('span', null, summary(result)))),
      h('div.columns', null, h('div.pane', null, testsPane(result)), h('div.pane', null, evidence(result, operators))),
      actions(result, decision),
    ];
  }

  function summary(result) {
    if (result.verdict === 'failed') return result.reasons[0];
    const m = result.mutation;
    return m && m.score !== null
      ? `${result.tests.length} tests pass on your code and caught ${m.killed} of ${m.valid} planted bugs.`
      : `${result.tests.length} tests pass on your code.`;
  }

  function running({ title, progress }) {
    // A repair loops back to writing and checking, so show it at that step.
    const stage = progress ? (progress.stage === 'repair' ? 'generate' : progress.stage) : 'context';
    const current = STAGES.findIndex(([id]) => id === stage);
    return h('header.top', { role: 'status' },
      h('h1', null, title),
      h('ol.stages', null, STAGES.map(([, name], i) =>
        h(`li${i === current ? '.now' : ''}`, i === current ? { 'aria-current': 'step' } : null,
          i < current ? h('span.good', null, '✓') : i === current ? h('span.pulse') : null, name))),
      h('p.muted', null, progress ? progress.message : 'Starting'),
      progress && progress.total > 0 && bar((100 * progress.completed) / progress.total, 'violet', progress.message),
      h('p', null, button('Cancel', run('cancel'))));
  }

  function testsPane(result) {
    if (!result.code) return h('p.muted', null, 'No test file was produced.');
    const where = result.testFile ? `New file: ${result.testFile}` : 'Rejected test file (never ran)';
    return h('section', null, h('h2', null, where), source(result.code, result.testFile !== null),
      h('p.muted', null, `Covers ${result.qualname.replace(/#\d+$/, '')} in ${result.file}.`));
  }

  function evidence(result, operators) {
    return [
      h('section', null, h('h2', null, 'Why this verdict'), h('ul.reasons', null, result.reasons.map((r) => h('li', null, r)))),
      result.coverage && result.coverage.after !== null && h('section', null, h('h2', null, 'Coverage of this function'),
        h('div.delta', null,
          h('span.muted', null, 'Before'), bar(result.coverage.before, 'blue', `Before ${percent(result.coverage.before)}`), h('span', null, percent(result.coverage.before)),
          h('span.muted', null, 'After'), bar(result.coverage.after, 'violet', `After ${percent(result.coverage.after)}`), h('span', null, percent(result.coverage.after))),
        result.coverage.stillMissing.length > 0 && h('p.muted', null, `Still uncovered: line ${result.coverage.stillMissing.join(', ')}`)),
      result.mutation && mutants(result.mutation, operators),
      h('section', null, details(result)),
    ];
  }

  const STATUS = {
    killed: ['✓', 'Killed', 'good'], survived: ['✕', 'Survived', 'bad'],
    timeout: ['…', 'Timed out', 'warn'], invalid: ['–', 'Invalid', 'muted'],
  };

  function mutants(m, operators) {
    if (!m.mutants.length) return h('section', null, h('h2', null, 'Planted bugs'), h('p.muted', null, 'This function has nothing that the mutation operators can change.'));
    const ordered = [...m.mutants].sort((a, b) => a.line - b.line || a.id - b.id);
    // Open on a survivor, since that's what needs a decision.
    const current = ordered.find((x) => x.id === selected) || ordered.find((x) => x.status === 'survived') || ordered[0];
    const counts = { killed: m.killed, survived: m.survived, timeout: m.timedOut, invalid: m.invalid };
    return h('section', null,
      h('h2', null, 'Planted bugs'),
      h('div.score', null, h('strong', null, m.score === null ? 'No score' : `${m.score}%`), h('span.muted', null, `${m.killed} of ${m.valid} valid mutants killed`)),
      h('div.cells', null, ordered.map((x) => button(STATUS[x.status][0], () => { selected = x.id; render(`[data-id="${x.id}"]`); }, {
        'data-id': x.id, 'aria-pressed': String(x === current),
        'aria-label': `Line ${x.line}: ${x.description}, ${STATUS[x.status][1]}`, title: `Line ${x.line}: ${x.description}`,
      }, `cell.${x.status}`))),
      h('div.legend.muted', null, Object.entries(counts).filter(([, n]) => n > 0).map(([key, n]) => h('span', null, `${STATUS[key][0]} ${n} ${STATUS[key][1].toLowerCase()}`))),
      mutantCard(current, operators));
  }

  function mutantCard(x, operators) {
    const [, label, tone] = STATUS[x.status];
    const info = operators[x.operator];
    return h('div.mutant', null,
      h('div', null, h(`strong.${tone}`, null, label), h('span.muted', null, ` · line ${x.line} · ${info.label} ${x.description}`)),
      h('pre', null, h('div.bad', null, `- ${x.original}`), h('div.good', null, `+ ${x.mutated}`)),
      x.killedBy && h('p', null, 'Caught by ', h('code', null, x.killedBy)),
      x.detail && h('pre.muted', null, x.detail),
      x.status === 'survived' && h('p', null, `No test noticed this. ${info.hint} If the change makes no difference to behaviour, it can't be caught.`));
  }

  function details(result) {
    const node = h('details', { open: logOpen }, h('summary', null, 'Execution log'), h('pre', null, result.log));
    node.addEventListener('toggle', () => { logOpen = node.open; });
    const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
    return [h('p.muted', null, `Writing took ${seconds(result.generationMs)}, checking ${seconds(result.verificationMs)}.`), node];
  }

  function actions(result, decision) {
    if (decision === 'accepted') return h('footer.actions', null, h('span.good', null, `✓ Added as ${result.testFile}`), button('Refresh Coverage', run('refreshCoverage')));
    if (decision === 'rejected') return h('footer.actions', null, h('span', null, 'Rejected. Your project was not changed.'));
    const ran = result.testFile !== null;
    return h('footer.actions', null,
      button('Accept Test', run('acceptTest'), { disabled: result.verdict === 'failed' }, 'primary'),
      button('Reject Test', run('rejectTest'), { disabled: !ran }),
      button('Preview Changes', run('previewChanges'), { disabled: !ran }),
      button('Verify Again', run('runVerification'), { disabled: !result.code }),
      h('span.muted', null, 'Nothing is written until you accept.'));
  }

  // ---- Python highlighting -------------------------------------------------

  const TOKENS = /(?<c>#[^\n]*)|(?<s>[rbfRBF]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(?<k>\b(?:and|as|assert|async|await|class|def|elif|else|except|finally|for|from|if|import|in|is|lambda|not|or|pass|raise|return|try|while|with|yield|None|True|False)\b)|(?<d>@[\w.]+)|(?<n>\b\d[\d_.]*(?:e[+-]?\d+)?\b)/g;

  function source(code, added) {
    const lines = [[]];
    const push = (text, kind) => text.split('\n').forEach((part, i) => {
      if (i) lines.push([]);
      if (part) lines[lines.length - 1].push(kind ? h(`span.${kind}`, null, part) : part);
    });
    let end = 0;
    for (const match of code.matchAll(TOKENS)) {
      push(code.slice(end, match.index));
      push(match[0], Object.keys(match.groups).find((key) => match.groups[key] !== undefined));
      end = match.index + match[0].length;
    }
    push(code.slice(end).replace(/\n$/, ''));
    return h('div.source', { tabindex: '0', role: 'region', 'aria-label': 'Test file' },
      lines.map((parts, i) => h('div.ln', null, h('span', null, String(i + 1)), h('span', null, added ? '+' : ' '), h('pre', null, parts.length ? parts : ' '))));
  }

  // ---- Shell ---------------------------------------------------------------

  function render(focus) {
    if (!state) return;
    const scroll = window.scrollY;
    app.replaceChildren(...(view === 'sidebar' ? sidebar(state) : reviewView(state)).filter(Boolean));
    window.scrollTo(0, scroll);
    if (focus) document.querySelector(focus)?.focus();
  }

  window.addEventListener('message', (event) => {
    if (state && state.result && event.data.result !== undefined && !event.data.result) { selected = null; logOpen = false; }
    state = event.data;
    render();
  });
  vscode.postMessage({ command: 'ready' });
})();
