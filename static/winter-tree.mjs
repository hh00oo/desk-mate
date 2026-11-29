const width = 96;
const height = 62;
const turn = 2 * Math.PI;
const clamp = value => Math.min(1, Math.max(0, value));
const random = seed => {
    const value = Math.sin(seed * 172.91 + .68) * 41931.13;
    return value - Math.floor(value);
};

const needles = Array.from({ length: 4650 }, (_, i) => {
    const h = .035 + .947 * random(i * 7 + 1) ** 1.36;
    const tier = (h * 8.8) % 1;
    const envelope = 25 * (1 - h) ** .82 * (.64 + .36 * (1 - tier) ** .75);
    const angle = (Math.floor(random(i * 7 + 2) * 18) / 18 + Math.floor(h * 9) * .062 + (random(i * 7 + 3) - .5) * .083) * turn;
    const radius = envelope * (.36 + .64 * random(i * 7 + 4) ** .47);
    return [Math.cos(angle) * radius, h, Math.sin(angle) * radius, random(i * 7 + 5), radius / envelope];
});
const baubles = Array.from({ length: 37 }, (_, i) => {
    const h = .1 + .77 * random(i * 6 + 117);
    const radius = 24.6 * (1 - h) ** .82 * (.73 + .27 * (1 - (h * 8.8) % 1) ** .75);
    const angle = i * 2.399;
    return [radius * Math.cos(angle), h, radius * Math.sin(angle), i];
});
const ribbon = Array.from({ length: 240 }, (_, i) => {
    const h = .09 + .84 * i / 239;
    const radius = 24.4 * (1 - h) ** .86 + .9;
    const angle = h * turn * 4.65;
    return [radius * Math.cos(angle), h, radius * Math.sin(angle), i];
});
const fall = Array.from({ length: 140 }, (_, i) => [random(i * 3 + 3101), random(i * 3 + 3102), random(i * 3 + 3103)]);
const lights = ["#ffb4a3", "#f2ce81", "#b9e0ff", "#ff888e", "#d9f4cc"];

function ellipse(ctx, x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, turn);
    ctx.fillStyle = color;
    ctx.fill();
}

function snowField(ctx, time) {
    for (let i = 0; i < 140; i++) {
        const x = random(i * 3 + 2401) * width;
        const y = random(i * 3 + 2402) * 47;
        const twinkle = .14 + .52 * random(i * 3 + 2403) + .08 * Math.sin(time * 1.9 + i);
        ctx.fillStyle = `rgba(157,197,224,${twinkle})`;
        ctx.fillRect(x, y, .79, .73);
    }
    for (let y = -7; y <= 7; y++) {
        for (let x = -9; x <= 8; x++) {
            if ((x / 9) ** 2 + (y / 7) ** 2 > 1 || ((x - 4) / 8.2) ** 2 + ((y + 2) / 6.6) ** 2 < 1) continue;
            ctx.fillStyle = x < -5 ? "#b3cfec" : "#e5e9eb";
            ctx.fillRect(19 + x, 13 + y, 1, 1);
        }
    }
    ctx.beginPath();
    ctx.moveTo(0, 49);
    ctx.quadraticCurveTo(21, 38, 44, 49);
    ctx.quadraticCurveTo(72, 42, 96, 46);
    ctx.lineTo(96, 61);
    ctx.lineTo(0, 61);
    ctx.fillStyle = "#132d42";
    ctx.fill();
    for (const [x, y, size] of [[7, 47, 8], [26, 47, 5], [70, 47, 6], [83, 49, 11], [90, 46, 6]]) {
        ctx.fillStyle = "#284757";
        for (let layer = 0; layer < 3; layer++) {
            const top = y - size + layer * size / 4;
            const spread = (layer + 2) * size * .09;
            ctx.beginPath();
            ctx.moveTo(x, top);
            ctx.lineTo(x - spread, top + size * .53);
            ctx.lineTo(x + spread, top + size * .53);
            ctx.fill();
        }
    }
    ellipse(ctx, 48, 53.6, 43, 6.5, "#31516a");
    ellipse(ctx, 48, 52.4, 34, 3.4, "#8db3c3");
    ellipse(ctx, 47, 51.6, 27, 1.6, "#cfe1db");
    ellipse(ctx, 49, 53.5, 19, 1.8, "#52798b");
}

