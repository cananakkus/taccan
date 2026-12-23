#!/usr/bin/env node
// Builds lexicon/<lang>.json, the word-association table bots whisper and listen with.
//
//   DEEPSEEK_API_KEY=... OPENROUTER_API_KEY=... node tools/lexicon/build.mjs tr [stage]
//
// Stages (each cached under tools/lexicon/raw/<lang>/, so a rerun resumes):
//  1. forward: for every board word (<lang>.txt), the one-word whispers players
//     would give for it, rated 3 (obvious) / 2 (clear) / 1 (loose);
//  2. reverse: for every whisper worth saying, every board word it could make a
//     listener pick, rated the same way (this is what tells a bot the risks);
//  3. verify: a second model rates every clear link again (0-3); a bot only
//     aims a whisper at words both models call clear;
//  4. assemble: lexicon/<lang>.json.
// Both languages are generated natively (Turkish words and Turkish whispers, not
// translations), so double meanings work in each language on their own terms.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fold, isWord, clash } from '../../src/words.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const lang = process.argv[2];
const only = process.argv[3];
if (!['tr', 'en'].includes(lang)) { console.error('usage: build.mjs tr|en [forward|reverse|verify|assemble]'); process.exit(1); }
const RAW = `${ROOT}tools/lexicon/raw/${lang}/`;
await mkdir(RAW, { recursive: true });
const words = (await readFile(`${ROOT}tools/lexicon/${lang}.txt`, 'utf8')).split('\n').map(w => w.trim()).filter(Boolean);
const folded = words.map(w => fold(w, lang));
const index = new Map(folded.map((w, i) => [w, i]));

// ---------- Model calls (cached) ----------
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 20);
async function cached(stage, prompt, call) {
  const file = `${RAW}${stage}-${hash(prompt)}.json`;
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'));
  for (let attempt = 1; ; attempt++) {
    try {
      const text = await call(prompt);
      const json = JSON.parse(text.slice(Math.max(0, text.indexOf('{')), text.lastIndexOf('}') + 1));
      await writeFile(file, JSON.stringify(json));
      return json;
    } catch (error) {
      if (attempt >= 4) { console.error(`${stage}: giving up on a batch: ${error.message}`); return null; }
      await new Promise(r => setTimeout(r, 2000 * attempt));
    }
  }
}
async function post(url, key, body) {
  const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
  const data = await response.json();
  if (!response.ok || !data.choices?.[0]?.message?.content) throw Error(JSON.stringify(data).slice(0, 300));
  if (data.choices[0].finish_reason === 'length') throw Error('cut off');
  return data.choices[0].message.content;
}
const deepseek = prompt => post('https://api.deepseek.com/chat/completions', process.env.DEEPSEEK_API_KEY,
  { model: 'deepseek-flash', thinking: { type: 'disabled' }, response_format: { type: 'json_object' }, max_tokens: 16000, temperature: 0.4, messages: [{ role: 'user', content: prompt }] });
const haiku = prompt => post('https://openrouter.ai/api/v1/chat/completions', process.env.OPENROUTER_API_KEY,
  { model: 'anthropic/claude-haiku-5.5', reasoning: { effort: 'none' }, max_tokens: 12000, temperature: 0, messages: [{ role: 'user', content: prompt }] });
async function pool(items, size, fn) {
  const out = new Array(items.length); let next = 0, done = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); done++; if (done % 10 === 0) process.stderr.write(`  ${done}/${items.length}\r`); }
  }));
  return out;
}
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

