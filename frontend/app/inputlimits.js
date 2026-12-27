'use strict';

// Reject the whole insert when the browser would silently keep only a prefix.
// Use the actual field limit and selection. Do not read filenames, log data, or
// alter IME composition. Native maxlength stays in place as the final bound.
const inputLimitWarnings = new WeakMap();
function guardTextLimit(event) {
  const field = event.target, max = field?.maxLength;
  if (!(max >= 0) || !event.cancelable || event.defaultPrevented || event.isComposing ||
      !['INPUT', 'TEXTAREA'].includes(field.tagName) || field.disabled || field.readOnly) return;
  const clipboard = event.clipboardData || event.dataTransfer;
  if (clipboard?.files?.length) return;
  const raw = clipboard ? clipboard.getData('text/plain') : event.data;
  if (!raw || (event.type === 'beforeinput' && !event.inputType?.startsWith('insert'))) return;
  const value = String(raw).replace(/\r\n?|\n/g, field.tagName === 'TEXTAREA' ? '\n' : '');
  const available = max - field.value.length + ((field.selectionEnd || 0) - (field.selectionStart || 0));
  if (value.length <= available) return;
  event.preventDefault();
  const now = Date.now();
  if (now - (inputLimitWarnings.get(field) || 0) < 3500) return;
  inputLimitWarnings.set(field, now);
  const reason = 'Text too long. This field accepts ' + max.toLocaleString('en-US') + ' characters. Nothing was added.';
  if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(reason, 'warn', null, { transient:true, silent:true });
  else { field.setCustomValidity(reason); field.reportValidity(); field.setCustomValidity(''); }
}

if (typeof document !== 'undefined') {
  document.addEventListener('beforeinput', guardTextLimit, true);
  document.addEventListener('paste', guardTextLimit, true);
}
if (typeof module !== 'undefined' && module.exports) module.exports = { guardTextLimit };
