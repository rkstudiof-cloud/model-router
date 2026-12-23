// The picture of a person's own results: pure functions from totals to SVG and HTML.
import type { Lifetime, ModelTier, RouterStats } from '../types'
import { DIN, NAME, UI, esc, f, figure, text } from './sign'
import { dayKey } from './route'

export type Mood = 'yellow' | 'blue' | 'black'
type Ground = { label: string; ground: string; ink: string; soft: string; line: string; tiers: Record<ModelTier, string> }

/** A card is a sign: one flat color, one ink. The models keep their order, small to large, as steps of the ink. */
export const MOODS: Record<Mood, Ground> = {
  yellow: { label: 'Yellow', ground: '#FFC21A', ink: '#111111', soft: '#4A3A00', line: '#1111112E', tiers: { haiku: '#E07B1F', sonnet: '#0B8F63', opus: '#2563EB', fable: '#C2307A' } },
  blue: { label: 'Blue', ground: '#1F4FE0', ink: '#FFFFFF', soft: '#D5DFFF', line: '#FFFFFF40', tiers: { haiku: '#FFC21A', sonnet: '#5BE0AE', opus: '#FFFFFF', fable: '#FF9CCB' } },
  black: { label: 'Black', ground: '#0B0C0E', ink: '#F6F7F8', soft: '#A4A8AF', line: '#FFFFFF2E', tiers: { haiku: '#E07B1F', sonnet: '#17A673', opus: '#3B78FF', fable: '#E0569B' } },
}
export const isMood = (s: unknown): s is Mood => typeof s === 'string' && s in MOODS

const ORDER: readonly ModelTier[] = ['haiku', 'sonnet', 'opus', 'fable']
export const percent = (share: number): string => (share < 0.01 ? '<1%' : share > 0.99 && share < 1 ? '>99%' : `${Math.round(share * 100)}%`)

export const REPO = 'https://github.com/rkstudiof-cloud/model-router'

/** 1284 -> 1,284; 48200000 -> 48.2M. */
export function short(n: number): string {
  if (n >= 999.5e6) return `${trim(n / 1e9)}B`
  if (n >= 999.5e3) return `${trim(n / 1e6)}M`
  if (n >= 1e4) return `${Math.round(n / 1e3)}K`
  return Math.round(n).toLocaleString('en-US')
}
const trim = (n: number): string => (n >= 99.5 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, ''))

export type Persona = { name: string; line: string }

/** The kind of router someone is, read off how their calls split. */
export function personaOf(calls: Partial<Record<ModelTier, number>>): Persona {
  const total = ORDER.reduce((n, t) => n + (calls[t] ?? 0), 0) || 1
  const s = (t: ModelTier) => (calls[t] ?? 0) / total
  if (s('fable') >= 0.15) return { name: 'Moonshot', line: 'Saves the biggest model for the biggest ideas.' }
  if (s('opus') + s('fable') >= 0.85) return { name: 'Deep Diver', line: 'Goes straight for the hard problems.' }
  if (s('haiku') >= 0.4) return { name: 'Speedrunner', line: 'Small model, big throughput.' }
  if (ORDER.filter(t => s(t) >= 0.15).length >= 3) return { name: 'Conductor', line: 'Right model, right moment.' }
  if (s('sonnet') >= 0.5) return { name: 'Steady Hand', line: 'Ships every day without overspending.' }
  return { name: 'Strategist', line: 'Heavy thinking up top, quick hands below.' }
}

// ---------------------------------------------------------------- what the poster says

export type Results = Pick<RouterStats, 'steps' | 'estUsd' | 'baselineUsd' | 'chatSavedUsd' | 'compactions' | 'turns' | 'since' | 'sparedTokens'> & {
  days?: Lifetime['days']
  checks?: { passed: number; failed: number }
}

export type Headline = { id: 'saved' | 'spared' | 'calls'; label: string; figure: string; says: string }

const DAY = 86_400_000
/** Days counted, the first and today included. */
export const daysSince = (since: number | undefined, now: number): number => (since === undefined ? 1 : Math.max(1, Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(since).setHours(12, 0, 0, 0)) / DAY) + 1))
const period = (days: number): string => (days === 1 ? 'today' : `in ${days} days`)

