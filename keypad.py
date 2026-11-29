"""Matrix keys and the shared Piano, Mole, Math and English workspaces."""

import logging
import random
import threading
import time
from collections import deque
from uuid import uuid4

from music import articulated_frames, pitch_frequency
from oled import PAGES, WIDTH, pixel


LOG = logging.getLogger(__name__)
ROWS = (6, 16, 20, 21)
COLUMNS = (22, 26, 18, 25)
# Face of the module with its connector above the buttons, as mounted on the desk.
KEYPAD_FACE = tuple(4 * (3 - col) + row for row in range(4) for col in range(4))
MODES = ("piano", "mole", "math", "quiz")
VOICES = ("single", "chord", "arpeggio")
WORDS = (
    ("focus", "집중하다"), ("improve", "향상시키다"), ("remember", "기억하다"),
    ("explain", "설명하다"), ("compare", "비교하다"), ("choose", "선택하다"),
    ("practice", "연습하다"), ("prepare", "준비하다"), ("mistake", "실수"),
    ("answer", "답"), ("reason", "이유"), ("progress", "진전"),
)


def scan_matrix(gpio):
    pressed = set()
    for row, pin in enumerate(ROWS):
        gpio.setup(pin, gpio.OUT, initial=gpio.LOW)
        try:
            pressed.update(row * 4 + col for col, wire in enumerate(COLUMNS) if gpio.input(wire) == gpio.LOW)
        finally:
            gpio.setup(pin, gpio.IN, pull_up_down=gpio.PUD_OFF)
    # A diode-free rectangle can produce a fourth phantom key.
    groups = [{key % 4 for key in pressed if key // 4 == row} for row in range(4)]
    if any(len(first & second) >= 2 for index, first in enumerate(groups) for second in groups[index + 1:]):
        return None
    return pressed


def piano_notes(index, octave, voice):
    lead = pitch_frequency(60 + index + 12 * octave)
    bass = pitch_frequency(48 + index + 12 * octave)
    harmony = pitch_frequency(67 + index + 12 * octave)
    mono = list(articulated_frames([((lead,), .19)]))
    if voice == "arpeggio":
        return [((lead, 0, 0), .10), ((0, bass, 0), .10), ((0, 0, harmony), .14), ((0, 0, 0), .035)], mono
    pitches = (lead, bass, harmony) if voice == "chord" else (lead, 0, 0)
    return list(articulated_frames([(pitches, .24 if voice == "chord" else .19)])), mono


def mole_frame(target):
    frame = bytearray(WIDTH * PAGES)
    for row in range(5):
        for x in range(20, 109):
            pixel(frame, x, 4 + 14 * row)
    for col in range(5):
        for y in range(4, 61):
            pixel(frame, 20 + 22 * col, y)
    position = KEYPAD_FACE.index(target)
    x0 = 20 + 22 * (position % 4)
    y0 = 4 + 14 * (position // 4)
    for y in range(3, 12):
        for x in range(6, 17):
            if (x - 11) ** 2 + (y - 7) ** 2 <= 23:
                pixel(frame, x0 + x, y0 + y)
    return bytes(frame)


class KeypadConsole:
    def __init__(self, hardware=None, oled=None, *, enabled=False):
        self.hardware, self.oled = hardware, oled
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.session = uuid4().hex
        self.sequence = 0
        self.key = None
        self.piano_events = deque(maxlen=24)
        self.feedback = ""
        self.mode, self.voice, self.octave = "piano", "single", 0
        self.score = self.combo = 0
        self.random = random.Random()
        self.target, self.expiry = None, 0
        self.question, self.choices, self.answer = None, [], None
        self.word_order = list(range(len(WORDS)))
        self.random.shuffle(self.word_order)
        self.word_number = 0
        self.current_word = None
        self.retry = {}
        self.oled_prior = self.oled_frame = None
        self.scanner = self.timer = None
        self.matrix = False
        if enabled and hardware is not None and hardware.gpio is not None:
            try:
                for pin in ROWS:
                    hardware.gpio.setup(pin, hardware.gpio.IN, pull_up_down=hardware.gpio.PUD_OFF)
                    hardware.pins.append(pin)
                for pin in COLUMNS:
                    hardware.gpio.setup(pin, hardware.gpio.IN, pull_up_down=hardware.gpio.PUD_UP)
                    hardware.pins.append(pin)
                self.matrix = True
                self.scanner = threading.Thread(target=self._scan, daemon=True)
                self.scanner.start()
            except (OSError, RuntimeError, ValueError) as error:
                LOG.warning("Matrix keypad: %s", error)
        if oled is not None:
            self.timer = threading.Thread(target=self._tick, daemon=True)
            self.timer.start()

    def _scan(self):
        stable = previous = set()
        mode_start = None
        held_mode = False
        while not self.stop.wait(.017):
            try:
                pressed = scan_matrix(self.hardware.gpio)
                if pressed is None:
                    previous = None
                    continue
                if pressed == previous and pressed != stable:
                    for key in sorted(pressed - stable - {15}):
                        self.press(key)
                    if 15 in pressed - stable:
                        mode_start, held_mode = time.monotonic(), False
                    elif 15 in stable - pressed and not held_mode:
                        self.press(15)
                    stable = pressed
                if 15 in stable and not held_mode and time.monotonic() - mode_start >= .65:
                    with self.lock:
                        self._set_mode(MODES[(MODES.index(self.mode) + 1) % len(MODES)])
                        self._draw_mole()
                    held_mode = True
                previous = pressed
            except (OSError, RuntimeError, ValueError) as error:
                LOG.warning("Keypad read: %s", error)
                self.stop.wait(.2)

    def _tick(self):
        while not self.stop.wait(.08):
            with self.lock:
                self._advance()
                self._draw_mole()

    def _draw_mole(self):
        if self.oled is None:
            return
        if self.mode == "mole":
            wanted = mole_frame(self.target)
        elif self.oled_frame is None or self.oled.drawing != self.oled_frame:
            self.oled_prior = self.oled_frame = None
            return
        else:
            wanted = self.oled_prior
        if wanted == self.oled_frame:
            return
        try:
            prior = self.oled.drawing
            if self.oled.show_drawing(wanted):
                if self.mode == "mole":
                    if self.oled_frame is None:
                        self.oled_prior = prior
                    self.oled_frame = wanted
                else:
                    self.oled_prior = self.oled_frame = None
        except OSError as error:
            LOG.debug("Mole OLED: %s", error)

    def _next_target(self):
        options = [key for key in range(16) if key != self.target]
        self.target = self.random.choice(options)
        self.expiry = time.monotonic() + max(.65, 2.0 - .06 * self.combo)

    def _advance(self):
        if self.mode == "mole" and time.monotonic() >= self.expiry:
            self.combo = 0
            self._next_target()

    def _next_math(self):
        left, right = (self.random.randint(2, 12) for _ in range(2))
        answer = left * right
        pool = [value for value in range(max(1, answer - 16), answer + 17) if value != answer]
        self.choices = self.random.sample(pool, 15) + [answer]
        self.random.shuffle(self.choices)
        self.answer = self.choices.index(answer)
        self.question = f"{left} × {right} = ?"

    def _next_word(self, forced=None):
        pending = next((index for index, due in self.retry.items() if due <= self.word_number), None)
        index = forced if forced is not None else pending
        if index is None:
            index = self.word_order[self.word_number % len(WORDS)]
        if index == self.current_word and forced is None and pending is None:
            index = self.word_order[(self.word_number + 1) % len(WORDS)]
        self.current_word = index
        word, answer = WORDS[index]
        self.choices = self.random.sample([meaning for _, meaning in WORDS if meaning != answer], 3) + [answer]
        self.random.shuffle(self.choices)
        self.answer = self.choices.index(answer)
        self.question = word

    def _set_mode(self, mode):
        if mode == self.mode:
            return
        self.mode = mode
        self.key = None
        self.piano_events.clear()
        self.sequence += 1
        self.score = self.combo = 0
        self.feedback = ""
        if mode == "mole":
            self._next_target()
        elif mode == "math":
            self._next_math()
        elif mode == "quiz":
            self._next_word()

    def update(self, *, mode=None, voice=None, retry=False):
        with self.lock:
            if mode is not None:
                self._set_mode(mode)
            if voice is not None and voice != self.voice:
                self.voice = voice
                self.key = None
                self.sequence += 1
            if retry and self.mode == "quiz" and self.retry:
                self._next_word(next(iter(self.retry)))
                self.feedback = "틀렸던 단어를 다시 풀어 보세요."
            self._draw_mole()
            return self._snapshot()

    def press(self, key):
        with self.lock:
            self._advance()
            self.sequence += 1
            self.key, self.feedback = key, ""
            if key == 15 and self.mode in ("piano", "quiz"):
                self._set_mode(MODES[(MODES.index(self.mode) + 1) % len(MODES)])
            elif self.mode == "piano":
                if key in (13, 14):
                    self.octave = min(1, max(-1, self.octave + (1 if key == 14 else -1)))
                elif self.hardware is not None and not self.hardware.play_piano(*piano_notes(key, self.octave, self.voice)):
                    self.feedback = "다른 소리가 재생 중이에요."
                else:
                    self.piano_events.append({"sequence": self.sequence, "key": key})
            elif self.mode == "mole":
                self._score(key == self.target)
                self._next_target()
            elif self.mode == "math":
                answer = self.choices[self.answer]
                self._score(key == self.answer, answer)
                self._next_math()
            elif key < 4:
                correct = key == self.answer
                self._score(correct, self.choices[self.answer])
                self.word_number += 1
                if correct:
                    self.retry.pop(self.current_word, None)
                else:
                    self.retry[self.current_word] = self.word_number + 3
                self._next_word()
            self._draw_mole()
            return self._snapshot()

    def _score(self, correct, answer=None):
        if correct:
            self.combo += 1
            self.score += 1
            self.feedback = "정답!"
        else:
            self.combo = 0
            self.feedback = "빗나갔어요." if answer is None else f"정답은 {answer}이에요."

    def _snapshot(self):
        quiz = self.mode == "quiz"
        return {"session": self.session, "sequence": self.sequence, "matrix": self.matrix, "mode": self.mode,
                "voice": self.voice, "octave": self.octave, "key": self.key, "feedback": self.feedback,
                "pianoEvents": list(self.piano_events),
                "score": self.score, "combo": self.combo, "target": self.target if self.mode == "mole" else None,
                "question": self.question if self.mode in ("math", "quiz") else None,
                "choices": self.choices.copy() if self.mode in ("math", "quiz") else [],
                "retry": len(self.retry) if quiz else 0}

    def snapshot(self):
        with self.lock:
            self._advance()
            return self._snapshot()

    def close(self):
        self.stop.set()
        for worker in (self.scanner, self.timer):
            if worker is not None:
                worker.join(timeout=1)
        with self.lock:
            self._set_mode("piano")
            self._draw_mole()
