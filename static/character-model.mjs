const TURN = Math.PI * 2;
const CAMERA_DISTANCE = 96;
const LIGHTING = {
    neutral: { direction: [-.38, .57, .73], tint: [1, 1, 1], ambient: .47, strength: .59 },
    morning: { direction: [-.64, .58, .5], tint: [1.22, 1.08, .81], ambient: .51, strength: .67 },
    evening: { direction: [.52, .63, .57], tint: [.78, .91, 1.22], ambient: .39, strength: .64 },
};

function signedPower(value, exponent) {
    return Math.sign(value) * Math.abs(value) ** exponent;
}

function surface(exponent) {
    const rings = 8;
    const segments = 16;
    const vertices = [];
    const faces = [];
    for (let row = 0; row <= rings; row++) {
        const latitude = Math.PI * row / rings;
        const radius = Math.sin(latitude) ** exponent;
        for (let col = 0; col < segments; col++) {
            const longitude = TURN * col / segments;
            vertices.push([
                radius * signedPower(Math.cos(longitude), exponent),
                signedPower(Math.cos(latitude), exponent),
                radius * signedPower(Math.sin(longitude), exponent),
            ]);
        }
    }
    for (let row = 0; row < rings; row++) {
        for (let col = 0; col < segments; col++) {
            const next = (col + 1) % segments;
            const top = row * segments;
            const lower = top + segments;
            if (row === 0) faces.push([top + col, lower + next, lower + col]);
            else if (row === rings - 1) faces.push([top + col, top + next, lower + col]);
            else faces.push([top + col, top + next, lower + next, lower + col]);
        }
    }
    return { vertices, faces };
}

const round = surface(1);
const shell = surface(.31);

function rotation(pitch = 0, yaw = 0, roll = 0) {
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
    const [cr, sr] = [Math.cos(roll), Math.sin(roll)];
    return ([x, y, z]) => {
        const u = cr * x - sr * y;
        const v = sr * x + cr * y;
        const h = cp * v - sp * z;
        const d = sp * v + cp * z;
        return [cy * u + sy * d, h, -sy * u + cy * d];
    };
}

function joint(at, pitch = 0, yaw = 0, roll = 0) {
    const turn = rotation(pitch, yaw, roll);
    return position => turn(position).map((value, i) => value + at[i]);
}

function projection([x, y, z]) {
    const scale = CAMERA_DISTANCE / (CAMERA_DISTANCE - z);
    return [48 + x * scale, 31 - y * scale * .81];
}

function lightColor(color, intensity, tint) {
    const rgb = color.map((value, i) => Math.min(255, Math.round(value * intensity * tint[i])));
    return `rgb(${rgb.join(",")})`;
}

function addSurface(polygons, turn, lighting, mesh, color, center, radius, move, glow) {
    const points = mesh.vertices.map(vertex => {
        const local = vertex.map((value, i) => center[i] + value * radius[i]);
        return turn(move ? move(local) : local);
    });
    for (const face of mesh.faces) {
        const a = points[face[0]];
        const b = points[face[1]];
        const c = points[face[face.length - 1]];
        const [ux, uy, uz] = b.map((value, i) => value - a[i]);
        const [vx, vy, vz] = c.map((value, i) => value - a[i]);
        const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const [nx, ny, nz] = normal;
        if (nz * (CAMERA_DISTANCE - a[2]) - nx * a[0] - ny * a[1] <= 0) continue;
        const diffuse = normal.reduce((sum, value, i) => sum + value * lighting.direction[i], 0) / Math.hypot(...normal);
        const intensity = glow ? 1 : lighting.ambient + lighting.strength * Math.max(0, diffuse);
        const corners = face.map(i => points[i]);
        const depth = corners.reduce((sum, point) => sum + point[2], 0) / corners.length;
        polygons.push({ corners, depth, fill: lightColor(color, intensity, glow ? LIGHTING.neutral.tint : lighting.tint) });
    }
}

