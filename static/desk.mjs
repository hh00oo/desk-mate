import { clockText, deskMood, lightMode, lightPercent, treeCommand } from "./logic.mjs?v=evergreen";
import { drawCharacter } from "./character.mjs";
import { createCharacterStage } from "./character-stage.mjs?v=studio";
import { createQuestionScanner, questionCrop } from "./question-auto.mjs?v=single-column";
import { currentTimeAnswer, ledCommand, localAnswer, musicCommand, oledCommand } from "./assistant-answers.mjs?v=studio";
import { showMath } from "./math.mjs";
import { createKeypad } from "./keypad.mjs?v=studio";
import { paintDrawing } from "./drawing.mjs";

const element = (id) => document.getElementById(id);
const config = JSON.parse(element("config").textContent);
const moodLabels = {
    idle: "대기 중",
    morning: "아침 모드",
    focus: "집중 모드",
    sleep: "저녁 모드",
    warm: "조금 더워요",
    cool: "조금 추워요",
    dry: "조금 건조해요",
    humid: "습도가 높아요",
    question: "문제 모드",
    tree: "트리 이벤트",
    "tree-mode": "트리 모드",
};

const video = element("webcam");
const piCanvas = element("pi-view");
const question = element("question");
const questionContent = element("question-content");
const viewfinder = piCanvas.parentElement;
const controls = element("controls");
const keypadUi = createKeypad(config, () => element("pet-choice").value,
    () => !question.open && !controls.open && !element("web-drawing").open);
const art = element("art");
const characterStage = createCharacterStage(element("character-stage"));
const questionStage = createCharacterStage(element("question-stage"), element("question-avatar"));
const stagePets = new Set(["robot", "astronaut", "sprout"]);
const state = {
    startedAt: null, elapsed: 0, lighting: "neutral", greetingUntil: 0,
    raw: null, climate: null, lastClimate: null, treeUntil: 0, treeRequest: false,
    treeMode: false, treeView: "tree", treeStarAt: 0, remoteTree: false,
    button: null, joystick: null, photo: null, photoUrl: null, solving: false, solverReady: false,
};
const camera = {
    active: false, source: null, stream: null, frameAt: -Infinity, latestPhoto: null,
    next: null, generation: 0, request: null, status: "꺼짐",
};
const autoCapture = element("auto-capture");
const autoStatus = element("auto-status");
const autoGuide = element("auto-guide");
const scanner = createQuestionScanner(message => {
    if (autoStatus.textContent !== message) autoStatus.textContent = message;
}, photo => {
    if (question.open && camera.active && !state.solving) {
        choosePhoto(photo);
        if (state.solverReady) solveCurrentPhoto();
    }
});
let drawingRequest = false;
let musicRequest = false;
const conversation = [];
let study = { controller: new AbortController(), answer: "", complete: false, turns: [], asking: false };
let asking = false;
let replyVersion = 0;
let audio;
let treeAudio = [];
let lastArt;
let replayRequested = false;
let solverGeneration = 0;
const petChoice = element("pet-choice");
try {
    const saved = localStorage.getItem("desk-mate-pet");
    if ([...petChoice.options].some(option => option.value === saved)) petChoice.value = saved;
    state.treeMode = localStorage.getItem("desk-mate-tree-mode") === "1";
} catch {}
function replayBuild() {
    state.greetingUntil = 0;
    lastArt = undefined;
    replayRequested = true;
    controls.close();
    update();
}
element("replay-build").addEventListener("click", replayBuild);
petChoice.addEventListener("change", () => {
    try { localStorage.setItem("desk-mate-pet", petChoice.value); } catch {}
    replayBuild();
});

function currentLight() {
    if (!config.hardware) return Number(element("demo-light").value);
    return lightPercent(state.raw, element("light-dark").valueAsNumber, element("light-bright").valueAsNumber);
}

