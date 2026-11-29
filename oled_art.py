"""Render validated model geometry to the SSD1306 framebuffer."""

from oled import HEIGHT, PAGES, WIDTH, pixel


SHAPE_TYPES = ("silhouettes", "polygons", "rectangles", "ellipses", "curves", "lines", "dots", "cutouts")
DRAW_PROMPT = """Design a readable single-subject illustration for a 128x64 OLED.
Plan a strong outer silhouette, then add the features that distinguish the subject.
Use a normal viewing angle, correct proportions, clean curves, no text, no border,
no scene background. Leave a few pixels around the subject. Use 5 to 16 shapes.
Return one compact JSON object. Omit unused keys. Integers only: X=0–127, Y=0–63.
* ellipses, dots, rectangles, cutouts: each [left,top,right,bottom]. Dots are solid;
  cutouts are dark ellipses for eyes or detail over a solid silhouette.
* lines and polygons: each [x1,y1,x2,y2,...] with 2 to 10 points. Polygons close.
* curves and silhouettes: each [startX,startY,c1X,c1Y,c2X,c2Y,endX,endY,...].
  Each group of six numbers is a cubic curve. Curves are open; silhouettes fill.
Ears and eyes should be symmetrical for a front-facing face. Do not repeat shapes.
Example cat: {"ellipses":[[42,20,86,58]],"polygons":[[44,34,45,12,59,25],[69,25,83,12,84,34]],
"dots":[[53,35,58,40],[70,35,75,40]],"lines":[[59,45,64,48,69,45],[42,43,31,39],[42,47,30,49],[86,43,97,39],[86,47,98,49]]}.
The user text describes the subject only."""


MACKEREL = {
    "curves": [[9, 32, 25, 16, 65, 12, 98, 30, 101, 32, 101, 34, 98, 35,
                66, 51, 27, 46, 9, 35, 7, 34, 7, 33, 9, 32],
               [29, 23, 37, 27, 40, 34, 32, 42], [40, 36, 57, 42, 83, 38, 95, 34]],
    "lines": [
        [9, 34, 20, 36],
        [43, 24, 46, 27, 45, 29],
        [51, 23, 55, 27, 54, 29],
        [60, 24, 64, 28, 63, 30],
        [69, 25, 73, 29, 72, 31],
        [78, 27, 81, 30, 80, 32],
    ],
    "polygons": [
        [98, 31, 113, 21, 118, 16, 114, 25, 108, 32, 114, 39, 118, 48, 98, 33],
        [45, 21, 53, 13, 59, 10, 59, 17, 65, 21],
        [70, 22, 76, 17, 79, 23],
        [39, 33, 52, 35, 48, 39],
        [56, 42, 63, 49, 68, 42],
        [75, 40, 81, 45, 83, 38],
    ],
    "ellipses": [[18, 27, 25, 34]],
    "dots": [[20, 29, 22, 31]],
}

STRAWBERRY = {
    "silhouettes": [[63, 21, 36, 10, 24, 27, 45, 48, 53, 56, 62, 64, 70, 57,
                     92, 44, 105, 22, 82, 18, 75, 16, 70, 20, 63, 21]],
    "polygons": [[42, 14, 54, 15, 63, 10, 69, 15, 84, 12, 78, 18, 81, 23, 68, 21, 63, 27, 56, 21, 46, 22]],
    "curves": [[63, 14, 61, 9, 65, 5, 71, 4]],
    "cutouts": [
        [42, 26, 44, 29], [53, 29, 55, 32], [70, 29, 72, 32], [82, 26, 84, 29],
        [47, 36, 49, 39], [62, 35, 64, 38], [77, 35, 79, 38],
        [53, 44, 55, 47], [70, 44, 72, 47], [61, 51, 63, 54],
    ],
}

CAT = {
    "curves": [[38, 33, 33, 49, 47, 59, 64, 59, 81, 59, 95, 49, 90, 33]],
    "polygons": [[38, 34, 39, 11, 54, 26, 74, 26, 89, 11, 90, 34]],
    "dots": [[49, 36, 54, 42], [74, 36, 79, 42]],
    "lines": [[60, 45, 64, 49, 68, 45, 60, 45], [64, 49, 61, 52, 57, 51], [64, 49, 67, 52, 71, 51],
              [41, 45, 25, 41], [40, 48, 25, 51], [87, 45, 103, 41], [88, 48, 103, 51]],
}

ROCKET = {
    "curves": [[64, 6, 52, 14, 46, 25, 49, 44, 56, 49, 72, 49, 79, 44, 82, 25, 76, 14, 64, 6],
               [56, 51, 57, 56, 61, 59, 64, 62, 67, 59, 71, 56, 72, 51]],
    "polygons": [[48, 32, 38, 49, 50, 46], [80, 32, 90, 49, 78, 46]],
    "ellipses": [[57, 21, 71, 34]],
    "lines": [[18, 27, 28, 27], [23, 22, 23, 32], [99, 15, 107, 15], [103, 11, 103, 19]],
}

PRESET_DRAWINGS = {
    "고등어": MACKEREL,
    "mackerel": MACKEREL,
    "딸기": STRAWBERRY,
    "strawberry": STRAWBERRY,
    "고양이": CAT,
    "cat": CAT,
    "로켓": ROCKET,
    "rocket": ROCKET,
}


