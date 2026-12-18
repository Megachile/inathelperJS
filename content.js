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

// Remember which iNaturalist Network node this page is on so extension pages
// (options / URLgen) can build user-facing links against the user's own node
// instead of always defaulting to global iNaturalist.
try { browserAPI.storage.local.set({ lastINatSite: window.location.origin }); } catch (e) {}

function setButtonHeightProperty(property, value) {
    if (Number.isFinite(value) && value > 0) {
        document.documentElement.style.setProperty(property, value + 'px');
    } else {
        document.documentElement.style.removeProperty(property);
    }
}

browserAPI.storage.local.get(['highlightColor', 'buttonMinWidth', 'buttonMinHeight', 'buttonMaxHeight', 'verticalButtonLayout', 'buttonContainerMaxWidth'], function(data) {
    const color = data.highlightColor || '#FF6600';
    document.documentElement.style.setProperty('--highlight-color', color);

    const minWidth = data.buttonMinWidth || 100;
    const maxWidth = data.buttonContainerMaxWidth || 600;
    const isVertical = data.verticalButtonLayout || false;

    document.documentElement.style.setProperty('--button-min-width', minWidth + 'px');
    setButtonHeightProperty('--button-min-height', data.buttonMinHeight);
    setButtonHeightProperty('--button-max-height', data.buttonMaxHeight);
    document.documentElement.style.setProperty('--button-container-max-width', maxWidth + 'px');
    buttonContainer.classList.toggle('vertical-layout', isVertical);
});

browserAPI.storage.onChanged.addListener(function(changes, area) {
    if (area !== 'local') return;
    if (changes.highlightColor) {
        document.documentElement.style.setProperty('--highlight-color', changes.highlightColor.newValue);
    }
    if (changes.buttonMinWidth) {
        document.documentElement.style.setProperty('--button-min-width', (changes.buttonMinWidth.newValue ?? 100) + 'px');
    }
    if (changes.buttonMinHeight || changes.buttonMaxHeight) {
        if (changes.buttonMinHeight) setButtonHeightProperty('--button-min-height', changes.buttonMinHeight.newValue);
        if (changes.buttonMaxHeight) setButtonHeightProperty('--button-max-height', changes.buttonMaxHeight.newValue);
    }
    if (changes.buttonContainerMaxWidth) {
        document.documentElement.style.setProperty('--button-container-max-width', (changes.buttonContainerMaxWidth.newValue ?? 600) + 'px');
    }
    if (changes.verticalButtonLayout) {
        buttonContainer.classList.toggle('vertical-layout', !!changes.verticalButtonLayout.newValue);
    }
    if (changes.buttonFreeSize) {
        freeButtonSize = changes.buttonFreeSize.newValue;
        applyFreeButtonSize();
    }
});
let buttonPosition = 'bottom-right'; // Default position
let idDisplay;
let refreshEnabled = true;
let isButtonsVisible = true;
let panelHiddenByDefault = false;
let customShortcuts = [];
let lastKnownUpdate = 0;
let shortcutListVisible = false;
let currentObservationId = null;
let checkInterval = null;
let observationTabsContainer = null;
let hasMoved = false;
let bulkActionModeEnabled = false;
let selectedObservations = new Set();
let currentUserId = null;
let configurationSets = [];
let currentSetName = '';
let currentSet = null;
let currentAvailableActions = [];
let refreshOpenBulkPicker = null;
let onMouseDown;
let onMouseMove;
let onMouseUp;
let lastClickedObservationElementForShiftSelect = null;

const pendingOperations = new Map();


async function getCurrentUserId(trace) {
    if (currentUserId) return currentUserId;
    
    try {
        const response = await makeAPIRequest('/users/me', {}, trace?.request('User lookup'));
        currentUserId = response.results[0].id;
        return currentUserId;
    } catch (error) {
        console.error('Error fetching current user ID:', error);
        return null;
    }
}

// debugMode / debugLog / enable/disableDebugMode are defined in shared_api.js
// (loaded before content.js per the manifest) so all four load contexts share
// one flag and helper.

const qualityMetrics = [
    { value: 'needs_id', label: 'Can the Community Taxon still be confirmed or improved?' },
    { value: 'date', label: 'Date is accurate' },
    { value: 'location', label: 'Location is accurate' },
    { value: 'wild', label: 'Organism is wild' },
    { value: 'evidence', label: 'Evidence of organism' },
    { value: 'recent', label: 'Recent evidence of an organism' },
    { value: 'subject', label: 'Evidence related to a single subject' }
];

function toggleShortcutList() {
    if (shortcutListVisible) {
        document.getElementById('shortcut-list-container').remove();
        shortcutListVisible = false;
    } else {
        createShortcutList();
        shortcutListVisible = true;
    }
}

 
  const debouncedStartObservationCheck = debounce(startObservationCheck, 100);
  const debouncedStopAndClear = debounce(() => {
    stopObservationCheck();
    if (!window.location.pathname.match(/^\/observations\/\d+/)) {
    clearObservationId();
    }
    if (idDisplay) {
      idDisplay.style.display = 'none';
    }
  }, 100);
  
const observer = new MutationObserver((mutations) => {
    const modal = document.querySelector('.ObservationModal.FullScreenModal');
    if (selectingButtons && selectionTarget !== actionTarget()) resetButtonSelection();
    applyBulkUiVisibility(!!modal);

    if (modal) {
        debouncedStartObservationCheck();
    } else {
        debouncedStopAndClear();
    }
});


function createShortcutList() {
    debugLog('Creating shortcut list');
    const container = document.createElement('div');
    container.id = 'shortcut-list-container';
    container.style.cssText = `
        position: fixed;
        top: 50%;
        left: 20px;
        transform: translateY(-50%);
        background-color: white;
        border: 1px solid #ccc;
        padding: 20px;
        z-index: 10001;
        max-height: 90vh;
        width: 300px;
        overflow-y: auto;
        box-shadow: 0 0 10px rgba(0,0,0,0.1);
        font-size: 16px;
        line-height: 1.5;
    `;

    const title = document.createElement('h2');
    title.textContent = 'Keyboard Shortcuts';
    title.style.fontSize = '20px';
    title.style.marginBottom = '15px';
    container.appendChild(title);

    const list = document.createElement('ul');
    list.style.paddingLeft = '20px';
    list.innerHTML = `
        <li>Shift + B: Toggle button visibility</li>
        <li>Shift + V: Toggle bulk action box</li>
        <li>Alt + N: Cycle button position (resets free move/resize)</li>
        <li>Drag the ☰ handle to move buttons freely; drag the corner grip to resize</li>
        <li>Tap the ⚙ gear to sort, edit the layout, or switch sets. With a mouse, hover over the buttons to show the gear.</li>
        <li>Ctrl + Shift + R: Toggle refresh</li>
        <li>Alt + H: Toggle this shortcut list</li>
        <li>Alt + S: Cycle through button sets</li>
        <li>Alt + M: Toggle bulk action mode</li>
        <li>Ctrl + A: Select all observations (in bulk mode)</li>
        <li>Ctrl + Shift + A: Clear all selections (in bulk mode)</li>
        <li>Ctrl + Click: Open identify modal for observation (in bulk mode)</li>
    `;

    // Add custom shortcuts
    browserAPI.storage.local.get('customButtons', function(data) {
        const customButtons = data.customButtons || [];
        customButtons.forEach(button => {
            if (button.shortcut && button.shortcut.key) {
                const li = document.createElement('li');
                li.textContent = `${formatShortcut(button.shortcut)}: ${button.name}`;
                list.appendChild(li);
            }
        });
        container.appendChild(list);
        document.body.appendChild(container);
        debugLog('Shortcut list created and appended to body');
    });
}

// Hiding the bulk UI (#61, requested by @bradbarnd). This used to hide only the
// enable button and the bulk panel, leaving the CSV loader — and now the drag
// grip — still on the page, and it reset on every reload. It now hides the whole
// wrapper and persists, so users who never touch bulk mode can turn it off for
// good via Shift+V or the options-page checkbox.
let bulkActionManuallyHidden = false;

function applyBulkUiVisibility(modalOpen = !!document.querySelector('.ObservationModal.FullScreenModal')) {
    const wrapper = document.getElementById('bulk-ui-wrapper');
    if (wrapper) wrapper.style.display = (bulkActionManuallyHidden || modalOpen) ? 'none' : '';
}

function setBulkUiHidden(hidden, persist = true) {
    bulkActionManuallyHidden = !!hidden;
    applyBulkUiVisibility();
    if (persist) browserAPI.storage.local.set({ bulkUiHidden: bulkActionManuallyHidden });
}

function toggleBulkActionVisibility() {
    setBulkUiHidden(!bulkActionManuallyHidden);
}

browserAPI.storage.local.get('bulkUiHidden', function(data) {
    if (data.bulkUiHidden) {
        bulkActionManuallyHidden = true;
        applyBulkUiVisibility();
    }
});

// On macOS, holding Option (Alt) turns the keystroke into a special character,
// so event.key for Option+N is the dead-key "˜"/"Dead" rather than "n". That made
// every Alt-based shortcut (rotate buttons, etc.) unreachable on Mac (issue #49).
// event.code reports the physical key (e.g. "KeyN", "Digit1") regardless of Option,
// so fall back to it whenever Alt is held to recover the intended letter/digit.
function getShortcutKey(event) {
    if (event.altKey && event.code) {
        const letter = event.code.match(/^Key([A-Z])$/);
        if (letter) return letter[1].toLowerCase();
        const digit = event.code.match(/^Digit([0-9])$/);
        if (digit) return digit[1];
    }
    return (event.key || '').toLowerCase();
}

// In content.js
function handleAllShortcuts(event) {
    if (applyingSelection || document.querySelector('dialog[open]')) return;
    const shortcutKey = getShortcutKey(event);
    const activeElement = document.activeElement;
    const isTyping = activeElement.matches('input, textarea, select') || activeElement.isContentEditable;

    // Alt+M for bulk action mode toggle is always available
    if (event.altKey && !event.ctrlKey && !event.shiftKey && shortcutKey === 'm' && document.getElementById('bulk-action-container')) {
        event.preventDefault();
        if (bulkActionModeEnabled) {
            disableBulkActionMode();
        } else {
            enableBulkActionMode();
        }
        return;
    }
    
    // --- NEW: Check if Action Selection Modal is Open for specific shortcuts ---
    const actionSelectModal = document.querySelector('#bulk-action-select'); // Check if the dropdown itself exists
    const isActionSelectModalOpen = actionSelectModal && actionSelectModal.closest('div[style*="z-index: 20001"]'); // A bit fragile, relies on z-index of modal

    if (isActionSelectModalOpen) {
        if (activeElement.id === 'bulk-set-select' || actionSelectModal.disabled) return;
        // If modal is open, prioritize shortcuts for it
        if (!isTyping) { // Allow typing in modal if any input fields were ever added
            // Check for custom action shortcuts to SELECT an item in the dropdown
            for (const buttonConfig of currentAvailableActions) { // Iterate over actions available in the modal
                if (buttonConfig.shortcut &&
                    shortcutKey === buttonConfig.shortcut.key.toLowerCase() &&
                    event.ctrlKey === !!buttonConfig.shortcut.ctrlKey &&
                    event.shiftKey === !!buttonConfig.shortcut.shiftKey &&
                    event.altKey === !!buttonConfig.shortcut.altKey) {
                    
                    event.preventDefault();
                    actionSelectModal.value = buttonConfig.id;
                    // Manually trigger the change event to update description and enable Apply button
                    actionSelectModal.dispatchEvent(new Event('change'));
                    debugLog(`Shortcut selected action: ${buttonConfig.name}`);
                    return; // Shortcut handled
                }
            }
            // Enter key to "Apply Action" when an action is selected in the modal (will be added in createActionModal)
            // Escape key to "Cancel" modal (will be added in createActionModal)
        }
    } else if (isTyping && !isActionSelectModalOpen) { // If typing outside the action select modal, do nothing further
        return;
    }
    // --- END NEW ---
    

    // Process standard non-modal shortcuts if not typing or modal not handled above
    if (!isTyping || !isActionSelectModalOpen) { // Ensure these don't fire if modal handled it or typing in general
        if (event.shiftKey && !event.altKey && !event.ctrlKey && shortcutKey === 'b') {
            toggleButtonVisibility();
            return;
        }
        if (event.altKey && !event.shiftKey && !event.ctrlKey && shortcutKey === 'n') {
            cycleButtonPosition();
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && shortcutKey === 'r') {
            event.preventDefault();
            toggleRefresh();
            return;
        }
        if (event.altKey && !event.shiftKey && !event.ctrlKey && shortcutKey === 'h') {
            event.preventDefault();
            toggleShortcutList();
            return;
        }
        if (event.shiftKey && !event.altKey && !event.ctrlKey && shortcutKey === 'v') {
            event.preventDefault();
            toggleBulkActionVisibility();
            return;
        }
        if (event.altKey && !event.shiftKey && !event.ctrlKey && shortcutKey === 's') { // Cycle sets
             event.preventDefault();
             cycleConfigurationSet();
             return;
        }
        if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && shortcutKey === 'a') {
            if (bulkActionModeEnabled) {
                event.preventDefault();
                selectAllObservations();
                return;
            }
        }
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && shortcutKey === 'a') {
            if (bulkActionModeEnabled) {
                event.preventDefault();
                clearSelection();
                return;
            }
        }

        // Process custom shortcuts for individual observation actions (when bulk mode is NOT enabled)
        // OR Process custom shortcuts for BULK EXECUTION (when bulk mode IS enabled but action modal is NOT open)
        if (!isActionSelectModalOpen && currentSet && currentSet.buttons) {
            const useBulkShortcuts = bulkActionModeEnabled && !selectingButtons && !document.querySelector('.ObservationModal.FullScreenModal');
            const actionsToConsider = useBulkShortcuts ? currentAvailableActions : customShortcuts;

            for (const item of actionsToConsider) {
                const shortcut = useBulkShortcuts ? item.shortcut : item; // Structure differs slightly
                const buttonToClick = useBulkShortcuts ? null : item.button; // Button element for single mode

                if (shortcut && shortcut.key &&
                    shortcutKey === shortcut.key.toLowerCase() &&
                    event.ctrlKey === !!shortcut.ctrlKey &&
                    event.shiftKey === !!shortcut.shiftKey &&
                    event.altKey === !!shortcut.altKey) {
                    
                    event.preventDefault();
                    if (useBulkShortcuts) {
                        // Open the modal with this action pre-selected
                        if (item.id && document.getElementById('bulk-action-container')?.style.display === 'block') {
                            applyBulkActionFromShortcut(item);
                        }
                    } else if (buttonToClick?.isConnected) {
                        buttonToClick.click(); // Click the single observation button
                    }
                    return; // Shortcut handled
                }
            }
        }
    }
}

document.addEventListener('keydown', handleAllShortcuts);

const positions = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
let currentPositionIndex = 0;

// The bulk UI's corner is tracked independently of the main cluster's (#61) and
// is set by dragging the wrapper's grip, not by Alt+N.
let bulkPosition = 'bottom-left';

function setActionPanelHidden(hidden) {
    if (hidden && isButtonsVisible) resetButtonSelection();
    isButtonsVisible = !hidden;
    buttonDiv.style.display = hidden ? 'none' : '';
}

// Shift+B only changes this tab. The saved default applies to every action panel.
function setPanelHiddenByDefault(enabled) {
    panelHiddenByDefault = enabled;
    setActionPanelHidden(enabled);
    const toggle = document.getElementById('inathelper-bulk-only');
    if (toggle) renderBulkOnlyToggle(toggle);
}

function toggleButtonVisibility() {
    setActionPanelHidden(isButtonsVisible);
}

function renderBulkOnlyToggle(toggle) {
    toggle.setAttribute('aria-pressed', String(panelHiddenByDefault));
    toggle.textContent = panelHiddenByDefault ? 'Bulk only: on' : 'Bulk only: off';
}

function applyDynamicSizing(enabled) {
    buttonDiv.classList.toggle('inathelper-dynamic', enabled);
    document.getElementById('bulk-ui-wrapper')?.classList.toggle('inathelper-dynamic', enabled);
    const checkbox = document.getElementById('inathelper-dynamic-sizing');
    if (checkbox) checkbox.checked = enabled;
}

function cycleButtonPosition() {
    // Alt+N doubles as the "snap back to a corner" reset for free drag/resize.
    if (typeof resetFreeButtonLayout === 'function') resetFreeButtonLayout();
    currentPositionIndex = (currentPositionIndex + 1) % positions.length;
    buttonPosition = positions[currentPositionIndex];

    // `positions` is already in clockwise order, so advancing the bulk UI by the
    // same single step rotates both clusters together and preserves whatever
    // relative arrangement the user has dragged them into (#61).
    const bulkIndex = positions.indexOf(bulkPosition);
    bulkPosition = positions[((bulkIndex === -1 ? 0 : bulkIndex) + 1) % positions.length];

    updatePositions();
    updateBulkButtonPosition();
    browserAPI.storage.local.set({ buttonPosition: buttonPosition, bulkPosition: bulkPosition });
}

browserAPI.storage.local.get('bulkPosition', function(data) {
    if (data.bulkPosition && positions.includes(data.bulkPosition)) {
        bulkPosition = data.bulkPosition;
        updateBulkButtonPosition();
    }
});

browserAPI.storage.local.get('buttonPosition', function(data) {
    if (data.buttonPosition) {
        buttonPosition = data.buttonPosition;
        currentPositionIndex = positions.indexOf(buttonPosition);
        updatePositions();
    }
});

function updatePositions() {
    debugLog('Update Positions called');
    const buttonDiv = document.getElementById('custom-extension-container').parentElement;
    const sortButtonContainer = document.getElementById('sort-buttons-container');
    if (!buttonDiv || !sortButtonContainer) {
        setTimeout(updatePositions, 1); // Retry after a short delay
        return;
    }
    buttonDiv.style.top = buttonDiv.style.left = buttonDiv.style.bottom = buttonDiv.style.right = 'auto';
    sortButtonContainer.style.top = sortButtonContainer.style.left = sortButtonContainer.style.bottom = sortButtonContainer.style.right = 'auto';
    
    if (idDisplay) {
        idDisplay.style.top = idDisplay.style.left = idDisplay.style.bottom = idDisplay.style.right = 'auto';
    }
    
    switch (buttonPosition) {
        case 'top-left':
            buttonDiv.style.top = '10px';
            buttonDiv.style.left = '10px';
            sortButtonContainer.style.top = '100%';
            sortButtonContainer.style.left = '0';
            if (idDisplay) {
                idDisplay.style.top = '10px';
                idDisplay.style.right = '10px';
            }
            break;
        case 'top-right':
            buttonDiv.style.top = '10px';
            buttonDiv.style.right = '10px';
            sortButtonContainer.style.top = '100%';
            sortButtonContainer.style.right = '0';
            if (idDisplay) {
                idDisplay.style.top = '10px';
                idDisplay.style.left = '10px';
            }
            break;
        case 'bottom-left':
            buttonDiv.style.bottom = '10px';
            buttonDiv.style.left = '10px';
            sortButtonContainer.style.bottom = '100%';
            sortButtonContainer.style.left = '0';
            if (idDisplay) {
                idDisplay.style.bottom = '10px';
                idDisplay.style.right = '10px';
            }
            break;
        case 'bottom-right':
            buttonDiv.style.bottom = '10px';
            buttonDiv.style.right = '10px';
            sortButtonContainer.style.bottom = '100%';
            sortButtonContainer.style.right = '0';
            if (idDisplay) {
                idDisplay.style.bottom = '10px';
                idDisplay.style.left = '10px';
            }
            break;
    }
    // A saved free position overrides the corner preset (e.g. after a re-render),
    // including re-snapping the sort/edit/set controls to the nearest side/edge.
    if (typeof freeButtonPosition !== 'undefined' && freeButtonPosition) {
        applyFreeButtonPosition();
    }
}

let lastLoggedState = {
    url: null,
    observationId: null,
    modalFound: null,
    gridFound: null
};

function extractObservationId() {
    const currentUrl = window.location.href;
    const currentState = {
        url: currentUrl,
        observationId: null,
        modalFound: false,
        gridFound: false
    };

    // Check if we're on an individual observation page
    if (window.location.pathname.match(/^\/observations\/\d+$/)) {
        const id = window.location.pathname.split('/').pop();
        if (id && /^\d+$/.test(id)) {
            currentState.observationId = id;
        }
    }

    const modal = document.querySelector('.ObservationModal.FullScreenModal');
    currentState.modalFound = !!modal;

    if (modal) currentState.observationId = modalObservationId(modal) || null;

    const grid = document.querySelector("#Identify > div > div.mainrow.false.row > div.main-col > div.ObservationsGrid.flowed.false.row");
    currentState.gridFound = !!grid;

    // Only log if there's a change or unexpected state
    if (JSON.stringify(currentState) !== JSON.stringify(lastLoggedState)) {
        debugLog('extractObservationId: State changed', {
            url: currentState.url,
            observationId: currentState.observationId,
            modalFound: currentState.modalFound,
            gridFound: currentState.gridFound
        });

        if (!currentState.observationId) {
            debugLog('extractObservationId: No valid observation ID found');
        }

        if (!currentState.modalFound && !currentState.gridFound) {
            debugLog('extractObservationId: Neither modal nor grid found');
        }

        lastLoggedState = currentState;
    }

    if (currentState.observationId !== currentObservationId) {
        debugLog('extractObservationId: New Observation ID:', currentState.observationId);
        currentObservationId = currentState.observationId;
        createOrUpdateIdDisplay(currentState.observationId || 'Unknown');
    }
}


function setupObservationTabsObserver() {
    debugLog('Setting up observation tabs observer');
    observationTabsContainer = document.querySelector('.ObservationsPane');
    if (!observationTabsContainer) {
        debugLog('Observation tabs container not found, retrying in 1 second...');
        setTimeout(setupObservationTabsObserver, 1000);
        return;
    }

    debugLog('Observation tabs container found');
    const observer = new MutationObserver((mutations) => {
        for (let mutation of mutations) {
            if (mutation.type === 'attributes' && mutation.attributeName === 'data-id') {
                const newId = observationTabsContainer.getAttribute('data-id');
                debugLog('New data-id detected:', newId);
                if (newId && newId !== currentObservationId) {
                    currentObservationId = newId;
                    debugLog('Current Observation ID (from tab change):', currentObservationId);
                    createOrUpdateIdDisplay(currentObservationId);
                }
                break;
            }
        }
    });

    observer.observe(observationTabsContainer, { attributes: true, attributeFilter: ['data-id'] });
    debugLog('Observer set up successfully');
}


function startObservationCheck() {
    if (checkInterval) clearInterval(checkInterval);
    checkInterval = setInterval(extractObservationId, 250);
}

function stopObservationCheck() {
    if (checkInterval) {
        clearInterval(checkInterval);
        checkInterval = null;
    }
}


if (!isExplorePage()) observer.observe(document.body, { childList: true, subtree: true });

function ensureCorrectObservationId() {
    return new Promise((resolve) => {
        extractObservationId();
        setTimeout(() => {
            resolve(currentObservationId);
        }, 50);
    });
}

window.addEventListener('load', extractObservationId);

function animateButton(button) {
    button.style.transform = 'scale(0.9)';
    setTimeout(() => {
        button.style.transform = '';
    }, 100);
}

// Create buttons and add them to the page
let buttonDiv = document.createElement('div');
buttonDiv.id = 'custom-extension-wrapper';
buttonDiv.style.position = 'fixed';
buttonDiv.style.zIndex = '10001'; // Above the ID display and collapsed bulk controls, below the expanded bulk menu.

const buttonContainer = document.createElement('div');
buttonContainer.id = 'custom-extension-container';

buttonDiv.appendChild(buttonContainer);
document.body.appendChild(buttonDiv);

// --- Free positioning & resizing (issue #54) ---------------------------------
// Beyond the four corner presets (Alt+N), the whole button cluster can be
// dragged anywhere via a grip handle and resized via a corner grip. The chosen
// position/size persist to storage.local and take precedence over the corner
// preset. Alt+N clears them again, acting as a "snap back to a corner" reset.
let freeButtonPosition = null; // {left, top} in px, or null
let freeButtonSize = null;     // {width, height} in px, or null

// Slim control strip at the top of the cluster: a move grip on the left and a
// gear on the right. The gear reveals on hover and toggles the sort/edit/set
// controls (#sort-buttons-container) so those rarely-used buttons don't take up
// permanent space.
const dragHandle = document.createElement('div');
dragHandle.id = 'button-drag-handle';

const moveGrip = document.createElement('span');
moveGrip.id = 'button-move-grip';
moveGrip.textContent = '☰'; // trigram / grip glyph
moveGrip.title = 'Drag to move buttons — Alt+N snaps back to a corner';

const gearButton = document.createElement('button');
gearButton.type = 'button';
gearButton.id = 'button-gear';
gearButton.textContent = '⚙';
gearButton.title = 'Sort / Edit layout / Switch set';
gearButton.setAttribute('aria-label', gearButton.title);
gearButton.setAttribute('aria-expanded', 'false');

dragHandle.appendChild(moveGrip);
const individualPage = /^\/observations\/\d+$/.test(location.pathname);
const pendingButtons = new Map();
let selectionTarget = null;

function modalObservationId(modal) {
    const link = modal.querySelector('.obs-modal-header a[href^="/observations/"], a.permalink[href^="/observations/"]');
    return link?.pathname.match(/^\/observations\/(\d+)\/?$/)?.[1];
}

function actionTarget() {
    if (individualPage) return location.pathname.split('/').pop();
    const modal = document.querySelector('.ObservationModal.FullScreenModal');
    return modal ? modalObservationId(modal) : 'bulk';
}

function startButtonSelection() {
    if (selectionDisabled) return false;
    selectionTarget = actionTarget();
    if (!selectionTarget) {
        displayWarning('Wait for the observation to load before selecting buttons.');
        return false;
    }
    if (selectionTarget === 'bulk' && !bulkActionModeEnabled) {
        if (bulkActionManuallyHidden) setBulkUiHidden(false);
        enableBulkActionMode();
    }
    selectingButtons = true;
    return true;
}

let selectingButtons = false;
let applyingSelection = false;
const selectMultiple = document.createElement('button');
selectMultiple.type = 'button';
selectMultiple.id = 'inathelper-select-multiple';
selectMultiple.title = 'Shift-click an action to start selecting. Enter applies, Esc cancels.';
selectMultiple.hidden = true;
dragHandle.appendChild(selectMultiple);
dragHandle.appendChild(gearButton);

let selectionDisabled = false;
let hasVisibleActions = false;

function setSelectionDisabled(disabled) {
    selectionDisabled = disabled;
    if (disabled && selectingButtons) resetButtonSelection();
    else renderSelection();
}

function renderSelection() {
    selectMultiple.hidden = selectionDisabled || !hasVisibleActions;
    selectMultiple.disabled = selectionDisabled || applyingSelection;
    selectMultiple.setAttribute('aria-pressed', String(selectingButtons));
    const scope = selectionTarget === 'bulk' ? ' to ' + selectedObservations.size + ' obs' : '';
    if (!selectingButtons && !applyingSelection) {
        selectMultiple.setAttribute('aria-label', 'Select multiple');
        selectMultiple.innerHTML = '<span aria-hidden="true">&#9745;</span><span class="selection-label">Select multiple</span>';
        return;
    }
    selectMultiple.removeAttribute('aria-label');
    selectMultiple.textContent = applyingSelection ? 'Applying...'
        : pendingButtons.size ? 'Apply ' + pendingButtons.size + scope + ' (Enter)'
        : 'Cancel selection';
}

function resetButtonSelection() {
    pendingButtons.forEach((config, button) => button.removeAttribute('aria-pressed'));
    pendingButtons.clear();
    selectionTarget = null;
    selectingButtons = false;
    renderSelection();
}

function togglePendingButton(button, config) {
    if (!selectingButtons && !startButtonSelection()) return;
    if (pendingButtons.has(button)) {
        pendingButtons.delete(button);
        button.removeAttribute('aria-pressed');
    } else {
        pendingButtons.set(button, config);
        button.setAttribute('aria-pressed', 'true');
    }
    renderSelection();
}

async function applyPendingButtons() {
    if (applyingSelection || !pendingButtons.size) return;
    const target = selectionTarget;
    if (target !== actionTarget()) {
        resetButtonSelection();
        return;
    }
    if (target === 'bulk' && !selectedObservations.size) {
        displayWarning('Select observations before applying these buttons.');
        return;
    }
    const entries = Array.from(pendingButtons);
    // Don't leave Enter focused on an action that becomes immediate after submission.
    if (buttonContainer.contains(document.activeElement)) document.activeElement.blur();
    applyingSelection = true;
    resetButtonSelection();
    try {
        if (target === 'bulk') {
            const combined = {
                name: entries.map(([, config]) => config.name).join(' + '),
                actions: entries.flatMap(([, config]) => config.actions)
            };
            await validateAndRunBulkAction(combined);
        } else {
            await runActionButtons(entries, target);
        }
    } catch (error) {
        displayWarning('Could not apply buttons: ' + error.message);
    } finally {
        applyingSelection = false;
        renderSelection();
    }
}

selectMultiple.onclick = () => {
    if (editModeEnabled || window.isBulkActionSelectionModalOpen) return;
    if (pendingButtons.size) return applyPendingButtons();
    if (selectingButtons) resetButtonSelection();
    else if (startButtonSelection()) renderSelection();
};
renderSelection();

function handleSelectionKey(event) {
    if (event.repeat && event.key === 'Enter' && buttonContainer.contains(document.activeElement)) {
        event.preventDefault();
        return true;
    }
    if (!selectingButtons || document.querySelector('#bulk-action-selection-modal, dialog[open]') ||
        event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey || !['Enter', 'Escape'].includes(event.key)) return false;
    const focus = document.activeElement;
    if (focus !== document.body && focus !== selectMultiple && !buttonContainer.contains(focus) &&
        !focus.matches('.ObservationModal.FullScreenModal, .ObservationModal .modal-dialog') &&
        !(selectionTarget === 'bulk' && focus.matches('a') && focus.closest(observationSelector()))) return false;
    if (event.key === 'Enter' && !pendingButtons.size) return false;
    event.preventDefault();
    if (!event.repeat) {
        if (event.key === 'Escape') resetButtonSelection();
        else applyPendingButtons();
    }
    return true;
}
// Handle Enter and Escape before Identify's own observation shortcuts.
document.addEventListener('keydown', event => {
    if (handleSelectionKey(event)) event.stopImmediatePropagation();
}, true);

// Keep the original Identify keys so saved panel preferences carry over on all pages.
browserAPI.storage.local.get(['identifyPanelHidden', 'identifyDynamicSizing', 'disableSelectMultiple'], data => {
    setPanelHiddenByDefault(!!data.identifyPanelHidden);
    applyDynamicSizing(data.identifyDynamicSizing !== false);
    setSelectionDisabled(!!data.disableSelectMultiple);
});

buttonDiv.insertBefore(dragHandle, buttonContainer);

// Gear toggles the menu; click-away closes it.
gearButton.addEventListener('click', function(e) {
    e.stopPropagation();
    gearButton.setAttribute('aria-expanded', String(buttonDiv.classList.toggle('menu-open')));
});
document.addEventListener('click', function(e) {
    if (buttonDiv.classList.contains('menu-open') && !buttonDiv.contains(e.target)) {
        buttonDiv.classList.remove('menu-open');
        gearButton.setAttribute('aria-expanded', 'false');
    }
});

// Resize grip (corner handle on the button container). A custom grip is used
// instead of CSS `resize` so the container can keep `overflow: visible` and not
// clip button tooltips.
const resizeGrip = document.createElement('div');
resizeGrip.id = 'button-resize-grip';
resizeGrip.title = 'Drag to resize the button area';
buttonDiv.appendChild(resizeGrip);

// The sort/edit/set-picker controls (#sort-buttons-container) are absolutely
// positioned relative to buttonDiv and overhang it (above or below, left- or
// right-aligned). Measure how far the visible cluster extends past buttonDiv so
// the clamp keeps the *whole* cluster on-screen, not just the buttons.
function getClusterOverhang() {
    const divRect = buttonDiv.getBoundingClientRect();
    let left = divRect.left, top = divRect.top, right = divRect.right, bottom = divRect.bottom;
    const overhangers = [document.getElementById('sort-buttons-container'), resizeGrip];
    overhangers.forEach(el => {
        if (el && el.offsetParent !== null) {
            const r = el.getBoundingClientRect();
            left = Math.min(left, r.left);
            top = Math.min(top, r.top);
            right = Math.max(right, r.right);
            bottom = Math.max(bottom, r.bottom);
        }
    });
    return {
        overLeft: divRect.left - left,   // how far the cluster sticks out to the left of buttonDiv
        overTop: divRect.top - top,      // ...above buttonDiv
        width: right - left,
        height: bottom - top
    };
}

