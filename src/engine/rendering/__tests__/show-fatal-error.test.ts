import { afterEach, describe, expect, it } from 'vitest';
import { showFatalError } from '../show-fatal-error';

describe('showFatalError', () => {
  afterEach(() => {
    document.body.className = '';
    document.body.innerHTML = '';
    settingsManager.isMobileModeEnabled = false;
  });

  it('replaces the body with the error page and throws the title', () => {
    expect(() => showFatalError({ title: 'No GL', description: 'desc', recommendations: ['one', 'two'] })).toThrow('No GL');
    expect(document.body.className).toBe('a11y-error');
    expect(document.body.getAttribute('role')).toBe('alert');
    expect(document.body.querySelectorAll('.a11y-error__list li')).toHaveLength(2);
    expect(document.body.querySelector('.a11y-error__title')!.textContent).toBe('No GL');
    expect(document.body.querySelector('.a11y-error__detail')).toBeNull();
  });

  it('shows the technical detail when given', () => {
    expect(() => showFatalError({ title: 'T', description: 'd', recommendations: [], technicalDetail: 'ctx lost' })).toThrow('T');
    expect(document.body.querySelector('.a11y-error__detail-value')!.textContent).toBe('ctx lost');
  });

  it('uses the mobile copyright notice in mobile mode', () => {
    settingsManager.isMobileModeEnabled = false;
    expect(() => showFatalError({ title: 'T', description: 'd', recommendations: [] })).toThrow();
    const desktop = document.body.querySelector('.a11y-error__copyright')!.textContent!.trim();

    settingsManager.isMobileModeEnabled = true;
    expect(() => showFatalError({ title: 'T', description: 'd', recommendations: [] })).toThrow();
    const mobile = document.body.querySelector('.a11y-error__copyright')!.textContent!.trim();

    expect(mobile).not.toBe(desktop);
  });
});
