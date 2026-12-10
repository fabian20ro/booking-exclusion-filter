// Execute both complete shipping scripts. No copied filter implementations.
const assert = require('node:assert/strict');
const { loadBrowser } = require('./browser_fixture');
const plain = value => JSON.parse(JSON.stringify(value)); // VM realm differs from Node.
const key = 'animalFriendlyList';
const sourceFiles = {
    'content.js': require.resolve('../content.js'),
    'bookmarklet.js': require.resolve('../bookmarklet.js')
};
let cases = 0;

for (const filename of ['content.js', 'bookmarklet.js']) {
    function test(name, check) {
        const browser = loadBrowser(sourceFiles[filename]);
        assert.ok(browser.core, filename + ': actual source core available');
        check(browser);
        cases++;
        console.log('PASS ' + filename + ': ' + name);
    }

    test('mount real UI and initialize empty status', ({ document, errors }) => {
        assert.ok(document.getElementById('animal-filter-panel'));
        assert.equal(document.getElementById('hotel-list-status').textContent, 'No hotels saved');
        assert.equal(document.getElementById('hotel-list-status').attributes['aria-live'], 'polite');
        assert.deepEqual(errors, []);
    });

    test('saved-name clipboard export has one toolbar action on each platform', ({ document }) => {
        const panel = document.getElementById('animal-filter-panel');
        const actions = panel.querySelectorAll('button').filter(button =>
            button.title === 'Copy saved' || button.title === 'Copy all saved');
        assert.equal(actions.length, 1, 'duplicate saved-name export would hide the existing action');
        assert.equal(actions[0].id, 'copy-all-saved-btn');
    });

    test('read missing, malformed and non-array storage safely', ({ core, localStorage }) => {
        for (const raw of [null, 'not json', '{}', 'null', '42', '"hotel"']) {
            if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key, raw);
            assert.deepEqual(plain(core.getSavedList()), []);
        }
        localStorage.getItem = () => { throw Error('storage denied'); };
        assert.deepEqual(plain(core.getSavedList()), []);
    });

    test('normalize bypassed storage, discard invalid entries', ({ core, localStorage }) => {
        localStorage.setItem(key, JSON.stringify(['  Alpha Hotel  ', '', '  ', 42, null, false, 'β HOTEL']));
        assert.deepEqual(plain(core.getSavedList()), ['alpha hotel', 'β hotel']);
    });

    test('merge survives storage write failure without persisting', ({ core, localStorage }) => {
        localStorage.setItem(key, '["alpha"]');
        const originalSet = localStorage.setItem;
        localStorage.setItem = () => { throw Error('storage denied'); };
        assert.doesNotThrow(() => {
            assert.deepEqual(plain(core.mergeSavedWithVisible(['beta'])), { savedCount: 2, addedCount: 1 });
        });
        assert.equal(localStorage.getItem(key), '["alpha"]');
        localStorage.setItem = originalSet;
    });

    test('merge normalizes, deduplicates, persists and is idempotent', ({ core, localStorage }) => {
        localStorage.setItem(key, JSON.stringify([' Alpha HOTEL ', null]));
        assert.deepEqual(plain(core.mergeSavedWithVisible(['alpha hotel', ' Beta ', 'BETA', '  '])),
            { savedCount: 2, addedCount: 1 });
        assert.deepEqual(JSON.parse(localStorage.getItem(key)), ['alpha hotel', 'beta']);
        assert.equal(core.mergeSavedWithVisible(['ALPHA HOTEL', 'beta']).addedCount, 0);
    });

    test('special object keys are hotel names, not inherited entries', ({ core }) => {
        assert.equal(core.mergeSavedWithVisible(['__proto__', 'constructor']).addedCount, 2);
        assert.deepEqual(plain(core.getSavedList()), ['__proto__', 'constructor']);
    });

    test('invalid merge input leaves saved data unchanged', ({ core, localStorage }) => {
        localStorage.setItem(key, '["alpha"]');
        for (const invalid of ['hotel', [null], [42]]) {
            assert.equal(core.mergeSavedWithVisible(invalid).addedCount, 0);
            assert.equal(localStorage.getItem(key), '["alpha"]');
        }
    });

    test('visible discovery normalizes, deduplicates, ignores missing titles', ({ core, card }) => {
        card(' Alpha HOTEL '); card('alpha hotel'); card('  '); card('Beta');
        const missing = card('removed'); missing.removeChild(missing.firstChild);
        assert.deepEqual(plain(core.getVisibleHotelNames()), ['alpha hotel', 'beta']);
        assert.deepEqual(plain(core.mergeSavedWithVisible()), { savedCount: 2, addedCount: 2 });
    });

    test('explicit and DOM exclusions use the same normalized storage', ({ core, localStorage, card }) => {
        localStorage.setItem(key, '[" ALPHA "]'); card('alpha'); card(' Beta ');
        assert.deepEqual(plain(core.getNonExcludedVisibleHotels()), ['beta']);
        assert.deepEqual(plain(core.getNonExcludedVisibleHotels([' ALPHA ', ' GAMMA '])), ['gamma']);
    });

    test('whitespace-only visible entries are dropped from non-excluded results', ({ core }) => {
        assert.deepEqual(plain(core.getNonExcludedVisibleHotels(['  '])), []);
        assert.deepEqual(plain(core.getNonExcludedVisibleHotels(['  ', 'Omega '])), ['omega']);
    });

    test('merge drives dimming; remove reverses it and refreshes status', ({ core, card, document }) => {
        const alpha = card(' ALPHA '), beta = card('beta');
        core.mergeSavedWithVisible(['alpha']);
        assert.equal(alpha.classList.contains('bf-dimmed'), true);
        assert.equal(beta.classList.contains('bf-dimmed'), false);
        assert.deepEqual(plain(core.getDimmedHotelNames()), ['alpha']);
        assert.match(document.getElementById('hotel-list-status').textContent, /1 hotel saved.*1 dimmed.*1 visible/);
        for (const invalid of [null, 42, '', '   ', 'missing']) core.removeHotel(invalid);
        assert.deepEqual(plain(core.getSavedList()), ['alpha']);
        core.removeHotel('  ALPHA  ');
        assert.deepEqual(plain(core.getSavedList()), []);
        assert.equal(alpha.classList.contains('bf-dimmed'), false);
        assert.match(document.getElementById('hotel-list-status').textContent, /^No hotels saved/);
    });

    test('removing one of multiple saved hotels updates list, dimming and status', ({ core, localStorage, card, document }) => {
        localStorage.setItem(key, JSON.stringify(['alpha', 'beta']));
        const alpha = card('alpha'), beta = card('beta');
        core.removeHotel('alpha');
        assert.deepEqual(plain(core.getSavedList()), ['beta']);
        assert.equal(alpha.classList.contains('bf-dimmed'), false);
        assert.equal(beta.classList.contains('bf-dimmed'), true);
        assert.match(document.getElementById('hotel-list-status').textContent, /1 hotel saved \(1 dimmed\) \(1 visible\)/);
    });

    test('dimming is idempotent and toggle round-trips', ({ core, card, localStorage }) => {
        localStorage.setItem(key, '["Alpha"]');
        const alpha = card('alpha'), beta = card('beta', true);
        core.applyDimming(); core.applyDimming();
        assert.equal(alpha.classList.contains('bf-dimmed'), true);
        assert.equal(beta.classList.contains('bf-dimmed'), false);
        assert.equal(core.toggleDimSavedHotels(), false);
        assert.equal(core.toggleDimSavedHotels(), true);
    });

    test('toggle only affects saved hotels, leaving unsaved dimmed cards untouched', ({ core, card, localStorage }) => {
        localStorage.setItem(key, '["alpha"]');
        const alpha = card('alpha');
        const beta = card('beta', true);
        core.toggleDimSavedHotels();
        assert.equal(alpha.classList.contains('bf-dimmed'), true);
        assert.equal(beta.classList.contains('bf-dimmed'), true);
        core.toggleDimSavedHotels();
        assert.equal(alpha.classList.contains('bf-dimmed'), false);
        assert.equal(beta.classList.contains('bf-dimmed'), true);
    });

    test('dimmed names deduplicate repeated cards via normalized titles', ({ core, card }) => {
        card(' ALPHA ', true); card('alpha', true); card('  ALPHA  ', true);
        assert.deepEqual(plain(core.getDimmedHotelNames()), ['alpha']);
    });

    test('clear removes storage, dimming and status state', ({ core, localStorage, card, document }) => {
        localStorage.setItem(key, '["alpha"]'); const alpha = card('alpha', true);
        core.clearSavedList();
        assert.equal(localStorage.getItem(key), null);
        assert.equal(alpha.classList.contains('bf-dimmed'), false);
        assert.match(document.getElementById('hotel-list-status').textContent, /^No hotels saved/);
        core.clearSavedList();
        localStorage.setItem(key, '["kept"]'); delete localStorage.removeItem;
        assert.doesNotThrow(() => core.clearSavedList());
        assert.equal(localStorage.getItem(key), '["kept"]');
    });

    test('clear shows a toast with the removed count and removes it after the timeout', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            var __timers = [];
            setTimeout = function (fn, ms) { __timers.push({ fn: fn, ms: ms }); return __timers.length; };
        `);
        b.localStorage.setItem(key, '["alpha","beta","gamma"]');
        b.document.getElementById('clear-animals-btn').click();
        const toast = b.document.getElementById('bf-toast');
        assert.equal(toast.textContent, 'Cleared 3 hotels');
        const timer = b.__timers.find(t => t.ms === 2000);
        assert.ok(timer, filename + ': toast dismissal scheduled at 2000 ms');
        timer.fn();
        assert.equal(b.document.getElementById('bf-toast'), null);
        assert.equal(b.document.body.children.some(c => c.className === 'bf-toast'), false);
    });

    test('clear on an empty list does not create a toast', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            var __timers = [];
            setTimeout = function (fn, ms) { __timers.push({ fn: fn, ms: ms }); return __timers.length; };
        `);
        b.document.getElementById('clear-animals-btn').click();
        assert.equal(b.document.getElementById('bf-toast'), null);
        assert.equal(b.document.body.children.some(c => c.className === 'bf-toast'), false);
    });

    test('declined clear confirmation preserves the saved list, dimming and status', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__confirms = [];
            window.__confirmAnswer = false;
            confirm = function (msg) { window.__confirms.push(String(msg)); return window.__confirmAnswer; };
        `);
        b.localStorage.setItem(key, JSON.stringify(['alpha', 'beta']));
        const alpha = b.card('alpha', true);
        const beta = b.card('beta', true);
        b.core.applyDimming();
        b.core.updateStatus();
        b.document.getElementById('clear-animals-btn').click();
        assert.deepEqual(plain(b.window.__confirms), ['Are you sure you want to clear the hotel filter list?']);
        assert.deepEqual(plain(b.core.getSavedList()), ['alpha', 'beta']);
        assert.equal(b.localStorage.getItem(key), JSON.stringify(['alpha', 'beta']));
        assert.equal(alpha.classList.contains('bf-dimmed'), true);
        assert.equal(beta.classList.contains('bf-dimmed'), true);
        assert.equal(b.document.getElementById('bf-toast'), null);
        assert.match(b.document.getElementById('hotel-list-status').textContent, /2 hotels saved/);
    });

    test('single-hotel clear uses singular text and 2000 ms dismissal, not the 3000 ms default', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            var __timers = [];
            setTimeout = function (fn, ms) { __timers.push({ fn: fn, ms: ms }); return __timers.length; }
        `);
        b.localStorage.setItem(key, '["alpha"]');
        b.document.getElementById('clear-animals-btn').click();
        const toast = b.document.getElementById('bf-toast');
        assert.equal(toast.textContent, 'Cleared 1 hotel');
        const timer = b.__timers.find(t => t.ms === 2000);
        assert.ok(timer, filename + ': singular clear dismissal scheduled at 2000 ms');
        timer.fn();
        assert.equal(b.document.getElementById('bf-toast'), null);
    });

    test('default toast dismissal is scheduled at 3000 ms', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            var __timers = [];
            setTimeout = function (fn, ms) { __timers.push({ fn: fn, ms: ms }); return __timers.length; }
        `);
        b.document.getElementById('toggle-dim-btn').click();
        const timer = b.__timers.find(t => t.ms === 3000);
        assert.ok(timer, filename + ': default toast dismissal scheduled at 3000 ms');
        assert.equal(b.document.getElementById('bf-toast').textContent, 'Dimming off \u2014 all hotels visible.');
    });

    test('toggle-dim toast and labels report the resulting dimming state', ({ localStorage, card, document }) => {
        localStorage.setItem(key, '["alpha"]');
        card('alpha');
        const btn = () => document.getElementById('toggle-dim-btn');
        const toast = () => document.getElementById('bf-toast');
        btn().click();
        btn().click();
        assert.equal(toast().textContent, 'Dimming off \u2014 all hotels visible.');
        assert.equal(btn().title, 'Dim saved hotels');
        assert.equal(btn().getAttribute('aria-label'), 'Dim saved hotels');
        btn().click();
        assert.equal(toast().textContent, 'Dimming on \u2014 hotels dimmed.');
        assert.equal(btn().title, 'Show all hotels');
        assert.equal(btn().getAttribute('aria-label'), 'Show all hotels');
    });

    test('guarded operations tolerate unavailable DOM', ({ core, document }) => {
        document.querySelectorAll = () => { throw Error('DOM unavailable'); };
        document.getElementById = () => { throw Error('DOM unavailable'); };
        assert.doesNotThrow(() => core.applyDimming());
        assert.doesNotThrow(() => core.updateStatus());
        assert.equal(core.toggleDimSavedHotels(), false);
        assert.deepEqual(plain(core.getDimmedHotelNames()), []);
        assert.deepEqual(plain(core.mergeSavedWithVisible()), { savedCount: 0, addedCount: 0 });
        assert.deepEqual(plain(core.mergeSavedWithVisible(['explicit'])), { savedCount: 1, addedCount: 1 });
    });

    test('add-visible with everything already saved shows an all-present toast', ({ localStorage, card, document }) => {
        localStorage.setItem(key, '["alpha hotel","beta inn"]');
        card('alpha hotel'); card('beta inn');
        document.getElementById('save-animals-btn').click();
        assert.equal(document.getElementById('bf-toast').textContent, 'All 2 visible hotels already in list');
    });

    test('all-present toast counts unique visible names, not the saved list', ({ localStorage, card, document }) => {
        localStorage.setItem(key, '["alpha","beta","gamma"]');
        card(' Alpha '); card('alpha'); card('  ');
        document.getElementById('save-animals-btn').click();
        assert.equal(document.getElementById('bf-toast').textContent, 'All 1 visible hotels already in list');
        assert.deepEqual(JSON.parse(localStorage.getItem(key)), ['alpha', 'beta', 'gamma']);
    });

    test('no visible hotels does not report saved hotels as visible', ({ localStorage, document }) => {
        localStorage.setItem(key, '["alpha","beta","gamma"]');
        document.getElementById('save-animals-btn').click();
        assert.equal(document.getElementById('bf-toast').textContent, 'No new hotel names found.');
    });

    test('add-visible reports newly added names, not all visible or saved names', ({ localStorage, card, document }) => {
        localStorage.setItem(key, '["alpha","gamma"]');
        card('Alpha'); card('Beta'); card(' beta ');
        document.getElementById('save-animals-btn').click();
        assert.equal(document.getElementById('bf-toast').textContent, 'Saved 1 hotel names.');
        assert.deepEqual(JSON.parse(localStorage.getItem(key)), ['alpha', 'gamma', 'beta']);
    });

    test('save, toggle and clear buttons run production callbacks', ({ core, card, document, errors }) => {
        const alpha = card('Alpha');
        document.getElementById('save-animals-btn').click();
        assert.deepEqual(plain(core.getSavedList()), ['alpha']);
        assert.equal(alpha.classList.contains('bf-dimmed'), true);
        document.getElementById('toggle-dim-btn').click();
        assert.equal(alpha.classList.contains('bf-dimmed'), false);
        const toggleBtn = document.getElementById('toggle-dim-btn');
        assert.equal(toggleBtn.title, 'Dim saved hotels');
        assert.equal(toggleBtn.attributes['aria-label'], 'Dim saved hotels');
        toggleBtn.click();
        assert.equal(alpha.classList.contains('bf-dimmed'), true);
        assert.equal(toggleBtn.title, 'Show all hotels');
        assert.equal(toggleBtn.attributes['aria-label'], 'Show all hotels');
        document.getElementById('clear-animals-btn').click();
        assert.deepEqual(plain(core.getSavedList()), []);
        assert.deepEqual(errors, []);
    });

    test('saved-list keyboard open and Escape close', ({ core, document }) => {
        core.mergeSavedWithVisible(['<hotel>']);
        document.getElementById('hotel-list-status').dispatch('keydown', { key: 'Enter', preventDefault() {} });
        const list = document.getElementById('hover-hotel-list');
        assert.equal(list.style.display, 'block');
        assert.ok(list.textContent.includes('<hotel>'));
        document.getElementById('animal-filter-panel').dispatch('keydown', { key: 'Escape' });
        assert.equal(list.style.display, 'none');
    });

    test('saved list closes when the pointer leaves the panel', ({ core, document }) => {
        core.mergeSavedWithVisible(['alpha']);
        document.getElementById('hotel-list-status').click();
        const list = document.getElementById('hover-hotel-list');
        assert.equal(list.style.display, 'block');
        document.getElementById('animal-filter-panel').dispatch('mouseleave');
        assert.equal(list.style.display, 'none');
        assert.equal(list.attributes['aria-hidden'], 'true');
        assert.equal(document.getElementById('hotel-list-status').attributes['aria-expanded'], 'false');
    });

    test('saved-list filter input re-renders matching and no-match states', ({ core, document }) => {
        core.mergeSavedWithVisible(['Alpha Hotel', 'Beta Inn']);
        const list = document.getElementById('hover-hotel-list');
        const input = list.querySelector('input');
        input.value = 'alpha';
        input.dispatch('input');
        assert.ok(list.textContent.includes('alpha hotel'));
        assert.doesNotMatch(list.textContent, /beta inn/);
        input.value = 'nomatch';
        input.dispatch('input');
        assert.equal(list.textContent, 'No matches (0 of 2)');
        input.value = '';
        input.dispatch('input');
        assert.ok(list.textContent.includes('alpha hotel'));
        assert.ok(list.textContent.includes('beta inn'));
    });

    test('saved-list filter input shows a count header when it narrows results', ({ core, document }) => {
        core.mergeSavedWithVisible(['Alpha Hotel', 'Beta Inn', 'Gamma Lodge']);
        const list = document.getElementById('hover-hotel-list');
        const input = list.querySelector('input');
        input.value = 'alpha';
        input.dispatch('input');
        const ul = list.querySelector('ul');
        assert.equal(ul.children[0].textContent, '1 of 3 match');
        assert.match(ul.textContent, /alpha hotel/);
        assert.doesNotMatch(ul.textContent, /beta inn/);
        input.value = 'a';
        input.dispatch('input');
        assert.equal(list.querySelector('ul').children.length, 3);
        assert.match(list.querySelector('ul').children[0].textContent, /^alpha hotel/);
        input.value = '';
        input.dispatch('input');
        assert.equal(list.querySelector('ul').children.length, 3);
    });

    test('saved-list filter with zero matches reports the saved count', ({ core, document }) => {
        core.mergeSavedWithVisible(['Alpha Hotel', 'Beta Inn', 'Gamma Lodge']);
        const list = document.getElementById('hover-hotel-list');
        document.getElementById('hotel-list-status').click();
        const input = list.querySelector('input');
        input.value = 'ZZZ';
        input.dispatch('input');
        const ul = list.querySelector('ul');
        assert.equal(ul.children[0].textContent, 'No matches (0 of 3)');
    });

    test('saved-list remove button confirms, removes, un-dims and re-renders', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__confirms = [];
            window.__confirmAnswer = true;
            confirm = function (msg) { window.__confirms.push(String(msg)); return window.__confirmAnswer; };
        `);
        b.localStorage.setItem(key, JSON.stringify(['alpha', 'beta']));
        const alpha = b.card('alpha');
        b.core.applyDimming();
        b.document.getElementById('hotel-list-status').click();
        const list = b.document.getElementById('hover-hotel-list');
        const button = list.querySelector('ul').children.find(li => li.textContent.includes('alpha')).querySelector('button');
        b.window.__confirmAnswer = false;
        button.click();
        assert.deepEqual(plain(b.window.__confirms), ['Remove alpha from the list?']);
        assert.deepEqual(plain(b.core.getSavedList()), ['alpha', 'beta']);
        assert.equal(alpha.classList.contains('bf-dimmed'), true);
        b.window.__confirmAnswer = true;
        button.click();
        assert.deepEqual(plain(b.core.getSavedList()), ['beta']);
        assert.equal(alpha.classList.contains('bf-dimmed'), false);
        const rendered = list.querySelector('ul').children.map(li => li.textContent);
        assert.ok(rendered.some(text => text.includes('beta')));
        assert.ok(!rendered.some(text => text.includes('alpha')));
    });

    test('new-preview click shows distinct non-excluded hotels without changing saved names', ({ core, localStorage, card, document, errors }) => {
        localStorage.setItem(key, '["alpha"]');
        card('alpha'); card('Beta'); card(' BETA '); card('Gamma');
        core.applyDimming();
        core.updateStatus();
        const status = document.getElementById('hotel-list-status');
        const indicator = status.querySelectorAll('span').find(span => span.textContent.includes('new'));
        indicator.click();
        const list = document.getElementById('hover-hotel-list');
        assert.equal(list.style.display, 'block');
        assert.deepEqual(list.querySelector('ul').children.map(row => row.querySelector('span').textContent), ['beta', 'gamma']);
        assert.equal(localStorage.getItem(key), '["alpha"]');
        assert.deepEqual(errors, []);
    });

    test('new-preview Close and Escape allow reopening without duplicate controls', ({ core, localStorage, card, document }) => {
        localStorage.setItem(key, '["alpha"]');
        card('Beta');
        core.updateStatus();
        const status = document.getElementById('hotel-list-status');
        const indicator = status.querySelectorAll('span').find(span => span.textContent.includes('new'));
        const list = document.getElementById('hover-hotel-list');
        for (const close of [
            () => list.querySelectorAll('button').find(button => button.title === 'Close preview').click(),
            () => document.getElementById('animal-filter-panel').dispatch('keydown', { key: 'Escape' }),
            () => indicator.click()
        ]) {
            indicator.click();
            assert.equal(list.style.display, 'block');
            assert.equal(list.querySelectorAll('button').filter(button => button.title === 'Close preview').length, 1);
            assert.equal(status.attributes['aria-expanded'], 'true');
            assert.equal(indicator.attributes['aria-expanded'], 'true');
            close();
            assert.equal(list.style.display, 'none');
            assert.equal(list.attributes['aria-hidden'], 'true');
            assert.equal(indicator.attributes['aria-expanded'], 'false');
        }
        status.click();
        assert.equal(list.style.display, 'block');
        assert.equal(list.querySelectorAll('button').filter(button => button.title === 'Close preview').length, 0);
        assert.equal(list.querySelector('ul').children[0].querySelector('span').textContent, 'alpha');
    });

    test('individual preview save closes and a fresh indicator opens the remaining hotels', ({ core, localStorage, card, document, errors }) => {
        localStorage.setItem(key, '["alpha"]');
        const beta = card('Beta'), gamma = card('Gamma');
        core.updateStatus();
        const status = document.getElementById('hotel-list-status');
        status.querySelectorAll('span').find(span => span.textContent.includes('new')).click();
        const list = document.getElementById('hover-hotel-list');
        list.querySelector('ul').children[0].querySelector('button').click();
        assert.deepEqual(JSON.parse(localStorage.getItem(key)), ['alpha', 'beta']);
        assert.equal(beta.classList.contains('bf-dimmed'), true);
        assert.equal(gamma.classList.contains('bf-dimmed'), false);
        assert.equal(document.getElementById('bf-toast').textContent, 'Added beta.');
        assert.equal(list.style.display, 'none');
        status.querySelectorAll('span').find(span => span.textContent.includes('new')).click();
        assert.equal(list.style.display, 'block');
        assert.deepEqual(list.querySelector('ul').children.map(row => row.querySelector('span').textContent), ['gamma']);
        assert.deepEqual(errors, []);
    });

    test('new-preview Enter and Space each activate once through the real status listener', ({ core, card, document }) => {
        card('Beta');
        core.updateStatus();
        const indicator = document.getElementById('hotel-list-status').querySelectorAll('span').find(span => span.textContent.includes('new'));
        const list = document.getElementById('hover-hotel-list');
        assert.equal(indicator.attributes['tabindex'], '0');
        assert.equal(indicator.attributes['role'], 'button');
        for (const key of ['Enter', ' ']) {
            assert.equal(indicator.dispatch('keydown', { key }).defaultPrevented, true);
            assert.equal(list.style.display, 'block');
            indicator.dispatch('keydown', { key });
            assert.equal(list.style.display, 'none');
        }
    });

    test('status preview shows only non-excluded visible hotels', ({ core, localStorage, card, document }) => {
        const status = document.getElementById('hotel-list-status');
        localStorage.setItem(key, '["alpha"]');
        card('alpha');
        core.applyDimming();
        core.updateStatus();
        assert.match(status.textContent, /1 hotel saved \(1 dimmed\)/);
        assert.doesNotMatch(status.textContent, /\+\d+ new/);
        card('Beta');
        core.updateStatus();
        assert.match(status.textContent, /\(\+1 new\)/);
        assert.equal(document.getElementById('bf-count-badge').textContent, 'Saved 1');
    });

    test('status styling tracks dimmed, active and empty states', ({ core, card, document }) => {
        const status = document.getElementById('hotel-list-status');
        card('alpha');
        core.mergeSavedWithVisible(['alpha']);
        assert.equal(status.style.color, '#ff4d4f');
        assert.equal(status.style.borderColor, '#ff4d4f');
        core.toggleDimSavedHotels();
        core.updateStatus();
        assert.equal(status.style.color, '#1f67ff');
        assert.equal(status.style.borderColor, '#1f67ff');
        core.clearSavedList();
        assert.equal(status.style.color, '');
        assert.equal(status.style.borderColor, '');
    });

    test('status text omits the dimmed segment when saved hotels are not dimmed', ({ core, localStorage, card, document }) => {
        localStorage.setItem(key, '["alpha"]');
        card('alpha');
        core.updateStatus();
        const status = document.getElementById('hotel-list-status');
        assert.match(status.textContent, /1 hotel saved \(1 visible\)/);
        assert.doesNotMatch(status.textContent, /dimmed/);
    });

    test('copy all saved writes the exact newline-joined payload and reports the entry count', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.localStorage.setItem(key, JSON.stringify(['alpha', 'beta']));
        b.document.getElementById('copy-all-saved-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), ['alpha\nbeta']);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'Copied 2 hotel names.');
    });

    test('copy as JSON writes the exact 2-space JSON payload', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.localStorage.setItem(key, JSON.stringify(['alpha', 'beta']));
        b.document.getElementById('copy-json-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), [JSON.stringify(['alpha', 'beta'], null, 2)]);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'Copied JSON to clipboard.');
    });

    test('copy non-excluded writes only the exclusion-filtered payload', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.localStorage.setItem(key, '["alpha"]');
        b.card('alpha'); b.card('Beta');
        b.document.getElementById('copy-non-excluded-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), ['beta']);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'Copied 1 hotel names to clipboard.');
    });

    test('copy non-excluded on fully saved list shows the no-copy toast without writing', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.localStorage.setItem(key, '["alpha","beta"]');
        b.card('alpha'); b.card('beta');
        b.document.getElementById('copy-non-excluded-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), []);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'No non-excluded hotels to copy.');
    });

    test('copy dimmed writes only the dimmed hotel names and reports the copied count', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.localStorage.setItem(key, '["alpha","beta"]');
        b.card('alpha', true); b.card('beta', true);
        b.document.getElementById('copy-dimmed-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), ['alpha\nbeta']);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'Copied 2 dimmed hotel names.');
    });

    test('copy dimmed with nothing dimmed shows the no-copy toast without writing', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.card('alpha'); b.card('beta');
        b.document.getElementById('copy-dimmed-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), []);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'No hotels currently dimmed.');
    });

    test('copy all saved on an empty list shows the no-copy toast without writing', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.document.getElementById('copy-all-saved-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), []);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'No hotels to copy.');
    });

    test('copy all visible writes every visible name, including already-saved ones', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.localStorage.setItem(key, '["alpha"]');
        b.card('alpha'); b.card('Beta');
        b.document.getElementById('copy-all-visible-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), ['alpha\nbeta']);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'Copied 2 visible hotels.');
    });

    test('copy all visible with no visible hotels shows the no-visible toast without writing', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (fn) { fn(); } }; } };
        `);
        b.document.getElementById('copy-all-visible-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), []);
        assert.equal(b.document.getElementById('bf-toast').textContent, 'No visible hotels found.');
    });

    test('rejected clipboard write falls back to execCommand copy and shows no spurious toast', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__copyCalls = [];
            window.__execCommands = [];
            navigator.clipboard = { writeText: function (t) { window.__copyCalls.push(t); return { then: function (ok, reject) { reject(); } }; } };
            document.execCommand = function (cmd) { window.__execCommands.push(cmd); return true; };
        `);
        b.localStorage.setItem(key, JSON.stringify(['alpha', 'beta']));
        b.document.getElementById('copy-all-saved-btn').click();
        assert.deepEqual(plain(b.window.__copyCalls), ['alpha\nbeta']);
        assert.deepEqual(plain(b.window.__execCommands), ['copy']);
        assert.equal(b.document.getElementById('bf-toast'), null);
    });

    test('copy without a clipboard API falls back to execCommand with the staged payload', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            window.__execCommands = [];
            var __created = [];
            var __create = document.createElement;
            document.createElement = function (tag) { var el = __create(tag); __created.push(el); return el; };
            document.execCommand = function (cmd) { window.__execCommands.push(cmd); return true; };
        `);
        b.localStorage.setItem(key, JSON.stringify(['alpha', 'beta']));
        b.document.getElementById('copy-all-saved-btn').click();
        const staged = b.__created.filter(el => el.tagName === 'textarea');
        assert.equal(staged.length, 1, filename + ': legacy copy stages the payload in a temporary textarea');
        assert.equal(staged[0].value, 'alpha\nbeta');
        assert.deepEqual(plain(b.window.__execCommands), ['copy']);
        assert.equal(b.document.getElementById('bf-toast'), null);
    });

    // Mutation control: break the shipping read normalizer in memory, never on disk.
    // The exact same behavior assertion must fail, proving tests do not run a copy.
    test('production mutation is detected by normalization assertion', () => {
        const mutant = loadBrowser(sourceFiles[filename], source => {
            const original = 'return s.trim().toLowerCase();';
            assert.ok(source.includes(original), 'mutation anchor exists');
            return source.replace(original, 'return s;');
        });
        mutant.localStorage.setItem(key, '[" Alpha "]');
        assert.throws(() => assert.deepEqual(plain(mutant.core.getSavedList()), ['alpha']), assert.AssertionError);
    });

    test('newly listed saved hotels are re-dimmed through the debounced mutation observer', () => {
        const b = loadBrowser(sourceFiles[filename], src => src, `
            var __timers = [];
            var __observers = [];
            setTimeout = function (fn, ms) { __timers.push({ fn: fn, ms: ms, cancelled: false }); return __timers.length; };
            clearTimeout = function (id) { if (__timers[id - 1]) __timers[id - 1].cancelled = true; };
            MutationObserver = function (cb) { __observers.push(cb); this.observe = function () {}; };
        `);
        b.localStorage.setItem(key, '["alpha"]');
        const incoming = b.card(' ALPHA ');
        b.__observers[0]();
        b.__observers[0]();
        const pending = b.__timers.filter(t => t.ms === 500 && !t.cancelled);
        assert.equal(pending.length, 1, filename + ': rapid mutations coalesce into one 500 ms re-dim');
        pending[0].fn();
        assert.equal(incoming.classList.contains('bf-dimmed'), true, filename + ': listed saved hotel is dimmed without a user click');
        assert.deepEqual(b.errors, []);
    });
}

console.log(cases + ' production-source cases passed across both platforms.');

// Older bookmarklet execution environments lack these ES2015 collection APIs.
const legacy = loadBrowser(sourceFiles['bookmarklet.js'], source => source, 'Set = undefined; Array.from = undefined;');
legacy.card('Alpha'); legacy.card(' ALPHA ');
assert.deepEqual(plain(legacy.core.getVisibleHotelNames()), ['alpha']);
assert.equal(legacy.core.mergeSavedWithVisible().savedCount, 1);
console.log('PASS bookmarklet.js: no ES2015 collection runtime dependency');

test('content.js: Escape in the saved-list filter input clears the filter and keeps the list open', () => {
    const b = loadBrowser(sourceFiles['content.js'], src => src, '');
    b.localStorage.setItem(key, JSON.stringify(['alpha hotel', 'beta inn']));
    b.document.getElementById('hotel-list-status').click();
    const list = b.document.getElementById('hover-hotel-list');
    const input = list.querySelector('input');
    input.value = 'Hotel';
    input.dispatch('input');
    assert.ok(list.textContent.includes('alpha hotel'));
    assert.doesNotMatch(list.textContent, /beta inn/);
    input.dispatch('keydown', { key: 'Escape', keyCode: 27 });
    assert.equal(input.value, '');
    assert.equal(list.style.display, 'block');
    assert.equal(b.document.getElementById('hotel-list-status').attributes['aria-expanded'], 'true');
    assert.ok(list.textContent.includes('alpha hotel'));
    assert.ok(list.textContent.includes('beta inn'));
});