// Use the documentElement client box, not window.inner*, so the cluster (and
// its right-/bottom-sticking grips) stays clear of the scrollbar gutter.
function viewportW() { return document.documentElement.clientWidth || window.innerWidth; }
function viewportH() { return document.documentElement.clientHeight || window.innerHeight; }

function clampButtonToViewport(left, top) {
    const o = getClusterOverhang();
    let visLeft = left - o.overLeft;
    let visTop = top - o.overTop;
    visLeft = Math.max(0, Math.min(visLeft, Math.max(0, viewportW() - o.width)));
    visTop = Math.max(0, Math.min(visTop, Math.max(0, viewportH() - o.height)));
    return { left: visLeft + o.overLeft, top: visTop + o.overTop };
}

// Snap the sort/edit/set controls to the side and vertical edge nearest the
// cluster, instead of leaving them hard-anchored to the top-right. Mirrors the
// corner-preset behaviour so they don't clip off-screen when moved.
function alignSortContainerToCluster() {
    const sortC = document.getElementById('sort-buttons-container');
    if (!sortC) return;
    const r = buttonDiv.getBoundingClientRect();
    if ((r.left + r.width / 2) < viewportW() / 2) {
        sortC.style.left = '0'; sortC.style.right = 'auto';
    } else {
        sortC.style.right = '0'; sortC.style.left = 'auto';
    }
    if ((r.top + r.height / 2) < viewportH() / 2) {
        sortC.style.top = '100%'; sortC.style.bottom = 'auto';   // controls below the buttons
    } else {
        sortC.style.bottom = '100%'; sortC.style.top = 'auto';   // controls above the buttons
    }
}

function applyFreeButtonPosition() {
    if (!freeButtonPosition) return;
    alignSortContainerToCluster();
    const pos = clampButtonToViewport(freeButtonPosition.left, freeButtonPosition.top);
    buttonDiv.style.top = pos.top + 'px';
    buttonDiv.style.left = pos.left + 'px';
    buttonDiv.style.right = 'auto';
    buttonDiv.style.bottom = 'auto';
    alignSortContainerToCluster();
}

function applyFreeButtonSize() {
    buttonContainer.style.setProperty('--stack-width', freeButtonSize ? freeButtonSize.width + 'px' : '');
    buttonContainer.style.setProperty('--stack-min-height', freeButtonSize ? freeButtonSize.height + 'px' : '');
}

function resetFreeButtonLayout() {
    freeButtonPosition = null;
    freeButtonSize = null;
    applyFreeButtonSize();
    browserAPI.storage.local.remove(['buttonFreePosition', 'buttonFreeSize']);
}

// Drag-to-move
let isButtonDragging = false, clusterDragOffsetX = 0, clusterDragOffsetY = 0;
function onButtonDragMove(e) {
    if (!isButtonDragging || !e.isPrimary) return;
    const pos = clampButtonToViewport(e.clientX - clusterDragOffsetX, e.clientY - clusterDragOffsetY);
    buttonDiv.style.top = pos.top + 'px';
    buttonDiv.style.left = pos.left + 'px';
    buttonDiv.style.right = 'auto';
    buttonDiv.style.bottom = 'auto';
    alignSortContainerToCluster();
}
function onButtonDragEnd(e) {
    if (!isButtonDragging || !e.isPrimary) return;
    isButtonDragging = false;
    const rect = buttonDiv.getBoundingClientRect();
    freeButtonPosition = { left: rect.left, top: rect.top };
    browserAPI.storage.local.set({ buttonFreePosition: freeButtonPosition });
}
// Only the move grip starts a drag (so clicking the gear doesn't move things).
moveGrip.addEventListener('pointerdown', function(e) {
    if (!e.isPrimary || e.button !== 0) return;
    moveGrip.setPointerCapture(e.pointerId);
    isButtonDragging = true;
    const rect = buttonDiv.getBoundingClientRect();
    clusterDragOffsetX = e.clientX - rect.left;
    clusterDragOffsetY = e.clientY - rect.top;
    e.preventDefault();
});
moveGrip.addEventListener('pointermove', onButtonDragMove);
moveGrip.addEventListener('lostpointercapture', onButtonDragEnd);

// Drag-to-resize
let isButtonResizing = false, resizeStartX = 0, resizeStartY = 0, resizeStartW = 0, resizeStartH = 0;
function onButtonResizeMove(e) {
    if (!isButtonResizing || !e.isPrimary) return;
    const w = Math.max(80, resizeStartW + (e.clientX - resizeStartX));
    const h = Math.max(28, resizeStartH + (e.clientY - resizeStartY));
    freeButtonSize = { width: w, height: h };
    applyFreeButtonSize();
}
function onButtonResizeEnd(e) {
    if (!isButtonResizing || !e.isPrimary) return;
    isButtonResizing = false;
    if (freeButtonSize) browserAPI.storage.local.set({ buttonFreeSize: freeButtonSize });
}
resizeGrip.addEventListener('pointerdown', function(e) {
    if (!e.isPrimary || e.button !== 0) return;
    resizeGrip.setPointerCapture(e.pointerId);
    isButtonResizing = true;
    resizeStartX = e.clientX;
    resizeStartY = e.clientY;
    resizeStartW = buttonContainer.offsetWidth;
    resizeStartH = buttonContainer.offsetHeight;
    e.preventDefault();
    e.stopPropagation();
});
resizeGrip.addEventListener('pointermove', onButtonResizeMove);
resizeGrip.addEventListener('lostpointercapture', onButtonResizeEnd);

// Keep the control strip outside the scrolling area. Reserve space for the
// sort menu, which opens above or below the stack, and both 10px corner insets.
function fitButtonStack() {
    if (!buttonDiv.getClientRects().length) return;
    const toolbar = document.getElementById('sort-buttons-container');
    const availableHeight = Math.max(1, viewportH() - 20 - dragHandle.offsetHeight - (toolbar?.offsetHeight || 0));
    buttonContainer.style.setProperty('--stack-available-height', availableHeight + 'px');
    buttonContainer.style.setProperty('--stack-available-width', Math.max(1, viewportW() - 20) + 'px');
    // Leave tooltips free to overhang a stack that fits.
    buttonContainer.classList.toggle('scrollable', buttonContainer.offsetHeight >= availableHeight);
    if (!isButtonDragging) applyFreeButtonPosition();
}
const stackResizeObserver = new ResizeObserver(fitButtonStack);
stackResizeObserver.observe(buttonDiv);
window.addEventListener('resize', fitButtonStack);

// Restore any saved free layout.
browserAPI.storage.local.get(['buttonFreePosition', 'buttonFreeSize'], function(data) {
    if (data.buttonFreeSize) {
        freeButtonSize = data.buttonFreeSize;
        applyFreeButtonSize();
    }
    if (data.buttonFreePosition) {
        freeButtonPosition = data.buttonFreePosition;
        applyFreeButtonPosition();
    }
});
// -----------------------------------------------------------------------------


async function addObservationField(observationId, fieldId, value, button = null) {
        if (!observationId) {
        debugLog('No observation ID provided. Please select an observation first.');
        return { success: false, error: 'No observation ID provided' };
        }

       const jwt = await getJWT();
        if (!jwt) {
            console.error('No JWT found');
            return { success: false, error: 'No JWT found' };
        }

        const requestUrl = `${API_URL}/observation_field_values`;
        const headers = {
            'Authorization': `Bearer ${jwt}`,
            'Content-Type': 'application/json'
        };
        const data = {
            observation_field_value: {
                observation_id: observationId,
                observation_field_id: fieldId,
                value: value
            }
        };
        const options = {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(data)
        };

        try {
            const response = await safeFetch(requestUrl, options);
            if (!response.ok) {
                const text = await response.text();
                throw new Error(`Network response was not ok. Status: ${response.status}, Body: ${text}`);
            }
            const responseData = await response.json();
            debugLog('Added observation field:', responseData);
            return { success: true, data: responseData };
        } catch (error) {
            if (error.message.includes("Observation user does not accept fields from others")) {
                debugLog('User does not accept fields from others:', error);
                return { success: false, error: 'User does not accept fields from others' };
            } else {
                console.error('Error in adding observation field:', error);
                return { success: false, error: error.message };
            }
        }
}

async function addAnnotation(observationId, attributeId, valueId) {
    if (!observationId) {
        debugLog('No observation ID provided. Please select an observation first.');
        return { success: false, error: 'No observation ID provided' };
    }

    const jwt = await getJWT();
    if (!jwt) {
        console.error('No JWT found');
        return { success: false, error: 'No JWT found' };
    }

    const url = `${API_URL}/annotations`;
    const data = {
        annotation: {
            resource_type: "Observation",
            resource_id: observationId,
            controlled_attribute_id: attributeId,
            controlled_value_id: valueId
        }
    };

    // Inline retry on 429 and transient network errors. addAnnotation uses raw fetch
    // (rather than makeAPIRequest) because the call site at performSingleAction depends
    // on the {success, data, uuid} return shape; makeAPIRequest throws on errors.
    // Intercept 429 BEFORE the voteOnExistingAnnotation fallthrough — throttling is
    // transient, not a duplicate-annotation case.
    const MAX_RETRIES = 2;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${jwt}`
                },
                body: JSON.stringify(data)
            });
            if (response.status === 429 && attempt < MAX_RETRIES) {
                debugLog(`429 on annotation for obs ${observationId}, retry ${attempt + 1}`);
                await new Promise(r => setTimeout(r, 2000));
                continue;
            }
            const responseData = await response.json();
            if (!response.ok || responseData.errors) {
                debugLog(`Annotation POST failed (HTTP ${response.status}), attempting to vote on existing:`, responseData.errors || responseData);
                return await voteOnExistingAnnotation(observationId, attributeId, valueId, jwt);
            }
            debugLog('Annotation added successfully:', responseData);
            return { success: true, data: responseData, uuid: responseData.uuid };
        } catch (error) {
            if (attempt < MAX_RETRIES) {
                debugLog(`Network error on annotation for obs ${observationId}, retry ${attempt + 1}`, error);
                await new Promise(r => setTimeout(r, 1000));
                continue;
            }
            console.error('Error adding annotation:', error);
            return { success: false, error: safeErrorString(error) };
        }
    }
}

async function voteOnExistingAnnotation(observationId, attributeId, valueId, jwt) {
    try {
        // Fetch the observation to find the existing annotation UUID
        const obsResponse = await safeFetch(`${API_URL}/observations/${observationId}`, {
            headers: { 'Authorization': `Bearer ${jwt}` }
        });
        const obsData = await obsResponse.json();
        const observation = obsData.results ? obsData.results[0] : null;

        if (!observation || !observation.annotations) {
            return { success: false, error: 'Could not fetch observation annotations' };
        }

        // Find the annotation matching our attribute and value
        const existingAnnotation = observation.annotations.find(ann =>
            ann.controlled_attribute_id === parseInt(attributeId) &&
            ann.controlled_value_id === parseInt(valueId)
        );

        if (!existingAnnotation) {
            // Annotation exists for this attribute but with a different value
            // Find any annotation for this attribute so we can delete it and re-add
            const conflictingAnnotation = observation.annotations.find(ann =>
                ann.controlled_attribute_id === parseInt(attributeId)
            );
            if (conflictingAnnotation) {
                debugLog(`Found conflicting annotation (value ${conflictingAnnotation.controlled_value_id} vs desired ${valueId}), attempting to replace`);
                // Try to delete the conflicting annotation (only works if it's ours)
                const deleteResponse = await safeFetch(`${API_URL}/annotations/${conflictingAnnotation.uuid}`, {
                    method: 'DELETE',
                    headers: { 'Authorization': `Bearer ${jwt}` }
                });
                if (deleteResponse.ok) {
                    // DELETE succeeded - try to re-add with new value
                    const retryResponse = await safeFetch(`${API_URL}/annotations`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${jwt}`
                        },
                        body: JSON.stringify({
                            annotation: {
                                resource_type: "Observation",
                                resource_id: observationId,
                                controlled_attribute_id: attributeId,
                                controlled_value_id: valueId
                            }
                        })
                    });
                    const retryData = await retryResponse.json();
                    if (!retryResponse.ok || retryData.errors) {
                        // Re-add failed — DELETE may have only removed our vote, annotation still exists
                        // Fall through to disagree vote below
                        debugLog(`Re-add failed after DELETE (annotation likely belongs to another user), voting to disagree`);
                    } else {
                        return { success: true, data: retryData, uuid: retryData.uuid, action: 'replaced' };
                    }
                }
                {
                    // Can't replace annotation, vote to disagree instead
                    debugLog(`Voting to disagree on conflicting annotation`);
                    const voteUrl = `${API_URL}/votes/vote/annotation/${conflictingAnnotation.uuid}`;
                    const voteResponse = await safeFetch(voteUrl, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${jwt}`
                        },
                        body: JSON.stringify({ vote: false })
                    });
                    if (voteResponse.ok) {
                        // Carry the attribute/value ids back so the caller can name the
                        // annotation we ended up downvoting (#59). The configured
                        // annotation was NOT added — this is only a downvote.
                        // `downvotedOnly` rather than `action: 'disagreed'` is the flag
                        // callers test: the bulk summary rebuilds results as
                        // `{ ...actionResult, action: action.type }`, which clobbers
                        // `action`. A distinct key survives that spread.
                        return {
                            success: true,
                            uuid: conflictingAnnotation.uuid,
                            action: 'disagreed',
                            downvotedOnly: true,
                            disagreedAttributeId: parseInt(attributeId),
                            disagreedValueId: conflictingAnnotation.controlled_value_id,
                            intendedValueId: parseInt(valueId)
                        };
                    } else {
                        return { success: false, error: 'Failed to vote disagree on conflicting annotation' };
                    }
                }
            }
            return { success: false, error: 'No matching annotation found to vote on' };
        }

        // Vote in agreement with the existing annotation
        const voteUrl = `${API_URL}/votes/vote/annotation/${existingAnnotation.uuid}`;
        const voteResponse = await safeFetch(voteUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwt}`
            },
            body: JSON.stringify({ vote: true })
        });

        if (voteResponse.ok) {
            debugLog(`Voted in agreement on existing annotation (UUID: ${existingAnnotation.uuid})`);
            return { success: true, uuid: existingAnnotation.uuid, action: 'voted' };
        } else {
            const errorData = await voteResponse.json().catch(() => ({}));
            debugLog('Vote failed:', errorData);
            return { success: false, error: 'Vote on annotation failed', data: errorData };
        }
    } catch (error) {
        console.error('Error voting on existing annotation:', error);
        return { success: false, error: safeErrorString(error) };
    }
}

async function disagreeWithAnnotation(observationId, attributeId, valueId) {
    if (!observationId) {
        return { success: false, error: 'No observation ID provided' };
    }
    const jwt = await getJWT();
    if (!jwt) {
        return { success: false, error: 'No JWT found' };
    }

    try {
        const obsResponse = await safeFetch(`${API_URL}/observations/${observationId}`, {
            headers: { 'Authorization': `Bearer ${jwt}` }
        });
        const obsData = await obsResponse.json();
        const observation = obsData.results ? obsData.results[0] : null;
        if (!observation) {
            return { success: false, error: 'Could not fetch observation' };
        }

        const targetAnnotation = (observation.annotations || []).find(ann =>
            ann.controlled_attribute_id === parseInt(attributeId) &&
            ann.controlled_value_id === parseInt(valueId)
        );

        if (!targetAnnotation) {
            // No matching annotation to downvote — treat as a no-op success
            // (parallels addToProject's noActionNeeded behavior for bulk summaries).
            return {
                success: true,
                noActionNeeded: true,
                message: 'No matching annotation to downvote',
                disagree: true
            };
        }

        const voteUrl = `${API_URL}/votes/vote/annotation/${targetAnnotation.uuid}`;
        const voteResponse = await safeFetch(voteUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwt}`
            },
            body: JSON.stringify({ vote: false })
        });

        if (voteResponse.ok) {
            return {
                success: true,
                uuid: targetAnnotation.uuid,
                action: 'disagreed',
                disagree: true
            };
        } else {
            const errorData = await voteResponse.json().catch(() => ({}));
            return { success: false, error: 'Failed to vote disagree on annotation', data: errorData };
        }
    } catch (error) {
        console.error('Error disagreeing with annotation:', error);
        return { success: false, error: safeErrorString(error) };
    }
}


async function addComment(observationId, commentBody) {
    if (!observationId) {
        debugLog('No observation ID provided. Please select an observation first.');
        return { success: false, error: 'No observation ID provided' };
    }

    const jwt = await getJWT();
    if (!jwt) {
        console.error('No JWT found');
        return { success: false, error: 'No JWT found' };
    }

    const url = `${API_URL}/comments`;
    const data = {
        comment: {
            parent_type: 'Observation',
            parent_id: observationId,
            body: commentBody
        }
    };

    try {
        const response = await safeFetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwt}`
            },
            body: JSON.stringify(data)
        });
        const responseData = await response.json();
        if (responseData.errors) {
            debugLog('Comment not added:', responseData.errors);
            return { success: false, message: 'Comment not added', data: responseData };
        } else {
            debugLog('Comment added successfully:', responseData);
            return { success: true, data: responseData, uuid: responseData.uuid };
        }
    } catch (error) {
        console.error('Error adding comment:', error);
        return { success: false, error: safeErrorString(error) };
    }
}

async function addTag(observationId, tagText, addedTags = []) {
    if (!observationId) {
        return { success: false, error: 'No observation ID provided' };
    }
    if (!tagText || !tagText.trim()) {
        return { success: false, error: 'No tag text provided' };
    }

    const jwt = await getJWT();
    if (!jwt) {
        return { success: false, error: 'No JWT found' };
    }

    try {
        // First fetch existing tags so we don't overwrite them
        const obsResponse = await safeFetch(`${API_URL}/observations/${observationId}`, {
            headers: { 'Authorization': `Bearer ${jwt}` }
        });
        const obsData = await obsResponse.json();
        const observation = obsData.results ? obsData.results[0] : null;
        if (!observation) {
            return { success: false, error: 'Could not fetch observation' };
        }

        const existingTags = observation.tags ? observation.tags.map(t => typeof t === 'string' ? t : t.name || t) : [];

        // A read immediately after a tag PUT can lag. Preserve tags already
        // written by this batch when composing the next replacement list.
        for (const added of addedTags) {
            if (!existingTags.some(t => t.toLowerCase() === added.toLowerCase())) existingTags.push(added);
        }

        // Check if tag already exists
        if (existingTags.some(t => t.toLowerCase() === tagText.trim().toLowerCase())) {
            debugLog(`Tag "${tagText}" already exists on observation ${observationId}`);
            return { success: true, noActionNeeded: true, message: 'Tag already exists' };
        }

        const newTagList = [...existingTags, tagText.trim()].join(',');

        // Update observation with new tag list
        const updateUrl = `${API_URL}/observations/${observationId}`;
        const response = await safeFetch(updateUrl, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwt}`
            },
            body: JSON.stringify({
                ignore_photos: 1,
                observation: { tag_list: newTagList }
            })
        });

        if (response.ok) {
            debugLog(`Tag "${tagText}" added to observation ${observationId}`);
            addedTags.push(tagText.trim());
            return { success: true, previousTags: existingTags };
        } else {
            const errorData = await response.json().catch(() => ({}));
            // iNat returns 401/403/410 for "you don't own this observation" — map to a
            // clean message and skip the console.error since this is a fully-handled case.
            // (The 410 body misleadingly says "That observation no longer exists.")
            if (response.status === 403 || response.status === 401 || response.status === 410) {
                return { success: false, error: 'You can only add tags to your own observations' };
            }
            console.error('Error adding tag:', response.status, safeErrorString(errorData));
            const rawError = errorData.error?.error || errorData.error || errorData.errors?.[0];
            const errorMsg = (typeof rawError === 'string' ? rawError : null) || `Failed to add tag (HTTP ${response.status})`;
            return { success: false, error: errorMsg };
        }
    } catch (error) {
        console.error('Error adding tag:', error);
        return { success: false, error: safeErrorString(error) };
    }
}

async function addTaxonId(observationId, taxonId, comment = '', disagreement = false, trace) {
    if (!observationId) {
        debugLog('No observation ID provided. Please select an observation first.');
        return { success: false, error: 'No observation ID provided' };
    }

    const jwt = await getJWT();
    if (!jwt) {
        console.error('No JWT found');
        return { success: false, error: 'No JWT found' };
    }

    const url = `${API_URL}/identifications`;
    const data = {
        identification: {
            observation_id: observationId,
            taxon_id: taxonId,
            body: comment,
            disagreement: disagreement
        }
    };

    try {
        const idTrace = trace?.request('ID submission');
        const response = await safeFetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwt}`
            },
            body: JSON.stringify(data)
        }, idTrace);
        const responseData = await response.json();
        idTrace?.('ID response decoded');
        if (responseData.errors) {
            debugLog('Taxon ID not added:', responseData.errors);
            return { success: false, message: 'Taxon ID not added', data: responseData };
        } else {
            debugLog('Taxon ID added successfully:', responseData);
            return { success: true, data: responseData, identificationUUID: responseData.uuid };
        }
    } catch (error) {
        console.error('Error adding Taxon ID:', error);
        return { success: false, error: safeErrorString(error) };
    }
}

// "Agree" on iNat is not a distinct endpoint — it just posts an identification of
// the observation's current community (or leading) taxon. Unlike addTaxonId, the
// target taxon isn't known at config time; it's resolved per-observation here at
// run time, since a bulk selection can span many different community taxa.
// agreeTarget: 'community' (the consensus taxon, the historical default) or 'displayed'
// (observation.taxon — what iNat shows on the thumbnail, and what iNat's own agree button
// uses). On Needs ID observations these routinely differ, and agreeing with the wrong one
// silently posts a coarser ID than the user intended (#67).
async function agreeWithObservation(observationId, agreeTarget = 'community') {
    if (!observationId) {
        debugLog('No observation ID provided for agree.');
        return { success: false, error: 'No observation ID provided' };
    }

    const jwt = await getJWT();
    if (!jwt) {
        console.error('No JWT found');
        return { success: false, error: 'No JWT found' };
    }

    try {
        const currentUserId = await getCurrentUserId();
        const response = await makeAPIRequest(`/observations/${observationId}`);
        const observation = response.results && response.results[0];
        if (!observation) {
            return { success: false, error: 'Observation not found' };
        }

        // Prefer the configured target, falling back to the other one when it is missing
        // (a single-ID observation has no community taxon).
        const communityTaxonId = observation.community_taxon_id;
        const displayedTaxonId = observation.taxon?.id;
        const targetTaxonId = agreeTarget === 'displayed'
            ? (displayedTaxonId || communityTaxonId)
            : (communityTaxonId || displayedTaxonId);
        if (!targetTaxonId) {
            debugLog(`Obs ${observationId} has no community/displayed taxon to agree with. Skipping.`);
            return { success: true, message: 'No community or displayed ID to agree with', noActionNeeded: true };
        }

        // Skip if the user already has a current identification at this taxon —
        // re-agreeing is a no-op on iNat and just wastes a request.
        const alreadyAgreeing = (observation.identifications || []).some(
            id => id.user?.id === currentUserId && id.current && id.taxon?.id === targetTaxonId
        );
        if (alreadyAgreeing) {
            debugLog(`Obs ${observationId}: already have a current ID at taxon ${targetTaxonId}. Skipping.`);
            return { success: true, message: 'Already agreeing with this taxon', noActionNeeded: true, taxonId: targetTaxonId };
        }

        // Agreeing is just posting an identification of the resolved taxon (never a disagreement).
        const idResult = await addTaxonId(observationId, targetTaxonId, '', false);
        return { ...idResult, taxonId: targetTaxonId, identificationUUID: idResult.identificationUUID };
    } catch (error) {
        console.error('Error agreeing with observation:', error);
        return { success: false, error: safeErrorString(error) };
    }
}


async function handleQualityMetricAPI(observationId, metric, vote) {
    const jwt = await getJWT();
    if (!jwt) {
        console.error('No JWT found');
        return { success: false, error: 'No JWT found' };
    }

    let url, method, body;

    if (metric === 'needs_id') {
        if (vote === 'remove') {
            url = `${API_URL}/votes/unvote/observation/${observationId}?scope=needs_id`;
            method = 'DELETE';
            body = null;
        } else {
            url = `${API_URL}/votes/vote/observation/${observationId}`;
            method = 'POST';
            body = JSON.stringify({ vote: vote === 'agree' ? 'yes' : 'no', scope: 'needs_id' });
        }
    } else {
        url = `${API_URL}/observations/${observationId}/quality/${metric}`;
        method = vote === 'remove' ? 'DELETE' : 'POST';
        body = vote === 'disagree' ? JSON.stringify({ agree: "false" }) : null;
    }

    try {
        const response = await safeFetch(url, {
            method: method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwt}`
            },
            body: body
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const responseData = await response.json();
        debugLog(`Quality metric ${metric} ${vote} successful:`, responseData);

        if (metric !== 'needs_id') {
            await updateQualityMetrics(observationId);
        }

        return { success: true, data: responseData };
    } catch (error) {
        console.error(`Error in quality metric ${metric} ${vote}:`, error);
        return { success: false, error: safeErrorString(error) };
    }
}


async function copyObservationField(observationId, sourceFieldId, targetFieldId) {
    try {
        // GET request to fetch the observation details
        const observationResponse = await makeAPIRequest(`/observations/${observationId}`);
        if (!observationResponse.results || observationResponse.results.length === 0) {
            throw new Error('Observation not found');
        }

        const observation = observationResponse.results[0];
        const sourceFieldValue = observation.ofvs.find(ofv => ofv.field_id === parseInt(sourceFieldId));

        if (!sourceFieldValue) {
            throw new Error('Source field not found on the observation');
        }

        // POST request to add the value to the target field
        const postResponse = await makeAPIRequest('/observation_field_values', {
            method: 'POST',
            body: JSON.stringify({
                observation_field_value: {
                    observation_id: observationId,
                    observation_field_id: targetFieldId,
                    value: sourceFieldValue.value
                }
            })
        });

        debugLog('Field value copied successfully:', postResponse);
        return { success: true, data: postResponse };
    } catch (error) {
        console.error('Error in copyObservationField:', error);
        return { success: false, error: safeErrorString(error) };
    }
}

// Three outcome states. Accepts a legacy boolean or an explicit
// 'success' | 'warning' | 'failure'. Yellow ('warning') means the API call
// succeeded but not in the way the button was configured to act — currently
// only the "we could only downvote the existing annotation" case (#59).
function animateButtonResult(button, outcome) {
    const cls = (outcome === true || outcome === 'success') ? 'button-success'
              : (outcome === 'warning') ? 'button-warning'
              : 'button-failure';
    button.classList.add(cls);
    setTimeout(() => {
        button.classList.remove('button-success', 'button-warning', 'button-failure');
    }, 1200);
}
const style = document.createElement('style');
style.textContent += `
    #custom-extension-container.edit-mode .button-ph {
        cursor: move;
        box-shadow: 0 0 3px rgba(0,0,0,0.3);
    }
    #custom-extension-container.edit-mode .button-ph:hover {
        transform: scale(1.05);
        transition: transform 0.1s ease-in-out;
    }
    #custom-extension-container.edit-mode .button-ph.dragging {
        opacity: 0.8;
        transform: scale(1.05);
        transition: none;
        pointer-events: none;
    }
    .button-placeholder {
        border: 2px dashed #cccccc;
        background-color: #f0f0f0a0; /* Semi-transparent */
        box-sizing: border-box; /* Important if you set width/height */
        /* Match dimensions of .button-ph or make it flexible */
        min-width: 100px; /* Example, match .button-ph */
        height: 30px;     /* Example, match .button-ph */
        margin: 3px;      /* Example, match .button-ph */
        flex-grow: 1;     /* If .button-ph uses flex-grow */
        border-radius: 5px;
    }
