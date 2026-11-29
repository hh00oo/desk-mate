const OCR_BASE = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist";
let library;

function loadLibrary() {
    if (!library) {
        library = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = OCR_BASE + "/tesseract.min.js";
            script.onload = () => resolve(window.Tesseract);
            script.onerror = () => reject(new Error("문자 인식 파일을 불러오지 못했어요."));
            document.head.append(script);
        }).catch((error) => {
            library = null;
            throw error;
        });
    }
    return library;
}

function gcd(a, b) {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b !== 0) [a, b] = [b, a % b];
    return a;
}

export function solveEquation(text) {
    const line = text.trim().replace(/[−–]/g, "-").replace(/[ \t]/g, "").toLowerCase();
    const match = /^([+-]?\d{0,7})x([+-]\d{1,7})?=([+-]?\d{1,7})$/.exec(line);
    if (!match) return { status: "waiting" };
    const coefficient = match[1] === "" || match[1] === "+" ? 1 : match[1] === "-" ? -1 : Number(match[1]);
    const constant = Number(match[2] ?? 0);
    const right = Number(match[3]);
    if (!coefficient) return { status: "waiting" };
    const difference = right - constant;
    const divisor = gcd(coefficient, difference);
    const numerator = difference / divisor * Math.sign(coefficient);
    const denominator = Math.abs(coefficient / divisor);
    const solution = denominator === 1 ? String(numerator) : numerator + "/" + denominator;
    const subtract = constant === 0 ? "상수항이 없으므로" :
        "양변에서 " + constant + "을 빼면";
    return {
        status: "answered",
        engine: "equation",
        question: line,
        answer: "1. " + subtract + " " + coefficient + "x = " + difference + "입니다.\n" +
            "2. 양변을 " + coefficient + "으로 나눕니다.\n\n답  x = " + solution,
    };
}

export function looksLikeProblem({ text, confidence }) {
    if (confidence < 36) return false;
    if (text.split(/\r?\n/).some((line) => solveEquation(line).status === "answered")) return true;
    const korean = text.match(/[가-힣]/g)?.length ?? 0;
    if (korean >= 6 && /구하|다음|조건|함수|정적분|방정식|확률|몇|얼마|값|옳은/.test(text)) return true;
    if (/\b(?:find|solve|calculate|what|which|determine|evaluate)\b/i.test(text) && /[a-z]{2,}\s+[a-z]{2,}/i.test(text)) return true;
    return /\d/.test(text) && /[=≠≤≥<>+−]/.test(text) && /[a-z]\s*\(|\b\d+\s*[a-z]\b|[∫√]/i.test(text);
}

export function createTextReader(languages, pageMode) {
    let worker;
    let queue = Promise.resolve();

    function getWorker() {
        if (!worker) {
            worker = loadLibrary().then(async (tesseract) => {
                const reader = await tesseract.createWorker(languages, 1, { workerPath: OCR_BASE + "/worker.min.js" });
                try {
                    await reader.setParameters({ tessedit_pageseg_mode: pageMode });
                    return reader;
                } catch (error) {
                    await reader.terminate();
                    throw error;
                }
            }).catch((error) => {
                worker = null;
                throw error;
            });
        }
        return worker;
    }

    return {
        recognise(photo, signal) {
            const job = queue.then(async () => {
                signal.throwIfAborted();
                const reader = await getWorker();
                signal.throwIfAborted();
                const { data } = await reader.recognize(photo, {}, { blocks: true });
                signal.throwIfAborted();
                return data;
            });
            queue = job.catch(() => {});
            return job;
        },
        async close() {
            await queue;
            if (worker) await (await worker).terminate();
            worker = null;
        },
    };
}