/** What can honestly be put in large figures, the strongest first. Calls are always true, so there is always one. */
export function headlines(r: Results, now: number): Headline[] {
  const days = daysSince(r.since, now)
  const saved = r.baselineUsd - r.estUsd + (r.chatSavedUsd ?? 0)
  const calls = ORDER.reduce((n, t) => n + (r.steps[t] ?? 0), 0)
  const out: Headline[] = []
  if (saved >= 1) out.push({ id: 'saved', label: 'Money saved', figure: `$${short(saved)}`, says: `saved on Claude Code ${period(days)}` })
  if ((r.sparedTokens ?? 0) >= 100_000) out.push({ id: 'spared', label: 'Tokens spared', figure: short(r.sparedTokens ?? 0), says: 'tokens Claude never had to re-read' })
  out.push({ id: 'calls', label: 'Calls', figure: short(calls), says: `Claude Code call${calls === 1 ? '' : 's'} ${period(days)}` })
  return out
}

function facts(r: Results, now: number): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = []
  const chats = r.compactions ?? 0
  if (chats > 0) out.push({ value: short(chats), label: chats === 1 ? 'chat compacted' : 'chats compacted' })
  const c = r.checks
  // A handful of runs says nothing about anyone.
  if (c && c.passed + c.failed >= 20) out.push({ value: `${Math.round((100 * c.passed) / (c.passed + c.failed))}%`, label: 'test runs passed' })
  if (r.turns > 0) out.push({ value: short(r.turns), label: r.turns === 1 ? 'reply' : 'replies' })
  const days = daysSince(r.since, now)
  if (days > 1) out.push({ value: String(days), label: 'days in' })
  return out
}

export type PosterChoice = { theme: Mood; headline?: Headline['id']; name?: string }

export const POSTER = { width: 1080, height: 1350 }

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
export const sayDay = (t: number): string => new Date(t).toLocaleDateString('en-GB', DATE)

/** Calls on each of the last `n` days, quiet days included, from the first day counted. */
export function callsByDay(days: Lifetime['days'], now: number, n = 30): number[] {
  const known = Object.keys(days ?? {}).sort()
  if (known.length === 0) return []
  const out: number[] = []
  for (let i = n - 1; i >= 0; i--) {
    const key = dayKey(new Date(now).setHours(12, 0, 0, 0) - i * DAY)
    if (key >= known[0]!) out.push(days![key]?.calls ?? 0)
  }
  return out
}

/** The size at which `s` in DIN fills `width`: its digits are about 0.55 of their height across. */
const fit = (s: string, width: number, most: number): number => Math.min(most, width / Math.max(1, [...s].reduce((n, c) => n + (/[.,]/.test(c) ? 0.26 : /[MKB$]/.test(c) ? 0.62 : 0.53), 0)))

