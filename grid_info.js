// Shared by the options editor and the Identify and Explore grids.
const gridInfo = (() => {
    const privacy = ['obscured', 'geoprivacy', 'taxon_geoprivacy'];
    const fields = {
        notes: ['Notes', 'file-text-o', ['description']],
        date: ['Observed date and time', 'calendar', ['observed_on', 'time_observed_at']],
        observer: ['Observer', 'user', ['user:(login:!t)']],
        place: ['Place', 'map-marker', ['place_guess', 'positional_accuracy', ...privacy]],
        accuracy: ['Positional accuracy', 'crosshairs', ['positional_accuracy', ...privacy]],
        fields: ['Observation fields', 'list', ['ofvs:(field_id:!t,name:!t,value:!t,datatype:!t,taxon:(name:!t))']],
        annotations: ['Annotations', 'tags', ['annotations:(controlled_attribute_id:!t,controlled_value_id:!t)']],
        media: ['Media count', 'camera', ['photos:(id:!t)', 'sounds:(id:!t)']]
    };

    function isValid(entries) {
        return Array.isArray(entries) && entries.every(entry =>
            entry && typeof entry.field === 'string' && Object.hasOwn(fields, entry.field)
            && ['icon', 'text', 'full'].includes(entry.mode))
            && new Set(entries.map(entry => entry.field)).size === entries.length;
    }

    // Read sets saved with the earlier all-fields toggle until their next edit.
    function forSet(set) {
        if (!isValid(set?.gridInfo)) return [];
        return set.gridInfoFull === true
            ? set.gridInfo.map(({ field }) => ({ field, mode: 'full' }))
            : set.gridInfo;
    }

    function edit(container, entries, save) {
        const settings = new Map((isValid(entries) ? entries : []).map(e => [e.field, e.mode]));
        container.replaceChildren();
        for (const [field, [label]] of Object.entries(fields)) {
            const row = document.createElement('div');
            const check = document.createElement('input');
            check.type = 'checkbox';
            check.id = 'grid-info-' + field;
            check.checked = settings.has(field);
            const name = document.createElement('label');
            name.htmlFor = check.id;
            name.textContent = label;
            const select = document.createElement('select');
            select.setAttribute('aria-label', label + ' display');
            select.append(new Option('Icon', 'icon'), new Option('Short text', 'text'), new Option('Full details', 'full'));
            select.value = settings.get(field) || 'icon';
            select.disabled = !check.checked;
            row.append(check, name, select);
            container.append(row);
            row.addEventListener('change', () => {
                select.disabled = !check.checked;
                if (check.checked) settings.set(field, select.value);
                else settings.delete(field);
                save(Object.keys(fields).filter(key => settings.has(key))
                    .map(key => ({ field: key, mode: settings.get(key) })));
            });
        }
    }

    function validOptions(options) {
        return options && Array.isArray(options.only) &&
            options.only.every(f => Number.isSafeInteger(f?.id) && f.id > 0 && typeof f.name === 'string' && f.name.trim()) &&
            new Set(options.only.map(f => f.id)).size === options.only.length &&
            typeof options.colorBy === 'string' && /^(date|observer|place|accuracy|media|of:\d+|)$/.test(options.colorBy);
    }

    function preferences(set) {
        return validOptions(set?.gridInfoOptions) ? set.gridInfoOptions : { only: [], colorBy: '' };
    }

    function categories(enabled, only) {
        const result = new Map();
        for (const { field } of enabled) {
            if (field === 'fields') {
                for (const f of only) result.set('of:' + f.id, f.name);
            } else if (['date', 'observer', 'place', 'accuracy', 'media'].includes(field)) {
                result.set(field, field === 'date' ? 'Observed day' : fields[field][0]);
            }
        }
        return result;
    }

    function editAdvanced(set, sets, save) {
        const enabled = forSet(set);
        const options = preferences(set);
        const source = document.getElementById('gridCopySource');
        const copy = document.getElementById('gridCopy');
        const others = sets.filter(s => s.name !== set.name && forSet(s).length);
        source.replaceChildren(new Option('Copy from another set', ''));
        for (const other of others) source.add(new Option(other.name, other.name));
        source.hidden = copy.hidden = !others.length;
        copy.disabled = true;
        source.onchange = () => { copy.disabled = !source.value; };
        copy.onclick = () => {
            const from = others.find(s => s.name === source.value);
            if (!from || !confirm('Replace grid info in "' + set.name + '" with settings from "' +
                from.name + '"? Buttons and shortcuts will stay the same.')) return;
            save(structuredClone(forSet(from)), structuredClone(preferences(from)));
        };

        const colors = document.getElementById('gridColorBy');
        colors.replaceChildren(new Option('Off', ''));
        for (const [key, label] of categories(enabled, options.only)) colors.add(new Option(label, key));
        if ([...colors.options].some(o => o.value === options.colorBy)) colors.value = options.colorBy;
        colors.onchange = () => save(enabled, { ...options, colorBy: colors.value });

        const filters = document.getElementById('gridFilters');
        filters.replaceChildren();
        for (const field of options.only) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = field.name + '  \u00d7';
            remove.setAttribute('aria-label', 'Remove ' + field.name);
            remove.onclick = () => save(enabled, {
                only: options.only.filter(f => f.id !== field.id),
                colorBy: options.colorBy === 'of:' + field.id ? '' : options.colorBy
            });
            filters.append(remove);
        }
        const input = document.getElementById('gridFieldSearch');
        // Attach the shared autocomplete once. Its selection callback always
        // uses the current set, even after Options refreshes from storage.
        if (!input.dataset.ready) {
            input.dataset.ready = 'true';
            setupAutocompleteDropdown(input, async query => {
                const results = /^#?\d+$/.test(query) ? [await lookupObservationFieldById(query.replace('#', ''))]
                    : await lookupObservationField(query);
                return results.map(f => ({ ...f, displayName: f.name + ' (#' + f.id + ')' }));
            }, field => {
                input.onGridField(field);
                queueMicrotask(() => { input.value = ''; });
            });
        }
        input.value = '';
        input.onGridField = field => {
            const next = enabled.some(e => e.field === 'fields') ? enabled :
                [...enabled, { field: 'fields', mode: 'full' }];
            const id = Number(field.id);
            const only = options.only.some(f => f.id === id) ? options.only :
                [...options.only, { id, name: field.name }];
            save(next, { ...options, only });
        };
    }

    function formatField(f) {
        return f.taxon?.name || (f.datatype === 'taxon' ? 'Taxon unavailable' : f.value);
    }

    function describe(field, obs) {
        const hidden = [obs.geoprivacy, obs.taxon_geoprivacy].includes('private')
            ? 'Private' : obs.obscured || [obs.geoprivacy, obs.taxon_geoprivacy].includes('obscured')
                ? 'Obscured' : '';
        const accuracy = obs.positional_accuracy == null ? '' : '±' + obs.positional_accuracy + ' m';
        switch (field) {
            case 'notes': {
                return obs.description?.trim();
            }
            case 'date':
                // Keep the observation's local time instead of converting to the viewer's zone.
                return obs.time_observed_at?.slice(0, 16).replace('T', ' ') || obs.observed_on;
            case 'observer':
                return obs.user?.login && '@' + obs.user.login;
            case 'place':
                return [hidden, obs.place_guess, accuracy].filter(Boolean).join(' · ');
            case 'accuracy':
                return [hidden, accuracy].filter(Boolean).join(' · ');
            case 'fields':
                return obs.ofvs || [];
            case 'annotations':
                return obs.annotations?.map(a => {
                    const key = a.controlled_attribute_id;
                    const value = a.controlled_value_id;
                    const name = getAnnotationFieldName(key);
                    const label = getAnnotationValueName(key, value);
                    return (name === 'Unknown' ? '#' + key : name) + ': ' +
                        (label === 'Unknown' ? '#' + value : label);
                }).join('\n');
            case 'media':
                return [obs.photos?.length && obs.photos.length + (obs.photos.length === 1 ? ' photo' : ' photos'),
                    obs.sounds?.length && obs.sounds.length + (obs.sounds.length === 1 ? ' sound' : ' sounds')].filter(Boolean).join(' · ');
        }
    }

    const tileSelector = '.ObservationsGridItem, .observation-grid-cell';
    // Explore keeps its grid mounted while the map or list is visible.
    const selector = '.ObservationsGridItem a.media[href^="/observations/"], ' +
        '[results-grid]:not(.ng-hide) #result-grid .observation-grid-cell a.photo[href^="/observations/"]';
    const cache = new Map();
    let entries = [];
    let options = preferences();
    let compactFields = [];
    let detailFields = [];
    let observer, timer;
    let loading = false;
    let pending = false;

    function paint(link, id, record, group, full) {
        const strip = document.createElement(full ? 'div' : 'span');
        strip.className = full ? 'inat-grid-details' : 'inat-grid-info';
        strip.dataset.id = id;
        for (const { field, mode } of group) {
            let text = record.get(field);
            if (field === 'fields') {
                text = text?.filter(f => !options.only.length || options.only.some(o => o.id === f.field_id))
                    .map(f => f.name + ': ' + formatField(f)).join('\n');
            }
            if (!text) continue;
            // Place includes accuracy. Only deduplicate within the full panel.
            if (full && field === 'accuracy' && group.some(e => e.field === 'place')) continue;
            const row = document.createElement(full ? 'div' : 'span');
            const icon = document.createElement('i');
            icon.className = 'fa fa-' + fields[field][1];
            row.append(icon);
            if (full) {
                icon.title = fields[field][0];
                icon.setAttribute('aria-label', icon.title);
                const value = document.createElement('span');
                value.textContent = ['place', 'accuracy'].includes(field)
                    ? text.replace(/(\d) m$/, '$1\u00a0m') : text;
                row.append(value);
            } else {
                if (field === 'notes' && text.length > 350) text = text.slice(0, 349) + '\u2026';
                row.className = 'inat-grid-badge';
                row.title = fields[field][0] + ': ' + text;
                row.setAttribute('aria-label', row.title);
                if (mode === 'text') {
                    row.classList.add('inat-grid-text');
                    row.append(' ' + text.replaceAll('\n', ' \u00b7 '));
                }
            }
            strip.append(row);
        }
        if (!strip.childElementCount) return;
        if (!full) return link.append(strip);

        // Bulk selection handles plain clicks in capture. Forward remaining
        // clicks to the observation link, including Ctrl/Cmd+click.
        strip.addEventListener('click', event => {
            event.stopPropagation();
            link.dispatchEvent(new MouseEvent('click', {
                bubbles: true, cancelable: true, ctrlKey: event.ctrlKey,
                metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey
            }));
        });
        // Keep Explore's caption and observer avatar next to the photo.
        if (link.matches('a.photo')) link.parentElement.append(strip);
        else link.after(strip);
    }

    function pageRecords() {
        const page = new Map();
        for (const link of document.querySelectorAll(selector)) {
            const id = link.pathname.match(/^\/observations\/(\d+)\/?$/)?.[1];
            const record = cache.get(id);
            if (record?.get('available') && entries.every(e => record.has(e.field))) page.set(id, record);
        }
        return page;
    }

    function matchCategories(page) {
        const choices = categories(entries, options.only);
        for (const { field } of entries) {
            if (field === 'notes' || field === 'annotations') choices.set(field, fields[field][0]);
            if (field !== 'fields' || options.only.length) continue;
            for (const record of page.values()) {
                for (const f of record.get('fields') || []) {
                    if (f.field_id) choices.set('of:' + f.field_id, f.name);
                }
            }
        }
        return choices;
    }

    function groupsFor(page, key) {
        const groups = new Map();
        for (const [id, record] of page) {
            let values;
            if (key.startsWith('of:')) {
                values = (record.get('fields') || []).filter(f => 'of:' + f.field_id === key)
                    .map(f => [f.datatype === 'taxon' ? 'taxon:' + f.value : String(f.value), formatField(f)]);
            } else {
                let value = record.get(key);
                if (key === 'date') value = value?.slice(0, 10);
                if (key === 'place') value = record.get('placeName');
                if (key === 'notes' && value) value = 'Has notes';
                values = value ? value.split('\n').map(label => [label, label]) : [];
            }
            if (!values.length) values.push([null, 'Missing']);
            for (const [value, label] of values) {
                if (!groups.has(value)) groups.set(value, { label, ids: new Set() });
                groups.get(value).ids.add(id);
            }
        }
        const sorted = [...groups].sort((a, b) => b[1].ids.size - a[1].ids.size ||
            a[1].label.localeCompare(b[1].label));
        let number = 0;
        return sorted.map(([value, group]) => {
            if (value !== null && group.ids.size > 1) group.number = ++number;
            return group;
        });
    }

    function markMatches() {
        if (!options.colorBy || !categories(entries, options.only).has(options.colorBy)) return;
        const groups = groupsFor(pageRecords(), options.colorBy).filter(g => g.number);
        for (const link of document.querySelectorAll(selector)) {
            const id = link.pathname.match(/^\/observations\/(\d+)\/?$/)?.[1];
            const matches = groups.filter(g => g.ids.has(id));
            const old = link.querySelector('.inat-match');
            const signature = JSON.stringify(matches.map(g => [g.number, g.label, g.ids.size]));
            if (old?.dataset.groups === signature) continue;
            old?.remove();
            if (!matches.length) continue;
            const marker = document.createElement('span');
            marker.className = 'inat-match';
            marker.dataset.groups = signature;
            for (const group of matches) {
                const tag = document.createElement('span');
                tag.textContent = group.number;
                tag.title = group.label + ' (' + group.ids.size + ' observations)';
                tag.style.backgroundColor = 'hsl(' + ((group.number * 137) % 360) + ', 62%, 32%)';
                marker.append(tag);
            }
            link.append(marker);
        }
    }

    function openPicker(selected, apply) {
        const page = pageRecords();
        const dialog = document.createElement('dialog');
        dialog.id = 'inat-match-dialog';
        dialog.innerHTML = `
            <h3>Select by value</h3>
            <p></p>
            <label>Match on<select class="match-key"></select></label>
            <label>Value<select class="match-value"></select></label>
            <label>Selection<select class="match-mode">
                <option value="replace">Replace selection</option>
                <option value="add">Add to selection</option>
                <option value="keep">Keep matching selected observations</option>
            </select></label>
            <div><button type="button">Cancel</button><button type="button" class="match-apply"></button></div>`;
        document.body.append(dialog);
        dialog.addEventListener('close', () => dialog.remove());
        dialog.addEventListener('keydown', e => e.stopPropagation());
        const [key, value, mode] = dialog.querySelectorAll('select');
        const submit = dialog.querySelector('.match-apply');
        const status = dialog.querySelector('p');
        const choices = matchCategories(page);
        const currentSelection = new Set([...selected].filter(id => page.has(id)));
        for (const [id, label] of choices) key.add(new Option(label, id));
        if (choices.has(options.colorBy)) key.value = options.colorBy;
        const complete = page.size > 0 && page.size === document.querySelectorAll(selector).length;
        const ready = complete && choices.size > 0;
        status.textContent = !complete
            ? 'Grid info is incomplete. Try again when the page has loaded.'
            : !choices.size ? 'No matching fields on this page.'
                : page.size + ' observations on this page. ' + currentSelection.size + ' selected.';
        let groups = [];
        function result() {
            const ids = groups[value.selectedIndex]?.ids || new Set();
            if (mode.value === 'add') return new Set([...currentSelection, ...ids]);
            if (mode.value === 'keep') return new Set([...ids].filter(id => currentSelection.has(id)));
            return ids;
        }
        function preview() {
            const count = result().size;
            submit.disabled = !ready || !count;
            submit.textContent = 'Select ' + count;
        }
        function populate() {
            groups = groupsFor(page, key.value);
            value.replaceChildren();
            for (const group of groups) {
                const prefix = key.value === options.colorBy && group.number ? '#' + group.number + '  ' : '';
                value.add(new Option(prefix + group.label + ' (' + group.ids.size + ')'));
            }
            preview();
        }
        key.onchange = populate;
        value.onchange = mode.onchange = preview;
        dialog.querySelector('button').onclick = () => dialog.close();
        submit.onclick = () => {
            const now = pageRecords();
            if (now.size !== document.querySelectorAll(selector).length || now.size !== page.size || [...page.keys()].some(id => !now.has(id))) {
                status.textContent = 'The grid changed. Reopen Select by value.';
                submit.disabled = true;
                return;
            }
            dialog.close();
            apply(result());
        };
        populate();
        dialog.showModal();
    }

    // The search index can lag successful writes. Drop stale matches immediately
    // and coalesce changes into one read after the index has had time to update.
    let generation = 0;
    let refreshAfter = 0;

    function invalidate(ids, delay) {
        if (!ids.length || (!cache.size && !loading)) return;
        const changed = new Set(ids.map(String));
        for (const id of changed) cache.delete(id);
        generation++;
        if (!entries.length) return;
        document.getElementById('inat-match-dialog')?.remove();
        for (const strip of document.querySelectorAll('.inat-grid-info, .inat-grid-details')) {
            if (changed.has(strip.dataset.id)) strip.remove();
        }
        document.querySelectorAll('.inat-match').forEach(marker => marker.remove());
        refreshAfter = Date.now() + delay;
        schedule();
    }

    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(refresh, Math.max(100, refreshAfter - Date.now()));
    }

    async function refresh() {
        if (!entries.length) return;
        if (loading) {
            pending = true;
            return;
        }
        pending = false;
        const visible = new Set();
        const missing = new Set();
        const needed = new Set();
        for (const link of document.querySelectorAll(selector)) {
            const id = link.pathname.match(/^\/observations\/(\d+)\/?$/)?.[1];
            if (!id) continue;
            visible.add(id);
            const badges = link.querySelector('.inat-grid-info');
            const details = link.parentElement.querySelector('.inat-grid-details');
            const record = cache.get(id);
            if (badges && badges.dataset.id !== id) badges.remove();
            if (details && details.dataset.id !== id) details.remove();
            for (const { field } of entries) {
                if (!record?.has(field)) {
                    missing.add(id);
                    needed.add(field);
                }
            }
            if (!record || missing.has(id)) continue;
            if (compactFields.length && !badges?.isConnected) paint(link, id, record, compactFields, false);
            if (detailFields.length && !details?.isConnected) paint(link, id, record, detailFields, true);
        }
        if (!missing.size) {
            markMatches();
            return;
        }
        const ids = [...missing].slice(0, 200);
        const keys = new Set(['id', ...[...needed].flatMap(field => fields[field][2])]);
        const query = [...keys].map(key => key.includes(':') ? key : key + ':!t').join(',');
        const started = generation;
        loading = true;
        try {
            const data = await makeAPIRequest('/v2/observations?id=' + ids.join(',') +
                '&per_page=200&fields=' + encodeURIComponent('(' + query + ')'));
            if (started !== generation) {
                pending = true;
                return;
            }
            const results = new Map(data.results.map(obs => [String(obs.id), obs]));
            for (const id of ids) {
                const record = cache.get(id) || new Map();
                const obs = results.get(id);
                for (const field of needed) record.set(field, obs && describe(field, obs));
                record.set('available', !!obs);
                if (needed.has('place')) record.set('placeName', obs?.place_guess);
                cache.set(id, record);
            }
            // Explore's infinite scroll can mount more than 1200 tiles. Evicting
            // those records would fetch the same batches over and over.
            for (const id of cache.keys()) {
                if (cache.size <= 1200) break;
                if (!visible.has(id)) cache.delete(id);
            }
            pending = true;
        } catch (error) {
            console.warn('Could not load grid info', error);
        } finally {
            loading = false;
            if (pending && entries.length) schedule();
        }
    }

    function configure(value, settings) {
        const nextOptions = validOptions(settings) ? settings : preferences();
        const next = isValid(value) ? value : [];
        if (JSON.stringify(next) === JSON.stringify(entries) &&
            JSON.stringify(nextOptions) === JSON.stringify(options)) return;
        options = nextOptions;
        document.getElementById('inat-match-dialog')?.remove();
        entries = next;
        compactFields = entries.filter(e => e.mode !== 'full');
        // Put variable-length notes last so dates line up across a row.
        detailFields = entries.filter(e => e.mode === 'full').sort((a, b) =>
            Number(a.field === 'notes') - Number(b.field === 'notes'));
        observer?.disconnect();
        clearTimeout(timer);
        document.querySelectorAll('.inat-grid-info, .inat-grid-details, .inat-match').forEach(strip => strip.remove());
        if (!entries.length) return;
        observer = new MutationObserver(changes => {
            if (changes.some(change => {
                if (change.attributeName === 'class') return change.target.matches('[results-grid]');
                return change.target.closest?.(tileSelector) ||
                    [...change.addedNodes, ...change.removedNodes].some(node =>
                        node.matches?.(tileSelector) || node.querySelector?.(tileSelector));
            })) schedule();
        });
        observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['href', 'class'] });
        schedule();
    }

    return { edit, configure, isValid, forSet, validOptions, editAdvanced, openPicker, invalidate };
})();
