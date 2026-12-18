const browserAPI = typeof browser !== 'undefined' ? browser : chrome;

// HTML escaping for safe interpolation into innerHTML template literals.
// Use anywhere user-controlled or external-API data is interpolated into HTML.
// For URL attributes (src, href) use safeUrl as well to block javascript: URIs.
function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function safeUrl(url) {
    if (url == null) return '';
    try {
        const u = new URL(String(url), 'https://www.inaturalist.org/');
        return ['http:', 'https:'].includes(u.protocol) ? u.href : '';
    } catch (_) {
        return '';
    }
}

// Debug logging — gated behind debugMode so production console stays quiet.
// Defined here in shared_api.js so all four load contexts (content_scripts,
// options.html, URLgen.html, and any future page) share one flag and helper.
// Use console['log'] (bracket notation) to avoid being caught by future
// console.log → debugLog refactor passes.
let debugMode = false;
function debugLog(...args) {
    if (debugMode) {
        console['log'](...args);
    }
}
function enableDebugMode() {
    debugMode = true;
}
function disableDebugMode() {
    debugMode = false;
}

function safeErrorString(error) {
    if (!error) return 'Unknown error';
    if (typeof error === 'string') return error;
    if (error.message) return error.message;
    try {
        const str = JSON.stringify(error);
        if (str && str !== '{}' && str !== '[object Object]') return str;
    } catch (e) {}
    return 'Unknown error';
}

const controlledTerms = {
    "Alive or Dead": {
      id: 17,
      values: {
        "Alive": 18,
        "Dead": 19,
        "Cannot Be Determined": 20
      }
    },
    "Established": {
      id: 33,
      values: {
        "Not Established": 34
      }
    },
    "Life Stage": {
      id: 1,
      values: {
        "Adult": 2,
        "Teneral": 3,
        "Pupa": 4,
        "Nymph": 5,
        "Larva": 6,
        "Egg": 7,
        "Juvenile": 8,
        "Subimago": 16
      }
    },
    "Evidence of Presence": {
      id: 22,
      values: {
        "Feather": 23,
        "Organism": 24,
        "Scat": 25,
        "Gall": 29,
        "Track": 26,
        "Bone": 27,
        "Molt": 28,
        "Egg": 30,
        "Hair": 31,
        "Leafmine": 32,
        "Construction": 35
      }
    },
    "Leaves": {
      id: 36,
      values: {
        "Breaking Leaf Buds": 37,
        "Green Leaves": 38,
        "Colored Leaves": 39,
        "No Live Leaves": 40
      }
    },
    "Sex": {
      id: 9,
      values: {
        "Female": 10,
        "Male": 11,
        "Cannot Be Determined": 20
      }
    },
    "Flowers and Fruits": {
      id: 12,
      values: {
        "Flowers": 13,
        "Fruits or Seeds": 14,
        "Flower Buds": 15,
        "No Flowers or Fruits": 21
      }
    }
};

let currentJWT = null;
const API_BASE = 'https://api.inaturalist.org';
const API_URL = `${API_BASE}/v1`;
const DEFAULT_INAT_SITE = 'https://www.inaturalist.org';

// The iNaturalist Network spans many regional sites (inaturalist.ala.org.au,
// mexico.inaturalist.org, etc.) that all share one account system and the one
// API at api.inaturalist.org. The API base never changes; only user-facing
// links should point at whichever node the user is actually on.
//
// In a content script we are ON a node page, so window.location.origin IS that
// node. In extension pages (options/URLgen) there is no node context, so we use
// the last node the content script recorded, falling back to global iNaturalist.
let cachedINatSite = null;
function isExtensionPage() {
    return !(typeof window !== 'undefined' && window.location &&
        (window.location.protocol === 'https:' || window.location.protocol === 'http:'));
}
function getINatSiteBase() {
    if (!isExtensionPage()) return window.location.origin;
    return cachedINatSite || DEFAULT_INAT_SITE;
}
// Standard identify-page query string used for "review these observations" deep links.
// Includes all quality grades / review states / verifiability / places so the resulting
// URL surfaces every observation in the supplied id list. Built per-call so the link
// targets the user's current/last iNaturalist Network node, not a hardcoded host.
function getIdentifyPageUrl() {
    return `${getINatSiteBase()}/observations/identify?quality_grade=casual,needs_id,research&reviewed=any&verifiable=any&place_id=any`;
}

// In extension pages, preload the last-visited node so links default to it.
if (isExtensionPage() && typeof browserAPI !== 'undefined' && browserAPI.storage) {
    try {
        browserAPI.storage.local.get('lastINatSite', d => {
            if (d && d.lastINatSite) cachedINatSite = d.lastINatSite;
        });
    } catch (e) { /* storage unavailable; fall back to DEFAULT_INAT_SITE */ }
}

function lookupTaxon(query, per_page = 10) {
    const baseUrl = `${API_URL}/taxa/autocomplete`;
    const params = new URLSearchParams({
        q: query,
        per_page: per_page
    });
    const url = `${baseUrl}?${params.toString()}`;

    return fetch(url)
        .then(response => response.json())
        .then(data => data.results.map(taxon => ({
            ...taxon,
            displayName: taxon.preferred_common_name ? `${taxon.preferred_common_name} (${taxon.name})` : taxon.name
        })));
}

function lookupProject(query, perPage = 10) {
    // Use the purpose-built autocomplete endpoint: it is relevance-ranked, so
    // common-word project names (e.g. "Blue!") surface in the top results.
    // The general /projects search returned observation_count=null for every
    // hit, making order_by=observation_count meaningless and burying matches
    // past per_page (#48).
    const baseUrl = `${API_URL}/projects/autocomplete`;
    const params = new URLSearchParams({
        q: query,
        per_page: perPage
    });
    const url = `${baseUrl}?${params.toString()}`;

    return fetch(url)
        .then(response => response.json())
        .then(data => data.results.map(project => ({
            ...project,
            displayName: `${project.title}`
        })));
}

// Resolve a single project by its numeric ID. Used when a user types a project
// ID directly into the Add-to-Project action instead of picking from the
// dropdown (#48). Resolves to the project object, or rejects if not found.
function lookupProjectById(projectId) {
    const url = `${API_URL}/projects/${encodeURIComponent(projectId)}`;
    return fetch(url)
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            return response.json();
        })
        .then(data => {
            if (data.results && data.results.length > 0) {
                return data.results[0];
            }
            throw new Error(`No project found with ID ${projectId}`);
        });
}

// The autocomplete endpoint ranks by usage, so a short exact-match field name can
// be buried under longer, more popular ones — "Date" (id 108) sits at rank 30 for
// q=date, behind "Date Recorded", "Date Observed", etc. Fetching a wider page and
// hoisting exact matches keeps those reachable (#60).
//
// Fetch wide, display narrow: the dropdown renders every result it's handed, so
// the ranked list is trimmed to FIELD_SUGGESTION_LIMIT before display. That's
// still double the 10 the dropdown used to show, and the exact match is now in it.
const FIELD_SUGGESTION_LIMIT = 20;

