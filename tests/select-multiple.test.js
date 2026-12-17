const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync(require.resolve('../content.js'), 'utf8');

function setup(pathname = '/observations/123') {
    document.body.innerHTML = '<div id="bar"></div><div id="actions"></div><textarea></textarea>';
    const s = {
        browserAPI: { storage: { local: { get: jest.fn() } } },
        selectedObservations: new Set(), validateAndRunBulkAction: jest.fn(async () => {}),
        bulkActionModeEnabled: false, bulkActionManuallyHidden: false,
        enableBulkActionMode: jest.fn(), applyBulkActionFromShortcut: jest.fn(),
        window, document, location: { pathname }, console, dragHandle: document.querySelector('#bar'),
        gearButton: document.createElement('button'), buttonContainer: document.querySelector('#actions'),
        debugLog: jest.fn(), debugButtonCreation: jest.fn(), editModeEnabled: false,
        animateButton: jest.fn(), animateButtonResult: jest.fn(), displayWarning: jest.fn(),
        refreshEnabled: true, refreshObservation: jest.fn(async () => {}),
        performActions: jest.fn(async actions => actions.map(() => ({ success: true })))
    };
    vm.runInNewContext(src.slice(src.indexOf('const individualPage'), src.indexOf('buttonDiv.insertBefore(dragHandle')) +
        src.slice(src.indexOf('function createButton(config)'), src.indexOf('function formatShortcut(')), s);
    vm.runInNewContext('hasVisibleActions = true; renderSelection();', s);
    s.createButton({ name: 'A', actions: [1,2] });
    s.createButton({ name: 'B', actions: [3] });
    const [a,b] = s.buttonContainer.querySelectorAll('button');
    const key = (key, opts = {}) => s.handleSelectionKey(new KeyboardEvent('keydown', { key, cancelable: true, ...opts }));
    return { s, a, b, key, toggle: document.querySelector('#inathelper-select-multiple') };
}

test('select, deselect and apply once in selection order with one refresh', async () => {
    const {s,a,b,key,toggle} = setup();
    toggle.click();
    a.click();
    b.click();
    a.click();
    expect(a.hasAttribute('aria-pressed')).toBe(false);
    a.click();
    a.focus();
    expect(toggle.textContent).toContain('Apply 2');
    expect(s.performActions).not.toHaveBeenCalled();
    expect(key('Enter')).toBe(true);
    key('Enter', {repeat:true});
    b.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(s.performActions.mock.calls).toEqual([[[3,1,2], '123']]);
    expect(s.refreshObservation).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute('aria-label')).toBe('Select multiple');
    expect(b.hasAttribute('aria-pressed')).toBe(false);
});

test('Shift-click starts selection, typing is safe and Escape cancels', () => {
    const {s,a,key} = setup();
    a.dispatchEvent(new MouseEvent('click', {shiftKey:true}));
    expect(a.getAttribute('aria-pressed')).toBe('true');
    document.querySelector('textarea').focus();
    expect(key('Enter')).toBe(false);
    a.focus();
    expect(key('Escape')).toBe(true);
    expect(s.performActions).not.toHaveBeenCalled();
    a.click();
    expect(s.performActions).toHaveBeenCalledWith([1,2], undefined);
});

test('partial results flag the affected button and skip refresh', async () => {
    const {s,a,b,toggle} = setup();
    s.performActions.mockResolvedValue([{success:true}, {success:true}]);
    toggle.click();
    a.click();
    b.click();
    await s.applyPendingButtons();
    expect(s.animateButtonResult.mock.calls).toEqual([[a,'success'],[b,'failure']]);
    expect(s.refreshObservation).not.toHaveBeenCalled();
});

test.each(['/observations/identify', '/observations'])('%s runs one ordered batch on Enter', async pathname => {
    const {s,a,b,key,toggle} = setup(pathname);
    b.dispatchEvent(new MouseEvent('click', {shiftKey:true}));
    expect(s.enableBulkActionMode).toHaveBeenCalledTimes(1);
    a.click();
    key('Enter');
    expect(s.validateAndRunBulkAction).not.toHaveBeenCalled();
    s.selectedObservations = new Set(['42','43']);
    s.renderSelection();
    expect(toggle.textContent).toContain('Apply 2 to 2 obs');
    key('Enter');
    key('Enter', {repeat:true});
    expect(s.validateAndRunBulkAction.mock.calls).toEqual([[{name:'B + A', actions:[3,1,2]}]]);
    expect(s.performActions).not.toHaveBeenCalled();
});

test('Identify popup takes priority over a grid selection and changing observations cancels', async () => {
    const {s,a,b,toggle} = setup('/observations/identify');
    s.bulkActionModeEnabled = true;
    s.selectedObservations.add('99');
    document.body.insertAdjacentHTML('beforeend', '<div class="ObservationModal FullScreenModal"><div class="obs-modal-header"><a href="/observations/42"></a></div></div>');
    toggle.click();
    a.click();
    b.click();
    await s.applyPendingButtons();
    expect(s.performActions.mock.calls).toEqual([[[1,2,3], '42']]);
    toggle.click();
    a.click();
    document.querySelector('a').href = '/observations/43';
    await s.applyPendingButtons();
    expect(s.performActions).toHaveBeenCalledTimes(1);
    expect(s.validateAndRunBulkAction).not.toHaveBeenCalled();
});

