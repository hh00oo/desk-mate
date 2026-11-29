const DELIMITERS = /\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$\$([\s\S]+?)\$\$|(?<!\\)\$([^$\n]+?)\$/g;
const LEGACY_RUNS = /[A-Za-z0-9+\-−*/=≠≤≥<>^_{}()[\]|.,:'∞∫√·\\ \t]+/g;
const MATH_MARKER = /[∫√=≠≤≥<>^_]|\\(?:int|frac|sqrt|sum)\b|\b[fgh]\([a-z0-9]+\)/i;
let renderer;

function normaliseMath(value) {
    return value
        .replace(/∫\s*\[([^,\]]+),([^\]]+)\]/g, "\\int_{$1}^{$2}")
        .replace(/∫/g, "\\int ")
        .replace(/[−≠≤≥∞·]/g, (symbol) => ({
            "−": "-", "≠": "\\ne ", "≤": "\\le ", "≥": "\\ge ", "∞": "\\infty ", "·": "\\cdot ",
        })[symbol]);
}

function* legacyChunks(value) {
    let end = 0;
    for (const match of value.matchAll(LEGACY_RUNS)) {
        const raw = match[0];
        const first = raw.search(/[^\s)]/);
        const trimmed = first < 0 ? "" : raw.slice(first).trimEnd();
        if (!MATH_MARKER.test(trimmed)) continue;
        const at = match.index + first;
        yield { text: value.slice(end, at) };
        yield { tex: normaliseMath(trimmed), original: trimmed };
        end = at + trimmed.length;
    }
    yield { text: value.slice(end) };
}

export function* mathChunks(value) {
    value = value.replace(/[₩￦](?=[a-zA-Z()[\]])/g, "\\");
    let end = 0;
    for (const match of value.matchAll(DELIMITERS)) {
        yield* legacyChunks(value.slice(end, match.index));
        yield { tex: normaliseMath(match.slice(1).find((part) => part !== undefined)), original: match[0], block: Boolean(match[1] ?? match[3]) };
        end = match.index + match[0].length;
    }
    yield* legacyChunks(value.slice(end));
}

export function showMath(element, value) {
    element.textContent = value;
    const chunks = [...mathChunks(value)];
    if (!chunks.some((part) => part.tex)) return;
    renderer ??= import("./vendor/katex-0.19.1.min.js").then(() => globalThis.katex);
    void renderer.then((katex) => {
        if (!katex || !element.isConnected || element.textContent !== value) return;
        const output = document.createDocumentFragment();
        for (const part of chunks) {
            if (!part.tex) {
                output.append(part.text ?? part.original ?? "");
                continue;
            }
            const node = document.createElement("span");
            node.className = part.block ? "qc-math qc-math-block" : "qc-math";
            try {
                katex.render(part.tex, node, {
                    output: "mathml", displayMode: Boolean(part.block), trust: false,
                    maxExpand: 150, maxSize: 8, strict: "ignore",
                });
                output.append(node);
            } catch {
                output.append(part.original);
            }
        }
        element.replaceChildren(output);
    }).catch(() => {});
}
