import { expect, test } from '@playwright/test';
import { hasSelectableOption, type OptionElement, type SelectOrLabel } from '../src/select.js';

/** A stand-in for an `<option>`. `disabled` stands for anything that makes it match `:disabled`, such as a disabled `<optgroup>`. */
function option(value: string, label: string, disabled = false): OptionElement {
  return { value, label, matches: selector => selector === ':disabled' && disabled };
}

function select(...options: OptionElement[]): SelectOrLabel {
  return { tagName: 'SELECT', options, control: null };
}

test('finds an option by its value or its label', () => {
  const sizes = select(option('s', 'Small'), option('l', 'Large'));
  expect(hasSelectableOption(sizes, 'l')).toBe(true);
  expect(hasSelectableOption(sizes, 'Large')).toBe(true);
  expect(hasSelectableOption(sizes, 'Medium')).toBe(false);
});

test('matches a label the way Playwright does, ignoring soft hyphens, zero-width spaces, and extra whitespace', () => {
  expect(hasSelectableOption(select(option('xl', 'Extra\u00adlarge')), 'Extralarge')).toBe(true);
  expect(hasSelectableOption(select(option('xl', 'Extra\u200blarge')), 'Extralarge')).toBe(true);
  expect(hasSelectableOption(select(option('xl', '  Extra \n large ')), 'Extra large')).toBe(true);
});

test('needs the first matching option to be enabled, as selectOption does', () => {
  expect(hasSelectableOption(select(option('l', 'Large', true)), 'Large')).toBe(false);
  // selectOption takes the first match and waits for it, even when a later option has the same label.
  expect(hasSelectableOption(select(option('l1', 'Large', true), option('l2', 'Large')), 'Large')).toBe(false);
  expect(hasSelectableOption(select(option('l1', 'Large'), option('l2', 'Large', true)), 'Large')).toBe(true);
});

test('follows a label to its select, and passes anything else so that selectOption reports the error', () => {
  const label = (control: SelectOrLabel | null): SelectOrLabel => ({ tagName: 'LABEL', options: [], control });
  expect(hasSelectableOption(label(select(option('l', 'Large'))), 'Medium')).toBe(false);
  expect(hasSelectableOption(label(null), 'Medium')).toBe(true);
  expect(hasSelectableOption({ tagName: 'DIV', options: [], control: null }, 'Medium')).toBe(true);
});