/** LinkedIn's tall format, 1080 by 1350. `NAME` marks the name for the page that edits it. */
export function posterSvg(r: Results, now: number, choice: PosterChoice): string {
  const { width: W, height: H } = POSTER
  const M = 76, inner = W - 2 * M
  const { ground, ink, soft, line, tiers } = MOODS[choice.theme]
  const all = headlines(r, now)
  const h = all.find(x => x.id === choice.headline) ?? all[0]!
  const who = personaOf(r.steps)
  const from = r.since === undefined ? now : r.since
  const range = sayDay(from) === sayDay(now) ? sayDay(now) : `${sayDay(from)} to ${sayDay(now)}`
  const size = fit(h.figure, inner, 380)
  const base = 150 + size * 0.78
  // Your calls, a block for each model as wide as its share.
  const calls = ORDER.map(t => ({ t, n: r.steps[t] ?? 0 })).filter(x => x.n > 0)
  const total = calls.reduce((n, x) => n + x.n, 0)
  const top = 640, tall = 170
  let at = M, blocks = ''
  const wide = calls.map(x => Math.max(10, (x.n / total) * (inner - 6 * (calls.length - 1))))
  const over = wide.reduce((a, b) => a + b, 0) / (inner - 6 * (calls.length - 1))
  calls.forEach((x, i) => { const bw = wide[i]! / over; blocks += `<rect x="${f(at)}" y="${top}" width="${f(bw)}" height="${tall}" fill="${tiers[x.t]}"/>`; at += bw + 6 })
  const labels = calls.map((x, i) => { const lx = M + (i * inner) / Math.max(4, calls.length); return `<rect x="${f(lx)}" y="${top + tall + 32}" width="20" height="20" fill="${tiers[x.t]}"/>` + text(lx + 32, top + tall + 50, NAME[x.t], { size: 27, fill: soft }) + text(lx, top + tall + 104, percent(x.n / total), { size: 48, din: true, weight: 700, fill: ink }) }).join('')
  const days = callsByDay(r.days, now)
  const list = facts(r, now).slice(0, days.length >= 5 ? 2 : 4)
  const px = M + list.length * 232, slot = (W - M - px) / Math.max(1, days.length), peak = Math.max(1, ...days)
  const bars = days.length < 5 ? '' : days.map((d, i) => { const b = Math.max(3, (d / peak) * 62); return `<rect x="${f(px + i * slot)}" y="${f(1156 - b)}" width="${f(slot - 3)}" height="${f(b)}" fill="${ink}"/>` }).join('') + text(px, 1190, 'Calls a day', { size: 24, fill: soft })
  const small = list.map((x, i) => text(M + i * 232, 1146, x.value, { size: 56, din: true, weight: 700, fill: ink }) + text(M + i * 232, 1190, x.label, { size: 24, fill: soft })).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${UI}"><rect width="${W}" height="${H}" fill="${ground}"/>
${text(M, 100, 'model-router', { size: 36, din: true, weight: 700, fill: ink })}${text(W - M, 100, range, { size: 27, fill: soft, end: true })}
${figure(M, base, size, h.figure, '', ink)}
${text(M, base + size * 0.14 + 50, h.says, { size: 46, din: true, weight: 700, fill: ink })}
${blocks}${labels}
${text(M, 1010, `${who.name}.`, { size: 40, din: true, weight: 700, fill: ink })}${text(M, 1050, who.line, { size: 27, fill: soft })}
<path d="M${M},1078H${W - M}M${M},1226H${W - M}" stroke="${line}" stroke-width="2"/>
${small}${bars}
${text(M, 1284, (choice.name ?? '').trim().slice(0, 40), { size: 30, weight: 600, fill: ink, id: 'NAME' })}${text(W - M, 1284, REPO.replace('https://', ''), { size: 25, fill: soft, end: true })}
${h.id === 'saved' ? text(M, 1318, 'Estimated at API prices', { size: 21, fill: soft }) : ''}</svg>`
}

/** Words to go with the picture. The person edits them before posting. */
export function postText(r: Results, now: number, headline?: Headline['id']): string {
  const all = headlines(r, now)
  const h = all.find(x => x.id === headline) ?? all[0]!
  const days = daysSince(r.since, now)
  const lead = {
    saved: `model-router saved me about ${h.figure} on Claude Code ${period(days)}.`,
    spared: `${h.figure} tokens Claude never had to re-read, ${period(days)}, thanks to model-router.`,
    calls: `${h.figure} ${h.says}, watched over by model-router.`,
  }[h.id]
  const who = personaOf(r.steps)
  return `${lead} Apparently I'm a ${who.name}: ${who.line.charAt(0).toLowerCase()}${who.line.slice(1)}\n\nMost of what a long AI chat costs is re-reading it on every message. This free, open-source plugin for Claude Code shows that cost, and compacts the chat when I say so.\n\nTry it: ${REPO}\n\n#ModelRouter #ClaudeCode`
}

