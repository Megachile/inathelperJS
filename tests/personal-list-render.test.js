const fs = require('fs');
const path = require('path');

const optionsSource = fs.readFileSync(path.join(__dirname, '..', 'options.js'), 'utf8');
const renderSource = optionsSource.slice(
    optionsSource.indexOf('let latestListRender'),
    optionsSource.indexOf('async function renameList')
);

describe('Personal Lists refreshes after storage changes (#77)', () => {
    const storedList = { id: '123', name: 'Field notes', observations: [] };
    let pendingReads;
    let displayLists;

    beforeEach(() => {
        document.body.innerHTML = '<div id="existingLists"></div>';
        pendingReads = [];
        const local = { get: (_key, callback) => pendingReads.push(callback) };
        displayLists = new Function('browserAPI', 'escapeHtml', renderSource + '\nreturn displayLists;')(
            { storage: { local } }, String
        );
    });

    test('overlapping create and storage-change refreshes show one row for one list', () => {
        displayLists();
        displayLists();
        pendingReads.forEach(callback => callback({ customLists: [storedList] }));
        expect(document.querySelectorAll('.list-item')).toHaveLength(1);
        expect(document.querySelector('.list-name').textContent).toBe('Field notes (0 observations)');
    });

    test('a late read cannot put a deleted list back on screen', () => {
        displayLists();
        displayLists();
        pendingReads[1]({ customLists: [] });
        pendingReads[0]({ customLists: [storedList] });
        expect(document.querySelectorAll('.list-item')).toHaveLength(0);
    });
});
