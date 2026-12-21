// ==UserScript==
// @name         Avatar Import for Mission Control
// @namespace    http://tampermonkey.net/
// @license      GNU GPLv3
// @version      2026-12-21.4
// @description  Reads the avatars you have from your Neoboard settings and adds them to Mission Control's Avatars page
// @author       gurase
// @match        https://www.neopets.com/settings/neoboards*
// @match        https://www.neopets.com/neoboards/preferences.phtml*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=neopets.com
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      npmc.baddnsihave.duckdns.org
// @downloadURL https://raw.githubusercontent.com/gurase/gurase-userscripts/main/AvatarImport.user.js
// @updateURL   https://raw.githubusercontent.com/gurase/gurase-userscripts/main/AvatarImport.user.js
// ==/UserScript==

(function () {
    'use strict';

    const MC = 'https://npmc.baddnsihave.duckdns.org';
    // Same key as Book Finder: Tampermonkey keeps each script's values apart, so it is asked for once here too.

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
                    else reject(new Error(r.status === 401 ? 'wrong key – copy it again from Mission Control' : r.status === 404 ? 'Mission Control needs updating before it can take avatars' : (j.error || 'Mission Control said ' + r.status)));
                },
                onerror: () => reject(new Error("couldn't reach Mission Control")),
                ontimeout: () => reject(new Error('Mission Control took too long')),
                timeout: 30000,
            });
        });
    }
    function askKey() {
        const k = prompt('Avatar Import: paste your key from Mission Control (Avatars page → Copy your key).', GM_getValue('key', ''));
        if (k == null) return false;
        GM_setValue('key', k.trim()); GM_setValue('sent', '');
        return !!k.trim();
    }
    GM_registerMenuCommand('Set Mission Control key', () => { if (askKey()) run(true); });
    GM_registerMenuCommand('Send avatars to Mission Control again', () => run(true));

    // ---------- status chip ----------
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:99999;padding:8px 14px;border-radius:99px;border:2px solid #191c55;background:#fff8e1;color:#191c55;font:700 13px/1.3 system-ui,sans-serif;box-shadow:0 3px 0 rgba(0,0,0,.25);cursor:pointer;max-width:380px;text-align:left;white-space:pre-line';
    chip.title = 'Avatar Import – click to send again';
    chip.addEventListener('click', () => run(true));
    const status = t => { chip.textContent = '🖼️ ' + t; if (!chip.isConnected) document.body.appendChild(chip); };

    // ---------- the avatars Neopets lists as yours ----------
    // Only the avatars listed after the "Secret Avatars" heading count. The ones above it (species, faeries, default
    // and so on) are sent separately so Mission Control can take them off Already have.
    const fileOf = v => String(v || '').trim().split('/').pop().replace(/\.(gif|png|jpe?g)(\?.*)?$/i, '');
    const SECRET = /^\W*secret\s+avatars?\W*$/i;
    function findSecretMarker() {
        for (const g of document.querySelectorAll('optgroup')) if (SECRET.test(g.label || '')) return g;
        // the innermost element whose own text is "Secret Avatars" (an option, a heading, a tab…)
        const hits = [...document.querySelectorAll('body *')].filter(el => el !== chip && SECRET.test(el.textContent || ''));
        return hits.find(el => ![...el.children].some(c => SECRET.test(c.textContent || ''))) || null;
    }
    function readAvatars() {
        const found = []; // [element, file name]
        for (const sel of [...document.querySelectorAll('select')].filter(s => /av/i.test(s.name || s.id || ''))) {
            for (const o of sel.options) {
                const f = fileOf(o.value);
                if (!f || /^\W*$/.test(o.textContent.trim()) || !/^[\w.-]+$/.test(f)) continue;
                found.push([o, f]);
            }
        }
        // A page without the dropdown: use the avatar pictures on it (including CSS backgrounds and data attributes).
        if (!found.length) {
            for (const el of document.querySelectorAll('[src*="/neoboards/avatars/"], [style*="/neoboards/avatars/"], [data-src*="/neoboards/avatars/"]')) {
                const m = (el.getAttribute('src') || el.getAttribute('data-src') || el.getAttribute('style') || '').match(/\/neoboards\/avatars\/([\w.-]+?)\.(?:gif|png|jpe?g)/i);
                if (m) found.push([el, m[1]]);
            }
        }
        const marker = findSecretMarker();
        const secret = new Set(), other = new Set();
        for (const [el, f] of found) {
            // FOLLOWING (4) is set for elements after the marker, including ones inside it (an optgroup)
            if (marker && (marker.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) secret.add(f); else other.add(f);
        }
        for (const f of secret) other.delete(f);
        return { secret: [...secret], other: [...other].sort(), // secret stays in page order: Mission Control lists them the same way
             marker: !!marker, any: found.length > 0 };
    }

    let busy = false;
    async function run(force) {
        if (busy) return;
        const found = readAvatars(), avatars = found.secret;
        if (!found.any) return status("Couldn't find your avatar list on this page");
        if (!found.marker) return status("Couldn't find the \"Secret Avatars\" heading on this page, so nothing was sent");
        if (!avatars.length) return status('No avatars found under "Secret Avatars"');
        if (!GM_getValue('key', '') && !askKey()) return status(`${avatars.length} avatars here · click to set your Mission Control key`);
        const sig = avatars.join('|') + '#' + found.other.join('|');
        if (!force && sig === GM_getValue('sent', '')) return status(`${avatars.length} avatars · already in Mission Control`);
        busy = true;
        status(`Sending ${avatars.length} avatars to Mission Control…`);
        try {
            const r = await call('POST', '/api/avatars/import', { avatars, notSecret: found.other });
            GM_setValue('sent', sig);
            const lines = [`${r.onNeopets} secret avatars here · ${r.haveCount} in Mission Control`];
            if (r.added.length) lines.push(`Added ${r.added.length}: ${r.added.slice(0, 8).join(', ')}${r.added.length > 8 ? '…' : ''}` + (r.movedFromNeeded.length ? ` (${r.movedFromNeeded.length} taken off Needed)` : ''));
            else lines.push('Nothing new to add');
            if (r.removedNotSecret && r.removedNotSecret.length) lines.push(`Took ${r.removedNotSecret.length} non-secret avatars off Already have`);
            if (r.notOnNeopets.length) lines.push(`${r.notOnNeopets.length} in Mission Control but not here: ${r.notOnNeopets.slice(0, 5).join(', ')}${r.notOnNeopets.length > 5 ? '…' : ''}`);
            if (r.added.length || (r.removedNotSecret && r.removedNotSecret.length)) lines.push('Copy the avatars pet page again from Mission Control.');
            status(lines.join('\n'));
            if (r.notOnNeopets.length) console.log('Avatar Import: in Mission Control but not on this page:', r.notOnNeopets);
        } catch (e) {
            status('Not sent: ' + e.message);
        } finally { busy = false; }
    }

    // The settings page may draw the avatar list after it loads, so look again for a few seconds.
    let tries = 0;
    (function start() {
        if (readAvatars().secret.length || ++tries > 20) return run(false);
        status('Looking for your avatar list…');
        setTimeout(start, 500);
    })();
})();
