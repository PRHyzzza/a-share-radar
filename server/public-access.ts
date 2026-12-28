import {createHash, randomBytes} from 'node:crypto';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {join} from 'node:path';
import {defaultModel, type KeyChange, type PublicStatus} from '../src/shared/access.ts';
import {localFiles, type Store} from './close-store.ts';
import type {PublicDeployment} from './config.ts';
import {chatCompletion} from './brief-model.ts';
import type {BriefModel} from './brief-service.ts';

const lifetime = 8 * 3600000;
const token = () => randomBytes(32).toString('hex');
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export class AccessError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

interface Keys {
  marketKey: string;
  aiKey: string;
  base: string;
  model: string;
}
interface Session extends Keys {
  ticket: string;
  expires: number;
  timer: NodeJS.Timeout;
}

export function publicModel(keys?: Keys): BriefModel {
  const name = keys?.aiKey ? keys.base + ' · ' + keys.model : '';
  return {
    models: name ? [name] : [],
    run(model, snapshot) {
      if (!keys?.aiKey || model !== name) throw new AccessError('请先配置自己的 AI 密钥。', 403);
      return chatCompletion(keys.base, keys.aiKey, keys.model, snapshot);
    }
  };
}

async function readChange(req: IncomingMessage): Promise<KeyChange> {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new AccessError('请使用 JSON 提交设置。', 415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new AccessError('密钥设置过长。', 413);
    chunks.push(chunk);
  }
  try {
    const p = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!p || typeof p !== 'object' || Array.isArray(p) || !Object.keys(p).length ||
      Object.keys(p).some(k => !['marketKey', 'aiKey', 'base', 'model'].includes(k))) throw Error();
    for (const k of ['marketKey','aiKey']) {
      if (p[k] != null && (typeof p[k] !== 'string' || !/^[!-~]{1,2048}$/.test(p[k]))) throw Error();
    }
    if ('base' in p && typeof p.base !== 'string') throw Error();
    if ('model' in p && (typeof p.model !== 'string' || !/^[\w][\w./:-]{0,119}$/.test(p.model))) throw Error();
    return p;
  } catch { throw new AccessError('密钥或模型设置无效，请检查后重试。'); }
}

function update(p: KeyChange, bases: string[], old?: Keys): Keys {
  const base = bases.find(b => b === (p.base ?? old?.base ?? bases[0]));
  if (!base) throw new AccessError('请选择站点允许的 API 地址。');
  if (base !== old?.base && p.base && !p.aiKey) throw new AccessError('切换 API 地址需要重新填写 AI 密钥。');
  const marketKey = p.marketKey === undefined ? old?.marketKey ?? '' : p.marketKey ?? '';
  const aiKey = p.aiKey === undefined ? old?.aiKey ?? '' : p.aiKey ?? '';
  const model = p.model ?? (base === old?.base ? old.model : defaultModel(base));
  if (!old && !marketKey && !aiKey) throw new AccessError('请至少填写一项密钥。');
  if ((aiKey && !model) || (!aiKey && (p.base || p.model)) ||
      (model && [marketKey,aiKey].includes(model))) throw new AccessError('请检查模型名称和 AI 密钥。');
  return {marketKey, aiKey, base: aiKey ? base : bases[0], model: aiKey ? model : defaultModel(bases[0])};
}

function cookie(req: IncomingMessage, name: string) {
  const matches = (req.headers.cookie ?? '').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name + '='));
  const value = matches[0]?.slice(name.length+1) ?? '';
  return matches.length === 1 && /^[a-f0-9]{64}$/.test(value) ? value : '';
}

export interface Visitor {
  scope: string;
  files?: Store;
  session?: Session;
}

// An opaque browser cookie owns the archive. A separate session cookie grants
// temporary access to the in-memory keys. Neither token appears in JSON.
export function publicAccess(config: PublicDeployment, root = join(import.meta.dirname,'..','.jianwei'),
  clock = Date.now) {
  const prefix = config.origin ? '__Host-jw-' : 'jw-preview-';
  const attributes = '; HttpOnly; SameSite=Strict; Path=/' + (config.origin ? '; Secure' : '');
  const sessions = new Map<string, Session>();
  const storeFor = (id: string) => localFiles(join(root,'public',id));
  const {bases} = config;
  function forget(id: string) {
    const active = sessions.get(id);
    if (active) clearTimeout(active.timer);
    sessions.delete(id);
  }
  function describe({scope,session:s}: Visitor): PublicStatus {
    return {mode:'public', scope, market:!!s?.marketKey, ai:!!s?.aiKey, bases,
      base:s?.base ?? bases[0], model:s?.model ?? defaultModel(bases[0]), expires:s?.expires ?? null};
  }
  async function identify(req: IncomingMessage): Promise<Visitor> {
    const space = cookie(req, prefix+'space');
    if (!space) return {scope:''};
    const id = digest(space), files = storeFor(id);
    if (await files.read('active') !== true) return {scope:''};
    const session = sessions.get(id);
    if (session && clock() >= session.expires) forget(id);
    const valid = session && session.expires > clock() && session.ticket === digest(cookie(req, prefix+'session'));
    return {scope:id.slice(0,24), files, session:valid ? session : undefined};
  }
  async function change(req: IncomingMessage, res: ServerResponse, visitor: Visitor, exit: boolean) {
    const patch = exit ? null : await readChange(req);
    const space = visitor.scope ? cookie(req,prefix+'space') : token();
    const id = digest(space);
    const files = visitor.files ?? storeFor(id);
    if (!patch) {
      if (visitor.files) {
        await files.save('active', false);
        forget(id);
      }
      res.setHeader('Set-Cookie', ['space','session'].map(n=>prefix+n+'=; Max-Age=0'+attributes));
      return describe({scope:''});
    }
    if (visitor.scope && (await files.read('active') !== true || (visitor.session && sessions.get(id) !== visitor.session) ||
        (visitor.session && visitor.session.expires <= clock())))
      throw new AccessError('配置已变化或过期，请刷新后重试。',409);
    const keys = update(patch,bases,visitor.session);
    if (!sessions.has(id) && sessions.size >= 256) throw new AccessError('当前连接较多，请稍后再试。',429);
    if (!visitor.scope) await files.save('active',true);
    forget(id);
    const ticket = token();
    const keep = visitor.session && ((patch.aiKey === undefined && keys.aiKey) ||
      (patch.marketKey === undefined && keys.marketKey));
    const expires = keep ? visitor.session!.expires : clock()+lifetime;
    const session = keys.aiKey || keys.marketKey ? {...keys, ticket:digest(ticket),
      expires, timer:setTimeout(()=>forget(id),expires-clock()).unref()} : undefined;
    if (session) sessions.set(id,session);
    res.setHeader('Set-Cookie', [prefix+'space='+space+'; Max-Age=15552000'+attributes,
      prefix+'session='+(session ? ticket : '; Max-Age=0')+attributes]);
    return describe({scope:id.slice(0,24),session});
  }
  return {identify,describe,change,close:()=>{for (const id of sessions.keys()) forget(id);}};
}