const T = lang === 'tr' ? {
  forward: list => `Türkçe bir takım kelime oyunu için çağrışım tablosu kuruyoruz: fısıldayan oyuncu TEK kelime söyler, takımı ızgaradan hedef kelimeleri seçmeye çalışır. Aşağıdaki her hedef kelime için sıradan Türk oyuncuların bu kelimeye götürmek için söyleyeceği 35 tek kelimelik ipucu yaz: çağrışımlar, üst kavramlar, ne işe yaradığı, nerede bulunduğu, neyle birlikte anıldığı, deyim ve atasözleri, ünlü kişi/yer/marka (çok bilinenler), kelimenin BÜTÜN anlamları (ör. "yüz": surat, yüzmek, sayı). Her ipucunu puanla: 3 = neredeyse herkes hemen bu hedefi düşünür, 2 = açıkça hedefi işaret eder, 1 = gevşek ama savunulabilir. Kurallar: tek kelime, küçük harf, ekleri olmayan yalın hâl (çoğul, iyelik, hâl eki yok), günlük Türkçe; hedefin kendisi, hedefi içeren ya da hedefle aynı kökten kelime OLMAZ. Yalnızca JSON döndür: {"hedef": [["ipucu",3], ...], ...}.\nHedefler: ${list.join(', ')}`,
  themes: list => `Türkçe bir takım kelime oyunu için çağrışım tablosu kuruyoruz: fısıldayan oyuncu TEK kelime söyleyip takımına ızgaradan BİRDEN FAZLA kelimeyi aynı anda buldurmaya çalışır. Bu yüzden ortak bağ kuran kelimeler arıyoruz. Aşağıdaki her hedef kelime için, onu başka şeylerle birleştiren 25 tek kelimelik geniş bağ yaz: ait olduğu grup ya da tür, bulunduğu yer ve ortam, rengi, şekli, malzemesi, boyutu, sesi, mevsimi, kullanıldığı iş, meslekler, masallar ve gelenekler, spor, yemek, tatil, okul, ev, deniz, savaş, müzik gibi temalar. Her birini puanla: 3 = çok güçlü ve açık bağ, 2 = açık bağ, 1 = gevşek bağ. Kurallar: tek kelime, küçük harf, yalın hâl, günlük Türkçe; hedefin kendisi ya da aynı kökten kelime olmaz. Yalnızca JSON döndür: {"hedef": [["bağ",3], ...], ...}.\nHedefler: ${list.join(', ')}`,
  reverse: list => `Türkçe bir takım kelime oyunu: fısıldayan oyuncu TEK kelimelik ipucu verir, dinleyenler aşağıdaki ızgara kelimelerinden seçer.\nIzgara kelimeleri (tam liste): ${words.join(', ')}\n\nAşağıdaki her ipucu için, ipucunu duyan sıradan bir Türk oyuncunun aklına gelebilecek BÜTÜN ızgara kelimelerini yaz ve puanla: 3 = neredeyse herkes hemen bu kelimeyi seçer, 2 = açıkça bu kelimeyi işaret eder, 1 = bazıları seçebilir (zayıf ama mümkün bağ; bunlar da önemli, çünkü riskleri gösterir). Kelimeleri listede yazıldığı gibi yaz; listede olmayan kelime yazma. İlgisi olmayanları yazma. Yalnızca JSON döndür: {"ipucu": [["kelime",3], ...], ...}.\nİpuçları: ${list.join(', ')}`,
  verify: list => `Türkçe bir kelime oyununda fısıldayan oyuncu tek kelimelik bir ipucu söylüyor ve takımının ızgaradan belirli bir kelimeyi seçmesini istiyor. Her satır "ipucu → kelime". Sıradan bir Türk oyuncu bu ipucunu duyunca o kelimeyi ne kadar açık biçimde düşünür? 3 = neredeyse herkes hemen, 2 = açık ve çoğu kişi anlar, 1 = zayıf, ancak bazıları, 0 = ilgisiz ya da yanlış. Yalnızca JSON döndür: satır numarası → puan, her satır için, ör. {"1":3,"2":0,"3":2}.\n${list.map((p, i) => `${i + 1}. ${p[0]} → ${p[1]}`).join('\n')}`,
} : {
  forward: list => `We are building an association table for a team word game: a whisperer says ONE word and their team tries to pick target words from a grid. For each target word below, list 35 one-word clues ordinary English-speaking players would give to point at it: associations, categories, what it does, where it is found, what goes with it, idioms and phrases, very famous people/places/brands, and ALL meanings of the word (e.g. "bat": cave, baseball, wink). Rate each: 3 = almost everyone thinks of this target at once, 2 = clearly points at it, 1 = loose but defensible. Rules: one word, lowercase, common everyday English; never the target itself, a word containing it, or a form of it (no plurals, compounds or derivations). Return only JSON: {"target": [["clue",3], ...], ...}.\nTargets: ${list.join(', ')}`,
  themes: list => `We are building an association table for a team word game: a whisperer says ONE word to make their team pick SEVERAL grid words at once, so we want words that connect things. For each target word below, list 25 one-word broader links that tie it to other things: the group or kind it belongs to, where it is found, its colour, shape, material, size, sound, season, the job it is used in, professions, fairy tales and traditions, and themes like sport, food, holiday, school, home, sea, war, music. Rate each: 3 = very strong, obvious link, 2 = clear link, 1 = loose link. Rules: one word, lowercase, common everyday English; never the target itself or a form of it. Return only JSON: {"target": [["link",3], ...], ...}.\nTargets: ${list.join(', ')}`,
  reverse: list => `A team word game: a whisperer gives a ONE-word clue and the listeners pick from the grid words below.\nGrid words (full list): ${words.join(', ')}\n\nFor each clue below, list EVERY grid word that an ordinary player hearing the clue might think of, rated 3 = almost everyone would pick it at once, 2 = clearly points at it, 1 = some might pick it (a weak but possible link; include these, they show the risks). Write words exactly as in the list; never a word that is not in the list. Leave out unrelated words. Return only JSON: {"clue": [["word",3], ...], ...}.\nClues: ${list.join(', ')}`,
  verify: list => `In a word game a whisperer says a one-word clue and wants their team to pick a particular word from a grid. Each line is "clue → word". How clearly does an ordinary English-speaking player hearing the clue think of that word? 3 = almost everyone at once, 2 = clear, most people get it, 1 = weak, only some, 0 = unrelated or wrong. Return only JSON: line number → rating, for every line, e.g. {"1":3,"2":0,"3":2}.\n${list.map((p, i) => `${i + 1}. ${p[0]} → ${p[1]}`).join('\n')}`,
};

