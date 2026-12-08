// Tries many orderings of tray actions, server events and slow answers against the tray controller, and checks
// the ownership rules after every step. fast-check decides which pending promise resolves next.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { TrayController } = require('../dist/tray/controller');

const tick = () => new Promise(resolve => setImmediate(resolve));
const action = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom('start', 'stop', 'open', 'poll') },
  { weight: 2, arbitrary: fc.constantFrom('crash', 'foreignUp', 'foreignDown') },
  { weight: 1, arbitrary: fc.constant('quit') });

async function scenario(s, actions, stopAnswers, readyAnswers) {
  const target = { url: 'http://127.0.0.1:40333', open: 'http://127.0.0.1:40333' };
  const world = { foreign: false, sawForeign: false, children: [], quitting: false, quit: false, launches: 0, opens: 0, stops: 0, problems: [] };
  const alive = () => world.children.filter(child => child.alive);
  const problem = text => world.problems.push(text);
  // Every answer from outside the controller arrives when the scheduler says so, not immediately.
  const later = label => s.schedule(Promise.resolve(), label);
  const ops = {
    target: () => ({ ...target }), configured: () => ({ ...target }),
    changed: view => { if (view.detail.startsWith('Existing server')) world.sawForeign = true; },
    probe: () => later('probe').then(() => { if (!world.foreign && !alive().some(child => child.listening)) throw Error('no answer'); return {}; }),
    open: () => { world.opens++; if (world.quitting || world.quit) problem('opened the browser during or after Quit'); return later('open'); },
    launch: () => {
      world.launches++;
      if (alive().length) problem('launched a second server while its own earlier server was still alive');
      if (world.quitting || world.quit) problem('launched a server during or after Quit');
      if (world.sawForeign) problem('launched a server after seeing one managed elsewhere');
      const child = { alive: true, listening: false };
      child.exited = new Promise(resolve => { child.die = () => { if (child.alive) { child.alive = false; child.listening = false; resolve(); } }; });
      child.ready = later('ready').then(() => {
        // A server cannot bind while another one holds the address, and a dead one never becomes ready.
        if (world.foreign) child.die();
        if (!child.alive) throw Error('exited before ready');
        // Startup can also be reported as failed while the process is still alive, for example on a timeout.
        if (!readyAnswers[(world.launches - 1) % readyAnswers.length]) throw Error('not ready in time');
        child.listening = true; return { ...target, instance: `instance-${world.launches}` };
      });
      child.ready.catch(() => {});
      child.stop = () => later('stop').then(() => {
        if (!child.alive) return true;
        const confirmed = stopAnswers[world.stops++ % stopAnswers.length];
        if (confirmed) child.die();
        return confirmed;
      });
      world.children.push(child); return child;
    },
  };
  const controller = new TrayController(ops);
  const perform = async name => {
    if (name === 'crash') alive().forEach(child => child.die());
    // Two servers cannot listen on one address, so an outside server only appears when the tray's is not up.
    else if (name === 'foreignUp') { if (!alive().length) world.foreign = true; }
    else if (name === 'foreignDown') world.foreign = false;
    else if (name === 'poll') await controller.poll();
    else if (name === 'quit') {
      world.quitting = true;
      const done = await controller.close();
      world.quitting = false;
      if (done) { world.quit = true; if (alive().length) problem('Quit was confirmed while its own server was still alive'); }
    } else if (!world.quit) await controller.act(name);
  };
  const running = [later('initialize').then(() => controller.initialize()), ...actions.map((name, index) => later(`${index}:${name}`).then(() => perform(name)))];
  const finished = Promise.all(running);
  // Run until nothing is waiting: an answer can make the controller ask for something new.
  for (let quiet = 0; quiet < 3;) { if (s.count()) { await s.waitAll(); quiet = 0; } else { await tick(); quiet++; } }
  await finished;
  if (alive().length && !controller.view.owned) problem('a live server it owns is shown as not owned');
  if (controller.view.canStart && alive().length) problem('Start is offered while its own server is alive');
  if (controller.view.canStop && !controller.view.owned) problem('Stop is offered for a server it does not own');
  return world;
}

test('in any order of actions, crashes and slow answers the tray never runs two servers, hides one, or acts after Quit', async () => {
  let launches = 0, opens = 0;
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(action, { maxLength: 14 }), fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }),
    fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }), async (s, actions, stopAnswers, readyAnswers) => {
    const world = await scenario(s, actions, stopAnswers, readyAnswers);
    launches += world.launches; opens += world.opens;
    assert.deepEqual(world.problems, []);
  }), { numRuns: 3000 });
  assert.ok(launches > 0 && opens > 0, 'the generated runs must start servers and open the browser');
});