function renderCharacter(mood, greeting, now) {
    const scene = greeting ? "greeting" : mood;
    const snowGlobe = mood === "tree" && state.treeView === "snow";
    const evergreen = mood === "tree-mode" || (mood === "tree" && !snowGlobe);
    const lighting = evergreen || snowGlobe || mood === "question" ? "neutral" : state.lighting;
    const character = element("character");
    if (character.dataset.lighting !== lighting) character.dataset.lighting = lighting;
    const lit = String(mood === "tree-mode" || now >= state.treeStarAt);
    if (evergreen && character.dataset.treeLit !== lit) character.dataset.treeLit = lit;
    const artKey = `${scene}:${snowGlobe}:${lighting}`;
    if (artKey === lastArt || document.hidden) return;

    const ambientScene = !greeting && !evergreen && !snowGlobe && mood !== "question";
    if (lastArt !== undefined && ambientScene && art.firstElementChild?.getAnimations().some(
        animation => animation.playState === "running"
    )) return;

    const choice = petChoice.selectedOptions[0];
    const usingStage = snowGlobe || evergreen || stagePets.has(petChoice.value);
    character.dataset.mood = mood;
    character.dataset.scene = evergreen ? "evergreen" : scene;
    character.dataset.pet = petChoice.value;
    character.setAttribute("aria-label", evergreen ? "크리스마스 트리" : snowGlobe ? "스노우볼" : choice.textContent);
    character.classList.toggle("has-stage", usingStage);
    const touch = element("character-touch");
    touch.title = evergreen ? "트리 이벤트 재생" : "드래그해서 회전 · 클릭해서 인사";
    touch.setAttribute("aria-label", evergreen ? "트리 이벤트 재생" : "캐릭터에게 인사하기");
    element("mood").textContent = moodLabels[mood];
    element("message").textContent = greeting ? "안녕! 오늘도 같이 공부해요." : "";
    art.hidden = usingStage;
    if (usingStage) {
        characterStage.show(evergreen ? "evergreen" : scene, petChoice.value,
            evergreen || lastArt === undefined || mood === "tree", replayRequested, lighting,
            evergreen && mood === "tree" ? state.treeStarAt : 0);
    } else {
        characterStage.hide();
        drawCharacter(art, scene, petChoice.value, lastArt === undefined);
    }
    lastArt = artKey;
    replayRequested = false;
}

function update() {
    const now = performance.now();
    const counting = state.startedAt !== null;
    element("timer").textContent = clockText(state.elapsed + (counting ? now - state.startedAt : 0));
    element("start").textContent = counting ? "일시정지" : state.elapsed ? "계속 공부" : "공부 시작";

    const light = currentLight();
    state.lighting = lightMode(light, state.lighting);
    const temp = config.hardware ? state.climate?.temp ?? null : Number(element("demo-temp").value);
    const humidity = config.hardware ? state.climate?.humidity ?? null : Number(element("demo-humidity").value);
    const last = config.hardware && !state.climate ? state.lastClimate : null;
    const lastHint = last ? `마지막 측정 · ${last.age}초 전` : "센서 수신 대기";
    const tree = now < state.treeUntil;
    element("light-value").textContent = light === null ? "—" : light + "%";
    const shownTemp = temp ?? last?.temp;
    const shownHumidity = humidity ?? last?.humidity;
    element("temp-value").textContent = shownTemp === undefined ? "—" : shownTemp.toFixed(1) + " °C";
    element("humidity-value").textContent = shownHumidity === undefined ? "—" : shownHumidity.toFixed(0) + "%";
    element("light-hint").textContent = light === null ? "센서 연결과 보정값 확인" :
        (state.lighting === "evening" ? "저녁 모드" : "아침 모드") + (state.raw === null ? "" : " · ADC " + state.raw);
    element("temp-hint").textContent = temp === null ? lastHint : temp > 26 ? "더움" : temp < 20 ? "서늘함" : "쾌적 범위";
    element("humidity-hint").textContent = humidity === null ? lastHint :
        humidity > 60 ? "습함" : humidity < 40 ? "건조함" : "쾌적 범위";
    const mood = state.treeMode && !tree && !question.open ? "tree-mode" :
        deskMood({ tree, question: question.open, lighting: state.lighting, temp, humidity, counting });
    const greeting = !tree && !state.treeMode && !question.open && now < state.greetingUntil;
    renderCharacter(mood, greeting, now);
    if (element("camera-status").textContent !== camera.status) element("camera-status").textContent = camera.status;
    const liveFrame = camera.source === "pi" ? now - camera.frameAt < 1500 : video.readyState >= 2;
    element("snap").disabled = !question.open || !camera.active || !liveFrame || state.solving;
    element("tree").disabled = element("snow-globe").disabled = tree || state.treeRequest;
    element("tree-stop").hidden = !tree && !state.remoteTree;
    element("tree-mode-exit").hidden = !state.treeMode;
    if (camera.active && camera.source === "webcam" && liveFrame && !state.solving) scanner.consider(video, now);
}

function toggleStudy() {
    const now = performance.now();
    if (state.startedAt === null) {
        state.startedAt = now;
    } else {
        state.elapsed += now - state.startedAt;
        state.startedAt = null;
    }
    update();
}

