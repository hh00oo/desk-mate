import { drawCharacterModel } from "./character-model.mjs?v=studio";
import { drawWinterTree } from "./winter-tree.mjs";

const columns = 96;
const rows = 62;
const cellWidth = 7;
const cellHeight = 10;
const ramp = ".,:;+*ox%#@";
const clamp = value => Math.max(0, Math.min(1, value));
const noise = seed => {
    const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return value - Math.floor(value);
};

function oval(ctx, x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
}

function rounded(ctx, x, y, w, h, radius, fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
}

function gradient(ctx, x, y, x2, y2, colors) {
    const paint = ctx.createLinearGradient(x, y, x2, y2);
    colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
    return paint;
}

function winter(ctx, time, build) {
    oval(ctx, 48, 52, 33, 6.5, "#253850");
    oval(ctx, 48, 51, 30, 4.4, "#6c98a9");
    oval(ctx, 42, 50, 21, 2, "#b7d0cb");
    ctx.strokeStyle = "#78b1cb";
    ctx.lineWidth = .65;
    ctx.beginPath();
    ctx.ellipse(48, 30, 32, 24, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#b2d5de";
    ctx.beginPath();
    ctx.ellipse(48, 30, 32, 24, 0, 3.4, 4.25);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.rect(16, 49 - 41 * build, 64, 7 + 41 * build);
    ctx.clip();
    rounded(ctx, 45, 41, 6, 9, 2, "#a17d55");
    for (let tier = 0; tier < 8; tier++) {
        const top = 11 + tier * 4.1;
        const width = 5 + tier * 2.65;
        ctx.beginPath();
        ctx.moveTo(48, top);
        ctx.quadraticCurveTo(43 - width * .34, top + 7, 48 - width, top + 9);
        ctx.quadraticCurveTo(48, top + 13, 48 + width, top + 9);
        ctx.quadraticCurveTo(52 + width * .24, top + 6, 48, top);
        ctx.fillStyle = gradient(ctx, 48 - width, top + 4, 48 + width, top + 10,
            ["#458d67", "#9bd8ae", "#398e73", "#244e56"]);
        ctx.fill();
    }
    ctx.restore();

    if (build > .78) {
        const hues = ["#f2c16d", "#ffa1a5", "#a5dcff"];
        for (let i = 0; i < 20; i++) {
            if (build < .79 + i * .008) break;
            const y = 21 + 25 * noise(i + 110);
            const x = 48 + (y - 13) * .43 * (2 * noise(i + 310) - 1);
            oval(ctx, x, y, .7 + .35 * Math.sin(time * 3 + i), .65, hues[i % hues.length]);
        }
    }
    if (build >= .96) {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
            const angle = i * Math.PI / 5 - Math.PI / 2;
            const radius = i % 2 ? 1.5 : 4.1;
            const x = 48 + radius * Math.cos(angle);
            const y = 11 + radius * .75 * Math.sin(angle);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = "#fff2a4";
        ctx.fill();
        rounded(ctx, 24, 46, 9, 5, 1, "#bd7189");
        rounded(ctx, 27.7, 45.5, 1.2, 5.5, .3, "#f7c79d");
        rounded(ctx, 64, 47, 8, 4, 1, "#6b9bbd");
        rounded(ctx, 67.2, 46.5, 1, 4.5, .3, "#d8eff0");
    }

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(48, 30, 31.5, 23.5, 0, 0, Math.PI * 2);
    ctx.clip();
    for (let i = 0; i < 74; i++) {
        const x = 16 + 64 * noise(i + 410) + 2 * Math.sin(time + i);
        const y = 5 + (49 * noise(i + 510) + time * (2.5 + 5 * noise(i))) % 49;
        oval(ctx, x, y, .35 + .4 * noise(i + 610), .42, "#eef7ff");
    }
    ctx.restore();
}

function noteSparks(ctx, notes, now, still) {
    for (const { x, key, at } of notes) {
        const progress = still ? .3 : clamp((now - at) / 880);
        const hue = ["120,242,197", "255,204,133", "161,194,255"][key % 3];
        for (let index = 0; index < 5; index++) {
            const across = 48 + x * 23 + (index - 2) * (3 + 6 * progress);
            const y = 42 - 30 * progress - (index % 3) * 3;
            ctx.fillStyle = `rgba(${hue},${(1 - progress) * (.95 - index * .1)})`;
            ctx.fillRect(across - 1, y, 3, 1);
            if (index % 2 === 0) ctx.fillRect(across, y - 1, 1, 3);
        }
    }
}

export function createCharacterStage(canvas, interaction = canvas.closest(".character-touch")) {
    const screen = canvas.getContext("2d");
    const source = document.createElement("canvas");
    source.width = columns;
    source.height = rows;
    const sample = source.getContext("2d", { willReadFrequently: true });
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const drifts = Array.from({ length: rows * columns }, (_, index) => noise(index));
    let frame = 0;
    let current;
    let started = null;
    let pianoNotes = [];
    let sceneStarted = null;
    let lastRendered = -Infinity;
    const look = { x: 0, y: 0 };
    const target = { x: 0, y: 0 };
    let drag = null;
    let suppressClick = false;
    let inputChanged = false;
    const centerLook = () => { target.x = target.y = 0; };
    const canTurn = () => current && !current.winterEvent;
    function aim(event) {
        const bounds = canvas.getBoundingClientRect();
        target.x = 2 * clamp((event.clientX - bounds.left) / bounds.width) - 1;
        target.y = 2 * clamp((event.clientY - bounds.top) / bounds.height) - 1;
        inputChanged = true;
        if (!frame) frame = requestAnimationFrame(tick);
    }
    interaction.addEventListener("pointerdown", event => {
        if (!canTurn() || !event.isPrimary || event.button !== 0) return;
        suppressClick = false;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
    });
    interaction.addEventListener("pointermove", event => {
        if (!canTurn()) return;
        if (drag?.id === event.pointerId) {
            const distance = Math.hypot(event.clientX - drag.x, event.clientY - drag.y);
            if (!drag.active && distance > 5) {
                drag.active = true;
                suppressClick = true;
                interaction.setPointerCapture(event.pointerId);
            }
            if (drag.active) aim(event);
        } else if (!reduced.matches && event.pointerType !== "touch") {
            aim(event);
        }
    });
    function finishDrag(event) {
        if (drag?.id === event.pointerId) drag = null;
    }
    interaction.addEventListener("pointerup", finishDrag);
    interaction.addEventListener("pointercancel", finishDrag);
    interaction.addEventListener("pointerleave", () => {
        if (!drag?.active) {
            drag = null;
            if (!reduced.matches) centerLook();
        }
    });
    interaction.addEventListener("click", event => {
        if (suppressClick && event.detail) event.stopImmediatePropagation();
    }, true);

    function draw(now) {
        const { scene, pet, animate, replay, winterEvent, lighting, starAt } = current;
        started ??= now;
        sceneStarted ??= now;
        const elapsed = (now - started) / 1000;
        const time = reduced.matches ? 0 : elapsed;
        const sceneTime = reduced.matches ? 0 : (now - sceneStarted) / 1000;
        const growing = animate && (!reduced.matches || replay);
        const growSeconds = scene === "evergreen" && starAt > started ? Math.max(1.15, (starAt - started) / 1000) : 3;
        const build = growing ? clamp(elapsed / growSeconds) : 1;
        sample.clearRect(0, 0, columns, rows);
        if (scene === "evergreen") drawWinterTree(sample, time, build, now >= starAt);
        else if (winterEvent) winter(sample, time, build);
        else {
            look.x = reduced.matches ? target.x : look.x + (target.x - look.x) * .22;
            look.y = reduced.matches ? target.y : look.y + (target.y - look.y) * .22;
            const note = pianoNotes.at(-1);
            const age = note ? (now - note.at) / 1000 : 1;
            const strike = note ? {
                x: note.x, strength: Math.min(1, (1 - age) * 2.5), age, key: note.key, still: reduced.matches,
            } : null;
            drawCharacterModel(sample, pet, scene, time, sceneTime, look, lighting === "morning" ? "neutral" : lighting, strike);
            if (pianoNotes.length) noteSparks(sample, pianoNotes, now, reduced.matches);
        }

        const pixels = sample.getImageData(0, 0, columns, rows).data;
        screen.clearRect(0, 0, canvas.width, canvas.height);
        screen.font = '11px "Cascadia Mono", Consolas, monospace';
        screen.textBaseline = "top";
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < columns; x++) {
                const index = y * columns + x;
                const offset = index * 4;
                const r = pixels[offset];
                const g = pixels[offset + 1];
                const b = pixels[offset + 2];
                const alpha = pixels[offset + 3];
                if (alpha < 44) continue;
                let drift = 0;
                if (!winterEvent && y < 49 && build < 1) {
                    const threshold = (49 - y) / 54 + .1 * drifts[index];
                    if (reduced.matches ? build < threshold : build < threshold - .11) continue;
                    if (!reduced.matches) drift = clamp((threshold - build) / .11) ** 2;
                }
                const tone = clamp((.22 * r + .67 * g + .11 * b) / 255 * (.67 + .42 * drifts[index]));
                const opacity = alpha / 255 * (1 - .65 * drift);
                screen.fillStyle = `rgba(${r}, ${g}, ${b}, ${opacity})`;
                const glyph = ramp[Math.floor(tone * (ramp.length - 1))];
                screen.fillText(glyph, (x + drift * (drifts[index] - .5) * 16) * cellWidth,
                    (y - drift * 15) * cellHeight);
            }
        }
    }

    function tick(now) {
        frame = 0;
        if (!current || document.hidden) return;
        if (pianoNotes.length && now - pianoNotes[0].at >= 880) {
            pianoNotes = pianoNotes.filter(note => now - note.at < 880);
            inputChanged = true;
        }
        if (inputChanged || now - lastRendered >= 42) {
            draw(now);
            lastRendered = now;
            inputChanged = false;
        }
        if (!reduced.matches || pianoNotes.length || (current.replay && now - started < 3000) || now < current.starAt) {
            frame = requestAnimationFrame(tick);
        }
    }

    document.addEventListener("visibilitychange", () => {
        if (current && !document.hidden && !frame) frame = requestAnimationFrame(tick);
    });
    reduced.addEventListener("change", () => {
        if (current && !frame) frame = requestAnimationFrame(tick);
    });

    return {
        strike(position, key) {
            pianoNotes = [...pianoNotes.slice(-9), { x: position * 2 - 1, at: performance.now(), key }];
            inputChanged = true;
            if (current && !frame) frame = requestAnimationFrame(tick);
        },
        show(scene, pet, animate, replay, lighting = "neutral", starAt = 0) {
            const winterEvent = scene === "tree" || scene === "evergreen";
            const newStage = !current || current.winterEvent !== winterEvent || current.pet !== pet || current.starAt !== starAt;
            if (newStage || current.scene !== scene) sceneStarted = null;
            if (animate || newStage) {
                started = null;
            }
            if (newStage) centerLook();
            current = {
                scene, pet, winterEvent, lighting, starAt,
                animate: animate || (!newStage && current.animate),
                replay: replay || (!newStage && current.replay),
            };
            lastRendered = -Infinity;
            canvas.hidden = false;
            if (!frame) frame = requestAnimationFrame(tick);
        },
        hide() {
            current = undefined;
            pianoNotes = [];
            drag = null;
            centerLook();
            cancelAnimationFrame(frame);
            frame = 0;
            canvas.hidden = true;
        },
    };
}