function robot(parts, pose) {
    const { time, asleep, blink, wave, head, strike } = pose;
    const mint = asleep ? [177, 166, 245] : [135, 222, 195];
    const dark = [38, 81, 96];
    const trim = [224, 246, 212];
    const gold = [255, 199, 108];
    const eye = asleep ? [219, 202, 255] : [173, 255, 212];
    parts.box(mint, [0, -12, 0], [12, 8, 7]);
    parts.box(dark, [0, -12, 7], [6.5, 3.3, 1]);
    for (let i = 0; i < 3; i++) {
        const height = 1.1 + .5 * Math.sin(time * 5 + i);
        parts.box(gold, [(i - 1) * 2.7, -12.5, 8.1], [.55, height, .45], undefined, true);
    }
    for (const side of [-1, 1]) {
        parts.box(mint, [side * 7, -22, 1.5], [5.2, 3.8, 6]);
        const hit = strike && side === (strike.x < 0 ? -1 : 1) ? strike.strength : 0;
        const arm = joint([side * 13.5, -8, 0], wave * .24 - hit * 1.1, 0, side * (.24 + (side > 0 ? wave : 0) + hit * .38));
        parts.ball(dark, [0, 0, 0], [3.6, 3.6, 3.6], arm);
        parts.box(mint, [0, -5.7, 0], [3.4, 5.4, 3.4], arm);
        parts.box(trim, [0, -10.5, .3], [2.9, 2.2, 3], arm);
        parts.ball(dark, [side * 17.8, 0, 0], [3.2, 4.5, 4.6], head);
        parts.ball(mint, [side * 19.6, 0, 0], [1.6, 3, 3.2], head);
    }
    parts.box(mint, [0, 0, 0], [18, 9.4, 9.7], head);
    parts.box(trim, [0, .25, 8.9], [15.2, 7.1, 1.4], head);
    parts.box([34, 52, 70], [0, .15, 10], [14.4, 6.25, 1.1], head);
    parts.box([96, 154, 165], [-4.2, 4.5, 11.1], [7.3, .44, .24], head);
    parts.box(mint, [0, 11, 0], [1, 3.2, 1], head);
    parts.ball(gold, [0, 14, 0], [2.15, 1.6, 2.1], head, true);
    for (const x of [-5.7, 5.7]) {
        parts.box(eye, [x, .5, 11.2], [blink ? 2.05 : 1.6, blink ? .42 : 1.85, .6], head, true);
        if (wave > .3) parts.ball([255, 151, 157], [x * 1.55, -2.7, 11.2], [1.3, .6, .46], head, true);
    }
    parts.ball(eye, [0, -2.9, 11.2], [1.25, .65, .45], head, true);
}

function astronaut(parts, pose) {
    const { asleep, blink, wave, head, strike } = pose;
    const suit = asleep ? [190, 186, 238] : [223, 227, 255];
    const blue = [104, 139, 192];
    const light = [170, 244, 252];
    parts.box(blue, [0, -9.5, -5], [12, 9.2, 5.5]);
    parts.box(suit, [0, -11.5, .2], [10.6, 8, 7.2]);
    parts.box(blue, [0, -12, 7.1], [4.9, 3.2, .9]);
    parts.ball([255, 198, 125], [-1.8, -12, 8], [1, 1, .5], undefined, true);
    parts.ball(light, [1.8, -12, 8], [1, 1, .5], undefined, true);
    for (const side of [-1, 1]) {
        parts.box(suit, [side * 6.6, -21.5, 1.5], [5.1, 4.3, 6.2]);
        parts.box(blue, [side * 6.6, -24, 2.5], [4.9, 1.2, 5.7]);
        const hit = strike && side === (strike.x < 0 ? -1 : 1) ? strike.strength : 0;
        const arm = joint([side * 11.2, -7.7, .4], -hit * 1.1, 0, side * (.31 + (side > 0 ? wave : 0) + hit * .38));
        parts.ball(suit, [0, -4.2, 0], [3.35, 6.05, 3.5], arm);
        parts.box(blue, [0, -8.3, 0], [2.85, 1.4, 2.85], arm);
        parts.ball([246, 219, 174], [0, -10.1, .2], [2.9, 2.5, 2.75], arm);
    }
    parts.ball(suit, [0, 0, 0], [16.3, 13, 12.4], head);
    parts.ball(blue, [0, .2, 6.6], [13.7, 9.8, 8.3], head);
    parts.ball([42, 64, 91], [0, 0, 7.7], [12.6, 8.75, 7.4], head);
    parts.ball([138, 184, 211], [-5.2, 5.8, 12.25], [4.7, .72, .55], head);
    for (const x of [-4.4, 4.4]) {
        parts.ball(light, [x, .15, 14.9], [blink ? 1.95 : 1.2, blink ? .4 : 1.55, .55], head, true);
    }
    parts.ball(light, [0, -2.7, 15], [1.1, .52, .45], head, true);
}

