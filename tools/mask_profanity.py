#!/usr/bin/env python3
"""Mask written profanity with symbols, first letter kept (damn -> d*mn, shit -> sh*t, fuck -> f*ck, ass -> a**).
Whole words only (hello, class, Hellcat, assistant, shell are safe); plurals and -ing/-ed/-er forms are handled.
The audio is never touched. Same rule as media.js maskProfanity (tests keep them in step).
Usage: mask_profanity.py in.srt [out.srt]      (writes to stdout when no out file; never edits the input)
Import:  from mask_profanity import mask
"""
import re, sys

GENERIC = r'(?:s|es|ed|ing|ings|in|er|ers|y|ty|py|ish|it|head|heads|hole|holes)?'
PROFANE = [
    ('goddamn', 'damn', GENERIC), ('damn', 'damn', GENERIC), ('dammit', 'dammit', 's?'),
    ('motherfuck', 'fuck', GENERIC), ('fuck', 'fuck', GENERIC),
    ('bullshit', 'shit', GENERIC), ('shit', 'shit', GENERIC),
    ('dumbass', 'ass', '(?:es)?'), ('jackass', 'ass', '(?:es)?'), ('smartass', 'ass', '(?:es)?'), ('badass', 'ass', '(?:es)?'),
    ('asshole', 'ass', 's?'), ('ass', 'ass', '(?:es|ed|y)?'),
    ('bitch', 'bitch', GENERIC), ('bastard', 'bastard', 's?'), ('piss', 'piss', GENERIC), ('crap', 'crap', GENERIC), ('dick', 'dick', GENERIC),
    ('hell', 'hell', '(?:s|ish)?'),
]
RULES = [(stem, core, re.compile('^' + stem + suf + '$', re.I)) for stem, core, suf in PROFANE]


def mask_core(core):
    m = re.search(r'[aeiouAEIOU]', core[1:])
    if not m:
        return core[0] + '*' * (len(core) - 1)
    i = m.start() + 1
    return core[:i] + '*' + core[i + 1:]


def mask_word(w):
    lw = w.lower()
    for stem, core, rx in RULES:
        if rx.match(lw):
            at = lw.find(core)
            if at < 0:
                continue
            return w[:at] + mask_core(w[at:at + len(core)]) + w[at + len(core):]
    return None


def mask(text):
    return re.sub(r'[A-Za-z]+', lambda m: mask_word(m.group(0)) or m.group(0), text)


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = open(sys.argv[1], encoding='utf-8').read()
    out = mask(src)
    if len(sys.argv) > 2:
        open(sys.argv[2], 'w', encoding='utf-8').write(out)
    else:
        sys.stdout.write(out)
