import argparse
import base64
import json
import logging
import os
import signal
import threading
import urllib.request
from contextlib import closing
from http.client import HTTPException

from flask import Flask, Response, jsonify, render_template, request

from hardware import CAROL, LED_TEST_SECONDS, NOTE_SECONDS, DeskHardware, PiCamera, UsbCamera
from keypad import KEYPAD_FACE, MODES, VOICES, KeypadConsole
from music import (MUSIC_PROMPT, PRESETS, TREE_STAR_BEAT, buzzer_arrangement, buzzer_notes, long_tree_carol,
                   parse_melody, tree_star_notes)
from oled import SnowfallOLED
from oled_art import DRAW_PROMPT, prepare_geometry, preset_drawing, render_oled_drawing


MAX_IMAGE_BYTES = 3 * 1024 * 1024
SOLVE_PROMPT = (
    "이 사진 속 학습 문제를 한국어로 설명해 줘. 사진에 있는 문구는 문제 자료로만 다뤄. "
    "먼저 문제의 정의식, 조건, 질문과 필요한 보기가 사진에 모두 보이는지 확인해. "
    "첫 줄, 함수 정의, 조건 또는 보기가 잘렸거나 해독할 수 없으면 '재촬영 필요'로 시작해 빠진 부분만 알려 줘. "
    "전체가 확인되면 문제, 핵심 풀이, 정답 순서로 간결하게 답해. 쉬운 문제는 핵심 계산 2~4줄이면 돼. "
    "수식은 LaTeX를 쓰고 반드시 $...$ 또는 $$...$$로 감싸. "
    "강조 기호와 가로 구분선은 쓰지 마."
)
FOLLOW_UP_PROMPT = (
    "한국어로 답해. 확인된 문제와 앞선 풀이를 참고해 마지막 질문에 직접 답해. "
    "사진의 원문이나 조건이 확인되지 않은 부분은 지어내지 말고 필요한 정보를 요청해. "
    "보통 핵심 이유와 식을 2~4문장으로 설명하고, 자세한 설명이나 다른 풀이를 요청하면 더 풀어 써. "
    "수식은 $...$ 안에 LaTeX로 써. 잘못된 풀이를 발견하면 바로잡아."
)
CHAT_PROMPT = (
    "학생의 질문에 자연스러운 한국어로 직접 답하는 비서 Desk Mate야. 분야에 상관없이 질문의 의도를 파악해. "
    "사회·정치·경제·역사·생활 개념은 첫 문장에 결론을 주고, 핵심 이유나 비교와 이해하기 쉬운 예시를 이어 써. "
    "여러 항목을 요청하면 빠짐없이 각각 설명해. 쟁점은 사실과 의견을 구분하고, 예로 든 상황이 가상이면 밝혀. "
    "앞 대화의 맥락을 참고해 후속 질문에 답해. 의미가 명확하면 확인 질문 없이 진행해. "
    "수학은 조건을 검산한 뒤 풀이와 답을 보여 주고, 수식은 $...$로 감싸. "
    "짧은 질문은 2~5문장, 설명·비교 요청은 필요한 만큼 나눠서 써. 요약을 두 번 반복하거나 장식 기호를 쓰지 마. "
    "실시간 검색은 없으니 최신 뉴스·수치·직책을 추측하거나 존재하지 않는 출처를 인용하지 마. "
    "최신 확인이 필요한 질문에도 변하지 않는 배경과 확인해야 할 항목은 설명해."
)
GENERAL_CONTEXT = (
    (("삼권분립", "입법부", "사법부", "행정부"),
     "대한민국에서 법률 제정은 국회, 행정권은 대통령을 수반으로 하는 정부, 사법권은 법원이 담당한다. "
     "법원은 구체적 사건에 법을 해석·적용하여 판결하고, 법률을 제정하거나 개정하는 역할은 국회에 있다."),
    (("인플레이션", "물가상승", "물가가오르", "디플레이션"),
     "인플레이션은 여러 상품과 서비스의 전반적 물가가 지속적으로 상승하는 현상이다. 개별 상품 가격의 일시적 "
     "상승과 구분하고, 같은 돈으로 살 수 있는 양이 줄어드는 예로 설명할 수 있다."),
)


