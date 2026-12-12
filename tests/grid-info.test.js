const fs = require('fs');
const path = require('path');
const source = fs.readFileSync(path.join(__dirname, '..', 'grid_info.js'), 'utf8');
const entry = (field, mode = 'text') => ({ field, mode });
const tile = id => '<div class="ObservationsGridItem"><a class="media" href="/observations/' + id + '"></a></div>';
const tick = () => jest.advanceTimersByTimeAsync(350);
const badges = () => [...document.querySelectorAll('.inat-grid-badge')];

describe('Identify grid info (#73)', () => {
    let grid, request;
    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = tile(1) + tile(2);
        request = jest.fn().mockResolvedValue({ results: [
            { id: 1, description: '<img src=x onerror=alert(1)>', observed_on: '2026-02-01',
                place_guess: 'County', obscured: true, positional_accuracy: 50 },
            { id: 2, geoprivacy: 'private', time_observed_at: '2026-02-01T23:45:00-06:00' }
        ] });
        grid = new Function('makeAPIRequest', source + '\nreturn gridInfo;')(request);
    });
    afterEach(() => {
        grid.configure([]);
        jest.useRealTimers();
    });

    test('Explore paints the active grid, follows infinite scroll and keeps captions intact', async () => {
        const card = id => '<div class="observation-grid-cell"><div class="thumbnail"><a class="photo" href="/observations/' +
            id + '?filter=1"></a><div class="caption"></div></div></div>';
        document.body.innerHTML = '<div results-grid class="ng-hide"><div id="result-grid">' + card(1) + '</div></div>';
        grid.configure([entry('notes'), entry('date', 'full')]);
        await tick();
        expect(request).not.toHaveBeenCalled();
        document.querySelector('[results-grid]').classList.remove('ng-hide');
        await tick();
        expect(document.querySelector('a.photo .inat-grid-badge').title).toContain('<img');
        expect(document.querySelector('.caption + .inat-grid-details').textContent).toContain('2026-02-01');
        document.querySelector('#result-grid').insertAdjacentHTML('beforeend', card(2));
        await tick();
        expect(document.querySelectorAll('.inat-grid-details')).toHaveLength(2);
        expect(request).toHaveBeenCalledTimes(2);
        grid.configure([]);
        expect(document.querySelector('.inat-grid-details')).toBeNull();
    });

    test('the editor restores saved choices and rejects malformed imports', () => {
        const editor = document.createElement('div');
        document.body.append(editor);
        const save = jest.fn();
        grid.edit(editor, undefined, save);
        expect(editor.querySelectorAll('input:checked')).toHaveLength(0);
        editor.querySelector('input').click();
        const mode = editor.querySelector('select');
        mode.value = 'text';
        mode.dispatchEvent(new Event('change', { bubbles: true }));
        const stored = JSON.parse(JSON.stringify(save.mock.calls[1][0]));
        expect(stored).toEqual([entry('notes')]);
        grid.edit(editor, stored, save);
        expect(editor.querySelector('input').checked).toBe(true);
        expect(editor.querySelector('select').value).toBe('text');
        expect(grid.isValid([entry('notes'), entry('notes')])).toBe(false);
        expect(grid.isValid([entry('notes', 'html')])).toBe(false);
        expect(grid.isValid([entry('__proto__')])).toBe(false);
    });

    test('legacy sets do nothing, enabled fields batch and render untrusted text safely', async () => {
        grid.configure(undefined);
        await tick();
        expect(request).not.toHaveBeenCalled();
        grid.configure([entry('notes'), entry('date')]);
        await tick();
        expect(request).toHaveBeenCalledTimes(1);
        const url = decodeURIComponent(request.mock.calls[0][0]);
        expect(url).toContain('id=1,2&');
        expect(url).toContain('description:!t');
        expect(url).not.toContain('place_guess');
        expect(badges()[0].title).toContain('<img');
        expect(badges()[0].textContent).toContain('<img');
        expect(document.querySelector('img')).toBeNull();
        expect(badges()[2].textContent).toContain('2026-02-01 23:45');
        const clicked = jest.fn(e => e.preventDefault());
        document.querySelector('a').addEventListener('click', clicked);
        for (const ctrlKey of [true, false]) {
            badges()[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey }));
        }
        expect(clicked).toHaveBeenCalledTimes(2);
    });

    test('locations are labelled and no coordinates are requested', async () => {
        grid.configure([entry('place')]);
        await tick();
        expect(badges()[0].title).toContain('Obscured · County · ±50 m');
        expect(badges()[1].textContent).toContain('Private');
        expect(request.mock.calls[0][0]).not.toMatch(/coordinates|geojson|latitude|longitude/);
    });

    test('redraws use cached data and switching sets fetches only missing fields', async () => {
        grid.configure([entry('date')]);
        await tick();
        document.body.innerHTML = tile(2);
        await tick();
        expect(badges()).toHaveLength(1);
        grid.configure([entry('date', 'icon')]);
        await tick();
        expect(badges()[0].textContent).toBe('');
        expect(request).toHaveBeenCalledTimes(1);
        grid.configure([entry('date'), entry('notes')]);
        await tick();
        expect(request).toHaveBeenCalledTimes(2);
        expect(request.mock.calls[1][0]).not.toContain('observed_on');
        document.querySelector('a').href = '/observations/1';
        await tick();
        expect(badges()).toHaveLength(2);
        grid.configure([]);
        expect(badges()).toHaveLength(0);
        document.body.innerHTML = tile(3);
        await tick();
        // Observation 1 was off-page when notes were enabled.
        expect(request).toHaveBeenCalledTimes(3);
        expect(request.mock.calls[2][0]).toContain('id=1&');
        expect(request.mock.calls[2][0]).not.toContain('observed_on');
    });

    test('full details preserve long notes and restore compact choices without fetching again', async () => {
        const description = '<img src=x>' + 'a'.repeat(500);
        request.mockResolvedValue({ results: [{ id: 1, description, observed_on: '2026-01-01' }] });
        const fields = [entry('notes', 'icon'), entry('date')];
        grid.configure(fields);
        await tick();
        expect(badges()[0].title).not.toContain(description);
        grid.configure(grid.forSet({ gridInfo: fields, gridInfoFull: true }));
        await tick();
        const panel = document.querySelector('.inat-grid-details');
        expect(panel.previousElementSibling.matches('a.media')).toBe(true);
        expect(panel.firstChild.textContent).toBe('2026-01-01');
        expect(panel.lastChild.textContent).toBe(description);
        expect(panel.querySelector('img')).toBeNull();
        expect(badges()).toHaveLength(0);
        const clicked = jest.fn(e => e.preventDefault());
        panel.previousElementSibling.addEventListener('click', clicked);
        panel.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
        expect(clicked.mock.calls[0][0].ctrlKey).toBe(true);
        grid.configure(grid.forSet({ gridInfo: fields, gridInfoFull: false }));
        await tick();
        expect(document.querySelector('.inat-grid-details')).toBeNull();
        expect(badges()[0].classList.contains('inat-grid-text')).toBe(false);
        expect(badges()[1].classList.contains('inat-grid-text')).toBe(true);
        expect(badges()[0].textContent).toBe('');
        expect(badges()[1].textContent).toContain('2026-01-01');
        expect(request).toHaveBeenCalledTimes(1);
    });

    test('mixes badges with full notes and resolves taxon fields in the same request', async () => {
        request.mockResolvedValue({ results: [{ id: 1, description: 'Along the trail', photos: [{}, {}],
            ofvs: [
                { name: 'Host', datatype: 'taxon', value: '123594', taxon: { name: 'Anaxyrus americanus americanus' } },
                { name: 'Count', datatype: 'numeric', value: '27' },
                { name: 'Other', datatype: 'taxon', value: '98765' }
            ] }] });
        const fields = [entry('media'), entry('fields', 'icon'), entry('notes', 'full')];
        grid.configure(grid.forSet({ gridInfo: fields }));
        await tick();
        expect(decodeURIComponent(request.mock.calls[0][0])).toContain('taxon:(name:!t)');
        expect(badges()[0].textContent).toContain('2 photos');
        expect(badges()[1].title).toContain('Host: Anaxyrus americanus americanus');
        expect(badges()[1].title).toContain('Count: 27');
        expect(badges()[1].title).not.toMatch(/123594|98765/);
        const panel = () => document.querySelector('.inat-grid-details');
        expect(panel().textContent).toBe('Along the trail');
        panel().remove();
        await tick();
        expect(panel().textContent).toBe('Along the trail');
        expect(badges()).toHaveLength(2);
        grid.configure([entry('media'), entry('fields', 'full')]);
        await tick();
        expect(panel().textContent).toContain('Host: Anaxyrus americanus americanus');
        expect(badges()).toHaveLength(1);
        expect(request).toHaveBeenCalledTimes(1);
    });

    test('matches repeated host IDs, filters display, and recomputes markers after paging', async () => {
        document.body.innerHTML += tile(3);
        const host = { field_id: 18, name: 'Host', datatype: 'taxon', value: '21', taxon: { name: 'Quercus alba' } };
        const other = { field_id: 42, name: 'Count', value: '4' };
        request.mockResolvedValue({ results: [
            { id: 1, ofvs: [host, other] }, { id: 2, ofvs: [host] }, { id: 3, ofvs: [other] }
        ] });
        const settings = { only: [{ id: 18, name: 'Host' }], colorBy: 'of:18' };
        expect(grid.validOptions(settings)).toBe(true);
        expect(grid.validOptions({ ...settings, only: [{ id: '18' }] })).toBe(false);
        grid.configure([entry('fields')], settings);
        await tick();
        expect(badges()).toHaveLength(2);
        expect(badges()[0].title).not.toContain('Count');
        const markers = () => [...document.querySelectorAll('.inat-match span')];
        expect(markers()).toHaveLength(2);
        expect(markers()[0].title).toContain('Quercus alba');
        expect(markers()[0].style.backgroundColor).toEqual(markers()[1].style.backgroundColor);
        document.querySelectorAll('.ObservationsGridItem')[1].remove();
        await tick();
        expect(markers()).toHaveLength(0);
        grid.configure([entry('fields')]);
        await tick();
        expect(badges()[0].title).toContain('Count');
        expect(request).toHaveBeenCalledTimes(1);
    });

    test('group selection previews counts, combines selections and rejects changed pages', async () => {
        const proto = window.HTMLDialogElement.prototype;
        proto.showModal = function () { this.open = true; };
        proto.close = function () { this.remove(); };
        try {
            document.body.innerHTML += tile(3);
            request.mockResolvedValue({ results: [
                { id: 1, user: { login: 'alice' }, time_observed_at: '2026-04-01T08:11:00Z' },
                { id: 2, user: { login: 'bob' }, time_observed_at: '2026-04-01T15:00:00Z' },
                { id: 3, user: { login: 'alice' } }
            ] });
            grid.configure([entry('date'), entry('observer')], { only: [], colorBy: 'date' });
            await tick();
            const apply = jest.fn();
            grid.openPicker(new Set(['1', '3']), apply);
            const dialog = document.querySelector('dialog');
            const [key, value, mode] = dialog.querySelectorAll('select');
            const button = dialog.querySelector('.match-apply');
            expect(value.options[0].text).toContain('2026-04-01 (2)');
            expect(value.options[1].text).toBe('Missing (1)');
            expect(button.textContent).toBe('Select 2');
            mode.value = 'add';
            mode.onchange();
            expect(button.textContent).toBe('Select 3');
            mode.value = 'keep';
            mode.onchange();
            expect(button.textContent).toBe('Select 1');
            key.value = 'observer';
            key.onchange();
            button.click();
            expect(apply).toHaveBeenCalledWith(new Set(['1', '3']));
            grid.openPicker(new Set(), apply);
            document.querySelector('.ObservationsGridItem').remove();
            document.querySelector('.match-apply').click();
            expect(apply).toHaveBeenCalledTimes(1);
        } finally {
            delete proto.showModal;
            delete proto.close;
        }
    });

    test('edits drop old matches immediately and reload only affected IDs after indexing', async () => {
        grid.configure([entry('date')]);
        await tick();
        expect(badges()).toHaveLength(2);
        grid.invalidate([1], 2000);
        expect(badges()).toHaveLength(1);
        await tick();
        expect(request).toHaveBeenCalledTimes(1);
        request.mockResolvedValue({ results: [{ id: 1, observed_on: '2026-12-11' }] });
        await jest.advanceTimersByTimeAsync(2000);
        expect(request).toHaveBeenCalledTimes(2);
        expect(request.mock.calls[1][0]).toContain('id=1&');
        expect(badges()[0].title).toContain('2026-12-11');
    });

    test('a response after paging cannot paint the previous observation', async () => {
        let resolve;
        request.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        document.body.innerHTML = tile(1);
        grid.configure([entry('date')]);
        await tick();
        document.body.innerHTML = tile(2);
        await tick();
        resolve({ results: [{ id: 1, observed_on: '2025-01-01' }] });
        await tick();
        expect(request).toHaveBeenCalledTimes(2);
        expect(badges()[0].title).toContain('2026-02-01');
    });
});
