import { createAccount, createClient, isSuccessful } from 'genlayer-js';
import { studionet } from 'genlayer-js/chains';

const $ = (id) => document.getElementById(id);
const client = createClient({ chain: studionet });
const explorer = 'https://explorer-studio.genlayer.com/txs';
const labels = { target: 'Repository and target branch', issue_reference: 'Required issue linked', merged_in_time: 'Merged by deadline', ci_passed: 'Required CI on merge commit' };
const sample = { repository: 'microsoft/vscode', issue: 351193, pr: 352740, run: 148327904538, name: 'Screenshots & Tests', app: 15368 };
const pageSize = 12;
let config, selected, total = 0, tasks = [], loading = false, busy = false, selectionRequest = 0;
let activeView = 'landing', filter = 'all', boardReady = false;
const viewTitles = { landing: 'Home', login: 'Sign in', lobby: 'Bounty board', detail: 'Bounty details', publish: 'Post a bounty', submissions: 'My submissions', published: 'My bounties' };
let signedIn = false;
try { signedIn = sessionStorage.getItem('pr-bounty-demo-session') === 'test'; } catch { /* Session can remain in memory. */ }
const historyKey = 'pr-acceptance-demo-activity-v1';
const previousStatusLabels = {
  '等待链上确认': 'Awaiting on-chain confirmation',
  '已发布': 'Posted',
  '验收通过': 'Verified',
  '验收未通过': 'Verification failed',
};
let activity;
try {
  const saved = JSON.parse(localStorage.getItem(historyKey) || '[]');
  activity = Array.isArray(saved) ? saved : [];
} catch { activity = []; }

function positive(value, label) {
  const text = String(value).trim();
  const number = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < 1) throw new Error(`Enter a valid ${label}.`);
  return number;
}

function githubLink(raw, kind) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('Enter a full GitHub URL.'); }
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.origin !== 'https://github.com' || url.username || url.password || parts.length !== 4 ||
      !/^[a-z0-9-]{1,39}$/i.test(parts[0]) || !/^[a-z0-9_-][a-z0-9_.-]{0,99}$/i.test(parts[1]) || parts[2] !== kind) {
    throw new Error(`Enter a GitHub ${kind === 'issues' ? 'issue' : 'pull request'} URL.`);
  }
  return { repo: parts.slice(0, 2).join('/').toLowerCase(), id: positive(parts[3], 'ID') };
}

function read(method, ...args) {
  return client.readContract({ address: config.address, functionName: method, args });
}

async function send(client, functionName, args, onHash) {
  const call = { address: config.address, functionName, args };
  const quote = await client.estimateTransactionFeesForWrite(call);
  const { distribution, feeValue, messageAllocations } = quote;
  const hash = await client.writeContract({ ...call, fees: { distribution, feeValue, messageAllocations } });
  onHash(hash);
  const receipt = await client.waitForTransactionReceipt({ hash, waitUntil: 'decided', interval: 3000, retries: 40 });
  if (!isSuccessful(receipt)) {
    const status = receipt.statusName ?? receipt.lifecycle?.state ?? 'unknown status';
    throw new Error(`Transaction failed (${status} / ${receipt.txExecutionResultName ?? 'unknown result'}).`);
  }
}

function createLink(label, href) {
  const link = document.createElement('a');
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = label;
  return link;
}

function showTx(id, hash) {
  const panel = $(id);
  const code = document.createElement('span');
  code.className = 'tx-hash';
  code.textContent = hash;
  panel.replaceChildren(code, createLink('Open transaction explorer', explorer));
  panel.hidden = false;
}

function feedback(id, message, tone = '') {
  const box = $(id);
  box.textContent = message;
  box.dataset.tone = tone;
  box.hidden = false;
}

function explain(error) {
  return error.shortMessage || error.message || 'Could not complete the action. Please try again.';
}

function taskUrl(id) {
  const url = viewUrl('detail');
  url.searchParams.set('task', id);
  return url;
}

