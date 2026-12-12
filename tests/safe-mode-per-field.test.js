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
        getFieldValueDetails: jest.fn(async (obs, id) => occupied.includes(id) ? { value: 'old' } : null),
        generatePreActionStates: async () => ({ '101': {} }),
        generateUniqueId: () => 'test', getCurrentUserId: async () => 1,
        handleFollowAndReviewPrevention: async () => ({}),
        handleStateRestoration: jest.fn(), performSingleAction: jest.fn(async () => ({ success: true })),
        storeUndoRecord: jest.fn(), createDetailedActionResultsModal: jest.fn(() => document.createElement('div'))
    };
    for (const name of ['generatePreliminaryUndoRecord', 'changesGridMetadata', 'validateBulkAction', 'executeBulkAction', 'generateUndoRecord']) vm.runInNewContext(extract(content, name), sandbox);
    vm.runInNewContext(extract(shared, 'runWithConcurrency'), sandbox);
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
        expect(s.storeUndoRecord.mock.calls[0][0].observations['101'].undoActions).toEqual([
            { type: 'updateObservationField', fieldId: '2' }, { type: 'reviewed', originalState: 'unreviewed' }
        ]);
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
        expect(s.storeUndoRecord).not.toHaveBeenCalled();
    });
});

describe('multiple actions on one observation', () => {
    afterEach(() => { document.body.replaceChildren(); });
    const run = (s, actions, modal = document.createElement('div')) =>
        s.executeBulkAction({ name: 'A + B', actions }, modal, () => false);
    const undo = s => s.storeUndoRecord.mock.calls[0][0].observations['101'].undoActions;

    test('only writes have undo entries and tags restore the initial list once', async () => {
        const s = setup();
        const tags = ['existing', 'first', 'second', 'failed'].map(tagText => ({type:'addTag', tagText}));
        s.performSingleAction.mockResolvedValueOnce({success:true, noActionNeeded:true})
            .mockResolvedValueOnce({success:true, previousTags:['existing']})
            .mockResolvedValueOnce({success:true, previousTags:['existing','first']})
            .mockResolvedValueOnce({success:false})
            .mockResolvedValueOnce({success:false});
        await run(s, [...tags, field('2')]);
        expect(undo(s)).toEqual([{type:'removeTag', tagText:'first', previousTags:['existing']}]);
        const summary = Object.values(s.createDetailedActionResultsModal.mock.calls[0][0]);
        expect(summary.map(row => row.actionConfig.tagText)).toEqual(['existing','first','second','failed',undefined]);
        expect(summary.map(row => row.success.length)).toEqual([0,1,1,0,0]);
        expect(summary[0].skipped).toHaveLength(1);
        expect(summary[3].failed).toHaveLength(1);
    });

    test('failed and successful annotations on the same field stay separate in results and undo', async () => {
        const s = setup();
        s.performSingleAction.mockResolvedValueOnce({success:false, error:'rejected'})
            .mockResolvedValueOnce({success:true, annotationUUID:'added'});
        const actions = ['2','3'].map(annotationValue => ({type:'annotation', annotationField:'1', annotationValue}));
        await run(s, actions);
        expect(undo(s)).toEqual([expect.objectContaining({type:'removeAnnotation', valueId:'3', uuid:'added'})]);
        const rows = Object.values(s.createDetailedActionResultsModal.mock.calls[0][0]);
        expect(rows.map(row => [row.actionConfig.annotationValue, row.success.length])).toEqual([['2',0],['3',1]]);
    });

    test('cancelling between buttons stops subsequent writes and keeps the completed undo', async () => {
        const s = setup();
        const modal = document.createElement('div');
        s.performSingleAction.mockImplementation(async () => {
            modal.dataset.cancelled = 'true';
            return {success:true};
        });
        s.handleStateRestoration.mockRejectedValue(new Error('timeout'));
        const result = await run(s, [field('2'), field('3')], modal);
        expect(result.errorMessages[0]).toContain('timeout');
        expect(s.performSingleAction).toHaveBeenCalledTimes(1);
        expect(undo(s)).toEqual([{type:'updateObservationField', fieldId:'2'}]);
    });

    test('Safe Mode at confirmation stays in effect when the stored preference changes', async () => {
        const s = setup(false);
        await s.executeBulkAction({actions:[field('1'), field('2')]}, document.createElement('div'), () => false, ['101'], true);
        expect(s.performSingleAction.mock.calls.map(call => call[0])).toEqual([field('2')]);
    });
});

test('a lagging tag read cannot drop a tag written by an earlier button', async () => {
    const writes = [];
    const s = {
        API_URL: 'https://example.test', debugLog: jest.fn(), getJWT: async () => 'test',
        safeFetch: async (url, options) => {
            if (options.method === 'PUT') writes.push(JSON.parse(options.body).observation.tag_list);
            return {ok:true, json:async () => ({results:[{tags:['existing']}]})};
        }
    };
    vm.runInNewContext(extract(content, 'addTag'), s);
    const added = [];
    for (const tag of ['A','B','a']) await s.addTag('101', tag, added);
    expect(writes).toEqual(['existing,A','existing,A,B']);
});

test('a failed field check never authorizes an overwrite', async () => {
    const s = setup();
    s.getFieldValueDetails.mockRejectedValue(new Error('offline'));
    await expect(s.validateBulkAction({actions:[field('1')]}, ['101'])).rejects.toThrow('offline');
    const result = await s.executeBulkAction({actions:[field('1'), {type:'reviewed'}]}, document.createElement('div'), () => false);
    expect(result.results.map(r => r.success)).toEqual([false, true]);
    expect(s.performSingleAction.mock.calls.map(call => call[0])).toEqual([{type:'reviewed'}]);
});

test('parallel list actions preserve all IDs and leave existing memberships out of undo', async () => {
    let saved = {customLists:[{id:'list', observations:[101]}]};
    const s = {browserAPI:{storage:{local:{
        get: async () => JSON.parse(JSON.stringify(saved)),
        set: async value => { saved = value; }
    }}}};
    vm.runInNewContext(shared.slice(shared.indexOf('let pendingListUpdate'), shared.indexOf('async function lookupTaxonById')), s);
    const update = s.addOrRemoveObservationFromList;
    await expect(update('1', 'missing')).rejects.toThrow('List not found');
    const results = await Promise.all(['101','102','103','104'].map(id => update(id, 'list')));
    expect(results[0].noActionNeeded).toBe(true);
    expect(saved.customLists[0].observations).toEqual([101,'102','103','104']);
    expect((await update('999','list',true)).noActionNeeded).toBe(true);
});
