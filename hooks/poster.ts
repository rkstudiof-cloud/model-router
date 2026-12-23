// The picture of a person's own results: pure functions from totals to SVG and HTML.
import type { ModelTier, RouterStats } from '../types'
import { NAME, UI, esc, f } from './sign'

export type Mood = 'black' | 'white' | 'blue'
type Ground = { label: string; ground: string; ink: string; soft: string; tiers: Record<ModelTier, string> }

/** One flat ground, and a color for each model that stands out on it. Checked for contrast and color blindness. */
export const MOODS: Record<Mood, Ground> = {
  black: { label: 'Black', ground: '#000000', ink: '#FFFFFF', soft: '#A1A1A6', tiers: { haiku: '#FF9330', sonnet: '#2BD68F', opus: '#3F80FF', fable: '#FF6BB0' } },
  white: { label: 'White', ground: '#F5F5F7', ink: '#1D1D1F', soft: '#5F5F66', tiers: { haiku: '#D9660F', sonnet: '#0F9560', opus: '#2563EB', fable: '#D63D8B' } },
  blue: { label: 'Blue', ground: '#1746D1', ink: '#FFFFFF', soft: '#CFDBFF', tiers: { haiku: '#FFC61A', sonnet: '#5BE8B4', opus: '#A9C6FF', fable: '#FF9CCB' } },
}
export const isMood = (s: unknown): s is Mood => typeof s === 'string' && Object.hasOwn(MOODS, s)

const ORDER: readonly ModelTier[] = ['haiku', 'sonnet', 'opus', 'fable']
/** Whole percents that add up to 100. A trace is said as one, not rounded away. */
export function percents(counts: readonly number[]): string[] {
  const total = counts.reduce((a, n) => a + n, 0)
  if (total <= 0) return counts.map(() => '0%')
  const exact = counts.map(n => (100 * n) / total), isTrace = exact.map(x => x > 0 && x < 1), whole = exact.map((x, i) => (isTrace[i] ? 0 : Math.floor(x)))
  const order = exact.map((x, i) => ({ i, left: x - Math.floor(x) })).filter(x => !isTrace[x.i]).sort((a, b) => b.left - a.left)
  for (let n = 0, short = 100 - whole.reduce((a, x) => a + x, 0); n < short && order.length > 0; n++) whole[order[n % order.length]!.i]!++
  return whole.map((x, i) => (isTrace[i] ? '<1%' : x === 100 && counts.filter(n => n > 0).length > 1 ? '>99%' : `${x}%`))
}

export const REPO = 'https://github.com/rkstudiof-cloud/model-router'

/** 1284 -> 1,284; 48200000 -> 48.2M. */
export function short(n: number): string {
  if (n >= 999.5e6) return `${trim(n / 1e9)}B`
  if (n >= 999.5e3) return `${trim(n / 1e6)}M`
  if (n >= 1e4) return `${Math.round(n / 1e3)}K`
  return Math.round(n).toLocaleString('en-US')
}
const trim = (n: number): string => (n >= 99.5 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, ''))

export type Persona = { name: string; because: string }

/** The kind of router someone is, read off how their calls split, and what in the split says so. */
export function personaOf(calls: Partial<Record<ModelTier, number>>): Persona {
  const total = ORDER.reduce((n, t) => n + (calls[t] ?? 0), 0) || 1, s = (t: ModelTier) => (calls[t] ?? 0) / total
  const most = (t: ModelTier) => `${Math.floor(100 * s(t))}% of my calls went to ${NAME[t]}`
  if (total < 20) return { name: 'Fresh Start', because: 'I only just installed it' }
  if (s('fable') >= 0.15) return { name: 'Moonshot', because: most('fable') }
  if (s('opus') + s('fable') >= 0.85) return { name: 'Deep Diver', because: most('opus') }
  if (s('haiku') >= 0.4) return { name: 'Speedrunner', because: most('haiku') }
  if (ORDER.filter(t => s(t) >= 0.15).length >= 3) return { name: 'Conductor', because: 'I keep three models busy' }
  if (s('sonnet') >= 0.5) return { name: 'Steady Hand', because: most('sonnet') }
  return { name: 'Strategist', because: `${most('opus')}, the rest to smaller models` }
}

