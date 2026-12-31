/*
 * Harbor's additions to the noVNC viewer in qemus/qemu: a shared clipboard that needs no panel, and a machine screen
 * that follows the browser window. Loaded by vnc.html before UI.start(); it wraps UI's methods and changes no noVNC file.
 *
 * Browser -> machine
 *   Paste shortcut   The key is held back, the browser's own "paste" event hands over the text (no permission prompt,
 *                    works over plain http), the text goes to the machine, then the key does.
 *   Coming back      Where the browser allows reading the clipboard (Chrome over https), it is read when the window gets
 *                    the focus, so the paste entries of the machine's own menus work too.
 * Machine -> browser
 *   Copied text goes to the browser's clipboard at once, or at the next key or click if the browser wants one.
 *
 * On a Mac, Cmd+C / X / V are sent as Ctrl+C / X / V (Shift is kept: Cmd+Shift+V pastes in a terminal).
 */
import UI from './ui.js';
import RFB from '../core/rfb.js';
import Deflator from '../core/deflator.js';
import KeyTable from '../core/input/keysym.js';
import { isMac } from '../core/util/browser.js';
import * as Log from '../core/util/logging.js';

// QEMU drops the connection at 1 MiB of clipboard data
const MAX_BYTES = 1000 * 1000;
const PASTE_EVENT_MS = 200; // the browser fires "paste" right after the key, or never
const SETTLE_MS = 120; // for the machine to learn that there is new text, before the key arrives

const mac = isMac();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let lastText = null; // the text both sides are known to have
let pendingCopy = null; // copied in the machine, not yet accepted by the browser
let readAllowed = false;
let readAsked = false;
let pasteWaiter = null;
const held = { Control: false, Shift: false, Alt: false, Meta: false };

const onScreen = () => UI.connected && UI.rfb && !UI.rfb.viewOnly &&
    document.getElementById('noVNC_container').contains(document.activeElement);

/* ---- browser -> machine ---- */

// noVNC follows the protocol: CR LF line ends and a NUL at the end. QEMU hands the bytes to the machine as they are, so
// they would be pasted there. Send plain text instead.
RFB.messages.extendedClipboardProvide = (sock, formats, [text]) => {
    const bytes = new TextEncoder().encode(text);
    const block = new Uint8Array(4 + bytes.length);
    new DataView(block.buffer).setUint32(0, bytes.length);
    block.set(bytes, 4);
    const packed = new Deflator().deflate(block);
    const data = new Uint8Array(4 + packed.length);
    data.set(RFB.messages._buildExtendedClipboardFlags([1 << 28], formats)); // 28: "provide"
    data.set(packed, 4);
    RFB.messages.clientCutText(sock, data, true);
};

// true when the machine was told about new text
function toMachine(raw) {
    const text = raw.replace(/\r\n?/g, '\n');
    if (!text || text === lastText || !UI.rfb) return false;
    if (new TextEncoder().encode(text).length > MAX_BYTES) {
        UI.showStatus('The clipboard is too big to share with the machine (1 MB at most)', 'warn');
        return false;
    }
    lastText = text;
    pendingCopy = null;
    UI.rfb.clipboardPasteFrom(text);
    return true;
}

async function readBrowser() {
    try {
        return await navigator.clipboard.readText();
    } catch (err) {
        Log.Debug('Clipboard not readable: ' + err);
        return '';
    }
}

// Only Chromium has this permission. Firefox and Safari show a "Paste" bubble at every read, so they are left alone.
async function watchReadPermission() {
    if (!window.isSecureContext || !navigator.clipboard?.readText) return;
    try {
        const status = await navigator.permissions.query({ name: 'clipboard-read' });
        const update = () => { readAllowed = status.state === 'granted'; readAsked = status.state !== 'prompt'; };
        update();
        status.addEventListener('change', () => { update(); syncOnFocus(); });
    } catch {
        readAsked = true;
    }
    syncOnFocus();
}

async function syncOnFocus() {
    if (readAllowed && UI.connected && document.hasFocus()) toMachine(await readBrowser());
}

function nextPasteEvent() {
    return new Promise((resolve) => {
        const timer = setTimeout(() => { pasteWaiter = null; resolve(null); }, PASTE_EVENT_MS);
        pasteWaiter = (text) => { clearTimeout(timer); pasteWaiter = null; resolve(text); };
    });
}

/* ---- machine -> browser ---- */

// Works without https, inside a key press or click
function copyWithEvent(text) {
    const fill = (e) => {
        e.clipboardData.setData('text/plain', text);
        e.preventDefault();
        e.stopImmediatePropagation();
    };
    document.addEventListener('copy', fill, { capture: true, once: true });
    try {
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        document.removeEventListener('copy', fill, { capture: true });
    }
}

async function toBrowser(text) {
    let done = false;
    if (window.isSecureContext && navigator.clipboard?.writeText) {
        done = await navigator.clipboard.writeText(text).then(() => true, () => false);
    }
    if (!done) done = copyWithEvent(text);
    if (done) {
        lastText = text;
        if (pendingCopy === text) pendingCopy = null;
    }
}

function flushCopy() {
    if (pendingCopy !== null) toBrowser(pendingCopy);
}

