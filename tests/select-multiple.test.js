const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync(require.resolve('../content.js'), 'utf8');

function setup(pathname = '/observations/123') {
    document.body.innerHTML = '<div id="bar"></div><div id="actions"></div><textarea></textarea>';
    const s = {
        isExplorePage: () => pathname === '/observations',
        bulkActionModeEnabled: false, bulkActionManuallyHidden: false,
        enableBulkActionMode: jest.fn(), applyBulkActionFromShortcut: jest.fn(),
        document, location: { pathname }, console, dragHandle: document.querySelector('#bar'),
        gearButton: document.createElement('button'), buttonContainer: document.querySelector('#actions'),
        debugLog: jest.fn(), debugButtonCreation: jest.fn(), editModeEnabled: false,
        animateButton: jest.fn(), animateButtonResult: jest.fn(), displayWarning: jest.fn(),
        refreshEnabled: true, refreshObservation: jest.fn(async () => {}),
        performActions: jest.fn(async actions => actions.map(() => ({ success: true })))
    };
    vm.runInNewContext(src.slice(src.indexOf('const individualPage'), src.indexOf('buttonDiv.insertBefore(dragHandle')) +
        src.slice(src.indexOf('function createButton(config)'), src.indexOf('function formatShortcut(')), s);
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
    expect(s.performActions.mock.calls).toEqual([[[3,1,2]]]);
    expect(s.refreshObservation).toHaveBeenCalledTimes(1);
    expect(toggle.textContent).toBe('Select multiple');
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
    expect(s.performActions).toHaveBeenCalledWith([1,2]);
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

test('Identify keeps its existing action behavior', () => {
    const {s,a,toggle} = setup('/observations/identify');
    expect(toggle).toBeNull();
    a.dispatchEvent(new MouseEvent('click', {shiftKey:true}));
    expect(s.performActions).toHaveBeenCalledWith([1,2]);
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