@keyframes clickPulse {
    0% { transform: scale(0.95); opacity: 1; }
    100% { transform: scale(1.05); opacity: 0; }
}
  #observation-id-display {
    position: fixed;
    background-color: rgba(0, 0, 0, 0.7);
    color: white;
    padding: 10px;
    border-radius: 5px;
    font-family: Arial, sans-serif;
    z-index: 10000;
    transition: background-color 0.3s ease;
  }
  #observation-id-display.updated {
    background-color: rgba(0, 255, 0, 0.7);
    animation: pulseGreen 1.5s ease-out;
  }
  @keyframes pulseGreen {
      0% { box-shadow: 0 0 0 0 rgba(0, 255, 0, 0.7); transform: scale(1); }
      50% { box-shadow: 0 0 0 20px rgba(0, 255, 0, 0.3); transform: scale(1.1); }
      100% { box-shadow: 0 0 0 0 rgba(0, 255, 0, 0); transform: scale(1); }
  }
  @keyframes pulseRed {
      0% { box-shadow: 0 0 0 0 rgba(255, 0, 0, 0.7); transform: scale(1); }
      50% { box-shadow: 0 0 0 20px rgba(255, 0, 0, 0.3); transform: scale(1.1); }
      100% { box-shadow: 0 0 0 0 rgba(255, 0, 0, 0); transform: scale(1); }
  }
  @keyframes pulseYellow {
      0% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0.7); transform: scale(1); }
      50% { box-shadow: 0 0 0 20px rgba(255, 193, 7, 0.3); transform: scale(1.1); }
      100% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0); transform: scale(1); }
  }
  .button-success {
      animation: pulseGreen 1.5s ease-out;
      background-color: rgba(0, 255, 0, 0.7) !important;
  }
  .button-failure {
      animation: pulseRed 1.5s ease-out;
      background-color: rgba(255, 0, 0, 0.7) !important;
  }
  /* Amber rather than pure yellow so the text stays legible against it. */
  .button-warning {
      animation: pulseYellow 1.5s ease-out;
      background-color: rgba(255, 193, 7, 0.85) !important;
  }
  /* The wrapper is a positioning shell only — it must never paint. Stated
     explicitly so no inherited iNat rule can give it a background or border
     (#61: the panels below carry their own chrome, the shell adds none). */
  #bulk-ui-wrapper {
      background: transparent;
      border: none;
      box-shadow: none;
      padding: 0;
  }
  /* Bulk UI drag grip (#61): faint at rest so it doesn't add visual noise to the
     identify page, darker on hover. Scale (not font-size) avoids reflow. */
  #bulk-drag-handle {
      display: flex;
      justify-content: flex-end;
      padding: 2px 4px;
      user-select: none;
      line-height: 1;
  }
  #bulk-move-grip {
      cursor: move;
      color: #bbb;
      font-size: 14px;
      transition: color 0.15s ease, transform 0.15s ease;
  }
  #bulk-ui-wrapper:hover #bulk-move-grip {
      color: #555;
      transform: scale(1.2);
  }
  #bulk-ui-wrapper.dragging {
      opacity: 0.85;
  }
  #custom-extension-wrapper { width: max-content; }
  #custom-extension-container {
      display: flex;
      flex-wrap: wrap;
      align-content: flex-start;
      gap: 5px;
      width: var(--stack-width, auto);
      max-width: min(var(--stack-width, var(--button-container-max-width, 600px)), var(--stack-available-width, calc(100vw - 20px)));
      min-height: min(var(--stack-min-height, 0px), var(--stack-available-height, 100vh));
      max-height: var(--stack-available-height, 100vh);
  }
  #custom-extension-container.vertical-layout {
      flex-flow: column nowrap;
  }
  #custom-extension-container.vertical-layout .button-ph {
      flex-shrink: 0;
  }
  #custom-extension-container.scrollable {
      overflow: auto;
      overscroll-behavior: contain;
  }
  #inathelper-select-multiple {
      background: #fff;
      color: #344054;
      border: 1px solid #a6adb5;
      border-radius: 5px;
      padding: 3px 7px;
      font: 13px/1.3 sans-serif;
      cursor: pointer;
  }
  #button-drag-handle #inathelper-select-multiple[aria-label] {
      background: transparent;
      border: 0;
      padding: 0;
      font-size: 18px;
  }
  #inathelper-select-multiple .selection-label { display: none; }
  #inathelper-select-multiple:is(:hover, :focus-visible) .selection-label {
      display: inline;
      margin-left: 4px;
      font: 13px/1.3 sans-serif;
  }
  #inathelper-select-multiple[aria-pressed="true"],
  #custom-extension-container .button-ph button[aria-pressed="true"] {
      background: #12598b !important;
      color: white !important;
      box-shadow: inset 0 0 0 2px #83d5ff;
  }
  #custom-extension-container .button-ph button[aria-pressed="true"]::before {
      content: '? ';
  }
  #button-drag-handle {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      font-size: 14px;
      line-height: 1;
      color: #888;
      padding: 2px 6px;
      user-select: none;
  }
  /* Grip + gear are hidden at rest; hovering the cluster reveals them larger
     and darker. Scale (not font-size) is used so revealing them doesn't reflow
     the buttons. The gear also stays shown while its menu is open. */
  #button-move-grip, #button-gear {
      color: #777;
      opacity: 0;
      transition: opacity 0.12s ease, color 0.12s ease, transform 0.12s ease;
  }
  #button-move-grip { cursor: move; }
  #button-move-grip, #button-resize-grip { touch-action: none; }
  #button-gear {
      cursor: pointer;
      border: 0;
      padding: 0;
      background: transparent;
      font: inherit;
  }
  #button-gear:focus-visible { opacity: 1; }
  #custom-extension-wrapper:hover #button-move-grip,
  #custom-extension-wrapper:hover #button-gear,
  #custom-extension-wrapper.empty-set #button-gear,
  #custom-extension-wrapper.menu-open #button-gear {
      opacity: 1;
      color: #333;
      transform: scale(1.25);
  }
  #button-move-grip:hover,
  #button-gear:hover { color: #000; transform: scale(1.4); }
  @media (pointer: coarse) {
      #custom-extension-container {
          --default-button-min-height: min(44px, var(--button-max-height, 44px));
      }
      #custom-extension-wrapper #button-move-grip,
      #custom-extension-wrapper #inathelper-select-multiple:not([hidden]),
      #custom-extension-wrapper #button-gear {
          display: inline-grid;
          place-items: center;
          opacity: 1;
          color: #333;
          min-width: 44px;
          min-height: 44px;
          font-size: 20px;
          transform: none;
      }
      #custom-extension-wrapper #button-resize-grip {
          opacity: 0.65;
          pointer-events: auto;
          width: 24px;
          height: 24px;
      }
  }
  #button-resize-grip {
      position: absolute;
      right: -7px;
      bottom: -7px;
      width: 16px;
      height: 16px;
      cursor: nwse-resize;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.15s ease;
      z-index: 10003;
      background: linear-gradient(135deg, transparent 0 45%, #888 45% 55%, transparent 55% 70%, #888 70% 80%, transparent 80%);
  }
  #custom-extension-wrapper:hover #button-resize-grip {
      opacity: 0.55;
      pointer-events: auto;
  }
  #button-resize-grip:hover { opacity: 1 !important; }
    #custom-extension-container.dragging {
    height: var(--original-height);
    width: var(--original-width);
  }
  .button-ph {
        position: relative;
        margin: 3px;
        flex-grow: 1;
        min-width: min(var(--button-min-width, 100px), calc(100% - 6px));
    }
    #custom-extension-container .button-ph > button {
        box-sizing: border-box;
        padding: 5px 10px;
        font-size: 14px;
        min-height: var(--button-min-height, var(--default-button-min-height, auto));
        max-height: var(--button-max-height, none);
        overflow: hidden;
    }
    .button-ph button:hover {
        background-color: rgba(0, 0, 0, 0.7) !important;
    }
    .button-ph .tooltip {
        visibility: hidden;
        background-color: black;
        color: white;
        text-align: center;
        border-radius: 6px;
        padding: 5px;
        position: absolute;
        z-index: 10002;
        bottom: 125%;
        left: 50%;
        transform: translateX(-50%);
        opacity: 0;
        transition: opacity 0.3s;
        pointer-events: none;
    }
    .button-ph:hover .tooltip {
        visibility: visible;
        opacity: 1;
    }
  .button-ph.dragging {
    opacity: 0.5;
    position: fixed;
    pointer-events: none;
    z-index: 1000;
  }
  .button-placeholder {
    border: 2px dashed #ccc;
    background-color: #f0f0f0;
    min-width: 100px;
    flex-grow: 1;
    margin: 3px;
    border-radius: 5px;
  }
  #custom-extension-input {
      width: 120px;
  }
  #custom-extension-input:focus + .tooltip {
      display: block;
  }
 .bulk-action-button {
        background-color: #4CAF50;
        border: none;
        color: white;
        text-align: center;
        text-decoration: none;
        display: inline-block;
        font-size: 14px;
        margin: 4px 2px;
        cursor: pointer;
        border-radius: 4px;
        padding: 10px 20px;
    }
    #bulk-ui-wrapper {
        max-width: calc(100vw - 20px);
    }
    #bulk-ui-wrapper #bulk-action-container > div {
        flex-wrap: wrap;
    }
    @media (max-width: 1400px) and (pointer: fine), (max-height: 800px) and (pointer: fine) {
        /* Keep selection counts from widening a narrow action stack. */
        .inathelper-dynamic #button-drag-handle {
            contain: inline-size;
            box-sizing: border-box;
            min-width: 106px;
            gap: 4px;
            padding: 2px 3px;
        }
        .inathelper-dynamic #inathelper-select-multiple {
            min-width: 0;
            white-space: normal;
            overflow-wrap: anywhere;
            padding: 2px 3px;
            font-size: 12px;
        }
        .inathelper-dynamic #custom-extension-container {
            gap: 2px;
        }
        .inathelper-dynamic #custom-extension-container .button-ph > button {
            padding: 3px 6px;
            font-size: 13px;
        }
        #bulk-ui-wrapper.inathelper-dynamic .bulk-action-button {
            font-size: 13px;
            margin: 2px;
            padding: 6px 10px;
        }
    }
    .inathelper-selected {
        outline: 4px solid var(--highlight-color, #FF6600);
        outline-offset: -4px;
    }
    .ObservationsGridItem.inathelper-selected {
        box-shadow: 0 0 0 6px var(--highlight-color, #FF6600);
    }
    #enable-bulk-mode-button {
        box-shadow: 0 2px 5px rgba(0,0,0,0.2);
    }
    #enable-bulk-mode-button:before {
        content: '';
        position: absolute;
        top: -2px;
        left: -2px;
        right: -2px;
        bottom: -2px;
        border: 2px solid white;
        border-radius: 6px;
        z-index: -1;
    }
    .modal-link {
            word-break: break-all;
            color: blue;
            text-decoration: underline;
            cursor: pointer;
        }

    .modal-button {
        margin-top: 10px;
        padding: 5px 10px;
        background-color: #4CAF50;
        color: white;
        border: none;
        border-radius: 3px;
        cursor: pointer;
    }

    .modal-button:hover {
        background-color: #45a049;
    }
    #sort-buttons-container {
        position: absolute;
        top: -30px;
        right: 0;
        z-index: 10002;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.15s ease;
    }
    /* Reveal the rarely-used sort/edit/set controls only when the gear menu is
       open (issue #54). The gear itself is hover-revealed. */
    #custom-extension-wrapper.menu-open #sort-buttons-container {
        opacity: 1;
        pointer-events: auto;
    }
    #custom-extension-wrapper #sort-buttons-container {
        width: max-content;
        max-width: calc(100vw - 20px);
        flex-wrap: wrap;
        row-gap: 4px;
    }
    #custom-extension-wrapper:not(.menu-open) #sort-buttons-container {
        visibility: hidden;
    }
    #inathelper-sizing-label, #inathelper-bulk-only {
        background: #fff;
        color: #344054;
        border: 1px solid #a6adb5;
        border-radius: 4px;
        padding: 5px 8px;
        font: 13px/1.3 sans-serif;
        cursor: pointer;
    }
    #inathelper-sizing-label {
        contain: inline-size;
        box-sizing: border-box;
        display: flex;
        gap: 6px;
        align-items: center;
        order: 1;
        margin: 0;
        flex-basis: 100%;
    }
    #inathelper-sizing-label input { margin: 0; }
    #inathelper-bulk-only { white-space: nowrap; }
    #inathelper-bulk-only[aria-pressed="true"] {
        background: #12598b;
        color: #fff;
    }
    #sort-button {
        background-color: rgba(0, 0, 0, 0.1);
        border: none;
        border-radius: 3px;
        padding: 5px 10px;
        cursor: pointer;
        font-size: 14px;
        display: flex;
        align-items: center;
    }
    #sort-button:hover {
        background-color: rgba(0, 0, 0, 0.2);
    }
    #sort-button::after {
        content: '▼';
        margin-left: 5px;
        font-size: 10px;
    }
    #sort-dropdown {
        display: none;
        position: absolute;
        bottom: 100%;
        right: 0;
        background-color: white;
        border: 1px solid #ccc;
        border-radius: 3px;
        box-shadow: 0 -2px 5px rgba(0,0,0,0.1);
        padding: 5px 0;
        margin-bottom: 5px;
    }
    #sort-dropdown button {
        display: block;
        width: 100%;
        padding: 5px 10px;
        text-align: left;
        background: none;
        border: none;
        cursor: pointer;
        white-space: nowrap;
    }
    #sort-dropdown button:hover {
        background-color: #f0f0f0;
    }
`;
document.head.appendChild(style);

function createOrUpdateIdDisplay(id) {
    if (!idDisplay) {
        idDisplay = document.createElement('div');
        idDisplay.id = 'observation-id-display';
        document.body.appendChild(idDisplay);
        updatePositions();
    }
    
    idDisplay.textContent = `Current Observation ID: ${id}`;
    idDisplay.style.display = 'block'; // Ensure it's visible
    
    // Add refresh indicator if it doesn't exist
    if (!idDisplay.querySelector('#refresh-indicator')) {
        const refreshIndicator = document.createElement('span');
        refreshIndicator.id = 'refresh-indicator';
        refreshIndicator.style.marginLeft = '10px';
        idDisplay.appendChild(refreshIndicator);
    }
    
    updateRefreshIndicator();
    
    idDisplay.classList.add('updated');
    setTimeout(() => {
        idDisplay.classList.remove('updated');
    }, 300);
}

window.addEventListener('load', () => {
    debugLog('Window load event fired');
    extractObservationId();
    if (isExplorePage() || location.pathname.startsWith('/observations/identify')) {
        debugLog('Creating bulk action buttons');
        createBulkActionButtons();
        updateSelectedObservations();
        // Add this check
        setTimeout(() => {
            const enableButton = document.getElementById('enable-bulk-mode-button');
            if (enableButton) {
                debugLog('Enable button exists after timeout');
                debugLog('Enable button display:', getComputedStyle(enableButton).display);
                debugLog('Enable button position:', enableButton.style.cssText);
            } else {
                debugLog('Enable button not found after timeout');
            }
        }, 1000);
    } else if (window.location.pathname.match(/^\/observations\/\d+/)) {
        debugLog('On individual observation page');
        const observationId = window.location.pathname.split('/').pop();
        debugLog('Observation ID from URL:', observationId);
        currentObservationId = observationId;
        createOrUpdateIdDisplay(observationId);
    }
    if (!currentObservationId && !isExplorePage()) {
        createOrUpdateIdDisplay('None');
    }
    createDynamicButtons();
});


function updateRefreshIndicator(indicator = document.getElementById('refresh-indicator')) {
    if (indicator) {
        indicator.textContent = refreshEnabled ? 'Refresh On' : 'Refresh Off';
        indicator.style.backgroundColor = refreshEnabled ? 'rgba(0, 255, 0, 0.7)' : 'rgba(255, 0, 0, 0.7)';
    }
}

async function updateQualityMetrics(observationId) {
    try {
        const jwt = await getJWT();
        if (!jwt) {
            console.error('No JWT found');
            return;
        }

        const qualityMetricsUrl = `${API_URL}/observations/${observationId}/quality_metrics?ttl=-1`;
        const response = await safeFetch(qualityMetricsUrl, {
            headers: {
                'Authorization': `Bearer ${jwt}`
            }
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        updateQualityMetricsUI(data.results);
    } catch (error) {
        console.error('Error fetching quality metrics:', error);
    }
}


function updateQualityMetricsUI(metrics) {
    const qualityContainer = document.querySelector('.quality_assessment');
    if (!qualityContainer) return;

    metrics.forEach(metric => {
        if (metric.metric === 'needs_id') return; // Skip the needs_id metric

        const metricElement = qualityContainer.querySelector(`[data-metric="${metric.metric}"]`);
        if (metricElement) {
            metricElement.classList.toggle('assessed', metric.agree);
            const icon = metricElement.querySelector('.fa');
            if (icon) {
                icon.classList.toggle('fa-check-circle', metric.agree);
                icon.classList.toggle('fa-circle-o', !metric.agree);
            }
        }
    });
}


function clearObservationId() {
    currentObservationId = null;
    if (idDisplay) {
        idDisplay.textContent = 'Current Observation ID: None';
    }
    debugLog('Observation ID cleared');
}

// Resolve all prompts before any writes. Cancelling a later prompt must not
// leave earlier buttons applied, or mutate values on the saved buttons.
async function resolveActionPrompts(actions) {
    const resolved = [];
    for (const action of actions) {
        if (action.type !== 'observationField' || !action.promptForValue) {
            resolved.push(action);
            continue;
        }
        const input = await showFieldPromptModal(action.fieldName, action.fieldDatatype || '',
            action.fieldAllowedValues || '', action.displayValue || action.fieldValue || '');
        if (!input) return null;
        resolved.push({ ...action, fieldValue: input.value, displayValue: input.displayValue, promptForValue: false });
    }
    return resolved;
}

async function performActions(actions, expectedId) {
    const observationId = await ensureCorrectObservationId();
    if (expectedId && expectedId !== observationId) {
        displayWarning('Observation changed. No actions were applied.');
        return [];
    }
    if (!observationId) {
        alert('Please open an observation before using this button.');
        return [];
    }

    actions = await resolveActionPrompts(actions);
    if (!actions) return [];
    if (actionTarget() !== observationId) {
        displayWarning('Observation changed. No actions were applied.');
        return [];
    }

    // Get original states BEFORE actions
    const originalStates = await handleFollowAndReviewPrevention(observationId, actions, []);

    const results = [];
    try {
        const addedTags = [];
        for (const action of actions) {
            const result = await performSingleAction(action, observationId, addedTags);
            results.push(result);
        }

        // Now check and restore states using our stored original states
        await handleStateRestoration(observationId, actions, results, originalStates);

    } catch (error) {
        console.error('Error in performActions:', error);
        alert(`Error performing actions: ${error.message}`);
    }

    if (results.some((result, index) => changesGridMetadata(actions[index].type, result))) {
        gridInfo.invalidate([observationId], REFRESH_SETTLE_MS);
    }
    return results;
}

function changesGridMetadata(type, result) {
    return result?.success && !result.noActionNeeded && result.reason !== 'safe_mode_skip' &&
        ['annotation', 'observationField', 'copyObservationField'].includes(type);
}

function showFieldPromptModal(fieldName, fieldDatatype, fieldAllowedValues, defaultValue) {
    return new Promise((resolve) => {
        // Use <dialog> with showModal() for browser-native focus trapping and top-layer rendering
        const dialog = document.createElement('dialog');
        dialog.style.cssText = `
            border: none; padding: 0; background: transparent;
            width: 100vw; height: 100vh; max-width: 100vw; max-height: 100vh;
            display: flex; justify-content: center; align-items: center;
        `;

        const modalContent = document.createElement('div');
        modalContent.style.cssText = `
            background-color: white; padding: 20px; border-radius: 8px;
            min-width: 400px; max-width: 600px;
            box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
            font-family: sans-serif; font-size: 14px; color: #333;
        `;

        const title = document.createElement('h3');
        title.textContent = `Enter value for "${fieldName}"`;
        title.style.cssText = 'margin: 0 0 15px 0; font-size: 16px;';
        modalContent.appendChild(title);

        const inputContainer = document.createElement('div');
        inputContainer.style.cssText = 'margin-bottom: 15px; position: relative;';

        let inputElement;
        let suggestionsVisible = false;

        const inputStyle = `
            width: 100%; padding: 8px; border: 1px solid #ccc;
            border-radius: 4px; font-size: 14px; box-sizing: border-box;
            font-family: sans-serif; color: #333; background: white;
        `;

        if (fieldDatatype === 'taxon') {
            inputElement = document.createElement('input');
            inputElement.type = 'text';
            inputElement.value = defaultValue || '';
            inputElement.placeholder = 'Search for a taxon...';
            inputElement.style.cssText = inputStyle;
            inputElement.dataset.taxonId = '';

            const suggestionContainer = document.createElement('div');
            suggestionContainer.style.cssText = `
                position: absolute; top: 100%; left: 0; right: 0;
                background: white; border: 1px solid #ccc; border-radius: 4px;
                max-height: 300px; overflow-y: auto; display: none;
                margin-top: 2px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);
            `;
            inputContainer.appendChild(suggestionContainer);

            let debounceTimeout;
            inputElement.addEventListener('input', () => {
                inputElement.dataset.taxonId = '';
                clearTimeout(debounceTimeout);
                const query = inputElement.value.trim();
                if (query.length < 2) {
                    suggestionContainer.style.display = 'none';
                    suggestionContainer.innerHTML = '';
                    suggestionsVisible = false;
                    return;
                }
                debounceTimeout = setTimeout(async () => {
                    try {
                        const taxa = await lookupTaxon(query, 10);
                        suggestionContainer.innerHTML = '';
                        if (taxa.length === 0) {
                            suggestionContainer.style.display = 'none';
                            suggestionsVisible = false;
                            return;
                        }
                        taxa.forEach(taxon => {
                            const item = document.createElement('div');
                            item.style.cssText = `
                                display: flex; align-items: center; padding: 8px;
                                cursor: pointer; border-bottom: 1px solid #eee;
                            `;
                            item.addEventListener('mouseenter', () => item.style.backgroundColor = '#f0f0f0');
                            item.addEventListener('mouseleave', () => item.style.backgroundColor = 'white');

                            if (taxon.default_photo?.square_url) {
                                const img = document.createElement('img');
                                img.src = taxon.default_photo.square_url;
                                img.style.cssText = 'width: 48px; height: 48px; object-fit: cover; margin-right: 10px; border-radius: 4px;';
                                img.onerror = () => img.style.display = 'none';
                                item.appendChild(img);
                            }

                            const nameDiv = document.createElement('div');
                            nameDiv.style.cssText = 'flex: 1;';
                            if (taxon.preferred_common_name) {
                                nameDiv.innerHTML = `<div style="font-weight:bold;">${escapeHtml(taxon.preferred_common_name)}</div><div style="color:#666;font-style:italic;">${escapeHtml(taxon.name)}</div>`;
                            } else {
                                nameDiv.innerHTML = `<div style="font-style:italic;">${escapeHtml(taxon.name)}</div>`;
                            }
                            item.appendChild(nameDiv);

                            item.addEventListener('click', () => {
                                const displayName = taxon.preferred_common_name
                                    ? `${taxon.preferred_common_name} (${taxon.name})`
                                    : taxon.name;
                                inputElement.value = displayName;
                                inputElement.dataset.taxonId = taxon.id;
                                suggestionContainer.style.display = 'none';
                                suggestionContainer.innerHTML = '';
                                suggestionsVisible = false;
                            });
                            suggestionContainer.appendChild(item);
                        });
                        suggestionContainer.style.display = 'block';
                        suggestionsVisible = true;
                    } catch (error) {
                        console.error('Error fetching taxa for prompt modal:', error);
                        suggestionContainer.style.display = 'none';
                        suggestionsVisible = false;
                    }
                }, 300);
            });
        } else if (fieldAllowedValues && fieldAllowedValues.trim()) {
            inputElement = document.createElement('select');
            inputElement.style.cssText = inputStyle;
            const emptyOpt = document.createElement('option');
            emptyOpt.value = '';
            emptyOpt.textContent = '-- Select --';
            inputElement.appendChild(emptyOpt);
            fieldAllowedValues.split('|').map(v => v.trim()).filter(v => v).forEach(val => {
                const opt = document.createElement('option');
                opt.value = val;
                opt.textContent = val;
                if (val === defaultValue) opt.selected = true;
                inputElement.appendChild(opt);
            });
        } else {
            inputElement = document.createElement('input');
            inputElement.value = defaultValue || '';
            inputElement.style.cssText = inputStyle;
            switch (fieldDatatype) {
                case 'numeric': inputElement.type = 'number'; break;
                case 'date': inputElement.type = 'date'; break;
                case 'datetime': inputElement.type = 'datetime-local'; break;
                case 'time': inputElement.type = 'time'; break;
                default: inputElement.type = 'text'; break;
            }
        }

        inputContainer.insertBefore(inputElement, inputContainer.firstChild);
        modalContent.appendChild(inputContainer);

        const buttonContainer = document.createElement('div');
        buttonContainer.style.cssText = 'display: flex; justify-content: flex-end; gap: 10px;';

        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = 'Cancel';
        cancelBtn.style.cssText = 'padding: 8px 16px; border: 1px solid #ccc; border-radius: 4px; background: #f5f5f5; cursor: pointer; font-size: 14px;';

        const okBtn = document.createElement('button');
        okBtn.textContent = 'OK';
        okBtn.style.cssText = 'padding: 8px 16px; border: 1px solid #4caf50; border-radius: 4px; background: #4caf50; color: white; cursor: pointer; font-size: 14px;';

        buttonContainer.appendChild(cancelBtn);
        buttonContainer.appendChild(okBtn);
        modalContent.appendChild(buttonContainer);

        dialog.appendChild(modalContent);

        // Add backdrop style
        const backdropStyle = document.createElement('style');
        backdropStyle.textContent = `dialog::backdrop { background-color: rgba(0, 0, 0, 0.5); }`;
        dialog.appendChild(backdropStyle);

        document.body.appendChild(dialog);
        dialog.showModal(); // Browser-native modal with focus trap and top-layer rendering

        // Click outside modal content to dismiss
        dialog.addEventListener('click', (e) => {
            if (e.target === dialog) { cleanup(); resolve(null); }
        });

        setTimeout(() => inputElement.focus(), 50);

        const cleanup = () => {
            dialog.close();
            dialog.remove();
        };

        const submit = () => {
            if (fieldDatatype === 'taxon') {
                const taxonId = inputElement.dataset.taxonId;
                const displayValue = inputElement.value.trim();
                if (!taxonId && !displayValue) { cleanup(); resolve(null); return; }
                cleanup();
                resolve({ value: taxonId || displayValue, displayValue: displayValue });
            } else {
                const value = inputElement.value.trim();
                if (!value) { cleanup(); resolve(null); return; }
                cleanup();
                resolve({ value: value, displayValue: value });
            }
        };

        dialog.addEventListener('keydown', (e) => {
            if (e.isComposing || (e.target === cancelBtn && e.key === 'Enter')) return;
            if (e.repeat && e.key === 'Enter') {
                e.preventDefault();
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                cleanup();
                resolve(null);
            } else if (e.key === 'Enter' && !suggestionsVisible) {
                e.preventDefault();
                submit();
            }
        });

        // Native dialog cancel event (Escape key)
        dialog.addEventListener('cancel', (e) => {
            e.preventDefault();
            cleanup();
            resolve(null);
        });

        cancelBtn.addEventListener('click', () => { cleanup(); resolve(null); });
        okBtn.addEventListener('click', submit);
    });
}

async function performSingleAction(action, observationId, addedTags, checkedField, trace) {
    switch (action.type) {
        case 'follow':
            const followState = await makeAPIRequest(`/observations/${observationId}/subscriptions`);
            const isCurrentlyFollowed = followState.results && followState.results.length > 0;
            const shouldBeFollowed = action.follow === 'follow';
            
            if (isCurrentlyFollowed === shouldBeFollowed) {
                debugLog(`Observation ${observationId} already in desired follow state:`, shouldBeFollowed);
                return { success: true, noActionNeeded: true, message: 'Already in desired state' };
            }
            
            return toggleFollowObservation(observationId, shouldBeFollowed);
        case 'reviewed':
            return markObservationReviewed(observationId, action.reviewed === 'mark'); // Pass true for "mark as reviewed"
        case 'withdrawId':
            try {
                const currentUserId = await getCurrentUserId();
                debugLog('Looking up current user ID:', currentUserId);
                
                // Get current identification so we can store it for undo
                const response = await makeAPIRequest(`/observations/${observationId}`);
                const observation = response.results[0];
                const userIdentifications = observation.identifications
                    .filter(id => id.user.id === currentUserId && id.current)
                    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
                
                const currentIdentification = userIdentifications[0];
                if (!currentIdentification) {
                    return { success: false, error: 'No active identification found to withdraw' };
                }
        
                // Withdraw the identification by setting current to false
                await makeAPIRequest(`/identifications/${currentIdentification.uuid}`, {
                    method: 'PUT',
                    body: JSON.stringify({ current: false })
                });
                
                return { 
                    success: true, 
                    identificationUUID: currentIdentification.uuid,
                    taxonId: currentIdentification.taxon.id,
                    taxonName: currentIdentification.taxon.name
                };
            } catch (error) {
                console.error('Error withdrawing identification:', error);
                return { success: false, error: safeErrorString(error) };
            }
            case 'observationField':
                // Check if value is identical before calling addObservationField ---
                const existingValueDetails = checkedField === undefined
                    ? await getFieldValueDetails(observationId, action.fieldId) : checkedField;
                const existingValue = existingValueDetails ? (existingValueDetails.displayValue || existingValueDetails.value) : null;
                const proposedValue = action.fieldValue; // This is the ID for taxon, or direct value for others
                const proposedDisplayValue = action.displayValue || action.fieldValue; // This is for comparison with displayValue
    
                // Compare intelligently:
                // If existingValueDetails has displayValue (it's a resolved taxon), compare with proposedDisplayValue.
                // Otherwise, compare proposedValue (which could be a taxon ID) with existingValueDetails.value (raw value).
                let isIdentical = false;
                if (existingValueDetails && existingValueDetails.displayValue) {
                    // This means existing is a resolved taxon, compare with the proposed display name
                    isIdentical = existingValueDetails.displayValue === proposedDisplayValue;
                } else if (existingValueDetails) {
                    // Existing is not a resolved taxon, or proposed is not a taxon from autocomplete
                    // Compare raw values. Note: action.fieldValue might be a taxon ID if it wasn't from autocomplete.
                    isIdentical = existingValueDetails.value === proposedValue;
                     // Special check if existing is a number (likely taxon ID) and proposed is a string that might be that ID
                    if (!isIdentical && typeof existingValueDetails.value === 'number' && typeof proposedValue === 'string' && existingValueDetails.value.toString() === proposedValue) {
                        isIdentical = true;
                    }
                }
    
    
                if (existingValue !== null && isIdentical) {
                    debugLog(`Observation Field ${action.fieldName} for obs ${observationId} already has value "${proposedDisplayValue}". Skipping API call.`);
                    return { 
                        success: true, 
                        message: 'Value already set to the desired value.', 
                        noActionNeeded: true, // Add a flag to indicate no API call was made
                        fieldId: action.fieldId // For summarization
                    };
                }
                return addObservationField(observationId, action.fieldId, action.fieldValue);       case 'copyObservationField':
            const sourceValue = await getObservationFieldValue(observationId, action.sourceFieldId);
            if (sourceValue === null) {
                console.error(`Failed to copy field: source value is null for observation ${observationId}, field ${action.sourceFieldId}`);
                return { success: false, error: 'Source field value is null' };
            }
            return addObservationField(observationId, action.targetFieldId, sourceValue);    
        case 'annotation':
            if (action.disagree) {
                const disagreeResult = await disagreeWithAnnotation(observationId, action.annotationField, action.annotationValue);
                return { ...disagreeResult, annotationVoteUUID: disagreeResult.uuid, disagree: true };
            }
            const annotationResult = await addAnnotation(observationId, action.annotationField, action.annotationValue);
            return { ...annotationResult, annotationUUID: annotationResult.uuid };
        case 'addToProject':
            try {
                const result = await performProjectAction(observationId, action.projectId, action.remove);
                
                // For single actions, still display warnings:
                if (result.requiresWarning) {
                    displayWarning(`Observation ${observationId}: ${result.message}`);
                }

                // Show warning for not_in_project if the user might have selected the wrong project
                if (result.reason === 'not_in_project') {
                    displayWarning(`This observation isn't in that project - please make sure you've selected the correct project.`);
                }

                if (result.noActionNeeded) {
                    debugLog(`No action needed for observation ${observationId}: ${result.message}`);
                }

                return result;
            } catch (error) {
                console.error('Error in project action:', error);
                return { success: false, error: safeErrorString(error) };
            }
        case 'addComment':
            const commentResult = await addComment(observationId, action.commentBody);
            return { ...commentResult, commentUUID: commentResult.uuid };
        case 'addTaxonId':
            const idResult = await addTaxonId(observationId, action.taxonId, action.comment, action.disagreement, trace);
            return {
                ...idResult,
                identificationUUID: idResult.identificationUUID
            };
        case 'agreeId':
            return agreeWithObservation(observationId, action.agreeTarget);
        case 'qualityMetric':
            return handleQualityMetricAPI(observationId, action.metric, action.vote);
        case 'addToList':
            return addOrRemoveObservationFromList(observationId, action.listId, action.remove);
        case 'addTag':
            return addTag(observationId, action.tagText, addedTags);
        default:
            // Return a proper failure object rather than undefined — a bare
            // Promise.resolve() resolves to undefined, and the bulk loop then throws
            // a cryptic "Cannot read properties of undefined (reading 'success')".
            // This usually means the content script is stale (reload the extension +
            // refresh the page after adding a new action type).
            console.warn(`Unknown action type: ${action.type}`);
            return { success: false, error: `Unknown action type: ${action.type}` };
    }
}


function displayWarning(message) {
    const warningDiv = document.createElement('div');
    warningDiv.style.cssText = `
        position: fixed;
        bottom: 10px;
        right: 10px;
        background-color: #ffcc00;
        color: #000;
        padding: 10px;
        border-radius: 5px;
        box-shadow: 0 2px 5px rgba(0,0,0,0.2);
        z-index: 10000;
        max-width: 420px;
        white-space: pre-wrap;
        overflow-wrap: break-word;
    `;
    warningDiv.textContent = message;

    document.body.appendChild(warningDiv);

    // Auto-remove the warning after 5 seconds
    setTimeout(() => {
        document.body.removeChild(warningDiv);
    }, 5000);
}

async function getObservationFieldValue(observationId, fieldId) {
    try {
        const response = await makeAPIRequest(`/observations/${observationId}`);
        if (response.results && response.results[0]) {
            const ofv = response.results[0].ofvs.find(ofv => ofv.field_id === parseInt(fieldId));
            return ofv ? ofv.value : null;
        }
        return null;
    } catch (error) {
        console.error(`Error fetching observation field value: ${error}`);
        return null;
    }
}

function generateUndoRecord(preliminaryUndoRecord, results, overwrittenValues) {
    let finalUndoRecord = {...preliminaryUndoRecord};
    finalUndoRecord.observations = {};
    finalUndoRecord.overwrittenValues = overwrittenValues; // Store overwritten values

    results.forEach(result => {
        if (result.success && !result.noActionNeeded) {
            const observationId = result.observationId;
            if (preliminaryUndoRecord.observations[observationId]?.undoActions.length) {
                finalUndoRecord.observations[observationId] = preliminaryUndoRecord.observations[observationId];
                // Add overwritten values info if it exists
                if (overwrittenValues[observationId]) {
                    finalUndoRecord.observations[observationId].overwrittenValues = 
                        overwrittenValues[observationId];
                }
                debugLog(`Undo record for observation ${observationId}:`, 
                    finalUndoRecord.observations[observationId]);
            }
        }
    });

    finalUndoRecord.affectedObservationsCount = Object.keys(finalUndoRecord.observations).length;
    debugLog('Final undo record:', finalUndoRecord);
    
    return finalUndoRecord;
}

function refreshObservation() {
    debugLog('refreshObservation called');
    return new Promise((resolve, reject) => {
        const logState = {
            url: window.location.href,
            readyState: document.readyState,
            refreshEnabled,
            currentObservationId,
            userAgent: navigator.userAgent,
            screenWidth: window.innerWidth,
            screenHeight: window.innerHeight,
            timeStamp: new Date().toISOString()
        };
        debugLog('Refresh attempt state:', logState);

        if (!refreshEnabled || !currentObservationId) {
            debugLog('Refresh not enabled or no current observation ID');
            resolve();
            return;
        }

        if (window.location.pathname.match(/^\/observations\/\d+/)) {
            debugLog('On individual observation page, reloading');
            window.location.reload();
            return;
        }

        const selectors = [
            "#Identify > div > div.mainrow.false.row > div.main-col > div.ObservationsGrid.flowed.false.row",
            ".ObservationsGrid",
            "#Identify .ObservationsGrid",
            "div[data-react-class='ObservationsGrid']"
        ];

        let grid = null;
        for (let selector of selectors) {
            grid = document.querySelector(selector);
            if (grid) {
                debugLog('Grid found with selector:', selector);
                break;
            }
        }

        if (!grid) {
            console.error('Grid not found, logging page structure');
            logPageStructure();
            reject(new Error('Grid not found'));
            return;
        }

        const gridInfo = {
            childCount: grid.childElementCount,
            classes: grid.className,
            id: grid.id,
            rect: grid.getBoundingClientRect()
        };
        debugLog('Grid info:', gridInfo);

        const observationLink = findObservationLink(grid, currentObservationId);
        
        if (observationLink) {
            debugLog('Clicking observation link');
            try {
                observationLink.click();
            } catch (error) {
                console.error('Error clicking observation link:', error);
                reject(error);
                return;
            }

            let modalCheckAttempts = 0;
            const modalCheckInterval = setInterval(() => {
                modalCheckAttempts++;
                const modal = document.querySelector('.ObservationModal');
                if (modal) {
                    debugLog('ObservationModal found after', modalCheckAttempts, 'attempts');
                    clearInterval(modalCheckInterval);
                    resolve();
                } else if (modalCheckAttempts >= 20) { // 2 seconds (100ms * 20)
                    console.error('ObservationModal not found after 2 seconds');
                    clearInterval(modalCheckInterval);
                    reject(new Error('ObservationModal not found after timeout'));
                }
            }, 100);
        } else {
            console.error('Observation not found in grid, rejecting');
            reject(new Error('Observation not found in grid'));
        }
    });
}

function findObservationLink(gridElement, observationId) {
    debugLog('Searching for observation link with ID:', observationId);
    
    const directLink = gridElement.querySelector(`a[href="/observations/${observationId}"]`);
    if (directLink) {
        debugLog('Direct link found');
        return directLink;
    }
    
    const allLinks = gridElement.querySelectorAll('a[href^="/observations/"]');
    debugLog('Total observation links found:', allLinks.length);
    
    for (let link of allLinks) {
        if (link.href.endsWith(observationId)) {
            debugLog('Matching link found:', link.href);
            return link;
        }
    }
    
    console.error('No matching observation link found');
    logLinkDetails(allLinks);
    return null;
}

function logPageStructure() {
    debugLog('Body classes:', document.body.className);
    debugLog('Identify element:', document.getElementById('Identify')?.outerHTML);
    const mainContent = document.querySelector('main');
    debugLog('Main content classes:', mainContent?.className);
    debugLog('Main content child elements:', Array.from(mainContent?.children || []).map(el => ({
        tagName: el.tagName,
        id: el.id,
        className: el.className
    })));
    debugLog('All grid-like elements:', Array.from(document.querySelectorAll('[class*="grid" i], [class*="list" i]')).map(el => ({
        tagName: el.tagName,
        id: el.id,
        className: el.className
    })));
}

function logLinkDetails(links) {
    debugLog('Detailed link information:');
    Array.from(links).forEach((link, index) => {
        debugLog(`Link ${index}:`, {
            href: link.href,
            textContent: link.textContent,
            className: link.className,
            rect: link.getBoundingClientRect()
        });
    });
}


function toggleRefresh() {
    refreshEnabled = !refreshEnabled;
    updateRefreshIndicator();
}

function isValidPageForButtons() {
    const path = window.location.pathname;
    return isExplorePage() || path.includes('/observations/identify') || /^\/observations\/\d+/.test(path);
}

function isVisibleActionButton(button) {
    return button && !button.configurationDisabled && !button.buttonHidden;
}

function createDynamicButtons() {
    debugLog('createDynamicButtons called');
    if (!isValidPageForButtons()) {
        debugLog('Not a valid page for buttons, skipping creation');
        return;
    }

    const currentSet = configurationSets.find(set => set.name === currentSetName);
    if (currentSet && currentSet.buttons) {
        customButtons = currentSet.buttons;
        debugLog('Retrieved customButtons from current set:', customButtons);
        customShortcuts = [];
        resetButtonSelection();
        buttonContainer.innerHTML = ''; // Clear existing buttons

        // Remove any existing sort button container
        const existingSortContainer = document.getElementById('sort-buttons-container');
        if (existingSortContainer) {
            stackResizeObserver.unobserve(existingSortContainer);
            existingSortContainer.remove();
        }

        // Create sort button container
        const sortButtonContainer = document.createElement('div');
        sortButtonContainer.id = 'sort-buttons-container';
        stackResizeObserver.observe(sortButtonContainer);
        sortButtonContainer.style.cssText = `
            z-index: 10002;
            display: flex;
            align-items: center;
        `;
        if (buttonContainer.parentElement) {
            buttonContainer.parentElement.insertBefore(sortButtonContainer, buttonContainer);
        }

        // Add sort button and dropdown
        const sortButtonWrapper = document.createElement('div');
        sortButtonWrapper.style.cssText = `
            position: relative;
            display: inline-block;
        `;

        const sortButton = document.createElement('button');
        sortButton.id = 'sort-button';
        sortButton.innerHTML = getSortButtonText(currentSet.sortMethod || 'default');
        sortButton.title = 'Sort buttons';
        sortButton.style.cssText = `
            background-color: #f0f0f0;
            border: 1px solid #ccc;
            border-radius: 3px;
            padding: 5px 10px;
            font-size: 14px;
            cursor: pointer;
            margin-right: 5px;
        `;
        sortButtonWrapper.appendChild(sortButton);

        const sortDropdown = document.createElement('div');
        sortDropdown.id = 'sort-dropdown';
        sortDropdown.style.cssText = `
            display: none;
            position: absolute;
            background-color: white;
            border: 1px solid #ccc;
            border-radius: 3px;
            box-shadow: 0 2px 5px rgba(0,0,0,0.1);
            padding: 5px 0;
            z-index: 10003;
            min-width: 120px;
            width: 100%;
        `;

        // Build dropdown HTML including custom option if it exists
        let dropdownHTML = `
            <button id="sort-az" class="sort-option">Sort A-Z</button>
            <button id="sort-za" class="sort-option">Sort Z-A</button>
            <button id="sort-new-old" class="sort-option">Sort New-Old</button>
            <button id="sort-old-new" class="sort-option">Sort Old-New</button>
        `;
        // Check for both customOrder and buttonOrder
        if (currentSet.customOrder || currentSet.buttonOrder) {
            dropdownHTML = `
                <button id="sort-custom" class="sort-option">Return to Custom</button>
                <div class="sort-divider"></div>
            ` + dropdownHTML;
        }
        sortDropdown.innerHTML = dropdownHTML;

        sortButtonWrapper.appendChild(sortDropdown);

        // Add Edit Layout button
        createEditLayoutButton();

        // Add CSS for sort options
        const style = document.createElement('style');
        style.textContent = `
            .sort-option {
                display: block;
                width: 100%;
                text-align: left;
                padding: 5px 10px;
                border: none;
                background: none;
                cursor: pointer;
            }
            .sort-option:hover {
                background-color: #f0f0f0;
            }
            .sort-divider {
                height: 1px;
                background-color: #ccc;
                margin: 5px 0;
            }
            #custom-extension-container.edit-mode .button-ph {
                cursor: move;
                box-shadow: 0 0 3px rgba(0,0,0,0.3);
            }
            #custom-extension-container.edit-mode .button-ph:hover {
                transform: scale(1.05);
                transition: transform 0.1s ease-in-out;
            }
            .button-placeholder {
                border: 2px dashed #ccc;
                background-color: #f0f0f0;
                min-width: 100px;
                flex-grow: 1;
                margin: 3px;
                border-radius: 5px;
            }
        `;
        document.head.appendChild(style);

        sortButtonContainer.appendChild(sortButtonWrapper);
        const label = document.createElement('label');
        label.id = 'inathelper-sizing-label';
        label.title = 'Use compact controls on smaller desktop windows';
        const sizing = document.createElement('input');
        sizing.type = 'checkbox';
        sizing.id = 'inathelper-dynamic-sizing';
        sizing.checked = buttonDiv.classList.contains('inathelper-dynamic');
        sizing.onchange = () => {
            applyDynamicSizing(sizing.checked);
            browserAPI.storage.local.set({ identifyDynamicSizing: sizing.checked });
        };
        label.append(sizing, 'Dynamic sizing');
        sortButtonContainer.appendChild(label);
   
        sortButton.addEventListener('click', toggleSortDropdown);
    
        document.getElementById('sort-az')?.addEventListener('click', () => sortButtons('az'));
        document.getElementById('sort-za')?.addEventListener('click', () => sortButtons('za'));
        document.getElementById('sort-new-old')?.addEventListener('click', () => sortButtons('new-old'));
        document.getElementById('sort-old-new')?.addEventListener('click', () => sortButtons('old-new'));
        document.getElementById('sort-custom')?.addEventListener('click', () => sortButtons('custom'));

        // Create set switcher
        createSetSwitcher();

        // Determine how to arrange buttons
        let orderedButtons = [];
        
        if (currentSet.sortMethod === 'custom') {
            // Use saved custom order (check both customOrder and buttonOrder)
            const savedOrder = currentSet.customOrder || currentSet.buttonOrder;
            if (savedOrder) {
                orderedButtons = savedOrder.map(buttonId => 
                    currentSet.buttons.find(c => c.id === buttonId)
                ).filter(Boolean);
            }
        } else if (currentSet.sortMethod && currentSet.sortMethod !== 'custom') {
            // Use sort method
            orderedButtons = currentSet.buttons.slice();
            orderedButtons.sort((a, b) => {
                switch (currentSet.sortMethod) {
                    case 'az':
                        return a.name.localeCompare(b.name);
                    case 'za':
                        return b.name.localeCompare(a.name);
                    case 'new-old':
                        return b.id.localeCompare(a.id);
                    case 'old-new':
                        return a.id.localeCompare(b.id);
                    default:
                        return 0;
                }
            });
        } else {
            // Default to original order
            orderedButtons = currentSet.buttons;
        }

        // Create buttons in determined order
        orderedButtons.forEach(config => {
            if (config && !config.configurationDisabled) {
                createButton(config);
            }
        });

        hasVisibleActions = orderedButtons.some(isVisibleActionButton);
        renderSelection();
        buttonDiv.classList.toggle('empty-set', !hasVisibleActions);
        if (!hasVisibleActions) {
            const placeholder = document.createElement('button');
            placeholder.type = 'button';
            placeholder.id = 'empty-set-placeholder';
            const canSwitchSets = configurationSets.length > 1;
            placeholder.textContent = `No visible actions in “${currentSetName}”. ` +
                (canSwitchSets ? 'Switch configuration set…' : 'Open extension options…');
            placeholder.style.cssText = 'max-width: 280px; padding: 10px; border: 1px dashed #999; border-radius: 5px; background: #fff; color: #444; font-size: 13px; white-space: normal; cursor: pointer;';
            placeholder.onclick = (event) => {
                event.stopPropagation();
                if (!canSwitchSets) {
                    browserAPI.runtime.sendMessage({ action: 'openOptionsPage' });
                    return;
                }
                buttonDiv.classList.add('menu-open');
                gearButton.setAttribute('aria-expanded', 'true');
                const dropdown = document.getElementById('set-switcher-dropdown');
                if (dropdown) dropdown.style.display = 'block';
            };
            buttonContainer.appendChild(placeholder);
        }

        initializeDragAndDrop();
        updatePositions();
    }
    debugLog('All buttons created. Total buttons:', buttonContainer.children.length);
}

function debugButtonCreation(config) {
    debugLog("Debug: Button Creation Start for", config.name);
    debugLog("Button Config:", JSON.stringify(config));

    try {
        // Create a test button
        const testButton = document.createElement('button');
        testButton.textContent = config.name || "Test Button";
        testButton.setAttribute('data-shortcut', formatShortcut(config.shortcut));
        
        // Log button properties
        debugLog("Button Text:", testButton.textContent);
        debugLog("Button Shortcut:", testButton.getAttribute('data-shortcut'));
        
        // Check if the button is valid
        debugLog("Is button valid HTML:", testButton.outerHTML.length > 0);
        
        // Test button visibility
        document.body.appendChild(testButton);
        const isVisible = window.getComputedStyle(testButton).display !== 'none';
        debugLog("Is button visible:", isVisible);
        document.body.removeChild(testButton);

        // Log character codes
        debugLog("Name character codes:", Array.from(config.name || "").map(c => c.charCodeAt(0)));
        debugLog("Shortcut character codes:", Array.from(formatShortcut(config.shortcut) || "").map(c => c.charCodeAt(0)));

        // Check for potential problematic characters
        const problematicChars = /[~!@#$%^&*()]/;
        debugLog("Contains problematic chars in name:", problematicChars.test(config.name || ""));
        debugLog("Contains problematic chars in shortcut:", problematicChars.test(formatShortcut(config.shortcut) || ""));

    } catch (error) {
        console.error("Error in button creation:", error);
    }

    debugLog("Debug: Button Creation End for", config.name);
}

function createEditLayoutButton() {
    const sortButtonContainer = document.getElementById('sort-buttons-container');
    if (!sortButtonContainer) return;

    const editLayoutButton = document.createElement('button');
    editLayoutButton.id = 'edit-layout-button';
    editLayoutButton.textContent = 'Edit Layout';
    editLayoutButton.style.cssText = `
        background-color: #f0f0f0;
        border: 1px solid #ccc;
        border-radius: 3px;
        padding: 5px 10px;
        font-size: 14px;
        cursor: pointer;
        margin-left: 10px;
    `;
    editLayoutButton.onclick = toggleEditMode;
    sortButtonContainer.appendChild(editLayoutButton);
}

let editModeEnabled = false;

function toggleEditMode() {
    resetButtonSelection();
    editModeEnabled = !editModeEnabled;
    const editLayoutButton = document.getElementById('edit-layout-button');
    const container = document.getElementById('custom-extension-container');
    if (!editLayoutButton || !container) return;


    if (editModeEnabled) {
        editLayoutButton.textContent = 'Save Layout';
        editLayoutButton.style.backgroundColor = '#4CAF50'; // Green for save mode
        editLayoutButton.style.color = 'white';
        container.classList.add('edit-mode');
        initializeDragAndDrop(); // Sets up mousedown listener
    } else {
        // This is when "Save Layout" is clicked, transitioning out of edit mode
        editLayoutButton.textContent = 'Edit Layout';
        editLayoutButton.style.backgroundColor = '#f0f0f0'; // Default non-edit style
        editLayoutButton.style.color = 'black';
        container.classList.remove('edit-mode');
        disableDragAndDrop(); // Removes mousedown listener and cleans up
        saveButtonOrder(); // <<< SAVE THE ORDER HERE
    }
}

function createButton(config) {
    debugButtonCreation(config);
    function hasNonASCII(str) {
        return /[^\u0000-\u007f]/.test(str);
    }
    
    debugLog('Button name contains non-ASCII:', hasNonASCII(config.name));
    if (config.shortcut && config.shortcut.key) {
        debugLog('Shortcut key contains non-ASCII:', hasNonASCII(config.shortcut.key));
    }

    let buttonWrapper = document.createElement('div');
    buttonWrapper.classList.add('button-ph');
    buttonWrapper.dataset.buttonId = config.id;
    
    let button = document.createElement('button');
    button.innerText = config.name;
    // Custom size limits can clip the label. Recheck after layout changes.
    button.addEventListener('mouseenter', () => {
        if (button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight) {
            button.title = config.name;
        } else {
            button.removeAttribute('title');
        }
    });
    button.style.width = '100%';
    button.style.height = '100%';
    button.style.border = 'none';
    button.style.borderRadius = '5px';
    button.style.background = 'rgba(0, 0, 0, 0.5)';
    button.style.color = 'white';
    button.style.cursor = 'pointer';
    button.style.transition = 'background-color 0.3s ease';
    buttonWrapper.appendChild(button);
    
    // Create tooltip if shortcut exists
    if (config.shortcut && config.shortcut.key) {
        let tooltip = document.createElement('span');
        tooltip.classList.add('tooltip');
        tooltip.textContent = formatShortcut(config.shortcut);
        buttonWrapper.appendChild(tooltip);
    }
    
    button.onclick = function(e) {
        if (editModeEnabled || applyingSelection || window.isBulkActionSelectionModalOpen) return;
        if (selectingButtons || e.shiftKey) {
            // A disabled Shift-click must never submit an action immediately.
            if (selectionDisabled) return;
            if (!config.buttonHidden) togglePendingButton(this, config);
            return;
        }
        if (actionTarget() === 'bulk') {
            if (!bulkActionModeEnabled) {
                if (bulkActionManuallyHidden) setBulkUiHidden(false);
                enableBulkActionMode();
                displayWarning('Bulk mode enabled. Select observations, then click the action button again.');
                return;
            }
            return applyBulkActionFromShortcut(config);
        }
        runActionButtons([[this, config]]);
    };

    buttonWrapper.style.display = config.buttonHidden ? 'none' : 'inline-block';
    buttonContainer.appendChild(buttonWrapper);
    if (config.shortcut) {
        customShortcuts.push({
            name: config.name,
            key: config.shortcut.key,
            ctrlKey: config.shortcut.ctrlKey,
            shiftKey: config.shortcut.shiftKey,
            altKey: config.shortcut.altKey,
            button: button
        });
    }
    debugLog("Button created and added to DOM:", buttonWrapper.outerHTML);
}

function showButtonOutcome(button, currentButtonConfig, resultsArray, warningsToShow) {
    let allSuccessfulInBatch = true;
    if (!resultsArray.length || resultsArray.length !== currentButtonConfig.actions.length) allSuccessfulInBatch = false;
    let sawDisagreement = false;

    resultsArray.forEach(result => {
        // Succeeded, but only as a downvote of a conflicting annotation —
        // the configured annotation was never added (#59). Flag it so the
        // button flashes amber instead of green; users adding annotations by
        // keyboard shortcut can't see the annotation tab to notice otherwise.
        if (result.success && result.downvotedOnly) {
            sawDisagreement = true;
            // controlledTerms is a hardcoded subset, so an annotation iNat
            // knows but we don't would render as "Unknown". Fall back to the
            // raw id rather than printing that twice in one sentence.
            const nameOr = (valueId) => {
                const n = getAnnotationValueName(result.disagreedAttributeId, valueId);
                return n === 'Unknown' ? `value ${valueId}` : n;
            };
            const attrName = getAnnotationFieldName(result.disagreedAttributeId);
            const existingName = nameOr(result.disagreedValueId);
            const intendedName = nameOr(result.intendedValueId);
            warningsToShow.push(
                `${attrName}: could not add "${intendedName}" because "${existingName}" is already there ` +
                `and isn't yours to replace. Your click was recorded as a downvote of "${existingName}" only.`
            );
        }

        if (!result.success) {
            allSuccessfulInBatch = false;
            // The results modal at the end of the bulk flow surfaces all
            // failures with a clean message; this is just for debug tracing.
            debugLog('Action failed:', safeErrorString(result));

            if (result.action === 'addToProject' || (result.projectId && result.reason)) {
                // Find the original project action config to get the projectName
                const projectActionConfig = currentButtonConfig.actions.find(
                    action => action.type === 'addToProject' && action.projectId === result.projectId
                );
                const displayProjectName = projectActionConfig ? projectActionConfig.projectName : result.projectId;

                if (result.requiresWarning) {
                    warningsToShow.push(`Observation ${result.observationId || currentObservationId}: ${result.message} (Project: "${displayProjectName}")`);
                } else if (result.reason === 'addition_failed_api_logic' || result.reason === 'addition_failed_network_or_http') {
                    let specificApiErrors = "Could not determine specific reason from API.";
                    if (result.message && typeof result.message === 'string') {
                        try {
                            const jsonErrorMatch = result.message.match(/body: (\{.*\})/s);
                            if (jsonErrorMatch && jsonErrorMatch[1]) {
                                const errorBody = JSON.parse(jsonErrorMatch[1]);
                                if (errorBody.error && errorBody.error.original && Array.isArray(errorBody.error.original.errors)) {
                                    specificApiErrors = errorBody.error.original.errors.join('; ');
                                } else if (errorBody.error && typeof errorBody.error === 'string') {
                                    specificApiErrors = errorBody.error;
                                }
                            } else {
                                specificApiErrors = result.message.length > 100 ? result.message.substring(0, 97) + "..." : result.message;
                            }
                        } catch (parseError) {
                            console.warn("Could not parse detailed API error from message for project addition failure:", parseError, result.message);
                            specificApiErrors = result.message.length > 100 ? result.message.substring(0, 97) + "..." : result.message;
                        }
                    }
                    warningsToShow.push(`Obs. ${result.observationId || currentObservationId}: Failed to add to project "${displayProjectName}". Reasons: ${specificApiErrors}`);
                } else if (result.reason === 'not_in_project' && currentButtonConfig.actions.some(a => a.type === 'addToProject' && a.remove && a.projectId === result.projectId)) {
                    warningsToShow.push(`Observation ${result.observationId || currentObservationId}: Not in project "${displayProjectName}", so removal had no effect.`);
                } else if (result.reason === 'already_member' && currentButtonConfig.actions.some(a => a.type === 'addToProject' && !a.remove && a.projectId === result.projectId)) {
                    warningsToShow.push(`Observation ${result.observationId || currentObservationId}: Already a member of project "${displayProjectName}".`);
                }
            } else if (result.error) {
                 warningsToShow.push(`Action failed: ${getCleanErrorMessage(result.error)}`);
            }
        }
    });

    animateButtonResult(button, !allSuccessfulInBatch ? 'failure'
                            : sawDisagreement ? 'warning'
                            : 'success');
    return allSuccessfulInBatch;
}