const clipboardReceive = UI.clipboardReceive;
UI.clipboardReceive = (e) => {
    clipboardReceive(e);
    const text = e.detail.text;
    if (!text || text === lastText) return;
    // Another window has the focus: its clipboard may be newer, so do not write over it later
    if (!document.hasFocus()) return;
    pendingCopy = text;
    toBrowser(text);
};

/* ---- shortcuts ---- */

// [plain, with Shift]: QEMU presses Caps Lock by itself when the letter's case does not match Shift
const SHORTCUTS = {
    KeyC: [KeyTable.XK_c, KeyTable.XK_C],
    KeyX: [KeyTable.XK_x, KeyTable.XK_X],
    KeyV: [KeyTable.XK_v, KeyTable.XK_V],
};

// Cmd reaches the machine as its Super key. Swap it for Ctrl at once, Ctrl first: Super pressed and released on its own
// opens the machine's main menu.
function cmdToCtrl() {
    UI.rfb.sendKey(KeyTable.XK_Control_L, 'ControlLeft', true);
    UI.rfb.sendKey(KeyTable.XK_Alt_L, 'MetaLeft', false);
    UI.rfb.sendKey(KeyTable.XK_Super_L, 'MetaRight', false);
}

// The user may have let go of Ctrl and Shift by the time the key is sent, so they are sent along when needed. On a Mac
// noVNC releases Shift right away while Cmd is down, so there Shift is always sent.
function sendShortcut(code, shift, cmd) {
    const rfb = UI.rfb;
    if (!rfb) return;
    const addCtrl = cmd || !held.Control;
    const addShift = shift && (mac || !held.Shift);
    const keysym = SHORTCUTS[code][shift ? 1 : 0];
    if (addCtrl) rfb.sendKey(KeyTable.XK_Control_L, 'ControlLeft', true);
    if (addShift) rfb.sendKey(KeyTable.XK_Shift_L, 'ShiftLeft', true);
    rfb.sendKey(keysym, code, true);
    rfb.sendKey(keysym, code, false);
    if (addShift) rfb.sendKey(KeyTable.XK_Shift_L, 'ShiftLeft', false);
    if (addCtrl) rfb.sendKey(KeyTable.XK_Control_L, 'ControlLeft', false);
}

let pasting = false;
async function paste(code, shift, cmd, fromEvent) {
    if (pasting) return;
    pasting = true;
    if (cmd) cmdToCtrl();
    try {
        let text = fromEvent ? await nextPasteEvent() : null;
        if (text === null && readAllowed) text = await readBrowser();
        if (text && toMachine(text)) await sleep(SETTLE_MS);
        sendShortcut(code, shift, cmd);
    } finally {
        pasting = false;
    }
}

function trackModifiers(e) {
    held.Control = e.ctrlKey;
    held.Shift = e.shiftKey;
    held.Alt = e.altKey;
    held.Meta = e.metaKey;
}

window.addEventListener('keydown', (e) => {
    trackModifiers(e);
    if (!onScreen()) return;
    flushCopy();
    if (!(e.code in SHORTCUTS) || e.altKey) return;

    const cmd = mac && e.metaKey && !e.ctrlKey;
    const ctrl = e.ctrlKey && !e.metaKey;
    if (e.code === 'KeyV' && (cmd || (ctrl && !mac))) {
        // Not prevented: the browser's own paste follows
        e.stopImmediatePropagation();
        if (e.repeat) e.preventDefault(); else paste(e.code, e.shiftKey, cmd, true);
    } else if (e.code === 'KeyV' && ctrl && readAllowed) {
        // Ctrl+V on a Mac is no paste for the browser
        e.stopImmediatePropagation();
        e.preventDefault();
        if (!e.repeat) paste(e.code, e.shiftKey, false, false);
    } else if (cmd) {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (!e.repeat) { cmdToCtrl(); sendShortcut(e.code, e.shiftKey, true); }
    }
}, true);
window.addEventListener('keyup', (e) => {
    trackModifiers(e);
    if (onScreen()) flushCopy();
}, true);

window.addEventListener('paste', (e) => {
    if (!pasteWaiter) return;
    e.preventDefault();
    pasteWaiter(e.clipboardData?.getData('text/plain') ?? '');
}, true);

window.addEventListener('pointerup', async () => {
    flushCopy();
    if (!readAsked && UI.connected && window.isSecureContext) {
        readAsked = true; // Chrome asks once; the answer arrives as a permission change
        toMachine(await readBrowser());
    }
}, true);
window.addEventListener('focus', syncOnFocus);
window.addEventListener('blur', () => {
    pendingCopy = null;
    held.Control = held.Shift = held.Alt = held.Meta = false;
});

/* ---- screen size ---- */

// "Remote resizing" alone cuts the picture off while the machine keeps another size (starting up, sign-in, an old
// system). Scaling as well fits it to the window, and does nothing once the sizes are equal.
function fitWhileRemote() {
    if (UI.rfb && UI.getSetting('resize') === 'remote') UI.rfb.scaleViewport = true;
}
const applyResizeMode = UI.applyResizeMode;
UI.applyResizeMode = () => { applyResizeMode(); fitWhileRemote(); };

const connectFinished = UI.connectFinished;
UI.connectFinished = (e) => {
    lastText = null;
    pendingCopy = null;
    connectFinished(e);
    fitWhileRemote();
    syncOnFocus();
};

watchReadPermission();
