const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync(require.resolve('../content.js'), 'utf8');
const matches = require('../manifest.json').content_scripts[0].matches;

test('all network nodes inject on bare and filtered Explore URLs', () => {
    for (const route of matches.filter(m => m.endsWith('/*'))) {
        expect(matches).toContain(route.slice(0, -2));
        expect(matches).toContain(route.slice(0, -2) + '?*');
    }
});

test('bulk mode uses only active results and follows Explore view and filter changes', async () => {
    const link = id => '<a href="/observations/' + id + '?foo=1">photo</a>';
    document.body.innerHTML = '<div id="bulk-action-container"></div><button id="enable-bulk-mode-button"></button>' +
        '<div id="main-container"><div results-grid id="result-grid">' +
        [1, 2, 3, '{{o.id}}'].map(id => '<div class="observation-grid-cell">' + link(id) + '</div>').join('') +
        '</div><table results-table class="ng-hide" id="result-table"><tr class="observation"><td>' + link(4) +
        '</td></tr></table><div id="observations-map" class="ng-hide"><div id="obs"><div class="observation">' +
        link(5) + '</div></div></div></div>';
    const s = { selectingButtons: false, document, location: { pathname: '/observations' }, MutationObserver, selectedObservations: new Set(),
        lastClickedObservationElementForShiftSelect: null, debugLog: jest.fn(), updateBulkActionButtons: jest.fn(), updateModalTitle: jest.fn() };
    vm.runInNewContext(source.slice(source.indexOf('function enableBulkActionMode'), source.indexOf('function updateBulkButtonPosition')) +
        source.slice(source.indexOf('function isExplorePage'), source.indexOf('async function executeBulkAction')), s);
    s.enableBulkActionMode();
    const click = (id, options) => document.querySelectorAll('#result-grid a')[id].dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ...options }));
    expect(click(0)).toBe(false);
    click(2, { shiftKey: true });
    expect([...s.selectedObservations]).toEqual(['1','2','3']);
    s.invertSelection();
    expect(s.selectedObservations.size).toBe(0);
    s.selectAllObservations();
    expect([...s.selectedObservations]).toEqual(['1','2','3']);
    document.querySelector('#result-grid a').href = '/observations/8';
    await Promise.resolve();
    expect([...s.selectedObservations]).toEqual(['2','3']);
    document.querySelector('#result-grid').classList.add('ng-hide');
    document.querySelector('#result-table').classList.remove('ng-hide');
    await Promise.resolve();
    expect(s.selectedObservations.size).toBe(0);
    s.selectAllObservations();
    expect([...s.selectedObservations]).toEqual(['4']);
    document.querySelector('#result-table').classList.add('ng-hide');
    document.querySelector('#observations-map').classList.remove('ng-hide');
    s.selectAllObservations();
    expect([...s.selectedObservations]).toEqual(['5']);
    s.disableBulkActionMode();
    expect(document.querySelector('.inathelper-selected')).toBeNull();
});