function openQuestion() {
    if (!question.open) {
        if (controls.open) controls.close();
        const pet = petChoice.value;
        const questionArt = element("question-art");
        questionArt.hidden = stagePets.has(pet);
        if (questionArt.hidden) questionStage.show("question", pet, false, false);
        else drawCharacter(questionArt, "question", pet);
        question.showModal();
        if (config.solver) element("model-status").textContent = "풀이 모델 확인 중";
        checkSolver(++solverGeneration);
        if (!state.photo && config.piCamera && element("camera-source").value === "pi") startCamera();
    }
    update();
}

async function checkSolver(generation) {
    if (!config.solver || !question.open || generation !== solverGeneration) return;
    let ready = false;
    try {
        const response = await fetch("/api/solver", { cache: "no-store", signal: AbortSignal.timeout(3000) });
        ready = response.ok && (await response.json()).ready === true;
    } catch {}
    if (!question.open || generation !== solverGeneration) return;
    state.solverReady = ready;
    const status = ready ? "이미지 풀이 가능" : "풀이 모델이 응답할 때까지 기다리는 중";
    const modelStatus = element("model-status");
    if (modelStatus.textContent !== status) modelStatus.textContent = status;
    element("solve").disabled = !ready || !state.photo || state.solving;
    setTimeout(() => checkSolver(generation), 4000);
}

function stopCamera(status = "꺼짐") {
    scanner.stop();
    autoStatus.textContent = "";
    autoGuide.hidden = true;
    camera.generation++;
    camera.active = false;
    camera.request?.abort();
    clearTimeout(camera.next);
    camera.stream?.getTracks().forEach((track) => track.stop());
    camera.stream = null;
    video.srcObject = null;
    camera.frameAt = -Infinity;
    camera.latestPhoto = null;
    camera.status = status;
    video.hidden = piCanvas.hidden = true;
    viewfinder.style.removeProperty("--camera-ratio");
    viewfinder.style.removeProperty("--camera-media-width");
    element("camera-empty").hidden = false;
    element("camera-toggle").textContent = "카메라 켜기";
    element("camera-source").disabled = false;
    update();
}

function resizeViewfinder(width, height) {
    const selected = questionCrop(width, height);
    viewfinder.style.setProperty("--camera-ratio", selected.width / selected.height);
    viewfinder.style.setProperty("--camera-media-width", `${100 * width / selected.width}%`);
}

async function readCamera(generation) {
    if (generation !== camera.generation) return;
    try {
        const signal = AbortSignal.any([camera.request.signal, AbortSignal.timeout(2500)]);
        const response = await fetch("/api/camera.jpg", { signal, cache: "no-store" });
        if (!response.ok) {
            const { error } = await response.json();
            if (generation === camera.generation) camera.status = error;
            return;
        }
        const photo = await response.blob();
        const bitmap = await createImageBitmap(photo);
        try {
            if (generation !== camera.generation) return;
            const previewHeight = Math.round(piCanvas.width * bitmap.height / bitmap.width);
            resizeViewfinder(bitmap.width, bitmap.height);
            if (piCanvas.height !== previewHeight) piCanvas.height = previewHeight;
            piCanvas.getContext("2d").drawImage(bitmap, 0, 0, piCanvas.width, piCanvas.height);
            piCanvas.hidden = false;
            element("camera-empty").hidden = true;
            camera.latestPhoto = photo;
            camera.frameAt = performance.now();
            camera.status = `${config.cameraLabel || "Pi 카메라"} 연결됨`;
            if (!state.solving) scanner.consider(bitmap, camera.frameAt);
        } finally {
            bitmap.close();
        }
    } catch (error) {
        if (generation === camera.generation) camera.status = "카메라 영상 수신 오류";
    } finally {
        if (generation === camera.generation) camera.next = setTimeout(() => readCamera(generation), 250);
    }
}