// ---------------------------------------------------------------- what the card says

export type Results = Pick<RouterStats, 'steps' | 'estUsd' | 'baselineUsd' | 'chatSavedUsd' | 'turns' | 'since' | 'sparedTokens'>

/** What is said under the ring besides the calls. `none`: nothing. */
export type Highlight = { id: 'saved' | 'spared' | 'none'; label: string; figure: string; says: string }

const DAY = 86_400_000
/** Days counted, the first and today included. */
export const daysSince = (since: number | undefined, now: number): number => (since === undefined ? 1 : Math.max(1, Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(since).setHours(12, 0, 0, 0)) / DAY) + 1))
const period = (days: number): string => (days === 1 ? 'today' : `in ${days} days`)
export const callsOf = (r: Pick<Results, 'steps'>): number => ORDER.reduce((n, t) => n + (r.steps[t] ?? 0), 0)

/** Less than this saved is true, and nothing to lead with. */
const WORTH_SAYING = 25
/** What can honestly be added to the calls, the best first. Both are estimates, and say so. */
export function highlights(r: Results): Highlight[] {
  const saved = r.baselineUsd - r.estUsd + (r.chatSavedUsd ?? 0)
  const money: Highlight[] = saved >= 1 ? [{ id: 'saved', label: 'Money saved', figure: `about $${short(saved)}`, says: 'of usage saved, at API prices' }] : []
  // Counted again on each call that would have read them again.
  const spared: Highlight[] = (r.sparedTokens ?? 0) >= 1_000_000 ? [{ id: 'spared', label: 'Tokens spared', figure: `about ${short(r.sparedTokens ?? 0)}`, says: 'tokens of re-reading skipped' }] : []
  const none: Highlight = { id: 'none', label: 'Nothing', figure: '', says: '' }
  return saved >= WORTH_SAYING ? [...money, ...spared, none] : [...spared, none, ...money]
}

/** The same as a list to choose from: nothing comes last there. */
export const choices = (all: readonly Highlight[]): Highlight[] => [...all].sort((a, b) => Number(a.id === 'none') - Number(b.id === 'none'))

export type PosterChoice = { theme: Mood; highlight?: Highlight['id']; name?: string }

export const POSTER = { width: 1080, height: 1350 }

const sayDay = (t: number): string => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

