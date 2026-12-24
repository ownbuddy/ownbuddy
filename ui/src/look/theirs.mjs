// Which text on a page a person or Claude wrote. While a page of the new look is drawn, html.mjs puts two marks
// around every plain value; phrases.mjs rewords only what is outside them, and app.mjs takes them out before
// anything is sent. The marks are two code points that are never valid in real text, and any that arrive in a
// value are removed first. The store belongs to one request, so nothing carries over to another or to the classic look.
import { AsyncLocalStorage } from 'node:async_hooks';

export const OPEN = '\uFDD0';
export const CLOSE = '\uFDD1';
export const marking = new AsyncLocalStorage(); // app.mjs: run(true, ...) around one request of the new look
const MARKS = /[\uFDD0\uFDD1]/g;
export const unmarked = (text) => text.replace(MARKS, '');
// The same for a data module: an app word only while a page of the new look is drawn, so its data stays plain elsewhere.
export const appData = (text) => (marking.getStore() ? new String(text) : text);
export const theirs = (html) => (html && marking.getStore() ? `${OPEN}${html}${CLOSE}` : html);