function viewUrl(view) {
  const url = new URL(location.pathname, location.origin);
  if (view !== 'landing' && view !== 'detail') url.searchParams.set('view', view);
  return url;
}

function rememberActivity(hash, updates) {
  const previous = activity.find((entry) => entry.hash === hash);
  activity = [{ ...previous, ...updates, hash }, ...activity.filter((entry) => entry.hash !== hash)].slice(0, 50);
  try { localStorage.setItem(historyKey, JSON.stringify(activity)); } catch { /* Keep the current tab usable. */ }
  if (activeView === 'submissions' || activeView === 'published') renderHistory(activeView);
}

function renderHistory(view) {
  const panel = $(view + '-history');
  const entries = activity.filter((entry) => entry.view === view);
  const examples = (config?.historyExamples?.[view] ?? []).map((entry) => {
    if (view !== 'published') return entry;
    const task = tasks.find((task) => task.id === entry.taskId);
    return task ? { ...entry, status: `${task.acceptance ? 'Verified' : 'Open'} · ${task.reward_points} test points` } : entry;
  });
  $(view + '-examples').hidden = !examples.length;
  if (examples.length) $(view + '-demo').replaceChildren(historyRows(examples));
  if (!entries.length) {
    const message = document.createElement('p');
    message.textContent = view === 'submissions' ? 'No submissions from this browser yet.' : 'No bounties posted from this browser yet.';
    const action = document.createElement('a');
    const destination = view === 'submissions' ? 'lobby' : 'publish';
    action.href = viewUrl(destination);
    action.dataset.view = destination;
    action.textContent = viewTitles[destination];
    panel.replaceChildren(message, action);
    return;
  }
  panel.replaceChildren(historyRows(entries));
}

function historyRows(entries) {
  const list = document.createElement('ul');
  for (const entry of entries) {
    const row = document.createElement('li');
    const title = document.createElement(entry.taskId ? 'a' : 'strong');
    title.textContent = entry.title;
    if (entry.taskId) {
      title.href = taskUrl(entry.taskId);
      title.dataset.task = entry.taskId;
    }
    const status = document.createElement('p');
    status.textContent = previousStatusLabels[entry.status] ?? entry.status;
    const hash = document.createElement('code');
    hash.className = 'tx-hash';
    hash.textContent = entry.hash;
    row.append(title, status, hash, createLink('Open transaction explorer', explorer));
    list.append(row);
  }
  return list;
}