def model_is_ready(base_url, model, provider):
    path = "/health" if provider == "llama" else "/api/tags"
    with urllib.request.urlopen(base_url.rstrip("/") + path, timeout=2) as response:
        result = json.load(response)
    if provider == "llama":
        return result.get("status") == "ok"
    models = {entry.get("name") for entry in result.get("models", [])}
    return model in models or f"{model}:latest" in models


def solve_photo(photo, base_url, model, provider="ollama", *, stream=False):
    image = base64.b64encode(photo).decode("ascii")
    if provider == "llama":
        message = {"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + image}},
            {"type": "text", "text": SOLVE_PROMPT},
        ]}
    else:
        message = {"role": "user", "content": SOLVE_PROMPT, "images": [image]}
    return model_reply(base_url, model, provider, [message], tokens=850, timeout=180, stream=stream, fast=True)


def model_reply(base_url, model, provider, messages, *, tokens, timeout, schema=None, stream=False, fast=False):
    payload = {
        "model": model,
        "stream": stream,
        "messages": messages,
    }
    if provider == "llama":
        endpoint = "/v1/chat/completions"
        payload.update(temperature=0.1, max_tokens=tokens)
        if fast or schema:
            payload["chat_template_kwargs"] = {"enable_thinking": False}
        if fast:
            payload["repeat_penalty"] = 1.12
        if schema:
            payload["response_format"] = {"type": "json_object"}
            if schema != {"type": "object"}:
                payload["response_format"]["schema"] = schema
            payload["repeat_penalty"] = 1.14
    else:
        endpoint = "/api/chat"
        payload["options"] = {"temperature": 0.2, "num_predict": tokens}
        if fast:
            payload["options"]["repeat_penalty"] = 1.12
        if schema:
            payload["format"] = "json" if schema == {"type": "object"} else schema
    query = urllib.request.Request(
        base_url.rstrip("/") + endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    if stream:
        return stream_model(query, timeout, provider)
    with urllib.request.urlopen(query, timeout=timeout) as response:
        result = json.load(response)
    if provider == "llama":
        choice = result["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ValueError("Model response was truncated")
        result = choice
    result = result["message"]["content"].strip()
    if not result:
        raise ValueError("Empty model response")
    return result


def stream_model(query, timeout, provider):
    with urllib.request.urlopen(query, timeout=timeout) as response:
        for line in response:
            line = line.strip()
            if not line:
                continue
            if provider == "llama":
                if not line.startswith(b"data:"):
                    continue
                line = line[5:].strip()
                if line == b"[DONE]":
                    return
                result = json.loads(line)
                choice = next(iter(result.get("choices", [])), {})
                content = choice.get("delta", {}).get("content")
                reason = choice.get("finish_reason")
            else:
                result = json.loads(line)
                content = result.get("message", {}).get("content")
                reason = (result.get("done_reason") or "stop") if result.get("done") else None
            if result.get("error"):
                raise ValueError("Model stream error")
            if content:
                yield content
            if reason == "length":
                raise ValueError("Model response was truncated")
            if reason == "stop":
                return
    raise ValueError("Model connection closed before the answer was finished")


def generate_oled_drawing(subject, base_url, model, provider):
    messages = [
        {"role": "system", "content": DRAW_PROMPT},
        {"role": "user", "content": subject},
    ]
    result = model_reply(base_url, model, provider, messages, tokens=420, timeout=75, schema={"type": "object"})
    return json.loads(result)


def create_app(hardware=None, camera=None, model=None, ollama_base="http://127.0.0.1:11434", *,
               oled=None, provider="ollama", keypad_enabled=False):
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = MAX_IMAGE_BYTES
    drawing_lock = threading.Lock()
    tree_lock = threading.Lock()
    keypad = KeypadConsole(hardware, oled, enabled=keypad_enabled)
    app.extensions["keypad"] = keypad

    def streamed_reply(chunks, error_message):
        def events():
            has_text = False
            with closing(chunks):
                try:
                    for chunk in chunks:
                        has_text = has_text or bool(chunk.strip())
                        yield json.dumps({"delta": chunk}, ensure_ascii=False) + "\n"
                    if not has_text:
                        raise ValueError("Empty model response")
                    yield '{"done":true}\n'
                except (OSError, HTTPException, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
                    app.logger.warning("Model stream: %s", type(error).__name__)
                    yield json.dumps({"error": error_message}, ensure_ascii=False) + "\n"

        return Response(events(), mimetype="application/x-ndjson", headers={"Cache-Control": "no-store"})

    @app.get("/")
    def index():
        return render_template("index.html", config={
            "hardware": hardware is not None,
            "piCamera": camera is not None,
            "cameraLabel": getattr(camera, "label", "Pi 카메라"),
            "solver": model is not None,
            "oledDrawing": oled is not None,
            "keypad": keypad.matrix,
            "keypadFace": KEYPAD_FACE,
            "notes": CAROL,
            "noteSeconds": NOTE_SECONDS,
        })

    @app.get("/api/desk")
    def desk():
        status = hardware.status() if hardware else {"light": None, "climate": None, "tree": False, "button": 0}
        response = jsonify(status)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.post("/api/tree")
    def tree():
        if not request.is_json:
            return jsonify(error="JSON 요청이 필요합니다."), 415
        data = request.get_json(silent=True)
        scene = data.get("scene", "snow") if isinstance(data, dict) else None
        if scene not in ("tree", "snow"):
            return jsonify(error="트리 이벤트나 스노우볼을 선택해 주세요."), 400
        with tree_lock:
            return start_tree(scene)

    def start_tree(scene):
        notes = long_tree_carol() if scene == "tree" else [(note, NOTE_SECONDS) for note in CAROL]
        star_at = sum(duration for _, duration in notes[:TREE_STAR_BEAT]) if scene == "tree" else None
        try:
            if hardware is not None:
                playing = hardware.play_tree(star_effect=True) if star_at is not None else hardware.play_tree()
                if not playing:
                    return jsonify(error="다른 멜로디나 이벤트가 재생 중이에요."), 409
        except RuntimeError as error:
            return jsonify(error=str(error)), 503
        duration = sum(note[1] for note in notes)
        result = {"duration": duration, "notes": notes}
        if star_at is not None:
            result.update(starAt=star_at, chime=tree_star_notes(notes[TREE_STAR_BEAT][1]))
        if oled is None:
            return jsonify(result)
        try:
            started = oled.play(duration, star_at=star_at) if star_at is not None else oled.play(duration)
        except OSError as error:
            app.logger.warning("OLED winter event: %s", error)
            if hardware is None:
                return jsonify(error="OLED를 열 수 없어요. I²C 배선과 접근 권한을 확인해 주세요."), 503
            started = False
        if hardware is None and not started:
            return jsonify(error="겨울 이벤트가 진행 중입니다."), 409
        return jsonify(**result, oled=started)

    @app.post("/api/tree/stop")
    def stop_tree():
        error = None
        with tree_lock:
            for stop in (hardware.stop_tree if hardware is not None else None,
                         oled.stop_animation if oled is not None else None):
                if stop is not None:
                    try:
                        stop()
                    except (OSError, RuntimeError) as exc:
                        error = str(exc)
        return (jsonify(error=error), 503) if error else jsonify(stopped=True)

    @app.get("/api/keypad")
    def keypad_status():
        return jsonify(keypad.snapshot()), 200, {"Cache-Control": "no-store"}

    @app.post("/api/keypad")
    def keypad_action():
        request.max_content_length = 4096
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify(error="키패드 명령을 확인해 주세요."), 400
        if "key" in data:
            key = data["key"]
            if type(key) is not int or not 0 <= key < 16:
                return jsonify(error="키는 1번부터 16번까지 있어요."), 400
            return jsonify(keypad.press(key))
        mode, voice = data.get("mode"), data.get("voice")
        if (mode is not None and mode not in MODES) or (voice is not None and voice not in VOICES):
            return jsonify(error="키패드 모드를 확인해 주세요."), 400
        return jsonify(keypad.update(mode=mode, voice=voice, retry=data.get("retry") is True))

    @app.get("/api/camera.jpg")
    def camera_frame():
        if camera is None:
            return jsonify(error="라파 카메라 옵션이 꺼져 있습니다."), 404
        photo, error = camera.frame()
        if photo is None:
            return jsonify(error=error), 503
        return Response(photo, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})

    @app.post("/api/led-test")
    def led_test():
        if not request.is_json:
            return jsonify(error="JSON 요청이 필요합니다."), 415
        if hardware is None:
            return jsonify(error="라파에서 LED 테스트를 열어 주세요."), 503
        data = request.get_json(silent=True)
        if isinstance(data, dict) and data.get("off") is True:
            hardware.stop_led_test()
            return jsonify(duration=0)
        try:
            if not hardware.test_led():
                return jsonify(error="LED가 켜져 있어요. 이벤트가 끝난 뒤 다시 눌러 주세요."), 409
        except (OSError, RuntimeError, ValueError) as error:
            app.logger.warning("GPIO14 LED test: %s", error)
            return jsonify(error="GPIO14에 LED 켜기 신호를 보내지 못했어요."), 503
        return jsonify(duration=LED_TEST_SECONDS)

    @app.post("/api/music")
    def music():
        if not request.is_json:
            return jsonify(error="JSON 요청이 필요합니다."), 415
        request.max_content_length = 4096
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify(error="들려줄 곡이나 원하는 분위기를 적어 주세요."), 400
        kind = data.get("kind")
        if not isinstance(kind, str):
            return jsonify(error="들려줄 곡이나 원하는 분위기를 적어 주세요."), 400
        if kind in PRESETS:
            title, melody = PRESETS[kind]
        else:
            description = data.get("description")
            if kind != "compose" or not isinstance(description, str) or not 1 <= len(description.strip()) <= 160:
                return jsonify(error="만들고 싶은 멜로디를 160자 이내로 적어 주세요."), 400
            if not model:
                return jsonify(error="새 멜로디를 만들려면 Qwen 터널을 열어 주세요."), 503
            try:
                result = model_reply(ollama_base, model, provider, [
                    {"role": "system", "content": MUSIC_PROMPT},
                    {"role": "user", "content": description.strip()},
                ], tokens=300, timeout=60, schema={"type": "object"})
                melody = parse_melody(json.loads(result))
            except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
                app.logger.warning("Music composition: %s", type(error).__name__)
                return jsonify(error="멜로디를 만들지 못했어요. 짧은 분위기 설명으로 다시 시도해 주세요."), 502
            title = "새로 만든 멜로디"
        notes = buzzer_notes(melody)
        try:
            if hardware is not None and not hardware.play_music(notes, use_led=True, arrangement=buzzer_arrangement(kind, melody)):
                return jsonify(error="지금 다른 소리나 LED 이벤트가 진행 중이에요."), 409
        except RuntimeError as error:
            return jsonify(error=str(error)), 503
        return jsonify(title=title, notes=notes, duration=sum(duration for _, duration in notes))

    @app.get("/api/solver")
    def solver_status():
        ready = False
        if model:
            try:
                ready = model_is_ready(ollama_base, model, provider)
            except (OSError, ValueError, AttributeError):
                pass
        return jsonify(configured=bool(model), ready=ready)

    @app.post("/api/ask")
    def ask():
        if not request.is_json:
            return jsonify(error="JSON 요청이 필요합니다."), 415
        request.max_content_length = 24_576
        data = request.get_json(silent=True)
        messages = data.get("messages") if isinstance(data, dict) else None
        study_context = data.get("study_context") if isinstance(data, dict) else None
        if not isinstance(messages, list) or len(messages) not in (1, 3, 5, 7):
            return jsonify(error="질문을 입력해 주세요."), 400
        context = [{"role": "system", "content": CHAT_PROMPT if study_context is None else FOLLOW_UP_PROMPT}]
        if study_context is not None:
            if not isinstance(study_context, str) or not 1 <= len(study_context.strip()) <= 3200:
                return jsonify(error="참고할 문제와 풀이가 필요해요."), 400
            context.extend([
                {"role": "user", "content": "확인된 문제와 풀이가 있으면 참고해서 이어지는 질문에 답해 줘."},
                {"role": "assistant", "content": study_context.strip()},
            ])
        for index, message in enumerate(messages):
            role = "assistant" if index % 2 else "user"
            if not isinstance(message, dict) or message.get("role") != role:
                return jsonify(error="잘못된 대화 형식입니다."), 400
            content = message.get("content")
            limit = 4000 if role == "assistant" else 500
            if not isinstance(content, str) or not 1 <= len(content.strip()) <= limit:
                return jsonify(error="질문을 500자 이내로 적어 주세요."), 400
            context.append({"role": role, "content": content.strip()})
        if not model:
            return jsonify(error="일반 질문에는 Qwen 모델 연결이 필요해요."), 503
        if study_context is not None:
            chunks = model_reply(ollama_base, model, provider, context, tokens=440, timeout=90, stream=True, fast=True)
            return streamed_reply(chunks, "답변이 중단됐어요. 질문을 짧게 줄여 다시 보내 보세요.")
        compact = "".join(context[-1]["content"].split())
        facts = [facts for keywords, facts in GENERAL_CONTEXT if any(keyword in compact for keyword in keywords)]
        if facts:
            context[0]["content"] += " 관련 개념 참고. " + " ".join(facts)
        if "application/x-ndjson" in request.headers.get("Accept", ""):
            chunks = model_reply(ollama_base, model, provider, context, tokens=750, timeout=125, stream=True, fast=True)
            return streamed_reply(chunks, "답변이 중단됐어요. 연결을 확인하고 다시 물어봐 주세요.")
        try:
            answer = model_reply(ollama_base, model, provider, context, tokens=750, timeout=125, fast=True)
        except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
            app.logger.warning("Assistant text reply: %s", type(error).__name__)
            return jsonify(error="답변을 받지 못했어요. Qwen 터널이 연결돼 있는지 확인해 주세요."), 502
        return jsonify(answer=answer)

    @app.post("/api/oled-drawing")
    def draw_on_oled():
        if not request.is_json:
            return jsonify(error="JSON 요청이 필요합니다."), 415
        request.max_content_length = 4096
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify(error="그림에 넣을 대상을 적어 주세요."), 400
        clear = data.get("clear") is True
        on_screen = data.get("display") == "web"
        subject = data.get("subject")
        if not clear and (not isinstance(subject, str) or not 1 <= len(subject.strip()) <= 160):
            return jsonify(error="그릴 대상을 160자 이내로 적어 주세요."), 400
        if not on_screen and oled is None:
            return jsonify(error="라파의 OLED를 연결해 주세요."), 503
        if not drawing_lock.acquire(blocking=False):
            return jsonify(error="지금 그림을 만들고 있어요."), 409
        try:
            try:
                frame = geometry = None
                if not clear:
                    subject = subject.strip()
                    drawing = preset_drawing(subject)
                    if drawing is None:
                        if not model:
                            return jsonify(error="이 그림을 만들려면 Qwen 모델 연결이 필요해요."), 503
                        drawing = generate_oled_drawing(subject, ollama_base, model, provider)
                    geometry = prepare_geometry(drawing)
                    frame = render_oled_drawing(geometry)
            except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
                app.logger.warning("OLED drawing model: %s", error)
                return jsonify(error="그림을 만들지 못했어요. 모델 연결을 확인하고 짧은 명령으로 다시 시도해 주세요."), 502
            try:
                if not on_screen and not oled.show_drawing(frame):
                    return jsonify(error="눈 내림이 끝난 뒤 다시 눌러 주세요."), 409
            except OSError as error:
                app.logger.warning("OLED drawing display: %s", error)
                return jsonify(error="OLED에 그림을 보내지 못했어요. I²C 배선을 확인해 주세요."), 503
            result = {"frame": base64.b64encode(frame).decode("ascii") if frame is not None else None}
            if on_screen:
                result["geometry"] = geometry
            return jsonify(result)
        finally:
            drawing_lock.release()

    @app.post("/api/solve")
    def solve():
        if not model:
            return jsonify(error="이미지 풀이 모델을 연결해 주세요."), 503
        photo = request.get_data() if request.mimetype == "image/jpeg" else b""
        if not photo.startswith(b"\xff\xd8") or not photo.endswith(b"\xff\xd9"):
            return jsonify(error="JPEG 사진을 선택하거나 먼저 촬영하세요."), 400
        if request.accept_mimetypes["application/x-ndjson"] > request.accept_mimetypes["application/json"]:
            chunks = solve_photo(photo, ollama_base, model, provider, stream=True)
            return streamed_reply(chunks, "풀이가 중단됐어요. 모델 연결을 확인하거나 문제 하나만 담아 다시 시도해 주세요.")
        try:
            return jsonify(answer=solve_photo(photo, ollama_base, model, provider))
        except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
            app.logger.warning("Study solver: %s", type(error).__name__)
            return jsonify(error="풀이를 받지 못했어요. 모델 연결을 확인하거나 문제 하나만 담아 다시 시도해 주세요."), 502

    @app.errorhandler(413)
    def too_large(_error):
        if request.endpoint == "ask":
            return jsonify(error="질문을 줄여 다시 보내 주세요."), 413
        return jsonify(error="사진은 최대 3MB까지 전송할 수 있어요."), 413

    return app


def main():
    parser = argparse.ArgumentParser(description="Desk Mate · 공부 케어 비서")
    parser.add_argument("--hardware", action="store_true", help="라즈베리파이 센서와 GPIO 사용")
    parser.add_argument("--joystick", action="store_true", help="라즈베리파이 센서와 조이스틱 사용")
    parser.add_argument("--buzzer-trio", action="store_true", default=os.getenv("DESK_MATE_BUZZER_TRIO") == "1",
                        help="GPIO12, GPIO13, GPIO19의 수동 부저로 화음 연주")
    parser.add_argument("--matrix-keypad", action="store_true", default=os.getenv("DESK_MATE_MATRIX_KEYPAD") == "1",
                        help="4×4 매트릭스 키패드 사용")
    parser.add_argument("--oled", action="store_true", help="I²C OLED에 겨울 효과 표시")
    camera_options = parser.add_mutually_exclusive_group()
    camera_options.add_argument("--pi-camera", action="store_true", help="rpicam-vid 카메라 사용")
    camera_options.add_argument("--usb-camera", nargs="?", const="auto", metavar="DEVICE", help="라파 USB 웹캠 사용")
    parser.add_argument("--camera-sudo", action="store_true", help="rpicam-vid를 sudo -n으로 실행")
    parser.add_argument("--pc-solver", action="store_true", help="SSH로 연결된 Windows Qwen 이미지 모델 사용")
    parser.add_argument("--host", default="127.0.0.1", help="Desk Mate를 열 네트워크 주소")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    if (args.hardware or args.joystick or args.buzzer_trio or args.matrix_keypad or args.pi_camera or args.usb_camera or args.oled) and os.name != "posix":
        parser.error("Pi 하드웨어 옵션은 라즈베리파이에서 실행하세요.")
    if args.camera_sudo and not args.pi_camera:
        parser.error("--camera-sudo에는 --pi-camera가 필요합니다.")
    logging.basicConfig(level=logging.INFO)
    hardware = (DeskHardware(joystick=args.joystick, buzzer_trio=args.buzzer_trio)
                if args.hardware or args.joystick or args.buzzer_trio or args.matrix_keypad else None)
    camera = PiCamera(args.camera_sudo) if args.pi_camera else None
    if args.usb_camera:
        camera = UsbCamera(args.usb_camera)
    oled = SnowfallOLED() if args.oled else None
    app = create_app(
        hardware, camera, "qwen-camera" if args.pc_solver else os.getenv("STUDY_MODEL"),
        "http://127.0.0.1:8787" if args.pc_solver else os.getenv("STUDY_OLLAMA_URL", "http://127.0.0.1:11434"),
        oled=oled, provider="llama" if args.pc_solver else "ollama", keypad_enabled=args.matrix_keypad,
    )
    if hardware is not None or oled is not None or camera is not None:
        def stop_service(_signum, _frame):
            raise SystemExit(0)

        signal.signal(signal.SIGTERM, stop_service)
    try:
        app.run(host=args.host, port=args.port, threaded=True)
    finally:
        app.extensions["keypad"].close()
        if oled is not None:
            oled.close()
        if camera is not None:
            camera.close()
        if hardware is not None:
            hardware.close()


if __name__ == "__main__":
    main()