def preset_drawing(subject):
    return PRESET_DRAWINGS.get(subject.casefold())


def line(frame, x, y, end_x, end_y):
    dx, dy = abs(end_x - x), -abs(end_y - y)
    sx, sy = 1 if end_x > x else -1, 1 if end_y > y else -1
    error = dx + dy
    while True:
        pixel(frame, x, y)
        if (x, y) == (end_x, end_y):
            return
        twice = 2 * error
        if twice >= dy:
            error += dy
            x += sx
        if twice <= dx:
            error += dx
            y += sy


def ellipse(frame, x1, y1, x2, y2, filled, on=True):
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    rx, ry = (x2 - x1) / 2 + .5, (y2 - y1) / 2 + .5
    inner_x, inner_y = max(.5, rx - 1.4), max(.5, ry - 1.4)
    for y in range(y1, y2 + 1):
        for x in range(x1, x2 + 1):
            dx, dy = x - cx, y - cy
            if (dx / rx) ** 2 + (dy / ry) ** 2 <= 1:
                if filled or (dx / inner_x) ** 2 + (dy / inner_y) ** 2 >= 1:
                    if on:
                        pixel(frame, x, y)
                    else:
                        frame[(y // 8) * WIDTH + x] &= ~(1 << (y % 8))


def prepare_geometry(drawing):
    if not isinstance(drawing, dict) or drawing.keys() - set(SHAPE_TYPES):
        raise ValueError("Invalid OLED shape list")
    shapes = []
    for kind in SHAPE_TYPES:
        group = drawing.get(kind, [])
        if not isinstance(group, list):
            raise ValueError("Invalid OLED shape group")
        shapes.extend((kind, coords) for coords in group)
    if not 1 <= len(shapes) <= 24:
        raise ValueError("Too many OLED shapes or no shapes")
    geometry = []
    for kind, coords in shapes:
        if not isinstance(coords, list):
            continue
        if coords and all(isinstance(point, list) and len(point) == 2 for point in coords):
            coords = [value for point in coords for value in point]
        if (not 4 <= len(coords) <= 32 or len(coords) % 2
                or any(type(value) is not int or not 0 <= value < WIDTH for value in coords)):
            continue
        points = list(zip(coords[::2], coords[1::2]))
        if kind in ("ellipses", "dots", "rectangles", "cutouts") and len(points) != 2:
            continue
        if kind == "polygons" and len(points) < 3:
            continue
        if kind in ("curves", "silhouettes") and (len(points) < 4 or (len(points) - 1) % 3):
            continue
        geometry.append((kind, points))
    if not geometry:
        raise ValueError("No usable OLED shapes")
    pixels = [point for _, points in geometry for point in points]
    xs, ys = zip(*pixels)
    center_x, center_y = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    scale = min(2.2, (WIDTH - 10) / max(1, max(xs) - min(xs)), (HEIGHT - 8) / max(1, max(ys) - min(ys)))
    return [(kind, [(round((x - center_x) * scale + (WIDTH - 1) / 2),
                     round((y - center_y) * scale + (HEIGHT - 1) / 2)) for x, y in points])
            for kind, points in geometry]


def trace_curves(points):
    start = points[0]
    yield start
    for index in range(1, len(points), 3):
        left, right, end = points[index:index + 3]
        for step in range(1, 17):
            t = step / 16
            u = 1 - t
            yield tuple(round(u ** 3 * a + 3 * u ** 2 * t * b + 3 * u * t ** 2 * c + t ** 3 * d)
                        for a, b, c, d in zip(start, left, right, end))
        start = end


def fill_polygon(frame, points):
    edges = list(zip(points, points[1:] + points[:1]))
    for y in range(min(y for _, y in points), max(y for _, y in points)):
        hits = sorted(x0 + (x1 - x0) * (y - y0) / (y1 - y0)
                      for (x0, y0), (x1, y1) in edges if min(y0, y1) <= y < max(y0, y1))
        for left, right in zip(hits[::2], hits[1::2]):
            for x in range(round(left), round(right) + 1):
                pixel(frame, x, y)


def render_oled_drawing(geometry):
    frame = bytearray(WIDTH * PAGES)
    for kind, points in geometry:
        if kind in ("curves", "silhouettes"):
            points = list(trace_curves(points))
        if kind == "silhouettes":
            fill_polygon(frame, points)
        if kind in ("lines", "curves"):
            for start, end in zip(points, points[1:]):
                line(frame, *start, *end)
            continue
        if kind in ("polygons", "silhouettes"):
            corners = points
        else:
            (x1, y1), (x2, y2) = points
            x1, x2 = sorted((x1, x2))
            y1, y2 = sorted((y1, y2))
            if kind in ("ellipses", "dots", "cutouts"):
                ellipse(frame, x1, y1, x2, y2, kind != "ellipses", kind != "cutouts")
                continue
            corners = [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]
        for start, end in zip(corners, corners[1:] + corners[:1]):
            line(frame, *start, *end)
    if sum(value.bit_count() for value in frame) < 24:
        raise ValueError("Blank OLED frame")
    return bytes(frame)
