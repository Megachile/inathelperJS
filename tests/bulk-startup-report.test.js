const fs = require('fs');
const vm = require('vm');
const content = fs.readFileSync(require.resolve('../content.js'), 'utf8');
const shared = fs.readFileSync(require.resolve('../shared_api.js'), 'utf8');
const options = fs.readFileSync(require.resolve('../options.js'), 'utf8');

function setup() {
    const stored = {};
    const set = jest.fn(async data => Object.assign(stored, data));
    const copy = jest.fn().mockResolvedValue(undefined);
    const scope = {
        document, window, console, setTimeout, clearTimeout, setInterval, clearInterval, performance, Date, AbortController, recentApiAttempts: [],
        navigator: {onLine: true, clipboard: {writeText: copy}},
        browserAPI: {runtime: {getManifest: () => ({version: 'test'})}, storage: {local: {set, get: async () => stored}}},
        isExplorePage: () => false, API_BASE: 'https://example.test', getJWT: async () => 'secret-token',
        fetch: jest.fn(), debugLog: jest.fn(), updateProgressBar: jest.fn()
    };
    for (const [source, names] of [
        [content, ['createProgressModal', 'checkPublicApi', 'watchBulkStartup', 'generatePreActionStates']],
        [shared, ['showBulkReport', 'apiActivity', 'fetchApiAttempt', 'makeAPIRequest', 'safeFetch']],
        [options, ['displayBulkStartupReport']]
    ]) {
        for (const name of names) {
            const code = source.match(new RegExp('(?:async )?function ' + name + '\\([^]*?\\n\\}'))[0];
            vm.runInNewContext(code, scope);
        }
    }
    const modal = scope.createProgressModal();
    document.body.appendChild(modal);
    const actions = [{type: 'addTaxonId', comment: 'private-comment', taxonId: 987654321}];
    const watch = scope.watchBulkStartup(modal, 80, actions);
    return {modal, watch, scope, actions, set, copy, stored};
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    document.body.replaceChildren();
    jest.useRealTimers();
});

test('a slow batch captures retry timing without IDs, credentials, payloads or additional requests', async () => {
    const {scope, watch, modal, actions, set, copy} = setup();
    scope.fetch.mockResolvedValueOnce({status: 429, headers: {get: () => '90'}})
        .mockResolvedValueOnce({status: 200, ok: true, text: async () => '{"results":[{"id":123456789}]}'});
    const run = scope.generatePreActionStates(['123456789'], () => false, modal, actions, watch.trace);
    await jest.advanceTimersByTimeAsync(29999);
    expect(set).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    const report = set.mock.calls[0][0].lastBulkStartupReport;
    expect(report).toContain('R1 Observation read | HTTP 429');
    expect(report).toContain('429 retry ms 90000');
    expect(report).toContain('Bar: 0%');
    expect(report).not.toMatch(/secret-token|private-comment|123456789|987654321|https:|fields=/);
    expect(scope.fetch).toHaveBeenCalledTimes(1);
    expect(copy).not.toHaveBeenCalled();
    modal.querySelector('textarea').nextElementSibling.click();
    expect(copy).toHaveBeenCalledWith(report);
    await jest.advanceTimersByTimeAsync(60000);
    expect(await run).toHaveProperty('123456789');
    expect(scope.fetch).toHaveBeenCalledTimes(2);
    watch.stop('First observation processed');
    await jest.advanceTimersByTimeAsync(0);
    const final = set.mock.calls.at(-1)[0].lastBulkStartupReport;
    expect(final).toContain('R1 Observation read | HTTP 200');
    expect(final).toContain('R1 Observation read | HTTP 429');
    expect(final).toContain('First observation processed');
    document.body.innerHTML = '<section hidden id="bulkStartupReport"><div id="bulkStartupReportControls"></div></section>';
    scope.displayBulkStartupReport(report);
    expect(document.querySelector('textarea').value).toBe(report);
    scope.displayBulkStartupReport(undefined);
    expect(document.querySelector('section').hidden).toBe(true);
    expect(document.querySelector('textarea')).toBeNull();
});

test.each(['progress', 'cancel', 'removed'])('no report after %s', async reason => {
    const {watch, modal, set} = setup();
    if (reason === 'progress') watch.stop();
    if (reason === 'cancel') modal.dataset.cancelled = 'true';
    if (reason === 'removed') modal.remove();
    await jest.advanceTimersByTimeAsync(60000);
    expect(set).not.toHaveBeenCalled();
    watch.stop();
});

