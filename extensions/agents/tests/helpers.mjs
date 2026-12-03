import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setImmediate as tick } from 'node:timers/promises';
import { AgentTree } from '../manager.ts';
import { parseSettings } from '../config.ts';
import { sdk, hostRequire, tuiModule, load } from '../../learn/tests/helpers.mjs';
export { sdk, hostRequire, tuiModule, load, tick };
export const entry = hostRequire.resolve('./index.js');
let packageRoot = dirname(entry);
while (!existsSync(join(packageRoot, 'package.json')) || JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).name !== '@earendil-works/pi-coding-agent') {
  const parent = dirname(packageRoot); if (parent === packageRoot) throw new Error('SDK package root unavailable'); packageRoot = parent;
}
export function packageEntry(name) {
  try { return hostRequire.resolve(name); } catch {}
  const root = join(packageRoot, 'node_modules', name), pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const spec = pkg.exports?.['.']?.import ?? pkg.exports?.['.']?.default ?? pkg.main;
  if (!spec) throw new Error(`No import entry for ${name}`);
  return join(root, spec);
}
export async function importTS(relative) {
  const { createJiti } = hostRequire('jiti');
  const jiti = createJiti(import.meta.url, { moduleCache: true, alias: {
    '@earendil-works/pi-coding-agent': entry,
    '@earendil-works/pi-ai': packageEntry('@earendil-works/pi-ai'),
    '@earendil-works/pi-tui': packageEntry('@earendil-works/pi-tui'),
    typebox: packageEntry('typebox'),
  }});
  return jiti.import(fileURLToPath(new URL(relative, import.meta.url)));
}
export const deferred = () => { let resolve, reject; const promise = new Promise((a,b)=>{resolve=a; reject=b;}); return {promise, resolve, reject}; };
export async function flush() { for (let i=0; i<6; i++) await tick(); }
export function fixture(overrides = {}, restored = []) {
  const drivers = new Map(), notices = [], writes = [], leases = new Set();
  let tree;
  const options = {
    settings: parseSettings({}), rootCwd: '/main',
    persist: records => writes.push(structuredClone(records)), notice: n => notices.push(n),
    resolve: (role,caller,model,thinking) => ({model:model??role.model??'fixture/test',thinking:thinking??role.thinking??'off'}),
    snapshot: () => [{role:'user',content:'parent snapshot',timestamp:1}],
    prepare: async t => ({sessionFile:`/sessions/${t.id}.jsonl`,leaf:'initial',...(t.role.writer?{branch:'refs/heads/job',commonDir:'/git/common'}:{})}),
    writerLease: t => { if (leases.has(t.cwd)) throw new Error('already owned'); leases.add(t.cwd); return ()=>leases.delete(t.cwd); },
    acknowledgeLease: t => leases.delete(t.cwd),
    open: async (t, events, signal) => {
      const pending = deferred();
      const driver = {
        events, pending, disposed:false, enqueued:[],
        async run(packets) { events.consumed(packets.map(p=>p.id),'run-start'); await pending.promise; },
        async enqueue(packet) { this.enqueued.push(packet); events.consumed([packet.id],'steered'); return true; },
        async abort() { pending.resolve(); }, dispose() { this.disposed=true; }, snapshot:()=>[], transcript:()=>[],
      };
      drivers.set(t.path,driver);
      signal.addEventListener('abort',()=>pending.resolve(),{once:true});
      return driver;
    },
    ...overrides,
  };
  tree = new AgentTree(options,restored);
  return { tree, drivers, notices, writes, leases, async finish(path, text='done') {
    const d=drivers.get(path); d.events.message({role:'assistant',content:[{type:'text',text}],usage:{input:2,output:3,cost:{total:.01}}}); d.pending.resolve(); await flush();
  }};
}
export const reader = (path, context='fresh') => ({path,role:'planner',task:'Inspect the assigned code',context});
export const writer = path => ({path,role:'worker',task:'Implement one bounded change',cwd:`/worktrees/${path.replaceAll('/','-')}`,base:'a'.repeat(40)});
