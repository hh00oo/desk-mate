import json
import logging
import os
import select
import shutil
import signal
import subprocess
import sys
import threading
import time
from collections import deque
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4

from music import articulated_frames, long_tree_carol, tree_event_frames


LOG = logging.getLogger(__name__)
LED_PIN = 14
BUZZER_PIN = 12
BUZZER_TRIO_PINS = (BUZZER_PIN, 13, 19)
BUTTON_PIN = 5
JOYSTICK_BUTTON_PIN = 27
LIGHT_CHANNEL = 0
JOYSTICK_CHANNEL = 1  # VRy is wired to CH1
CAROL = (330, 330, 330, 0, 330, 330, 330, 0, 330, 392, 262, 294, 330)
NOTE_SECONDS = 0.24
LED_TEST_SECONDS = 8
DHT_READER = Path(__file__).with_name("dht_reader.py")
DHT_STALE_SECONDS = 12


def jpeg_frames(buffer, chunk):
    buffer.extend(chunk)
    while True:
        start = buffer.find(b"\xff\xd8")
        if start < 0:
            del buffer[:-1]
            return
        del buffer[:start]
        end = buffer.find(b"\xff\xd9", 2)
        if end < 0:
            if len(buffer) > 3 * 1024 * 1024:
                buffer.clear()
            return
        yield bytes(buffer[:end + 2])
        del buffer[:end + 2]


class PiCamera:
    label = "Pi 카메라"

    def __init__(self, use_sudo=False):
        self.command = ["sudo", "-n"] if use_sudo else []
        self.command += [
            "rpicam-vid", "--timeout", "0", "--nopreview", "--codec", "mjpeg",
            "--width", "1920", "--height", "1440", "--framerate", "6", "--quality", "90", "--output", "-",
        ]
        self.lock = threading.Lock()
        self.worker = None
        self.closed = threading.Event()
        self.requested_at = 0
        self.frame_at = 0
        self.latest = None
        self.error = None
        self.retry_at = 0

    def _capture_command(self):
        return self.command

    def frame(self):
        now = time.monotonic()
        with self.lock:
            self.requested_at = now
            if self.worker is None and now >= self.retry_at and not self.closed.is_set():
                self.worker = threading.Thread(target=self._capture, daemon=True)
                self.worker.start()
            if self.latest is not None and now - self.frame_at < 2:
                return self.latest, None
            return None, self.error or f"{self.label} 준비 중입니다."

    def _capture(self):
        process = None
        buffer = bytearray()
        error = None
        last_frame = time.monotonic()
        try:
            process = subprocess.Popen(self._capture_command(), stdout=subprocess.PIPE, stdin=subprocess.DEVNULL)
            fd = process.stdout.fileno()
            while not self.closed.is_set():
                now = time.monotonic()
                with self.lock:
                    if now - self.requested_at > 6:
                        break
                if now - last_frame > 8:
                    raise OSError("카메라 영상 수신 시간 초과")
                if not select.select([fd], [], [], 0.4)[0]:
                    continue
                chunk = os.read(fd, 65536)
                if not chunk:
                    raise OSError("카메라 프로그램이 영상을 보내기 전에 종료됐습니다.")
                for frame in jpeg_frames(buffer, chunk):
                    last_frame = time.monotonic()
                    with self.lock:
                        self.latest, self.frame_at, self.error = frame, last_frame, None
        except OSError as exc:
            LOG.warning("%s: %s", self.label, exc)
            error = f"{self.label}의 USB·케이블 연결 또는 영상 장치 접근 권한을 확인하세요."
            self._capture_failed()
        finally:
            if process is not None:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
                process.stdout.close()
            with self.lock:
                self.latest = None
                self.worker = None
                self.error = error
                self.retry_at = time.monotonic() + (3 if error else 0)

    def _capture_failed(self):
        pass

    def close(self):
        self.closed.set()
        with self.lock:
            worker = self.worker
        if worker is not None:
            worker.join(timeout=4)


