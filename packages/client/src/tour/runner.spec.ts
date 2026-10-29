import { describe, expect, it } from 'vitest';
import type { TourBeforeAction } from '@ecms/shared';
import { TourRunner, type RunStep, type StepView, type TourEndReason, type TourHost } from './runner';

/** A page made of test ids: `present` is what is on screen; the host records what the runner did. */
class FakeHost implements TourHost<string> {
  present = new Set<string>();
  path = '/';
  rendered: StepView<string>[] = [];
  paused = 0;
  cleared = 0;
  befores: string[] = [];
  clicks = new Map<string, () => void>();
  visibles = new Map<string, () => void>();
  navigated: string[] = [];

  async waitFor(ids: readonly string[]): Promise<string | null> {
    return ids.find((id) => this.present.has(id)) ?? null;
  }
  async before(a: TourBeforeAction): Promise<void> {
    this.befores.push(a);
  }
  render(v: StepView<string>): void {
    this.rendered.push(v);
  }
  renderPaused(): void {
    this.paused++;
  }
  clear(): void {
    this.cleared++;
  }
  onClick(target: string, cb: () => void): () => void {
    this.clicks.set(target, cb);
    return () => this.clicks.delete(target);
  }
  onVisible(id: string, cb: () => void): () => void {
    this.visibles.set(id, cb);
    return () => this.visibles.delete(id);
  }
  url(): string {
    return this.path;
  }
  navigate(url: string): void {
    this.navigated.push(url);
    this.path = url;
  }
  get current(): string | undefined {
    return this.rendered.at(-1)?.step.id;
  }
}

const step = (id: string, over: Partial<RunStep> = {}): RunStep => ({ id, anchors: [`a-${id}`], title: id, text: id, ...over });
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(steps: RunStep[], present: string[] = steps.flatMap((s) => s.anchors)) {
  const host = new FakeHost();
  for (const p of present) host.present.add(p);
  const ends: [TourEndReason, number][] = [];
  const runner = new TourRunner(host, steps, { anchorWaitMs: 10, onEnd: (r, i) => ends.push([r, i]) });
  return { host, runner, ends };
}

describe('TourRunner: an explain tour', () => {
  it('next, prev, finish: each step on its target, the end reported once', async () => {
    const { host, runner, ends } = setup([step('a'), step('b'), step('c')]);
    await runner.start();
    expect(host.current).toBe('a');
    expect(host.rendered[0]).toMatchObject({ index: 0, total: 3, first: true, last: false, target: 'a-a', task: false });
    await runner.next();
    await runner.next();
    expect(host.rendered.at(-1)).toMatchObject({ index: 2, last: true });
    await runner.prev();
    expect(host.current).toBe('b');
    await runner.next();
    await runner.next(); // past the last = finish
    expect(ends).toEqual([['done', 2]]);
    expect(runner.state).toBe('ended');
    runner.finish();
    expect(ends.length).toBe(1);
  });

  it('a step whose target never shows is skipped (both ways); none at all = a centered card; orCenter keeps it', async () => {
    const { host, runner } = setup([step('a'), step('gone'), step('free', { anchors: [] }), step('maybe', { orCenter: true })], ['a-a']);
    await runner.start();
    await runner.next();
    expect(host.current).toBe('free');
    expect(host.rendered.at(-1)!.target).toBeNull();
    await runner.next();
    expect(host.rendered.at(-1)).toMatchObject({ step: { id: 'maybe' }, target: null });
    await runner.prev();
    await runner.prev();
    expect(host.current).toBe('a'); // «gone» skipped going back too
  });

  it('«التالي» pressed again while the next step waits for its target does not start the wait over', async () => {
    const { host, runner } = setup([step('a'), step('b', { orCenter: true }), step('c')], ['a-a', 'a-c']);
    await runner.start();
    let waits = 0;
    let release!: () => void;
    host.waitFor = async (ids: readonly string[]) => {
      waits++;
      await new Promise<void>((r) => { release = r; });
      return ids.find((id) => host.present.has(id)) ?? null;
    };
    const first = runner.next();
    await flush();
    void runner.next();
    void runner.next();
    await flush();
    expect(waits).toBe(1);
    expect(host.current).toBe('a');
    release();
    await first;
    expect(host.current).toBe('b');
    expect(host.rendered.at(-1)).toMatchObject({ index: 1, target: null });
  });

  it('the first visible anchor of the list is the target', async () => {
    const { host, runner } = setup([step('x', { anchors: ['table', 'cards'] })], ['cards']);
    await runner.start();
    expect(host.rendered[0]!.target).toBe('cards');
  });

  it('nothing could be shown: `empty` (nothing to record)', async () => {
    const { runner, ends } = setup([step('a'), step('b')], []);
    await runner.start();
    expect(ends).toEqual([['empty', -1]]);
  });

  it('before actions run in order before the step', async () => {
    const { host, runner } = setup([step('a', { before: ['open-drawer', 'open-group:students'] })]);
    await runner.start();
    expect(host.befores).toEqual(['open-drawer', 'open-group:students']);
  });

  it('skip, never and a new address end it (skipped / never / closed)', async () => {
    for (const [act, reason] of [['skip', 'skipped'], ['never', 'never']] as const) {
      const { runner, ends } = setup([step('a'), step('b')]);
      await runner.start();
      runner[act]();
      expect(ends).toEqual([[reason, 0]]);
    }
    const { runner, ends, host } = setup([step('a')]);
    await runner.start();
    host.path = '/elsewhere';
    await runner.routeChanged('/elsewhere');
    expect(ends).toEqual([['closed', 0]]);
    expect(host.cleared).toBeGreaterThan(0);
  });
});