/** A page on the person's own computer: choose, name, save as an image, and take it to LinkedIn. */
export function posterPage(r: Results, now: number, choice: PosterChoice): string {
  const all = headlines(r, now)
  const themes = Object.keys(MOODS) as Mood[]
  const first = all.some(h => h.id === choice.headline) ? choice.headline! : all[0]!.id
  const data = {
    svg: Object.fromEntries(themes.map(t => [t, Object.fromEntries(all.map(h => [h.id, posterSvg(r, now, { theme: t, headline: h.id })]))])),
    text: Object.fromEntries(all.map(h => [h.id, postText(r, now, h.id)])),
    theme: choice.theme,
    headline: first,
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  const radio = (group: string, value: string, label: string, on: boolean) =>
    `<label><input type="radio" name="${group}" value="${value}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your model-router card</title>
<style>
:root{color-scheme:light dark;--page:#F3F4F5;--ink:#101114;--soft:#5C616A;--line:#C9CDD3;--field:#fff;--go:#101114;--on:#fff}
@media(prefers-color-scheme:dark){:root{--page:#0B0C0E;--ink:#F6F7F8;--soft:#A4A8AF;--line:#3A3E45;--field:#17191D;--go:#F6F7F8;--on:#101114}}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:16px/1.5 ${UI}}
main{max-width:1080px;margin:0 auto;padding:40px 24px 64px;display:grid;grid-template-columns:minmax(0,520px) minmax(280px,1fr);gap:48px;align-items:start}
#art{width:100%;aspect-ratio:4/5;border-radius:8px;overflow:hidden}#art svg{width:100%;height:100%;display:block}
h1{font:700 32px/1.15 ${DIN};margin:0 0 28px;text-wrap:balance}
fieldset{border:0;padding:0;margin:0 0 24px}legend,.name{font-weight:600;margin-bottom:8px;padding:0;display:block}
fieldset div{display:flex;flex-wrap:wrap;gap:8px}fieldset label{cursor:pointer}fieldset input{position:absolute;opacity:0}
fieldset span{display:block;padding:8px 16px;border:1.5px solid var(--line);border-radius:99px}
input:checked+span{border-color:var(--go);box-shadow:inset 0 0 0 1px var(--go)}input:focus-visible+span,button:focus-visible,a:focus-visible,#name:focus-visible,textarea:focus-visible{outline:3px solid var(--go);outline-offset:2px}
#name,textarea{width:100%;font:inherit;color:inherit;background:var(--field);border:1.5px solid var(--line);border-radius:8px;padding:10px 12px}textarea{min-height:290px;resize:vertical}
.name{margin-top:0}.row{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0 28px}
button,.go{font:inherit;font-weight:600;padding:11px 20px;border-radius:8px;border:1.5px solid var(--line);background:none;color:inherit;cursor:pointer;text-decoration:none}
.main{background:var(--go);border-color:var(--go);color:var(--on)}p{color:var(--soft);margin:0 0 12px;max-width:52ch}
@media(max-width:820px){main{grid-template-columns:1fr;gap:32px;padding-top:24px}}
</style></head><body><main>
<div id="stage"><div id="art" role="img" aria-label="Your card"></div></div>
<div><h1>Share how your router is doing</h1>
<fieldset><legend>Lead with</legend><div>${all.map(h => radio('headline', h.id, h.label, h.id === first)).join('')}</div></fieldset>
<fieldset><legend>Color</legend><div>${themes.map(t => radio('theme', t, MOODS[t].label, t === choice.theme)).join('')}</div></fieldset>
<label class="name" for="name">Name on the card</label><input id="name" maxlength="40" placeholder="Leave empty for none" value="${esc((choice.name ?? '').slice(0, 40))}">
<div class="row"><button class="main" id="save">Download image</button><button id="copy">Copy image</button></div>
<label class="name" for="text">Words for the post</label><textarea id="text"></textarea>
<div class="row"><button id="words">Copy words</button><a class="go" id="go" target="_blank" rel="noopener">Open LinkedIn</a></div>
<p>LinkedIn opens with your words filled in. Add the downloaded image there: it can't be attached for you.</p>
<p>This page is a file on your computer. Nothing here is uploaded. The card holds totals only, never your messages, files or projects.</p>
<p id="said" role="status"></p></div></main>
<script>
const D=${json},$=id=>document.getElementById(id),pick=n=>document.querySelector('input[name='+n+']:checked').value;
const esc=s=>s.replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');let edited=false;
const art=()=>D.svg[pick('theme')][pick('headline')].replace(/(<text id="NAME"[^>]*>)[^<]*/,(_,a)=>a+esc($('name').value.trim()));
function draw(){$('art').innerHTML=art();if(!edited)$('text').value=D.text[pick('headline')];link()}
function link(){$('go').href='https://www.linkedin.com/feed/?shareActive=true&text='+encodeURIComponent($('text').value)}
function image(type){return new Promise((ok,no)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=2160;c.height=2700;c.getContext('2d').drawImage(i,0,0,2160,2700);c.toBlob(b=>b?ok(b):no(Error('no image')),type,.93)};i.onerror=no;i.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(art())})}
const say=t=>{$('said').textContent=t};
$('save').onclick=async()=>{const a=document.createElement('a');a.href=URL.createObjectURL(await image('image/jpeg'));a.download='model-router-card.jpg';a.click();say('Downloaded as model-router-card.jpg.')};
$('copy').onclick=async()=>{try{await navigator.clipboard.write([new ClipboardItem({'image/png':image('image/png')})]);say('Image copied.')}catch{say('This browser would not copy the image. Download it instead.')}};
$('words').onclick=async()=>{try{await navigator.clipboard.writeText($('text').value);say('Words copied.')}catch{$('text').select();say('Press Ctrl+C or Cmd+C to copy the selected words.')}};
$('text').oninput=()=>{edited=true;link()};$('name').oninput=draw;document.querySelectorAll('input[type=radio]').forEach(i=>i.onchange=draw);draw();
</script></body></html>`
}
