"""Music for the film, made of plucked strings and a marimba, no recording: music.py <result.wav>. The times belong to stage.html."""
import sys
import wave

import numpy as np

RATE, SECONDS, BEAT = 44100, 34.0, 60 / 126
CARD, CLOSED, PHONE = 28.9, 19.0, 19.95
CLICKS = (5.6, 6.9, 12.0, 14.9, 23.0, 25.9)

# bass (two notes), chord, melody as (eighth, note); F, Dm, Gm, C7
THEME = (((41, 48), (57, 60, 65), ((0, 72), (1, 74), (2, 77), (4, 69), (5, 72))),
         ((38, 45), (57, 62, 65), ((0, 74), (2, 69), (3, 72), (4, 74), (6, 77))),
         ((43, 50), (58, 62, 67), ((0, 79), (1, 77), (2, 74), (4, 70), (5, 74))),
         ((36, 43), (58, 64, 67), ((0, 72), (2, 76), (4, 79), (6, 82))))

out = np.zeros(int(SECONDS * RATE) + 1)
noise = np.random.default_rng(1)


def add(at, sound, loud):
    start = round(at * RATE)
    part = out[start:start + len(sound)]
    part += sound[:len(part)] * loud


def tone(note, seconds, partials):
    """partials: (multiple of the frequency, loudness, seconds until it has faded to a third)"""
    t = np.arange(int(seconds * RATE)) / RATE
    f = 440 * 2 ** ((note - 69) / 12)
    sound = sum(a * np.sin(2 * np.pi * f * k * t) * np.exp(-t / d) for k, a, d in partials if f * k < RATE * 0.45)
    sound[:88] *= np.linspace(0, 1, 88)
    sound[-400:] *= np.linspace(1, 0, 400)
    return sound


def pluck(at, note, loud=1.0):
    add(at, tone(note, 0.9, [(k, np.sin(np.pi * k * 0.22) / k, 0.30 / (1 + 0.35 * k)) for k in range(1, 13)]), 0.15 * loud)


def bass(at, note, loud=1.0):
    add(at, tone(note, 1.1, [(k, np.sin(np.pi * k * 0.3) / k ** 0.8, 0.45 / (1 + 0.25 * k)) for k in range(1, 10)]), 0.36 * loud)


def marimba(at, note, loud=1.0):
    add(at, tone(note, 1.0, [(1, 1, 0.28), (4, 0.22, 0.07), (10, 0.06, 0.025)]), 0.26 * loud)


def snap(at, loud=1.0):
    n = int(0.09 * RATE)
    add(at, np.diff(noise.standard_normal(n + 1)) * np.exp(-np.arange(n) / RATE / 0.014), 0.055 * loud)


def chord(at, notes, loud=1.0):
    for i, note in enumerate(notes):
        pluck(at + i * 0.012, note, loud)


def theme(start, end):
    eighth = lambda n: (n // 2 + (0.62 if n % 2 else 0)) * BEAT   # with swing
    for bar in range(99):
        (low, high), notes, melody = THEME[bar % 4]
        events = [(0, bass, low), (4, bass, high), (2, chord, notes), (6, chord, notes), (2, snap, 0.6), (6, snap, 0.6)]
        for n, play, what in events + [(n, marimba, m) for n, m in melody]:
            at = start + bar * 4 * BEAT + eighth(n)
            if at < end - 0.12:
                play(at, what)


for i, note in enumerate((65, 69, 72, 77, 81)):          # the logo
    marimba(0.35 + i * 0.09, note, 0.7)
bass(1.2, 48), bass(1.2 + 2 * BEAT, 36)
theme(3.1, CLOSED)
bass(CLOSED + 0.05, 29, 1.4), snap(CLOSED + 0.05, 1.5)   # the lid
for i, note in enumerate((65, 67, 69, 72, 74, 77, 79, 81)):   # the phone comes up
    marimba(PHONE - 0.3 + i * 0.055, note, 0.5)
theme(PHONE + 0.35, CARD)
for at in CLICKS:
    snap(at, 1.3)
theme(CARD, CARD + 6 * BEAT)
for n, note in ((6, 72), (6.62, 74), (7, 76)):
    marimba(CARD + n * BEAT, note)
last = CARD + 8 * BEAT
bass(CARD + 7 * BEAT, 36), bass(last, 41, 1.2), chord(last, (57, 60, 65, 69), 1.2), marimba(last, 77, 1.2), marimba(last + 0.05, 84, 0.7)

n = int(0.5 * RATE)                                      # a small room
room = noise.standard_normal(n) * np.exp(-np.arange(n) / RATE / 0.11)
size = len(out) + n
out += 0.22 * np.fft.irfft(np.fft.rfft(out, size) * np.fft.rfft(room / np.sqrt(np.sum(room ** 2)), size), size)[:len(out)]
out[-RATE // 2:] *= np.linspace(1, 0, RATE // 2)
with wave.open(sys.argv[1], "wb") as w:
    w.setparams((1, 2, RATE, 0, "NONE", ""))
    w.writeframes((out / np.abs(out).max() * 0.6 * 32767).astype("<i2").tobytes())
