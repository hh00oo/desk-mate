import { createTextReader, looksLikeProblem, solveEquation } from "./question-ocr.mjs?v=full-question";

// The stability, focus and problem checks come from the question-camera scanner.
const WIDTH = 64;
const HEIGHT = 40;
const FOCUS_WIDTH = 480;
const FOCUS_HEIGHT = 300;
const STABLE_MS = 1250;
const SHARP_FRAMES = 4;
const SHARP_FRAME_GRACE_MS = 550;
const MIN_FOCUS_SCORE = 0.22;
const MOTION = 4.8;
const RECHECK_MS = 3500;
const SAME_SCENE = 2.5;
const FRAME_MARGIN = .035;
const CAPTURE_WIDTH = .55;

export function questionCrop(width, height) {
    const selectedWidth = Math.max(1, Math.round(width * CAPTURE_WIDTH));
    return { x: Math.floor((width - selectedWidth) / 2), width: selectedWidth, height };
}

function textInReadingOrder(lines) {
    const spans = lines.map(({ bbox, text }) => ({
        text, x: bbox.x0, center: (bbox.y0 + bbox.y1) / 2, height: bbox.y1 - bbox.y0,
    })).sort((a, b) => a.center - b.center);
    const rows = [];
    for (const span of spans) {
        const last = rows.at(-1);
        const first = last?.[0];
        if (first && span.center - first.center < Math.max(4, Math.min(first.height, span.height) * .55)) {
            last.push(span);
        } else {
            rows.push([span]);
        }
    }
    return rows.map(row => row.sort((a, b) => a.x - b.x).map(span => span.text.trim()).join(" ")).filter(Boolean);
}

export function questionFraming(result, width, height) {
    if (!looksLikeProblem(result)) return "문제 글자가 선명하게 보이도록 카메라를 맞춰 주세요.";
    const textLines = (result.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines)) ?? [])
        .filter(line => line.bbox && line.text.trim());
    if (!textLines.length) return "문제 전체를 확인하기 어려워요. 가이드 안에 넣거나 직접 촬영하세요.";
    if (textLines.some(({ bbox, text }) => /[\p{L}\p{N}①-⑤]/u.test(text) &&
        (bbox.x0 < width * FRAME_MARGIN || bbox.x1 > width * (1 - FRAME_MARGIN) ||
         bbox.y0 < height * FRAME_MARGIN || bbox.y1 > height * (1 - FRAME_MARGIN)))) {
        return "글자가 가장자리에 있어요. 문제 전체가 가이드 안에 들어오도록 맞춰 주세요.";
    }
    const lines = textInReadingOrder(textLines);
    if (lines.length === 1 && solveEquation(lines[0]).status === "answered") return null;
    const start = lines[0].replace(/^(?:문제\s*)?\d{1,2}\s*[.)．번]\s*/u, "");
    const numbered = start !== lines[0];
    const compact = lines.join(" ").replace(/\s+/gu, "");
    const beginsWithPrompt = /^(?:다음|아래|어느|어떤|두\s|세\s|한\s|함수|수열|실수|정수|자연수|다항식|이차|삼차|좌표|그림|집합|\b(?:find|solve|calculate|evaluate|determine|what|which)\b)/iu.test(start);
    const endsWithPrompt = /(?:[?？]|구하시오|구하여라|계산하시오|증명하시오|보이시오)(?:[.．])?(?:\[[^\]]{1,8}\])?$/u.test(compact);
    const choices = new Set([...lines.join(" ").matchAll(/([①②③④⑤])|[（(]\s*([1-5])\s*[)）]/gu)]
        .map(([, circled, plain]) => circled ? "①②③④⑤".indexOf(circled) + 1 : Number(plain)));
    const hasChoices = choices.size > 0 || /옳은것만|고른것|보기에서|다음중/u.test(compact);
    if ((!numbered && !beginsWithPrompt) || /^(?:라고|이라|라\s*하자)/u.test(start)) {
        return "문제 첫 줄이나 함수·조건이 빠져 있어요. 윗부분까지 화면에 넣어 주세요.";
    }
    if (hasChoices ? choices.size !== 5 : !endsWithPrompt) {
        return "문제의 마지막 문장과 보기를 확인할 수 있게 화면에 넣어 주세요.";
    }
    return null;
}

export function meanDifference(a, b) {
    let offset = 0;
    for (let i = 0; i < a.length; i++) offset += a[i] - b[i];
    offset /= a.length;
    let total = 0;
    for (let i = 0; i < a.length; i++) total += Math.max(0, Math.abs(a[i] - b[i] - offset) - 3);
    return total / a.length;
}

export function hasDetail(gray, width = WIDTH) {
    let strongEdges = 0;
    for (let i = width + 1; i < gray.length; i++) {
        if (i % width === 0) continue;
        if (Math.abs(gray[i] - gray[i - 1]) > 33 || Math.abs(gray[i] - gray[i - width]) > 33) {
            strongEdges++;
        }
    }
    return strongEdges >= Math.max(12, gray.length * 0.009);
}

