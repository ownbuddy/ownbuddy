// The tasks an AI without tools may do: all their text is in the prompt, and none is a Job hunt task. By name, so that a
// small file cannot slip another one through. A form is filled only when its part is known and is not Job hunt.
import { FILL_FORMS } from '../data/fill-forms.mjs';

const TASKS = ['notes-ask', 'notes-sum', 'notes-summary', 'learn-ask', 'reminder-draft', 'people-ask', 'letter-ask', 'letter-read', 'expense-ask', 'form-fill'];
const formPart = (params) => FILL_FORMS[String(params?.form ?? '')]?.module;
export const textTask = (kind, params) => TASKS.includes(kind) && (kind !== 'form-fill' || (!!formPart(params) && formPart(params) !== 'career'));