// There is nothing to measure with here, so widths are the face's averages.
const wide = (s: string, size: number): number => [...s].reduce((n, c) => n + (/[ .,:'ilj|!]/.test(c) ? 0.32 : /[mwMW%]/.test(c) ? 0.92 : /[A-Z0-9<>$]/.test(c) ? 0.66 : c > '\u10ff' ? 1.05 : 0.56), 0) * size
type T = { fill: string; w?: number; a?: 'middle' | 'end'; id?: string }
/** Large type is set tighter, as the system font wants it. */
const text = (x: number, y: number, s: string, size: number, o: T): string =>
  `<text${o.id ? ` id="${o.id}"` : ''} x="${f(x)}" y="${f(y)}" font-size="${f(size)}" font-weight="${o.w ?? 400}" fill="${o.fill}"${size >= 36 ? ` letter-spacing="${(-(size >= 60 ? 0.022 : 0.01) * size).toFixed(1)}"` : ''}${o.a ? ` text-anchor="${o.a}"` : ''}>${esc(s)}</text>`
/** Said where there is no name. */
const TITLE = 'How I use Claude Code'
const ROOM = 920

/** LinkedIn's tall format, 1080 by 1350: your calls as one ring, a length for each model. `NAME` marks the line the page rewrites. */
export function posterSvg(r: Results, now: number, choice: PosterChoice): string {
  const { width: W, height: H } = POSTER, mid = W / 2
  const { ground, ink, soft, tiers } = MOODS[choice.theme]
  const all = highlights(r), extra = all.find(x => x.id === choice.highlight) ?? all[0]!, who = personaOf(r.steps), days = daysSince(r.since, now)
  const from = r.since ?? now, range = sayDay(from) === sayDay(now) ? sayDay(now) : `${sayDay(from)} to ${sayDay(now)}`
  const total = callsOf(r), used = [...ORDER].reverse().map(t => ({ t, n: r.steps[t] ?? 0 })).filter(x => x.n > 0), shares = percents(used.map(x => x.n))
  // Without a line under the names of the models everything above the footer moves down a little.
  const dy = extra.id === 'none' ? 38 : 0, cy = 518 + dy
  // Lengths are true to the calls. The round ends stay inside them; one too short for that is a dot as wide as its length.
  const R = 286, S = 78, len = 2 * Math.PI * R, gap = used.length > 1 ? 14 : 0, room = len - gap * used.length, LEAST = 22
  const traces = used.filter(x => (x.n / total) * room < LEAST), left = room - traces.length * LEAST, rest = used.reduce((n, x) => n + (traces.includes(x) ? 0 : x.n), 0)
  let at = gap / 2, ring = ''
  for (const x of used) {
    const long = traces.includes(x) ? LEAST : (x.n / rest) * left, a = ((at + long / 2) / len) * 2 * Math.PI - Math.PI / 2
    ring += used.length === 1
      ? `<circle cx="${mid}" cy="${cy}" r="${R}" fill="none" stroke="${tiers[x.t]}" stroke-width="${S}"/>`
      : long <= S
        ? `<circle cx="${f(mid + R * Math.cos(a))}" cy="${f(cy + R * Math.sin(a))}" r="${f(long / 2)}" fill="${tiers[x.t]}"/>`
        : `<circle cx="${mid}" cy="${cy}" r="${R}" fill="none" stroke="${tiers[x.t]}" stroke-width="${S}" stroke-linecap="round" stroke-dasharray="${f(long - S)} ${f(len * 2)}" transform="rotate(${(((at + S / 2) / len) * 360 - 90).toFixed(2)} ${mid} ${cy})"/>`
    at += long + gap
  }
  if (total === 0) ring = `<circle cx="${mid}" cy="${cy}" r="${R}" fill="none" stroke="${soft}" stroke-opacity=".35" stroke-width="${S}"/>`
  const figure = short(total), name = (choice.name ?? '').trim().slice(0, 40) || TITLE
  // One line of text each, so that their parts are spaced and centered by the face itself.
  const legend = `<text x="${mid}" y="${1024 + dy}" font-size="${used.length > 3 ? 33 : 36}" fill="${soft}" text-anchor="middle">${used.map((x, i) => `<tspan fill="${tiers[x.t]}"${i > 0 ? ' dx="34"' : ''}>●</tspan><tspan dx="10">${NAME[x.t]}</tspan><tspan dx="9" font-weight="600" fill="${ink}">${esc(shares[i]!)}</tspan>`).join('')}</text>`
  const said = extra.id === 'none' ? '' : `<text x="${mid}" y="1107" font-size="38" fill="${soft}" text-anchor="middle"><tspan font-weight="600" fill="${ink}">${esc(extra.figure)}</tspan> ${esc(extra.says)}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${UI}"><rect width="${W}" height="${H}" fill="${ground}"/>
${text(mid, 104, name, Math.min(50, ROOM / wide(name, 1)), { w: 700, fill: ink, a: 'middle', id: 'NAME' })}${text(mid, 154, range, 34, { fill: soft, a: 'middle' })}
${ring}${text(mid, cy + 12, figure, Math.min(164, 420 / wide(figure, 1)), { w: 700, fill: ink, a: 'middle' })}${text(mid, cy + 76, `Claude Code call${total === 1 ? '' : 's'}`, 38, { w: 500, fill: soft, a: 'middle' })}${text(mid, cy + 122, period(days), 38, { w: 500, fill: soft, a: 'middle' })}
${text(mid, 957 + dy, who.name, 88, { w: 700, fill: ink, a: 'middle' })}
${legend}${said}
${text(mid, 1222, 'model-router, a free dashboard for Claude Code', 36, { w: 600, fill: ink, a: 'middle' })}${text(mid, 1272, REPO.replace('https://', ''), 32, { fill: soft, a: 'middle' })}</svg>`
}

/** Words to go with the picture. The person edits them before posting. */
export function postText(r: Results, now: number, highlight?: Highlight['id']): string {
  const all = highlights(r), extra = all.find(x => x.id === highlight) ?? all[0]!, days = period(daysSince(r.since, now)), calls = callsOf(r), who = personaOf(r.steps)
  const lead = `${short(calls)} Claude Code call${calls === 1 ? '' : 's'} ${days}. Apparently I'm a ${who.name}: ${who.because}.`
  const more = { saved: ` I saved ${extra.figure} of usage, at API prices.`, spared: ` Claude skipped ${extra.figure} tokens of re-reading, thanks to shorter chats.`, none: '' }[extra.id]
  return `${lead}${more}\n\nMost of what a long AI chat costs is re-reading it on every message. model-router is a free, open-source dashboard for Claude Code that shows that cost, and shortens the chat when I say so.\n\nTry it: ${REPO}\n\n#ModelRouter #ClaudeCode`
}

/** A page on the person's own computer: choose, name, save as an image, and take it to LinkedIn. */
export function posterPage(r: Results, now: number, choice: PosterChoice): string {
  const all = highlights(r), themes = Object.keys(MOODS) as Mood[]
  const first = all.some(h => h.id === choice.highlight) ? choice.highlight! : all[0]!.id
  const data = {
    svg: Object.fromEntries(themes.map(t => [t, Object.fromEntries(all.map(h => [h.id, posterSvg(r, now, { theme: t, highlight: h.id })]))])),
    text: Object.fromEntries(all.map(h => [h.id, postText(r, now, h.id)])),
    title: TITLE,
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  const radio = (group: string, value: string, label: string, isOn: boolean, inside = esc(label)) =>
    `<label><input type="radio" name="${group}" value="${value}" aria-label="${esc(label)}"${isOn ? ' checked' : ''}><span>${inside}</span></label>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your model-router card</title>
<style>
:root{color-scheme:light dark;--page:#fff;--ink:#1D1D1F;--soft:#5F5F66;--panel:#F5F5F7;--well:#E4E4E8;--on:#fff;--go:#1D1D1F;--said:#fff;--edge:#0000001F}
@media(prefers-color-scheme:dark){:root{--page:#181818;--ink:#F7F7F5;--soft:#AEAEA8;--panel:#262626;--well:#333;--on:#5C5C5A;--go:#F7F7F5;--said:#191919;--edge:#FFFFFF26}}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:16px/1.5 ${UI}}
main{max-width:1040px;margin:0 auto;padding:44px 28px 72px;display:grid;grid-template-columns:minmax(0,500px) minmax(300px,1fr);gap:52px;align-items:start}
#stage{position:sticky;top:44px}#art{width:100%;aspect-ratio:4/5;border-radius:18px;overflow:hidden;box-shadow:0 0 0 1px var(--edge)}#art svg{width:100%;height:100%;display:block}
h1{font-size:32px;font-weight:700;line-height:1.15;letter-spacing:-.02em;margin:0 0 6px}p{color:var(--soft);margin:0 0 26px;max-width:46ch}
section{background:var(--panel);border-radius:14px;padding:18px;margin:0 0 14px}
fieldset{border:0;padding:0;margin:0 0 18px;min-width:0}fieldset:last-of-type{margin:0 0 18px}legend,.name{font-weight:600;font-size:15px;margin:0 0 8px;padding:0;display:block}
input[type=radio]{position:absolute;opacity:0}label{cursor:pointer}
.seg{display:flex;background:var(--well);border-radius:10px;padding:3px}.seg label{flex:1}.seg span{display:block;text-align:center;padding:6px 8px;border-radius:8px;font-size:15px;white-space:nowrap}.seg :checked+span{background:var(--on);font-weight:600}
.dots{display:flex;gap:14px}.dots i{display:block;width:34px;height:34px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--edge)}.dots span{display:block;border-radius:50%;padding:4px}.dots :checked+span{box-shadow:0 0 0 2px var(--ink)}
input:focus-visible+span,button:focus-visible,a:focus-visible,#name:focus-visible,textarea:focus-visible{outline:3px solid #4C86FF;outline-offset:2px}
#name,textarea{width:100%;font:inherit;color:inherit;background:var(--page);border:1px solid var(--edge);border-radius:10px;padding:10px 12px}textarea{min-height:232px;resize:vertical;font-size:15px}
.row{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0 0}button,.go{font:inherit;font-weight:600;padding:10px 18px;border-radius:10px;border:0;background:var(--well);color:inherit;cursor:pointer;text-decoration:none}
.main{background:var(--go);color:var(--said)}small{display:block;color:var(--soft);font-size:14px;margin-top:12px}#said{min-height:24px;margin:0}
@media(max-width:820px){main{grid-template-columns:1fr;gap:28px;padding-top:24px}#stage{position:static}}
</style></head><body><main>
<div id="stage"><div id="art" role="img" aria-label="Your card"></div></div>
<div><h1>Your card</h1><p>Totals only: never your messages, files or projects. This page is a file on your computer, and nothing here is uploaded.</p>
<section>${all.length > 1 ? `<fieldset><legend>Also say</legend><div class="seg">${choices(all).map(h => radio('highlight', h.id, h.label, h.id === first)).join('')}</div></fieldset>` : radio('highlight', first, all[0]!.label, true, '')}
<fieldset><legend>Color</legend><div class="dots">${themes.map(t => radio('theme', t, MOODS[t].label, t === choice.theme, `<i style="background:${MOODS[t].ground}"></i>`)).join('')}</div></fieldset>
<label class="name" for="name">Name on the card</label><input id="name" maxlength="40" placeholder="${TITLE}" value="${esc((choice.name ?? '').slice(0, 40))}">
<div class="row"><button class="main" id="save">Download image</button><button id="copy">Copy image</button></div></section>
<section><label class="name" for="text">Words for the post</label><textarea id="text"></textarea>
<div class="row"><button class="main" id="words">Copy words</button><a class="go" id="go" target="_blank" rel="noopener">Open LinkedIn</a></div>
<small>LinkedIn opens with your words filled in. Add the downloaded image there: it can't be attached for you.</small></section>
<p id="said" role="status"></p></div></main>
<script>
const D=${json},$=id=>document.getElementById(id),pick=n=>document.querySelector('input[name='+n+']:checked').value;
const esc=s=>s.replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');let edited=false;
// The same widths the picture was laid out with, so a long name shrinks to fit.
const wide=s=>[...s].reduce((n,c)=>n+(/[ .,:'ilj|!]/.test(c)?.32:/[mwMW%]/.test(c)?.92:/[A-Z0-9<>$]/.test(c)?.66:c>'\\u10ff'?1.05:.56),0);
const art=()=>{const n=$('name').value.trim()||D.title;return D.svg[pick('theme')][pick('highlight')].replace(/(<text id="NAME"[^>]*font-size=")[^"]*("[^>]*>)[^<]*/,(_,a,b)=>a+Math.min(50,${ROOM}/wide(n)).toFixed(1)+b+esc(n))};
function draw(){$('art').innerHTML=art();if(!edited)$('text').value=D.text[pick('highlight')];link()}
function link(){$('go').href='https://www.linkedin.com/feed/?shareActive=true&text='+encodeURIComponent($('text').value)}
function image(){return new Promise((ok,no)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=2160;c.height=2700;c.getContext('2d').drawImage(i,0,0,2160,2700);c.toBlob(b=>b?ok(b):no(Error('no image')),'image/png')};i.onerror=no;i.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(art())})}
const say=t=>{$('said').textContent=t};
$('save').onclick=async()=>{const a=document.createElement('a');a.href=URL.createObjectURL(await image());a.download='model-router-card.png';a.click();say('Downloaded as model-router-card.png.')};
$('copy').onclick=async()=>{try{await navigator.clipboard.write([new ClipboardItem({'image/png':image()})]);say('Image copied.')}catch{say('This browser would not copy the image. Download it instead.')}};
$('words').onclick=async()=>{try{await navigator.clipboard.writeText($('text').value);say('Words copied.')}catch{$('text').select();say('Press Ctrl+C or Cmd+C to copy the selected words.')}};
$('text').oninput=()=>{edited=true;link()};$('name').oninput=draw;document.querySelectorAll('input[type=radio]').forEach(i=>i.onchange=draw);draw();
</script></body></html>`
}