function sprout(parts, pose) {
    const { time, blink, wave, head, strike } = pose;
    const clay = [243, 143, 105];
    const rim = [255, 172, 129];
    const soil = [108, 68, 51];
    const leaf = [121, 206, 91];
    const stem = [167, 219, 103];
    const eye = [89, 46, 40];
    for (const side of [-1, 1]) {
        parts.box(soil, [side * 7, -22, 2.5], [5, 3.8, 6]);
        const hit = strike && side === (strike.x < 0 ? -1 : 1) ? strike.strength : 0;
        const arm = joint([side * 12.5, -8, 0], -hit * 1.1, 0, side * (.32 + (side > 0 ? wave : 0) + hit * .38));
        parts.ball(leaf, [0, -3.8, 0], [3.1, 5.5, 3.1], arm);
        const branch = joint([side * 8.5, 13.5, 0], .1, side * .15,
            side * (.48 + .12 * Math.sin(time * 2.8)));
        const plant = position => head(branch(position));
        parts.ball(leaf, [0, 0, 0], [10.3, 4.1, 2.3], plant);
        parts.ball(stem, [0, -.2, 2], [7.8, .55, .55], plant);
        parts.ball(eye, [side * 5, -6.9, 9.65], [blink ? 1.7 : 1.25, blink ? .42 : 1.7, .6], undefined, true);
        parts.ball([255, 186, 142], [side * 7.4, -9.25, 9.25], [1.55, .75, .6], undefined, true);
    }
    parts.box(clay, [0, -10.2, 0], [12, 9, 9.7]);
    parts.box(rim, [0, -3.4, 0], [14, 2.75, 10.5]);
    parts.ball(soil, [0, -.9, 0], [11.5, 1.05, 8]);
    parts.ball(eye, [0, -10.25, 9.7], [1.38, .78, .56], undefined, true);
    parts.ball(stem, [-.9, 6.3, 0], [1.8, 8.7, 1.5], head);
}

export function drawCharacterModel(ctx, pet, scene, time, sceneTime, look, mode = "neutral", strike = null) {
    const asleep = scene === "sleep";
    const greeting = scene === "greeting";
    const wave = greeting ? Math.max(0, Math.min(1, sceneTime * 5, (2.2 - sceneTime) * 5)) *
        (2.05 + .28 * Math.sin(sceneTime * 13)) : 0;
    const dance = strike && !strike.still ? strike.strength : 0;
    const beat = strike ? Math.sin((strike.age * 3.1 + .15) * TURN) : 0;
    const side = strike ? (strike.key % 2 ? 1 : -1) : 0;
    const sway = dance * (side * .18 + beat * .14);
    const yaw = .36 * Math.sin(time * 1.3) + look.x * .58 + dance * (strike?.x ?? 0) * .55;
    const pitch = -.12 + .075 * Math.sin(time * 1.7) + look.y * .22 - dance * (.12 + .12 * beat);
    const turn = rotation(pitch, yaw, .05 * Math.sin(time * 1.2) + sway);
    const bob = (asleep ? .35 : 1.05) * Math.sin(time * 2.4) + Math.abs(beat) * dance * 6.4;
    const root = position => {
        const [x, y, z] = turn(position);
        return [x + sway * 27, y + bob, z];
    };
    const head = joint([0, pet === "sprout" ? 0 : pet === "astronaut" ? 8 : 8.8, .6],
        (asleep ? .23 : .03) + look.y * .14 - wave * .07,
        look.x * .17 + Math.sin(time * 1.45) * .13 + (strike ? strike.x * strike.strength * .38 : 0),
        wave * -.065 - sway * .55);
    const polygons = [];
    const lighting = LIGHTING[mode];
    const parts = {
        ball: (color, center, radius, move, glow) => addSurface(polygons, root, lighting, round, color, center, radius, move, glow),
        box: (color, center, radius, move, glow) => addSurface(polygons, root, lighting, shell, color, center, radius, move, glow),
    };
    const drawModel = { robot, astronaut, sprout }[pet];
    drawModel(parts, { time, asleep, blink: asleep || time % 5.1 > 4.88, wave, head, strike });

    ctx.beginPath();
    ctx.ellipse(48 + sway * 16, 54.5, 26 - dance * 3, 3.5 - dance * .6, 0, 0, TURN);
    ctx.fillStyle = "#324d5e";
    ctx.fill();
    if (pet === "astronaut") {
        for (const [i, x, y] of [[0, 21, 13], [1, 73, 16], [2, 79, 33], [3, 18, 36]]) {
            const size = 1.25 + .5 * Math.sin(time * 2 + i);
            ctx.fillStyle = "#e8d7a8";
            ctx.fillRect(x - size, y - .4, size * 2, .8);
            ctx.fillRect(x - .45, y - size, .9, size * 2);
        }
    }
    polygons.sort((a, b) => a.depth - b.depth);
    for (const { corners, fill } of polygons) {
        ctx.beginPath();
        for (const [index, vertex] of corners.entries()) {
            const point = projection(vertex);
            if (index === 0) ctx.moveTo(...point);
            else ctx.lineTo(...point);
        }
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        // Subpixel outlines close antialiasing seams between adjacent polygons.
        ctx.lineWidth = .3;
        ctx.strokeStyle = fill;
        ctx.stroke();
    }
}