export function drawWinterTree(ctx, time, growth, lit) {
    snowField(ctx, time);
    const yaw = time * .45 + .54;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const center = 49;
    const heightAt = 52;
    const depth = new Float32Array(width * height).fill(-100);
    const project = ([x, h, z]) => {
        const front = z * c - x * s;
        const perspective = 106 / (106 - front);
        return [Math.round(center + (x * c + z * s) * perspective),
            Math.round(heightAt - 42 * h * perspective + front * .11), front];
    };
    const mark = (x, y, front, color) => {
        if (x < 0 || x >= width || y < 0 || y >= height) return;
        const index = y * width + x;
        if (front < depth[index]) return;
        depth[index] = front;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
    };
    for (let y = 52; y >= Math.max(45, 52 - 46 * growth); y--) {
        ctx.fillStyle = "#997052";
        ctx.fillRect(center - 2, y, 5, 1);
        ctx.fillStyle = "#c2a17d";
        ctx.fillRect(center - 2, y, 1, 1);
    }
    for (const needle of needles) {
        const [, h, , fleck, edge] = needle;
        if (h + .065 * fleck > growth + .06) continue;
        const [x, y, front] = project(needle);
        const rim = h > growth - .085;
        const light = clamp(.29 + fleck * .43 + edge * .22 + .17 * front / 20 - .16 * (x - center) / 26);
        const snow = fleck > .86 && edge > .71;
        const color = rim ? "#d9eee6" : snow ? `rgb(${105 + 80 * light},${157 + 75 * light},${153 + 82 * light})`
            : `rgb(${24 + 87 * light},${76 + 145 * light},${68 + 105 * light})`;
        mark(x, y, front, color);
    }
    for (const item of ribbon) {
        if (item[1] > growth - .1) continue;
        const [x, y, front] = project(item);
        mark(x, y, front + .4, item[3] % 5 ? "#e8bc7b" : "#fff1b7");
    }
    for (const item of baubles) {
        if (item[1] > growth - .13) continue;
        const [x, y, front] = project(item);
        const color = lights[item[3] % lights.length];
        mark(x, y, front + .62, color);
        if (Math.sin(time * 2.6 + item[3]) > .25) {
            mark(x - 1, y, front + .52, color);
            mark(x, y - 1, front + .57, "#fff0c9");
        }
    }
    if (growth >= .95 && lit) {
        const ray = .52 + .35 * Math.sin(time * 3);
        ellipse(ctx, center, 8.5, 7.5, 5.3, "#b78a4e30");
        ellipse(ctx, center, 8.5, 4.6, 3.5, "#f2cc754e");
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
            const angle = i * turn / 10 - turn / 4;
            const radius = i % 2 ? 1.5 : 4.6 + ray;
            ctx.lineTo(center + radius * Math.cos(angle), 8.5 + radius * .85 * Math.sin(angle));
        }
        ctx.closePath();
        ctx.fillStyle = "#ffe293";
        ctx.fill();
        ellipse(ctx, center, 8.5, 1.25, .88, "#fff8df");
        for (const [x, y, w, color] of [[23, 48, 7, "#a85d67"], [30, 51, 6, "#447b95"], [65, 50, 7, "#a26850"], [72, 48, 5, "#597f73"]]) {
            ctx.fillStyle = color;
            ctx.fillRect(x, y, w, 4);
            ctx.fillStyle = "#efd39a";
            ctx.fillRect(x + w * .46, y - .6, .75, 4.7);
            ctx.fillRect(x, y + .8, w, .75);
        }
    }
    for (const [across, offset, size] of fall) {
        const x = (across * 104 + Math.sin(time * .9 + offset * 17) * (2 + size * 3) + 5 * time % 104 + 104) % 104 - 4;
        const y = (offset * 63 + time * (2 + size * 9)) % 63;
        ctx.fillStyle = size > .77 ? "#e6f5f7" : "#9fbdce98";
        ctx.fillRect(x, y, size > .77 ? 1.16 : .8, size > .77 ? 1.5 : .86);
    }
}
