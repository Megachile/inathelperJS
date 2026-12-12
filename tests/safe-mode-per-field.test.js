const fs = require('fs');
const vm = require('vm');
const path = require('path');
const content = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
const shared = fs.readFileSync(path.join(__dirname, '..', 'shared_api.js'), 'utf8');
const extract = (source, name) => source.match(new RegExp('(?:async )?function ' + name + '\\([^]*?\\n\\}'))[0];
const field = id => ({ type: 'observationField', fieldId: id, fieldName: id, fieldValue: 'new' });
function setup(safeMode = true, occupied = ['1']) {
    const sandbox = {
        console, document, debugLog: jest.fn(), BULK_CONCURRENCY: 8,
        gridInfo: { invalidate: jest.fn() }, REFRESH_SETTLE_MS: 2000,
        selectedObservations: new Set(['101']),
        browserAPI: { storage: { local: { get: (key, cb) => cb({ safeMode }) } } },
        runWithConcurrency: async (items, limit, fn) => { for (const item of items) await fn(item); },
        getFieldValueDetails: jest.fn(async (obs, id) => occupied.includes(id) ? { value: 'old' } : null),
        generatePreActionStates: async () => ({ '101': {} }),
        generatePreliminaryUndoRecord: async config => ({ observations: { '101': { undoActions: config.actions.filter(a => a.type === 'observationField').map(a => ({ type: 'updateObservationField', fieldId: a.fieldId })) } } }),
        handleFollowAndReviewPrevention: async () => ({}),
        handleStateRestoration: jest.fn(), performSingleAction: jest.fn(async () => ({ success: true })),
        storeUndoRecord: jest.fn(), createDetailedActionResultsModal: () => document.createElement('div')
    };
    for (const name of ['changesGridMetadata', 'validateBulkAction', 'executeBulkAction', 'generateUndoRecord']) vm.runInNewContext(extract(content, name), sandbox);
    vm.runInNewContext(extract(shared, 'summarizeBulkActionOutcomes'), sandbox);
    return sandbox;
}
describe('Safe Mode handles each field independently (#69)', () => {
    afterEach(() => { document.body.innerHTML = ''; });
    test('preview permits remaining fields and non-field actions, but blocks an entirely protected button', async () => {
        const s = setup();
        for (const actions of [[field('1'), field('2')], [field('1'), { type: 'reviewed' }]]) {
            const result = await s.validateBulkAction({ actions }, ['101']);
            expect(result.toProcess).toEqual(['101']);
            expect(result.toSkip[0].existingFields).toEqual({ '1': 'old' });
        }
        expect((await s.validateBulkAction({ actions: [field('1')] }, ['101'])).toProcess).toEqual([]);
    });
    test('execution skips occupied fields, runs remaining actions, and excludes protected fields from undo', async () => {
        const s = setup();
        const actions = [field('1'), field('2'), { type: 'reviewed' }];
        const result = await s.executeBulkAction({ actions }, document.createElement('div'), () => false);
        expect(s.gridInfo.invalidate).toHaveBeenCalledWith(['101'], 2000);
        expect(s.performSingleAction.mock.calls.map(call => call[0])).toEqual(actions.slice(1));
        expect(result.results.map(r => r.reason || r.success)).toEqual(['safe_mode_skip', true, true]);
        expect(s.handleStateRestoration).toHaveBeenCalledTimes(1);
        expect(s.storeUndoRecord.mock.calls[0][0].observations['101'].undoActions).toEqual([{ type: 'updateObservationField', fieldId: '2' }]);
        const summary = s.summarizeBulkActionOutcomes(result.results, actions);
        expect(summary['observationField-1'].skipped).toHaveLength(1);
        expect(summary['observationField-1'].failed).toHaveLength(0);
        expect(summary['observationField-2'].success).toHaveLength(1);
    });
    test('overwrite mode still executes every field and records old values', async () => {
        const s = setup(false);
        const actions = [field('1'), field('2')];
        const preview = await s.validateBulkAction({ actions }, ['101']);
        expect(preview.toProcess).toEqual(['101']);
        expect(preview.toSkip).toEqual([]);
        const result = await s.executeBulkAction({ actions }, document.createElement('div'), () => false);
        expect(s.performSingleAction).toHaveBeenCalledTimes(2);
        expect(result.overwrittenValues['101']['1']).toEqual({ oldValue: 'old', newValue: 'new' });
    });
    test('fully protected observations perform no writes and have no undo entry', async () => {
        const s = setup();
        await s.executeBulkAction({ actions: [field('1')] }, document.createElement('div'), () => false);
        expect(s.gridInfo.invalidate).toHaveBeenCalledWith([], 2000);
        expect(s.performSingleAction).not.toHaveBeenCalled();
        expect(s.handleStateRestoration).not.toHaveBeenCalled();
        expect(s.storeUndoRecord.mock.calls[0][0].observations).toEqual({});
    });
});