function showView(view, navigate = false) {
  if (view !== 'detail') selectionRequest++;
  if (navigate) history.pushState({}, '', viewUrl(view));
  activeView = view;
  const publicPage = view === 'landing' || view === 'login';
  $('public-shell').hidden = !publicPage;
  $('workspace').hidden = publicPage;
  $('profile-avatar').textContent = signedIn ? 'T' : 'D';
  $('profile-name').textContent = signedIn ? 'test' : 'Guest';
  $('profile-context').textContent = 'Local workspace';
  for (const name of Object.keys(viewTitles)) $(name + '-view').hidden = name !== view;
  $('top-publish').hidden = view === 'lobby' || view === 'publish';
  $('breadcrumb').textContent = viewTitles[view];
  for (const link of document.querySelectorAll('.navigation a')) {
    const current = view === 'detail' ? 'lobby' : view;
    if (link.dataset.view === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (view === 'submissions' || view === 'published') renderHistory(view);
  if (navigate) window.scrollTo(0, 0);
}

function reportRows(list, checks) {
  list.replaceChildren(...Object.entries(labels).map(([key, text]) => {
    const row = document.createElement('li');
    const value = document.createElement('strong');
    const skipped = key === 'ci_passed' && !(checks.target && checks.issue_reference && checks.merged_in_time);
    value.textContent = skipped ? 'Skipped' : checks[key] ? 'Passed' : 'Failed';
    value.classList.toggle('fail', !skipped && !checks[key]);
    value.classList.toggle('pending', skipped);
    row.append(text, value);
    return row;
  }));
  list.hidden = false;
}

function renderList() {
  if (!boardReady) return;
  const demoIds = new Set(config.demoTasks ?? []);
  const demoTasks = tasks.filter((task) => demoIds.has(task.id));
  const featuredIds = new Set([
    demoTasks.find((task) => !task.acceptance)?.id,
    demoTasks.find((task) => task.acceptance)?.id,
  ]);
  const query = $('search').value.trim().toLowerCase();
  const matching = tasks.filter((task) => {
    if (filter === 'open' && task.acceptance || filter === 'accepted' && !task.acceptance) return false;
    return !query || `${task.title} ${task.repository} #${task.issue_number} #${task.id}`.toLowerCase().includes(query);
  }).sort((a, b) => Number(Boolean(a.acceptance)) - Number(Boolean(b.acceptance)));
  const isArchived = (task) => demoIds.has(task.id) && !featuredIds.has(task.id);
  const visible = matching.filter((task) => !isArchived(task));
  const archived = matching.filter(isArchived);
  const count = total > tasks.length ? `${visible.length} shown · ${tasks.length} of ${total} loaded` : `${visible.length} ${visible.length === 1 ? 'bounty' : 'bounties'} on StudioNet`;
  const noResults = total > tasks.length ? 'No matches in the bounties loaded so far. Load more to continue.' : 'No matching bounties.';
  $('list-status').textContent = visible.length ? count : archived.length ? 'Matching bounties are under Past examples.' : noResults;
  $('tasks').replaceChildren(...visible.map(taskRow));
  $('demo-tasks').replaceChildren(...archived.map(taskRow));
  $('demo-history').hidden = archived.length === 0;
  $('demo-history-count').textContent = `${archived.length}`;
  if (query && archived.length) $('demo-history').open = true;
  $('list-footer').hidden = tasks.length >= total;
}

function taskRow(task) {
  const item = document.createElement('li');
  const link = document.createElement('a');
  const heading = document.createElement('span');
  const title = document.createElement('strong');
  const status = document.createElement('span');
  const meta = document.createElement('small');
  const points = document.createElement('span');
  link.href = taskUrl(task.id);
  link.className = 'task-link';
  heading.className = 'task-heading';
  title.className = 'task-title';
  title.textContent = task.title;
  status.className = task.acceptance ? 'chip good' : 'chip ready';
  status.textContent = task.acceptance ? 'Verified' : 'Open';
  meta.textContent = `${task.repository} · Issue #${task.issue_number} · Bounty #${task.id}`;
  points.className = 'task-points';
  points.textContent = `${task.reward_points} points`;
  heading.append(title, meta);
  link.append(heading, points, status);
  link.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openTask(task.id, true);
  });
  item.append(link);
  return item;
}

async function loadBoard(append = false) {
  if (loading) return;
  loading = true;
  $('refresh').disabled = true;
  $('more').disabled = true;
  try {
    const page = await read('list_tasks', append ? tasks.length : 0, pageSize);
    total = Number(page.total);
    tasks = append ? [...new Map([...tasks, ...page.tasks].map((task) => [task.id, task])).values()] : page.tasks;
    boardReady = true;
    renderList();
  } catch (error) {
    $('list-status').textContent = `Could not load bounties. Click Refresh to try again. ${explain(error)}`;
  } finally {
    loading = false;
    $('refresh').disabled = false;
    $('more').disabled = false;
  }
}