export function focusScore(gray, width) {
    let gradientTotal = 0;
    let curvatureTotal = 0;
    let edges = 0;
    for (let row = width; row < gray.length - width; row += width) {
        for (let i = row + 1; i < row + width - 1; i++) {
            const horizontal = Math.abs(gray[i - 1] - gray[i + 1]);
            const vertical = Math.abs(gray[i - width] - gray[i + width]);
            const gradient = horizontal + vertical;
            if (gradient < 40) continue;
            const neighbors = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width];
            curvatureTotal += Math.abs(4 * gray[i] - neighbors);
            gradientTotal += gradient;
            edges++;
        }
    }
    return edges < 35 ? 0 : curvatureTotal / gradientTotal;
}

function samplePhoto(canvas) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("카메라 화면을 캡처하지 못했어요.")), "image/jpeg", 0.95);
    });
}

function grayscale(context, width, height) {
    const { data } = context.getImageData(0, 0, width, height);
    const values = new Uint8Array(width * height);
    for (let i = 0; i < values.length; i++) {
        const pos = i * 4;
        values[i] = Math.round(data[pos] * 0.299 + data[pos + 1] * 0.587 + data[pos + 2] * 0.114);
    }
    return values;
}

export function createQuestionScanner(report, capture) {
    const crop = document.createElement("canvas");
    const best = document.createElement("canvas");
    const context = crop.getContext("2d", { alpha: false });
    const bestContext = best.getContext("2d", { alpha: false });
    const sample = (width, height) => {
        const canvas = Object.assign(document.createElement("canvas"), { width, height });
        const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
        return () => {
            ctx.drawImage(crop, 0, 0, width, height);
            return grayscale(ctx, width, height);
        };
    };
    const signature = sample(WIDTH, HEIGHT);
    const detailSample = sample(FOCUS_WIDTH, FOCUS_HEIGHT);
    const reader = createTextReader(["kor", "eng"], "11");
    let active;

    async function recognise(session, candidate) {
        session.checking = true;
        session.checked = candidate;
        const scene = session.scene;
        const { width, height } = best;
        report("문제의 첫 줄과 마지막 줄을 확인하고 있어요.");
        try {
            const photo = await samplePhoto(best);
            const result = await reader.recognise(photo, session.abort.signal);
            if (active !== session) return;
            if (session.scene !== scene || meanDifference(candidate, session.previous) > MOTION) {
                session.checked = null;
                return;
            }
            const framing = questionFraming(result, width, height);
            if (framing) {
                report(framing);
                return;
            }
            active = null;
            session.abort.abort();
            capture(photo);
        } catch {
            if (active === session) report("자동 인식에 실패했어요. ‘지금 촬영’을 사용할 수 있어요.");
        } finally {
            session.checking = false;
            session.checkedAt = performance.now();
        }
    }

    return {
        start() {
            active?.abort.abort();
            active = { abort: new AbortController(), scene: 0, since: 0, sharpFrames: 0, bestScore: 0 };
            report("가운데 화면에 문제 하나를 첫 줄부터 마지막 보기까지 넣어 주세요.");
        },
        stop() {
            active?.abort.abort();
            active = null;
        },
        consider(frame, now) {
            const session = active;
            if (!session) return;
            const width = frame.videoWidth ?? frame.width;
            const height = frame.videoHeight ?? frame.height;
            if (!width || !height) return;
            const selected = questionCrop(width, height);
            const scale = Math.min(1, 1920 / Math.max(selected.width, selected.height));
            const cropWidth = Math.round(selected.width * scale);
            const cropHeight = Math.round(selected.height * scale);
            if (crop.width !== cropWidth || crop.height !== cropHeight) {
                crop.width = cropWidth;
                crop.height = cropHeight;
            }
            context.drawImage(frame, selected.x, 0, selected.width, selected.height, 0, 0, cropWidth, cropHeight);
            const current = signature();
            const moved = session.anchor && meanDifference(session.anchor, current) > MOTION;
            const detail = hasDetail(current);
            if (!session.anchor || moved || !detail) {
                session.anchor = current;
                session.since = now;
                session.scene++;
                session.checked = null;
                if (moved) report("화면을 맞춘 뒤 잠시 고정해 주세요.");
            }
            session.previous = current;
            if (moved || !detail || now - session.lastSharpAt > SHARP_FRAME_GRACE_MS) {
                session.sharpFrames = session.bestScore = 0;
            }
            const score = focusScore(detailSample(), FOCUS_WIDTH);
            if (moved || !detail || score < MIN_FOCUS_SCORE) return;
            session.lastSharpAt = now;
            session.sharpFrames++;
            if (score > session.bestScore) {
                session.bestScore = score;
                if (best.width !== cropWidth || best.height !== cropHeight) {
                    best.width = cropWidth;
                    best.height = cropHeight;
                }
                bestContext.drawImage(crop, 0, 0);
            }
            if (session.checking || now - session.since < STABLE_MS || session.sharpFrames < SHARP_FRAMES) return;
            if (!session.checked || meanDifference(current, session.checked) > SAME_SCENE ||
                now - session.checkedAt >= RECHECK_MS) void recognise(session, current);
        },
    };
}