test('the initial write can be pending while the UI still says Fetching, and storage failure leaves a copy', async () => {
    const {scope, watch, modal, set} = setup();
    set.mockRejectedValueOnce(new Error('quota'));
    watch.stage('Running actions');
    scope.fetch.mockImplementation(() => new Promise(() => {}));
    scope.safeFetch('/identifications', {method: 'POST', body: 'sensitive'}, watch.trace);
    await jest.advanceTimersByTimeAsync(30000);
    expect(modal.querySelector('textarea').value).toContain('Stage: Running actions');
    expect(modal.querySelector('textarea').value).not.toContain('sensitive');
    expect(modal.textContent).toContain('Local storage failed');
    expect(scope.fetch).toHaveBeenCalledTimes(1);
    watch.stop();
});

test('a delayed batch is compared once and the saved report updates through recovery', async () => {
    const {scope, modal, actions, watch, stored, copy} = setup();
    let release;
    scope.fetch.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
        .mockResolvedValueOnce({status: 200, text: async () => 'private response'});
    const run = scope.generatePreActionStates(['123456789'], () => false, modal, actions, watch.trace);
    await jest.advanceTimersByTimeAsync(30000);
    expect(scope.fetch).toHaveBeenCalledTimes(2);
    const [url, options] = scope.fetch.mock.calls[1];
    expect(url).toBe('https://example.test/v2/observations?per_page=1&fields=(id:!t)');
    expect(options).toMatchObject({credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store'});
    expect(options.headers).toBeUndefined();
    expect(options.method).toBeUndefined();
    expect(stored.lastBulkStartupReport).toContain('Public API comparison: HTTP 200');
    scope.navigator.onLine = false;
    window.dispatchEvent(new Event('offline'));
    await jest.advanceTimersByTimeAsync(870000);
    expect(scope.fetch).toHaveBeenCalledTimes(2);
    release({status:200, text:async () => '{"results":[{"id":123456789}]}', ok:true});
    await run;
    watch.stage('Running actions');
    watch.stop('First observation processed');
    await jest.advanceTimersByTimeAsync(0);
    const report = stored.lastBulkStartupReport;
    expect(report).toContain('900000 ms elapsed');
    expect(report).toContain('time to headers ms 900000');
    expect(report).toContain('browser online false');
    expect(report).toContain('Observations returned 1');
    expect(report).toContain('First observation processed');
    expect(report).not.toMatch(/secret-token|private|123456789|example.test/);
    modal.querySelector('textarea').nextElementSibling.click();
    expect(copy).toHaveBeenCalledWith(report);
    expect(jest.getTimerCount()).toBe(0);
});

test('the comparison timeout never aborts the batch and deleted reports stay deleted', async () => {
    const {scope, modal, actions, watch, stored} = setup();
    scope.fetch.mockImplementationOnce(() => new Promise(() => {}))
        .mockImplementationOnce((url, {signal}) => new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('abort')));
        }));
    scope.generatePreActionStates(['101'], () => false, modal, actions, watch.trace);
    await jest.advanceTimersByTimeAsync(40000);
    expect(stored.lastBulkStartupReport).toContain('Timed out in 10000 ms');
    expect(scope.fetch.mock.calls[0][1].signal).toBeUndefined();
    delete stored.lastBulkStartupReport;
    await jest.advanceTimersByTimeAsync(60000);
    watch.stop();
    await jest.advanceTimersByTimeAsync(0);
    expect(stored.lastBulkStartupReport).toBeUndefined();
    expect(scope.fetch).toHaveBeenCalledTimes(2);
});

test('a slow body is distinguished from a request waiting for headers', async () => {
    const {scope, modal, actions, watch, stored} = setup();
    scope.fetch.mockResolvedValueOnce({status:200, text: () => new Promise(() => {})});
    scope.generatePreActionStates(['101'], () => false, modal, actions, watch.trace);
    await jest.advanceTimersByTimeAsync(30000);
    expect(scope.fetch).toHaveBeenCalledTimes(1);
    expect(stored.lastBulkStartupReport).toContain('HTTP 200');
    expect(stored.lastBulkStartupReport).not.toContain('body received');
    watch.stop();
});

test('prior activity counts only recent attempts and includes pending requests and rate limits', () => {
    const {scope, watch} = setup();
    scope.recentApiAttempts.push({start:0, status:429}, {start:5000, status:'failed'},
        {start:40000, status:429}, {start:41000, status:'waiting'});
    expect(scope.apiActivity(61000)).toBe('attempts 3, HTTP 429 count 1, network errors 1, awaiting headers 1');
    watch.stop();
});
