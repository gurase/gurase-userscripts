// ==UserScript==
// @name         Book Finder
// @namespace    http://tampermonkey.net/
// @license      GNU GPLv3
// @version      2026-12-21.2
// @description  Marks books in your inventory and SDB that aren't read yet on your itemdb book award checklists, and sends them to Mission Control's Books page
// @author       gurase
// @match        https://www.neopets.com/inventory.phtml*
// @match        https://www.neopets.com/safetydeposit.phtml*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=neopets.com
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      npmc.baddnsihave.duckdns.org
// @connect      itemdb.com.br
// @downloadURL https://raw.githubusercontent.com/gurase/gurase-userscripts/main/BookFinder.user.js
// @updateURL   https://raw.githubusercontent.com/gurase/gurase-userscripts/main/BookFinder.user.js
// ==/UserScript==

(function () {
    'use strict';

    // Mission Control works out which books are unread (from the itemdb checklists) and keeps what this script finds.
    const MC = 'https://npmc.baddnsihave.duckdns.org';
    const NEED_MS = 10 * 60 * 1000; // how long to reuse the unread list before asking again
    const AWARD = { nba: 'Book Award', bt: 'Booktastic' };
    // The itemdb checklists, read straight from itemdb when Mission Control can't (its itemdb key is rate limited).
    const ITEMDB_USER = 'gurase';
    const LISTS = [['nba', 'book-award-checklist'], ['bt', 'booktastic-book-award-checklist']];
    const WHERE = location.pathname.startsWith('/inventory') ? 'inv' : 'sdb';

    // ---------- talking to Mission Control ----------
    function call(method, path, body) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method, url: MC + path, anonymous: true,
                headers: Object.assign({ 'x-mc-books-key': GM_getValue('key', '') }, body ? { 'content-type': 'application/json' } : {}),
                data: body ? JSON.stringify(body) : undefined,
                onload: r => {
                    let j = {}; try { j = JSON.parse(r.responseText); } catch (e) { /* not JSON */ }
                    if (r.status >= 200 && r.status < 300) resolve(j);
                    else reject(new Error(r.status === 401 ? 'wrong key – copy it again from Mission Control' : (j.error || 'Mission Control said ' + r.status)));
                },
                onerror: () => reject(new Error("couldn't reach Mission Control")),
                ontimeout: () => reject(new Error('Mission Control took too long')),
                timeout: 30000,
            });
        });
    }
    function askKey() {
        const k = prompt('Book Finder: paste your key from Mission Control (Books page → Copy your key).', GM_getValue('key', ''));
        if (k == null) return false;
        GM_setValue('key', k.trim()); GM_setValue('need', null); lastSent = '';
        return !!k.trim();
    }
    GM_registerMenuCommand('Set Mission Control key', () => { if (askKey()) start(); });
    GM_registerMenuCommand('Check for unread books again', () => { GM_setValue('need', null); lastSent = ''; start(); });

    function itemdbGet(path) {
        return new Promise((resolve, reject) => GM_xmlhttpRequest({
            method: 'GET', url: 'https://itemdb.com.br' + path, timeout: 60000,
            onload: r => { if (r.status !== 200) return reject(new Error('itemdb said ' + r.status)); try { resolve(JSON.parse(r.responseText)); } catch (e) { reject(new Error("itemdb's answer wasn't JSON")); } },
            onerror: () => reject(new Error("couldn't reach itemdb")), ontimeout: () => reject(new Error('itemdb took too long')),
        }));
    }
    // Reads both checklists from itemdb in this browser, gives Mission Control the book names, and returns the unread ones.
    async function needFromItemdb() {
        const names = {}, items = {};
        for (const [award, slug] of LISTS) {
            status('Reading your ' + AWARD[award] + ' checklist from itemdb…');
            const base = `/api/v1/lists/${ITEMDB_USER}/${slug}`;
            const rows = await itemdbGet(base + '/items'), data = await itemdbGet(base + '/itemdata');
            const byId = {};
            for (const it of Array.isArray(data) ? data : Object.values(data)) { byId[it.internal_id] = it; items[it.internal_id] = { name: it.name, img: (it.image && it.image.url) || it.image || '' }; }
            for (const r of Array.isArray(rows) ? rows : Object.values(rows)) {
                const it = byId[r.item_iid];
                if (it && !r.isHidden && !names[it.name.toLowerCase()]) names[it.name.toLowerCase()] = [award, it.name];
            }
        }
        await call('POST', '/api/books/names', { items }).catch(() => {}); // so Mission Control can use them too
        return names;
    }
    let need = null; // lower-case name -> [award, name as itemdb spells it]
    async function loadNeed() {
        const c = GM_getValue('need', null);
        if (c && Date.now() - c.at < NEED_MS) return c.names;
        let names = {};
        try {
            const j = await call('GET', '/api/books/needed');
            for (const n in j.names) names[n.toLowerCase()] = [j.names[n], n];
        } catch (e) {
            if (/key/.test(e.message)) throw e;
            names = await needFromItemdb();
        }
        GM_setValue('need', { at: Date.now(), names });
        return names;
    }

    // ---------- status chip ----------
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:99999;padding:8px 14px;border-radius:99px;border:2px solid #191c55;background:#fff8e1;color:#191c55;font:700 13px/1.2 system-ui,sans-serif;box-shadow:0 3px 0 rgba(0,0,0,.25);cursor:pointer;max-width:360px;text-align:left';
    chip.title = 'Book Finder – click to send again';
    chip.addEventListener('click', () => { if (!GM_getValue('key', '') && !askKey()) return; lastSent = ''; start(); });
    const status = t => { chip.textContent = '📚 ' + t; if (!chip.isConnected) document.body.appendChild(chip); };

    const style = document.createElement('style');
    style.textContent = `.bf-book{outline:3px solid #ffb52e;outline-offset:2px;border-radius:6px;background:#fff3cf}
        .bf-tag{display:inline-block;margin:3px 0 0 4px;padding:1px 7px;border-radius:99px;background:#191c55;color:#ffcc33;font:700 11px/1.5 system-ui,sans-serif;white-space:nowrap}`;
    document.head.appendChild(style);

    // ---------- finding books on the page ----------
    // Same item-name elements the Search Helper uses: inventory cards, the SDB table and the SDB grid.
    const SELECTORS = ['.item-img + .item-name', '.sdb-item-name', '.sdb-grid-item-name'];
    const BOX = '.grid-item, .item-container, tr, .sdb-grid-item';
    function scan() {
        const found = new Set();
        for (const el of document.querySelectorAll(SELECTORS.join(','))) {
            const text = el.textContent.replace(/\s+/g, ' ').trim();
            const [award, name] = (text && need[text.toLowerCase()]) || [];
            const box = el.closest(BOX) || el;
            if (!award) { if (box.classList.contains('bf-book')) { box.classList.remove('bf-book'); el.parentNode.querySelectorAll('.bf-tag').forEach(t => t.remove()); } continue; }
            found.add(name);
            box.classList.add('bf-book');
            const next = el.nextElementSibling;
            if (!(next && next.classList.contains('bf-tag') && next.dataset.name === name)) {
                if (next && next.classList.contains('bf-tag')) next.remove();
                const tag = document.createElement('span');
                tag.className = 'bf-tag'; tag.dataset.name = name; tag.textContent = '📖 ' + AWARD[award];
                tag.title = 'Not read yet for the ' + AWARD[award] + ' award';
                el.after(tag);
            }
        }
        return [...found].sort();
    }

    let lastSent = '', busy = false, again = false;
    async function run() {
        if (busy) { again = true; return; }
        busy = true;
        try {
            if (!need) need = await loadNeed();
            const names = scan();
            const sig = names.join('|');
            if (!names.length) status('No unread books on this page');
            else if (sig === lastSent) status(`${names.length} unread book${names.length === 1 ? '' : 's'} here · sent to Mission Control`);
            else {
                status(`${names.length} unread book${names.length === 1 ? '' : 's'} here · sending…`);
                await call('POST', '/api/books/report', { where: WHERE, names });
                lastSent = sig;
                status(`${names.length} unread book${names.length === 1 ? '' : 's'} here · sent to Mission Control`);
            }
        } catch (e) {
            status('Book Finder: ' + e.message + (/key/.test(e.message) ? ' (click to enter it)' : ''));
        } finally {
            busy = false;
            if (again) { again = false; setTimeout(run, 50); }
        }
    }
    function start() {
        if (!GM_getValue('key', '')) { status('Book Finder: click to enter your Mission Control key'); return; }
        need = null; run();
    }

    // The new inventory and SDB draw their items after the page loads, so look again whenever they change.
    let t = 0;
    const ours = n => n === chip || chip.contains(n) || !!(n.closest ? n.closest('.bf-tag') : n.parentElement && n.parentElement.closest('.bf-tag'));
    new MutationObserver(muts => {
        if (muts.every(m => ours(m.target) || ([...m.addedNodes, ...m.removedNodes].length && [...m.addedNodes, ...m.removedNodes].every(ours)))) return;
        clearTimeout(t); t = setTimeout(() => { if (need) run(); }, 400);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    start();
})();
