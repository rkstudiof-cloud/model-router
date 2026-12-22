// The picture of a person's own results: pure functions from totals to SVG and HTML.
import type { Lifetime, RouterStats } from '../types'
import { FONT, MOODS, ORDER, SOFT, ambient, esc, f, neon, paints, personaOf, ribbons, stopLabels, text } from './art'
import type { Mood } from './art'

export const REPO = 'https://github.com/rkstudiof-cloud/model-router'

/** 1284 -> 1,284; 48200000 -> 48.2M. */
export function short(n: number): string {
  if (n >= 999.5e6) return `${trim(n / 1e9)}B`
  if (n >= 999.5e3) return `${trim(n / 1e6)}M`
  if (n >= 1e4) return `${Math.round(n / 1e3)}K`
  return Math.round(n).toLocaleString('en-US')
}
const trim = (n: number): string => (n >= 99.5 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, ''))

// ---------------------------------------------------------------- what the poster says

export type Results = Pick<RouterStats, 'steps' | 'estUsd' | 'baselineUsd' | 'chatSavedUsd' | 'compactions' | 'turns' | 'since' | 'sparedTokens'> & {
  days?: Lifetime['days']
  checks?: { passed: number; failed: number }
}

export type Headline = { id: 'saved' | 'spared' | 'calls'; label: string; figure: string; says: string }

const DAY = 86_400_000
export const daysSince = (since: number | undefined, now: number): number => (since === undefined ? 1 : Math.max(1, Math.ceil((now - since) / DAY)))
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

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', timeZone: 'UTC' }
export const sayDay = (t: number): string => new Date(t).toLocaleDateString('en-GB', DATE)

/** Calls on each of the last `n` days, quiet days included, from the first day counted. */
export function callsByDay(days: Lifetime['days'], now: number, n = 30): number[] {
  const known = Object.keys(days ?? {}).sort()
  if (known.length === 0) return []
  const out: number[] = []
  for (let i = n - 1; i >= 0; i--) {
    const key = new Date(now - i * DAY).toISOString().slice(0, 10)
    if (key >= known[0]!) out.push(days![key]?.calls ?? 0)
  }
  return out
}

/** LinkedIn's tall format, 1080 by 1350. `NAME` marks the name for the page that edits it. */
export function posterSvg(r: Results, now: number, choice: PosterChoice, moving = false): string {
  const { width: W, height: H } = POSTER
  const m = 76
  const all = headlines(r, now)
  const h = all.find(x => x.id === choice.headline) ?? all[0]!
  const who = personaOf(r.steps)
  const big = neon(h.figure, m - 10, 124, 336, W - 2 * m + 20, MOODS[choice.theme].ground)
  const under = 124 + big.h
  const x1 = 744
  const top = under + 104
  const way = ribbons(r.steps, { x0: -40, x1, y: top, h: 896 - top }, { strands: 84, moving, least: 54 })
  const days = callsByDay(r.days, now)
  const chart = days.length >= 5
  const list = facts(r, now).slice(0, chart ? 2 : 3)
  const px = m + 34 + list.length * 232
  const slot = Math.min(22, (W - m - 34 - px) / Math.max(1, days.length))
  const peak = Math.max(1, ...days)
  const bars = days.map((d, i) => {
    const tall = Math.max(4, (d / peak) * 68)
    return `<rect x="${f(px + i * slot)}" y="${f(1160 - tall)}" width="${f(slot * 0.58)}" height="${f(tall)}" rx="${f(Math.min(slot * 0.29, tall / 2))}" fill="url(#bar)"/>`
  })
  const from = r.since === undefined ? now : r.since
  const range = sayDay(from) === sayDay(now) ? sayDay(now) : `${sayDay(from)} to ${sayDay(now)}`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(FONT)}">${paints(-40, x1)}${ambient(choice.theme, W, H)}
