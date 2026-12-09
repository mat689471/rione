#!/usr/bin/env python3
"""Genera migrations/005b_quiz_seed.sql da data/quiz_it.txt (la risposta giusta è la prima: qui viene rimescolata in modo deterministico)."""
import os, random
D = os.path.dirname(os.path.abspath(__file__))
rows = []
for line in open(os.path.join(D, 'data', 'quiz_it.txt'), encoding='utf-8'):
    line = line.strip()
    if not line or line.startswith('#'): continue
    cat, q, ok, *bad = line.split('|')
    assert len(bad) == 3, line
    rows.append((cat, q, ok, bad))
sq = lambda s: "'" + s.replace("'", "''") + "'"
out = ['-- GENERATO da gen_quiz_seed.py: non modificare a mano. %d domande.' % len(rows),
       'insert into public.quiz_questions (id, cat, q, options, correct) values']
vals = []
for i, (cat, q, ok, bad) in enumerate(rows, 1):
    opts = [ok] + bad
    rnd = random.Random(i * 7919); rnd.shuffle(opts)
    vals.append(f"({i}, {sq(cat)}, {sq(q)}, array[{', '.join(sq(o) for o in opts)}], {opts.index(ok)})")
out.append(',\n'.join(vals))
out.append('on conflict (id) do update set cat = excluded.cat, q = excluded.q, options = excluded.options, correct = excluded.correct;')
out.append(f'delete from public.quiz_questions where id > {len(rows)};')
open(os.path.join(D, 'migrations', '005b_quiz_seed.sql'), 'w', encoding='utf-8').write('\n'.join(out) + '\n')
print(len(rows), 'domande')