function lookupObservationField(name, perPage = 50) {
    return new Promise((resolve, reject) => {
        const baseUrl = `${API_URL}/observation_fields/autocomplete`;
        const params = new URLSearchParams({
            q: name,
            per_page: perPage
        });
        const url = `${baseUrl}?${params.toString()}`;

        fetch(url)
            .then(response => {
                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`);
                }
                return response.json();
            })
            .then(data => {
                if (data.results && data.results.length > 0) {
                    const fieldsWithUsage = data.results.map(field => ({
                        ...field,
                        usageCount: field.values_count || 0 // Assuming 'values_count' represents usage
                    }));
                    resolve(sortFieldsByRelevance(fieldsWithUsage, name).slice(0, FIELD_SUGGESTION_LIMIT));
                } else {
                    reject(new Error('No observation fields found'));
                }
            })
            .catch(reject);
    });
}

// Stable re-rank: exact name matches first, then names starting with the query,
// then everything else in the API's original usage order. Only reorders what the
// API already returned — it does not re-sort by usage within a tier.
function sortFieldsByRelevance(fields, query) {
    const q = (query || '').trim().toLowerCase();
    if (!q) return fields;
    const tier = field => {
        const n = (field.name || '').trim().toLowerCase();
        if (n === q) return 0;
        if (n.startsWith(q)) return 1;
        return 2;
    };
    return fields
        .map((field, i) => ({ field, i, t: tier(field) }))
        .sort((a, b) => (a.t - b.t) || (a.i - b.i))
        .map(x => x.field);
}

// Resolve a single observation field by numeric ID, for the manual-entry escape
// hatch when the field can't be surfaced by name (#60).
//
// NOTE: there is no v1 endpoint for this — GET /v1/observation_fields/:id returns
// a 404 HTML page. The legacy Rails endpoint is the only option, and it returns
// datatype and allowed_values, which the caller needs to build the value input.
function lookupObservationFieldById(fieldId) {
    const url = `https://www.inaturalist.org/observation_fields/${encodeURIComponent(fieldId)}.json`;
    return fetch(url)
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            return response.json();
        })
        .then(data => {
            if (data && data.id) {
                return data;
            }
            throw new Error(`No observation field found with ID ${fieldId}`);
        });
}


// DO NOT DELETE as "unreferenced": this is reached only through the dynamic dispatch
// at URLgen.js `window[`lookup${Type}`]`, so no static reference to the name exists.
// The URL builder's Place filter depends on it. Same applies to lookupUser/lookupProject
// below, though those also have static callers.
function lookupPlace(query, perPage = 10) {
    const baseUrl = `${API_URL}/places/autocomplete`;
    const params = new URLSearchParams({
        q: query,
        per_page: perPage
    });
    const url = `${baseUrl}?${params.toString()}`;

    return fetch(url)
        .then(response => response.json())
        .then(data => data.results);
}

function lookupUser(query, perPage = 10) {
    const baseUrl = `${API_URL}/users/autocomplete`;
    const params = new URLSearchParams({
        q: query,
        per_page: perPage
    });
    const url = `${baseUrl}?${params.toString()}`;

    return fetch(url)
        .then(response => response.json())
        .then(data => data.results.map(user => ({
            ...user,
            displayName: `${user.login} (${user.name || ''})`,
            icon_url: user.icon_url
        })));
}

function setupAutocompleteDropdown(inputElement, lookupFunction, onSelectFunction) {
    const suggestionContainer = document.createElement('div');
    suggestionContainer.className = 'autocomplete-suggestions';
    inputElement.parentNode.insertBefore(suggestionContainer, inputElement.nextSibling);

    let debounceTimeout;
    inputElement.addEventListener('input', () => {
        clearTimeout(debounceTimeout);
        debounceTimeout = setTimeout(() => {
            if (inputElement.value.length < 2) {
                suggestionContainer.innerHTML = '';
                suggestionContainer.style.display = 'none'; // Hide when input is too short
                return;
            }
            lookupFunction(inputElement.value)
            .then(results => {
                suggestionContainer.innerHTML = '';
                if (results.length > 0) {
                    suggestionContainer.style.display = 'block'; // Show when there are results
                    results.forEach(result => {
                        const suggestion = document.createElement('div');
                        suggestion.className = 'autocomplete-suggestion';
                        if (result.icon_url) {
                            const safeIcon = safeUrl(result.icon_url);
                            if (safeIcon) {
                                suggestion.innerHTML = `<img src="${escapeHtml(safeIcon)}" alt="${escapeHtml(result.login)}" style="width: 30px; height: 30px; margin-right: 10px;">`;
                            }
                        }
                        suggestion.innerHTML += escapeHtml(result.displayName || result.name || result.title || result.login);
                        if (result.usageCount !== undefined) {
                            suggestion.innerHTML += ` (${escapeHtml(result.usageCount)} uses)`;
                        }
                        // Select before the input can blur. A click fires after
                        // mousedown -> blur -> mouseup, so the blur teardown below
                        // could hide the suggestion before a slow click completed.
                        // This is the same race the taxon autocomplete already
                        // avoids with mousedown + preventDefault.
                        suggestion.addEventListener('mousedown', (event) => {
                            event.preventDefault();
                            onSelectFunction(result, inputElement);
                            inputElement.value = result.login || result.name || result.title;
                            suggestionContainer.innerHTML = '';
                            suggestionContainer.style.display = 'none'; // Hide after selection
                        });
                        suggestionContainer.appendChild(suggestion);
                    });
                } else {
                    suggestionContainer.style.display = 'none'; // Hide if no results
                }
            })
            .catch(error => {
                console.error('Error fetching suggestions:', error);
                suggestionContainer.style.display = 'none'; // Hide on error
            });
        }, 300);
    });

    // Hide suggestions when input loses focus
    inputElement.addEventListener('blur', () => {
        setTimeout(() => {
            suggestionContainer.style.display = 'none';
        }, 200); // Small delay to allow for selection
    });

    document.addEventListener('click', (event) => {
        if (!inputElement.contains(event.target) && !suggestionContainer.contains(event.target)) {
            suggestionContainer.innerHTML = '';
            suggestionContainer.style.display = 'none'; // Hide when clicking outside
        }
    });
}


function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}


function setupFieldAutocomplete(nameInput, idInput, fieldValueContainer, fieldDescriptionElement) {
    debugLog('Setting up field autocomplete with:', {
        nameInput,
        idInput,
        fieldValueContainer,
        fieldDescriptionElement
    });

    setupAutocompleteDropdown(nameInput, lookupObservationField, (result) => {
        debugLog('Field selected in autocomplete:', result);
        idInput.value = result.id;  // Changed from fieldIdInput to idInput
        if (fieldDescriptionElement) {
            fieldDescriptionElement.textContent = result.description || '';
        }
        updateFieldValueInput(result, fieldValueContainer);
    });
}

// A neutral gray rectangle used in place of a taxon thumbnail when the taxon
// has no photo (or its photo fails to load). Sized to match `.taxonSuggestion
// img` (40x40 + 10px right margin) so row height and text alignment stay
// consistent whether or not a photo is present.
function createTaxonThumbPlaceholder() {
    const placeholder = document.createElement('div');
    placeholder.className = 'taxon-thumb-placeholder';
    placeholder.style.cssText =
        'width:40px;height:40px;margin-right:10px;border-radius:4px;' +
        'background-color:#e0e0e0;flex-shrink:0;';
    return placeholder;
}

function setupTaxonAutocomplete(inputElement, idElement) {
    debugLog('Setting up taxon autocomplete for:', inputElement);

    const suggestionContainer = document.createElement('div');
    suggestionContainer.className = 'taxonSuggestions';
    suggestionContainer.style.position = 'absolute';
    suggestionContainer.style.display = 'none';
    document.body.appendChild(suggestionContainer);

    let debounceTimeout;

    function showTaxonSuggestions() {
        debugLog('showTaxonSuggestions called for:', inputElement.value);
        clearTimeout(debounceTimeout);
        debounceTimeout = setTimeout(() => {
            if (inputElement.value.length < 2) {
                debugLog('Input too short, hiding suggestions');
                suggestionContainer.innerHTML = '';
                suggestionContainer.style.display = 'none';
                return;
            }
            debugLog('Fetching taxon suggestions for:', inputElement.value);
            lookupTaxon(inputElement.value)
                .then(taxa => {
                    debugLog('Received taxa suggestions:', taxa);
                    suggestionContainer.innerHTML = '';
                    taxa.forEach(taxon => {
                        const suggestion = document.createElement('div');
                        suggestion.className = 'taxonSuggestion';
                        const safeTaxonPhoto = safeUrl(taxon.default_photo?.square_url);
                        const safeTaxonId = encodeURIComponent(taxon.id);
                        const taxonUrl = `${getINatSiteBase()}/taxa/${safeTaxonId}`;
                        // Show the photo when present; otherwise (or if it fails to load)
                        // drop in a gray placeholder rectangle so text alignment stays
                        // consistent. There is no bundled placeholder image, so a real
                        // <img> fallback would render a broken-image icon.
                        if (safeTaxonPhoto) {
                            const img = document.createElement('img');
                            img.src = safeTaxonPhoto;
                            img.alt = taxon.name;
                            img.onerror = () => { img.replaceWith(createTaxonThumbPlaceholder()); };
                            suggestion.appendChild(img);
                        } else {
                            suggestion.appendChild(createTaxonThumbPlaceholder());
                        }
                        const nameSpan = document.createElement('span');
                        nameSpan.className = 'taxon-name';
                        nameSpan.innerHTML = `
                            ${taxon.preferred_common_name
                                ? `${escapeHtml(taxon.preferred_common_name)} (${escapeHtml(taxon.name)})`
                                : escapeHtml(taxon.name)}
                            <span class="taxon-link" role="link" tabindex="0" title="Open taxon page">↗</span>
                        `;
                        suggestion.appendChild(nameSpan);
                        // Use mousedown (not click) for both selecting and opening the link:
                        // the input's blur handler wipes this dropdown after 200ms, which can
                        // race ahead of a slow click. mousedown fires before blur, so we open
                        // the taxon page programmatically rather than relying on an <a> click.
                        suggestion.addEventListener('mousedown', (event) => {
                            event.preventDefault(); // prevent blur on the input, fires before blur
                            if (event.target.classList.contains('taxon-link')) {
                                debugLog('Opening taxon page:', taxonUrl);
                                window.open(taxonUrl, '_blank', 'noopener');
                                return;
                            }
                            const selectedName = taxon.preferred_common_name ?
                                `${taxon.preferred_common_name} (${taxon.name})` :
                                taxon.name;
                            debugLog('Taxon selected:', taxon.name, 'ID:', taxon.id);
                            inputElement.value = selectedName;
                            inputElement.dataset.taxonId = taxon.id;
                            if (idElement) idElement.value = taxon.id;
                            suggestionContainer.innerHTML = '';
                            suggestionContainer.style.display = 'none';
                        });
                        suggestionContainer.appendChild(suggestion);
                    });

                    const inputRect = inputElement.getBoundingClientRect();
                    suggestionContainer.style.top = `${inputRect.bottom + window.scrollY}px`;
                    suggestionContainer.style.left = `${inputRect.left + window.scrollX}px`;
                    suggestionContainer.style.width = `${inputRect.width}px`;
                    suggestionContainer.style.display = 'block';
                    debugLog('Showing taxon suggestions');
                })
                .catch(error => console.error('Error fetching taxa:', error));
        }, 300);
    }

    inputElement.addEventListener('input', showTaxonSuggestions);
    inputElement.addEventListener('focus', showTaxonSuggestions);
    inputElement.addEventListener('blur', () => {
        setTimeout(() => {
            debugLog('Hiding taxon suggestions on blur');
            suggestionContainer.innerHTML = '';
            suggestionContainer.style.display = 'none';
        }, 200);
    });

    debugLog('Taxon autocomplete setup complete for:', inputElement);
}


function updateFieldValueInput(field, container, existingValue = null) {
    debugLog('Updating field value input for:', {
        field,
        container,
        existingValue
    });
    
    // Always clear the container
    container.innerHTML = '';
    debugLog('Container after clearing:', container.innerHTML);
    
    let input;
    debugLog('Creating input for field type:', field.datatype);

    switch (field.datatype) {
        case 'text':
        case 'date':
        case 'datetime':
        case 'time':
            input = document.createElement('input');
            input.type = field.datatype;
            break;
        case 'numeric':
            input = document.createElement('input');
            input.type = 'number';
            break;
        case 'boolean':
            input = document.createElement('select');
            ['', 'Yes', 'No'].forEach(option => {
                const opt = document.createElement('option');
                opt.value = option;
                opt.textContent = option;
                input.appendChild(opt);
            });
            break;
        case 'taxon':
            input = document.createElement('input');
            input.type = 'text';
            input.className = 'taxonInput';
            input.placeholder = 'Enter Taxon Name (or ID)';
            debugLog('Setting up taxon autocomplete for field:', field);
            setupTaxonAutocomplete(input, null); 
            debugLog('Created taxon input:', input);
            break;
        default:
            input = document.createElement('input');
            input.type = 'text';
    }

    input.className = 'fieldValue';
    input.placeholder = 'Field Value';
    
    if (existingValue !== null) {
        input.value = existingValue;
    }    

    debugLog('Created input:', input);
    container.appendChild(input);
    debugLog('Final container state:', container.innerHTML);

    // Handle allowed values
    if (field.allowed_values && field.datatype !== 'taxon') {
        debugLog('Setting up allowed values for non-taxon field');
        const allowedValues = field.allowed_values.split('|');
        if (allowedValues.length > 0) {
            const datalist = document.createElement('datalist');
            datalist.id = `allowedValues-${field.id || Date.now()}`;
            allowedValues.forEach(value => {
                const option = document.createElement('option');
                option.value = value.trim();
                datalist.appendChild(option);
            });
            container.appendChild(datalist);
            input.setAttribute('list', datalist.id);
        }
    }

    debugLog('Field value input updated');
    return input;
}


function generateObservationURL(observationIds) {
    const baseURL = getIdentifyPageUrl();
    return `${baseURL}&per_page=${observationIds.length}&id=${observationIds.join(',')}`;
}

function removeUndoRecord(id, callback) {
    browserAPI.storage.local.get('undoRecords', function(result) {
        if (browserAPI.runtime.lastError) {
            console.error('Failed to retrieve undo records:', browserAPI.runtime.lastError.message);
            callback(browserAPI.runtime.lastError);
            return;
        }
        let undoRecords = result.undoRecords || [];
        undoRecords = undoRecords.filter(record => record.id !== id);
        browserAPI.storage.local.set({undoRecords: undoRecords}, function() {
            if (browserAPI.runtime.lastError) {
                console.error('Failed to remove undo record:', browserAPI.runtime.lastError.message);
                callback(browserAPI.runtime.lastError);
                return;
            }
            debugLog('Undo record removed');
            callback(null);
        });
    });
}

function clearUndoRecords(callback) {
    browserAPI.storage.local.remove('undoRecords', function() {
        if (browserAPI.runtime.lastError) {
            console.error('Failed to clear undo records:', browserAPI.runtime.lastError.message);
            callback(browserAPI.runtime.lastError);
            return;
        }
        debugLog('All undo records cleared');
        callback(null);
    });
}
// The undo itself is performed by this modal's own undo button handler below. There
// used to be a second `onUndoClick` parameter, but it was never invoked — both callers
// passed a callback that did nothing, and the two callbacks had drifted apart in a way
// that looked like a behavioural difference while having no effect at all.
function createUndoRecordsModal(undoRecords) {
    try {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background-color: rgba(0, 0, 0, 0.5);
            display: flex;
            justify-content: center;
            align-items: center;
            z-index: 10002;
        `;

        const modalContent = document.createElement('div');
        modalContent.style.cssText = `
            background-color: white;
            border-radius: 5px;
            width: 80%;
            max-width: 600px;
            max-height: 80vh;
            display: flex;
            flex-direction: column;
            box-shadow: 0 2px 10px rgba(0,0,0,0.1);
        `;

        const headerSection = document.createElement('div');
        headerSection.style.cssText = `
            position: sticky;
            top: 0;
            background-color: white;
            padding: 20px;
            border-bottom: 1px solid #ccc;
            display: flex;
            justify-content: space-between;
            align-items: center;
            z-index: 1;
        `;
        const title = document.createElement('h2');
        title.textContent = 'Bulk Action Records';
        title.style.margin = '0';

        const titleGroup = document.createElement('div');
        titleGroup.style.cssText = `
            display: flex;
            align-items: center;
            gap: 6px;
            position: relative;
        `;

        const helpText = 'These records let you undo past bulk actions. Deleting a record only removes its undo history; it does not reverse the action. Oldest records are removed automatically as history approaches 9 MB.';
        const helpButton = document.createElement('button');
        helpButton.type = 'button';
        helpButton.className = 'undo-records-help';
        helpButton.textContent = 'ⓘ';
        helpButton.setAttribute('aria-label', 'About bulk action records');
        helpButton.setAttribute('aria-describedby', 'undo-records-help-tooltip');
        helpButton.style.cssText = `
            border: 0;
            background: transparent;
            color: #666;
            cursor: help;
            font-size: 16px;
            line-height: 1;
            padding: 2px;
        `;

        const helpTooltip = document.createElement('span');
        helpTooltip.id = 'undo-records-help-tooltip';
        helpTooltip.className = 'undo-records-help-tooltip';
        helpTooltip.setAttribute('role', 'tooltip');
        helpTooltip.textContent = helpText;
        helpTooltip.style.cssText = `
            display: none;
            position: absolute;
            top: calc(100% + 8px);
            left: 0;
            z-index: 2;
            width: min(340px, calc(100vw - 40px));
            padding: 9px 11px;
            border-radius: 4px;
            background: #333;
            color: white;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
            font-size: 13px;
            font-weight: normal;
            line-height: 1.4;
            text-align: left;
            pointer-events: none;
        `;

        const setHelpVisible = visible => {
            helpTooltip.style.display = visible ? 'block' : 'none';
        };
        helpButton.addEventListener('mouseenter', () => setHelpVisible(true));
        helpButton.addEventListener('mouseleave', () => setHelpVisible(false));
        helpButton.addEventListener('focus', () => setHelpVisible(true));
        helpButton.addEventListener('blur', () => setHelpVisible(false));

        titleGroup.appendChild(title);
        titleGroup.appendChild(helpButton);
        titleGroup.appendChild(helpTooltip);

        const headerActions = document.createElement('div');
        headerActions.style.cssText = `
            display: flex;
            align-items: center;
            gap: 8px;
        `;

        const clearAllButton = document.createElement('button');
        clearAllButton.textContent = 'Clear All Records';
        clearAllButton.title = 'Delete all bulk-action undo history without reversing any actions';

        const closeButton = document.createElement('button');
        closeButton.textContent = '\u2715';
        closeButton.style.cssText = `
            font-size: 16px;
            background: #f0f0f0;
            border: 1px solid #ccc;
            border-radius: 50%;
            width: 24px;
            height: 24px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            color: #333;
            padding: 0;
            line-height: 1;
        `;
        closeButton.onclick = () => document.body.removeChild(overlay);

        const contentSection = document.createElement('div');
        contentSection.style.cssText = `
            padding: 20px;
            overflow-y: auto;
            flex-grow: 1;
        `;
        
        headerActions.appendChild(clearAllButton);
        headerActions.appendChild(closeButton);
        headerSection.appendChild(titleGroup);
        headerSection.appendChild(headerActions);
        modalContent.appendChild(headerSection);
        const progressBar = createProgressBar();
        modalContent.appendChild(progressBar);
        modalContent.appendChild(contentSection);

        const updateRecordCount = () => {
            const remaining = contentSection.querySelectorAll('.undo-record').length;
            title.textContent = `Bulk Action Records (${remaining})`;
            clearAllButton.disabled = remaining === 0;
            if (remaining === 0 && !contentSection.querySelector('.undo-records-empty')) {
                const emptyMessage = document.createElement('p');
                emptyMessage.className = 'undo-records-empty';
                emptyMessage.textContent = 'No bulk action records available.';
                contentSection.appendChild(emptyMessage);
            }
        };

        clearAllButton.onclick = function() {
            const confirmed = confirm('Delete all bulk action records? This removes their undo history only; it will not reverse any actions.');
            if (!confirmed) return;

            clearUndoRecords(function(error) {
                if (error) {
                    alert(`Could not clear bulk action records: ${safeErrorString(error)}`);
                    return;
                }
                contentSection.querySelectorAll('.undo-record').forEach(element => element.remove());
                updateRecordCount();
            });
        };

        undoRecords.forEach((record, index) => {
            try {
                const recordDiv = document.createElement('div');
                recordDiv.className = 'undo-record';
                recordDiv.style.cssText = `
                    border: 1px solid #ccc;
                    border-radius: 5px;
                    padding: 15px;
                    margin-bottom: ${index < undoRecords.length - 1 ? '15px' : '0'};
                    ${record.undone ? 'text-decoration: line-through;' : ''}
                `;

                const actionInfo = document.createElement('p');
                actionInfo.textContent = `${record.action} - ${new Date(record.timestamp).toLocaleString()}`;
                actionInfo.style.margin = '0 0 10px 0';
                recordDiv.appendChild(actionInfo);

                // Add disclaimers
                const disclaimers = [];
                        
                // Check for DQI removal actions with robust error handling
                if (record && record.observations && Object.values(record.observations).some(obs => 
                    obs && Array.isArray(obs.undoActions) && obs.undoActions.some(action => 
                        action && action.type === 'qualityMetric' && action.vote === 'remove'
                    )
                )) {
                    disclaimers.push("Note: Removed DQI votes cannot be restored due to API limitations.");
                }

                if (disclaimers.length > 0) {
                    const disclaimerParagraph = document.createElement('p');
                    disclaimerParagraph.style.color = 'red';
                    disclaimerParagraph.style.fontStyle = 'italic';
                    disclaimerParagraph.style.fontSize = '0.9em';
                    disclaimerParagraph.textContent = disclaimers.join(' ');
                    recordDiv.appendChild(disclaimerParagraph);
                }

                const observationIds = Object.keys(record.observations);
                const observationUrl = generateObservationURL(observationIds);

                const linkParagraph = document.createElement('a');
                linkParagraph.href = observationUrl;
                linkParagraph.textContent = `View ${record.affectedObservationsCount} affected observation${record.affectedObservationsCount !== 1 ? 's' : ''}`;
                linkParagraph.target = '_blank';
                linkParagraph.style.display = 'block';
                linkParagraph.style.marginBottom = '10px';
                recordDiv.appendChild(linkParagraph);

                const undoButton = document.createElement('button');
                undoButton.textContent = record.undone ? 'Undone' : 'Undo';
                undoButton.disabled = record.undone;
                undoButton.onclick = async function() {
                    progressBar.style.display = 'block'; // Show progress bar
                    const progressFill = progressBar.querySelector('.progress-fill');
                    try {
                        const result = await performUndoActions(record, progressFill);
                        await updateProgressBar(progressFill, 100);
                        await new Promise(resolve => setTimeout(resolve, 300));
                        if (result.success) {
                            markRecordAsUndone(record.id);
                            undoButton.textContent = 'Undone';
                            undoButton.disabled = true;
                            recordDiv.style.textDecoration = 'line-through';
                            debugLog('All undo actions completed successfully:', result.results);
                        } else {
                            console.error('Some undo actions failed:', result.results);
                            alert('Some undo actions failed. Please check the console for details.');
                        }
                    } catch (error) {
                        console.error('Error in performUndoActions:', error);
                        alert(`Error performing undo actions: ${error.message}`);
                    } finally {
                        progressBar.style.display = 'none'; // Hide progress bar after completion
                    }
                };
                recordDiv.appendChild(undoButton);

                const deleteButton = document.createElement('button');
                deleteButton.textContent = 'Delete Record';
                deleteButton.style.marginLeft = '8px';
                deleteButton.onclick = function() {
                    const confirmed = confirm('Delete this bulk action record? This removes its undo history only; it will not reverse any actions.');
                    if (!confirmed) return;

                    removeUndoRecord(record.id, function(error) {
                        if (error) {
                            alert(`Could not delete bulk action record: ${safeErrorString(error)}`);
                            return;
                        }
                        recordDiv.remove();
                        updateRecordCount();
                    });
                };
                recordDiv.appendChild(deleteButton);
                contentSection.appendChild(recordDiv);
            } catch (error) {
                console.error('Error processing undo record:', error);
                // Optionally, add an error message to the modal
                const errorDiv = document.createElement('div');
                errorDiv.textContent = `Error processing undo record: ${error.message}`;
                errorDiv.style.color = 'red';
                contentSection.appendChild(errorDiv);
            }
        });

        updateRecordCount();

        overlay.appendChild(modalContent);
        return overlay;
    } catch (error) {
        console.error('Error creating undo records modal:', error);
        alert('An error occurred while creating the undo records modal. Please check the console for more details.');
        return null;
    }
}

// Single implementation shared by the identify page (bulk UI button) and the options
// page. Previously duplicated in content.js and options.js.
function showUndoRecordsModal() {
    getUndoRecords(function(undoRecords) {
        debugLog('Retrieved undo records:', undoRecords);
        if (undoRecords.length === 0) {
            alert('No undo records available.');
            return;
        }
        // createUndoRecordsModal returns null if it throws while building.
        const modal = createUndoRecordsModal(undoRecords);
        if (modal) document.body.appendChild(modal);
    });
}

function getUndoRecords(callback) {
    browserAPI.storage.local.get('undoRecords', function(result) {
        const records = result.undoRecords || [];
        // Sort records by timestamp, newest first
        records.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        debugLog('Sorted undo records:', records);
        callback(records);
    });
}

async function performUndoActions(undoRecord, progressFill) {
    debugLog('Performing undo actions for record:', JSON.stringify(undoRecord, null, 2));
    let allActionsSuccessful = true;
    const results = [];

    const totalActions = Object.values(undoRecord.observations).reduce((sum, obs) => sum + obs.undoActions.length, 0);
    let completedActions = 0;

    for (const [observationId, observationData] of Object.entries(undoRecord.observations)) {
        debugLog(`Processing undo actions for observation ${observationId}:`, observationData);
        for (const undoAction of observationData.undoActions) { 
            try {
                const result = await performSingleUndoAction(observationId, undoAction);
                debugLog('Undo action result:', result);
                if (result.success) {
                    results.push({ observationId, action: result.action, message: result.message });
                } else {
                    allActionsSuccessful = false;
                    console.error('Undo action failed:', undoAction, 'Result:', result);
                    results.push({ observationId, action: undoAction.type, error: result.error });
                }
            } catch (error) {
                console.error('Error performing undo action:', undoAction, 'Error:', error);
                allActionsSuccessful = false;
                results.push({ observationId, action: undoAction.type, error: safeErrorString(error) });
            }

            completedActions++;
            await updateProgressBar(progressFill, (completedActions / totalActions) * 100);
        }
    }

    if (typeof gridInfo !== 'undefined') {
        gridInfo.invalidate(results.filter(r => !r.error).map(r => r.observationId), REFRESH_SETTLE_MS);
    }
    return { success: allActionsSuccessful, results };
}

function markRecordAsUndone(recordId) {
    browserAPI.storage.local.get('undoRecords', function(result) {
        let undoRecords = result.undoRecords || [];
        const recordIndex = undoRecords.findIndex(r => r.id === recordId);
        if (recordIndex !== -1) {
            undoRecords[recordIndex].undone = true;
            browserAPI.storage.local.set({undoRecords: undoRecords}, function() {
                debugLog('Undo record marked as undone');
            });
        }
    });
}

async function performSingleUndoAction(observationId, undoAction) {
    debugLog('Performing undo action:', undoAction, 'for observation:', observationId);
    switch (undoAction.type) {
            case 'follow':
                if (undoAction.alreadyInDesiredState) {
                    debugLog('No follow toggle needed for undo; already in desired state.');
                    return { success: true, message: 'No action needed for follow undo' };
                }
            
                debugLog('Restoring original follow state:', undoAction.originalState);
                try {
                    const result = await toggleFollowObservation(observationId, undoAction.originalState === 'followed');
                    return {
                        success: true,
                        action: 'follow',
                        message: `Follow state restored to ${undoAction.originalState}`
                    };
                } catch (error) {
                    console.error('Error restoring follow state:', error);
                    return { success: false, error: safeErrorString(error) };
                }
            case 'reviewed':
                debugLog('Undo action for review:', {
                    undoAction,
                    originalState: undoAction.originalState,
                    observationId
                });
                const shouldMarkAsReviewed = undoAction.originalState === 'reviewed';
                debugLog('Should mark as reviewed?', {
                    shouldMarkAsReviewed,
                    originalState: undoAction.originalState,
                    comparison: undoAction.originalState === 'reviewed'
                });
                try {
                    const result = await markObservationReviewed(observationId, shouldMarkAsReviewed);                return {
                    success: true,
                    action: 'reviewed',
                    message: `Restored reviewed state to ${undoAction.originalState}`
                };
            } catch (error) {
                console.error('Error restoring reviewed state for undo:', error);
                return { success: false, error: safeErrorString(error) };
            }    
            case 'removeAnnotation':
                if (undoAction.uuid) {
                    let deleted = false;
                    try {
                        const response = await makeAPIRequest(`/annotations/${undoAction.uuid}`, { method: 'DELETE' });
                        debugLog('Annotation deletion response:', response);
                        deleted = true;
                    } catch (error) {
                        if (error.message && error.message.includes('HTTP error! status: 404')) {
                            debugLog('Annotation not found (404). It may have been already deleted.');
                            deleted = true;
                        } else {
                            console.error('Error removing annotation:', error);
                            return { success: false, error: safeErrorString(error) };
                        }
                    }

                    // The action replaced an existing annotation, so deleting ours is only
                    // half the undo — put the original value back, or the user silently
                    // loses the annotation they had before the bulk action.
                    if (deleted && undoAction.originalValueId) {
                        try {
                            await makeAPIRequest('/annotations', {
                                method: 'POST',
                                // makeAPIRequest only adds Authorization — a JSON body
                                // needs its content type stated explicitly.
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    annotation: {
                                        resource_type: 'Observation',
                                        resource_id: observationId,
                                        controlled_attribute_id: parseInt(undoAction.attributeId),
                                        controlled_value_id: undoAction.originalValueId
                                    }
                                })
                            });
                            return {
                                success: true,
                                action: 'removeAnnotation',
                                message: 'Annotation removed and previous value restored'
                            };
                        } catch (error) {
                            // Someone may have re-annotated the attribute in the meantime,
                            // in which case the POST conflicts. Our annotation is gone
                            // either way, so report the partial outcome rather than failing.
                            console.error('Error restoring original annotation:', error);
                            return {
                                success: true,
                                action: 'removeAnnotation',
                                message: `Annotation removed, but the previous value could not be restored: ${getCleanErrorMessage(error)}`
                            };
                        }
                    }
                    return { success: true, action: 'removeAnnotation', message: 'Annotation removed successfully' };
                } else {
                    console.error('Annotation UUID not found for undo action');
                    return { success: false, error: 'Annotation UUID not found' };
                }
            case 'removeAnnotationVote': {
                // No UUID means the original action was a no-op (no matching annotation existed)
                // so there's no vote to remove.
                if (!undoAction.uuid) {
                    return { success: true, action: 'removeAnnotationVote', message: 'No vote was recorded; nothing to undo' };
                }

                // We could not identify our own votes when the action ran (no user id), so
                // we don't know whether this vote pre-dated it. Leave it: silently deleting
                // a vote the user cast themselves is worse than an incomplete undo.
                if (undoAction.priorVotesKnown === false) {
                    debugLog('Leaving annotation vote in place: prior vote state was unknown');
                    return {
                        success: true,
                        action: 'removeAnnotationVote',
                        message: 'Vote left in place (could not confirm whether it pre-dated the action)'
                    };
                }

                // priorVotes maps annotation uuid -> the vote_flag we had on it beforehand.
                // Presence means a vote already existed on the annotation we voted on, so
                // the action *changed* its direction rather than creating it; restore the
                // original direction instead of withdrawing. Absence means we created the
                // vote, so withdraw it.
                const priorVotes = undoAction.priorVotes || {};
                const hadPrior = Object.prototype.hasOwnProperty.call(priorVotes, undoAction.uuid);

                if (hadPrior) {
                    const priorFlag = priorVotes[undoAction.uuid];
                    try {
                        await makeAPIRequest(`/votes/vote/annotation/${undoAction.uuid}`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ vote: priorFlag })
                        });
                        return {
                            success: true,
                            action: 'removeAnnotationVote',
                            message: `Restored the previous ${priorFlag ? 'agree' : 'disagree'} vote`
                        };
                    } catch (error) {
                        console.error('Error restoring previous annotation vote:', error);
                        return {
                            success: true,
                            action: 'removeAnnotationVote',
                            message: `Could not restore the previous vote: ${getCleanErrorMessage(error)}`
                        };
                    }
                }

                try {
                    const response = await makeAPIRequest(`/votes/unvote/annotation/${undoAction.uuid}`, { method: 'DELETE' });
                    debugLog('Annotation vote removal response:', response);
                    return { success: true, action: 'removeAnnotationVote', message: 'Annotation vote withdrawn' };
                } catch (error) {
                    console.error('Error removing annotation vote:', error);
                    if (error.message && error.message.includes('HTTP error! status: 404')) {
                        return { success: true, action: 'removeAnnotationVote', message: 'Vote already removed or annotation gone' };
                    }
                    return { success: false, error: safeErrorString(error) };
                }
            }
            case 'updateObservationField':
                // First, get the current state of the observation
                const observationResponse = await makeAPIRequest(`/observations/${observationId}`);
                debugLog('Current observation state:', observationResponse.results[0]);
                
                const ofv = observationResponse.results[0].ofvs.find(ofv => ofv.field_id === parseInt(undoAction.fieldId));
                
                if (ofv) {
                    debugLog('Found existing OFV:', ofv);
                    
                    // Delete the current value
                    const deleteResult = await makeAPIRequest(`/observation_field_values/${ofv.id}`, {
                        method: 'DELETE'
                    });
                    debugLog('Delete result:', deleteResult);
                    
                    // Verify the deletion
                    const checkResponse = await makeAPIRequest(`/observations/${observationId}`);
                    const checkOfv = checkResponse.results[0].ofvs.find(ofv => ofv.field_id === parseInt(undoAction.fieldId));
                    
                    if (!checkOfv) {
                        // Deletion successful, now restore original value if it exists
                        if (undoAction.originalValue !== undefined && undoAction.originalValue !== null) {
                            debugLog('Restoring original value:', undoAction.originalValue);
                            const restoreResult = await makeAPIRequest('/observation_field_values', {
                                method: 'POST',
                                body: JSON.stringify({
                                    observation_field_value: {
                                        observation_id: observationId,
                                        observation_field_id: undoAction.fieldId,
                                        value: undoAction.originalValue
                                    }
                                })
                            });
                            return { success: true, action: 'restored', fieldId: undoAction.fieldId, value: undoAction.originalValue };
                        }
                        return { success: true, action: 'deleted', fieldId: undoAction.fieldId };
                    } else {
                        console.error('Field value not deleted successfully');
                        return { success: false, error: 'Failed to delete field value' };
                    }
                } else if (undoAction.originalValue) {
                    // No current value but we have an original value to restore
                    debugLog('No current value, restoring original:', undoAction.originalValue);
                    const restoreResult = await makeAPIRequest('/observation_field_values', {
                        method: 'POST',
                        body: JSON.stringify({
                            observation_field_value: {
                                observation_id: observationId,
                                observation_field_id: undoAction.fieldId,
                                value: undoAction.originalValue
                            }
                        })
                    });
                    return { success: true, action: 'restored', fieldId: undoAction.fieldId, value: undoAction.originalValue };
                }
                
                console.warn(`No action needed for field ID ${undoAction.fieldId} on observation ${observationId}`);
                return { success: true, message: 'No action needed' };
            case 'removeFromProject':
                if (!undoAction.actionApplied) {
                    debugLog(`Skipping undo for observation ${observationId} - original action wasn't applied. Reason: ${undoAction.reason}`);
                    return {
                        success: true,
                        message: 'No undo needed - original action was not applied',
                        reason: undoAction.reason
                    };
                }
            
                try {
                    // Pass the remove parameter so that "remove: true" calls the removal path.
                    const result = await performProjectAction(
                        observationId, 
                        undoAction.projectId, 
                        undoAction.remove
                    );
                    return result;
                } catch (error) {
                    console.error('Error in project undo action:', error);
                    return {
                        success: false,
                        error: safeErrorString(error),
                        projectId: undoAction.projectId,
                        projectName: undoAction.projectName
                    };
                }
                        
            case 'removeComment':
                debugLog('Attempting to remove comment:', undoAction);
                if (undoAction.commentUUID) {
                    try {
                        const response = await makeAPIRequest(`/comments/${undoAction.commentUUID}`, { method: 'DELETE' });
                        debugLog('Comment deletion response:', response);
                        return { success: true, action: 'removeComment', message: 'Comment removed successfully' };
                    } catch (error) {
                        console.error('Error removing comment:', error);
                        if (error.message && error.message.includes('HTTP error! status: 404')) {
                            debugLog('Comment not found (404). It may have been already deleted.');
                            return { success: true, action: 'removeComment', message: 'Comment already removed or not found' };
                        }
                        return { success: false, error: safeErrorString(error) };
                    }
                } else {
                    console.error('Comment UUID not found for undo action:', undoAction);
                    return { success: false, error: 'Comment UUID not found' };
                }
            case 'removeIdentification':
                if (undoAction.identificationUUID) {
                    try {
                        debugLog('Removing identification:', undoAction.identificationUUID);
                        await makeAPIRequest(`/identifications/${undoAction.identificationUUID}`, { method: 'DELETE' });
                        debugLog('Identification successfully deleted');
            
                        if (undoAction.previousIdentificationUUID) {
                            debugLog('Restoring previous identification:', undoAction.previousIdentificationUUID);
                            await makeAPIRequest(`/identifications/${undoAction.previousIdentificationUUID}`, {
                                method: 'PUT',
                                body: JSON.stringify({ current: true })
                            });
                            debugLog('Previous identification restored');
                        }
            
                        return { 
                            success: true, 
                            action: 'removeIdentification', 
                            message: 'Identification removed and previous restored if available'
                        };
                    } catch (error) {
                        console.error('Error in removeIdentification action:', error);
                        return { success: false, error: safeErrorString(error) };
                    }
                } else {
                    console.error('Identification UUID not found for undo action');
                    return { success: false, error: 'Identification UUID not found' };
                }
            case 'restoreIdentification':
                if (undoAction.identificationUUID) {
                    try {
                        debugLog('Restoring withdrawn identification:', undoAction.identificationUUID);
                        await makeAPIRequest(`/identifications/${undoAction.identificationUUID}`, {
                            method: 'PUT',
                            body: JSON.stringify({ current: true })
                        });
                        return { 
                            success: true, 
                            action: 'restoreIdentification', 
                            message: 'Withdrawn identification restored'
                        };
                    } catch (error) {
                        console.error('Error in restoreIdentification action:', error);
                        return { success: false, error: safeErrorString(error) };
                    }
                } else {
                    console.error('Identification UUID not found for undo action');
                    return { success: false, error: 'Identification UUID not found' };
                }    
            case 'qualityMetric':
                if (undoAction.vote === 'remove') {
                    debugLog('Skipping undo for DQI removal as it\'s not supported');
                    return { success: true, action: 'qualityMetric', message: 'Undo of DQI removal not supported' };
                }
                
                const isNeedsId = undoAction.metric === 'needs_id';
                const endpoint = isNeedsId
                    ? `/votes/unvote/observation/${observationId}?scope=needs_id`
                    : `/observations/${observationId}/quality/${undoAction.metric}`;
                
                try {
                    const response = await makeAPIRequest(endpoint, { method: 'DELETE' });
                    debugLog(`Quality metric vote removal response for ${undoAction.metric}:`, response);
                    
                    return {
                        success: true,
                        action: 'qualityMetric',
                        message: `Removed ${undoAction.metric} vote`
                    };
                } catch (error) {
                    console.error(`Error in quality metric undo action for ${undoAction.metric}:`, error);
                    return { success: false, error: safeErrorString(error) };
                }
            case 'addToList':
                try {
                    const result = await addOrRemoveObservationFromList(observationId, undoAction.listId, undoAction.remove);
                    return {
                        success: true,
                        action: undoAction.remove ? 'removedFromList' : 'addedToList',
                        listId: undoAction.listId,
                        message: result.message
                    };
                } catch (error) {
                    console.error('Error in undo addToList action:', error);
                    return { success: false, error: safeErrorString(error) };
            }
            case 'removeTag':
                try {
                    // Restore the previous tag list (without the added tag)
                    const jwt = await getJWT();
                    if (!jwt) return { success: false, error: 'No JWT found' };
                    if (!Array.isArray(undoAction.previousTags)) {
                        return { success: false, error: 'Original tags unavailable. Tags left unchanged.' };
                    }
                    const previousTagList = undoAction.previousTags.join(',');
                    const response = await fetch(`${API_URL}/observations/${observationId}`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${jwt}`
                        },
                        body: JSON.stringify({
                            ignore_photos: 1,
                            observation: { tag_list: previousTagList }
                        })
                    });
                    if (response.ok) {
                        return { success: true, action: 'removeTag', message: `Tag "${undoAction.tagText}" removed` };
                    } else {
                        return { success: false, error: 'Failed to remove tag' };
                    }
                } catch (error) {
                    console.error('Error in undo removeTag action:', error);
                    return { success: false, error: safeErrorString(error) };
                }
            default:
                console.warn(`Unknown undo action type: ${undoAction.type}`);
                return Promise.resolve({ success: false, error: 'Unknown undo action type' }

                );
    }
}

function createProgressBar() {
    debugLog('Creating progress bar');
    const progressBarContainer = document.createElement('div');
    progressBarContainer.style.cssText = `
        width: 100%;
        padding: 0 20px;
        box-sizing: border-box;
    `;

    const progressBar = document.createElement('div');
    progressBar.style.cssText = `
        width: 100%;
        height: 20px;
        background-color: #f0f0f0;
        border-radius: 10px;
        overflow: hidden;
        margin: 10px 0;
    `;

    const progressFill = document.createElement('div');
    progressFill.classList.add('progress-fill');
    progressFill.style.cssText = `
        width: 0%;
        height: 100%;
        background-color: #4CAF50;
        transition: width 0.3s ease;
    `;

    progressBar.appendChild(progressFill);
    progressBarContainer.appendChild(progressBar);
    progressBarContainer.style.display = 'block'; 

    return progressBarContainer;
}

// Shared by the progress dialog and Options. Never copy anything automatically.
function showBulkReport(container, report) {
    const existing = container.querySelector('textarea');
    if (existing) {
        existing.value = report;
        container.querySelector('button').textContent = 'Copy diagnostic report';
        return;
    }
    container.replaceChildren();
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy diagnostic report';
    const text = document.createElement('textarea');
    text.readOnly = true;
    text.rows = 5;
    text.setAttribute('aria-label', 'Bulk action diagnostic report');
    text.style.cssText = 'display:block;width:100%;box-sizing:border-box;font:12px monospace;margin:8px 0';
    text.value = report;
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(text.value);
            copy.textContent = 'Report copied';
        } catch {
            text.focus();
            text.select();
            copy.textContent = 'Selected for manual copying';
        }
    };
    container.append(text, copy);
}

async function updateProgressBar(progressFill, progress) {
    return new Promise(resolve => {
        requestAnimationFrame(() => {
            progressFill.style.width = `${progress}%`;
            void progressFill.offsetWidth;
            requestAnimationFrame(resolve);
        });
    });
}

// In-memory, per-tab pressure on the API. Keep no URLs, headers or bodies.
const recentApiAttempts = [];
function apiActivity(now) {
    const recent = recentApiAttempts.filter(item => now - item.start < 60000);
    const count = status => recent.filter(item => item.status === status).length;
    return 'attempts ' + recent.length + (recent.length === 512 ? '+' : '') +
        ', HTTP 429 count ' + count(429) + ', network errors ' + count('failed') +
        ', awaiting headers ' + count('waiting');
}

async function fetchApiAttempt(url, options, trace, number) {
    const item = {start: performance.now(), status: 'waiting'};
    recentApiAttempts.push(item);
    if (recentApiAttempts.length > 512) recentApiAttempts.shift();
    trace?.('attempt', number);
    try {
        const response = await fetch(url, options);
        item.status = response.status;
        trace?.('HTTP', response.status);
        trace?.('time to headers ms', Math.round(performance.now() - item.start));
        return response;
    } catch (error) {
        item.status = 'failed';
        trace?.(error?.name === 'AbortError' ? 'aborted' : 'network error');
        throw error;
    }
}

async function makeAPIRequest(endpoint, options = {}, trace) {
    const jwt = await getJWT();
    if (!jwt) {
        console.error('No JWT available');
        throw new Error('No JWT available');
    }
    const headers = {
        ...options.headers,
        'Authorization': `Bearer ${jwt}`
    };
    // Endpoints starting with /v2/ bypass the v1 prefix (used for selective-fields reads
    // that v1 doesn't support). Everything else stays on v1.
    let fullUrl = endpoint.startsWith('/v2/') ? `${API_BASE}${endpoint}` : `${API_URL}${endpoint}`;
    if (options.method === 'DELETE') {
        fullUrl += '?delete=true';
    }

    // Retry on 429 (rate limit) and transient network errors. Honor Retry-After
    // header when present; otherwise exponential backoff. Don't retry other 4xx —
    // those are user/payload errors. iNat doesn't document 429 format and may not
    // include Retry-After, so we fall back to (200ms * 2^attempt).
    const maxRetries = options.maxRetries ?? 3;
    const baseDelay = options.baseDelay ?? 200;
    const fetchOptions = { ...options, headers };
    delete fetchOptions.maxRetries;
    delete fetchOptions.baseDelay;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        let response;
        try {
            response = await fetchApiAttempt(fullUrl, fetchOptions, trace, attempt + 1);
        } catch (networkError) {
            // TypeError → DNS failure, offline, CORS preflight failure, etc.
            if (attempt < maxRetries) {
                const delay = baseDelay * Math.pow(2, attempt);
                trace?.('network retry ms', delay);
                await new Promise(r => setTimeout(r, delay));
                continue;
            }
            console.error('API request failed (network error):', networkError);
            throw networkError;
        }

        if (response.status === 429 && attempt < maxRetries) {
            const retryAfterRaw = response.headers.get('Retry-After');
            const retryAfterSeconds = retryAfterRaw ? parseInt(retryAfterRaw, 10) : NaN;
            const delay = !isNaN(retryAfterSeconds) && retryAfterSeconds > 0
                ? retryAfterSeconds * 1000
                : baseDelay * Math.pow(2, attempt);
            trace?.('429 retry ms', delay);
            await new Promise(r => setTimeout(r, delay));
            continue;
        }

        const responseText = await response.text();
        trace?.('body received, characters', responseText.length);
        if (!response.ok) {
            const error = new Error(`HTTP error! status: ${response.status}, body: ${responseText}`);
            error.status = response.status;
            error.responseBody = responseText;
            console.error('API request failed:', error);
            throw error;
        }
        if (responseText) {
            try {
                return JSON.parse(responseText);
            } catch (e) {
                return responseText;
            }
        }
        return null;
    }
    // Shouldn't be reachable — every iteration either returns or continues.
    throw new Error('makeAPIRequest: retry loop exhausted without resolving');
}

// Concurrency for bulk-action API parallelism. iNat saturates around conc=8 for
// both reads (~33 req/s on /observations/{id}) and writes (~7-8 req/s on POSTs
// to /observation_field_values etc.) — bumping higher doesn't help in either
// case. Empirically verified: conc=8 and conc=16 gave identical wall-clock for
// 200-obs OF bulks (validation 6s, processing 27s). safeFetch / makeAPIRequest
// retry on 429 with Retry-After honoring, so overshoot is paid in latency.
const BULK_CONCURRENCY = 8;

// Fallback wait for when there is no filter to watch (see waitForGridToSettle), and
// the cutoff for deciding an action doesn't affect what the page filters on: if the
// match count hasn't moved by now, waiting longer buys the user nothing (#64).
const REFRESH_SETTLE_MS = 2000;

// How long the grid takes to catch up is not a constant — measured on a 50-observation
// batch (#64), rows kept dropping out of a `without_field` filter from 633ms all the
// way to 8.8s. So instead of waiting a worst-case guess, poll the page's own filter
// and reload once it stops moving.
//
// Two properties of the measurement shape this:
//   1. The count is NON-MONOTONIC — 28 → 29, 12 → 14 across consecutive polls, as
//      queries land on Elasticsearch replicas at different refresh states. Waiting for
//      a specific value would fire on a lucky sample and still reload too early.
//   2. There is no known floor. Observations belonging to users who disallow
//      observation fields never clear at all, so "wait for zero" would always time out.
// Quiescence handles both: stop when the count stops changing, whatever it settled on.
const REFRESH_POLL_INTERVAL_MS = 700;
const REFRESH_POLL_QUIET_MS = 2100;   // three consecutive polls with no movement
const REFRESH_POLL_MAX_MS = 15000;    // hard cap; reload regardless past this
// Hitting zero is a stronger signal than mere quiescence: nothing we touched still
// matches the filter, so no further change is possible and the quiet window has
// nothing left to detect. It still gets ONE confirming poll rather than none —
// counts were observed bouncing up by two (12 → 14) as queries hit replicas at
// different refresh states, so a lone zero can be one replica's optimism.
const REFRESH_POLL_ZERO_CONFIRMATIONS = 2;

const PAGINATION_PARAMS = ['page', 'per_page', 'id', 'order', 'order_by', 'subview', 'layout', 'view'];

// Rebuilds the current page's filter as an API query restricted to the observations we
// just touched, so total_results reads as "how many of mine still match". Restricting
// by id keeps it accurate without needing auth or modelling the Identify page's
// implicit defaults. Returns null on a page with no filter — nothing to wait for.
function buildPageFilterQuery(observationIds) {
    if (typeof window === 'undefined' || !observationIds.length) return null;
    const params = new URLSearchParams(window.location.search);
    PAGINATION_PARAMS.forEach(param => params.delete(param));
    if ([...params.keys()].length === 0) return null;
    params.set('id', observationIds.slice(0, 200).join(','));
    params.set('per_page', '0');
    return `${API_URL}/observations?${params.toString()}`;
}

async function fetchFilterMatchCount(query) {
    // cache:'no-store' — /v1/observations answers with Cache-Control: public,
    // max-age=300, and a cached count would freeze the poll at its first reading.
    const response = await fetch(query, { cache: 'no-store' });
    if (!response.ok) throw new Error(`filter count fetch failed: HTTP ${response.status}`);
    return (await response.json()).total_results;
}

// Resolves when the grid is worth reloading. onTick reports progress for the UI.
async function waitForGridToSettle(observationIds, onTick) {
    const startedAt = Date.now();
    const elapsed = () => Date.now() - startedAt;
    const query = buildPageFilterQuery(observationIds);

    // Unfiltered page, or no successful edits to track: fall back to the flat wait.
    if (!query) {
        await new Promise(resolve => setTimeout(resolve, REFRESH_SETTLE_MS));
        return { reason: 'no-filter', ms: elapsed() };
    }

    let lastCount = null;
    let lastChangeAt = Date.now();
    let sawChange = false;
    let zeroReadings = 0;

    while (elapsed() < REFRESH_POLL_MAX_MS) {
        try {
            const count = await fetchFilterMatchCount(query);
            if (lastCount === null) {
                lastCount = count;
            } else if (count !== lastCount) {
                lastCount = count;
                lastChangeAt = Date.now();
                sawChange = true;
            }

            // Nothing of ours still matches — done, once confirmed. No sawChange
            // requirement: if none of the observations we touched match the filter,
            // the grid is ready whether or not we watched them leave.
            zeroReadings = count === 0 ? zeroReadings + 1 : 0;
            if (zeroReadings >= REFRESH_POLL_ZERO_CONFIRMATIONS) {
                return { reason: 'cleared', ms: elapsed(), stillMatching: 0 };
            }

            // Otherwise there's an unknown floor — observations belonging to users who
            // disallow the edit never clear — so settle on the count going quiet.
            if (sawChange && count === lastCount && Date.now() - lastChangeAt >= REFRESH_POLL_QUIET_MS) {
                return { reason: 'settled', ms: elapsed(), stillMatching: count };
            }
            if (onTick) onTick({ stillMatching: count, ms: elapsed() });
        } catch (error) {
            debugLog('grid settle poll failed, continuing:', safeErrorString(error));
        }

        // Nothing has moved by the old flat settle window — this action probably
        // doesn't change what the page filters on, so don't hold the user any longer.
        if (!sawChange && elapsed() >= REFRESH_SETTLE_MS) {
            return { reason: 'no-movement', ms: elapsed() };
        }
        await new Promise(resolve => setTimeout(resolve, REFRESH_POLL_INTERVAL_MS));
    }
    return { reason: 'timeout', ms: elapsed(), stillMatching: lastCount };
}

function affectedObservationIds(summaryByActionType) {
    const ids = new Set();
    Object.values(summaryByActionType || {}).forEach(summary => {
        (summary.success || []).forEach(result => ids.add(String(result.observationId)));
    });
    return [...ids];
}

// Wraps `fetch` with 429 retry + Retry-After honoring + transient-network retry.
// Returns the Response object as-is on success or after exhausting retries — lets
// callers preserve their own non-OK handling (e.g. addTag's 403/410 mapping) while
// getting transparent throttle backoff. Use this instead of raw `fetch` in any handler
// that may run in a parallelized bulk loop. (makeAPIRequest already has its own retry;
// don't double-wrap.)
async function safeFetch(url, options = {}, trace) {
    const maxRetries = options.maxRetries ?? 3;
    const baseDelay = options.baseDelay ?? 200;
    const fetchOptions = {...options};
    delete fetchOptions.maxRetries;
    delete fetchOptions.baseDelay;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        let response;
        try {
            response = await fetchApiAttempt(url, fetchOptions, trace, attempt + 1);
        } catch (networkError) {
            if (attempt < maxRetries) {
                const delay = baseDelay * Math.pow(2, attempt);
                trace?.('network retry ms', delay);
                await new Promise(r => setTimeout(r, delay));
                continue;
            }
            throw networkError;
        }
        if (response.status === 429 && attempt < maxRetries) {
            const ra = response.headers.get('Retry-After');
            const raSeconds = ra ? parseInt(ra, 10) : NaN;
            const delay = !isNaN(raSeconds) && raSeconds > 0
                ? raSeconds * 1000
                : baseDelay * Math.pow(2, attempt);
            trace?.('429 retry ms', delay);
            await new Promise(r => setTimeout(r, delay));
            continue;
        }
        return response;
    }
    throw new Error('safeFetch: retry loop exhausted');
}

// Run `taskFn` over each item in `items` with a bounded worker pool. Used to parallelize
// per-obs API calls in bulk-action paths without firing N requests at once. Empirically
// iNat tolerates conc=8 cleanly (35-39 req/s sustained on authenticated GETs, zero 429s
// across 1000 reqs). Results array preserves input order; thrown exceptions per item are
// captured as `{__error: e}` rather than rejecting the whole batch.
async function runWithConcurrency(items, concurrency, taskFn) {
    const results = new Array(items.length);
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            const i = next++;
            try {
                results[i] = await taskFn(items[i], i);
            } catch (e) {
                results[i] = { __error: e };
            }
        }
    };
    await Promise.all(Array.from({length: Math.min(concurrency, items.length)}, () => worker()));
    return results;
}

// Initialize and test JWT when the script loads
(async function() {
    const jwt = await getJWT();
    if (jwt) {
        const isValid = await testJWT();
        if (isValid) {
            debugLog('JWT is valid');
        } else {
            debugLog('JWT is invalid, will try to get a new one on next API call');
            currentJWT = null;
            if (isOptionsPage()) {
                showJWTAlert();
            }
        }
    } else {
        debugLog('No JWT found');
        if (isOptionsPage()) {
            showJWTAlert();
        }
    }
})();

function isOptionsPage() {
    return window.location.pathname.endsWith('options.html');
}

function showJWTAlert() {
    // Create modal container
    const modal = document.createElement('div');
    modal.style.cssText = `
        position: fixed;
        z-index: 9999;
        left: 0;
        top: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0,0,0,0.4);
        display: flex;
        justify-content: center;
        align-items: center;
    `;

    // Create modal content
    const modalContent = document.createElement('div');
    modalContent.style.cssText = `
        background-color: #fefefe;
        padding: 20px;
        border: 1px solid #888;
        width: 80%;
        max-width: 500px;
        border-radius: 5px;
        text-align: center;
    `;

    // Add message and link
    modalContent.innerHTML = `
        <h2 style="margin-top: 0;">Authentication Required</h2>
        <p>This extension submits actions to the iNaturalist server using your account credentials. Please ensure you are logged into iNaturalist and have recently visited an iNaturalist page. This allows the extension to securely connect to your iNaturalist account.</p>
        <p>After you navigate to an Identify page logged in to your account, refresh this page. If your credentials were obtained, this note should not appear.</p>
        <a href="${getINatSiteBase()}/observations/identify" target="_blank" style="color: blue; text-decoration: underline;">Open iNaturalist Identify Page</a>
        <button id="closeJWTAlert" style="display: block; margin: 20px auto 0; padding: 10px 20px;">Close</button>
    `;

    // Append modal content to modal container
    modal.appendChild(modalContent);

    // Append modal to body
    document.body.appendChild(modal);

    // Close modal when close button is clicked
    document.getElementById('closeJWTAlert').onclick = function() {
        if (modal.parentNode) { // Check if modal is still in DOM
            document.body.removeChild(modal);
        }
    };

    // Close modal when clicking outside of it
    modal.onclick = function(event) {
        if (event.target == modal) {
            if (modal.parentNode) { // Check if modal is still in DOM
                document.body.removeChild(modal);
            }
        }
    };
}


function getJWTFromPage() {
    const metaTag = document.querySelector('meta[name="inaturalist-api-token"]');
    return metaTag ? metaTag.getAttribute('content') : null;
}

async function getJWT() {
    if (currentJWT) return currentJWT;
    
    currentJWT = getJWTFromPage();
    if (currentJWT) {
        browserAPI.storage.local.set({jwt: currentJWT});
        return currentJWT;
    }
    
    // If not on page, try to get from storage
    const stored = await browserAPI.storage.local.get('jwt');
    if (stored.jwt) {
        currentJWT = stored.jwt;
        return currentJWT;
    }
    
    console.error('No JWT available');
    return null;
}


async function testJWT() {
    try {
        const response = await makeAPIRequest('/users/me');
        debugLog('JWT test response:', response);
        return response && response.results && response.results[0] && response.results[0].id;
    } catch (error) {
        console.error('Error in JWT test:', error);
        return false;
    }
}

function generateListObservationURL(listId) {
    return new Promise((resolve) => {
        browserAPI.storage.local.get('customLists', function(data) {
            const customLists = data.customLists || [];
            const list = customLists.find(l => l.id === listId);
            if (list && list.observations.length > 0) {
                const baseURL = getIdentifyPageUrl();
                const url = `${baseURL}&per_page=${list.observations.length}&id=${list.observations.join(',')}`;
                resolve(url);
            } else {
                resolve(null);
            }
        });
    });
}


// Bulk workers in this tab share one storage value for every personal list.
// Serialize read/modify/write operations so a later save cannot drop another ID.
let pendingListUpdate = Promise.resolve();
function addOrRemoveObservationFromList(observationId, listId, isRemove = false) {
    const update = pendingListUpdate.then(async () => {
        const { customLists = [] } = await browserAPI.storage.local.get('customLists');
        const list = customLists.find(item => item.id === listId);
        if (!list) throw new Error('List not found');
        const index = list.observations.findIndex(id => String(id) === String(observationId));
        if (isRemove ? index < 0 : index >= 0) {
            return {
                success: true, noActionNeeded: true,
                message: isRemove ? 'Observation not in list' : 'Observation already in list'
            };
        }

        if (isRemove) list.observations.splice(index, 1);
        else list.observations.push(observationId);
        await browserAPI.storage.local.set({ customLists });
        return { success: true, message: 'Observation ' + (isRemove ? 'removed from' : 'added to') + ' list: ' + list.name };
    });
    // Propagate the failure to this caller while allowing the next update to run.
    pendingListUpdate = update.catch(() => {});
    return update;
}

async function lookupTaxonById(taxonId) {
    const baseUrl = `${API_URL}/taxa`;
    const response = await fetch(`${baseUrl}/${taxonId}`);
    const data = await response.json();
    return data.results;
}

// In shared_api.js
async function getFieldValueDetails(observationId, fieldId) {
    try {
        debugLog(`getFieldValueDetails: Fetching obs ${observationId} for field ${fieldId}`);
        const response = await makeAPIRequest(`/observations/${observationId}`);
        if (!response || !response.results || !response.results[0]) {
            throw new Error('Could not verify fields for observation ' + observationId);
        }
        const observation = response.results[0];
        const numericFieldId = parseInt(fieldId); // Ensure fieldId is a number for matching
        const fieldValue = observation.ofvs.find(ofv => ofv.field_id === numericFieldId);
        
        debugLog(`getFieldValueDetails: For obs ${observationId}, field ${fieldId}: Found OFV:`, 
            fieldValue ? JSON.parse(JSON.stringify(fieldValue)) : null); // Log a copy

        if (!fieldValue) {
            debugLog(`getFieldValueDetails: No OFV found for field ${fieldId} on obs ${observationId}.`);
            return null;
        }

        // --- ADD DETAILED LOGGING FOR fieldValue.value ---
        debugLog(`getFieldValueDetails: For field ${fieldId} (Obs: ${observationId}), raw fieldValue.value is:`, fieldValue.value);
        debugLog(`getFieldValueDetails: Type of fieldValue.value is:`, typeof fieldValue.value);
        if (typeof fieldValue.value === 'object' && fieldValue.value !== null) {
            debugLog(`getFieldValueDetails: fieldValue.value is an object. Keys:`, Object.keys(fieldValue.value));
            try {
                debugLog(`getFieldValueDetails: fieldValue.value stringified:`, JSON.stringify(fieldValue.value));
            } catch (e) {
                console.warn(`getFieldValueDetails: Could not stringify fieldValue.value object.`);
            }
        }
        // --- END DETAILED LOGGING ---


        if (fieldValue.datatype === 'taxon' && fieldValue.value) {
            // This part assumes fieldValue.value is a taxon ID (number or string convertible to number)
            let taxonApiId = fieldValue.value;
            if (typeof taxonApiId === 'object' && taxonApiId !== null && taxonApiId.id) {
                // If value is an object like {id: 123, name: "..."} (unlikely for raw OFV value but defensive)
                taxonApiId = taxonApiId.id; 
            } else if (typeof taxonApiId === 'object'){
                 console.error(`getFieldValueDetails: Taxon field value is an unexpected object for field ${fieldId} on obs ${observationId}:`, fieldValue.value);
                 // Fallback or decide how to handle - for now, let it try to use it as is, or return an error indicator
            }

            try {
                const taxonData = await lookupTaxonById(taxonApiId); // Expects an ID
                if (taxonData && taxonData[0]) {
                    return {
                        value: String(taxonApiId), // Store the ID as string
                        displayValue: taxonData[0].preferred_common_name ? 
                            `${taxonData[0].preferred_common_name} (${taxonData[0].name})` : 
                            taxonData[0].name,
                        timestamp: fieldValue.updated_at || fieldValue.created_at,
                        datatype: 'taxon' // Add datatype for clarity downstream
                    };
                } else {
                     console.warn(`getFieldValueDetails: Taxon lookup failed or no data for ID ${taxonApiId} (field ${fieldId}, obs ${observationId})`);
                }
            } catch (error) {
                console.error(`getFieldValueDetails: Error looking up taxon ID ${taxonApiId} (field ${fieldId}, obs ${observationId}):`, error);
                 // Fallback to just returning the ID if lookup fails, so it doesn't break entirely
                 return {
                    value: String(fieldValue.value), // Or String(taxonApiId)
                    displayValue: `Taxon ID: ${fieldValue.value}`, // Fallback display
                    timestamp: fieldValue.updated_at || fieldValue.created_at,
                    datatype: 'taxon'
                };
            }
        }
        
        // For non-taxon fields, or taxon fields where lookup failed/value wasn't an ID
        let valueToReturn = fieldValue.value;
        if (typeof valueToReturn === 'object' && valueToReturn !== null) {
            console.warn(`getFieldValueDetails: Field ${fieldId} (Obs ${observationId}) has a non-taxon object value: ${JSON.stringify(valueToReturn)}. Returning as stringified JSON.`);
            valueToReturn = JSON.stringify(valueToReturn); // Default stringification for unexpected objects
        }

        return {
            value: String(valueToReturn), // Ensure it's a string
            // displayValue is not set here for non-taxon, so validateBulkAction will use .value
            timestamp: fieldValue.updated_at || fieldValue.created_at,
            datatype: fieldValue.datatype || 'unknown' // Add datatype
        };
    } catch (error) {
        console.error(`getFieldValueDetails: Error getting field value details for obs ${observationId}, field ${fieldId}:`, error);
        // Only a successful read can establish that a field is empty.
        throw error;
    }
}


async function markObservationReviewed(observationId, markAsReviewed) {
    const jwt = await getJWT(); // Ensure the user is authenticated
    if (!jwt) {
        console.error('No JWT found');
        return { success: false, error: 'No JWT found' };
    }

    // Step 1: Check the current reviewed state
    const checkUrl = `${API_URL}/observations/${observationId}`;
    try {
        const response = await safeFetch(checkUrl, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${jwt}`,
                'Content-Type': 'application/json',
            },
        });

        if (!response.ok) {
            throw new Error(`Failed to check reviewed state. Status: ${response.status}`);
        }

        const data = await response.json();
        const observation = data.results[0]; // Assuming the observation is the first result
        const isCurrentlyReviewed = observation.reviewed;

        // Step 2: Determine if action is needed
        if (markAsReviewed === isCurrentlyReviewed) {
            debugLog(`Observation ${observationId} is already in the desired reviewed state (${markAsReviewed ? 'reviewed' : 'unreviewed'}). No action taken.`);
            return { success: true, originalState: isCurrentlyReviewed ? 'reviewed' : 'unreviewed' };
        }

        // Step 3: Perform the action
        const url = `${API_URL}/observations/${observationId}/review`;
        const method = markAsReviewed ? 'POST' : 'DELETE';
        const body = markAsReviewed ? JSON.stringify({ reviewed: "true" }) : null;

        const actionResponse = await safeFetch(url, {
            method,
            headers: {
                'Authorization': `Bearer ${jwt}`,
                'Content-Type': 'application/json',
            },
            body,
        });

        if (!actionResponse.ok) {
            throw new Error(`Failed to mark as ${markAsReviewed ? 'reviewed' : 'unreviewed'}. Status: ${actionResponse.status}`);
        }

        debugLog(`Successfully marked observation ${observationId} as ${markAsReviewed ? 'reviewed' : 'unreviewed'}`);
        return { success: true, originalState: isCurrentlyReviewed ? 'reviewed' : 'unreviewed' };
    } catch (error) {
        console.error(`Error marking observation ${observationId} as reviewed/unreviewed:`, error);
        throw error;
    }
}