<defs><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .55 -.18"/></filter></defs>
${text(m, 88, 30, 'model-router', { weight: 700 })}${text(W - m, 88, 25, esc(range), { fill: SOFT, weight: 500, end: true })}
${way.svg}${big.svg}
${text(m, under + 50, 44, esc(h.says))}
${stopLabels(way.stops, x1, 40)}
${text(m - 4, 996, 82, who.name, { weight: 800 })}${text(m, 1042, 29, who.line, { fill: '#CBD5EF', weight: 500 })}
<rect x="${m}" y="1078" width="${W - 2 * m}" height="136" rx="28" fill="#fff" fill-opacity=".07" stroke="url(#rim)" stroke-width="1.5"/>
${list.map((x, i) => text(m + 34 + i * 232, 1146, 46, esc(x.value), { weight: 700 }) + text(m + 34 + i * 232, 1184, 22, esc(x.label), { fill: SOFT, weight: 500 })).join('')}
${chart ? bars.join('') + text(px, 1190, 22, 'Calls a day', { fill: SOFT, weight: 500 }) : ''}
${text(m, 1282, 28, esc((choice.name ?? '').trim().slice(0, 40)), { id: 'NAME' })}${text(W - m, 1282, 24, REPO.replace('https://', ''), { fill: SOFT, weight: 500, end: true })}
${h.id === 'saved' ? text(m, 1318, 19, 'Estimated at list prices', { fill: SOFT, weight: 500 }) : ''}
<rect width="${W}" height="${H}" filter="url(#grain)" opacity=".08" style="mix-blend-mode:overlay"/></svg>`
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
    svg: Object.fromEntries(themes.map(t => [t, Object.fromEntries(all.map(h => [h.id, posterSvg(r, now, { theme: t, headline: h.id }, true)]))])),
    text: Object.fromEntries(all.map(h => [h.id, postText(r, now, h.id)])),
    theme: choice.theme,
    headline: first,
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  const radio = (group: string, value: string, label: string, on: boolean) =>
    `<label><input type="radio" name="${group}" value="${value}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your model-router card</title>
<style>
:root{color-scheme:light dark;--page:#F6F8FB;--ink:#14213D;--soft:#4A5C7A;--line:#C9D3E0;--field:#fff;--go:#2F62D9;--on:#fff}
@media(prefers-color-scheme:dark){:root{--page:#0B1226;--ink:#EEF3FC;--soft:#A3B3D1;--line:#33415F;--field:#152040;--go:#7FA6F7;--on:#0B1226}}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:16px/1.5 ${FONT}}
main{max-width:1080px;margin:0 auto;padding:40px 24px 64px;display:grid;grid-template-columns:minmax(0,520px) minmax(280px,1fr);gap:48px;align-items:start}
#stage{perspective:1400px}#art{width:100%;aspect-ratio:4/5;border-radius:22px;overflow:hidden;position:relative;transform:rotateX(var(--x,0deg)) rotateY(var(--y,0deg));transition:transform .25s ease-out;box-shadow:0 30px 70px -28px rgba(10,14,40,.65)}#art svg{width:100%;height:100%;display:block}#art::after{content:'';position:absolute;inset:0;background:radial-gradient(420px circle at var(--mx,50%) var(--my,0%),rgba(255,255,255,.28),transparent 65%);mix-blend-mode:soft-light;opacity:var(--on-it,0);transition:opacity .25s;pointer-events:none}@media(prefers-reduced-motion:reduce){#art{transform:none!important;transition:none}}
h1{font-size:28px;line-height:1.2;letter-spacing:-.4px;margin:0 0 28px;text-wrap:balance}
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
<fieldset><legend>Mood</legend><div>${themes.map(t => radio('theme', t, MOODS[t].label, t === choice.theme)).join('')}</div></fieldset>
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
$('text').oninput=()=>{edited=true;link()};$('name').oninput=draw;const st=$('stage'),A=$('art').style;st.onpointermove=e=>{const b=st.getBoundingClientRect(),x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height;A.setProperty('--y',(x-.5)*11+'deg');A.setProperty('--x',(.5-y)*9+'deg');A.setProperty('--mx',x*100+'%');A.setProperty('--my',y*100+'%');A.setProperty('--on-it',1)};st.onpointerleave=()=>{A.setProperty('--x','0deg');A.setProperty('--y','0deg');A.setProperty('--on-it',0)};document.querySelectorAll('input[type=radio]').forEach(i=>i.onchange=draw);draw();
</script></body></html>`
}