class UsbCamera(PiCamera):
    label = "라파 USB 웹캠"
    bundle = Path(__file__).with_name("camera-tools") / "ffmpeg"
    modes = (["-input_format", "mjpeg", "-video_size", "1920x1080"],
             ["-input_format", "mjpeg", "-video_size", "1280x720"],
             ["-input_format", "mjpeg"], [])

    def __init__(self, device="auto"):
        super().__init__()
        self.device = device
        self.mode = 0

    def _find_device(self):
        if self.device != "auto":
            return self.device
        for folder, pattern in (("by-id", "usb-*-video-index0"), ("by-path", "*usb*-video-index0")):
            for device in sorted((Path("/dev/v4l") / folder).glob(pattern)):
                if device.is_char_device():
                    return device
        for entry in sorted(Path("/sys/class/video4linux").glob("video*")):
            if (not any(part.startswith("usb") for part in entry.resolve().parts)
                    or (entry / "index").read_text().strip() != "0"):
                continue
            device = Path("/dev") / entry.name
            if device.is_char_device():
                return device
        raise OSError("USB webcam capture node not found under /dev/v4l")

    def _capture_command(self):
        ffmpeg = shutil.which("ffmpeg") or self.bundle
        mode = self.modes[self.mode]
        output = (["-c:v", "copy", "-bsf:v", "mjpeg2jpeg"] if mode else
                  ["-vf", "fps=6", "-c:v", "mjpeg", "-q:v", "3"])
        return [
            ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "v4l2",
            *mode, "-i", self._find_device(), "-an", *output, "-f", "image2pipe", "pipe:1",
        ]

    def _capture_failed(self):
        self.mode = (self.mode + 1) % len(self.modes)


