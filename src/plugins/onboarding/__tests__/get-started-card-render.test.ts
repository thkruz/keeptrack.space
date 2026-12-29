import { GetStartedCard } from '../get-started-card';

describe('GetStartedCard render states', () => {
  const missions = [
    { id: 'a', label: () => 'Mission A' },
    { id: 'b', label: () => 'Mission B', isVisible: () => false },
    { id: 'c', label: () => 'Mission C' },
  ];

  const makeCard = (state: Record<string, unknown>, list = missions, isAccountNeeded = (_mission: { id: string }) => false) => {
    const onDismiss = vi.fn();
    const onLaunch = vi.fn();
    const card = new GetStartedCard({
      getState: () => ({ isCardDismissed: false, status: 'skipped', checklist: {}, ...state }) as never,
      getMissions: () => list as never,
      onDismiss,
      onLaunch,
      isAccountNeeded,
    });

    return { card, onDismiss, onLaunch };
  };

  const slot = () => document.getElementById('drawer-getting-started-slot') as HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = '<div id="drawer-getting-started-slot">stale</div>';
  });

  it.each([[{ isCardDismissed: true }], [{ status: 'not-started' }], [{ status: 'in-progress' }]])('clears the slot when hidden by state %j', (state) => {
    makeCard(state).card.render();

    expect(slot().innerHTML).toBe('');
  });

  it('does nothing when the slot is missing', () => {
    document.body.innerHTML = '';

    expect(() => makeCard({}).card.render()).not.toThrow();
    expect(document.body.innerHTML).toBe('');
  });

  it('renders visible mission rows only, marks done ones and shows the percent ring', () => {
    makeCard({ checklist: { a: true } }).card.render();

    const rows = slot().querySelectorAll('[data-mission-id]');

    expect(Array.from(rows).map((row) => (row as HTMLElement).dataset.missionId)).toEqual(['a', 'c']);
    expect(rows[0].classList.contains('kt-get-started-row-done')).toBe(true);
    expect(rows[0].querySelector('.kt-get-started-check')?.textContent).toBe('\u2713');
    expect(rows[1].classList.contains('kt-get-started-row-done')).toBe(false);
    expect(rows[1].querySelector('.kt-get-started-check')?.textContent).toBe('');
    expect(slot().querySelector('.kt-get-started-percent')?.textContent).toBe('50%');
  });

  it('says which open tasks need a free account (Pro #988)', () => {
    const hint = (id: string) => slot().querySelector(`[data-mission-id="${id}"] .kt-onboarding-account-hint`)?.textContent;

    makeCard({}, missions, (mission) => mission.id === 'c').card.render();
    expect(hint('c')).toBe('Free account unlocks this');
    expect(hint('a')).toBeUndefined();

    makeCard({ checklist: { c: true } }, missions, (mission) => mission.id === 'c').card.render();
    expect(hint('c')).toBeUndefined();
  });

  it('launches the clicked mission and dismisses through the X', () => {
    const { card, onDismiss, onLaunch } = makeCard({});

    card.render();
    (slot().querySelector('[data-mission-id="c"]') as HTMLElement).click();
    (slot().querySelector('.kt-get-started-dismiss') as HTMLElement).click();

    expect(onLaunch).toHaveBeenCalledWith('c');
    expect(onLaunch).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders the completion card when every visible mission is done and dismisses it', () => {
    const { card, onDismiss } = makeCard({ checklist: { a: true, c: true } });

    card.render();

    expect(slot().querySelector('.kt-get-started-complete')).not.toBeNull();
    expect(slot().querySelectorAll('[data-mission-id]').length).toBe(0);
    (slot().querySelector('.kt-get-started-dismiss') as HTMLElement).click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('treats an empty mission list as complete', () => {
    makeCard({}, []).card.render();

    expect(slot().querySelector('.kt-get-started-complete')).not.toBeNull();
  });
});
