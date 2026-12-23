#!/usr/bin/env node
// The loose links, run after common.mjs. Bots stretch a clue over them and go wrong on them, so each must make
// sense to a person: a model says for every weak link whether somebody could explain it in one
// breath. Links nobody could explain are taken out, the rest get a finer strength. Rewrites lexicon/<lang>.json.
//   OPENROUTER_API_KEY=... node tools/lexicon/loose.mjs tr|en
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const lang = process.argv[2]; if (!['tr', 'en'].includes(lang)) { console.error('usage: loose.mjs tr|en'); process.exit(1); }
const ROOT = fileURLToPath(new URL('../../', import.meta.url)), RAW = `${ROOT}tools/lexicon/raw/${lang}/`, file = `${ROOT}lexicon/${lang}.json`; await mkdir(RAW, { recursive: true });
const table = JSON.parse(await readFile(file, 'utf8')), WEAK = 40, STRENGTH = [0, 16, 32, 45];
const ask = list => lang === 'tr'
  ? `Bir kelime oyununda anlatıcı tek kelimelik bir ipucu söylüyor; dinleyen, ızgaradaki kelimelerden ipucuna uyanı seçiyor. Her satırda bir ipucu ve birkaç ızgara kelimesi var. Her ızgara kelimesi için: sıradan bir oyuncu bu ipucunu duyup o kelimeyi seçse, sebebini masaya tek cümlede anlatabilir mi? 3 = açık bağ, 2 = anlaşılır bağ, herkes "ha, evet" der, 1 = zorlama ama gerçek bir bağ, 0 = gerçek bir bağ yok ya da saçma. Sıkı davran: emin değilsen 0. Yalnızca JSON döndür: satır numarası → kelimelerin sırasıyla puanları, ör. {"1":[0,2,1],"2":[3]}.\n`
  : `In a word game a giver says a one-word clue and the listener picks the grid word that fits it. Each line has a clue and some grid words. For each grid word: if an ordinary player heard the clue and picked that word, could they explain why to the table in one sentence? 3 = a clear link, 2 = an understandable link, everyone says "oh, right", 1 = a stretch, but a real link, 0 = no real link, or silly. Be strict: when unsure, 0. Return only JSON: line number → the ratings in the order of the words, e.g. {"1":[0,2,1],"2":[3]}.\n`;
// Sayable clues first (so their answers stay in the cache), then every other clue a person might say.
const jobs = [...table.say, ...Object.keys(table.clues).filter(c => !table.say.includes(c)).sort()].map(c => [c, table.clues[c].filter(([, s]) => s < WEAK).map(([w]) => w)]).flatMap(([c, w]) => Array.from({ length: Math.ceil(w.length / 12) }, (_, i) => [c, w.slice(i * 12, i * 12 + 12)])), batches = []; let at = 0;
for (const j of jobs) { if (!batches.length || at + j[1].length > 150) { batches.push([]); at = 0; } batches.at(-1).push(j); at += j[1].length; }
let failed = 0;
async function rate(list) {
  const prompt = ask() + list.map(([c, w], i) => `${i + 1}. ${c} → ${w.map(x => table.words[x]).join(', ')}`).join('\n'), out = `${RAW}loose-${createHash('sha256').update(prompt).digest('hex').slice(0, 20)}.json`;
  if (existsSync(out)) return JSON.parse(await readFile(out, 'utf8'));
  for (let k = 1; k < 4; k++) try {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'anthropic/claude-haiku-5.5', reasoning: { effort: 'none' }, max_tokens: 6000, temperature: 0, messages: [{ role: 'user', content: prompt }] }), signal: AbortSignal.timeout(90000) });
    const text = (await r.json()).choices[0].message.content, json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); await writeFile(out, JSON.stringify(json)); return json;
  } catch { await new Promise(r => setTimeout(r, 1500 * k)); }
  failed++; return {};
}
const count = [0, 0, 0, 0, 0], marksOf = new Map(); let next = 0;
await Promise.all(Array.from({ length: 16 }, async () => { while (next < batches.length) { const list = batches[next++], out = await rate(list); list.forEach(([clue, words], i) => {
  const marks = out[i + 1]; if (!Array.isArray(marks) || marks.length !== words.length) { count[4] += words.length; return; }
  if (!marksOf.has(clue)) marksOf.set(clue, new Map()); words.forEach((w, k) => marksOf.get(clue).set(w, marks[k])); for (const m of marks) count[m]++;
}); } }));
for (const [clue, to] of marksOf) {
  // A clue that stretches to half the list (BED for TRUCK, SAW, BELL) was not judged but waved through: only its fair links count.
  const vague = [...to.values()].filter(m => m === 1).length > 14;
  table.clues[clue] = table.clues[clue].map(([w, s]) => [w, to.has(w) ? (vague && to.get(w) === 1 ? 0 : STRENGTH[to.get(w)] ?? s) : s]).filter(([, s]) => s).sort((a, b) => b[1] - a[1]);
}
// Links that no answer came for are dropped too: nobody vouched for them.
for (const [c, w] of jobs) table.clues[c] = table.clues[c].filter(([x]) => !w.includes(x) || marksOf.get(c)?.has(x));
if (!process.env.DRY) await writeFile(file, JSON.stringify(table));
console.log(`${lang}: ${batches.length} batches, ${failed} failed; loose links: silly ${count[0]}, a stretch ${count[1]}, fair ${count[2]}, clear ${count[3]}, no answer ${count[4]}`);
