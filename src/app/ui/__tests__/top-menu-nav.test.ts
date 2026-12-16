import { addTopMenuNavItem, attachTopMenuNavHost, getTopMenuNavItems, type TopMenuNavItem } from '@app/app/ui/top-menu-nav';

const item = (id: string, order: number): TopMenuNavItem => ({ id, order, icon: `${id}.png`, tooltip: id });

describe('top menu nav registry', () => {
  it('lists nothing while no top menu is attached', () => {
    addTopMenuNavItem(item('p1-layers-btn', 2));

    expect(getTopMenuNavItems()).toEqual([]);
  });

  it('merges the host items with app items, sorted by order, one entry per id', () => {
    const own: TopMenuNavItem[] = [item('p1-fullscreen-btn', 4)];
    const handle = attachTopMenuNavHost(() => own);

    addTopMenuNavItem(item('p1-search-btn', 5));
    addTopMenuNavItem(item('p1-layers-btn', 2));
    addTopMenuNavItem({ ...item('p1-layers-btn', 2), tooltip: 'Layers' });
    own.push(item('p1-sound-btn', 1));

    const ids = getTopMenuNavItems().map((i) => i.id);

    expect(ids).toEqual(['p1-sound-btn', 'p1-layers-btn', 'p1-fullscreen-btn', 'p1-search-btn']);
    expect(getTopMenuNavItems().find((i) => i.id === 'p1-layers-btn')?.tooltip).toBe('Layers');

    handle.dispose();
    expect(getTopMenuNavItems()).toEqual([]);
  });

  it('returns frozen copies', () => {
    const handle = attachTopMenuNavHost(() => []);

    addTopMenuNavItem(item('p1-frozen-btn', 9));
    const list = getTopMenuNavItems();

    expect(Object.isFrozen(list)).toBe(true);
    expect(Object.isFrozen(list[0])).toBe(true);
    handle.dispose();
  });
});