const rating = r => (Number.isInteger(r) && r >= 0 && r <= 3 ? r : null);
const cleanClue = raw => { const w = fold(raw, lang); return isWord(w, lang) ? w : null; };

// ---------- 1. forward ----------
console.error(`${lang}: ${words.length} board words`);
const forward = new Map(); // clue -> Map(wordIndex -> rating)
const forwardBatches = [
  ...await pool(chunks(words, 10), 8, list => cached('forward', T.forward(list), deepseek)),
  ...await pool(chunks(words, 10), 8, list => cached('themes', T.themes(list), deepseek)),
];
for (const batch of forwardBatches) {
  if (!batch) continue;
  for (const [target, clues] of Object.entries(batch)) {
    const wi = index.get(fold(target, lang)); if (wi === undefined || !Array.isArray(clues)) continue;
    for (const item of clues) {
      const clue = Array.isArray(item) ? cleanClue(item[0]) : null, r = Array.isArray(item) ? rating(item[1]) : null;
      if (!clue || !r || clash(clue, folded[wi], lang)) continue;
      if (!forward.has(clue)) forward.set(clue, new Map());
      forward.get(clue).set(wi, Math.max(r, forward.get(clue).get(wi) || 0));
    }
  }
}
console.error(`forward: ${forward.size} clues`);
if (only === 'forward') process.exit(0);

// ---------- 2. reverse ----------
// Whispers worth saying: those pointing at two or more words, or obvious for one.
const candidates = [...forward].map(([clue, links]) => ({ clue, n: links.size, sum: [...links.values()].reduce((a, b) => a + b, 0), max: Math.max(...links.values()) }))
  .filter(c => c.n >= 2 || c.max === 3).sort((a, b) => b.sum - a.sum || a.clue.localeCompare(b.clue)).slice(0, 5000).map(c => c.clue).sort();