async function toggleFollowObservation(observationId) {
    try {
        const response = await makeAPIRequest(`/subscriptions/Observation/${observationId}/subscribe`, {
            method: 'POST'
        });

        debugLog(`Successfully toggled follow state for observation ${observationId}`);
        return { success: true };
    } catch (error) {
        console.error(`Error toggling follow state for observation ${observationId}:`, error);
        return { success: false, error: safeErrorString(error) };
    }
}

// In shared_api.js
async function performProjectAction(observationId, projectId, remove = false) {
    const actionType = 'addToProject';
    const jwt = await getJWT(); // Get JWT here for direct fetch call

    if (!jwt && !remove) { // JWT is essential for POST
        console.error('No JWT available for adding to project.');
        return {
            success: false,
            message: 'Authentication token not found. Cannot add to project.',
            reason: 'auth_error',
            action: actionType, projectId
        };
    }

    try {
        // Initial observation fetch can still use makeAPIRequest
        const observationData = await makeAPIRequest(`/observations/${observationId}`);
        
        if (!observationData || !observationData.results || !observationData.results[0]) {
            return {
                success: false,
                message: 'Failed to fetch observation details',
                reason: 'fetch_error',
                action: actionType, projectId
            };
        }
        const observation = observationData.results[0];

        const isExplicitlyInProject = observation.project_observations.some(
            po => po.project.id === parseInt(projectId)
        );

        if (!remove) { // Adding to project
            if (isExplicitlyInProject) {
                return {
                    success: true,
                    message: 'Already in project',
                    reason: 'already_member',
                    noActionNeeded: true,
                    action: actionType, projectId
                };
            }
            try {
                // --- DIRECT FETCH FOR POST ---
                const projectAddUrl = `${API_URL}/project_observations`;
                const projectAddData = {
                    project_observation: {
                        observation_id: observationId,
                        project_id: projectId
                    }
                };
                debugLog(`Making DIRECT POST to: ${projectAddUrl} with body:`, JSON.stringify(projectAddData).substring(0,100) + "...");

                const response = await safeFetch(projectAddUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${jwt}`
                    },
                    body: JSON.stringify(projectAddData)
                });

                const responseText = await response.text();
                debugLog(`Direct POST response status: ${response.status} for ${projectAddUrl}`);

                if (!response.ok) {
                    const error = new Error(`HTTP error (direct POST)! status: ${response.status}, body: ${responseText}`);
                    error.status = response.status;
                    error.responseBody = responseText;
                    console.error("Direct POST Error Details:", { url: projectAddUrl, data: projectAddData, error });
                    throw error;
                }

                let responseDataJson = null;
                if (responseText) {
                    try {
                        responseDataJson = JSON.parse(responseText);
                    } catch (e) {
                        console.warn("Direct POST response was not JSON:", responseText);
                        // If not JSON but response was ok (e.g. 201 Created with no body), it might still be a success.
                        // However, iNat usually returns JSON for this.
                    }
                }
                // --- END DIRECT FETCH ---

                if (responseDataJson && responseDataJson.uuid) { // Check for uuid or other success indicators
                    return {
                        success: true,
                        message: 'Added to project successfully',
                        additionUUID: responseDataJson.uuid,
                        action: actionType, projectId
                    };
                } else if (response.ok && !responseDataJson && response.status >= 200 && response.status < 300) {
                    // Handle cases where API might return 201/200 OK with no body or non-JSON body for success
                    console.warn("Project add POST was successful but no JSON UUID returned. Assuming success based on status.", response.status);
                    return {
                        success: true,
                        message: 'Added to project (assumed success from status)',
                        action: actionType, projectId
                    };
                }
                 else {
                     // This case means response was .ok but didn't have expected success markers in JSON
                    const errorMessage = (responseDataJson && responseDataJson.error) ? responseDataJson.error : 
                                         (responseText ? `Unexpected response: ${responseText.substring(0,100)}` : 'Unknown error after POST');
                    return {
                        success: false,
                        message: `Failed to add to project: ${errorMessage}`,
                        reason: 'addition_failed_api_logic', // More specific reason
                        action: actionType, projectId
                    };
                }
            } catch (error) { // Catches network errors or errors thrown from !response.ok
                return { success: false, message: error.message || safeErrorString(error), reason: 'addition_failed_network_or_http', action: actionType, projectId };
            }
        } else { // Removing from project (can continue to use makeAPIRequest for DELETE)
            if (!isExplicitlyInProject) {
                const dynamicInclusionCheck = await makeAPIRequest(`/observations?project_id=${projectId}&id=${observationId}`);
                const isDynamicallyIncluded = dynamicInclusionCheck && dynamicInclusionCheck.total_results > 0;
                if (isDynamicallyIncluded) {
                    return {
                        success: false,
                        message: 'Cannot remove - observation is automatically included by project rules.',
                        reason: 'dynamic_inclusion',
                        requiresWarning: true,
                        action: actionType, projectId
                    };
                } else {
                    return {
                        success: true,
                        message: 'Not in project, no removal action needed.',
                        reason: 'not_in_project',
                        noActionNeeded: true,
                        action: actionType, projectId
                    };
                }
            }
            try {
                // makeAPIRequest for DELETE should be fine
                await makeAPIRequest(`/projects/${projectId}/remove?observation_id=${observationId}`, {
                    method: 'DELETE'
                });
                return { 
                    success: true, 
                    message: 'Observation removed successfully', 
                    explicitlyRemoved: true,
                    action: actionType, projectId
                };
            } catch (error) {
                if (error.message && error.message.includes("you don't have permission to remove")) {
                    return {
                        success: false,
                        message: 'Permission denied to remove from project.',
                        reason: 'permission_denied',
                        requiresWarning: true,
                        action: actionType, projectId
                    };
                }
                return { success: false, message: safeErrorString(error), reason: 'removal_failed', action: actionType, projectId };
            }
        }
    } catch (error) {
        console.error('Unexpected error in performProjectAction (outer try):', error);
        return { 
            success: false, 
            message: error.message || safeErrorString(error), 
            reason: 'unexpected_error_outer',
            action: actionType, projectId
        };
    }
}


function getCleanErrorMessage(error) {
    const errorString = safeErrorString(error);

    const match = errorString.match(/Didn't pass rule: (.+?)"/);
    if (match && match[1]) {
        return match[1];
    }

    return errorString.length > 150 ? errorString.substring(0, 147) + "..." : errorString;
}

// New function to summarize outcomes by action type
function summarizeBulkActionOutcomes(allActionResults, configuredActions) {
    debugLog('Summarizing bulk action outcomes. All results:', allActionResults, 'Configured actions:', configuredActions);
    const summaryByActionType = {};

    // Initialize summary structure based on the actions in the pressed button
    const keys = configuredActions.map((configAction, index) => {
        let key = configAction.type;
        // Differentiate if multiple actions of the same type exist (e.g., two different OFs)
        if (configAction.type === 'observationField') key += `-${configAction.fieldId}`;
        if (configAction.type === 'addToProject') key += `-${configAction.projectId}`;
        if (configAction.type === 'annotation') key += `-${configAction.annotationField}${configAction.disagree ? '-disagree' : ''}`;
        if (Object.hasOwn(summaryByActionType, key)) key += '#' + index;

        summaryByActionType[key] = {
            actionConfig: { ...configAction }, // Store the config for display
            success: [],
            failed: [],
            skipped: [], // For actions like project add/remove where 'noActionNeeded' is a distinct state
            warnings: [],  // For project-specific warnings
            downvoted: []  // Annotation ended up a downvote, not the configured value (#59)
        };
        return key;
    });

    // Group raw results by observationId first to process all actions for one obs
    const resultsByObservation = allActionResults.reduce((acc, result) => {
        acc[result.observationId] = acc[result.observationId] || [];
        acc[result.observationId].push(result);
        return acc;
    }, {});

    for (const observationId in resultsByObservation) {
        const obsActionResults = resultsByObservation[observationId];

        obsActionResults.forEach(result => {
            let actionKey = keys[result.actionIndex];
            if (!actionKey) {
                actionKey = result.action + "-unknown";
                if (!summaryByActionType[actionKey]) {
                     summaryByActionType[actionKey] = {
                        actionConfig: { type: result.action, name: "Unknown " + result.action },
                        success: [], failed: [], skipped: [], warnings: [], downvoted: []
                     };
                }
            }


            if (summaryByActionType[actionKey]) {
                const obsDetail = { observationId, message: result.message, reason: result.reason };
                if (result.reason === 'safe_mode_skip') {
                    summaryByActionType[actionKey].skipped.push(obsDetail);
                } else if (result.success) {
                    if (result.noActionNeeded) { // Typically for project actions
                        summaryByActionType[actionKey].skipped.push(obsDetail);
                    } else if (result.downvotedOnly) {
                        // The API call succeeded but the configured annotation was never
                        // added — a conflicting annotation existed and wasn't ours to
                        // replace, so this only registered a downvote (#59). Reported
                        // separately so it doesn't read as a clean success.
                        summaryByActionType[actionKey].downvoted.push({
                            ...obsDetail,
                            attributeId: result.disagreedAttributeId,
                            existingValueId: result.disagreedValueId,
                            intendedValueId: result.intendedValueId
                        });
                    } else {
                        summaryByActionType[actionKey].success.push(obsDetail);
                    }
                } else {
                    summaryByActionType[actionKey].failed.push(obsDetail);
                    if (result.requiresWarning) { // Typically for project actions
                        summaryByActionType[actionKey].warnings.push(obsDetail);
                    }
                }
            } else {
                console.warn(`Action key ${actionKey} not found in summary structure. Result:`, result);
            }
        });
    }
    debugLog("Generated summary by action type:", summaryByActionType);
    return summaryByActionType;
}

function createDetailedActionResultsModal(summaryByActionType, actionSetName, skippedSafeModeObsIds, overwrittenValues, generalErrorMessages, autoRefreshAfterBulk = false) {
    // The modal goes up as soon as the bulk action finishes, so this doubles as the
    // completion time — used to work out how much of the settle window (#64) is left
    // if the user hits "Close and Refresh" right away.
    const actionCompletedAt = Date.now();

    const modal = document.createElement('div');
    modal.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background-color: rgba(0, 0, 0, 0.5); display: flex;
        justify-content: center; align-items: center; z-index: 10000;
    `;

    const content = document.createElement('div');
    content.style.cssText = `
        background-color: white; padding: 20px; border-radius: 5px;
        max-width: 80%; max-height: 80%; overflow-y: auto; font-size: 14px;
    `;

    let contentHTML = `<h2 style="margin-top:0;">Results for: "${escapeHtml(actionSetName)}"</h2>`;

    const pluralize = (count, singular, plural = null) => {
        if (plural === null) plural = singular + 's';
        return count === 1 ? singular : plural;
    };

    if (skippedSafeModeObsIds && skippedSafeModeObsIds.length > 0) {
        const uniqueSkippedIds = [...new Set(skippedSafeModeObsIds)];
        contentHTML += `
            <div style="margin: 15px 0; padding: 10px; background: #fff8e1; border: 1px solid #ffecb3; border-radius: 4px;">
                <h4>Fields skipped by Safe Mode (<a href="${generateObservationURL(uniqueSkippedIds)}" target="_blank" style="color: #4caf50; text-decoration: underline;">${uniqueSkippedIds.length} ${pluralize(uniqueSkippedIds.length, "observation")}</a>)</h4>
                <p>Safe Mode skipped only observation fields with existing values on these observations. Other actions were still attempted.</p>
                ${uniqueSkippedIds.length <= 15 && uniqueSkippedIds.length > 0 ? `<ul>${uniqueSkippedIds.map(id => `<li><a href="${getINatSiteBase()}/observations/${encodeURIComponent(id)}" target="_blank">${escapeHtml(id)}</a></li>`).join('')}</ul>` : ''}
            </div>`;
    }
    
    if (Object.keys(overwrittenValues).length > 0) {
        const overwrittenCount = Object.keys(overwrittenValues).length;
        contentHTML += `
            <div style="margin: 15px 0; padding: 10px; background: #ffebee; border: 1px solid #ffcdd2; border-radius: 4px;">
                <h4>Values Overwritten (<a href="${generateObservationURL(Object.keys(overwrittenValues))}" target="_blank" style="color: #d32f2f; text-decoration: underline;">${overwrittenCount} ${pluralize(overwrittenCount, "observation")}</a>)</h4>
                <p>The following observation field values were overwritten (Overwrite Mode was ON):</p>
                <div style="max-height: 150px; overflow-y: auto;"><ul>`;
        for (const [obsId, fields] of Object.entries(overwrittenValues)) {
            contentHTML += `<li><a href="${getINatSiteBase()}/observations/${encodeURIComponent(obsId)}" target="_blank">${escapeHtml(obsId)}</a>:<ul>`;
            for (const [fieldName, change] of Object.entries(fields)) {
                contentHTML += `<li>"${escapeHtml(fieldName)}": from "${escapeHtml(change.oldValue)}" to "${escapeHtml(change.newValue)}"</li>`;
            }
            contentHTML += `</ul></li>`;
        }
        contentHTML += `</ul></div></div>`;
    }

    for (const actionKey in summaryByActionType) {
        const actionSummary = summaryByActionType[actionKey];
        const { actionConfig, success, failed, skipped, warnings } = actionSummary;
        const downvoted = actionSummary.downvoted || [];

        let actionDisplayName = actionConfig.type;
        if (actionConfig.type === 'observationField') {
            actionDisplayName = `Set Field: "${actionConfig.fieldName || actionConfig.fieldId}" to "${actionConfig.displayValue || actionConfig.fieldValue}"`;
        } else if (actionConfig.type === 'addToProject') {
            actionDisplayName = `${actionConfig.remove ? 'Remove from' : 'Add to'} Project: "${actionConfig.projectName || actionConfig.projectId}"`;
        } else if (actionConfig.type === 'annotation') {
            const fieldName = getAnnotationFieldName(actionConfig.annotationField);
            const valueName = getAnnotationValueName(actionConfig.annotationField, actionConfig.annotationValue);
            actionDisplayName = actionConfig.disagree
                ? `Downvote Annotation: ${fieldName} = ${valueName}`
                : `Annotation: ${fieldName} = ${valueName}`;
        } else if (actionConfig.type === 'addTaxonId') {
            actionDisplayName = `Add ID: ${actionConfig.taxonName}`;
        } else if (actionConfig.type === 'agreeId') {
            actionDisplayName = actionConfig.agreeTarget === 'displayed'
                ? `Agree with Displayed ID`
                : `Agree with Community ID`;
        } else if (actionConfig.type === 'addComment') {
            actionDisplayName = `Add Comment: "${actionConfig.commentBody.substring(0,30)}..."`;
        } else if (actionConfig.type === 'qualityMetric') {
            actionDisplayName = `Quality Metric: ${getQualityMetricName(actionConfig.metric)} = ${actionConfig.vote}`;
        } else if (actionConfig.type === 'withdrawId') {
            actionDisplayName = `Withdraw Identification`;
        } else if (actionConfig.type === 'follow') {
            actionDisplayName = actionConfig.follow === 'follow' ? `Follow Observation` : `Unfollow Observation`;
        } else if (actionConfig.type === 'reviewed') {
            actionDisplayName = actionConfig.reviewed === 'mark' ? `Mark as Reviewed` : `Mark as Unreviewed`;
        } else if (actionConfig.type === 'copyObservationField') {
            actionDisplayName = `Copy Field: "${actionConfig.sourceFieldName}" to "${actionConfig.targetFieldName}"`;
        } else if (actionConfig.type === 'addToList') {
             actionDisplayName = `${actionConfig.remove ? 'Remove from' : 'Add to'} List ID: "${actionConfig.listId}"`;
        } else if (actionConfig.type === 'addTag') {
            actionDisplayName = `Add Tag: "${actionConfig.tagText}"`;
        }

        contentHTML += `<div style="margin-bottom: 20px; padding: 10px; border: 1px solid #eee; border-radius: 4px;">`;
        contentHTML += `<h4 style="margin-top:0; margin-bottom: 10px; color: #333;">Action: ${escapeHtml(actionDisplayName)}</h4>`;

        if (success.length > 0) {
            const uniqueSuccessIds = [...new Set(success.map(s => s.observationId))];
            contentHTML += `<p style="color: green;">Succeeded for <a href="${generateObservationURL(uniqueSuccessIds)}" target="_blank" style="color: green; text-decoration: underline;">${uniqueSuccessIds.length} ${pluralize(uniqueSuccessIds.length, "observation")}</a>.</p>`;
        }

        if (failed.length > 0) {
            const actualFailures = failed.filter(f => f.reason !== 'safe_mode_skip');
            if (actualFailures.length > 0) {
                const uniqueFailedIds = [...new Set(actualFailures.map(f => f.observationId))];
                contentHTML += `<p style="color: red;">Failed for <a href="${generateObservationURL(uniqueFailedIds)}" target="_blank" style="color: red; text-decoration: underline;">${uniqueFailedIds.length} ${pluralize(uniqueFailedIds.length, "observation")}</a>:</p>`;
                contentHTML += `<div style="max-height: 150px; overflow-y: auto;"><ul>`;
                actualFailures.forEach(f => {
                    contentHTML += `<li><a href="${getINatSiteBase()}/observations/${encodeURIComponent(f.observationId)}" target="_blank">${escapeHtml(f.observationId)}</a>: ${escapeHtml(getCleanErrorMessage(f.message || f.error))} ${f.reason && f.reason !== 'safe_mode_skip' ? `(${escapeHtml(f.reason)})` : ''}</li>`;
                });
                contentHTML += `</ul></div>`;
            }
        }
        
        if (skipped.length > 0) { 
            const uniqueSkippedIds = [...new Set(skipped.map(s => s.observationId))];
             contentHTML += `<p style="color: orange;">Skipped for <a href="${generateObservationURL(uniqueSkippedIds)}" target="_blank" style="color: orange; text-decoration: underline;">${uniqueSkippedIds.length} ${pluralize(uniqueSkippedIds.length, "observation")}</a> (e.g., no action needed):</p>`;
             if (uniqueSkippedIds.length <= 10 && uniqueSkippedIds.length > 0) { 
                contentHTML += `<div style="max-height: 100px; overflow-y: auto;"><ul>`;
                const displayedSkippedReasons = new Map();
                skipped.forEach(s => {
                    if (!displayedSkippedReasons.has(s.observationId)) {
                        contentHTML += `<li><a href="${getINatSiteBase()}/observations/${encodeURIComponent(s.observationId)}" target="_blank">${escapeHtml(s.observationId)}</a>: ${escapeHtml(s.message || 'No specific message')} ${s.reason ? `(${escapeHtml(s.reason)})` : ''}</li>`;
                        displayedSkippedReasons.set(s.observationId, true);
                    }
                });
                contentHTML += `</ul></div>`;
             }
        }

        // Annotation disagreements (#59): the call succeeded but only as a downvote of a
        // conflicting annotation, so the configured value was never applied. Listed in
        // full (not capped at 10 like skipped/warnings) because each one is something
        // the user may want to go act on individually.
        if (downvoted.length > 0) {
            const uniqueDownvotedIds = [...new Set(downvoted.map(d => d.observationId))];
            contentHTML += `
                <div style="margin: 10px 0; padding: 10px; background: #fff8e1; border: 1px solid #ffe082; border-radius: 4px;">
                    <p style="margin-top:0; color: #a06a00;"><strong>Recorded as a downvote only</strong> for
                       <a href="${generateObservationURL(uniqueDownvotedIds)}" target="_blank" style="color: #a06a00; text-decoration: underline;">${uniqueDownvotedIds.length} ${pluralize(uniqueDownvotedIds.length, "observation")}</a>.
                       A conflicting annotation was already present and wasn't yours to replace, so the annotation you
                       configured was <em>not</em> added.</p>
                    <div style="max-height: 150px; overflow-y: auto;"><ul>`;
            downvoted.forEach(d => {
                const nameOr = (valueId) => {
                    const n = getAnnotationValueName(d.attributeId, valueId);
                    return n === 'Unknown' ? `value ${valueId}` : n;
                };
                const attrName = getAnnotationFieldName(d.attributeId);
                contentHTML += `<li><a href="${getINatSiteBase()}/observations/${encodeURIComponent(d.observationId)}" target="_blank">${escapeHtml(d.observationId)}</a>: ${escapeHtml(attrName)} — wanted "${escapeHtml(nameOr(d.intendedValueId))}", downvoted existing "${escapeHtml(nameOr(d.existingValueId))}"</li>`;
            });
            contentHTML += `</ul></div></div>`;
        }

        if (warnings.length > 0) {
            const uniqueWarningIds = [...new Set(warnings.map(w => w.observationId))];
            contentHTML += `<p style="color: #c65102;">Warnings for <a href="${generateObservationURL(uniqueWarningIds)}" target="_blank" style="color: #c65102; text-decoration: underline;">${uniqueWarningIds.length} ${pluralize(uniqueWarningIds.length, "observation")}</a>:</p>`;
             if (uniqueWarningIds.length <= 10 && uniqueWarningIds.length > 0) { 
                contentHTML += `<div style="max-height: 100px; overflow-y: auto;"><ul>`;
                const displayedWarningReasons = new Map();
                warnings.forEach(w => {
                     if (!displayedWarningReasons.has(w.observationId)) {
                        contentHTML += `<li><a href="${getINatSiteBase()}/observations/${encodeURIComponent(w.observationId)}" target="_blank">${escapeHtml(w.observationId)}</a>: ${escapeHtml(w.message || 'No specific message')} ${w.reason ? `(${escapeHtml(w.reason)})` : ''}</li>`;
                        displayedWarningReasons.set(w.observationId, true);
                     }
                });
                contentHTML += `</ul></div>`;
             }
        }
        
        if (success.length === 0 && failed.filter(f => f.reason !== 'safe_mode_skip').length === 0 && skipped.length === 0 && warnings.length === 0 && downvoted.length === 0) {
            contentHTML += `<p><em>No observations were processed or had issues for this specific action (they may have been skipped by Safe Mode overall).</em></p>`;
        }

        contentHTML += `</div>`; 
    }
    
    if (generalErrorMessages && generalErrorMessages.length > 0) {
        contentHTML += `
            <div style="margin: 15px 0; padding: 10px; background: #fff1f0; border: 1px solid #ffcccb; border-radius: 4px;">
                <h4>Overall Errors Encountered:</h4>
                <ul>${generalErrorMessages.map(err => `<li>${escapeHtml(err)}</li>`).join('')}</ul>
            </div>`;
    }

    // Add buttons based on auto-refresh setting
    if (autoRefreshAfterBulk) {
        // Auto-refresh is ON - show only Close button (refresh happens automatically via timer)
        contentHTML += `<button id="detailed-results-close-button" class="modal-button" style="margin-top:15px;">Close</button>`;
    } else {
        // Auto-refresh is OFF - show both Close and Close & Refresh buttons
        contentHTML += `
            <div style="display: flex; gap: 10px; margin-top: 15px; justify-content: flex-end;">
                <button id="detailed-results-close-button" class="modal-button">Close</button>
                <button id="detailed-results-close-refresh-button" class="modal-button" style="background-color: #4caf50; color: white;" title="iNaturalist takes a few seconds to index your changes. This waits for that, then reloads — so the page you get back actually shows what you just did. Use Close and refresh yourself if you'd rather not wait.">Refresh When Updated</button>
            </div>`;
    }

    content.innerHTML = contentHTML;
    modal.appendChild(content);
    document.body.appendChild(modal);

    const closeButton = content.querySelector('#detailed-results-close-button');
    const closeRefreshButton = content.querySelector('#detailed-results-close-refresh-button');

    // --- NEW: Keydown event listener for Enter/Escape ---
    const handleModalKeyPress = (event) => {
        if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            closeButton.click(); // Simulate a click on the close button
        }
    };
    document.addEventListener('keydown', handleModalKeyPress);
    // --- END NEW ---

    if (closeButton) {
        closeButton.addEventListener('click', function() {
            document.removeEventListener('keydown', handleModalKeyPress);
            if (modal.parentNode) {
                modal.parentNode.removeChild(modal);
            }
        });
    }

    if (closeRefreshButton) {
        closeRefreshButton.addEventListener('click', function() {
            document.removeEventListener('keydown', handleModalKeyPress);

            const reloadNow = () => {
                if (modal.parentNode) {
                    modal.parentNode.removeChild(modal);
                }
                window.location.reload();
            };

            // Someone who sat reading the results has already waited out the lag, so
            // there is nothing left to wait for and re-polling would be a delay with
            // nothing behind it.
            if (Date.now() - actionCompletedAt >= REFRESH_POLL_MAX_MS) {
                reloadNow();
                return;
            }

            // Keep the modal up while waiting, otherwise the gap between the click and
            // the reload is indistinguishable from the button doing nothing — which is
            // the exact complaint that started #64.
            closeRefreshButton.disabled = true;
            if (closeButton) closeButton.disabled = true;
            closeRefreshButton.textContent = 'Waiting for iNaturalist…';

            waitForGridToSettle(affectedObservationIds(summaryByActionType), ({ stillMatching }) => {
                // Name what is actually happening — we are waiting on iNat, not
                // refreshing yet — and show the remaining count so the wait reads as
                // progress rather than a hang.
                closeRefreshButton.textContent = `Waiting for iNaturalist… (${stillMatching} left)`;
            }).then((outcome) => {
                debugLog(`grid settle before reload: ${outcome.reason} after ${outcome.ms}ms`);
                closeRefreshButton.textContent = 'Refreshing…';
                reloadNow();
            });
        });
    }

    return modal;
}

function getAnnotationValueName(fieldId, valueId) {
    for (let [key, value] of Object.entries(controlledTerms)) {
        if (value.id === parseInt(fieldId)) {
            for (let [valueName, valueIdInner] of Object.entries(value.values)) {
                if (valueIdInner === parseInt(valueId)) {
                    return valueName;
                }
            }
        }
    }
    return 'Unknown';
}

function getAnnotationFieldName(fieldId) {
    for (let [key, value] of Object.entries(controlledTerms)) {
        if (value.id === parseInt(fieldId)) {
            return key;
        }
    }
    return 'Unknown';
}