describe('TourRunner: a task tour («أرني كيف»)', () => {
  it('advances on a click in the target, on a route, on a visible test id — never by itself', async () => {
    const steps = [
      step('new', { advanceOn: 'route:/m/group/new', at: '/m/group' }),
      step('fill', { advanceOn: 'visible:schedule-day-0', at: '/m/group/new' }),
      step('save', { advanceOn: 'route:/m/group/:id', at: '/m/group/new' }),
      step('generate', { advanceOn: 'click', at: '/m/group/:id' }),
    ];
    const { host, runner, ends } = setup(steps);
    host.path = '/m/group';
    await runner.start();
    expect(runner.isTask).toBe(true);
    expect(host.rendered[0]).toMatchObject({ task: true, step: { id: 'new' } });
    // a route that is not the advance: the target is still there, the step stays
    await runner.routeChanged('/m/group?q=1');
    expect(host.current).toBe('new');
    host.path = '/m/group/new';
    await runner.routeChanged('/m/group/new');
    expect(host.current).toBe('fill');
    host.visibles.get('schedule-day-0')!();
    await flush();
    expect(host.current).toBe('save');
    host.path = '/m/group/new'; // `new` is not an id
    await runner.routeChanged('/m/group/new');
    expect(host.current).toBe('save');
    host.path = '/m/group/31';
    await runner.routeChanged('/m/group/31');
    expect(host.current).toBe('generate');
    host.clicks.get('a-generate')!();
    await flush();
    expect(ends).toEqual([['done', 3]]);
  });

  it('a step of another page (`at`) is skipped at once: the path the owner took decides', async () => {
    const steps = [
      step('choose', { advanceOn: 'route:/m/student/*', at: '/m/student' }),
      step('import', { advanceOn: 'visible:import-done', at: '/m/student/import' }),
      step('one', { advanceOn: 'route:/m/student/:id', at: '/m/student/new' }),
    ];
    const { host, runner } = setup(steps);
    host.path = '/m/student';
    await runner.start();
    host.path = '/m/student/new';
    await runner.routeChanged('/m/student/new');
    expect(host.current).toBe('one');
  });

  it('leaving the path pauses it («استكمال الجولة»); resume goes back to the step\'s page', async () => {
    const steps = [step('new', { advanceOn: 'route:/m/teacher/new', at: '/m/teacher' }), step('fill', { advanceOn: 'route:/m/teacher/:id', at: '/m/teacher/new' })];
    const { host, runner, ends } = setup(steps);
    host.path = '/m/teacher';
    await runner.start();
    host.present.delete('a-new'); // another page: the target is gone
    host.path = '/notifications';
    await runner.routeChanged('/notifications');
    expect(runner.state).toBe('paused');
    expect(host.paused).toBe(1);
    host.present.add('a-new');
    await runner.resume();
    expect(host.navigated).toEqual(['/m/teacher']);
    expect(runner.state).toBe('running');
    expect(host.current).toBe('new');
    runner.pause();
    runner.close();
    expect(ends).toEqual([['closed', 0]]);
  });

  it('a step whose advance already holds moves on at once', async () => {
    const { host, runner } = setup([step('open', { advanceOn: 'route:/pos' }), step('scan')]);
    host.path = '/pos';
    await runner.start();
    await flush();
    expect(host.current).toBe('scan');
  });
});