console.error(`reverse: ${candidates.length} candidate whispers`);
const reverse = new Map();
// A batch that was cut off, or not answered in JSON, is asked again in halves.
const merge = (a, b) => (a || b ? { ...(a || {}), ...(b || {}) } : null);
const reverseOf = (stage, model) => async list => (await cached(stage, T.reverse(list), model)) ?? (list.length > 5 ? merge(await reverseOf(stage, model)(list.slice(0, list.length >> 1)), await reverseOf(stage, model)(list.slice(list.length >> 1))) : null);
const reverseBatches = await pool(chunks(candidates, 40), 8, reverseOf('reverse', deepseek));
for (const batch of reverseBatches) {
  if (!batch) continue;
  for (const [rawClue, picks] of Object.entries(batch)) {
    const clue = cleanClue(rawClue); if (!clue || !Array.isArray(picks)) continue;
    const links = reverse.get(clue) || new Map();
    for (const item of picks) {
      const wi = Array.isArray(item) ? index.get(fold(item[0], lang)) : undefined, r = Array.isArray(item) ? rating(item[1]) : null;
      if (wi === undefined || !r || clash(clue, folded[wi], lang)) continue;
      links.set(wi, Math.max(r, links.get(wi) || 0));
    }
    reverse.set(clue, links);
  }
}
console.error(`reverse: ${reverse.size} whispers rated`);
// A second model lists the board words for every whisper with a clear link again: a bot must
// know every risk (MAMMAL with PIG on the board), and one model alone misses some.
const clear = [...reverse.keys()].filter(c => [...(forward.get(c) || new Map()).values(), ...reverse.get(c).values()].some(v => v >= 2));
const reverse2 = await pool(chunks(clear, 40), 6, reverseOf('reverse2', haiku));
let added = 0;
for (const batch of reverse2) {
  if (!batch || typeof batch !== 'object') continue;
  for (const [rawClue, picks] of Object.entries(batch)) {
    const clue = cleanClue(rawClue), links = clue && reverse.get(clue); if (!links || !Array.isArray(picks)) continue;
    for (const item of picks) {
      const wi = Array.isArray(item) ? index.get(fold(item[0], lang)) : undefined, r = Array.isArray(item) ? rating(item[1]) : null;
      if (wi === undefined || !r || clash(clue, folded[wi], lang)) continue;
      if (!links.has(wi)) added++;
      links.set(wi, Math.max(r, links.get(wi) || 0));
    }
  }
}
console.error(`reverse2: ${clear.length} whispers checked again, ${added} links added`);
if (only === 'reverse') process.exit(0);

// ---------- 3. verify ----------
const pairs = [];
for (const clue of reverse.keys()) {
  const f = forward.get(clue) || new Map(), r = reverse.get(clue);
  for (const wi of new Set([...f.keys(), ...r.keys()])) if (Math.max(f.get(wi) || 0, r.get(wi) || 0) >= 2) pairs.push([clue, words[wi], wi]);
}
console.error(`verify: ${pairs.length} clear links`);
const verify = new Map();
const verifyBatches = await pool(chunks(pairs, 60), 6, list => cached('verify', T.verify(list.map(p => [p[0], p[1]])), haiku).then(out => [list, out]));
for (const [list, out] of verifyBatches) {
  if (!out || typeof out !== 'object') continue;
  list.forEach((p, i) => { const v = rating(Array.isArray(out) ? undefined : out[String(i + 1)]); if (v !== null) verify.set(`${p[0]}\t${p[2]}`, v); });
}
console.error(`verify: ${verify.size} links rated`);
if (only === 'verify') process.exit(0);

// ---------- 4. assemble ----------
// Strength 0-100: a verified link weighs the second model twice; an unverified one
// (a loose link) only ever counts as a risk. A link that came up only when the model was shown the
// whole word list, and not when it was asked about the word itself, is worth a little less.
const clues = {}, say = [];
for (const clue of new Set([...forward.keys(), ...reverse.keys()])) {
  const f = forward.get(clue) || new Map(), r = reverse.get(clue) || new Map(), out = [];
  for (const wi of new Set([...f.keys(), ...r.keys()])) {
    const m = Math.max(f.get(wi) || 0, r.get(wi) || 0), v = verify.get(`${clue}\t${wi}`);
    const s = v === undefined ? (m / 3) * 0.5 : (2 * v + m) / 9 * (f.has(wi) ? 1 : 0.8);
    if (s >= 0.1) out.push([wi, Math.round(s * 100)]);
  }
  if (!out.length) continue;
  out.sort((a, b) => b[1] - a[1]);
  clues[clue] = out;
  if (reverse.has(clue) && out.some(([, s]) => s >= 67)) say.push(clue);
}
const lexicon = { lang, words, clues, say: say.sort() };
await mkdir(`${ROOT}lexicon`, { recursive: true });
await writeFile(`${ROOT}lexicon/${lang}.json`, JSON.stringify(lexicon));
const targets = words.map((_, wi) => say.filter(c => clues[c].some(([w, s]) => w === wi && s >= 67)).length);
console.error(`assembled: ${Object.keys(clues).length} known whispers, ${say.length} sayable; clear whispers per board word: median ${targets.sort((a, b) => a - b)[targets.length >> 1]}, min ${targets[0]}`);
