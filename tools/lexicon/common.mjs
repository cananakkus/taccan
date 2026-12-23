#!/usr/bin/env node
// The floor of commonness, run after build.mjs: a bot only says clue words that everybody knows. Two signs
// must agree: how often the word is said in film subtitles (FrequencyWords by Hermit Dave, OpenSubtitles 2018,
// CC BY-SA 4.0; only read here, not shipped) and a model's answer to "who knows and uses this word?".
// Rewrites the `say` list of lexicon/<lang>.json; what a person may say and be understood stays as it was.
//   OPENROUTER_API_KEY=... node tools/lexicon/common.mjs tr|en
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const lang = process.argv[2]; if (!['tr', 'en'].includes(lang)) { console.error('usage: common.mjs tr|en'); process.exit(1); }
const ROOT = fileURLToPath(new URL('../../', import.meta.url)), RAW = `${ROOT}tools/lexicon/raw/${lang}/`, FREQ = `${ROOT}tools/lexicon/raw/freq/`, file = `${ROOT}lexicon/${lang}.json`;
await mkdir(RAW, { recursive: true }); await mkdir(FREQ, { recursive: true });
if (!existsSync(`${FREQ}${lang}.txt`)) { const r = await fetch(`https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/${lang}/${lang}_50k.txt`); if (!r.ok) throw Error(`word counts: ${r.status}`); await writeFile(`${FREQ}${lang}.txt`, await r.text()); }
const rank = new Map(); (await readFile(`${FREQ}${lang}.txt`, 'utf8')).split('\n').forEach((l, i) => { const w = l.split(' ')[0]; if (w && !rank.has(w)) rank.set(w, i + 1); });
const table = JSON.parse(await readFile(file, 'utf8')), words = [...table.say].sort();
const ask = list => lang === 'tr'
  ? `Bir parti kelime oyununda ipucu olarak söylenecek kelimeleri seçiyoruz; masada her yaştan, sıradan insanlar var. Her kelimeyi puanla: 3 = herkes bilir ve günlük konuşmada kullanır, 12 yaşındaki çocuk da; 2 = her yetişkin bilir, ama günlük konuşmada az geçer; 1 = teknik, edebî, eski ya da özel bir alana ait, birçok kişi bilmez; 0 = Türkçe değil, yanlış yazılmış, bir ek ya da kısaltma, ya da masada söylenmesi uygunsuz. Yalnızca JSON döndür: satır numarası → puan.\n${list.map((w, i) => `${i + 1}. ${w}`).join('\n')}`
  : `We are choosing words to be said as clues in a party word game; ordinary people of every age sit at the table, many of them not native speakers. Rate each word: 3 = everybody knows it and uses it in daily talk, a 12-year-old too; 2 = every adult native speaker knows it, but it is rare in daily talk; 1 = technical, literary, old or from a special field, many people do not know it (FROND, HONDA of a lasso); 0 = not an English word, misspelt, an abbreviation or part of a word, or awkward to say at a table. Return only JSON: line number → rating.\n${list.map((w, i) => `${i + 1}. ${w}`).join('\n')}`;
async function rate(list) {
  const prompt = ask(list), at = `${RAW}common-${createHash('sha256').update(prompt).digest('hex').slice(0, 20)}.json`; if (existsSync(at)) return JSON.parse(await readFile(at, 'utf8'));
  for (let k = 1; ; k++) try {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'anthropic/claude-haiku-5.5', reasoning: { effort: 'none' }, max_tokens: 6000, temperature: 0, messages: [{ role: 'user', content: prompt }] }), signal: AbortSignal.timeout(120000) });
    const text = (await r.json()).choices[0].message.content, json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); await writeFile(at, JSON.stringify(json)); return json;
  } catch (e) { if (k > 3) throw e; await new Promise(r => setTimeout(r, 2000 * k)); }
}
const batches = Array.from({ length: Math.ceil(words.length / 100) }, (_, i) => words.slice(i * 100, i * 100 + 100)), score = new Map();
for (let i = 0; i < batches.length; i += 8) (await Promise.all(batches.slice(i, i + 8).map(rate))).forEach((out, k) => batches[i + k].forEach((w, n) => score.set(w, Number(out[n + 1]))));
// Turkish counts are split over a word's endings, so its ranks lie further back.
const NEAR = lang === 'tr' ? 32000 : 14000;
const keep = words.filter(w => score.get(w) === 3 || score.get(w) === 2 && (rank.get(w) || 99999) <= NEAR);
if (process.env.SHOW) for (const s of [3, 2, 1, 0]) for (const [name, f] of [['kept', w => keep.includes(w)], ['dropped', w => !keep.includes(w)]]) { const l = words.filter(w => score.get(w) === s && f(w)); console.log(`\n${s} ${name} ${l.length}: ${l.filter((_, i) => i % Math.max(1, Math.floor(l.length / 60)) === 0).join(' ')}`); }
table.say = keep; if (!process.env.DRY) await writeFile(file, JSON.stringify(table));
const n = table.words.map((_, wi) => keep.filter(c => table.clues[c].some(([w, s]) => w === wi && s >= 50)).length).sort((a, b) => a - b);
console.log(`${lang}: ${words.length} clue words, ${keep.length} kept; clues a board word: middle ${n[n.length >> 1]}, least ${n.slice(0, 8).join(' ')}`);