test('Explore buttons start selection and then open bulk confirmation for the clicked action', () => {
    const {s,a,b} = setup('/observations');
    a.click();
    expect(s.enableBulkActionMode).toHaveBeenCalledTimes(1);
    expect(s.applyBulkActionFromShortcut).not.toHaveBeenCalled();
    s.bulkActionModeEnabled = true;
    b.click();
    expect(s.applyBulkActionFromShortcut).toHaveBeenCalledWith(expect.objectContaining({name:'B'}));
    expect(s.performActions).not.toHaveBeenCalled();
});

test.each([true, false])('bulk validation keeps the original IDs and honors confirmation (%s)', async proceed => {
    const combined = {name: 'A + B', actions: [1,2,3]};
    const s = {
        document, selectedObservations: new Set(['42','43']),
        browserAPI: {storage: {local: {get: async () => ({safeMode:true})}}},
        validateBulkAction: jest.fn(async () => ({toSkip: [{observationId:'42'}]})),
        highlightObservationsWithExistingValues: jest.fn(),
        createValidationModal: async (results, action, confirm, cancel) => {
            s.selectedObservations = new Set(['99']);
            if (proceed) confirm();
            else cancel();
            return document.createElement('div');
        },
        createProgressModal: () => document.createElement('div'),
        executeBulkAction: jest.fn()
    };
    vm.runInNewContext(src.slice(src.indexOf('async function resolveActionPrompts'), src.indexOf('async function performActions(')) + src.slice(src.indexOf('async function validateAndRunBulkAction'), src.indexOf('async function createActionModal')), s);
    await s.validateAndRunBulkAction(combined);
    expect(s.validateBulkAction.mock.calls[0].slice(0,2)).toEqual([combined, ['42','43']]);
    expect(s.executeBulkAction).toHaveBeenCalledTimes(proceed ? 1 : 0);
    if (proceed) expect(s.executeBulkAction.mock.calls[0][3]).toEqual(['42','43']);
    expect(s.highlightObservationsWithExistingValues).toHaveBeenLastCalledWith([], null, true);
});

test('cancelling the last field prompt leaves all actions untouched and performs no writes', async () => {
    const s = {
        ensureCorrectObservationId: async () => '123',
        showFieldPromptModal: jest.fn().mockResolvedValueOnce({value:'first'}).mockResolvedValueOnce(null),
        performSingleAction: jest.fn(), handleFollowAndReviewPrevention: jest.fn()
    };
    vm.runInNewContext(src.slice(src.indexOf('async function resolveActionPrompts'), src.indexOf('function changesGridMetadata')), s);
    const prompt = { type:'observationField', fieldValue:'default', promptForValue:true };
    const actions = [{type:'reviewed'}, {...prompt}, {...prompt}];
    expect(await s.performActions(actions, '123')).toEqual([]);
    expect(s.performSingleAction).not.toHaveBeenCalled();
    expect(actions.slice(1)).toEqual([prompt,prompt]);
});

test('the selection icon becomes an explicit cancel or apply button', () => {
    const {s, a, toggle, key} = setup();
    expect(toggle.hidden).toBe(false);
    expect(toggle.getAttribute('aria-label')).toBe('Select multiple');
    toggle.click();
    expect(toggle.textContent).toBe('Cancel selection');
    expect(toggle.hasAttribute('aria-label')).toBe(false);
    a.click();
    expect(toggle.textContent).toContain('Apply 1');
    key('Escape');
    expect(toggle.getAttribute('aria-label')).toBe('Select multiple');
});

test.each(['/observations/123', '/observations', '/observations/identify'])('disabling selection clears pending actions and blocks Shift-click on %s', path => {
    const {s, a, toggle, key} = setup(path);
    toggle.click();
    a.click();
    s.setSelectionDisabled(true);
    expect(toggle.hidden).toBe(true);
    expect(toggle.disabled).toBe(true);
    expect(a.hasAttribute('aria-pressed')).toBe(false);
    s.enableBulkActionMode.mockClear();
    a.dispatchEvent(new MouseEvent('click', {shiftKey:true}));
    expect(key('Enter')).toBe(false);
    expect(s.enableBulkActionMode).not.toHaveBeenCalled();
    expect(s.performActions).not.toHaveBeenCalled();
    expect(s.validateAndRunBulkAction).not.toHaveBeenCalled();
    s.setSelectionDisabled(false);
    expect(toggle.hidden).toBe(false);
    expect(toggle.disabled).toBe(false);
});

test('action names only have tooltips while clipped', () => {
    const {a} = setup();
    Object.defineProperty(a, 'scrollHeight', {value: 40});
    Object.defineProperty(a, 'clientHeight', {value: 20, writable: true});
    a.dispatchEvent(new MouseEvent('mouseenter'));
    expect(a.title).toBe('A');
    a.clientHeight = 40;
    a.dispatchEvent(new MouseEvent('mouseenter'));
    expect(a.hasAttribute('title')).toBe(false);
});

test.each(['/observations/identify', '/observations'])('%s opens bulk controls for grid selection and Escape cancels actions', path => {
    const {s, a, toggle, key} = setup(path);
    s.bulkActionManuallyHidden = true;
    s.setBulkUiHidden = jest.fn();
    toggle.click();
    a.click();
    expect(s.enableBulkActionMode).toHaveBeenCalledTimes(1);
    expect(s.setBulkUiHidden).toHaveBeenCalledWith(false);
    expect(toggle.textContent).toContain('Apply 1 to 0 obs');
    expect(key('Escape')).toBe(true);
    expect(a.hasAttribute('aria-pressed')).toBe(false);
    expect(s.validateAndRunBulkAction).not.toHaveBeenCalled();
});