async function startCamera() {
    if (!question.open) return;
    const source = element("camera-source").value;
    if (source === "webcam" && !window.isSecureContext) {
        stopCamera("이 기기의 웹캠은 HTTPS 또는 로컬 주소에서 사용할 수 있어요.");
        update();
        return;
    }
    const generation = ++camera.generation;
    camera.source = source;
    camera.active = true;
    camera.request = new AbortController();
    camera.status = "준비 중";
    element("camera-toggle").textContent = "카메라 끄기";
    element("camera-source").disabled = true;
    setAutoCapture();
    update();
    try {
        if (camera.source === "webcam") {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false,
            });
            if (generation !== camera.generation) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            camera.stream = stream;
            video.srcObject = stream;
            await video.play();
            if (generation !== camera.generation) return;
            resizeViewfinder(video.videoWidth, video.videoHeight);
            video.hidden = false;
            element("camera-empty").hidden = true;
            camera.status = "웹캠 연결됨";
        } else {
            readCamera(generation);
        }
    } catch (error) {
        if (generation === camera.generation) stopCamera("웹캠 권한 또는 연결을 확인하세요");
    }
}

function setAutoCapture() {
    const enabled = camera.active && autoCapture.checked;
    autoGuide.hidden = !enabled;
    if (enabled) scanner.start();
    else {
        scanner.stop();
        autoStatus.textContent = "";
    }
}

function jpegFrom(source, width, height, { maxPixels = Infinity, crop = false } = {}) {
    const selected = crop ? questionCrop(width, height) : { x: 0, width, height };
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1920 / Math.max(selected.width, selected.height),
        Math.sqrt(maxPixels / (selected.width * selected.height)));
    canvas.width = Math.max(1, Math.round(selected.width * scale));
    canvas.height = Math.max(1, Math.round(selected.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, selected.x, 0, selected.width, selected.height, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.93));
}

async function photoForModel(photo) {
    const image = await createImageBitmap(photo);
    try {
        const pixelBudget = 1_150_000;
        if (image.width * image.height <= pixelBudget && photo.size <= 2_500_000) return photo;
        return await jpegFrom(image, image.width, image.height, { maxPixels: pixelBudget }) || photo;
    } finally {
        image.close();
    }
}

function choosePhoto(photo) {
    if (!photo) throw new Error("사진을 변환할 수 없어요.");
    scanner.stop();
    autoGuide.hidden = true;
    autoStatus.textContent = "";
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
    state.photo = photo;
    state.photoUrl = URL.createObjectURL(photo);
    element("question-photo").src = state.photoUrl;
    element("question-photo").hidden = false;
    element("question-retake").hidden = false;
    resetStudy();
    element("solve").disabled = !state.solverReady;
    element("solve-status").textContent = "함수, 조건, 보기가 모두 보이면 풀이 요청을 누르세요.";
    element("question-photo").scrollIntoView({ block: "nearest" });
}

