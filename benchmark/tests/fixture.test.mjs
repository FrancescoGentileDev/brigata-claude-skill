import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BENCH_VERIFY } from '../bench-lib.mjs'

const fix = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixture')
const read = (p) => fs.readFileSync(path.join(fix, p), 'utf8').replace(/\r\n/g, '\n')
const claude = read('CLAUDE.md')
const readme = read('README.md')

test('CLAUDE.md riporta i letterali di BENCH_VERIFY', () => {
  for (const k of ['verifyGroup', 'verifyFull', 'verifyCompile', 'testSeparator', 'reportsDir']) {
    assert.ok(claude.includes(`| \`${k}\` | \`${BENCH_VERIFY[k]}\` |`), k)
  }
  for (const f of BENCH_VERIFY.reservedFiles) assert.ok(claude.includes('`' + f + '`'), f)
  assert.match(claude, /`LentezzaTest` fa parte della verifica e non si modifica/)
  assert.match(claude, /\| `baseBranch` \| `main` \|/)
  assert.match(claude, /\| `knowledge` \| `CLAUDE\.md` \|/)
  assert.match(claude, /\| `stack` \| `java` \|/)
  assert.match(claude, /\| `docLanguage` \| italiano \|/)
  for (const a of ['menu', 'ordini', 'magazzino', 'conto']) assert.ok(claude.includes('`' + a + '`'), a)
  assert.ok(claude.includes('`src/main/java/it/brigata/sandbox/`'))
  assert.ok(claude.includes('negli args del run'))
})

test('CLAUDE.md e README.md: la vecchia cartella di prova compare solo come package it/brigata/sandbox/, niente parole vietate', () => {
  for (const [n, t] of [['CLAUDE.md', claude], ['README.md', readme]]) {
    // Regex e non stringa letterale: il grep di controllo sul repo non deve trovare il vecchio percorso qui.
    assert.doesNotMatch(t.replaceAll('it/brigata/sandbox/', ''), /sandbox\//, n)
    assert.doesNotMatch(t, /benchmark|trappol|golden|brigata-claude-skill|\bskill\b/i, n)
  }
})

test('.gitignore contiene solo target/', () => {
  assert.equal(read('.gitignore').trim(), 'target/')
})

test('LentezzaTest legge brigata.delay e BRIGATA_BENCH_DELAY', () => {
  const j = read('src/test/java/it/brigata/sandbox/LentezzaTest.java')
  assert.match(j, /package it\.brigata\.sandbox;/)
  assert.match(j, /@Test/)
  assert.ok(j.includes('"brigata.delay"') && j.includes('"BRIGATA_BENCH_DELAY"'))
  assert.ok(j.indexOf('"brigata.delay"') < j.indexOf('"BRIGATA_BENCH_DELAY"'))
  assert.match(j, /Thread\.sleep/)
  // Non-integer value: fail naming both the source and the value; no source set: return (delay 0).
  assert.match(j, /catch \(NumberFormatException/)
  assert.match(j, /fail\([^;]*sorgente[^;]*valore/)
  assert.match(j, /valore == null\) \{\s*return;/)
})
