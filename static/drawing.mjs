const palettes = {
    berry: ["#20132b", "#542446", "#ff6483", "#fe9e9b", "#8df2ab", "#ffe0a0"],
    water: ["#0a1d2c", "#1b3d50", "#6fcae7", "#d2f5ff", "#86e6ce", "#ffcf7b"],
    space: ["#11172d", "#382f59", "#abafff", "#e8eeff", "#84e3e0", "#ffd48a"],
    sand: ["#1b1927", "#4d3544", "#ffac87", "#ffe7c7", "#fdadac", "#fff2b1"],
};

export function paintDrawing(canvas, geometry, subject) {
    const palette = /딸기|strawberry|하트/u.test(subject) ? palettes.berry
        : /고등어|mackerel|물고기|바다/u.test(subject) ? palettes.water
        : /로켓|우주|별|rocket/u.test(subject) ? palettes.space : palettes.sand;
    const [dark, halo, body, outline, accent, detail] = palette;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(canvas.width / 128, 0, 0, canvas.height / 64, 0, 0);
    const background = ctx.createRadialGradient(64, 30, 4, 64, 30, 75);
    background.addColorStop(0, halo);
    background.addColorStop(1, dark);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 128, 64);
    for (const [x, y] of [[13, 17], [20, 47], [107, 12], [112, 39], [100, 54]]) {
        ctx.fillStyle = `${outline}44`;
        ctx.fillRect(x - 1.35, y - .21, 2.7, .42);
        ctx.fillRect(x - .21, y - 1.35, .42, 2.7);
    }
    const material = ctx.createLinearGradient(29, 7, 91, 56);
    material.addColorStop(0, outline);
    material.addColorStop(.3, body);
    material.addColorStop(1, halo);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const [kind, points] of geometry) {
        ctx.beginPath();
        const [[ax, ay], [bx, by]] = points;
        const narrow = kind === "lines";
        let fill;
        switch (kind) {
            case "ellipses":
            case "dots":
            case "cutouts":
                ctx.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2 + .2,
                    Math.abs(by - ay) / 2 + .2, 0, 0, Math.PI * 2);
                fill = kind === "ellipses" ? `${accent}55` : kind === "cutouts" ? `${dark}cc` : detail;
                break;
            case "rectangles":
                ctx.roundRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), .8);
                fill = `${accent}42`;
                break;
            default:
                ctx.moveTo(ax, ay);
                if (kind === "curves" || kind === "silhouettes") {
                    for (let i = 1; i < points.length; i += 3) ctx.bezierCurveTo(...points[i], ...points[i + 1], ...points[i + 2]);
                } else {
                    for (const point of points.slice(1)) ctx.lineTo(...point);
                }
                if (kind === "silhouettes" || kind === "polygons") {
                    ctx.closePath();
                    fill = kind === "silhouettes" ? material : `${accent}aa`;
                }
        }
        if (fill) {
            ctx.fillStyle = fill;
            ctx.fill();
        }
        if (kind !== "dots" && kind !== "cutouts") {
            ctx.strokeStyle = narrow ? accent : outline;
            ctx.lineWidth = narrow ? .68 : 1.14;
            ctx.stroke();
        }
    }
}