async function drawPicture(subject, { clear = false, onScreen = false } = {}) {
    const status = element("assistant-status");
    if (drawingRequest) {
        status.textContent = "지금 그림을 만들고 있어요.";
        return;
    }
    if (!onScreen && !config.oledDrawing) {
        status.textContent = "라파의 OLED를 연결해 주세요.";
        return;
    }
    drawingRequest = true;
    status.textContent = clear ? "OLED 화면을 지우는 중이에요." : "그림을 그리고 있어요.";
    try {
        const response = await fetch("/api/oled-drawing", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(clear ? { clear: true } : { subject, display: onScreen ? "web" : "oled" }),
            signal: AbortSignal.timeout(85000),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (onScreen) {
            paintDrawing(element("web-drawing-canvas"), result.geometry, subject);
            element("web-drawing-title").textContent = subject;
            if (!element("web-drawing").open) element("web-drawing").showModal();
        }
        const confirmation = clear ? "OLED 화면을 지웠어요." : onScreen ? "" : "라파 OLED에 그림을 띄웠어요.";
        status.textContent = confirmation;
        setTimeout(() => { if (status.textContent === confirmation) status.textContent = ""; }, 2500);
    } catch (error) {
        status.textContent = error.message || "그림을 띄우지 못했어요.";
    } finally {
        drawingRequest = false;
    }
}

function paintAssistantReply(answer) {
    const text = answer.replace(/^\s*[-*_]{3,}\s*$/gmu, "").replace(/^#{1,4} +/gmu, "")
        .replace(/\*\*([^*\n]+)\*\*/gu, "$1").replace(/\n{3,}/gu, "\n\n").trim();
    showMath(element("assistant-reply-text"), text);
}

function showAssistantReply(answer) {
    paintAssistantReply(answer);
    const panel = element("assistant-reply");
    panel.hidden = false;
    panel.scrollTop = 0;
    return ++replyVersion;
}

async function askAssistant(question) {
    const quickAnswer = localAnswer(question, {
        climate: state.climate, lastClimate: state.lastClimate, light: currentLight(),
    });
    if (quickAnswer) {
        showAssistantReply(quickAnswer);
        return;
    }
    if (asking) {
        element("assistant-status").textContent = "이전 질문에 답하고 있어요.";
        return;
    }
    asking = true;
    const version = showAssistantReply("답을 생각하고 있어요…");
    const user = { role: "user", content: question };
    const visible = () => version === replyVersion && !element("assistant-reply").hidden;
    let partial = "";
    try {
        const response = await fetch("/api/ask", {
            method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
            body: JSON.stringify({ messages: [...conversation, user] }),
            signal: AbortSignal.timeout(155000),
        });
        const answer = await readStudyReply(response, text => {
            partial = text;
            if (visible()) paintAssistantReply(text);
        });
        conversation.push(user, { role: "assistant", content: answer.slice(0, 2200) });
        if (conversation.length > 6) conversation.splice(0, 2);
        if (visible()) paintAssistantReply(answer);
    } catch (error) {
        if (visible()) paintAssistantReply([partial.trim(), error.message || "답변을 받지 못했어요."].filter(Boolean).join("\n\n"));
    } finally {
        asking = false;
    }
}

function resetStudy() {
    study.controller.abort();
    study = { controller: new AbortController(), answer: "", complete: false, turns: [], asking: false };
    state.solving = false;
    element("example").disabled = element("photo-file").disabled = false;
    element("answer").replaceChildren();
    element("answer").hidden = true;
    element("study-turns").replaceChildren();
    element("study-follow-up").reset();
    element("study-send").disabled = false;
    element("study-chat-status").textContent = "";
}

function finishStudyAnswer(session, answer) {
    session.answer = answer;
    session.complete = true;
}

async function readStudyReply(response, onUpdate) {
    if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "요청에 응답하지 못했어요.");
    }
    if (!response.headers.get("Content-Type")?.includes("application/x-ndjson")) {
        throw new Error("Desk Mate를 새로고침한 뒤 다시 시도해 주세요.");
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let answer = "";
    let shownAt = -Infinity;
    let finished = false;
    try {
        while (!finished) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            const lines = buffer.split("\n");
            buffer = lines.pop();
            for (const line of lines) {
                if (!line.trim()) continue;
                const event = JSON.parse(line);
                if (event.delta) answer += event.delta;
                if (event.error) {
                    if (answer.trim()) onUpdate(answer);
                    throw new Error(event.error);
                }
                if (event.done) finished = true;
            }
            if (answer.trim() && (finished || performance.now() - shownAt >= 180)) {
                onUpdate(answer);
                shownAt = performance.now();
            }
        }
        if (!finished || !answer.trim()) {
            if (answer.trim()) onUpdate(answer);
            throw new Error("모델의 답변이 끝나기 전에 연결이 끊겼어요.");
        }
        return answer.trim();
    } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

async function askAboutProblem(event) {
    event.preventDefault();
    const session = study;
    const input = element("study-question");
    const content = input.value.trim();
    if (!content || session.asking || state.solving) return;
    const status = element("study-chat-status");
    const turns = element("study-turns");
    const prompt = document.createElement("p");
    const reply = document.createElement("div");
    prompt.className = "study-message study-user math-text";
    reply.className = "study-message math-text";
    reply.hidden = true;
    turns.append(prompt, reply);
    showMath(prompt, content);
    const time = currentTimeAnswer(content);
    input.value = "";
    if (time) {
        reply.hidden = false;
        reply.textContent = time;
        status.textContent = "";
        reply.scrollIntoView({ block: "nearest" });
        return;
    }
    status.textContent = "답변을 준비하고 있어요…";
    status.scrollIntoView({ block: "nearest" });
    session.asking = element("study-send").disabled = true;
    const user = { role: "user", content };
    const context = session.complete ? session.answer : session.answer
        ? `아래 풀이가 중간에 끊겼습니다. 빠진 원문과 조건은 확인이 필요합니다.\n${session.answer}`
        : "아직 사진에서 문제나 풀이를 확인하지 못했습니다. 사용자가 채팅에 적은 내용을 바탕으로 답하세요.";
    try {
        const response = await fetch("/api/ask", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ study_context: context.slice(0, 3200), messages: [...session.turns, user] }),
            signal: AbortSignal.any([session.controller.signal, AbortSignal.timeout(95_000)]),
        });
        const answer = await readStudyReply(response, (partial) => {
            if (study !== session) return;
            const atBottom = questionContent.scrollHeight - questionContent.scrollTop - questionContent.clientHeight < 90;
            reply.hidden = false;
            showMath(reply, partial);
            status.textContent = "답변을 작성하고 있어요…";
            if (atBottom) status.scrollIntoView({ block: "nearest" });
        });
        if (study !== session) return;
        session.turns.push(user, { role: "assistant", content: answer.slice(0, 1200) });
        if (session.turns.length > 4) session.turns.splice(0, 2);
        status.textContent = "답변 완료";
    } catch (error) {
        if (study !== session) return;
        if (reply.hidden) reply.remove();
        status.textContent = error.message || "답변을 받지 못했어요.";
        if (!input.value) input.value = content;
    } finally {
        if (study === session) session.asking = element("study-send").disabled = false;
    }
}