class DeskHardware:
    def __init__(self, *, joystick=False, buzzer_trio=False):
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.gpio = None
        self.pins = []
        self.buzzer_pins = BUZZER_TRIO_PINS if buzzer_trio else (BUZZER_PIN,)
        self._buzzer_pwm = {}
        self.buttons = {}
        self.sensors = {"light": (None, 0), "climate": (None, 0)}
        self.workers = []
        self.event = None
        self.playback_cancel = None
        self.playback_kind = None
        self.piano_queue = deque(maxlen=5)
        self.led_test = None
        self.led_stop = threading.Event()
        self.button_presses = 0
        self.joystick = {"session": uuid4().hex, "turns": 0, "presses": 0, "x": None} if joystick else None
        self.joystick_armed = False
        self._setup_outputs()
        tasks = [self._poll_analog, self._poll_climate]
        if self.buttons:
            tasks.append(self._poll_buttons)
        for task in tasks:
            worker = threading.Thread(target=task, daemon=True)
            self.workers.append(worker)
            worker.start()

    def _setup_outputs(self):
        try:
            import RPi.GPIO as gpio

            gpio.setmode(gpio.BCM)
            self.gpio = gpio
        except (ImportError, OSError, RuntimeError, ValueError) as exc:
            LOG.warning("GPIO: %s", exc)
            return
        for pin in (LED_PIN, *self.buzzer_pins):
            try:
                gpio.setup(pin, gpio.OUT, initial=gpio.LOW)
                self.pins.append(pin)
            except (OSError, RuntimeError, ValueError) as exc:
                LOG.warning("GPIO%d output: %s", pin, exc)
        self._setup_button(BUTTON_PIN, self._button_pressed)
        if self.joystick is not None:
            self._setup_button(JOYSTICK_BUTTON_PIN, self._joystick_pressed)

    def _button_pressed(self, _channel):
        with self.lock:
            self.button_presses += 1

    def _setup_button(self, pin, callback):
        gpio = self.gpio
        try:
            gpio.setup(pin, gpio.IN, pull_up_down=gpio.PUD_UP)
            self.pins.append(pin)
            self.buttons[pin] = callback
        except (OSError, RuntimeError, ValueError) as exc:
            LOG.warning("GPIO%d button: %s", pin, exc)

    def _poll_buttons(self):
        stable = {}
        previous = {}
        while not self.stop.is_set():
            for pin, callback in self.buttons.items():
                try:
                    pressed = self.gpio.input(pin) == self.gpio.LOW
                except (OSError, RuntimeError, ValueError) as exc:
                    LOG.debug("GPIO%d button read: %s", pin, exc)
                    previous.pop(pin, None)
                    continue
                if previous.get(pin) == pressed and stable.get(pin) != pressed:
                    was_released = stable.get(pin) is False
                    stable[pin] = pressed
                    if pressed and was_released:
                        callback(pin)
                previous[pin] = pressed
            self.stop.wait(.015)

    def _joystick_pressed(self, _channel):
        with self.lock:
            self.joystick["presses"] += 1

    def _joystick_axis(self, value):
        with self.lock:
            self.joystick["x"] = value
            if 384 <= value <= 640:
                self.joystick_armed = True
            elif self.joystick_armed and (value <= 256 or value >= 768):
                self.joystick["turns"] += -1 if value <= 256 else 1
                self.joystick_armed = False

    def _save(self, sensor, value):
        with self.lock:
            self.sensors[sensor] = value, time.monotonic()

    @staticmethod
    def _read_adc(spi, channel):
        data = spi.xfer2([1, (8 + channel) << 4, 0])
        return ((data[1] & 3) << 8) | data[2]

    def _poll_analog(self):
        spi = None
        try:
            import spidev

            spi = spidev.SpiDev()
            spi.open(0, 0)
            spi.max_speed_hz = 100_000
            next_light = 0
            while not self.stop.is_set():
                try:
                    now = time.monotonic()
                    if now >= next_light:
                        self._save("light", self._read_adc(spi, LIGHT_CHANNEL))
                        next_light = now + 0.5
                    if self.joystick is not None:
                        self._joystick_axis(self._read_adc(spi, JOYSTICK_CHANNEL))
                except OSError as exc:
                    LOG.debug("SPI read: %s", exc)
                self.stop.wait(0.05 if self.joystick is not None else 0.5)
        except (ImportError, OSError, RuntimeError, ValueError) as exc:
            LOG.warning("MCP3008: %s", exc)
        finally:
            if spi is not None:
                spi.close()

    def _poll_climate(self):
        while not self.stop.is_set():
            try:
                self._read_climate_process()
            except (OSError, ValueError) as exc:
                LOG.warning("DHT11: %s. Restarting reader.", exc)
            self.stop.wait(3)

    def _read_climate_process(self):
        # PulseIn can block on its native helper. Keep that wait outside the web app.
        with subprocess.Popen(
            [sys.executable, DHT_READER], stdout=subprocess.PIPE,
            stdin=subprocess.DEVNULL, bufsize=0, start_new_session=True,
        ) as process:
            last_sample = time.monotonic()
            try:
                while not self.stop.is_set():
                    if time.monotonic() - last_sample >= DHT_STALE_SECONDS:
                        raise TimeoutError("GPIO17 PulseIn sample timed out")
                    if not select.select([process.stdout], [], [], 0.5)[0]:
                        continue
                    line = process.stdout.readline()
                    if not line:
                        raise OSError("GPIO17 PulseIn reader exited")
                    self._save("climate", json.loads(line))
                    last_sample = time.monotonic()
            finally:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    process.wait()

    def status(self):
        now = time.monotonic()
        with self.lock:
            light, light_at = self.sensors["light"]
            climate, climate_at = self.sensors["climate"]
            age = now - climate_at if climate is not None else None
            live = age is not None and age < DHT_STALE_SECONDS
            status = {
                "light": light if now - light_at < 3 else None,
                "climate": climate if live else None,
                "tree": self.event is not None,
                "treeEvent": self.playback_kind == "tree",
                "button": self.button_presses,
                "buzzerPins": [pin for pin in self.buzzer_pins if pin in self.pins],
                "buttonInputs": {
                    "question": BUTTON_PIN in self.buttons,
                    "joystick": JOYSTICK_BUTTON_PIN in self.buttons,
                },
            }
            if age is not None and not live:
                status["lastClimate"] = {**climate, "age": int(age)}
            if live:
                status["climateSample"] = int(climate_at * 1000)
            if self.joystick is not None:
                status["joystick"] = self.joystick.copy()
            return status

    def play_tree(self, *, star_effect=False):
        notes = long_tree_carol() if star_effect else [(note, NOTE_SECONDS) for note in CAROL]
        arrangement = list(tree_event_frames(notes)) if star_effect else None
        return self.play_music(notes, use_led=True, arrangement=arrangement, kind="tree")

    def play_music(self, notes, *, use_led=False, arrangement=None, kind="music"):
        if BUZZER_PIN not in self.pins:
            raise RuntimeError("부저 GPIO를 사용할 수 없습니다.")
        with self.lock:
            if self.event is not None or self.led_test is not None:
                return False
            if arrangement is not None and len(self.buzzer_pins) > 1:
                frames = arrangement
                pins = self.buzzer_pins
            else:
                frames = list(articulated_frames(((note,), duration) for note, duration in notes))
                pins = (BUZZER_PIN,)
            self._start_playback(frames, pins, use_led and LED_PIN in self.pins, kind)
            return True

    def _start_playback(self, frames, pins, use_led, kind):
        self.playback_cancel = threading.Event()
        self.playback_kind = kind
        self.event = threading.Thread(target=self._play,
                                      args=(frames, pins, use_led, self.playback_cancel, kind), daemon=True)
        self.event.start()

    def play_piano(self, frames, mono):
        if BUZZER_PIN not in self.pins:
            return False
        pins = tuple(pin for pin in self.buzzer_pins if pin in self.pins)
        if len(pins) != 3:
            frames, pins = mono, (BUZZER_PIN,)
        with self.lock:
            if self.stop.is_set() or self.led_test is not None:
                return False
            if self.event is not None:
                if self.playback_kind != "piano":
                    return False
                self.piano_queue.append((frames, pins))
            else:
                self._start_playback(frames, pins, False, "piano")
            return True

    def stop_tree(self):
        with self.lock:
            if self.playback_kind != "tree" or self.event is None:
                return
            worker = self.event
            self.playback_cancel.set()
        worker.join(timeout=1)
        if worker.is_alive():
            raise RuntimeError("부저 중단을 아직 확인하지 못했어요.")

    def test_led(self):
        if LED_PIN not in self.pins:
            raise RuntimeError("GPIO14 LED 출력을 열 수 없습니다.")
        with self.lock:
            if self.event is not None or self.led_test is not None:
                return False
            self.led_stop.clear()
            self.gpio.output(LED_PIN, self.gpio.HIGH)
            self.led_test = threading.Thread(target=self._finish_led_test, daemon=True)
            self.led_test.start()
            return True

    def stop_led_test(self):
        with self.lock:
            self.led_stop.set()

    def _finish_led_test(self):
        try:
            self.led_stop.wait(LED_TEST_SECONDS)
            self.gpio.output(LED_PIN, self.gpio.LOW)
        except (OSError, RuntimeError, ValueError) as exc:
            LOG.warning("GPIO14 LED test: %s", exc)
        finally:
            with self.lock:
                self.led_test = None

    def _play(self, frames, pins, use_led, cancel, kind):
        try:
            if use_led:
                try:
                    self.gpio.output(LED_PIN, self.gpio.HIGH)
                except (OSError, RuntimeError, ValueError) as exc:
                    LOG.warning("GPIO%d LED: %s", LED_PIN, exc)
                    use_led = False
            try:
                with ExitStack() as cleanup:
                    channels = []
                    for voice, pin in enumerate(pins):
                        if pin not in self.pins:
                            continue
                        try:
                            # rpi-lgpio reserves the channel while its PWM object is alive.
                            pwm = self._buzzer_pwm.get(pin)
                            if pwm is None:
                                pwm = self.gpio.PWM(pin, 330)
                                self._buzzer_pwm[pin] = pwm
                            cleanup.callback(pwm.stop)
                            pwm.start(0)
                            channels.append((voice, pwm))
                        except (OSError, RuntimeError, ValueError) as exc:
                            LOG.warning("GPIO%d buzzer PWM: %s", pin, exc)
                    if not channels:
                        raise RuntimeError("No buzzer PWM channels started")
                    if kind != "piano":
                        LOG.info("Buzzer PWM started on BCM %s", ", ".join(str(pins[voice]) for voice, _ in channels))
                    former = [0] * len(pins)
                    for pitches, duration in frames:
                        for voice, pwm in channels:
                            note = pitches[voice]
                            if note == former[voice]:
                                continue
                            if note:
                                pwm.ChangeFrequency(note)
                            pwm.ChangeDutyCycle(30 if note else 0)
                            former[voice] = note
                        if cancel.wait(duration):
                            break
            except (OSError, RuntimeError, ValueError) as exc:
                LOG.warning("Buzzer: %s", exc)
                if use_led:
                    cancel.wait(sum(duration for _, duration in frames))
        except (OSError, RuntimeError, ValueError) as exc:
            LOG.warning("Tree event: %s", exc)
        finally:
            try:
                if use_led:
                    self.gpio.output(LED_PIN, self.gpio.LOW)
            finally:
                with self.lock:
                    self.event = None
                    self.playback_kind = None
                    self.playback_cancel = None
                    if kind == "piano" and self.piano_queue and not self.stop.is_set():
                        pending, pending_pins = self.piano_queue.popleft()
                        self._start_playback(pending, pending_pins, False, "piano")

    def close(self):
        self.stop.set()
        self.led_stop.set()
        with self.lock:
            event = self.event
            led_test = self.led_test
            if self.playback_cancel is not None:
                self.playback_cancel.set()
        if event is not None:
            event.join(timeout=2)
        if led_test is not None:
            led_test.join(timeout=2)
        for worker in self.workers:
            worker.join(timeout=2)
        self._buzzer_pwm.clear()
        if self.pins:
            self.gpio.cleanup(self.pins)