// Submit one ordered action list so prevention, restoration and refresh happen once.
async function runActionButtons(entries, expectedId) {
    entries.forEach(([button]) => animateButton(button));
    try {
        const actions = entries.flatMap(([, config]) => config.actions);
        const results = await performActions(actions, expectedId);
        const warningsToShow = [];
        let offset = 0;
        let allSuccessfulInBatch = true;
        for (const [button, config] of entries) {
            const end = offset + config.actions.length;
            const success = showButtonOutcome(button, config, results.slice(offset, end), warningsToShow);
            allSuccessfulInBatch = allSuccessfulInBatch && success;
            offset = end;
        }
        if (warningsToShow.length) displayWarning(warningsToShow.join('\n'));
        if (allSuccessfulInBatch && refreshEnabled) {
            refreshObservation().catch(err => console.error('Refresh after actions failed:', err));
        }
    } catch (error) {
        console.error('Error performing actions:', error);
        entries.forEach(([button]) => animateButtonResult(button, false));
        displayWarning('Error: ' + error.message);
    }
}

function formatShortcut(shortcut) {
    if (!shortcut || !shortcut.key) return '';
    let parts = [];
    if (shortcut.ctrlKey) parts.push('Ctrl');
    if (shortcut.shiftKey) parts.push('Shift');
    if (shortcut.altKey) parts.push('Alt');
    parts.push(shortcut.key);
    return parts.join(' + ');
}


window.addEventListener('error', function(event) {
    if (event.error && event.error.message && event.error.message.includes('Extension context invalidated')) {
        debugLog('Extension context invalidated. This is likely due to the extension being reloaded.');
        event.preventDefault(); // Prevent the error from being thrown
    }
});

let draggingElement = null;
let placeholderElement = null; // A simple div, not a clone
let dragOffsetX, dragOffsetY;
// Remove: let buttonPositions = []; // We'll calculate targets differently

function initializeDragAndDrop() {
    if (!editModeEnabled) return;
    const container = document.getElementById('custom-extension-container');
    if (!container) return;

    // Create placeholder once and reuse, or create on demand
    placeholderElement = document.createElement('div');
    placeholderElement.classList.add('button-placeholder'); // Style this appropriately
    // Placeholder style might need to match button-ph dimensions roughly

    onMouseDown = function(e) {
        if (!editModeEnabled) return;
        const buttonWrapper = e.target.closest('.button-ph');
        if (buttonWrapper && e.button === 0) { // Only main mouse button
            e.preventDefault();
            draggingElement = buttonWrapper;
            const rect = draggingElement.getBoundingClientRect();
            placeholderElement.style.height = rect.height + 'px';
            dragOffsetX = e.clientX - rect.left;
            dragOffsetY = e.clientY - rect.top;

            // Style the dragged element
            draggingElement.style.position = 'fixed'; // Or 'absolute' relative to a positioned parent
            draggingElement.style.zIndex = '10001'; // Above other buttons
            draggingElement.style.width = `${rect.width}px`;
            draggingElement.style.height = `${rect.height}px`;
            draggingElement.classList.add('dragging');
            // Initially hide it or move it out of flow, so placeholder can take its spot
            // For fixed positioning, it's already out of flow.

            // Insert placeholder where the element was (or just before it to start)
            // The placeholder's size should be set by CSS to match button-ph
            if (draggingElement.parentNode) {
                 draggingElement.parentNode.insertBefore(placeholderElement, draggingElement);
            }
            
            // Move draggingElement to mouse position
            draggingElement.style.left = `${e.clientX - dragOffsetX}px`;
            draggingElement.style.top = `${e.clientY - dragOffsetY}px`;

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        }
    };

    onMouseMove = function(e) {
        if (!draggingElement) return;
        e.preventDefault();

        draggingElement.style.left = `${e.clientX - dragOffsetX}px`;
        draggingElement.style.top = `${e.clientY - dragOffsetY}px`;

        // Determine where placeholder should go
        let targetElement = null;
        let insertBefore = false;
        const staticButtons = Array.from(container.querySelectorAll('.button-ph:not(.dragging)'));

        for (const staticButton of staticButtons) {
            const rect = staticButton.getBoundingClientRect();
            // Check if mouse is over this static button or in its vicinity
            if (e.clientX >= rect.left && e.clientX <= rect.right &&
                e.clientY >= rect.top && e.clientY <= rect.bottom) {
                
                targetElement = staticButton;
                // If mouse is in the first half of the button's width, insert before, else after
                insertBefore = (e.clientX < rect.left + rect.width / 2);
                break;
            }
        }
        
        // If not directly over a button, find the closest one (simplified)
        // or insert at start/end if near container edges.
        // For now, let's stick to inserting relative to an existing button.
        // If not over any button, placeholder might stay where it is or move to end.

        if (targetElement) {
            if (insertBefore) {
                if (placeholderElement.nextSibling !== targetElement) {
                    targetElement.parentNode.insertBefore(placeholderElement, targetElement);
                }
            } else {
                if (placeholderElement !== targetElement.nextSibling) {
                    targetElement.parentNode.insertBefore(placeholderElement, targetElement.nextSibling);
                }
            }
        } else {
            // If not over any specific button, maybe append placeholder to the end if not already there
            if (placeholderElement.parentNode !== container || container.lastChild !== placeholderElement) {
                //container.appendChild(placeholderElement); // Could cause issues if placeholder is already child
            }
        }
    };

    onMouseUp = function(e) {
        if (!draggingElement) return;
        e.preventDefault();

        if (placeholderElement.parentNode) {
            placeholderElement.parentNode.insertBefore(draggingElement, placeholderElement);
            if (placeholderElement.parentNode === container) { // Only remove if it's our placeholder
                placeholderElement.remove(); 
            }
        } else {
            container.appendChild(draggingElement);
            console.warn("Drag-and-drop: Placeholder lost its parent during onMouseUp.");
        }
        
        draggingElement.classList.remove('dragging');
        draggingElement.style.removeProperty('position');
        draggingElement.style.removeProperty('left');
        draggingElement.style.removeProperty('top');
        draggingElement.style.removeProperty('width');
        draggingElement.style.removeProperty('height');
        draggingElement.style.removeProperty('z-index');

        draggingElement = null;
        // placeholderElement is a persistent div, so we don't nullify it, just ensure it's removed if it was in use
        // If you recreate placeholderElement in onMouseDown, then nullify here:
        // if (placeholderElement && placeholderElement.parentNode) placeholderElement.remove();
        // placeholderElement = null;


        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        
        // --- REMOVED: saveButtonOrder(); --- 
        // Saving will now only happen when "Save Layout" (the toggled editLayoutButton) is clicked.
    };

    container.addEventListener('mousedown', onMouseDown);
}


function disableDragAndDrop() {
    const container = document.getElementById('custom-extension-container');
    
    // Remove event listeners
    if (onMouseDown) {
        container.removeEventListener('mousedown', onMouseDown);
    }
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
    
    // Clean up any dragging elements
    const draggingElement = container.querySelector('.button-ph.dragging');
    if (draggingElement) {
        draggingElement.classList.remove('dragging');
        draggingElement.style.removeProperty('position');
        draggingElement.style.removeProperty('left');
        draggingElement.style.removeProperty('top');
        draggingElement.style.removeProperty('width');
        draggingElement.style.removeProperty('height');
        draggingElement.style.removeProperty('z-index');
    }
    
    // Remove any placeholders
    const placeholder = container.querySelector('.button-placeholder');
    if (placeholder) {
        placeholder.remove();
    }
}


// This existed twice in content.js; the later declaration won, so the earlier one's
// hardening never ran. Scoping and de-duplication are merged in here. The earlier
// copy's sort-button update was NOT merged: it wrote to
// `sortButton.querySelector('span')`, but the button is built with a plain innerHTML
// string and has no span, so that branch silently did nothing.
function saveButtonOrder() {
    // Scope to the container: a stray .button-ph elsewhere in the page (or a leftover
    // drag artifact) must not end up in the persisted order.
    const container = document.getElementById('custom-extension-container');
    if (!container) return;

    // Skip entries with no buttonId and drop duplicates. The unfiltered version
    // persisted `undefined` into customOrder whenever either occurred.
    const order = [];
    const seenIds = new Set();
    container.querySelectorAll('.button-ph').forEach(button => {
        const buttonId = button.dataset.buttonId;
        if (!buttonId) return;
        if (seenIds.has(buttonId)) {
            console.warn('Duplicate buttonId in DOM during saveButtonOrder:', buttonId, '- excluding from saved order.');
            return;
        }
        seenIds.add(buttonId);
        order.push(buttonId);
    });

    browserAPI.storage.local.get('configurationSets', function(data) {
        const sets = data.configurationSets || [];
        const setIndex = sets.findIndex(set => set.name === currentSetName);

        if (setIndex !== -1) {
            sets[setIndex].customOrder = order;  // Save as customOrder instead of buttonOrder
            sets[setIndex].sortMethod = 'custom';

            browserAPI.storage.local.set({ configurationSets: sets }, function() {
                if (browserAPI.runtime.lastError) {
                    console.error('Error saving button order:', browserAPI.runtime.lastError);
                    return;
                }
                debugLog('Custom button order saved for set:', currentSetName, order);

                // Update current set in memory
                if (currentSet) {
                    currentSet.customOrder = order;
                    currentSet.sortMethod = 'custom';
                }

                // Update sort button text
                const sortButton = document.getElementById('sort-button');
                if (sortButton) {
                    sortButton.innerHTML = getSortButtonText('custom');
                }
            });
        }
    });
}


createDynamicButtons();

