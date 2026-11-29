"""Falling snow on the Raspberry Pi's SSD1306 I2C OLED."""

import logging
import random
import threading
import time

WIDTH = 128
HEIGHT = 64
PAGES = HEIGHT // 8
I2C_SLAVE = 0x0703
LOG = logging.getLogger(__name__)


def command(bus, *values):
    bus.write(bytes((0x00, *values)))


def initialize(bus):
    command(bus, 0xAE, 0xD5, 0x80, 0xA8, HEIGHT - 1, 0xD3, 0x00, 0x40)
    command(bus, 0x8D, 0x14, 0x20, 0x02)  # Charge pump, page addressing
    command(bus, 0xA1, 0xC8, 0xDA, 0x12, 0x81, 0x68, 0xA4, 0xA6)


def write_frame(bus, frame):
    for page in range(PAGES):
        command(bus, 0xB0 | page, 0x10, 0x00)
        start = page * WIDTH
        bus.write(b"\x40" + frame[start:start + WIDTH])


def pixel(frame, x, y):
    if 0 <= x < WIDTH and 0 <= y < HEIGHT:
        frame[(y // 8) * WIDTH + x] |= 1 << (y % 8)


def winter_background():
    frame = bytearray(WIDTH * PAGES)
    for x in range(WIDTH):
        pixel(frame, x, 60 + (x // 8) % 2)
    for center_y, radius in ((39, 7), (52, 8)):
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                if (radius - 1) ** 2 <= dx ** 2 + dy ** 2 <= radius ** 2:
                    pixel(frame, 64 + dx, center_y + dy)
    for x, y in ((62, 38), (66, 38), (65, 41), (66, 41), (64, 51), (64, 54)):
        pixel(frame, x, y)
    for x in range(54, 75):
        pixel(frame, x, 32)
    for x in range(59, 70):
        for y in range(26, 32):
            pixel(frame, x, y)
    return frame


def tree_background():
    frame = bytearray(WIDTH * PAGES)
    texture = random.Random(31)
    for tip, bottom, spread in ((15, 30, 10), (21, 39, 17), (29, 47, 23), (38, 55, 29)):
        for y in range(tip, bottom + 1):
            edge = max(0, (y - tip) * spread // (bottom - tip) + texture.choice((-1, 0, 0, 1)))
            for x in range(64 - edge, 65 + edge):
                shimmer = texture.random()
                if abs(x - 64) >= edge - 1 or shimmer < (.50 if x <= 64 else .29):
                    pixel(frame, x, y)
    for x in range(11, 118):
        ground = 61 - int(2 * (1 - abs(64 - x) / 56))
        pixel(frame, x, ground)
        if x % 3:
            pixel(frame, x, ground + 1)
    for y in range(54, 60):
        for x in range(61, 68):
            pixel(frame, x, y)
    for x, y in ((63, 22), (57, 28), (68, 26), (52, 39), (72, 35), (76, 41), (45, 49), (62, 47), (82, 50)):
        pixel(frame, x, y)
        pixel(frame, x + 1, y)
    return frame


def reveal_tree(frame, growth):
    top = round(58 - 44 * min(1, max(0, growth)))
    start = (top // 8) * WIDTH
    section = frame.copy()
    section[:start] = bytes(start)
    mask = (255 << (top % 8)) & 255
    for index in range(start, start + WIDTH):
        section[index] &= mask
    return section


def draw_tree_star(frame):
    for step in range(-4, 5):
        pixel(frame, 64 + step, 10)
        pixel(frame, 64, 10 + step)
        if abs(step) <= 2:
            pixel(frame, 64 + step, 10 + step)
            pixel(frame, 64 + step, 10 - step)


def snow_frame(background, flakes, tick):
    frame = background.copy()
    for x, start_y, speed in flakes:
        y = (start_y + tick * speed) % 64 - 4
        pixel(frame, x, y)
        if speed == 2:
            pixel(frame, x, y - 1)
    return frame


class SnowfallOLED:
    def __init__(self):
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.worker = None
        self.play_cancel = None
        self.drawing = None
        random_source = random.Random(42)
        self.flakes = [(random_source.randrange(WIDTH), random_source.randrange(64),
                        random_source.choice((1, 1, 2))) for _ in range(42)]
        self.background = winter_background()
        self.tree = tree_background()

    @staticmethod
    def _open_bus():
        import fcntl

        bus = open("/dev/i2c-1", "wb", buffering=0)
        try:
            fcntl.ioctl(bus, I2C_SLAVE, 0x3C)
        except OSError:
            bus.close()
            raise
        return bus

    def show_drawing(self, frame):
        with self.lock:
            if self.worker is not None or self.stop.is_set():
                return False
            with self._open_bus() as bus:
                if frame is None:
                    command(bus, 0xAE)
                else:
                    initialize(bus)
                    write_frame(bus, frame)
                    command(bus, 0xAF)
            self.drawing = frame
            return True

    def play(self, duration, *, star_at=None):
        with self.lock:
            if self.worker is not None or self.stop.is_set():
                return False
            bus = self._open_bus()
            background = self.background if star_at is None else self.tree
            try:
                initialize(bus)
                scene = background if star_at is None else reveal_tree(background, 0)
                write_frame(bus, snow_frame(scene, self.flakes, 0))
                command(bus, 0xAF)
            except OSError:
                bus.close()
                raise
            self.play_cancel = threading.Event()
            self.worker = threading.Thread(target=self._animate,
                                           args=(bus, duration, background, star_at, self.play_cancel), daemon=True)
            self.worker.start()
            return True

    def _animate(self, bus, duration, background, star_at, cancel):
        try:
            with bus:
                try:
                    started = time.monotonic()
                    deadline = started + duration
                    tick = 1
                    while (remaining := deadline - time.monotonic()) > 0:
                        if cancel.wait(min(0.1, remaining)) or time.monotonic() >= deadline:
                            break
                        elapsed = time.monotonic() - started
                        growing = star_at is not None and elapsed < star_at
                        scene = reveal_tree(background, elapsed / star_at) if growing else background
                        frame = snow_frame(scene, self.flakes, tick)
                        if star_at is not None and elapsed >= star_at:
                            draw_tree_star(frame)
                        write_frame(bus, frame)
                        tick += 1
                finally:
                    if self.drawing is not None and not self.stop.is_set():
                        write_frame(bus, self.drawing)
                    else:
                        command(bus, 0xAE)
        except OSError as error:
            LOG.warning("OLED: %s", error)
        finally:
            with self.lock:
                self.worker = None
                self.play_cancel = None

    def stop_animation(self):
        with self.lock:
            worker = self.worker
            if worker is None:
                return
            self.play_cancel.set()
        worker.join(timeout=1)
        if worker.is_alive():
            raise RuntimeError("OLED 애니메이션 중단을 아직 확인하지 못했어요.")

    def close(self):
        self.stop.set()
        with self.lock:
            worker = self.worker
            if self.play_cancel is not None:
                self.play_cancel.set()
        if worker is not None:
            worker.join(timeout=2)
        elif self.drawing is not None:
            try:
                with self._open_bus() as bus:
                    command(bus, 0xAE)
            except OSError as error:
                LOG.warning("OLED: %s", error)
