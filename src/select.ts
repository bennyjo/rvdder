/** The parts of an `<option>` that `hasSelectableOption` reads, because the daemon has no DOM types. */
export interface OptionElement {
  value: string;
  label: string;
  matches(selector: string): boolean;
}

/** The parts of a `<select>` or a `<label>` that `hasSelectableOption` reads. */
export interface SelectOrLabel {
  tagName: string;
  options: ArrayLike<OptionElement>;
  control: SelectOrLabel | null;
}

/**
 * Runs in the page, and tells whether `selectOption(value)` can select an option now.
 * It follows Playwright's rule: the first option whose value or label is `value` must be enabled.
 * Labels also match after removing zero-width spaces and soft hyphens and collapsing whitespace,
 * and `:disabled` covers an option in a disabled `<optgroup>` too.
 * Anything but a select passes, so that `selectOption` reports the error.
 * Playwright sends this function's source to the page, so it uses nothing from outside its body.
 */
export function hasSelectableOption(element: unknown, value: string): boolean {
  const node = element as SelectOrLabel;
  const select = node.tagName === 'LABEL' ? node.control : node;
  if (select?.tagName !== 'SELECT')
    return true;
  const normalize = (text: string) => text.replace(/[\u200b\u00ad]/g, '').trim().replace(/\s+/g, ' ');
  const option = Array.from(select.options).find(option =>
    option.value === value || option.label === value || normalize(option.label) === normalize(value));
  return !!option && !option.matches(':disabled');
}