function createBulkActionButtons() {
    debugLog('Creating bulk action UI wrapper');
    // 1. Create a single parent wrapper for all bulk UI
    const bulkUiWrapper = document.createElement('div');
    bulkUiWrapper.id = 'bulk-ui-wrapper'; // New ID for the wrapper
    bulkUiWrapper.classList.toggle('inathelper-dynamic', buttonDiv.classList.contains('inathelper-dynamic'));
    bulkUiWrapper.style.position = 'fixed';
    bulkUiWrapper.style.zIndex = '10000'; // Collapsed controls stay below the individual actions.
    
    // 2. Create the container for the active bulk mode buttons (as before)
    const bulkButtonContainer = document.createElement('div');
    bulkButtonContainer.id = 'bulk-action-container';
    // No positioning needed here, it will be inside the wrapper
    bulkButtonContainer.style.backgroundColor = 'white';
    bulkButtonContainer.style.padding = '10px';
    // Was `1px solid black`. Kept a background (the panel's text needs one to stay
    // legible over the grid) but softened the outline — at the old top-left position
    // this sat on iNat's white header and was invisible; at bottom-left it reads as a
    // harsh box against the page body (#61).
    bulkButtonContainer.style.border = '1px solid rgba(0,0,0,0.15)';
    bulkButtonContainer.style.borderRadius = '4px';
    bulkButtonContainer.style.boxShadow = '0 1px 4px rgba(0,0,0,0.15)';
    bulkButtonContainer.style.display = 'none'; // Initially hidden

    // 3. Create the "Enable Bulk Action Mode" button (as before)
    const enableBulkModeButton = document.createElement('button');
    enableBulkModeButton.textContent = 'Enable Bulk Action Mode';
    enableBulkModeButton.id = 'enable-bulk-mode-button';
    enableBulkModeButton.classList.add('bulk-action-button');
    enableBulkModeButton.addEventListener('click', enableBulkActionMode);
    // Note: The general .bulk-action-button style is fine, no fixed position needed.

    // 4. Create CSV loader UI
    const csvLoaderContainer = createCSVLoaderUI();

    // 4b. Drag grip so the whole bulk cluster can be moved off the iNat logo (#61).
    // Mirrors the main cluster's grip: hidden at rest, revealed on hover.
    const bulkDragHandle = document.createElement('div');
    bulkDragHandle.id = 'bulk-drag-handle';
    const bulkMoveGrip = document.createElement('span');
    bulkMoveGrip.id = 'bulk-move-grip';
    bulkMoveGrip.textContent = '☰';
    bulkMoveGrip.title = 'Drag to move the bulk controls — releases into the nearest corner';
    bulkDragHandle.appendChild(bulkMoveGrip);

    // 5. Append the grip, button and containers to the new wrapper
    bulkUiWrapper.appendChild(bulkDragHandle);
    bulkUiWrapper.appendChild(enableBulkModeButton);
    bulkUiWrapper.appendChild(bulkButtonContainer);
    bulkUiWrapper.appendChild(csvLoaderContainer);
    setupBulkDragHandle(bulkUiWrapper, bulkMoveGrip);

    // 6. Append the single wrapper to the body
    document.body.appendChild(bulkUiWrapper);

    debugLog('Bulk action UI created');
    updateBulkButtonPosition(); // Position the new wrapper
    applyBulkUiVisibility();    // Respect a persisted "hidden" preference (#61)
}

function createCSVLoaderUI() {
    const container = document.createElement('div');
    container.id = 'csv-loader-container';
    container.style.backgroundColor = 'white';
    container.style.padding = '10px';
    // Softened to match the bulk panel — see the note there (#61).
    container.style.border = '1px solid rgba(0,0,0,0.15)';
    container.style.borderRadius = '4px';
    container.style.boxShadow = '0 1px 4px rgba(0,0,0,0.15)';
    container.style.marginTop = '10px';
    container.style.display = 'none';

    const title = document.createElement('h3');
    title.textContent = 'Load Observations from CSV';
    title.style.margin = '0 0 10px 0';

    const helpText = document.createElement('p');
    helpText.textContent = 'Upload a CSV with observation IDs or URLs (one per line or comma-separated)';
    helpText.style.fontSize = '12px';
    helpText.style.color = '#666';
    helpText.style.margin = '0 0 10px 0';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.csv,.txt';
    fileInput.id = 'csv-file-input';

    const loadButton = createBulkActionButton('Load & Open in Identify', () => {
        const file = fileInput.files[0];
        if (!file) {
            alert('Please select a CSV file');
            return;
        }
        const reader = new FileReader();
        reader.onload = (e) => {
            const text = e.target.result;
            parseCSVObservations(text);
        };
        reader.readAsText(file);
    });

    container.appendChild(title);
    container.appendChild(helpText);
    container.appendChild(fileInput);
    container.appendChild(loadButton);

    const toggleButton = document.createElement('button');
    toggleButton.textContent = 'CSV Loader';
    toggleButton.id = 'csv-loader-toggle';
    toggleButton.classList.add('bulk-action-button');
    toggleButton.addEventListener('click', () => {
        const isHidden = container.style.display === 'none';
        container.style.display = isHidden ? 'block' : 'none';
    });

    const wrapper = document.createElement('div');
    wrapper.appendChild(toggleButton);
    wrapper.appendChild(container);

    return wrapper;
}

function parseCSVObservations(csvText) {
    const lines = csvText.split('\n');
    const ids = [];

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        const parts = trimmed.split(/[,\s]+/);
        for (const part of parts) {
            const cleaned = part.trim().replace(/['"]/g, '');

            // Extract ID from a full observation URL on any iNaturalist Network node
            // (inaturalist.org, inaturalist.ala.org.au, naturalista.uy, argentinat.org,
            // biodiversity4all.org, ...) or accept a bare numeric id below.
            const urlMatch = cleaned.match(/(?:inaturalist|naturalista|argentinat|biodiversity4all)[\w.\-]*\/observations\/(\d+)/i);
            if (urlMatch) {
                ids.push(urlMatch[1]);
            }
            // Or just a plain number
            else if (/^\d+$/.test(cleaned)) {
                ids.push(cleaned);
            }
        }
    }

    if (ids.length === 0) {
        alert('No observation IDs found in CSV');
        return;
    }

    // Remove duplicates
    const uniqueIds = [...new Set(ids)];

    const identifyUrl = `${getIdentifyPageUrl()}&per_page=${uniqueIds.length}&id=${uniqueIds.join(',')}`;

    window.location.href = identifyUrl;
}

function createBulkActionButton(text, onClickFunction) {
    const button = document.createElement('button');
    button.textContent = text;
    button.classList.add('bulk-action-button');
    button.style.margin = '5px';
    button.style.padding = '5px 10px';
    button.addEventListener('click', onClickFunction);
    return button;
}

function enableBulkActionMode() {
    bulkActionModeEnabled = true;
    updateSelectedObservations();
    updateBulkActionButtons();
    const root = document.querySelector(isExplorePage() ? '#main-container' : '.ObservationsGrid');
    if (root) {
        bulkObserver = new MutationObserver(records => {
            if (records.some(r => r.attributeName === 'class' && r.target.matches('[results-grid]'))) {
                updateBulkActionButtons();
            }
            if (records.some(r => (r.target.closest?.('#result-grid, #result-table, #obs, .ObservationsGrid') && r.attributeName !== 'class') ||
                r.target.matches('[results-grid], [results-table], #observations-map'))) {
                updateSelectedObservations();
            }
        });
        bulkObserver.observe(root, {
            childList: true, subtree: true, attributeFilter: ['class', 'href']
        });
    }
}

let bulkObserver;
function disableBulkActionMode() {
    if (selectingButtons) resetButtonSelection();
    bulkObserver?.disconnect();
    lastClickedObservationElementForShiftSelect = null;
    bulkActionModeEnabled = false;
    updateBulkActionButtons();
    // Remove visual selection but keep the IDs in selectedObservations
    document.querySelectorAll('.inathelper-selected').forEach(obs => obs.classList.remove('inathelper-selected'));
}

// The bulk UI used to be anchored to the corner *opposite* the main button
// cluster. With the default cluster position of bottom-right that put it at
// top-left, squarely over the iNaturalist header logo — which is the main way
// people navigate off the identify page (#61). It now has its own independent
// corner, defaulting to bottom-left, moved by dragging its grip rather than by
// Alt+N.
function updateBulkButtonPosition() {
    debugLog('Updating bulk UI wrapper position');
    const bulkUiWrapper = document.getElementById('bulk-ui-wrapper');
    if (!bulkUiWrapper) return;

    bulkUiWrapper.style.top = bulkUiWrapper.style.left = bulkUiWrapper.style.bottom = bulkUiWrapper.style.right = 'auto';

    switch (bulkPosition) {
        case 'top-left':
            bulkUiWrapper.style.top = '10px';
            bulkUiWrapper.style.left = '10px';
            break;
        case 'top-right':
            bulkUiWrapper.style.top = '10px';
            bulkUiWrapper.style.right = '10px';
            break;
        case 'bottom-right':
            bulkUiWrapper.style.bottom = '10px';
            bulkUiWrapper.style.right = '10px';
            break;
        case 'bottom-left':
        default:
            bulkUiWrapper.style.bottom = '10px';
            bulkUiWrapper.style.left = '10px';
            break;
    }
}

// Snap to whichever corner the wrapper's own centre is nearest after a drag.
function nearestCorner(rect) {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const vertical = (rect.top + rect.height / 2) < vh / 2 ? 'top' : 'bottom';
    const horizontal = (rect.left + rect.width / 2) < vw / 2 ? 'left' : 'right';
    return `${vertical}-${horizontal}`;
}

// Drag the bulk UI by its grip; on release it snaps to the nearest corner and
// persists that choice. Free-floating px positions aren't used here (unlike the
// main cluster) because this wrapper changes height a lot as bulk mode and the
// CSV panel open and close, which would strand it off-screen.
function setupBulkDragHandle(bulkUiWrapper, grip) {
    let dragging = false, offsetX = 0, offsetY = 0;

    // Keep the whole wrapper inside the viewport, matching the main cluster's
    // clampButtonToViewport. Measured per-move rather than cached at drag start
    // because the wrapper's height changes if the bulk or CSV panel opens mid-drag.
    function clampBulk(left, top) {
        const rect = bulkUiWrapper.getBoundingClientRect();
        return {
            left: Math.max(0, Math.min(left, Math.max(0, viewportW() - rect.width))),
            top: Math.max(0, Math.min(top, Math.max(0, viewportH() - rect.height)))
        };
    }

    function onMove(e) {
        if (!dragging) return;
        const pos = clampBulk(e.clientX - offsetX, e.clientY - offsetY);
        bulkUiWrapper.style.bottom = bulkUiWrapper.style.right = 'auto';
        bulkUiWrapper.style.left = pos.left + 'px';
        bulkUiWrapper.style.top = pos.top + 'px';
    }

    function onEnd() {
        if (!dragging) return;
        dragging = false;
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onEnd);
        bulkUiWrapper.classList.remove('dragging');
        bulkPosition = nearestCorner(bulkUiWrapper.getBoundingClientRect());
        browserAPI.storage.local.set({ bulkPosition: bulkPosition });
        updateBulkButtonPosition();
    }

    grip.addEventListener('mousedown', function(e) {
        dragging = true;
        const rect = bulkUiWrapper.getBoundingClientRect();
        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;
        bulkUiWrapper.classList.add('dragging');
        e.preventDefault();
        e.stopPropagation();
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onEnd);
    });
}

function isExplorePage() {
    return /^\/observations\/?$/.test(location.pathname);
}

function observationSelector() {
    return isExplorePage()
        ? '#result-grid .observation-grid-cell, #result-table tr.observation, #observations-map #obs .observation'
        : '.ObservationsGridItem';
}

function observationElementId(element) {
    const link = element.querySelector('a[href^="/observations/"]');
    return link?.pathname.match(/^\/observations\/(\d+)\/?$/)?.[1];
}

function getObservationElements() {
    // Explore keeps all three result views mounted under Angular's ng-show.
    return Array.from(document.querySelectorAll(observationSelector()))
        .filter(element => !element.closest('.ng-hide, [hidden]') && observationElementId(element));
}

function updateVisualSelection() {
    getObservationElements().forEach(obsElement => {
        const id = observationElementId(obsElement);
        if (id) {
            if (selectedObservations.has(id)) {
                obsElement.classList.add('inathelper-selected');
            } else {
                obsElement.classList.remove('inathelper-selected');
            }
        }
    });
}

function updateAllSelections() {
    selectedObservations.clear();
    getObservationElements().forEach(obs => {
        if (obs.classList.contains('inathelper-selected')) {
            const observationId = observationElementId(obs);
            if (observationId) {
                selectedObservations.add(observationId);
            }
        }
    });
    debugLog('Updated all selections:', selectedObservations);
}

function selectAllObservations() {
    debugLog('Selecting all observations');
    getObservationElements().forEach(obs => obs.classList.add('inathelper-selected'));
    updateAllSelections();
    updateBulkActionButtons();
    updateModalTitle();
}

function invertSelection() {
    debugLog('Inverting selection');
    getObservationElements().forEach(obs => obs.classList.toggle('inathelper-selected'));
    updateAllSelections();
    updateBulkActionButtons();
    updateModalTitle();
}

document.body.addEventListener('click', (e) => {
    if (bulkActionModeEnabled) {
        const clickedObsElement = e.target.closest(observationSelector());
        if (clickedObsElement && observationElementId(clickedObsElement)) {
            // Allow Ctrl+click (or Cmd+click on Mac) to open the identify modal even in bulk mode
            if (e.ctrlKey || e.metaKey) {
                // Don't prevent default - let the normal click behavior open the modal
                return;
            }

            // Prevent default navigation/action if clicking within the item,
            // as we are capturing the click for selection purposes.
            e.preventDefault();
            e.stopPropagation();

            const observationId = observationElementId(clickedObsElement);
            if (!observationId) {
                console.warn("Could not find observation ID for clicked item.", clickedObsElement);
                return;
            }

            if (e.shiftKey && lastClickedObservationElementForShiftSelect && lastClickedObservationElementForShiftSelect !== clickedObsElement) {
                // --- SHIFT-CLICK LOGIC ---
                const allObsElements = Array.from(getObservationElements()); // Assumes getObservationElements() returns currently visible grid items
                const lastClickedIndex = allObsElements.indexOf(lastClickedObservationElementForShiftSelect);
                const currentIndex = allObsElements.indexOf(clickedObsElement);

                if (lastClickedIndex !== -1 && currentIndex !== -1) {
                    const start = Math.min(lastClickedIndex, currentIndex);
                    const end = Math.max(lastClickedIndex, currentIndex);

                    // Standard shift-click behavior: select everything in the range.
                    // If you want to toggle based on the target's state, that's a different UX.
                    // This implementation ensures all items in the range become selected.
                    for (let i = start; i <= end; i++) {
                        const obsInRange = allObsElements[i];
                        const idInRange = observationElementId(obsInRange);
                        if (idInRange) {
                            if (!selectedObservations.has(idInRange)) { // Add to set if not already there
                                selectedObservations.add(idInRange);
                            }
                            // Visual class is handled by updateVisualSelection later
                        }
                    }
                } else {
                    console.warn("Shift-click: One of the elements not found in current grid items.", 
                                 {lastClicked: lastClickedObservationElementForShiftSelect, current: clickedObsElement });
                    // Fallback to normal toggle for the clicked element if range calculation fails
                    toggleSingleObservationSelection(clickedObsElement, observationId);
                }
            } else {
                // --- NORMAL CLICK LOGIC (single item toggle) ---
                toggleSingleObservationSelection(clickedObsElement, observationId);
            }

            // Update the last clicked element for the *next* potential shift-click
            // Only update if it was a primary click (not part of a range modification that failed)
            if (!e.shiftKey || (lastClickedObservationElementForShiftSelect && lastClickedObservationElementForShiftSelect !== clickedObsElement) ) {
                 lastClickedObservationElementForShiftSelect = clickedObsElement;
            }


            updateVisualSelection(); // Update all visuals based on the selectedObservations set
            updateBulkActionButtons(); // Update button states (e.g., enabled/disabled)
            updateModalTitle();      // Update title of action selection modal if open
            
            debugLog('Selected observations count:', selectedObservations.size);
        }
    }
}, true); // Use capture phase

// Helper function to toggle selection for a single observation
function toggleSingleObservationSelection(element, observationId) {
    if (selectedObservations.has(observationId)) {
        selectedObservations.delete(observationId);
    } else {
        selectedObservations.add(observationId);
    }
    // Visual update will be handled by updateVisualSelection() called by the main handler
}

function updateSelectedObservations() {
    const visibleObservations = new Set(getObservationElements().map(observationElementId));

    const toRemove = [];
    for (const id of selectedObservations) {
        if (!visibleObservations.has(id)) {
            toRemove.push(id);
        }
    }

    toRemove.forEach(id => selectedObservations.delete(id));

    if (bulkActionModeEnabled) updateVisualSelection();
    if (toRemove.length > 0) {
        updateBulkActionButtons();
        updateModalTitle();
        debugLog(`Removed ${toRemove.length} observations from selection due to filter change`);
    }
}


// #84: the UI still says Fetching until the first observation finishes.
// The comparison is a public read, independent of the authenticated batch.
// Never replay the original request, use its IDs, or send its credentials.
async function checkPublicApi(signal) {
    try {
        const response = await fetch(API_BASE + '/v2/observations?per_page=1&fields=(id:!t)', {
            credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
            redirect: 'error', signal
        });
        const status = 'HTTP ' + response.status;
        try {
            await response.text();
            return status + ', body received';
        } catch {
            return status + ', body incomplete';
        }
    } catch {
        return 'network error before headers';
    }
}

function watchBulkStartup(modal, total, actions) {
    const start = performance.now();
    const startedAt = new Date().toISOString();
    const prior = apiActivity(start);
    const elapsed = () => Math.round(performance.now() - start);
    const visibility = () => document.visibilityState + ', browser online ' + navigator.onLine;
    const events = ['0 ms  ' + visibility()];
    let requestNumber = 0;
    let omitted = 0;
    let stage = 'Reading observations';
    let waitingForHeaders = false;
    let stopped = false;
    let outcome = 'Still waiting for first observation';
    let probe = 'Not run';
    let controller, probeTimer, refreshTimer, saveTimer;
    let controls, note, lastSaved;
    let saving = Promise.resolve();

    function trace(event, value, prefix = '') {
        if (stopped) return;
        if (event === 'Reading subscriptions') stage = event;
        if (event === 'Observation batch size') stage = 'Reading observations';
        if (event === 'attempt') waitingForHeaders = true;
        if (['HTTP', 'network error', 'aborted'].includes(event)) waitingForHeaders = false;
        // Preserve the initial read even if many parallel actions follow.
        if (events.length === 48) {
            events.splice(16, 1);
            omitted++;
        }
        events.push(elapsed() + ' ms  ' + prefix + event + (Number.isFinite(value) ? ' ' + value : ''));
        if (controls && !saveTimer) saveTimer = setTimeout(publish, 500);
    }

    // Only fixed labels from the call sites, never an endpoint or an observation ID.
    trace.request = label => {
        if (stopped) return undefined;
        const prefix = 'R' + (++requestNumber) + ' ' + label + ' | ';
        return (event, value) => trace(event, value, prefix);
    };

    function publish() {
        // A stale extension context or a changed page must not interrupt a bulk run.
        try {
            renderReport();
        } catch {
            clearInterval(refreshTimer);
            if (note) note.textContent = 'Could not update this report.';
        }
    }

    function renderReport() {
        clearTimeout(saveTimer);
        saveTimer = null;
        const progress = parseFloat(modal.querySelector('.progress-fill')?.style.width);
        const report = [
            'iNatHelper ' + browserAPI.runtime.getManifest().version + ' | Slow bulk startup',
            'Started ' + startedAt + ' | ' + elapsed() + ' ms elapsed',
            (isExplorePage() ? 'Explore' : 'Identify') + ' | ' + total + ' observations | ' +
                (actions.every(a => a.type === 'addTaxonId') ? 'Taxon ID only' : 'Other or combined actions'),
            'Stage: ' + stage + ' | Bar: ' + (Number.isFinite(progress) ? progress + '%' : 'unknown'),
            'Startup: ' + outcome,
            'Tab: ' + visibility(),
            'Extension API in this tab, 60s before start: ' + prior,
            'Public API comparison: ' + probe,
            'Events (ms from start, requests can overlap)',
            ...events.slice(0, 16),
            ...(omitted ? [omitted + ' intervening events omitted'] : []),
            ...events.slice(16)
        ].join('\n');
        showBulkReport(controls, report);
        // Serialize updates. Respect deletion or replacement by a newer report.
        saving = saving.then(async () => {
            const local = browserAPI.storage.local;
            if (lastSaved && (await local.get('lastBulkStartupReport')).lastBulkStartupReport !== lastSaved) {
                note.textContent = 'This report is no longer saved. Copy it here if needed.';
                return;
            }
            await local.set({ lastBulkStartupReport: report });
            lastSaved = report;
            note.textContent = stopped ? 'Updated report saved in Options under Report an Issue.' :
                'This batch is still running. The report updates here and in Options under Report an Issue.';
        }).catch(() => {
            note.textContent = 'Local storage failed. Copy the report here.';
        });
    }

    function startComparison() {
        const sent = elapsed();
        controller = new AbortController();
        probe = 'Pending at ' + sent + ' ms';
        probeTimer = setTimeout(() => controller.abort(), 10000);
        checkPublicApi(controller.signal).then(result => {
            if (stopped) return;
            clearTimeout(probeTimer);
            probe = (controller.signal.aborted ? 'Timed out' : result) +
                ' in ' + (elapsed() - sent) + ' ms (started at ' + sent + ' ms)';
            publish();
        });
    }

    const onChange = () => trace(visibility());
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('online', onChange);
    window.addEventListener('offline', onChange);
    const timer = setTimeout(() => {
        if (stopped || !modal.isConnected || modal.dataset.cancelled === 'true') return;
        note = document.createElement('p');
        note.setAttribute('role', 'status');
        controls = document.createElement('div');
        modal.querySelector('#bulk-action-status').after(note, controls);
        if (stage === 'Reading observations' && waitingForHeaders && navigator.onLine) startComparison();
        trace('30s threshold, ' + stage);
        publish();
        refreshTimer = setInterval(publish, 60000);
    }, 30000);

    return {
        trace,
        stage(name) {
            stage = name;
            trace(name);
        },
        stop(reason = 'Ended before first observation') {
            if (stopped) return;
            stopped = true;
            clearTimeout(timer);
            clearInterval(refreshTimer);
            clearTimeout(probeTimer);
            document.removeEventListener('visibilitychange', onChange);
            window.removeEventListener('online', onChange);
            window.removeEventListener('offline', onChange);
            if (!controls) return;
            if (controller && probe.startsWith('Pending')) {
                controller.abort();
                probe = 'Stopped when startup ended';
            }
            outcome = modal.dataset.cancelled === 'true' ? 'Cancellation requested' : reason;
            publish();
        }
    };
}

async function executeBulkAction(selectedActionConfig, modal, isCancelledFunc, observationIds = Array.from(selectedObservations), confirmedSafeMode) {
    const totalObservations = observationIds.length;
    let processedObservations = 0;
    const allActionResults = [];
    const skippedObservationsDueToSafeMode = [];
    const overwrittenValues = {}; // This will store actual overwrites { obsId: { fieldName: { oldValue, newValue } } }
    const errorMessages = [];

    // Enhanced cancellation check that looks at modal state
    const checkCancelled = () => {
        return isCancelledFunc() || modal.dataset.cancelled === 'true';
    };

    const safeMode = confirmedSafeMode ?? (await new Promise(resolve =>
        browserAPI.storage.local.get('safeMode', data => resolve(data.safeMode !== false))
    ));

    const progressFill = modal.querySelector('.progress-fill');
    if (progressFill) progressFill.style.width = '0%'; // Ensure progress bar exists

    const statusElement = modal.querySelector('#bulk-action-status');
    const startup = statusElement && watchBulkStartup(modal, totalObservations, selectedActionConfig.actions);

    try {
        const preActionStates = await generatePreActionStates(observationIds, checkCancelled, modal, selectedActionConfig.actions, startup?.trace);

        // Check if cancelled during pre-action state fetch
        if (checkCancelled()) {
            if (modal.parentNode) document.body.removeChild(modal);
            return { results: [], skippedObservations: [], overwrittenValues: {}, errorMessages: [] };
        }

        debugLog('Pre-action states:', preActionStates);

        startup?.stage('Preparing undo');
        const preliminaryUndoRecord = await generatePreliminaryUndoRecord(selectedActionConfig, observationIds, preActionStates, startup?.trace);
        // Prevention check is read-only per obs (subscription / observation GETs
        // when prevent-* options are on, no API calls otherwise). Uses READ concurrency.
        startup?.stage('Checking follow and review settings');
        const preventionStates = {};
        const preventionChecks = await runWithConcurrency(observationIds, BULK_CONCURRENCY, async (observationId) => {
            preventionStates[observationId] = await handleFollowAndReviewPrevention(observationId, selectedActionConfig.actions, [], startup?.trace);
        });
        const failedCheck = preventionChecks.find(check => check?.__error);
        if (failedCheck) throw failedCheck.__error;

        // Tier C: parallelize the per-obs action loop. Each obs's work mutates per-obs
        // slots of shared structures (allActionResults push, preliminaryUndoRecord.observations[id],
        // overwrittenValues[id]) — safe under JS's single-threaded event loop. The per-action
        // inner loop stays sequential because actions for one obs must run in declared order.
        // Cancellation: workers can't break out of runWithConcurrency, so use a shared flag
        // and let in-flight workers drain.
        startup?.stage('Running actions');
        let cancelledMidLoop = false;
        await runWithConcurrency(observationIds, BULK_CONCURRENCY, async (observationId) => {
            if (cancelledMidLoop) return;
            if (checkCancelled()) {
                cancelledMidLoop = true;
                return;
            }

            // Skip observations that don't have pre-action states (failed to fetch)
            if (!preActionStates[observationId]) {
                console.error(`Skipping observation ${observationId} - pre-action state not available`);
                allActionResults.push({
                    observationId,
                    action: 'fetch',
                    success: false,
                    message: 'Failed to fetch observation data from API',
                    error: 'Pre-action state unavailable'
                });
                processedObservations++;
                if (progressFill) await updateProgressBar(progressFill, (processedObservations / totalObservations) * 100);
                startup?.stop('First observation skipped, read failed');
                if (statusElement) statusElement.textContent = `Processing observation ${processedObservations}/${totalObservations}...`;
                return;
            }

            const actualOverwritesForThisObs = {};
            const currentObservationResults = [];
            const addedTags = [];
            const undoObservation = preliminaryUndoRecord.observations[observationId];
            for (const [actionIndex, action] of selectedActionConfig.actions.entries()) {
                if (checkCancelled()) {
                    cancelledMidLoop = true;
                    break;
                }
                try {
                    // Safe Mode protects each field independently (#69).
                    const checkedField = action.type === 'observationField'
                        ? await getFieldValueDetails(observationId, action.fieldId) : undefined;
                    if (safeMode && checkedField) {
                        if (!skippedObservationsDueToSafeMode.includes(observationId)) {
                            skippedObservationsDueToSafeMode.push(observationId);
                        }
                        currentObservationResults.push({
                            observationId,
                            action: action.type,
                            fieldId: action.fieldId,
                            success: false,
                            message: 'Skipped by Safe Mode due to existing value.',
                            reason: 'safe_mode_skip'
                        });
                        continue;
                    }
                    let actionResult;
                    let oldValueForOverwriteReport = null;

                    if (!safeMode && checkedField) {
                        oldValueForOverwriteReport = checkedField.displayValue || checkedField.value;
                    }

                    if (action.type === 'addToProject') {
                        actionResult = await performProjectAction(
                            observationId, 
                            action.projectId, 
                            action.remove
                        );
                        actionResult.projectId = action.projectId; // Ensure projectId is on the result for summarization
                    } else {
                        actionResult = await performSingleAction(action, observationId, addedTags, checkedField, startup?.trace);
                    }
                    // Match by position even when several buttons target the same field.
                    const undoActions = undoObservation?.undoActions || [];
                    const undoAction = undoActions.find(ua => ua.actionIndex === actionIndex);
                    if (undoAction) {
                        if (action.type === 'addToProject') {
                            undoAction.actionApplied = actionResult.success && !actionResult.noActionNeeded;
                            if (actionResult.reason) undoAction.reason = actionResult.reason;
                        } else if (action.type === 'addTag') {
                            undoAction.previousTags = actionResult.previousTags;
                        } else if (action.type === 'addTaxonId' || action.type === 'agreeId') {
                            if (actionResult.identificationUUID) {
                                undoAction.identificationUUID = actionResult.identificationUUID;
                                if (action.type === 'agreeId') undoAction.taxonId = actionResult.taxonId;
                            } else {
                                undoActions.splice(undoActions.indexOf(undoAction), 1);
                            }
                        }

                        // A created annotation is deleted on undo, a vote is withdrawn.
                        if (action.type === 'annotation' && actionResult.success &&
                            !undoAction.uuid) {
                            const voteOnly = !!actionResult.downvotedOnly ||
                                             actionResult.action === 'voted' ||
                                             !!action.disagree;
                            const uuid = actionResult.annotationUUID ||
                                         actionResult.annotationVoteUUID ||
                                         actionResult.uuid || null;
                            undoAction.type = voteOnly ? 'removeAnnotationVote' : 'removeAnnotation';
                            undoAction.uuid = uuid;
                            // A delete with no UUID can't be undone at all; drop the
                            // entry rather than leaving it to fail. (The vote branch
                            // handles a null UUID gracefully as a no-op.)
                            if (!uuid && !voteOnly) {
                                undoActions.splice(undoActions.indexOf(undoAction), 1);
                            }
                        }
                    }

                    let resultForSummary = { ...actionResult, observationId, action: action.type };
                    if (action.type === 'observationField') resultForSummary.fieldId = action.fieldId;
                    // Add other potential differentiators if actions of same type can vary (e.g. annotation field ID)
                    if (action.type === 'annotation') {
                        resultForSummary.annotationField = action.annotationField;
                        resultForSummary.disagree = !!action.disagree;
                    }
                    // Ensure error is also stored as message for consistency with display code
                    if (!actionResult.success && actionResult.error && !actionResult.message) {
                        resultForSummary.message = actionResult.error;
                    }


                    currentObservationResults.push(resultForSummary);

                    // If an OF action succeeded, wasn't skipped (noActionNeeded means values were identical),
                    // and we had an old value (meaning it existed before), and we're in Overwrite Mode,
                    // then record it for the "Values Overwritten" report.
                    if (action.type === 'observationField' && 
                        actionResult.success && 
                        !actionResult.noActionNeeded && 
                        oldValueForOverwriteReport !== null && // This ensures the field actually existed
                        !safeMode) {
                        actualOverwritesForThisObs[action.fieldName || action.fieldId] = {
                            oldValue: oldValueForOverwriteReport,
                            newValue: action.displayValue || action.fieldValue
                        };
                    }

                } catch (error) {
                    console.error(`Error executing action ${action.type} for observation ${observationId}:`, error);
                    const errorMessage = error?.message || (typeof error === 'string' ? error : 'Unknown error');
                    errorMessages.push(`Error processing observation ${observationId} (action: ${action.type}): ${errorMessage}`);
                    currentObservationResults.push({
                        success: false,
                        error: errorMessage,
                        message: errorMessage,
                        observationId,
                        action: action.type,
                        fieldId: action.type === 'observationField' ? action.fieldId : undefined,
                        annotationField: action.type === 'annotation' ? action.annotationField : undefined,
                        disagree: action.type === 'annotation' ? !!action.disagree : undefined
                    });
                }
            }

            if (Object.keys(actualOverwritesForThisObs).length > 0) {
                 overwrittenValues[observationId] = actualOverwritesForThisObs;
            }

            currentObservationResults.forEach((result, index) => { result.actionIndex = index; });
            if (undoObservation) {
                // Only successful writes have an inverse. A tag PUT replaces the
                // whole list, so restore the snapshot from the first write once.
                let savedTags = false;
                undoObservation.undoActions = undoObservation.undoActions.filter(undo => {
                    const result = currentObservationResults[undo.actionIndex];
                    delete undo.actionIndex;
                    if (!result?.success || result.noActionNeeded) return false;
                    if (undo.type !== 'removeTag') return true;
                    if (savedTags || !Array.isArray(undo.previousTags)) return false;
                    savedTags = true;
                    return true;
                });
            }

            const completed = currentObservationResults.filter(r => r.success && !r.noActionNeeded);
            if (completed.length) {
                try {
                    await handleStateRestoration(observationId, selectedActionConfig.actions,
                        completed, preventionStates[observationId]);
                } catch (error) {
                    // A restoration error must not discard already completed writes and undo.
                    errorMessages.push('Could not restore follow/review state for ' + observationId + ': ' + error.message);
                }
            }
            allActionResults.push(...currentObservationResults);

            processedObservations++;
            if (progressFill) await updateProgressBar(progressFill, (processedObservations / totalObservations) * 100);
            startup?.stop('First observation processed');
            if (statusElement) statusElement.textContent = `Processing observation ${processedObservations}/${totalObservations}...`;
        }); // End of runWithConcurrency over observationIds

        if (cancelledMidLoop && statusElement) {
            statusElement.textContent = 'Action cancelled. Processing completed actions...';
        }

        // Diagnostic block — gated behind debugMode; the missing-observation
        // warnings below are kept as console.warn since they indicate a real
        // gap in the undo record that the user should know about.
        debugLog('=== UNDO RECORD DEBUG START ===');
        debugLog('Total observations processed:', observationIds.length);
        debugLog('Total action results:', allActionResults.length);

        const successfulResults = allActionResults.filter(r => r.success && !r.noActionNeeded);
        debugLog('Successful action results:', successfulResults.length);

        gridInfo.invalidate(successfulResults.filter(r => changesGridMetadata(r.action, r))
            .map(r => r.observationId), REFRESH_SETTLE_MS);
        const uniqueSuccessfulObsIds = [...new Set(successfulResults.map(r => r.observationId))];
        debugLog('Unique successful observation IDs:', uniqueSuccessfulObsIds.length, uniqueSuccessfulObsIds);

        const prelimObsIds = Object.keys(preliminaryUndoRecord.observations);
        debugLog('Preliminary undo record observations:', prelimObsIds.length, prelimObsIds);

        const missingFromPrelim = uniqueSuccessfulObsIds.filter(id => !prelimObsIds.includes(id));
        if (missingFromPrelim.length > 0) {
            console.warn('Observations missing from preliminary undo record (had successful actions but won\'t be undoable):', missingFromPrelim);
        }

        const finalUndoRecord = generateUndoRecord(preliminaryUndoRecord, allActionResults, overwrittenValues);

        const finalObsIds = Object.keys(finalUndoRecord.observations);
        debugLog('Final undo record observations:', finalObsIds.length, finalObsIds);

        const missingFromFinal = uniqueSuccessfulObsIds.filter(id => !finalObsIds.includes(id));
        if (missingFromFinal.length > 0) {
            console.warn('Observations missing from final undo record:', missingFromFinal,
                `(successful: ${uniqueSuccessfulObsIds.length}, recorded: ${finalObsIds.length})`);
        }

        debugLog('=== UNDO RECORD DEBUG END ===');

        if (finalObsIds.length) await storeUndoRecord(finalUndoRecord);

        if (modal.parentNode) document.body.removeChild(modal); // remove progress modal

        const { autoRefreshAfterBulk: refreshRequested = false } = await new Promise(resolve =>
            browserAPI.storage.local.get('autoRefreshAfterBulk', resolve)
        );

        const autoRefreshAfterBulk = refreshRequested && uniqueSuccessfulObsIds.length > 0;
        const actionSpecificSummary = summarizeBulkActionOutcomes(allActionResults, selectedActionConfig.actions);
        const resultsModal = createDetailedActionResultsModal(
            actionSpecificSummary,
            selectedActionConfig.name,
            skippedObservationsDueToSafeMode, // Pass the array of IDs skipped by safe mode
            overwrittenValues,
            errorMessages,
            autoRefreshAfterBulk // Pass the refresh setting to the modal
        );
        document.body.appendChild(resultsModal);

        // If auto-refresh is enabled, reload once the grid has actually caught up
        // rather than after a fixed guess — same wait the "Close and Refresh" button
        // uses, so the two paths can't diverge again (#64).
        if (autoRefreshAfterBulk) {
            waitForGridToSettle(uniqueSuccessfulObsIds).then((outcome) => {
                debugLog(`auto-refresh grid settle: ${outcome.reason} after ${outcome.ms}ms`);
                window.location.reload();
            });
        }

        return { results: allActionResults, skippedObservations: skippedObservationsDueToSafeMode, overwrittenValues, errorMessages };
    } catch (error) {
        startup?.stop('Bulk execution error');
        console.error('Error in bulk action execution:', error);
        if(statusElement) statusElement.textContent = `Error: ${error.message}`;
        if (modal.parentNode) document.body.removeChild(modal); // ensure progress modal is removed on error too
        throw error;
    } finally {
        startup?.stop();
    }
}