function browserAudio() {
    audio ??= new AudioContext();
    return audio;
}

function scheduleNotes(context, notes, start = context.currentTime + .03) {
    let at = start;
    const sources = [];
    for (const [note, duration] of notes) {
        if (!note) {
            at += duration;
            continue;
        }
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = note;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.13, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + duration * 0.8);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + duration * 0.83);
        sources.push(oscillator);
        at += duration;
    }
    return sources;
}

async function playMusic(kind, description) {
    const status = element("assistant-status");
    element("assistant-reply").hidden = true;
    if (musicRequest) {
        status.textContent = "이전 음악을 준비하고 있어요.";
        return;
    }
    musicRequest = true;
    status.textContent = kind === "compose" ? "새 멜로디를 만들고 있어요." : "멜로디를 준비하고 있어요.";
    try {
        let context = null;
        if (!config.hardware) {
            context = browserAudio();
            await context.resume();
        }
        const response = await fetch("/api/music", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind, description }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (context) scheduleNotes(context, result.notes);
        status.textContent = `${result.title} 멜로디를 재생해요.`;
    } catch (error) {
        status.textContent = error.message || "멜로디를 재생하지 못했어요.";
    } finally {
        musicRequest = false;
    }
}

function setTreeMode(on) {
    state.treeMode = on;
    element("tree-mode").setAttribute("aria-pressed", String(on));
    element("assistant-reply").hidden = true;
    element("assistant-status").textContent = "";
    try { localStorage.setItem("desk-mate-tree-mode", on ? "1" : "0"); } catch {}
    if (controls.open) controls.close();
    update();
}

async function playTree(scene) {
    if (performance.now() < state.treeUntil || state.treeRequest) return;
    state.treeRequest = true;
    element("assistant-reply").hidden = true;
    update();
    try {
        let context = null;
        if (!config.hardware && typeof AudioContext !== "undefined") {
            context = browserAudio();
            await context.resume();
        }
        const response = await fetch("/api/tree", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scene }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        const now = performance.now();
        state.treeView = scene;
        state.treeUntil = now + result.duration * 1000;
        state.treeStarAt = now + (result.starAt ?? 0) * 1000;
        if (context) {
            const start = context.currentTime + .03;
            treeAudio = scheduleNotes(context, result.notes ?? config.notes.map(note => [note, config.noteSeconds]), start);
            if (result.chime) treeAudio.push(...scheduleNotes(context, result.chime, start + result.starAt));
        }
        if (controls.open) controls.close();
        element("assistant-status").textContent = result.oled === false ? "OLED 화면을 열 수 없어요." : "";
    } catch (error) {
        element("assistant-status").textContent = error.message || "트리 이벤트를 시작할 수 없어요.";
    } finally {
        state.treeRequest = false;
        update();
    }
}

