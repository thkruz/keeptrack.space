import { bindEditSatFieldLimits } from '@app/plugins/edit-sat/edit-sat-field-limits';

const input = (id: string) => document.getElementById(id) as HTMLInputElement;

const keyup = (id: string, value: string): string => {
  input(id).value = value;
  input(id).dispatchEvent(new KeyboardEvent('keyup'));

  return input(id).value;
};

const keydown = (id: string, code: string, ctrlKey = false): boolean => {
  const event = new KeyboardEvent('keydown', { code, ctrlKey, cancelable: true });

  input(id).dispatchEvent(event);

  return event.defaultPrevented;
};

describe('bindEditSatFieldLimits', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="editSat">
      <input id="es-scc" /><input id="es-country" /><input id="es-ecen" /><input id="es-day" /><input id="es-inc" />
      <input id="es-rasc" /><input id="es-meanmo" /><input id="es-argPe" /><input id="es-meana" />
    </div>`;
    bindEditSatFieldLimits('es');
  });

  it('clamps each orbital element to its range', () => {
    expect(keyup('es-day', '-1')).toBe('000.00000000');
    expect(keyup('es-day', '400')).toBe('366.00000000');
    expect(keyup('es-inc', '-1')).toBe('000.0000');
    expect(keyup('es-inc', '200')).toBe('180.0000');
    expect(keyup('es-rasc', '400')).toBe('360.0000');
    expect(keyup('es-argPe', '-5')).toBe('000.0000');
    expect(keyup('es-meana', '361')).toBe('360.0000');
    expect(keyup('es-meanmo', '19')).toBe('18.00000000');
    expect(keyup('es-inc', '45')).toBe('45');
  });

  it('allows only digits and editing keys in numeric fields, and no period in eccentricity', () => {
    expect(keydown('es-scc', 'Digit5')).toBe(false);
    expect(keydown('es-scc', 'KeyB')).toBe(true);
    expect(keydown('es-scc', 'KeyA', true)).toBe(false);
    expect(keydown('es-scc', 'Backspace')).toBe(false);
    expect(keydown('es-country', 'KeyB')).toBe(false);
    expect(keydown('es-ecen', 'Period')).toBe(true);
  });

  it('does nothing when the form is absent', () => {
    document.body.innerHTML = '';

    expect(() => bindEditSatFieldLimits('es')).not.toThrow();
  });
});
