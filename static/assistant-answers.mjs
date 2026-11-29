import { solveEquation } from "./question-ocr.mjs";
import { answerArithmetic } from "./arithmetic.mjs";

const seoulTime = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit", hourCycle: "h23",
});
const seoulDate = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", weekday: "long",
});

export function currentTimeAnswer(question, now = new Date()) {
    const phrase = question.normalize("NFC").toLowerCase().replace(/[\s?!.,。？！]+/gu, "")
        .replace(/^(?:(?:지금|현재)(?:은|는|이)?|(?:한국|서울|kst)(?:(?:시간|시각)?기준)?(?:으로|은|는)?)+/u, "")
        .replace(/(?:좀)?(?:알려|말해|얘기해|보여|답해)(?:줘(?:요|라)?|주라|주세요|달라(?:고)?|줄래(?:요)?|주실래요|줄수있어(?:요)?|봐)?$/u, "")
        .replace(/(?:알수있어(?:요)?|좀)$/u, "");
    const hour = /^(?:(?:시간|시각)(?:이|은|는|을|를)?)?몇시(?:몇분)?(?:야|에요|예요|니|냐|인지(?:요)?|인데|인가(?:요)?|입니까|일까(?:요)?|죠|지|임)?$/u;
    const clock = /^(?:시간|시각)(?:이|은|는|을|를)?(?:뭐(?:야|예요|에요)?|어떻게(?:돼(?:요)?|되(?:나요|죠))|어찌돼(?:요)?|얼마야)?$/u;
    return hour.test(phrase) || clock.test(phrase) ? `지금 한국 시각은 ${seoulTime.format(now)}예요.` : null;
}

export function localAnswer(question, { now = new Date(), climate, lastClimate, light } = {}) {
    const arithmetic = answerArithmetic(question);
    if (arithmetic !== null) return arithmetic;
    const currentTime = currentTimeAnswer(question, now);
    if (currentTime) return currentTime;
    const compact = question.replace(/[\s?!.,。]+/g, "").toLowerCase();
    if (/^(오늘(날짜(알려줘|알려주세요|가뭐야)?|며칠(이야|이에요|인가요)?|몇일이야|무슨요일(이야|이에요)?)|날짜알려줘)$/.test(compact)) {
        return `오늘은 한국 기준 ${seoulDate.format(now)}이에요.`;
    }
    if (/^(?:지금|현재|책상)*(?:온습도|온도|습도)(?:는|가)?(?:뭐야|몇이야|얼마(?:야|예요|인가요)|알려줘|알려주세요)?$/.test(compact)) {
        if (climate) return `책상 온도는 ${climate.temp.toFixed(1)} °C, 습도는 ${climate.humidity.toFixed(0)}%예요.`;
        if (lastClimate) {
            return `마지막 측정값은 ${lastClimate.temp.toFixed(1)} °C, ${lastClimate.humidity.toFixed(0)}%예요. ${lastClimate.age}초 전에 측정했어요.`;
        }
        return "아직 책상 온습도 센서에서 받은 값이 없어요.";
    }
    if (/^(지금|현재|책상)?(밝기|조도)(는|뭐야|몇이야|얼마야|알려줘|알려주세요)?$/.test(compact)) {
        return light == null ? "아직 조도 센서에서 받은 값이 없어요." : `책상 상대 밝기는 ${light}%예요.`;
    }
    const equation = question.replace(/(?:을|를)?\s*(?:풀어\s*줘|풀어\s*주세요|풀어)[.!?]*$/u, "").trim();
    const result = solveEquation(equation);
    return result.status === "answered" ? result.answer : null;
}

export function oledCommand(question) {
    const text = question.normalize("NFC").trim().replace(/[.!?。！？]+$/u, "").trimEnd();
    const destination = /^(?:(웹|브라우저)\s*화면|(?:oled|오엘이디)(?:\s*화면)?|화면)(?:(?:으로|에|로)\s*|\s+(?:(?:으로|에|로)\s+)?)/iu.exec(text);
    const request = /\s*(?:좀\s*)?(그려|만들어|띄워|보여)\s*(?:줘(?:요|라)?|주라|주세요|달라(?:고)?|줄래(?:요)?|줄\s*수\s*있어(?:요)?|봐)?$/u.exec(text);
    let subject = text.slice(destination?.[0].length ?? 0, request?.index ?? text.length).trim();
    subject = subject.replace(/\s+좀$/u, "");
    const particle = /([가-힣])([을를])$/u.exec(subject);
    if (particle && ((particle[1].charCodeAt(0) - 0xac00) % 28 !== 0) === (particle[2] === "을")) {
        subject = subject.slice(0, -1);
    }
    subject = subject.replace(/^(딸기|고등어)\s*그림$/u, "$1");
    if (!subject) return null;
    const object = /^(?:고양이|강아지|로봇|우주인|로켓|별|하트|눈사람|고등어|mackerel|딸기|strawberry)$/iu.test(subject);
    if ((destination && (request || object)) || request?.[1] === "그려" || (request?.[1] === "만들어" && object)) {
        return { subject, onScreen: Boolean(destination?.[1]) };
    }
    return null;
}

export function musicCommand(question) {
    const text = question.normalize("NFC").replace(/[\s.!?。！？"'“”‘’〈〉「」]+/gu, "");
    const action = /(불러|들려|틀어|재생해|연주해|작곡해|만들어)(?:줘(?:요|라)?|주라|주세요|줄래(?:요)?|줄수있어(?:요)?)?$/u.exec(text);
    const compose = action?.[1] === "작곡해" || action?.[1] === "만들어";
    const title = text.slice(0, action?.index ?? text.length);
    if (!compose && (action || /^(?:동요)?반짝반짝/u.test(title)) &&
        /^(?:동요)?(?:반짝반짝(?:작은별)?|작은별)(?:노래|동요)?(?:을|를|도)?(?:좀)?$/u.test(title)) {
        return "twinkle-trio";
    }
    if (!compose && (action || /^(?:동요|떴다|떳다)/u.test(title)) &&
        /^(?:동요)?(?:(?:떴다|떳다){2}(?:비행기)?|비행기)(?:노래|동요)?(?:을|를|도)?(?:좀)?$/u.test(title)) {
        return "airplane-song";
    }
    if (!action) return null;
    if (compose) {
        return /(?:캐[럴롤]|클래식|멜로디|음악|노래|자장가|왈츠|곡)/u.test(text) ? "compose" : null;
    }
    if (/(?:캐[럴롤]|징글벨|크리스마스노래)/u.test(text)) return "carol";
    if (/(?:클래식|고전음악|베토벤|환희의송가)/u.test(text)) return "classical";
    return /(?:멜로디|음악|노래|자장가|왈츠|행진곡)/u.test(text) ? "compose" : null;
}

export function ledCommand(question) {
    const text = question.normalize("NFC").toLowerCase().replace(/[\s.!?。！？]+/gu, "");
    if (!/(?:led|엘이디|칠색전구|7색전구)/u.test(text)) return null;
    if (/(?:꺼|끄기)(?:줘요?|주세요|줄래)?$/u.test(text)) return "off";
    if (/(?:빨간색|파란색|초록색|보라색|흰색|노란색|분홍색|빨강|파랑|초록|보라|하얀색|주황)/u.test(text) &&
        /(?:켜|바꿔|해)(?:줘요?|주세요|줄래)?$/u.test(text)) return "specific";
    if (/(?:바꿔|돌려|켜|테스트해|테스트)(?:줘요?|주세요|줄래)?$/u.test(text)) return "cycle";
    return null;
}
