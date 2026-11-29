const number = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
const operators = new Map([
    ["+", [1, (a, b) => a + b]],
    ["-", [1, (a, b) => a - b]],
    ["*", [2, (a, b) => a * b]],
    ["/", [2, (a, b) => a / b]],
    ["^", [4, (a, b) => a ** b]],
]);
const decimal = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 10, useGrouping: false });

export function answerArithmetic(question) {
    const expression = question.normalize("NFKC").trim()
        .replace(/[?？!]+$/u, "").trim()
        .replace(/\s*(?:(?:의\s*)?값(?:이|은)?\s*(?:뭐야|얼마야)?|(?:가|는|이|은)?\s*(?:뭐야|얼마야|얼마지|뭔데)|(?:계산|풀어)\s*(?:해\s*)?(?:줘|주세요))$/u, "")
        .replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-").replace(/\*\*/g, "^")
        .replace(/\s/g, "").replace(/=$/, "");
    if (expression.length > 100 || !/^[0-9.+*/^()-]+$/.test(expression) || !/[+*/^-]/.test(expression)) return null;
    const tokens = expression.match(/\d+(?:\.\d*)?|\.\d+|[()+*/^-]/g) ?? [];
    if (tokens.join("") !== expression) return null;
    let next = 0;

    function operand() {
        const token = tokens[next++];
        if (token === "+" || token === "-") return (token === "-" ? -1 : 1) * calculate(3);
        if (token === "(") {
            const value = calculate(0);
            if (tokens[next++] !== ")") throw new SyntaxError("Missing closing parenthesis");
            return value;
        }
        if (token === undefined || !number.test(token)) throw new SyntaxError("Missing number");
        return Number(token);
    }

    function calculate(minimum) {
        let value = operand();
        for (let operator = operators.get(tokens[next]); operator && operator[0] >= minimum;
            operator = operators.get(tokens[next])) {
            const token = tokens[next++];
            const [precedence, run] = operator;
            const right = calculate(token === "^" ? precedence : precedence + 1);
            if (token === "/" && right === 0) throw new RangeError("Division by zero");
            value = run(value, right);
        }
        return value;
    }

    try {
        const value = calculate(0);
        if (next !== tokens.length) return null;
        if (!Number.isFinite(value)) return "이 식은 유한한 실수 값으로 계산할 수 없어요.";
        const answer = Math.abs(value) >= 1e12 || (value !== 0 && Math.abs(value) < 1e-10)
            ? Number(value.toPrecision(12)).toString()
            : decimal.format(Object.is(value, -0) ? 0 : value);
        return `${expression.replace(/\*/g, "×").replace(/\//g, "÷")} = ${answer}`;
    } catch (error) {
        if (error instanceof RangeError && error.message === "Division by zero") return "0으로는 나눌 수 없어요.";
        return null;
    }
}
