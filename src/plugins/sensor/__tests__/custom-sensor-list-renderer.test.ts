import { renderCustomSensorList } from '../custom-sensor-list-renderer';

describe('renderCustomSensorList precision', () => {
  const sensor = { uiName: 'RIDGE', objName: 'RIDGE', lat: 10.25, lon: -20, alt: 1.5, minAz: 0, maxAz: 360, minEl: 2.5, maxEl: 90, minRng: 0, maxRng: 2000 };

  it('shows the typed altitude without rounding to whole km', () => {
    const html = renderCustomSensorList([sensor as never], (k) => k, '');

    expect(html).toContain('1.5 km');
    expect(html).not.toContain('2 km');
    expect(html).toContain('10.25°');
    expect(html).toContain('-20°');
  });
});

describe('renderCustomSensorList escaping', () => {
  it('renders a hostile sensor name as text, not markup', () => {
    const hostile = '"><img src=x onerror=alert(1)>';
    const html = renderCustomSensorList(
      [{ uiName: hostile, objName: hostile, lat: 0, lon: 0, alt: 0, minAz: 0, maxAz: 360, minEl: 0, maxEl: 90, minRng: 0, maxRng: 1000 } as never],
      (k) => k,
      ''
    );

    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
