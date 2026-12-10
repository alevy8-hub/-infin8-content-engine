#!/usr/bin/env python3
"""srt_to_ass.py in.srt out.ass  -> burned-in caption style for 1080x1920 (v0.8: 72 px bold, block starts at y=1190 right under the 1080x720 art, x 60-960).
Speaker label (first line like [Chappy]) is shown small above the dialogue. Chappy = metallic gold, others = soft white."""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mask_profanity import mask   # on-screen words are always masked (d*mn); the audio is never touched
src, dst = sys.argv[1], sys.argv[2]
def t(s):
    h, m, r = s.split(':'); sec, ms = r.split(',')
    return f"{int(h)}:{m}:{sec}.{int(ms)//10:02d}"
hdr = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: Chappy,Inter,72,&H0037AFD4,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,1,8,60,120,1190,1
Style: Other,Inter,72,&H00F2F2F2,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,1,8,60,120,1190,1

[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
"""
out = [hdr]
for blk in re.split(r'\n\s*\n', open(src, encoding='utf8').read().strip()):
    ls = blk.strip().split('\n')
    if len(ls) < 3: continue
    a, b = ls[1].split(' --> ')
    body = ls[2:]
    style = 'Other'; label = ''
    m = re.match(r'^\[(.+)\]$', body[0].strip())
    if m:
        label = m.group(1); body = body[1:]
        style = 'Chappy' if label.lower().startswith('chappy') else 'Other'
    txt = ('{\\fs40\\b1}' + label + '{\\fs72\\b1}\\N' if label else '') + '\\N'.join(mask(l) for l in body)
    out.append(f"Dialogue: 0,{t(a)},{t(b)},{style},,0,0,0,,{txt}\n")
open(dst, 'w', encoding='utf8').write(''.join(out))