function renderTask(task) {
  $('detail-data').hidden = false;
  $('detail-title').textContent = task.title;
  $('detail-status').textContent = `Bounty #${task.id} · ${task.repository}`;
  const badge = $('detail-badge');
  badge.hidden = false;
  badge.textContent = task.acceptance ? 'Verified' : 'Open';
  badge.classList.toggle('good', Boolean(task.acceptance));
  badge.classList.toggle('ready', !task.acceptance);
  $('issue-link').href = `https://github.com/${task.repository}/issues/${task.issue_number}`;
  $('issue-link').textContent = `View GitHub issue #${task.issue_number}`;
  const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(task.merge_deadline));
  const ruleRow = ([key, value]) => {
    const row = document.createElement('div');
    const name = document.createElement('dt');
    const detail = document.createElement('dd');
    name.textContent = key;
    detail.textContent = value;
    row.append(name, detail);
    return row;
  };
  $('rules').replaceChildren(...[
    ['Target branch', task.base_branch], ['Merge deadline (local time)', date], ['Reward', `${task.reward_points} test points`],
  ].map(ruleRow));
  $('tech-rules').replaceChildren(...[['Required CI check', task.check_name], ['GitHub App ID', task.check_app_id]].map(ruleRow));
  $('verify-form').hidden = Boolean(task.acceptance);
  $('sample-pr').hidden = Boolean(task.acceptance) || !isSampleTask(task);
  $('settlement').hidden = !task.acceptance;
  if (task.acceptance) {
    const result = task.acceptance;
    const message = document.createElement('p');
    message.textContent = `GitHub user #${result.author_id} earned ${task.reward_points} test points.`;
    const list = document.createElement('ul');
    list.className = 'checks';
    reportRows(list, result.checks);
    const links = document.createElement('div');
    links.className = 'verify-links';
    links.append(createLink(`PR #${result.pr_number}`, `https://github.com/${task.repository}/pull/${result.pr_number}`));
    links.append(createLink('Merge commit and checks', `https://github.com/${task.repository}/commit/${result.merge_sha}/checks`));
    if (config.knownTx?.[task.id]) {
      const hash = document.createElement('span');
      hash.className = 'tx-hash';
      hash.textContent = config.knownTx[task.id];
      links.append(hash, createLink('Open transaction explorer', explorer));
    }
    $('settlement').replaceChildren(message, list, links);
  }
}

async function openTask(id, navigate = false) {
  if (navigate) {
    history.pushState({}, '', taskUrl(id));
    window.scrollTo(0, 0);
  }
  if (navigate || activeView === 'detail') showView('detail');
  const token = ++selectionRequest;
  if (selected?.id !== id) {
    $('verify-form').reset();
    for (const name of ['verify-status', 'verify-checks', 'verify-tx', 'detail-data', 'detail-badge']) $(name).hidden = true;
  }
  $('detail-status').textContent = 'Loading bounty…';
  try {
    const task = await read('get_task', id);
    if (token !== selectionRequest) return;
    selected = task;
    renderTask(task);
    renderList();
  } catch (error) {
    if (token !== selectionRequest) return;
    $('detail-data').hidden = true;
    $('detail-badge').hidden = true;
    $('detail-status').textContent = `Could not load the bounty. ${explain(error)}`;
  }
}

function isSampleTask(task) {
  return task.repository === sample.repository && task.issue_number === sample.issue &&
    task.check_name === sample.name && task.check_app_id === sample.app;
}

async function github(repository, path) {
  const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
    headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`GitHub could not be reached (HTTP ${response.status}). You can enter a CI check ID manually.`);
  return response.json();
}

async function findCheck(task, prId) {
  if ($('ci-id').value.trim()) return positive($('ci-id').value, 'CI check ID');
  if (prId === sample.pr && isSampleTask(task)) return sample.run;
  const pr = await github(task.repository, `/pulls/${prId}`);
  if (!pr.merged || !/^[a-f0-9]{40}$/.test(pr.merge_commit_sha ?? '')) throw new Error('Submit a merged pull request.');
  const query = new URLSearchParams({ check_name: task.check_name, app_id: task.check_app_id, filter: 'all', per_page: 100 });
  const data = await github(task.repository, `/commits/${pr.merge_commit_sha}/check-runs?${query}`);
  const run = data.check_runs.find((item) => item.name === task.check_name && item.app?.id === task.check_app_id && item.status === 'completed' && item.conclusion === 'success');
  if (!run) throw new Error('No successful run was found for the required CI check. You can enter a check ID for the contract to verify.');
  return run.id;
}