async function stopTree() {
    if (state.treeRequest) return;
    state.treeRequest = true;
    for (const node of treeAudio) {
        try { node.stop(); } catch {}
    }
    treeAudio = [];
    state.treeUntil = 0;
    update();
    try {
        const response = await fetch("/api/tree/stop", { method: "POST", signal: AbortSignal.timeout(3500) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        state.remoteTree = false;
        element("assistant-status").textContent = "트리 이벤트를 중단했어요.";
    } catch (error) {
        element("assistant-status").textContent = error.message || "라파의 중단 응답을 받지 못했어요.";
    } finally {
        state.treeRequest = false;
        update();
    }
}

function greet() {
    state.greetingUntil = performance.now() + 2200;
    update();
}

function applyJoystick(joystick) {
    const previous = state.joystick;
    state.joystick = joystick ?? null;
    if (!joystick || joystick.session !== previous?.session || question.open || controls.open) return;

    const turns = joystick.turns - previous.turns;
    if (turns) {
        const count = petChoice.options.length;
        const next = (petChoice.selectedIndex + turns) % count;
        petChoice.selectedIndex = (next + count) % count;
        petChoice.dispatchEvent(new Event("change"));
    }
    if (joystick.presses > previous.presses) greet();
}

async function pollDesk() {
    try {
        const response = await fetch("/api/desk", { cache: "no-store", signal: AbortSignal.timeout(2500) });
        if (!response.ok) throw new Error("Sensor connection");
        const values = await response.json();
        if (state.remoteTree && values.treeEvent === false) state.treeUntil = 0;
        state.remoteTree = values.treeEvent === true;
        state.raw = values.light;
        state.climate = values.climate ?? null;
        state.lastClimate = values.lastClimate ?? null;
        if (state.button !== null && values.button > state.button) openQuestion();
        state.button = values.button;
        applyJoystick(values.joystick);
    } catch {
        state.raw = state.climate = state.lastClimate = null;
        state.joystick = null;
    } finally {
        setTimeout(pollDesk, state.joystick ? 200 : 500);
    }
}

element("start").addEventListener("click", toggleStudy);
element("reset").addEventListener("click", () => {
    state.startedAt = null;
    state.elapsed = 0;
    update();
});
element("camera-toggle").addEventListener("click", () => camera.active ? stopCamera() : startCamera());
autoCapture.addEventListener("change", setAutoCapture);
element("question-open").addEventListener("click", openQuestion);
element("question-close").addEventListener("click", () => question.close());
question.addEventListener("close", () => {
    solverGeneration++;
    state.solverReady = false;
    questionStage.hide();
    element("solve").disabled = true;
    stopCamera();
});
element("character-touch").addEventListener("click", () => {
    if (state.treeMode) playTree("tree");
    else greet();
});
element("controls-open").addEventListener("click", () => {
    if (!controls.open && !question.open) controls.showModal();
});
element("controls-close").addEventListener("click", () => controls.close());
controls.addEventListener("close", () => {
    if (!question.open) element("character-touch").focus({ preventScroll: true });
});
element("tree-mode").setAttribute("aria-pressed", String(state.treeMode));
element("tree-mode").addEventListener("click", () => setTreeMode(!state.treeMode));
element("tree-mode-exit").addEventListener("click", () => setTreeMode(false));
element("tree").addEventListener("click", () => playTree("tree"));
element("snow-globe").addEventListener("click", () => playTree("snow"));
element("tree-stop").addEventListener("click", stopTree);
element("keypad-open").addEventListener("click", () => { controls.close(); void keypadUi.open("piano"); });
element("games-open").addEventListener("click", () => { controls.close(); void keypadUi.open("mole"); });
element("assistant-reply-close").addEventListener("click", () => {
    element("assistant-reply").hidden = true;
    element("command").focus();
});
async function sendLED(mode, message) {
    if (mode === "specific") {
        message.textContent = "이 7색 LED는 정해진 순서로 색이 바뀌어요. ‘LED 색 바꿔줘’로 순환을 켤 수 있어요.";
        return;
    }
    try {
        const response = await fetch("/api/led-test", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ off: mode === "off" }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        message.textContent = mode === "off" ? "LED 색 순환을 종료했어요."
            : `7색 LED에 ${result.duration}초 동안 켜기 신호를 보냈어요.`;
    } catch (error) {
        message.textContent = error.message || "LED 테스트를 시작하지 못했어요.";
    }
}
element("command-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const command = element("command").value.trim();
    if (!command) return;
    const song = musicCommand(command);
    const led = ledCommand(command);
    const drawing = oledCommand(command);
    const tree = treeCommand(command);
    element("command").value = "";
    element("assistant-status").textContent = "";
    if (tree === "mode-on" || tree === "mode-off") {
        setTreeMode(tree === "mode-on");
    } else if (tree) {
        playTree(tree);
    } else if (/^(피아노|키패드)(?:\s*(?:모드|켜줘))?[.!?]?$/u.test(command)) {
        void keypadUi.open("piano");
    } else if (/^(게임\s*모드|두더지(?:\s*게임)?|계산\s*두더지|복습\s*퀴즈)[.!?]?$/u.test(command)) {
        void keypadUi.open(command.startsWith("복습") ? "quiz" : command.startsWith("계산") ? "math" : "mole");
    } else if (/^(문제\s*모드|문제\s*풀어\s*줘)[.!?]?$/.test(command)) {
        openQuestion();
    } else if (/^oled\s*(화면\s*)?(꺼|꺼\s*줘|지워|지워\s*줘)[.!?]?$/i.test(command)) {
        drawPicture("", { clear: true });
    } else if (led) {
        sendLED(led, element("assistant-status"));
    } else if (song) {
        playMusic(song, command);
    } else if (drawing) {
        drawPicture(drawing.subject, drawing);
    } else {
        askAssistant(command);
    }
});
element("settings").addEventListener("input", update);
element("example").addEventListener("click", () => {
    resetStudy();
    element("solve-status").textContent = "예시 문제 풀이";
    const answer = "문제  $2x + 6 = 14$를 풀어 보세요.\n\n1. 양변에서 6을 빼면 $2x = 8$입니다.\n2. 양변을 2로 나누면 $x = 4$입니다.\n\n답  $x = 4$";
    element("answer").hidden = false;
    showMath(element("answer"), answer);
    finishStudyAnswer(study, answer);
});
element("study-follow-up").addEventListener("submit", askAboutProblem);
element("question-retake").addEventListener("click", () => {
    resetStudy();
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
    state.photo = state.photoUrl = null;
    element("question-photo").removeAttribute("src");
    element("question-photo").hidden = element("question-retake").hidden = true;
    element("photo-file").value = "";
    element("solve").disabled = true;
    element("solve-status").textContent = "";
    element("camera-toggle").scrollIntoView({ block: "nearest" });
    if (camera.active) setAutoCapture();
    else if (element("camera-source").value === "pi") startCamera();
    update();
});
element("snap").addEventListener("click", async () => {
    try {
        const generation = camera.generation;
        let photo;
        if (camera.source === "pi") {
            const image = await createImageBitmap(camera.latestPhoto);
            try {
                photo = await jpegFrom(image, image.width, image.height, { crop: true });
            } finally {
                image.close();
            }
        } else {
            photo = await jpegFrom(video, video.videoWidth, video.videoHeight, { crop: true });
        }
        if (question.open && generation === camera.generation) {
            choosePhoto(photo);
        }
    } catch (error) {
        element("solve-status").textContent = "카메라에서 사진을 가져올 수 없어요.";
    }
});
element("photo-file").addEventListener("change", async (event) => {
    const file = event.currentTarget.files[0];
    if (!file) return;
    try {
        const image = await createImageBitmap(file);
        try {
            choosePhoto(await jpegFrom(image, image.width, image.height));
        } finally {
            image.close();
        }
    } catch {
        element("solve-status").textContent = "열 수 있는 사진 파일을 선택해 주세요.";
    }
});
async function solveCurrentPhoto() {
    if (!state.photo || state.solving || !state.solverReady) return;
    resetStudy();
    const session = study;
    state.solving = true;
    element("solve").disabled = element("example").disabled = element("photo-file").disabled = true;
    element("study-send").disabled = true;
    const status = element("solve-status");
    const output = element("answer");
    status.textContent = "사진 속 문제를 읽고 있어요…";
    status.scrollIntoView({ block: "nearest" });
    try {
        const photo = await photoForModel(state.photo);
        const response = await fetch("/api/solve", {
            method: "POST", headers: { "Content-Type": "image/jpeg", Accept: "application/x-ndjson" }, body: photo,
            signal: AbortSignal.any([session.controller.signal, AbortSignal.timeout(185_000)]),
        });
        const answer = await readStudyReply(response, (partial) => {
            if (study !== session) return;
            session.answer = partial.trim();
            output.hidden = false;
            showMath(output, partial);
            status.textContent = "풀이를 작성하고 있어요…";
        });
        if (study !== session) return;
        finishStudyAnswer(session, answer);
        status.textContent = /^재촬영\s*필요/u.test(answer)
            ? "빠진 부분을 포함해 다시 촬영해 주세요."
            : "풀이 완료";
    } catch (error) {
        if (study === session) status.textContent = session.answer
            ? "풀이가 중간에 끊겼어요. 아래 입력칸에서 이어서 질문하거나 다시 촬영할 수 있어요."
            : error.message || "풀이를 가져오지 못했어요.";
    } finally {
        if (study === session) {
            state.solving = false;
            element("solve").disabled = !state.solverReady || !state.photo;
            element("example").disabled = element("photo-file").disabled = element("study-send").disabled = false;
        }
    }
}
element("solve").addEventListener("click", solveCurrentPhoto);
document.addEventListener("visibilitychange", update);
window.addEventListener("pagehide", () => stopCamera());
if (config.hardware) pollDesk();
setInterval(update, 160);
update();
