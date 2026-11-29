import { createCharacterStage } from "./character-stage.mjs?v=studio";

const titles = { piano: "피아노", mole: "두더지", math: "계산 두더지", quiz: "영단어 퀴즈" };
const pitches = ["도", "도♯", "레", "레♯", "미", "파", "파♯", "솔", "솔♯", "라", "라♯", "시", "높은 도"];
const black = new Map([[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]]);
const white = new Map([0, 2, 4, 5, 7, 9, 11, 12].map((key, index) => [key, index]));

export function createKeypad(config, selectedPet, allowAutoOpen) {
    const node = id => document.getElementById(id);
    const dialog = node("keypad");
    const keys = node("keypad-keys");
    const feedback = node("keypad-feedback");
    const performer = node("keypad-performer");
    const face = node("keypad-face");
    const physicalOrder = config.keypadFace;
    const physicalLabels = [...pitches, "−", "+", "모드"];
    const stage = createCharacterStage(node("piano-character"), performer);
    const controls = [...dialog.querySelectorAll("[data-keypad-mode]")];
    let state;
    let layout = "";
    let turn = Promise.resolve();
    let flash;
    let synth;

    face.replaceChildren(...physicalOrder.map(key => {
        const button = document.createElement("button");
        const label = document.createElement("small");
        button.type = "button";
        button.dataset.key = key;
        label.textContent = `S${key + 1}`;
        button.append(label, physicalLabels[key]);
        return button;
    }));

    function sound(note, octave, voice) {
        if (!synth || synth.state !== "running") return;
        const root = 60 + note + octave * 12;
        const melody = voice === "single" ? [root] : [root, root - 12, root + 7];
        for (const [index, pitch] of melody.entries()) {
            const start = synth.currentTime + (voice === "arpeggio" ? index * .1 : 0);
            const oscillator = synth.createOscillator();
            const gain = synth.createGain();
            oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
            gain.gain.setValueAtTime(.018, start);
            gain.gain.exponentialRampToValueAtTime(.0001, start + .18);
            oscillator.connect(gain).connect(synth.destination);
            oscillator.start(start);
            oscillator.stop(start + .19);
        }
    }

    function makeKeys(mode, choices) {
        keys.className = mode === "piano" ? "piano-keys" : mode === "quiz" ? "keypad-grid quiz-keys" : "keypad-grid";
        keys.setAttribute("aria-label", titles[mode]);
        const items = mode === "piano" ? pitches : mode === "mole" ? Array.from({ length: 16 }, (_, i) => i + 1) : choices;
        const order = items.length === 16 ? physicalOrder : items.map((_, key) => key);
        keys.replaceChildren(...order.map(key => {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.key = key;
            if (mode === "piano") {
                const isBlack = black.has(key);
                button.className = isBlack ? "piano-key black-key" : "piano-key white-key";
                button.style.setProperty("--key-position", isBlack ? black.get(key) : white.get(key));
            }
            button.textContent = items[key];
            if (mode !== "piano") {
                const position = document.createElement("small");
                position.textContent = `S${key + 1}`;
                button.prepend(position);
            }
            return button;
        }));
    }

    function show() {
        if (!dialog.open) dialog.showModal();
    }

    function update(result, fromClick = false) {
        const before = state;
        if (before?.session === result.session && before.sequence > result.sequence) return;
        const pressed = Boolean(before && (before.session !== result.session || before.sequence !== result.sequence) && result.key !== null);
        const changed = Boolean(before && before.mode !== result.mode);
        const notes = before?.session === result.session
            ? (result.pianoEvents ?? []).filter(event => event.sequence > before.sequence) : [];
        state = result;
        if (!dialog.open && config.keypad && !fromClick && (pressed || changed || notes.length) && allowAutoOpen()) show();
        if (!dialog.open) return;
        const piano = state.mode === "piano";
        node("keypad-title").textContent = titles[state.mode];
        node("keypad-playing").hidden = node("keypad-stage").hidden = !piano;
        node("keypad-question").hidden = piano;
        node("keypad-prompt").textContent = state.question ?? "불이 들어온 칸을 누르세요";
        node("keypad-score").textContent = `${state.score}점 · ${state.combo}콤보`;
        node("keypad-retry").hidden = !state.retry;
        node("keypad-voice").value = state.voice;
        node("keypad-octave").textContent = `C${4 + state.octave}`;
        feedback.textContent = state.feedback;
        for (const button of controls) button.setAttribute("aria-pressed", String(button.dataset.keypadMode === state.mode));
        const next = JSON.stringify([state.mode, state.choices]);
        if (next !== layout) { makeKeys(state.mode, state.choices); layout = next; }
        for (const button of keys.children) button.classList.toggle("target-key", Number(button.dataset.key) === state.target);
        if (piano) {
            if (node("piano-character").hidden) {
                const pet = selectedPet();
                stage.show("piano", ["robot", "sprout", "astronaut"].includes(pet) ? pet : "robot", false, false);
            }
            if (notes.length) {
                for (const note of notes) {
                    const key = keys.querySelector(`[data-key="${note.key}"]`);
                    const position = (key.offsetLeft + key.offsetWidth / 2) / keys.offsetWidth;
                    stage.strike(position, note.key);
                    if (fromClick && !config.hardware) sound(note.key, state.octave, state.voice);
                }
            }
            const selected = notes.at(-1)?.key ?? (pressed ? state.key : null);
            if (selected !== null) {
                for (const key of dialog.querySelectorAll(".pressed-key")) key.classList.remove("pressed-key");
                const buttons = dialog.querySelectorAll(`[data-key="${selected}"]`);
                for (const key of buttons) key.classList.add("pressed-key");
                clearTimeout(flash);
                flash = setTimeout(() => {
                    for (const key of buttons) key.classList.remove("pressed-key");
                }, 360);
            }
        } else {
            stage.hide();
        }
    }

    function send(data) {
        turn = turn.then(async () => {
            try {
                const response = await fetch("/api/keypad", { method: "POST", headers: { "Content-Type": "application/json" },
                    signal: AbortSignal.timeout(2500), body: JSON.stringify(data) });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error);
                update(result, true);
            } catch (error) {
                feedback.textContent = error.message || "키패드를 연결하지 못했어요.";
            }
        });
        return turn;
    }

    async function poll() {
        if (dialog.open || config.keypad) {
            const observed = turn;
            try {
                const response = await fetch("/api/keypad", { cache: "no-store", signal: AbortSignal.timeout(2200) });
                const result = await response.json();
                if (response.ok && observed === turn) update(result);
            } catch {}
        }
        setTimeout(poll, 170);
    }

    function playKey(event) {
        const key = event.target.closest("[data-key]");
        if (!key) return;
        if (state?.mode === "piano" && !config.hardware && typeof AudioContext === "function") {
            synth ??= new AudioContext();
            void synth.resume().catch(() => {});
        }
        void send({ key: Number(key.dataset.key) });
    }
    keys.addEventListener("click", playKey);
    face.addEventListener("click", playKey);
    for (const button of controls) button.addEventListener("click", () => void send({ mode: button.dataset.keypadMode }));
    for (const button of dialog.querySelectorAll("[data-keypad-control]")) {
        button.addEventListener("click", () => void send({ key: Number(button.dataset.keypadControl) }));
    }
    node("keypad-voice").addEventListener("change", event => void send({ voice: event.target.value }));
    node("keypad-retry").addEventListener("click", () => void send({ retry: true }));
    dialog.addEventListener("close", () => {
        stage.hide();
        if (state?.mode !== "piano") void send({ mode: "piano" });
    });
    void poll();
    return { open(mode) { show(); return send({ mode }); } };
}
