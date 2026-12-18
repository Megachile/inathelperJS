const fs = require('fs');
const vm = require('vm');
const content = fs.readFileSync(require.resolve('../content.js'), 'utf8');
const shared = fs.readFileSync(require.resolve('../shared_api.js'), 'utf8');
const options = fs.readFileSync(require.resolve('../options.js'), 'utf8');

function setup() {
    const set = jest.fn().mockResolvedValue(undefined);
    const copy = jest.fn().mockResolvedValue(undefined);
    const scope = {
        document, console, setTimeout, clearTimeout, performance, Date,
        navigator: {onLine: true, clipboard: {writeText: copy}},
        browserAPI: {runtime: {getManifest: () => ({version: 'test'})}, storage: {local: {set}}},
        isExplorePage: () => false, API_BASE: 'https://example.test', getJWT: async () => 'secret-token',
        fetch: jest.fn(), debugLog: jest.fn(), updateProgressBar: jest.fn()
    };
    for (const [source, names] of [
        [content, ['createProgressModal', 'watchBulkStartup', 'generatePreActionStates']],
        [shared, ['showBulkReport', 'makeAPIRequest', 'safeFetch']],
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
    return {modal, watch, scope, actions, set, copy};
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
    expect(report).toContain('HTTP 429');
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
    expect(set).toHaveBeenCalledTimes(1);
    watch.stop();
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
});