$('publish-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || !config) return;
  busy = true;
  $('publish').disabled = true;
  $('publish-tx').hidden = true;
  let submittedHash;
  try {
    const { repo, id } = githubLink($('issue-url').value.trim(), 'issues');
    const deadline = new Date($('deadline').value);
    if (Number.isNaN(deadline.valueOf())) throw new Error('Enter a merge deadline.');
    const args = [repo, id, $('branch').value.trim(), deadline.toISOString().replace('.000Z', 'Z'),
      $('check-name').value.trim(), positive($('app-id').value, 'GitHub App ID'), positive($('points').value, 'points value')];
    const account = createAccount();
    const publisher = createClient({ chain: studionet, account });
    feedback('publish-status', 'Checking the GitHub issue and estimating fees…');
    await send(publisher, 'create_task', args, (hash) => {
      submittedHash = hash;
      rememberActivity(hash, { view: 'published', title: `${repo} · Issue #${id}`, status: 'Awaiting on-chain confirmation' });
      showTx('publish-tx', hash);
      feedback('publish-status', 'Submitted. Waiting for on-chain confirmation…');
    });
    await loadBoard();
    let created = tasks.find((task) => task.publisher.toLowerCase() === account.address.toLowerCase());
    for (let offset = pageSize; !created && offset < total; offset += pageSize) {
      const page = await read('list_tasks', offset, pageSize);
      created = page.tasks.find((task) => task.publisher.toLowerCase() === account.address.toLowerCase());
    }
    feedback('publish-status', created ? `Bounty #${created.id} is live. You can share its page.` : 'Bounty posted. Refresh the board to find it.', 'success');
    rememberActivity(submittedHash, { taskId: created?.id, status: 'Posted' });
    if (created && activeView === 'publish') await openTask(created.id, true);
  } catch (error) {
    if (submittedHash) rememberActivity(submittedHash, { status: explain(error) });
    feedback('publish-status', explain(error), 'error');
  } finally {
    busy = false;
    $('publish').disabled = false;
  }
});

$('verify-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || !selected || selected.acceptance) return;
  const task = selected;
  busy = true;
  $('verify').disabled = true;
  $('verify-checks').hidden = true;
  $('verify-tx').hidden = true;
  let submittedHash;
  const stillSelected = () => activeView === 'detail' && selected?.id === task.id;
  try {
    const { repo, id } = githubLink($('pr-url').value.trim(), 'pull');
    if (repo !== task.repository) throw new Error(`Choose a pull request from ${task.repository}.`);
    feedback('verify-status', 'Finding the CI check and estimating fees…');
    const checkId = await findCheck(task, id);
    const attempt = crypto.randomUUID().replaceAll('-', '');
    const reviewer = createClient({ chain: studionet, account: createAccount() });
    await send(reviewer, 'verify_pr', [task.id, id, checkId, attempt], (hash) => {
      submittedHash = hash;
      rememberActivity(hash, { view: 'submissions', title: `PR #${id} · ${task.repository}`, taskId: task.id, status: 'Awaiting on-chain confirmation' });
      if (!stillSelected()) return;
      showTx('verify-tx', hash);
      feedback('verify-status', 'Submitted. GenLayer is verifying the evidence…');
    });
    const result = await read('get_attempt', attempt);
    if (result.task_id !== task.id) throw new Error('The transaction was confirmed. Refresh the bounty to check the result.');
    rememberActivity(submittedHash, { status: result.accepted ? 'Verified' : 'Verification failed' });
    if (stillSelected()) {
      if (result.accepted) await openTask(task.id);
      if (stillSelected()) {
        showTx('verify-tx', submittedHash);
        feedback('verify-status', result.accepted ? `PR #${id} passed verification.` : `PR #${id} did not meet the rules. No points were awarded.`, result.accepted ? 'success' : 'error');
        if (!result.accepted) reportRows($('verify-checks'), result.checks);
      }
    }
    await loadBoard();
  } catch (error) {
    if (submittedHash) rememberActivity(submittedHash, { status: explain(error) });
    if (stillSelected()) feedback('verify-status', explain(error), 'error');
  } finally {
    busy = false;
    $('verify').disabled = false;
  }
});