// chrome.storage.local has a default 10 MB quota. When we exceed it, set() silently
// fails: callback fires, lastError is set, but no record is saved. Trim oldest records
// when approaching the cap and surface any remaining set() failure to the caller.
const UNDO_QUOTA_BYTES = 9 * 1024 * 1024; // leave headroom below the 10 MB default

function storeUndoRecord(undoRecord) {
    return new Promise((resolve, reject) => {
        browserAPI.storage.local.get('undoRecords', function(result) {
            let undoRecords = result.undoRecords || [];
            undoRecords.push(undoRecord);
            // FIFO-evict oldest entries until the serialized payload fits under the cap.
            let evicted = 0;
            while (undoRecords.length > 1 &&
                   JSON.stringify(undoRecords).length > UNDO_QUOTA_BYTES) {
                undoRecords.shift();
                evicted++;
            }
            if (evicted > 0) {
                console.warn(`Undo record storage near quota: evicted ${evicted} oldest record(s) to make room.`);
            }
            browserAPI.storage.local.set({undoRecords: undoRecords}, function() {
                if (chrome.runtime.lastError) {
                    console.error('Failed to store undo record:', chrome.runtime.lastError.message);
                    reject(chrome.runtime.lastError);
                    return;
                }
                debugLog('Undo record stored:', undoRecord);
                debugLog('Total undo records:', undoRecords.length);
                // Notify other tabs about the new undo record
                browserAPI.runtime.sendMessage({action: "undoRecordAdded", record: undoRecord});
                resolve();
            });
        });
    });
}


async function generatePreActionStates(observationIds, checkCancelled, modal, actions = [], trace) {
    debugLog('=== PRE-ACTION STATES DEBUG START ===');
    debugLog('Fetching pre-action states for', observationIds.length, 'observations');
    const preActionStates = {};
    const failedFetches = [];
    const statusElement = modal ? modal.querySelector('#bulk-action-status') : null;
    // isSubscribed is only consulted by the 'follow' branch of generatePreliminaryUndoRecord.
    // Skip the per-obs /subscriptions GET when no follow action is configured — annotation,
    // project, field, taxon-id, etc. bulks were paying N serial GETs for unread data.
    const needsSubscriptions = actions.some(a => a.type === 'follow');

    // Retry/backoff on 429 is now handled centrally by makeAPIRequest.
    // Fetch observations in batches using the v2 search endpoint with selective fields.
    // v2 accepts up to 200 IDs per request (matching the identify-page per_page cap), and
    // the selective fields cut payload ~50x vs v1's full-obs response since downstream code
    // only reads id/uuid/identifications/ofvs/project_observations/reviewed_by.
    const batchSize = 200;
    // v2 `:!t` on a complex type only includes the key, not its subfields — verified
    // empirically: `ofvs:!t` returned `[{}]` and `project_observations:!t` omitted
    // the nested `project` object. Enumerate the subfields downstream code actually reads.
    // `annotations` is needed so an annotation action can record the value it is about
    // to replace — without it, undo deletes the new annotation and leaves the
    // observation bare instead of restoring what was there before.
    const fieldsParam = '(id:!t,uuid:!t,identifications:(id:!t,uuid:!t,user:(id:!t),current:!t,taxon:(id:!t,name:!t),created_at:!t),ofvs:(field_id:!t,value:!t),annotations:(uuid:!t,controlled_attribute_id:!t,controlled_value_id:!t,user_id:!t,votes:(user_id:!t,vote_flag:!t)),project_observations:(project:(id:!t)),reviewed_by:!t)';
    const encodedFields = encodeURIComponent(fieldsParam);
    for (let i = 0; i < observationIds.length; i += batchSize) {
        // Check for cancellation
        if (checkCancelled && checkCancelled()) {
            debugLog('Pre-action state fetch cancelled by user');
            if (statusElement) statusElement.textContent = 'Cancelled';
            break;
        }

        const batch = observationIds.slice(i, i + batchSize);
        const idsParam = batch.join(',');

        if (statusElement) {
            statusElement.textContent = `Fetching observation data (${Math.min(i + batchSize, observationIds.length)}/${observationIds.length})...`;
        }

        try {
            // Fetch all observations in this batch with a single API call
            trace?.('Observation batch size', batch.length);
            const obsData = await makeAPIRequest(`/v2/observations?id=${idsParam}&per_page=${batchSize}&fields=${encodedFields}`, {}, trace?.request('Observation read'));

            trace?.('Observations returned', obsData?.results?.length);
            // Store each observation's data
            for (const obs of obsData.results) {
                preActionStates[obs.id] = obs;
            }

            // Subscription state is only needed for explicit 'follow' actions; skip otherwise.
            if (needsSubscriptions) {
                trace?.('Reading subscriptions');
                for (const id of batch) {
                    if (preActionStates[id]) {
                        try {
                            const subscriptionData = await makeAPIRequest(`/observations/${id}/subscriptions`, {}, trace?.request('Follow lookup'));
                            preActionStates[id].isSubscribed = subscriptionData.results &&
                                subscriptionData.results.length > 0;
                        } catch (error) {
                            console.error(`Error fetching subscription data for observation ${id}:`, error);
                            preActionStates[id].isSubscribed = false;
                        }
                    }
                }
            }

            // Check if any IDs from this batch weren't returned
            const returnedIds = obsData.results.map(obs => obs.id.toString());
            const missingIds = batch.filter(id => !returnedIds.includes(id));
            if (missingIds.length > 0) {
                console.warn('Pre-action fetch: observations not returned by API:', missingIds);
                failedFetches.push(...missingIds);
            }
        } catch (error) {
            trace?.('Observation batch failed');
            console.warn(`Pre-action fetch: failed to fetch batch starting at ${batch[0]}:`, error);
            failedFetches.push(...batch);
        }

        // Update progress
        const progress = Math.min(100, ((i + batchSize) / observationIds.length) * 100);
        updateProgressBar(document.querySelector('.progress-fill'), progress);

        // Add delay between batches (not needed as much with batch fetching, but still good practice)
        if (i + batchSize < observationIds.length) {
            await delay(500); // inter-batch delay; with batchSize=200 normally unreached
        }
    }

    debugLog('Pre-action states fetched for', Object.keys(preActionStates).length, 'observations');
    if (failedFetches.length > 0) {
        console.warn(`Pre-action fetch: failed for ${failedFetches.length} observations — these will not be in the undo record:`, failedFetches);
    }
    debugLog('=== PRE-ACTION STATES DEBUG END ===');

    return preActionStates;
}

function generateUniqueId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

async function generatePreliminaryUndoRecord(action, observationIds, preActionStates, trace) {
    debugLog('Generating preliminary undo record for action:', action.name);
    debugLog('Total observation IDs to process:', observationIds.length);
    debugLog('Pre-action states available:', Object.keys(preActionStates).length);

    let undoRecord = {
        id: generateUniqueId(),
        timestamp: new Date().toISOString(),
        action: action.name,
        observations: {}
    };

    const currentUserId = await getCurrentUserId(trace);
    debugLog('Current user ID:', currentUserId);

    const missingPreActionStates = [];

    for (const observationId of observationIds) {
        if (!preActionStates[observationId]) {
            // Pre-action state missing — observation will not be undoable.
            // Surfaced as a single aggregate warning at the end of the loop.
            missingPreActionStates.push(observationId);
            continue;
        }

        undoRecord.observations[observationId] = {
            undoActions: []
        };

        let currentIdentification; // Declare once, outside of the switch

        for (const [actionIndex, actionItem] of action.actions.entries()) {
            let undoAction;

            switch (actionItem.type) {
                case 'follow':
                    const isCurrentlyFollowed = preActionStates[observationId].isSubscribed;
                    const willBeFollowed = actionItem.follow === 'follow';
                    undoAction = {
                        type: 'follow',
                        alreadyInDesiredState: isCurrentlyFollowed === willBeFollowed,
                        originalState: isCurrentlyFollowed ? 'followed' : 'unfollowed'
                    };
                    debugLog('Follow state for observation', observationId, ':', {
                        current: isCurrentlyFollowed,
                        willBe: willBeFollowed,
                        originalState: undoAction.originalState
                    });
                    break;
                case 'reviewed':
                    // Check if current user is in the reviewed_by array
                    const isCurrentlyReviewed = preActionStates[observationId].reviewed_by &&
                        preActionStates[observationId].reviewed_by.includes(currentUserId);
                    undoAction = {
                        type: 'reviewed',
                        originalState: isCurrentlyReviewed ? 'reviewed' : 'unreviewed'
                    };
                    debugLog(`Original reviewed state for observation ${observationId}:`,
                        isCurrentlyReviewed,
                        'reviewed_by:', preActionStates[observationId].reviewed_by);
                    break;           
                case 'withdrawId':
                    currentIdentification = preActionStates[observationId].identifications
                        .filter(id => id.user.id === currentUserId && id.current)
                        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];

                    if (currentIdentification) {
                        undoAction = {
                            type: 'restoreIdentification',
                            identificationUUID: currentIdentification.uuid
                        };
                    }
                    break;
                case 'observationField':
                    undoAction = {
                        type: 'updateObservationField',
                        fieldId: actionItem.fieldId,
                        originalValue: preActionStates[observationId].ofvs?.find(ofv => ofv.field_id === parseInt(actionItem.fieldId))?.value
                    };
                    break;
                case 'annotation': {
                    // Record my own pre-existing vote, and its DIRECTION, on every
                    // annotation for this attribute — keyed by annotation uuid.
                    //
                    // Which annotation the action votes on isn't knowable in advance: it
                    // may agree with an identical existing value, or downvote a conflicting
                    // one, and a multivalued attribute can carry several annotations. So
                    // don't try to predict it — record them all and let undo look up the
                    // uuid it actually voted on.
                    //
                    // Direction matters: a bare "did a vote exist" boolean is not enough.
                    // If the user had downvoted and the action then cast an agree vote,
                    // skipping the undo leaves the flipped vote in place.
                    const myUserId = await getCurrentUserId();
                    const attrId = parseInt(actionItem.annotationField);
                    const annotationsForAttr = (preActionStates[observationId].annotations || [])
                        .filter(a => a.controlled_attribute_id === attrId);
                    const priorVotes = {};
                    if (myUserId) {
                        annotationsForAttr.forEach(a => {
                            const mine = (a.votes || []).find(v => v.user_id === myUserId);
                            if (mine) priorVotes[a.uuid] = mine.vote_flag;
                        });
                    }
                    // Without a user id we cannot tell our votes from anyone else's. Flag
                    // it so undo errs toward leaving votes alone rather than withdrawing
                    // one it may not have created — losing a real vote is worse than an
                    // incomplete undo.
                    const priorVotesKnown = !!myUserId;

                    if (actionItem.disagree) {
                        undoAction = {
                            type: 'removeAnnotationVote',
                            attributeId: actionItem.annotationField,
                            valueId: actionItem.annotationValue,
                            uuid: null, // Filled in after the disagree vote is recorded
                            priorVotes,
                            priorVotesKnown
                        };
                    } else {
                        // If this attribute already carries a different value, the action
                        // will replace it (delete + re-add). Record the old value so undo
                        // can put it back — otherwise undo deletes the new annotation and
                        // leaves the observation with nothing, silently discarding what
                        // the user had before.
                        const priorValueId = annotationsForAttr.length ? annotationsForAttr[0].controlled_value_id : null;
                        undoAction = {
                            type: 'removeAnnotation',
                            attributeId: actionItem.annotationField,
                            valueId: actionItem.annotationValue,
                            uuid: null, // Filled in after the action is performed
                            // null when there was nothing there, or when the existing value
                            // already matched (nothing was replaced, so nothing to restore).
                            originalValueId: (priorValueId !== null && priorValueId !== parseInt(actionItem.annotationValue))
                                ? priorValueId : null,
                            // The action may resolve to a vote instead of a new annotation
                            // (agree with an identical existing value, or downvote one we
                            // can't replace); the type is corrected after it runs.
                            priorVotes,
                            priorVotesKnown
                        };
                    }
                    break;
                }
                case 'addToProject':
                    try {
                        const isInProject = preActionStates[observationId].project_observations.some(
                            po => po.project.id === parseInt(actionItem.projectId)
                        );

                        if (actionItem.remove) {
                            // Removing from project
                            undoAction = {
                                type: 'removeFromProject',
                                projectId: actionItem.projectId,
                                projectName: actionItem.projectName,
                                remove: !actionItem.remove, // Invert the action for undo
                                alreadyInDesiredState: !isInProject,
                                shouldUndo: isInProject, // We only undo if the original remove was actually applied
                                originalState: isInProject ? 'in_project' : 'not_in_project'
                            };
                        } else {
                            // Adding to project
                            undoAction = {
                                type: 'removeFromProject',
                                projectId: actionItem.projectId,
                                projectName: actionItem.projectName,
                                remove: !actionItem.remove,
                                alreadyInDesiredState: isInProject,
                                shouldUndo: !isInProject, // We only undo if the original add was actually applied
                                originalState: isInProject ? 'in_project' : 'not_in_project'
                            };
                        }
                    } catch (error) {
                        console.error('Error generating undo record for project action:', error);
                        undoAction = { 
                            success: false, 
                            error: safeErrorString(error),
                            projectId: actionItem.projectId,
                            projectName: actionItem.projectName,
                            type: 'removeFromProject'
                        };
                    }
                    break;
                case 'addTaxonId':
                    const userIdentifications = preActionStates[observationId].identifications
                        .filter(id => id.user.id === currentUserId && id.current)
                        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
                    debugLog('User active identifications:', userIdentifications);

                    currentIdentification = userIdentifications[0]; // Assign here without redeclaring
                    debugLog('Current active identification:', currentIdentification);

                    undoAction = {
                        type: 'removeIdentification',
                        taxonId: actionItem.taxonId,
                        identificationUUID: null, // This will be filled in after the action is performed
                        previousIdentificationUUID: currentIdentification ? currentIdentification.uuid : null
                    };
                    debugLog('Generated undo action:', undoAction);
                    break;
                case 'agreeId':
                    // The bulk loop fills in the taxon and identification UUID after posting.
                    currentIdentification = preActionStates[observationId].identifications
                        .filter(id => id.user.id === currentUserId && id.current)
                        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];

                    undoAction = {
                        type: 'removeIdentification',
                        source: 'agree',
                        taxonId: null, // Filled in after the action resolves the community/leading taxon
                        identificationUUID: null, // Filled in after the action is performed
                        previousIdentificationUUID: currentIdentification ? currentIdentification.uuid : null
                    };
                    debugLog('Generated agree undo action:', undoAction);
                    break;
                case 'qualityMetric':
                        undoAction = {
                            type: 'qualityMetric',
                            metric: actionItem.metric,
                            vote: actionItem.vote
                        };
                        debugLog(`Generated undo action for quality metric addition:`, undoAction);
                    break;
                case 'copyObservationField':
                    undoAction = {
                        type: 'updateObservationField',
                        fieldId: actionItem.targetFieldId,
                        originalValue: preActionStates[observationId].ofvs?.find(ofv => ofv.field_id === parseInt(actionItem.targetFieldId))?.value
                    };
                    break;
                case 'addToList':
                    undoAction = {
                        type: 'addToList',
                        listId: actionItem.listId,
                        remove: !actionItem.remove // Invert the remove action for undo
                    };
                    break;
                case 'addTag':
                    undoAction = {
                        type: 'removeTag',
                        tagText: actionItem.tagText,
                        previousTags: null // Will be updated from action result
                    };
                    break;
            }
            if (undoAction) {
                undoRecord.observations[observationId].undoActions.push({ ...undoAction, actionIndex });
            }
        }
    }

    if (missingPreActionStates.length > 0) {
        console.warn(`Undo record: ${missingPreActionStates.length} observations missing from pre-action states (will not be undoable):`, missingPreActionStates);
    }

    debugLog('Generated preliminary undo record with', Object.keys(undoRecord.observations).length, 'observations');
    debugLog('Generated preliminary undo record:', undoRecord);
    return undoRecord;
}





window.addEventListener('popstate', updateSelectedObservations);
window.addEventListener('pushstate', updateSelectedObservations);
window.addEventListener('replacestate', updateSelectedObservations);

function toggleSortDropdown(event) {
    event.stopPropagation();
    const sortButton = event.target;
    const dropdown = document.getElementById('sort-dropdown');
    const isHidden = dropdown.style.display === 'none' || dropdown.style.display === '';
    
    if (isHidden) {
        dropdown.style.display = 'block';
        dropdown.style.width = `${sortButton.offsetWidth}px`; // Match dropdown width to button width

        if (buttonPosition.startsWith('top')) {
            dropdown.style.top = '100%';
            dropdown.style.bottom = 'auto';
        } else {
            dropdown.style.bottom = '100%';
            dropdown.style.top = 'auto';
        }

        dropdown.style.left = '0';
        dropdown.style.right = 'auto';

        document.addEventListener('click', closeSortDropdown);
    } else {
        dropdown.style.display = 'none';
        document.removeEventListener('click', closeSortDropdown);
    }
}

function closeSortDropdown(event) {
    const dropdown = document.getElementById('sort-dropdown');
    const sortButton = document.getElementById('sort-button');
    if (!dropdown.contains(event.target) && event.target !== sortButton) {
        dropdown.style.display = 'none';
        document.removeEventListener('click', closeSortDropdown);
    }
}

function sortButtons(method) {
    const buttons = Array.from(buttonContainer.querySelectorAll('.button-ph'));
    
    if (method === 'custom' && currentSet.customOrder) {
        // Ensure custom order is up to date before sorting
        updateCustomOrderForSet(currentSet);
        
        // Sort buttons according to custom order
        buttons.sort((a, b) => {
            return currentSet.customOrder.indexOf(a.dataset.buttonId) - 
                   currentSet.customOrder.indexOf(b.dataset.buttonId);
        });
    } else {
        buttons.sort((a, b) => {
            switch (method) {
                case 'az':
                    return a.innerText.localeCompare(b.innerText);
                case 'za':
                    return b.innerText.localeCompare(a.innerText);
                case 'new-old':
                    return b.dataset.buttonId.localeCompare(a.dataset.buttonId);
                case 'old-new':
                    return a.dataset.buttonId.localeCompare(b.dataset.buttonId);
            }
        });
    }

    // Reorder buttons in the container
    buttons.forEach(button => buttonContainer.appendChild(button));
    
    // Update sort button text
    const sortButton = document.getElementById('sort-button');
    if (sortButton) {
        sortButton.innerHTML = getSortButtonText(method);
    }
    
    // Save the updated configuration
    browserAPI.storage.local.get('configurationSets', function(data) {
        const sets = data.configurationSets || [];
        const setIndex = sets.findIndex(set => set.name === currentSetName);
        if (setIndex !== -1) {
            sets[setIndex].sortMethod = method;
            if (method === 'custom') {
                sets[setIndex].customOrder = currentSet.customOrder;
            }
            browserAPI.storage.local.set({ configurationSets: sets }, function() {
                debugLog('Sort method and custom order saved for set:', currentSetName, {
                    method,
                    customOrder: method === 'custom' ? currentSet.customOrder : undefined
                });
                // Update current set in memory
                currentSet.sortMethod = method;
            });
        }
    });
    
    document.getElementById('sort-dropdown').style.display = 'none';
}

function getSortButtonText(method) {
    switch (method) {
        case 'az':
            return 'Sort: A-Z';
        case 'za':
            return 'Sort: Z-A';
        case 'new-old':
            return 'Sort: New-Old';
        case 'old-new':
            return 'Sort: Old-New';
        case 'custom':
            return 'Sort: Custom';
        default:
            return 'Sort';
    }
}

function updateCustomOrderForSet(set) {
    if (!set.customOrder || !set.buttons) return false;

    const allButtonIds = new Set(set.buttons.map(button => button.id));
    const originalOrder = [...set.customOrder];

    // Remove non-existent buttons
    set.customOrder = set.customOrder.filter(id => allButtonIds.has(id));

    // Add new buttons to the end
    const missingButtons = Array.from(allButtonIds).filter(id => !set.customOrder.includes(id));
    if (missingButtons.length > 0) {
        set.customOrder = [...set.customOrder, ...missingButtons];
    }

    // Return true if the order changed
    return JSON.stringify(originalOrder) !== JSON.stringify(set.customOrder);
}

browserAPI.storage.onChanged.addListener(function(changes, namespace) {
    if (namespace === 'local') {
        let needsConfigReload = false;
        let configSetsChanged = false;

        if (changes.configurationSets) {
            debugLog("content.js: configurationSets changed in storage.");
            needsConfigReload = true;
            configSetsChanged = true; // Specifically note that the sets array itself changed
        }

        // Listen for the correct key that options.js uses to indicate the active set for content scripts
        if (changes.contentScriptActiveSetName) {
            debugLog("content.js: contentScriptActiveSetName changed to:", changes.contentScriptActiveSetName.newValue);
            needsConfigReload = true;
        }

        // If configurationSets array changed, we might need to update custom orders
        // This logic was in your second listener. We integrate it here.
        if (configSetsChanged) {
            const updatedSets = changes.configurationSets.newValue;
            if (updatedSets) {
                let needsOrderUpdateInStorage = false;
                updatedSets.forEach(set => {
                    // Assuming updateCustomOrderForSet modifies 'set' in place if an update happens
                    // AND returns true if an update was made.
                    if (updateCustomOrderForSet(set)) {
                        needsOrderUpdateInStorage = true;
                    }
                });

                if (needsOrderUpdateInStorage) {
                    // The updatedSets array (which is a copy from the change object)
                    // now has potentially modified customOrder properties. Save it back.
                    browserAPI.storage.local.set({ configurationSets: updatedSets }, function() {
                        if (browserAPI.runtime.lastError) {
                            console.error("content.js: Error saving updated custom orders from storage.onChanged:", browserAPI.runtime.lastError);
                        } else {
                            debugLog('content.js: Updated custom orders in storage after external change.');
                        }
                        // Whether order update save succeeded or failed, or if no update was needed,
                        // we still need to reload based on the new data.
                        if (needsConfigReload) { // Re-check, as needsConfigReload might have been true for other reasons
                           loadConfigurationSets();
                        }
                    });
                    return; // Return here because loadConfigurationSets will be called in the callback
                }
            }
        }

        // If we need a reload (and didn't return early for custom order saving)
        if (needsConfigReload) {
            loadConfigurationSets();
        }

        // Handle other specific, independent changes
        if (changes.buttonPosition) {
            buttonPosition = changes.buttonPosition.newValue;
            // Ensure currentPositionIndex is updated if buttonPosition is a string like 'top-left'
            currentPositionIndex = positions.indexOf(buttonPosition);
            if (currentPositionIndex === -1) currentPositionIndex = 0; // Fallback
            updatePositions();
        }

        if (changes.bulkPosition) {
            bulkPosition = changes.bulkPosition.newValue || 'bottom-left';
            updateBulkButtonPosition();
        }

        if (changes.disableSelectMultiple) {
            setSelectionDisabled(!!changes.disableSelectMultiple.newValue);
        }
        if (changes.identifyDynamicSizing) {
            applyDynamicSizing(changes.identifyDynamicSizing.newValue !== false);
        }
        if (changes.identifyPanelHidden) {
            setPanelHiddenByDefault(!!changes.identifyPanelHidden.newValue);
        }

        if (changes.bulkUiHidden) {
            // persist:false — the write that triggered this is already stored.
            setBulkUiHidden(changes.bulkUiHidden.newValue, false);
        }

        if (changes.safeMode) {
            // safeMode = changes.safeMode.newValue;
            // handleSafeModeChange(safeMode); // Example
        }
        // Add other specific key listeners here
    }
});

function loadConfigurationSets() {
    debugLog("content.js: loadConfigurationSets called");
    browserAPI.storage.local.get(['configurationSets', 'contentScriptActiveSetName'], function(data) {
        if (browserAPI.runtime.lastError) {
            console.error("content.js: Error getting data from storage in loadConfigurationSets:", browserAPI.runtime.lastError);
            // Potentially try to render with existing globals if data is stale but present, or clear UI
            configurationSets = configurationSets || []; // Keep stale if available
            currentSet = currentSet || (configurationSets.find(s => s.name === currentSetName)); // Try to keep stale
            // createDynamicButtons(); createSetSwitcher(); updateBulkActionButtons(); // Attempt to render stale
            return;
        }

        const loadedSets = data.configurationSets || [];
        let activeSetNameFromStorage = data.contentScriptActiveSetName;

        // Check if the loaded sets are different from the current global ones
        // A simple length check or stringify can be a heuristic, but for robust checking,
        // you might need a deep compare if only content changed but not the object reference.
        // For now, let's assume `changes.configurationSets` in onChanged is the main trigger for full re-evaluation.
        configurationSets = loadedSets;

        // Determine the active set name
        if (activeSetNameFromStorage && configurationSets.some(set => set.name === activeSetNameFromStorage)) {
            currentSetName = activeSetNameFromStorage;
        } else if (configurationSets.length > 0) {
            // Active set from storage is invalid or missing, default to the first set
            currentSetName = configurationSets[0].name;
            console.warn(`content.js: contentScriptActiveSetName "${activeSetNameFromStorage}" not found or invalid. Defaulting to "${currentSetName}".`);
            // Save this default back to storage so options.js and other instances are consistent
            browserAPI.storage.local.set({ contentScriptActiveSetName: currentSetName }, () => {
                if (browserAPI.runtime.lastError) {
                    console.error("content.js: Error saving default contentScriptActiveSetName:", browserAPI.runtime.lastError);
                }
            });
        } else {
            // No sets available at all
            currentSetName = null;
            console.warn("content.js: No configuration sets found. No active set.");
        }

        // Update custom orders for all sets (this might have been done by onChanged if sets array changed)
        // However, doing it here ensures orders are checked even on initial load.
        // This assumes updateCustomOrderForSet modifies the set objects within the `configurationSets` array directly.
        let needsOrderUpdateInStorage = false;
        if (configurationSets && configurationSets.length > 0) {
            configurationSets.forEach(set => {
                if (updateCustomOrderForSet(set)) {
                    needsOrderUpdateInStorage = true;
                }
            });
        }

        if (needsOrderUpdateInStorage) {
            browserAPI.storage.local.set({ configurationSets: configurationSets }, function() {
                if (browserAPI.runtime.lastError) {
                    console.error("content.js: Error saving updated custom orders from loadConfigurationSets:", browserAPI.runtime.lastError);
                } else {
                    debugLog('content.js: Updated custom orders in storage during loadConfigurationSets.');
                }
                // Proceed to find currentSet and update UI even if this save fails
                findCurrentSetAndRender();
            });
        } else {
            findCurrentSetAndRender();
        }
    });

    function findCurrentSetAndRender() {
        if (currentSetName) {
            currentSet = configurationSets.find(set => set.name === currentSetName);
        } else {
            currentSet = null;
        }

        if (!currentSet && currentSetName && configurationSets.length > 0) {
            // This case implies currentSetName was set, but the set disappeared (e.g. deleted in options)
            // and the fallback in the main part of loadConfigurationSets didn't catch it before order update.
            console.warn(`content.js: Active set "${currentSetName}" became invalid. Defaulting to first available.`);
            currentSet = configurationSets[0];
            currentSetName = currentSet.name;
            browserAPI.storage.local.set({ contentScriptActiveSetName: currentSetName }); // Persist this correction
        } else if (!currentSet && !currentSetName) {
             debugLog("content.js: No active set to render.");
        }


        if (isExplorePage() || location.pathname.startsWith('/observations/identify')) {
            gridInfo.configure(gridInfo.forSet(currentSet), currentSet?.gridInfoOptions);
        }

        // Update global currentAvailableActions if used by other functions
        currentAvailableActions = currentSet ? currentSet.buttons.filter(isVisibleActionButton) : [];
        refreshOpenBulkPicker?.();

        debugLog("content.js: Effective currentSet for rendering:", currentSet ? currentSet.name : "None");
        createDynamicButtons();    // Uses global currentSetName/currentSet
        createSetSwitcher();       // Uses global currentSetName/configurationSets
        updateBulkActionButtons(); // Uses global currentSet or currentAvailableActions
    }
}

