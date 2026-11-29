export function lightPercent(raw, dark, bright) {
    if (!Number.isFinite(raw) || !Number.isFinite(dark) || !Number.isFinite(bright) || dark === bright) {
        return null;
    }
    return Math.round(Math.max(0, Math.min(1, (raw - dark) / (bright - dark))) * 100);
}

export function lightMode(light, previous) {
    if (light === null) return "neutral";
    if (previous === "evening" && light < 34) return "evening";
    return light < 28 ? "evening" : "morning";
}

export function treeCommand(command) {
    const compact = command.normalize("NFC").toLowerCase().replace(/[\s\u200b]+/gu, "")
        .replace(/[.!?。！？]+$/u, "");
    if (/^(?:크리스마스)?트리모드(?:를)?(?:꺼(?:줘요?|주세요|주라)?|끄기|해제|종료)$/u.test(compact)) return "mode-off";
    if (/^(?:크리스마스)?트리모드(?:를)?(?:켜(?:줘요?|주세요|주라)?|켜기|시작(?:해줘)?)?$/u.test(compact)) return "mode-on";
    if (/^(?:스노우?볼(?:을)?(?:보여(?:줘요?|주세요)?|켜(?:줘요?|주세요)?)?|눈(?:을)?(?:좀)?내려(?:줘요?|주세요)?)$/u.test(compact)) return "snow";
    if (/^(?:(?:크리스마스)?트리(?:이벤트)?(?:를)?(?:좀)?(?:만들어(?:줘요?|주세요|주라|줄래|줄수있어)?|만들자|만들기|켜(?:줘요?|주세요|줄래)?|보여줘|시작(?:해줘)?)?|tree)$/u.test(compact)) return "tree";
    return null;
}

export function isTreeCommand(command) {
    return treeCommand(command) !== null;
}

export function deskMood({ tree, question, lighting, temp, humidity, counting }) {
    if (tree) return "tree";
    if (question) return "question";
    if (lighting === "evening") return "sleep";
    if (temp !== null && temp > 26) return "warm";
    if (temp !== null && temp < 20) return "cool";
    if (humidity !== null && humidity < 40) return "dry";
    if (humidity !== null && humidity > 60) return "humid";
    if (counting) return "focus";
    return lighting === "morning" ? "morning" : "idle";
}

export function clockText(milliseconds) {
    let seconds = Math.floor(milliseconds / 1000);
    const hours = Math.floor(seconds / 3600);
    seconds %= 3600;
    return [hours, Math.floor(seconds / 60), seconds % 60]
        .map((part) => String(part).padStart(2, "0")).join(":");
}