$('sample-task').addEventListener('click', () => {
  $('issue-url').value = `https://github.com/${sample.repository}/issues/${sample.issue}`;
  $('branch').value = 'main';
  const date = new Date('2026-12-10T00:00:00Z');
  $('deadline').value = new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('check-name').value = sample.name;
  $('app-id').value = sample.app;
  $('points').value = 100;
});
$('demo-login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('demo-password');
  if ($('demo-user').value.trim() !== 'test' || password.value !== 'test') {
    password.value = '';
    feedback('login-status', 'Incorrect username or password. Use test / test.', 'error');
    password.focus();
    return;
  }
  event.currentTarget.reset();
  $('login-status').hidden = true;
  signedIn = true;
  try {
    sessionStorage.setItem('pr-bounty-demo-session', 'test');
    location.assign(viewUrl('lobby'));
    return;
  } catch { /* Keep the session in memory when browser storage is unavailable. */ }
  showView('lobby', true);
  await ensureBoard();
});
$('login-submit').disabled = false;
$('sample-pr').addEventListener('click', () => {
  $('pr-url').value = `https://github.com/${sample.repository}/pull/${sample.pr}`;
  $('ci-id').value = '';
  $('pr-url').focus();
});
$('refresh').addEventListener('click', async () => {
  if (!config) return ensureBoard();
  await loadBoard();
});
$('more').addEventListener('click', () => loadBoard(true));
$('search').addEventListener('input', renderList);
$('find-task').addEventListener('click', () => $('task-list').focus({ preventScroll: true }));
for (const button of document.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    for (const option of document.querySelectorAll('[data-filter]')) option.setAttribute('aria-pressed', String(option === button));
    renderList();
  });
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-view], a[data-task]');
  if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (link.dataset.task) {
    if (config) openTask(Number(link.dataset.task), true);
  } else {
    const view = link.dataset.view;
    showView(view, true);
    if (view === 'lobby' && config) loadBoard();
    else if (view !== 'landing' && view !== 'login') ensureBoard();
  }
});

function taskFromUrl() {
  const raw = new URLSearchParams(location.search).get('task');
  return raw ? positive(raw, 'bounty ID') : 0;
}

async function route() {
  const requested = new URLSearchParams(location.search).get('view');
  try {
    const id = taskFromUrl();
    if (id) {
      showView('detail');
      await ensureBoard();
      if (activeView === 'detail' && taskFromUrl() === id) {
        if (config) await openTask(id);
        else $('detail-status').textContent = 'Could not load this on-chain bounty.';
      }
      return;
    }
    const view = ['login', 'lobby', 'publish', 'submissions', 'published'].includes(requested) ? requested : 'landing';
    showView(view);
    if (view !== 'landing' && view !== 'login') await ensureBoard();
  } catch (error) {
    showView('detail');
    $('detail-data').hidden = true;
    $('detail-status').textContent = explain(error);
  }
}

window.addEventListener('popstate', route);

let boardInitialization;
function ensureBoard() {
  if (config) return boardInitialization ?? Promise.resolve();
  boardInitialization ??= initialize().finally(() => { boardInitialization = undefined; });
  return boardInitialization;
}

async function initialize() {
  try {
    const response = await fetch('./board.json', {cache: 'no-cache', signal: AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error('The bounty board configuration is unavailable.');
    const settings = await response.json();
    if (!/^0x[0-9a-f]{40}$/i.test(settings.address)) throw new Error('The bounty board contract address is invalid.');
    config = settings;
    $('publish').disabled = false;
    await loadBoard();
    if (activeView === 'submissions' || activeView === 'published') renderHistory(activeView);
  } catch (error) {
    $('list-status').textContent = explain(error);
  }
}
route();