function createSetSwitcher() {
    // Remove existing switcher if it exists
    const existingSwitcher = document.getElementById('set-switcher');
    if (existingSwitcher) {
        existingSwitcher.remove();
    }

    const switcher = document.createElement('div');
    switcher.id = 'set-switcher';
    switcher.style.cssText = `
        display: inline-block;
        margin-left: 10px;
        vertical-align: middle;
        position: relative;
    `;

    const currentSet = document.createElement('div');
    currentSet.id = 'current-set';
    currentSet.textContent = currentSetName;
    currentSet.style.cssText = `
        background-color: #f0f0f0;
        border: 1px solid #ccc;
        border-radius: 3px;
        padding: 5px 24px 5px 10px;
        font-size: 14px;
        cursor: pointer;
        user-select: none;
        position: relative;
    `;

    // Add a dropdown arrow
    const arrow = document.createElement('span');
    arrow.textContent = '▼';
    arrow.style.cssText = `
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);
        font-size: 10px;
    `;
    currentSet.appendChild(arrow);

    const dropdown = document.createElement('div');
    dropdown.id = 'set-switcher-dropdown';
    dropdown.style.cssText = `
        display: none;
        position: absolute;
        top: 100%;
        left: 0;
        background-color: white;
        border: 1px solid #ccc;
        border-radius: 3px;
        box-shadow: 0 2px 5px rgba(0,0,0,0.1);
        z-index: 10002;
        min-width: 100%;
    `;

    configurationSets.forEach(set => {
        const option = document.createElement('div');
        option.textContent = set.name;
        option.style.cssText = `
            padding: 5px 10px;
            cursor: pointer;
            white-space: nowrap;
        `;
        option.addEventListener('click', (e) => {
            e.stopPropagation();
            switchConfigurationSet(set.name);
            currentSet.textContent = set.name;
            currentSet.appendChild(arrow);
            dropdown.style.display = 'none';
        });
        option.addEventListener('mouseover', () => {
            option.style.backgroundColor = '#f0f0f0';
        });
        option.addEventListener('mouseout', () => {
            option.style.backgroundColor = 'white';
        });
        dropdown.appendChild(option);
    });

    currentSet.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdown.style.display = dropdown.style.display === 'none' ? 'block' : 'none';
    });

    document.addEventListener('click', () => {
        dropdown.style.display = 'none';
    });

    switcher.appendChild(currentSet);
    switcher.appendChild(dropdown);

    const sortButtonContainer = document.getElementById('sort-buttons-container');
    if (sortButtonContainer) {
        sortButtonContainer.appendChild(switcher);
    }

    // Ensure the dropdown is positioned correctly
    function positionDropdown() {
        const rect = currentSet.getBoundingClientRect();
        dropdown.style.minWidth = `${rect.width}px`;
        
        // Check if dropdown would go off the bottom of the screen
        if (rect.bottom + dropdown.offsetHeight > window.innerHeight) {
            dropdown.style.top = 'auto';
            dropdown.style.bottom = '100%';
        } else {
            dropdown.style.top = '100%';
            dropdown.style.bottom = 'auto';
        }
    }

    // Position the dropdown when it's displayed
    new MutationObserver(() => {
        if (dropdown.style.display === 'block') {
            positionDropdown();
        }
    }).observe(dropdown, { attributes: true, attributeFilter: ['style'] });

    // Reposition on window resize
    window.addEventListener('resize', () => {
        if (dropdown.style.display === 'block') {
            positionDropdown();
        }
    });
}

async function switchConfigurationSet(setName) {
    if (currentSetName === setName && currentSet) return true;

    const newSet = configurationSets.find(set => set.name === setName);

    if (!newSet) {
        console.error(`content.js: Attempted to switch to non-existent set: ${setName}`);
        // Fallback to first available set
        const fallbackSetName = configurationSets.length > 0 ? configurationSets[0].name : null;
        browserAPI.storage.local.set({ contentScriptActiveSetName: fallbackSetName });
        return false;
    }

    // Just update storage - let the listener handle everything else
    try {
        await browserAPI.storage.local.set({ contentScriptActiveSetName: setName });
        return true;
    } catch (error) {
        console.error('Error saving active configuration set:', error);
        return false;
    }
}


function updateActionDescription(actionSelect) {
    const descriptionElement = document.getElementById('action-description');
    if (actionSelect && descriptionElement) {
        const selectedAction = currentSet.buttons.find(button => button.id === actionSelect.value);
        if (selectedAction) {
            let descriptionHTML = '<strong>This action will:</strong><ul>';
            selectedAction.actions.forEach(action => {
                let actionDesc = '';
                switch(action.type) {
                    case 'reviewed':
                        actionDesc = `Mark the observation as ${action.reviewed === 'mark' ? 'reviewed' : 'unreviewed'}`;
                        break;                          
                    case 'follow':
                        actionDesc = `${action.follow === 'follow' ? 'Follow' : 'Unfollow'} the observation`;
                        break;                     
                    case 'withdrawId' :
                        actionDesc = `Withdraw your current identification`;
                        break;
                    case 'agreeId' :
                        actionDesc = `Agree with the ${action.agreeTarget === 'displayed' ? 'displayed' : 'community'} ID`;
                        break;
                    case 'observationField':
                        if (action.promptForValue) {
                            actionDesc = `Set field "${action.fieldName}" (will prompt for value)`;
                        } else {
                            const displayValue = action.displayValue || action.fieldValue;
                            actionDesc = `Set field "${action.fieldName}" to "${displayValue}"`;
                        }
                        break;
                    case 'annotation':
                        // Find the field name by ID
                        let annotationFieldName = 'Unknown';
                        let annotationValueName = 'Unknown';

                        for (const [key, value] of Object.entries(controlledTerms)) {
                            if (value.id === parseInt(action.annotationField)) {
                                annotationFieldName = key;
                                // Look up the value name
                                for (const [valueName, valueId] of Object.entries(value.values)) {
                                    if (valueId === parseInt(action.annotationValue)) {
                                        annotationValueName = valueName;
                                        break;
                                    }
                                }
                                break;
                            }
                        }
                        actionDesc = action.disagree
                            ? `Downvote annotation: ${annotationFieldName} = ${annotationValueName}`
                            : `Add annotation: ${annotationFieldName} = ${annotationValueName}`;
                        break;
                    case 'addToProject':
                        actionDesc = `${action.remove ? 'Remove from' : 'Add to'} project: ${action.projectName}`;
                        break;
                    case 'addComment':
                        actionDesc = `Add comment: "${action.commentBody.substring(0, 50)}${action.commentBody.length > 50 ? '...' : ''}"`;
                        break;
                    case 'addTaxonId':
                        actionDesc = `Add taxon ID: ${action.taxonName}`;
                        break;
                    case 'qualityMetric':
                        const metricName = getQualityMetricName(action.metric);
                        actionDesc = `Set quality metric: ${metricName} to ${action.vote}`;
                        break;
                    case 'copyObservationField':
                        actionDesc = `Copy field: ${action.sourceFieldName} to ${action.targetFieldName}`;
                        break;
                    case 'addTag':
                        actionDesc = `Add tag: "${action.tagText}"`;
                        break;
                    case 'addToList':
                        actionDesc = action.remove ? 'Remove from custom list' : 'Add to custom list';
                        break;
                }
                if (actionDesc) {
                    descriptionHTML += `<li>${escapeHtml(actionDesc)}</li>`;
                }
            });
            descriptionHTML += '</ul>';

            const hasDQIRemoval = selectedAction.actions.some(action => 
                action.type === 'qualityMetric' && action.vote === 'remove'
            );

            if (hasDQIRemoval) {
                descriptionHTML += '<p style="color: red;"><strong>Note:</strong> Removing DQI votes cannot be undone in bulk due to API limitations.</p>';
            }

            descriptionElement.innerHTML = descriptionHTML;
        } else {
            descriptionElement.innerHTML = 'No action selected.';
        }
    }
}


function getQualityMetricName(metric) {
    const metricNames = {
        'needs_id': 'Needs ID',
        'date': 'Date',
        'location': 'Location',
        'wild': 'Wild',
        'evidence': 'Evidence',
        'recent': 'Recent',
        'subject': 'Subject'
    };
    return metricNames[metric] || metric;
}

// Add keyboard shortcut to cycle through sets
document.addEventListener('keydown', function(event) {
    if (event.altKey && getShortcutKey(event) === 's') {  // Alt+S to switch sets
        event.preventDefault();
        cycleConfigurationSet();
    }
});

function updateBulkActionButtons() {
    if (selectingButtons) renderSelection();
    const bulkButtonContainer = document.getElementById('bulk-action-container');
    const enableBulkModeButton = document.getElementById('enable-bulk-mode-button');
    
    // The fixed wrapper owns the stacking context for every bulk control.
    const wrapper = document.getElementById('bulk-ui-wrapper');
    if (wrapper) wrapper.style.zIndex = bulkActionModeEnabled ? '10002' : '10000';
    if (bulkButtonContainer) {
        bulkButtonContainer.style.display = bulkActionModeEnabled ? 'block' : 'none';
    }
    
    if (enableBulkModeButton) {
        enableBulkModeButton.style.display = bulkActionModeEnabled ? 'none' : 'block';
    }

    if (bulkActionModeEnabled && bulkButtonContainer) {
        // Preserve existing toggle if it exists
        const existingToggle = bulkButtonContainer.querySelector('.safe-mode-toggle');
        bulkButtonContainer.innerHTML = '';
        
        // Create button wrapper for first row
        const buttonWrapper = document.createElement('div');
        buttonWrapper.style.cssText = `
            display: flex;
            align-items: center;
            gap: 5px;
            margin-bottom: 10px;
        `;
        
        // Either reuse existing toggle or create new one
        const safeModeToggle = existingToggle || createSafeModeToggle();
        buttonWrapper.appendChild(safeModeToggle);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.id = 'inathelper-bulk-only';
        toggle.setAttribute('aria-label', 'Bulk only');
        toggle.title = 'Hide the action panel by default on Identify, Explore and individual observations. Shift+B toggles it temporarily.';
        toggle.onclick = () => {
            setPanelHiddenByDefault(!panelHiddenByDefault);
            browserAPI.storage.local.set({ identifyPanelHidden: panelHiddenByDefault });
        };
        renderBulkOnlyToggle(toggle);
        buttonWrapper.appendChild(toggle);

        // Add main action buttons
        const selectAllButton = createBulkActionButton('Select All', selectAllObservations);
        const invertSelectionButton = createBulkActionButton('Invert Selection', invertSelection);
        const clearSelectionButton = createBulkActionButton('Clear Selection', clearSelection);
        const chooseActionButton = createBulkActionButton('Choose an action…', applyBulkAction);
        const disableBulkModeButton = createBulkActionButton('Exit Bulk Mode', disableBulkActionMode);
        const showUndoRecordsButton = createBulkActionButton('Show Undo Records', showUndoRecordsModal);

        // Add buttons to wrapper
        buttonWrapper.appendChild(selectAllButton);
        buttonWrapper.appendChild(invertSelectionButton);
        buttonWrapper.appendChild(clearSelectionButton);
        
        // Create second row for remaining buttons
        const secondRowWrapper = document.createElement('div');
        secondRowWrapper.style.cssText = `
            display: flex;
            align-items: center;
            gap: 5px;
        `;
        
        if (gridInfo.forSet(currentSet).length && (!isExplorePage() || document.querySelector('[results-grid]:not(.ng-hide)'))) {
            secondRowWrapper.appendChild(createBulkActionButton('Select by value', () => {
                gridInfo.openPicker(selectedObservations, ids => {
                    selectedObservations = new Set(ids);
                    lastClickedObservationElementForShiftSelect = null;
                    updateVisualSelection();
                    updateBulkActionButtons();
                    updateModalTitle();
                });
            }));
        }
        secondRowWrapper.appendChild(chooseActionButton);
        secondRowWrapper.appendChild(disableBulkModeButton);
        secondRowWrapper.appendChild(showUndoRecordsButton);

        // Add both rows to container
        bulkButtonContainer.appendChild(buttonWrapper);
        bulkButtonContainer.appendChild(secondRowWrapper);

        // Update button states
        clearSelectionButton.disabled = selectedObservations.size === 0;
    }
}

function cycleConfigurationSet() {
    const currentIndex = configurationSets.findIndex(set => set.name === currentSetName);
    const nextIndex = (currentIndex + 1) % configurationSets.length;
    switchConfigurationSet(configurationSets[nextIndex].name);
}

// Initial load
loadConfigurationSets();

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}


function clearSelection() {
    selectedObservations.clear();
    document.querySelectorAll('.inathelper-selected').forEach(obs => obs.classList.remove('inathelper-selected'));
    updateBulkActionButtons();
    updateModalTitle();
    debugLog('Selection cleared');
}

function updateModalTitle() {
    const title = document.getElementById('action-selection-title');
    if (title) {
        const count = selectedObservations.size;
        title.textContent = `Choose an action for ${count} observation${count === 1 ? '' : 's'}`;
        const applyButton = document.getElementById('bulk-apply-action');
        const actionSelect = document.getElementById('bulk-action-select');
        if (applyButton && actionSelect) {
            applyButton.disabled = !actionSelect.value || actionSelect.disabled || count === 0;
        }
    }
}

function createSafeModeToggle() {
    const toggleContainer = document.createElement('div');
    toggleContainer.className = 'safe-mode-toggle';
    toggleContainer.style.cssText = `
        display: inline-flex;
        align-items: center;
        margin-right: 10px;
        vertical-align: middle;
    `;

    const toggle = document.createElement('button');
    toggle.className = 'mode-toggle-button';
    toggle.style.cssText = `
        width: 44px;
        height: 24px;
        border-radius: 12px;
        background-color: #4CAF50;
        position: relative;
        transition: background-color 0.2s;
        border: none;
        cursor: pointer;
        margin-right: 8px;
        vertical-align: middle;
    `;

    const slider = document.createElement('span');
    slider.style.cssText = `
        position: absolute;
        top: 2px;
        left: 2px;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background-color: white;
        transition: transform 0.2s;
    `;
    toggle.appendChild(slider);

    const label = document.createElement('span');
    label.textContent = 'Safe Mode';
    label.style.cssText = `
        font-size: 14px;
        vertical-align: middle;
    `;

    const tooltip = document.createElement('div');
    tooltip.style.cssText = `
        position: absolute;
        background-color: black;
        color: white;
        padding: 8px;
        border-radius: 4px;
        font-size: 12px;
        max-width: 200px;
        visibility: hidden;
        opacity: 0;
        transition: opacity 0.2s;
        top: 100%;
        left: 0;
        margin-top: 8px;
        z-index: 1000;
        pointer-events: none;
    `;

    let safeMode = true; // Default to true

    function updateToggleState() {
        toggle.style.backgroundColor = safeMode ? '#4CAF50' : '#666';
        slider.style.transform = safeMode ? 'translateX(0)' : 'translateX(20px)';
        label.textContent = safeMode ? 'Safe Mode' : 'Overwrite Mode';
        tooltip.textContent = safeMode ? 
            'Safe Mode: Skips fields with existing values; other actions still run' :
            'Overwrite Mode: Allows overwriting existing values - use with caution';
    }

    browserAPI.storage.local.get('safeMode', function(data) {
        safeMode = data.safeMode !== false; // Default to true if not set
        updateToggleState();
    });

    toggle.addEventListener('click', () => {
        safeMode = !safeMode;
        browserAPI.storage.local.set({ safeMode });
        updateToggleState();
    });

    toggleContainer.addEventListener('mouseenter', () => {
        tooltip.style.visibility = 'visible';
        tooltip.style.opacity = '1';
    });

    toggleContainer.addEventListener('mouseleave', () => {
        tooltip.style.visibility = 'hidden';
        tooltip.style.opacity = '0';
    });

    toggleContainer.appendChild(toggle);
    toggleContainer.appendChild(label);
    toggleContainer.appendChild(tooltip);

    return toggleContainer;
}

const safeModeStyles = `
    .safe-mode-toggle {
        position: relative;
        margin-bottom: 10px;
    }
    .mode-toggle-button:focus {
        outline: none;
        box-shadow: 0 0 0 2px rgba(0,0,0,0.1);
    }
`;
document.head.appendChild(document.createElement('style')).textContent += safeModeStyles;

const highlightStyles = `
    #warning-icons-overlay {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        z-index: 1000;
    }

    #warning-icons-overlay > * {
        pointer-events: auto;
    }

    .observation-warning-icon {
        position: fixed;
        width: 24px;
        height: 24px;
        background-color: white !important;
        border-radius: 50%;
        padding: 2px;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        cursor: help;
        isolation: isolate !important;
        contain: paint !important;
        opacity: 1 !important;
        transform: translateZ(0) !important;
        z-index: 1000;
    }

    #active-tooltip {
        position: fixed;
        background-color: white !important;
        border: 1px solid #E5E7EB;
        border-radius: 6px;
        padding: 8px;
        box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
        z-index: 1001;
        font-size: 11px;
        pointer-events: none;
        width: 200px;
        display: none;
    }

    .tooltip-header {
        font-weight: 600 !important;
        color: #1F2937 !important;
        margin-bottom: 8px !important;
        padding-bottom: 4px !important;
        border-bottom: 1px solid #E5E7EB !important;
        display: block !important;
    }

    .tooltip-field {
        margin-bottom: 8px !important;
        display: block !important;
    }

    .tooltip-field:last-child {
        margin-bottom: 0;
    }

    .tooltip-field-name {
        font-weight: 500 !important;
        color: #4B5563 !important;
        margin-bottom: 2px !important;
        display: block !important;
    }

    .tooltip-value {
        padding-left: 4px !important;
        display: block !important;
    }

    .tooltip-current {
        color: #4B5563 !important;
        display: block !important;
    }

    .tooltip-proposed {
        color: #DC2626 !important;
        display: block !important;
        font-weight: 500 !important;
    }
`;


function highlightObservationsWithExistingValues(observationsWithValues, selectedAction, reset = false) {
    document.getElementById('warning-icons-overlay')?.remove();
    document.getElementById('active-tooltip')?.remove();

    if (reset) return;

    // Create tooltip element
    const activeTooltip = document.createElement('div');
    activeTooltip.id = 'active-tooltip';
    document.body.appendChild(activeTooltip);

    const overlay = document.createElement('div');
    overlay.id = 'warning-icons-overlay';
    document.body.appendChild(overlay);

    const elementsById = new Map(getObservationElements().map(el => [observationElementId(el), el]));
    function updateIconPositions() {
        overlay.querySelectorAll('.observation-warning-icon').forEach(icon => {
            const observationId = icon.dataset.observationId;
            const observationElement = elementsById.get(String(observationId));
            
            if (observationElement) {
                const rect = observationElement.getBoundingClientRect();
                icon.style.top = `${rect.top + 8}px`;
                icon.style.left = `${rect.right - 32}px`;
            }
        });
    }

    observationsWithValues.forEach(({ observationId, fieldValues }) => {
        const observationElement = elementsById.get(String(observationId));

        if (observationElement) {
            const rect = observationElement.getBoundingClientRect();
            
            const warningIcon = document.createElement('div');
            warningIcon.className = 'observation-warning-icon';
            warningIcon.innerHTML = createWarningIcon();
            warningIcon.dataset.observationId = observationId;
            warningIcon.style.top = `${rect.top + 8}px`;
            warningIcon.style.left = `${rect.right - 32}px`;
            
            // Store field values data on the icon
            warningIcon.dataset.fieldValues = JSON.stringify(fieldValues);
            
            warningIcon.addEventListener('mouseenter', async (e) => {
                const iconRect = e.target.getBoundingClientRect();
                const windowWidth = window.innerWidth;
                const tooltipWidth = 200;

                // Update tooltip content
                activeTooltip.innerHTML = await createTooltipContent(fieldValues, selectedAction);

                // Position tooltip
                if (iconRect.left < tooltipWidth + 40) {
                    activeTooltip.style.left = `${iconRect.right + 8}px`;
                    activeTooltip.style.transform = 'none';
                } else {
                    activeTooltip.style.left = `${iconRect.left - 8}px`;
                    activeTooltip.style.transform = 'translateX(-100%)';
                }
                activeTooltip.style.top = `${iconRect.top}px`;
                
                // Show tooltip
                activeTooltip.style.display = 'block';
            });

            warningIcon.addEventListener('mouseleave', () => {
                activeTooltip.style.display = 'none';
            });
            
            overlay.appendChild(warningIcon);
        }
    });

    window.addEventListener('scroll', updateIconPositions, { passive: true });
    window.addEventListener('resize', updateIconPositions, { passive: true });
}

// Add styles to document
const styleSheet = document.createElement('style');
styleSheet.textContent = highlightStyles;
document.head.appendChild(styleSheet);

function createWarningIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#FF4444" stroke="#FF0000" stroke-width="1.5">
        <path d="M12 3L3 21h18L12 3z" />  /* Adjusted triangle to fit better */
        <path d="M12 9v6" stroke="white" stroke-width="2" />
        <circle cx="12" cy="17.5" r="1" fill="white" />
    </svg>`;
}

async function createTooltipContent(fieldValues, selectedAction) {
    let content = `
        <div class="tooltip-header">Field Values Will Change</div>
    `;
    
    for (const [fieldName, values] of Object.entries(fieldValues)) {
        // For the proposed value, get it from the action which has displayValue
        const matchingAction = selectedAction.actions.find(a => 
            a.type === 'observationField' && a.fieldName === fieldName
        );
        const proposedDisplay = matchingAction ? 
            (matchingAction.displayValue || matchingAction.fieldValue) : 
            values.proposed;

        // For current value, if it's a number (likely a taxon ID), look it up
        let currentDisplay = values.current;
        if (!isNaN(values.current)) {
            try {
                const taxonData = await lookupTaxon(values.current, 1);
                if (taxonData && taxonData[0]) {
                    currentDisplay = taxonData[0].preferred_common_name ? 
                        `${taxonData[0].preferred_common_name} (${taxonData[0].name})` : 
                        taxonData[0].name;
                }
            } catch (error) {
                console.error('Error looking up taxon:', error);
            }
        }

        content += `
            <div class="tooltip-field">
                <div class="tooltip-field-name">${escapeHtml(fieldName)}</div>
                <div class="tooltip-value">
                    <span class="tooltip-current">Current: "${escapeHtml(currentDisplay)}"</span>
                    <span class="tooltip-proposed">Will change to: "${escapeHtml(proposedDisplay)}"</span>
                </div>
            </div>
        `;
    }
    
    return content;
}


async function validateBulkAction(selectedAction, observationIds, getIsCancelled, requestedSafeMode) {
    debugLog('Starting validateBulkAction with:', {selectedAction, observationIds});
    const results = {
        total: observationIds.length,
        toProcess: [],
        toSkip: [], // Primarily for Safe Mode
        fieldNames: new Map(),
        existingValues: new Map(), // In Overwrite Mode, this will store actual *differing* values
        proposedValues: new Map()
    };

    if (getIsCancelled && getIsCancelled()) {
        debugLog("validateBulkAction: Operation cancelled at the very beginning.");
        throw new Error('ValidationCancelled');
    }

    const safeMode = requestedSafeMode ?? (await new Promise(resolve =>
        browserAPI.storage.local.get('safeMode', data => resolve(data.safeMode !== false))
    ));

    selectedAction.actions.forEach(action => {
        if (action.type === 'observationField') {
            results.fieldNames.set(action.fieldId, action.fieldName);
            // Store both the raw value and display value for proposed
            results.proposedValues.set(action.fieldId, {
                value: action.fieldValue, 
                displayValue: action.displayValue || action.fieldValue 
            });
        }
    });

    // Parallelize the per-obs validation loop at conc=8. Each obs's body mutates
    // its own slot in results.toProcess / results.toSkip / results.existingValues —
    // safe under JS's single-threaded event loop. Same pattern as Tier B/C.
    let validationCancelled = false;
    const checks = await runWithConcurrency(observationIds, BULK_CONCURRENCY, async (observationId) => {
        if (validationCancelled) return;
        if (getIsCancelled && getIsCancelled()) {
            validationCancelled = true;
            return;
        }

        const existingFieldsForSafeMode = new Map();
        const differingExistingFieldsForOverwriteMode = new Map(); // Store { fieldId: {current: X, proposed: Y} }

        for (const action of selectedAction.actions) {
            if (validationCancelled) return;
            if (getIsCancelled && getIsCancelled()) {
                validationCancelled = true;
                return;
            }
            if (action.type === 'observationField') {
                try {
                    const existingValueDetails = await getFieldValueDetails(observationId, action.fieldId);
                    debugLog(`VALIDATE_ACTION: Obs ${observationId}, Field ${action.fieldId}, existingValueDetails from getFieldValueDetails:`, 
                        existingValueDetails ? JSON.parse(JSON.stringify(existingValueDetails)) : null); 
                    const proposed = results.proposedValues.get(action.fieldId); // {value, displayValue}

                    if (existingValueDetails) { // Field exists on observation
                        existingFieldsForSafeMode.set(action.fieldId, existingValueDetails.displayValue || existingValueDetails.value);

                        if (!safeMode) { // In Overwrite Mode, check if values actually differ
                            const currentValue = existingValueDetails.displayValue || existingValueDetails.value;
                            const proposedDisplay = proposed.displayValue;
                            
                            let isIdentical = false;
                            if (existingValueDetails.displayValue) { // Existing is resolved taxon
                                isIdentical = existingValueDetails.displayValue === proposed.displayValue;
                            } else { // Existing is raw value or non-taxon
                                isIdentical = existingValueDetails.value === proposed.value;
                                if (!isIdentical && typeof existingValueDetails.value === 'number' && typeof proposed.value === 'string' && existingValueDetails.value.toString() === proposed.value) {
                                    isIdentical = true; // Taxon ID match
                                }
                            }

                            if (!isIdentical) {
                                let currentDisplayForModal = existingValueDetails.displayValue || existingValueDetails.value;
                                // --- NEW LOGS ---
                                debugLog(`VALIDATE_ACTION: Obs ${observationId}, Field ${action.fieldId}: Initial currentDisplayForModal:`, currentDisplayForModal, `(Type: ${typeof currentDisplayForModal})`);
                                // --- END NEW LOGS ---
    
                                if (typeof currentDisplayForModal === 'object' && currentDisplayForModal !== null) {
                                    currentDisplayForModal = JSON.stringify(currentDisplayForModal); 
                                    console.warn(`VALIDATE_ACTION: Field ${action.fieldName} (ID: ${action.fieldId}) for obs ${observationId} had an object as current value. Stringified to: ${currentDisplayForModal}`);
                                }
    
                                // --- NEW LOGS ---
                                debugLog(`VALIDATE_ACTION: Obs ${observationId}, Field ${action.fieldId}: Final current for modal storage:`, String(currentDisplayForModal));
                                debugLog(`VALIDATE_ACTION: Obs ${observationId}, Field ${action.fieldId}: Final proposed for modal storage:`, String(proposed.displayValue));
                                // --- END NEW LOGS ---
    
                                differingExistingFieldsForOverwriteMode.set(action.fieldId, {
                                    current: String(currentDisplayForModal), 
                                    proposed: String(proposed.displayValue) 
                                });
                            }
                        }
                    }
                } catch (error) {
                    throw new Error('Could not verify field ' + action.fieldId + ' on observation ' + observationId + ': ' + error.message);
                }
            }
        }

        if (safeMode) {
            if (existingFieldsForSafeMode.size > 0) {
                results.toSkip.push({
                    observationId,
                    existingFields: Object.fromEntries(existingFieldsForSafeMode)
                });
            }
            // An observation can have both protected fields and actions to run.
            if (selectedAction.actions.some(action => action.type !== 'observationField' ||
                !existingFieldsForSafeMode.has(action.fieldId))) {
                results.toProcess.push(observationId);
            }
        } else { // Overwrite Mode
            results.toProcess.push(observationId); // Always process in overwrite mode
            if (differingExistingFieldsForOverwriteMode.size > 0) {
                // Store the fields that will actually change
                results.existingValues.set(observationId, {
                    observationId,
                    existingFields: Object.fromEntries(differingExistingFieldsForOverwriteMode)
                });
            }
        }
    });

    if (validationCancelled || (getIsCancelled && getIsCancelled())) {
        debugLog("validateBulkAction: Operation cancelled.");
        throw new Error('ValidationCancelled');
    }

    // runWithConcurrency returns worker exceptions instead of rejecting.
    const failed = checks.find(check => check?.__error);
    if (failed) throw failed.__error;

    debugLog("validateBulkAction finished. Results:", JSON.parse(JSON.stringify(results))); // Deep copy for logging complex map
    return results;
}


// Both the picker and multi-button selection validate and execute the same
// snapshot, even if the grid changes while a warning is on screen.
async function validateAndRunBulkAction(selectedAction, cancelled = () => false, onValidated = () => {}) {
    const observationIds = Array.from(selectedObservations);
    if (!observationIds.length) throw new Error('Select at least one observation first.');
    const actions = await resolveActionPrompts(selectedAction.actions);
    if (!actions || cancelled()) {
        onValidated();
        return;
    }
    selectedAction = { ...selectedAction, actions };
    const { safeMode = true } = await browserAPI.storage.local.get('safeMode');
    const validationResults = await validateBulkAction(selectedAction, observationIds, cancelled, safeMode);
    if (cancelled()) return;
    onValidated();

    if (safeMode ? validationResults.toSkip.length : validationResults.existingValues.size) {
        const observationsToHighlight = safeMode ?
             validationResults.toSkip.map(item => ({
                observationId: item.observationId,
                fieldValues: Object.fromEntries(
                    Object.entries(item.existingFields || {}).map(([fieldId, value]) => [
                        validationResults.fieldNames.get(fieldId),
                        { current: value, proposed: validationResults.proposedValues.get(fieldId) }
                    ])
                )
            })) :
            Array.from(validationResults.existingValues.entries()).map(([observationId, info]) => ({
                observationId,
                fieldValues: Object.fromEntries(
                    Object.entries(info.existingFields || {}).map(([fieldId, valueDetails]) => [
                        validationResults.fieldNames.get(fieldId),
                        { current: valueDetails.current, proposed: valueDetails.proposed }
                    ])
                )
            }));

        highlightObservationsWithExistingValues(observationsToHighlight, selectedAction);

        try {
            const confirmed = await new Promise((resolve, reject) => {
                createValidationModal(validationResults, selectedAction, () => resolve(true), () => resolve(false), safeMode)
                    .then(modal => document.body.appendChild(modal)).catch(reject);
            });
            if (!confirmed) return;
        } finally {
            highlightObservationsWithExistingValues([], null, true);
        }
    }
    const progressModal = createProgressModal();
    document.body.appendChild(progressModal);
    await executeBulkAction(selectedAction, progressModal, cancelled, observationIds, safeMode);
}

async function createActionModal(preSelectedActionId = null) {
    let isActionCancelled = false;
    window.isBulkActionSelectionModalOpen = true; 
    const initialSetName = currentSetName;
    const sortPreference = await browserAPI.storage.local.get('bulkActionDropdownSortPreference');

    const modal = document.createElement('div');
    modal.id = 'bulk-action-selection-modal'; 
    // ... (modal styling, title, controlsContainer, sortButtonContainer, actionSelect ...)
    modal.style.cssText = `
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        background-color: white;
        padding: 20px;
        border-radius: 5px;
        box-shadow: 0 2px 10px rgba(0,0,0,0.1);
        z-index: 20001;
        width: 440px;
        max-width: calc(100% - 24px);
        box-sizing: border-box;
        max-height: 80%;
        overflow-y: auto;
    `;
    
    const title = document.createElement('h2');
    title.id = 'action-selection-title';
    modal.appendChild(title);
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-labelledby', title.id);

    const setField = document.createElement('div');
    setField.style.marginBottom = '12px';
    const setSelect = document.createElement('select');
    setSelect.id = 'bulk-set-select';
    setSelect.style.cssText = 'display: block; width: 100%; margin: 0; padding: 8px;';
    const setLabel = document.createElement('label');
    setLabel.style.cssText = 'display: block; margin: 0 0 8px;';
    setLabel.htmlFor = setSelect.id;
    setLabel.textContent = 'Configuration set';
    setField.append(setLabel, setSelect);
    modal.appendChild(setField);

    const controlsContainer = document.createElement('div');
    controlsContainer.style.cssText = `
        display: flex; 
        justify-content: space-between; 
        align-items: center; 
        margin-bottom: 5px;
        position: relative;
    `;

    const actionSelectLabel = document.createElement('label');
    actionSelectLabel.textContent = "Action:";
    actionSelectLabel.htmlFor = 'bulk-action-select';
    controlsContainer.appendChild(actionSelectLabel);

    const sortButtonContainer = document.createElement('div');
    sortButtonContainer.style.position = 'relative';

    const sortButton = document.createElement('button');
    sortButton.id = 'bulk-action-sort-button';
    sortButton.title = 'Change action sort order';
    sortButton.style.cssText = `
        padding: 4px 8px; 
        font-size: 12px; 
        background-color: #f0f0f0; 
        border: 1px solid #ccc;
        border-radius: 3px;
        cursor: pointer;
        display: flex;
        align-items: center;
    `;
    const sortButtonTextSpan = document.createElement('span');
    sortButton.appendChild(sortButtonTextSpan);
    const sortDropdownArrow = document.createElement('span');
    sortDropdownArrow.innerHTML = ' ▾'; 
    sortDropdownArrow.style.marginLeft = '5px';
    sortButton.appendChild(sortDropdownArrow);
    sortButtonContainer.appendChild(sortButton);

    const sortOptionsDropdown = document.createElement('div');
    sortOptionsDropdown.id = 'bulk-action-sort-options-dropdown';
    sortOptionsDropdown.style.cssText = `
        display: none;
        position: absolute;
        top: 100%; 
        right: 0; 
        background-color: white;
        border: 1px solid #ccc;
        border-radius: 3px;
        box-shadow: 0 2px 5px rgba(0,0,0,0.1);
        z-index: 20002; 
        min-width: 120px;
    `;
    const sortOptions = [
        { label: 'Sort: Default', method: 'default' },
        { label: 'Sort: A-Z', method: 'az' },
        { label: 'Sort: Z-A', method: 'za' }
    ];
    sortOptions.forEach(opt => {
        const optionButton = document.createElement('button');
        optionButton.textContent = opt.label;
        optionButton.dataset.sortMethod = opt.method;
        optionButton.style.cssText = `
            display: block;
            width: 100%;
            padding: 6px 10px;
            text-align: left;
            background: none;
            border: none;
            cursor: pointer;
            font-size: 12px;
        `;
        optionButton.onmouseover = () => optionButton.style.backgroundColor = '#f0f0f0';
        optionButton.onmouseout = () => optionButton.style.backgroundColor = 'white';
        optionButton.onclick = () => {
            populateDropdownWithOptions(opt.method);
            browserAPI.storage.local.set({ bulkActionDropdownSortPreference: opt.method });
            sortOptionsDropdown.style.display = 'none';
        };
        sortOptionsDropdown.appendChild(optionButton);
    });
    sortButtonContainer.appendChild(sortOptionsDropdown);
    controlsContainer.appendChild(sortButtonContainer);
    modal.appendChild(controlsContainer);

    const actionSelect = document.createElement('select');
    actionSelect.id = 'bulk-action-select';
    actionSelect.style.cssText = `
        width: 100%;
        padding: 8px;
        margin-top: 0; 
        margin-bottom: 10px;
        border-radius: 4px;
        border: 1px solid #ccc;
    `;
    modal.appendChild(actionSelect); 

    const setupHint = document.createElement('p');
    setupHint.id = 'bulk-action-setup-hint';
    setupHint.setAttribute('role', 'status');
    modal.appendChild(setupHint);
    const optionsButton = document.createElement('button');
    optionsButton.textContent = 'Open extension options';
    optionsButton.classList.add('modal-button');
    optionsButton.onclick = () => browserAPI.runtime.sendMessage({ action: 'openOptionsPage' });
    modal.appendChild(optionsButton);

    const descriptionArea = document.createElement('p');
    descriptionArea.id = 'action-description';
    descriptionArea.style.marginBottom = '10px';
    modal.appendChild(descriptionArea);

    const buttonContainerElement = document.createElement('div');
    buttonContainerElement.style.cssText = `
        display: flex;
        justify-content: flex-end;
        gap: 10px;
        margin-top: 20px;
    `;

    const applyButtonElement = document.createElement('button'); 
    applyButtonElement.textContent = 'Apply Action';
    applyButtonElement.id = 'bulk-apply-action';
    applyButtonElement.classList.add('modal-button');
    applyButtonElement.style.marginRight = '10px';
    applyButtonElement.disabled = true; 

    const cancelButtonElement = document.createElement('button');
    cancelButtonElement.textContent = 'Cancel';
    cancelButtonElement.classList.add('modal-button');

    buttonContainerElement.appendChild(cancelButtonElement);
    buttonContainerElement.appendChild(applyButtonElement);
    modal.appendChild(buttonContainerElement);
    
    let currentSortMethod = sortPreference.bulkActionDropdownSortPreference || 'default';
    const populateDropdownWithOptions = (sortPref) => {
        const selectedValueBeforeSort = actionSelect.value; 
        actionSelect.innerHTML = ''; 
        const defaultOptionElement = document.createElement('option');
        defaultOptionElement.value = "";
        defaultOptionElement.textContent = "Select an action";
        defaultOptionElement.disabled = true;
        actionSelect.appendChild(defaultOptionElement);

        const actionsToDisplay = sortAvailableActions(currentAvailableActions, sortPref);

        actionsToDisplay.forEach(buttonConfig => {
            const option = document.createElement('option');
            option.value = buttonConfig.id;
            option.textContent = buttonConfig.name;
            actionSelect.appendChild(option);
        });
        
        if (actionsToDisplay.some(a => a.id === selectedValueBeforeSort)) {
            actionSelect.value = selectedValueBeforeSort;
        } else {
            actionSelect.value = ""; 
        }
        
        actionSelect.onchange();

        const selectedSortOption = sortOptions.find(opt => opt.method === sortPref);
        sortButtonTextSpan.textContent = selectedSortOption ? selectedSortOption.label : 'Sort';
        currentSortMethod = sortPref; 
    };

    document.body.appendChild(modal); 

    actionSelect.onchange = () => {
        if (actionSelect.value && !actionSelect.disabled) {
            updateActionDescription(actionSelect);
        } else {
            descriptionArea.textContent = '';
        }
        updateModalTitle();
    };

    let renderedSetName;
    function refreshPicker() {
        if (cancelButtonElement.disabled) return; // Validation is already in progress.
        if (renderedSetName !== currentSetName) actionSelect.value = '';
        renderedSetName = currentSetName;
        setSelect.replaceChildren(...configurationSets.map(set => new Option(set.name, set.name)));
        if (currentSet) setSelect.value = currentSet.name;
        setSelect.disabled = configurationSets.length < 2;
        setField.hidden = !currentSet;

        const empty = currentAvailableActions.length === 0;
        setupHint.hidden = !empty;
        optionsButton.hidden = true;
        if (empty) {
            let reason = 'You have no configuration sets yet.';
            if (currentSet) {
                reason = currentSet.buttons.length ? `The actions in “${currentSet.name}” are hidden or disabled.`
                    : `“${currentSet.name}” has no saved actions.`;
            }
            const hasOtherActions = configurationSets.some(set => set.buttons.some(isVisibleActionButton));
            setupHint.textContent = reason + (hasOtherActions ? ' Choose another configuration set above.' :
                ' Add a button or make an existing button visible and enabled in extension options.');
            optionsButton.hidden = hasOtherActions;
        }
        actionSelect.hidden = empty;
        actionSelect.disabled = empty;
        controlsContainer.style.display = empty ? 'none' : 'flex';
        descriptionArea.hidden = empty;
        populateDropdownWithOptions(currentSortMethod);
    }
    refreshOpenBulkPicker = refreshPicker;
    refreshPicker();
    if (preSelectedActionId && currentSetName === initialSetName) {
        actionSelect.value = preSelectedActionId;
        actionSelect.onchange();
    }
    setSelect.onchange = async () => {
        setSelect.disabled = true;
        actionSelect.value = '';
        actionSelect.disabled = true;
        actionSelect.onchange();
        if (!await switchConfigurationSet(setSelect.value) && modal.isConnected) {
            refreshPicker();
            setupHint.textContent = 'Could not switch configuration sets. Please try again.';
            setupHint.hidden = false;
        }
    };

    sortButton.onclick = (e) => {
        e.stopPropagation(); 
        sortOptionsDropdown.style.display = sortOptionsDropdown.style.display === 'none' ? 'block' : 'none';
    };
    
    const closeSortDropdownOnClickOutside = (e) => {
        if (sortButtonContainer && sortOptionsDropdown && !sortButtonContainer.contains(e.target) && sortOptionsDropdown.style.display === 'block') {
            sortOptionsDropdown.style.display = 'none';
        }
    };
    // Define removeThisModal BEFORE it's used in handleModalKeys or button clicks
    const removeThisModal = (isCancelledByUser = false) => {
        window.isBulkActionSelectionModalOpen = false; 
        refreshOpenBulkPicker = null;
        document.removeEventListener('click', closeSortDropdownOnClickOutside, true);
        document.removeEventListener('keydown', handleModalKeys); // Ensure this specific listener is removed
        if (isCancelledByUser) {
            debugLog("Action selection modal process is being explicitly cancelled by user flag.");
        }
        highlightObservationsWithExistingValues([], null, true); 
        if (modal.parentNode === document.body) {
            document.body.removeChild(modal);
        } else {
            console.warn("removeThisModal called, but modal was not a child of document.body or already removed.");
        }
    };


    const handleModalKeys = (event) => {
        if (event.defaultPrevented || event.repeat || event.isComposing || event.target.closest?.('dialog')) return;
        if (!document.body.contains(modal) || modal.style.display === 'none') {
            removeThisModal(); // Clean up if modal somehow got removed externally
            return;
        }

        if (event.key === 'Enter') {
            if (event.target === setSelect || event.target.closest?.('button')) return;
            // --- MODIFIED: Check actionSelect.value directly and button state ---
            if (actionSelect.value && actionSelect.value !== "" && !applyButtonElement.disabled) {
                event.preventDefault();
                applyButtonElement.click();
            } else {
                debugLog("Enter pressed in action modal, but no action selected or apply button disabled.");
                // Optionally, add a visual cue like shaking the modal or focusing the select
            }
        } else if (event.key === 'Escape') {
            event.preventDefault();
            cancelButtonElement.click(); // This will call removeThisModal
        }
    };
    document.addEventListener('keydown', handleModalKeys);


    applyButtonElement.onclick = async () => {
        const selectedAction = currentAvailableActions.find(buttonConfig => buttonConfig.id === actionSelect.value);
        // --- ADDED: Guard against no selected action ---
        if (!selectedAction) {
            console.warn("Apply button clicked, but no action is selected in the dropdown.");
            // Optionally, briefly highlight the dropdown or show a small message
            descriptionArea.innerHTML = '<span style="color:red;">Please select an action first.</span>';
            setTimeout(() => {
                if (actionSelect.value === "") descriptionArea.innerHTML = 'No action selected.';
            }, 2000);
            return;
        }
        // --- END ADDED ---

        if (isActionCancelled) { 
            removeThisModal(true); 
            return;
        }
        
        // No need to remove handleModalKeys here, removeThisModal will do it.
        applyButtonElement.textContent = 'Validating...';
        applyButtonElement.disabled = true;
        setSelect.disabled = true;
        actionSelect.disabled = true;
        sortButton.disabled = true;
        sortOptionsDropdown.style.display = 'none';
        cancelButtonElement.disabled = true; 
        
        try {
            await validateAndRunBulkAction(selectedAction, () => isActionCancelled, () => removeThisModal(false));
        } catch (error) {
            if (error.message === 'ValidationCancelled') {
                removeThisModal(true); 
            } else {
                console.error('Error in bulk action apply process:', error);
                alert(`Error: ${error.message}`);
                if (document.body.contains(modal)) { // Check if modal still exists before trying to reset buttons
                    applyButtonElement.textContent = 'Apply Action';
                    if (actionSelect.value) applyButtonElement.disabled = false;
                    cancelButtonElement.disabled = false;
                }
                removeThisModal(false); 
            }
        }
    };

    cancelButtonElement.onclick = () => {
        isActionCancelled = true; 
        removeThisModal(true);
    };

    return modal;
}

/**
 * Apply bulk action from keyboard shortcut
 * Opens the action modal with the specified action pre-selected
 * @param {Object} buttonConfig - The button configuration for the action to apply
 */
async function applyBulkActionFromShortcut(buttonConfig) {
    debugLog(`Bulk action shortcut triggered for: ${buttonConfig.name}`);

    // Check if observations are selected
    if (selectedObservations.size === 0) {
        alert('Please select at least one observation first.');
        return;
    }

    // Check if a modal is already open
    if (window.isBulkActionSelectionModalOpen === true) {
        console.warn("A modal is already open. Ignoring shortcut.");
        return;
    }

    try {
        // Create and open the modal with the action pre-selected
        const modalNode = await createActionModal(buttonConfig.id);

        if (modalNode && document.body.contains(modalNode)) {
            debugLog(`Modal opened with pre-selected action: ${buttonConfig.name}`);
        } else {
            console.error("Modal creation failed");
            window.isBulkActionSelectionModalOpen = false;
        }
    } catch (error) {
        console.error("Error opening modal from shortcut:", error);
        window.isBulkActionSelectionModalOpen = false;
        alert("An error occurred while trying to open the action dialog. Please check the console.");
    }
}

async function createValidationModal(validationResults, selectedAction, onConfirm, onCancel, safeMode) {
    const modal = document.createElement('div');
    modal.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        display: flex;
        justify-content: center;
        align-items: center;
        z-index: 20001;
    `;

    const content = document.createElement('div');
    content.style.cssText = `
        background: white;
        padding: 20px;
        border-radius: 8px;
        max-width: 80%;
        max-height: 80%;
        overflow-y: auto;
        position: relative;
    `;

    const title = document.createElement('h2');
    title.textContent = 'Action Validation';
    title.style.marginTop = '0';
    content.appendChild(title);

    // Add action description at the top
    const actionDescription = document.createElement('div');
    actionDescription.style.cssText = `
        margin-bottom: 20px;
        padding: 15px;
        background: #f8f9fa;
        border-radius: 8px;
        border: 1px solid #e9ecef;
    `;

    actionDescription.innerHTML = `
        <h3 style="margin-top: 0; margin-bottom: 10px; color: #1a73e8;">
            Action: ${escapeHtml(selectedAction.name)}
        </h3>
        <div style="color: #202124;">
            ${selectedAction.actions.map(action => {
                let actionDesc = '';
                switch(action.type) {
                    case 'reviewed':
                        actionDesc = `Mark the observation as ${action.reviewed === 'mark' ? 'reviewed' : 'unreviewed'}`;
                        break;
                    case 'follow':
                        actionDesc = `${action.follow === 'follow' ? 'Follow' : 'Unfollow'} the observation`;
                        break;
                    case 'withdrawId':
                        actionDesc = `Withdraw your current identification`;
                        break;
                    case 'agreeId':
                        actionDesc = `Agree with the ${action.agreeTarget === 'displayed' ? 'displayed' : 'community'} ID`;
                        break;
                    case 'observationField':
                        if (action.promptForValue) {
                            actionDesc = `Set field "${action.fieldName}" (will prompt for value)`;
                        } else {
                            const displayValue = action.displayValue || action.fieldValue;
                            actionDesc = `Set field "${action.fieldName}" to "${displayValue}"`;
                        }
                        break;
                    case 'annotation':
                        // Find the field name by ID
                        let annotationFieldName = getAnnotationFieldName(action.annotationField); // Ensure getAnnotationFieldName is available
                        let annotationValueName = getAnnotationValueName(action.annotationField, action.annotationValue); // Ensure getAnnotationValueName is available
                        actionDesc = action.disagree
                            ? `Downvote annotation: ${annotationFieldName} = ${annotationValueName}`
                            : `Add annotation: ${annotationFieldName} = ${annotationValueName}`;
                        break;
                    case 'addToProject':
                        actionDesc = `${action.remove ? 'Remove from' : 'Add to'} project: ${action.projectName}`;
                        break;
                    case 'addComment':
                        actionDesc = `Add comment: "${action.commentBody.substring(0, 50)}${action.commentBody.length > 50 ? '...' : ''}"`;
                        break;
                    case 'addTaxonId':
                        actionDesc = `Add taxon ID: ${action.taxonName}`;
                        break;
                    case 'qualityMetric':
                        const metricName = getQualityMetricName(action.metric); // Ensure getQualityMetricName is available
                        actionDesc = `Set quality metric: ${metricName} to ${action.vote}`;
                        break;
                    case 'copyObservationField':
                        actionDesc = `Copy field: "${action.sourceFieldName}" to "${action.targetFieldName}"`;
                        break;
                }
                return actionDesc ? `
                    <div style="margin: 8px 0; padding-left: 20px; position: relative;">
                        <span style="position: absolute; left: 8px; color: #1a73e8;">•</span>
                        ${escapeHtml(actionDesc)}
                    </div>` : '';
            }).join('')}
        </div>
    `;
    content.appendChild(actionDescription);

    const summary = document.createElement('div');
    summary.style.marginBottom = '20px';

    if (validationResults.toSkip.length > 0 || validationResults.existingValues.size > 0) {
        if (safeMode) {
            summary.innerHTML = `
                <p><strong>Safe Mode is ON</strong></p>
                <p>${validationResults.toProcess.length} observations will be processed</p>
                <p>${validationResults.toSkip.length} observations have existing field values. Only the fields listed below will be skipped; other actions will still run:</p>
            `;

            if (validationResults.toSkip.length > 0) {
                const skipList = document.createElement('div');
                skipList.style.cssText = `
                    max-height: 200px;
                    overflow-y: auto;
                    border: 1px solid #ccc;
                    padding: 10px;
                    margin: 10px 0;
                    background: #fff3e0;
                    border-radius: 4px;
                `;

                validationResults.toSkip.forEach(({ observationId, existingFields }) => {
                    const item = document.createElement('div');
                    item.style.marginBottom = '10px';
                    item.innerHTML = `
                        <a href="${getINatSiteBase()}/observations/${encodeURIComponent(observationId)}"
                           target="_blank"
                           style="color: #0077cc;">
                            Observation ${escapeHtml(observationId)}
                        </a>:
                        <ul style="margin: 5px 0; padding-left: 20px;">
                    `;

                    Object.entries(existingFields).forEach(([fieldId, value]) => {
                        const fieldName = validationResults.fieldNames.get(fieldId);
                        const actionItemForField = selectedAction.actions.find(
                            act => act.type === 'observationField' && act.fieldId === fieldId
                        );
                        const proposedDisplayValue = (actionItemForField && actionItemForField.displayValue) ?
                                                      actionItemForField.displayValue :
                                                      validationResults.proposedValues.get(fieldId);
                        item.innerHTML += `
                            <li>${escapeHtml(fieldName)}:
                                <span style="color: #666;">"${escapeHtml(value)}"</span>
                                <span style="color: #999;"> (would be set to </span>
                                <span style="color: #666;">"${escapeHtml(proposedDisplayValue)}"</span>
                                <span style="color: #999;">)</span>
                            </li>
                        `;
                    });
                    
                    item.innerHTML += '</ul>';
                    skipList.appendChild(item);
                });

                summary.appendChild(skipList);
            }

            if (validationResults.toProcess.length === 0) {
                summary.innerHTML += `
                    <p style="color: red; margin-top: 10px;">
                        No observations will be processed. All selected observations have existing values.
                    </p>
                `;
            }
        } else { // Overwrite Mode
            summary.innerHTML = `
                <p><strong>Overwrite Mode is ON</strong></p>
                <p style="color: red;">Warning: This will overwrite existing values in ${validationResults.existingValues.size} observations:</p>
            `;
            // Note: validationResults.existingValues.size is a number, safe to interpolate.

            const overwriteList = document.createElement('div');
            overwriteList.style.cssText = `
                max-height: 200px;
                overflow-y: auto;
                border: 1px solid #ccc;
                padding: 10px;
                margin: 10px 0;
                background: #ffebee;
                border-radius: 4px;
            `;

            for (const [observationId, info] of validationResults.existingValues) { // info is { observationId, existingFields }
                const item = document.createElement('div');
                item.style.marginBottom = '10px';
                item.innerHTML = `
                    <a href="${getINatSiteBase()}/observations/${encodeURIComponent(observationId)}"
                       target="_blank"
                       style="color: #0077cc;">
                        Observation ${escapeHtml(observationId)}
                    </a>:
                    <ul style="margin: 5px 0; padding-left: 20px;">
                `;

                Object.entries(info.existingFields).forEach(([fieldId, valueDetails]) => { // valueDetails is {current, proposed}
                    const fieldName = validationResults.fieldNames.get(fieldId); // fieldId here is the key from info.existingFields

                    // --- NEW LOG ---
                    debugLog(`CREATE_VALIDATION_MODAL: Obs ${observationId}, Field ID ${fieldId} (${fieldName || 'Unknown Name'}), valueDetails.current:`,
                        valueDetails.current,
                        `(Type: ${typeof valueDetails.current})`);
                    debugLog(`CREATE_VALIDATION_MODAL: Obs ${observationId}, Field ID ${fieldId} (${fieldName || 'Unknown Name'}), valueDetails.proposed:`,
                        valueDetails.proposed,
                        `(Type: ${typeof valueDetails.proposed})`);
                    // --- END NEW LOG ---

                    item.innerHTML += `
                        <li>${escapeHtml(fieldName || `Field ID ${fieldId}`)}:
                            <span style="color: #666;">"${escapeHtml(String(valueDetails.current))}"</span>
                            <span style="color: #999;"> → </span>
                            <span style="color: #666;">"${escapeHtml(String(valueDetails.proposed))}"</span>
                        </li>
                    `;
                });

                item.innerHTML += '</ul>';
                overwriteList.appendChild(item);
            }

            summary.appendChild(overwriteList);
            summary.innerHTML += `<p>Total observations to process: ${validationResults.total}</p>`;
        }
    } else {
        summary.innerHTML = `
            <p>All ${validationResults.total} selected observation(s) will be processed.</p>
            <p>No existing values found that would conflict with this action.</p>
        `;
    }

    content.appendChild(summary);

    const buttonContainer = document.createElement('div');
    buttonContainer.style.cssText = `
        display: flex;
        justify-content: flex-end;
        gap: 10px;
        margin-top: 20px;
    `;

    const confirmButton = document.createElement('button');
    confirmButton.textContent = 'Proceed';
    confirmButton.className = 'bulk-action-button';
    
    const cancelButton = document.createElement('button');
    cancelButton.textContent = 'Cancel';
    cancelButton.className = 'bulk-action-button';

    // --- NEW: Keydown event listener for Enter key ---
    const handleEnterKey = (event) => {
        if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey ||
            event.metaKey || event.shiftKey || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
        if (event.key === 'Enter' && event.target === cancelButton) return;
        if (event.key === 'Enter') {
            if (confirmButton.disabled) {
                debugLog("Enter pressed, but Proceed button is disabled.");
                return;
            }
            event.preventDefault();
            confirmButton.click();
        } else if (event.key === 'Escape') { // Optional: Allow Escape to cancel
             event.preventDefault();
             cancelButton.click();
        }
    };
    // Add listener to the document when modal is active.
    // We attach to document because the modal itself might not always have focus.
    document.addEventListener('keydown', handleEnterKey);
    // --- END NEW ---

    confirmButton.onclick = () => {
        document.removeEventListener('keydown', handleEnterKey); // --- NEW: Remove listener ---
        if (modal.parentNode) document.body.removeChild(modal);
        onConfirm();
    };

    cancelButton.onclick = () => {
        document.removeEventListener('keydown', handleEnterKey); // --- NEW: Remove listener ---
        if (modal.parentNode) document.body.removeChild(modal);
        onCancel();
    };

    // Disable confirm button if no observations will be processed
    if (safeMode && validationResults.toProcess.length === 0) {
        confirmButton.disabled = true;
        confirmButton.title = 'No observations to process';
    }

    buttonContainer.appendChild(cancelButton);
    buttonContainer.appendChild(confirmButton);
    content.appendChild(buttonContainer);
    modal.appendChild(content);

    return modal;
}

function createProgressModal() {
    const modal = document.createElement('div');
    modal.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        display: flex;
        justify-content: center;
        align-items: center;
        z-index: 20001;
    `;

    const content = document.createElement('div');
    content.style.cssText = `
        background: white;
        padding: 20px;
        border-radius: 8px;
        max-height: 90vh;
        overflow: auto;
        max-width: 500px;
        width: 90%;
    `;

    const title = document.createElement('h2');
    title.textContent = 'Processing Observations';
    title.style.marginTop = '0';

    const progressContainer = document.createElement('div');
    progressContainer.style.cssText = `
        width: 100%;
        height: 20px;
        background: #f0f0f0;
        border-radius: 10px;
        overflow: hidden;
        margin: 20px 0;
    `;

    const progressFill = document.createElement('div');
    progressFill.className = 'progress-fill';
    progressFill.style.cssText = `
        width: 0%;
        height: 100%;
        background: #4CAF50;
        transition: width 0.3s ease;
    `;

    const status = document.createElement('p');
    status.id = 'bulk-action-status';
    status.style.textAlign = 'center';

    const cancelButton = document.createElement('button');
    cancelButton.textContent = 'Cancel';
    cancelButton.className = 'bulk-action-button';
    cancelButton.style.cssText = `
        margin-top: 10px;
        padding: 10px 20px;
        background-color: #f44336;
        color: white;
        border: none;
        border-radius: 4px;
        cursor: pointer;
    `;
    cancelButton.onclick = () => {
        if (confirm('Are you sure you want to cancel? Actions already performed cannot be undone by canceling.')) {
            modal.dataset.cancelled = 'true';
            cancelButton.disabled = true;
            cancelButton.textContent = 'Cancelling...';
            status.textContent = 'Cancelling - waiting for current action to complete...';
        }
    };

    progressContainer.appendChild(progressFill);
    content.appendChild(title);
    content.appendChild(progressContainer);
    content.appendChild(status);
    content.appendChild(cancelButton);
    modal.appendChild(content);

    return modal;
}


async function handleFollowAndReviewPrevention(observationId, actions, results, trace) {
    // Get prevention settings
    const { preventTaxonFollow, preventFieldFollow, preventTaxonReview } = await new Promise(resolve => 
        browserAPI.storage.local.get(['preventTaxonFollow', 'preventFieldFollow', 'preventTaxonReview'], resolve)
    );
    debugLog('Prevention settings:', { preventTaxonFollow, preventFieldFollow, preventTaxonReview });

    // Action type checks
    const hasTaxonAction = actions.some(action => action.type === 'addTaxonId' || action.type === 'agreeId');
    const hasFieldAction = actions.some(action => action.type === 'observationField');
    const hasExplicitFollowAction = actions.some(action => action.type === 'follow');
    const hasExplicitReviewAction = actions.some(action => action.type === 'reviewed');

    // Follow prevention check
    const shouldPreventFollow = !hasExplicitFollowAction && (
        (hasTaxonAction && !hasFieldAction && preventTaxonFollow) ||
        (!hasTaxonAction && hasFieldAction && preventFieldFollow) ||
        (hasTaxonAction && hasFieldAction && preventTaxonFollow && preventFieldFollow)
    );

    // Review prevention check
    const shouldPreventReview = !hasExplicitReviewAction && 
        hasTaxonAction && 
        preventTaxonReview;

    // Get initial states BEFORE any actions occur
    let originalFollowState = null;
    let originalReviewState = null;

    if (shouldPreventFollow) {
        const followState = await makeAPIRequest(`/observations/${observationId}/subscriptions`, {}, trace?.request('Follow lookup'));
        originalFollowState = followState.results && 
            followState.results.some(sub => sub.resource_type === "Observation");
        debugLog('Original follow state:', originalFollowState);
    }

    if (shouldPreventReview) {
        const observation = await makeAPIRequest(`/observations/${observationId}`, {}, trace?.request('Review lookup'));
        originalReviewState = observation.results[0].reviewed_by && 
            observation.results[0].reviewed_by.includes(await getCurrentUserId());
        debugLog('Original review state:', originalReviewState);
    }

    // Store these original states for use after actions complete
    const originalStates = { originalFollowState, originalReviewState };
    
    return originalStates;  // Return these to be used after actions complete
}


async function handleStateRestoration(observationId, actions, results, originalStates) {
    if (results.some(r => r.success && !r.noActionNeeded)) {
        const { originalFollowState, originalReviewState } = originalStates;
        // Skip the auto-action settle wait when nothing was captured to restore —
        // annotation-only bulks were paying 500ms per obs for a no-op check.
        if (originalFollowState === null && originalReviewState === null) return;

        debugLog('Actions completed successfully, checking states...');
        await delay(500); // Wait for iNat's auto-actions to take effect

        // Follow check
        if (originalFollowState !== null) {
            const currentState = await makeAPIRequest(`/observations/${observationId}/subscriptions`);
            const isCurrentlyFollowed = currentState.results && 
                currentState.results.some(sub => sub.resource_type === "Observation");
            debugLog('Current follow state:', isCurrentlyFollowed);

            if (!originalFollowState && isCurrentlyFollowed) {
                debugLog('Attempting to restore unfollowed state...');
                await makeAPIRequest(`/subscriptions/Observation/${observationId}/subscribe`, {
                    method: 'POST'
                });
            }
        }

        // Review check
        if (originalReviewState !== null) {
            const observation = await makeAPIRequest(`/observations/${observationId}`);
            const isCurrentlyReviewed = observation.results[0].reviewed_by && 
                observation.results[0].reviewed_by.includes(await getCurrentUserId());

            if (!originalReviewState && isCurrentlyReviewed) {
                await makeAPIRequest(`/observations/${observationId}/review`, {
                    method: 'DELETE'
                });
            }
        }
    }
}

function sortAvailableActions(actions, sortMethod) {
    const sortedActions = [...actions]; // Create a copy to avoid modifying the original
    switch (sortMethod) {
        case 'az':
            sortedActions.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            break;
        case 'za':
            sortedActions.sort((a, b) => (b.name || '').localeCompare(a.name || ''));
            break;
        case 'default': // This would be the order they come from storage / configuration
            // No sorting needed, already in default order from currentAvailableActions
            break;
        default:
            // Default to 'default' or 'az' if unknown sortMethod
            break; 
    }
    return sortedActions;
}

async function openActionSelectionModalWorkflow() {
    debugLog('Bulk Action: Initiating action selection modal workflow...');
    if (selectedObservations.size === 0) {
        alert('Please select at least one observation first.');
        return;
    }

    try {
        // createActionModal is async and now appends itself to the body.
        // We await it to ensure its setup (including its own event listeners) completes.
        const modalNode = await createActionModal();
        
        // This check is mostly for sanity; createActionModal should throw if it fails badly.
        if (!modalNode || !document.body.contains(modalNode)) {
            console.error("openActionSelectionModalWorkflow: createActionModal did not successfully create or append the modal to the document.");
            window.isBulkActionSelectionModalOpen = false; // Ensure flag is reset
        } else {
            debugLog("Action selection modal opened successfully.");
        }
    } catch (error) {
        console.error("Error opening or during creation of the action selection modal:", error);
        window.isBulkActionSelectionModalOpen = false; // Ensure flag is reset on error
        alert("Could not open the action selection dialog. Please check the console for errors.");
    }
}


async function applyBulkAction() { // Make it async
    if (applyingSelection) return;
    if (selectingButtons) resetButtonSelection();
    debugLog('Opening the bulk action picker.');

    // --- NEW: Check if a modal is already open ---
    if (window.isBulkActionSelectionModalOpen === true) {
        console.warn("applyBulkAction (initiator) called, but an action selection modal seems to be already open. Aborting to prevent duplication.");
        // Optionally, try to focus the existing modal or its select element
        const existingModalSelect = document.getElementById('bulk-action-select');
        if (existingModalSelect) {
            existingModalSelect.focus();
        }
        return;
    }
    // --- END NEW ---

    if (selectedObservations.size === 0) {
        alert('Please select at least one observation first.');
        return;
    }

    // Set the flag immediately BEFORE creating the modal
    // createActionModal will also set it, but this is an earlier guard.
    window.isBulkActionSelectionModalOpen = true; 

    try {
        const modalNode = await createActionModal(); 
        
        if (modalNode && document.body.contains(modalNode)) {
            debugLog("Action selection modal has been successfully opened by createActionModal.");
        } else {
             console.error("applyBulkAction (initiator): createActionModal resolved, but modalNode is not valid or not in DOM. Flag was:", window.isBulkActionSelectionModalOpen);
             // If modal creation failed internally and didn't set the flag to false, reset it here.
             if (window.isBulkActionSelectionModalOpen) { // Check because createActionModal's cleanup should set it false
                window.isBulkActionSelectionModalOpen = false;
             }
        }
    } catch (error) {
        console.error("Error occurred during the createActionModal call from applyBulkAction (initiator):", error);
        window.isBulkActionSelectionModalOpen = false; 
        alert("An error occurred while trying to open the action selection dialog. Please check the console.");
    }
}
