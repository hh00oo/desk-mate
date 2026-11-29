"""Short melodies for the browser and arrangements for the Pi piezo buzzers."""

MUSIC_PROMPT = """Compose an original 6–16-note monophonic melody that fits the user's mood.
Output compact JSON such as {"notes":[[60,240],[64,240],[67,480],[0,160],[65,240],[60,520]]}.
Each pair is MIDI pitch 48–84 (0 is a rest) and duration 120–800 milliseconds.
Use recognizable phrases, a variety of pitches, and a resolved ending. No words or code."""

TWINKLE_BEAT_MS = 340
TWINKLE_BARS = (
    ((72, 72, 79, 79), (60, 76)), ((81, 81, 79), (65, 72)),
    ((77, 77, 76, 76), (65, 81)), ((74, 74, 72), (67, 83)),
    ((79, 79, 77, 77), (60, 76)), ((76, 76, 74), (67, 83)),
    ((79, 79, 77, 77), (60, 76)), ((76, 76, 74), (67, 83)),
    ((72, 72, 79, 79), (60, 76)), ((81, 81, 79), (65, 72)),
    ((77, 77, 76, 76), (65, 81)), ((74, 74, 72), (67, 83)),
)
TWINKLE_MELODY = tuple(
    (pitch, TWINKLE_BEAT_MS * (2 if len(notes) == 3 and index == 2 else 1))
    for notes, _ in TWINKLE_BARS for index, pitch in enumerate(notes)
)

PRESETS = {
    "twinkle-trio": ("반짝반짝 작은 별", TWINKLE_MELODY),
    "airplane-song": ("떴다 떴다 비행기", (
        (64, 330), (62, 330), (60, 330), (62, 330), (64, 330), (64, 330), (64, 660),
        (62, 330), (62, 330), (62, 660), (64, 330), (67, 330), (67, 660),
        (64, 330), (62, 330), (60, 330), (62, 330), (64, 330), (64, 330), (64, 330), (64, 330),
        (62, 330), (62, 330), (64, 330), (62, 330), (60, 990),
    )),
    "carol": ("징글벨", (
        (64, 240), (64, 240), (64, 480), (64, 240), (64, 240), (64, 480),
        (64, 240), (67, 240), (60, 240), (62, 240), (64, 720), (0, 240),
        (65, 240), (65, 240), (65, 240), (65, 240), (65, 240), (64, 240), (64, 240),
        (64, 120), (64, 120), (62, 240), (62, 240), (64, 240), (62, 480), (67, 480),
    )),
    "classical": ("환희의 송가", (
        (64, 280), (64, 280), (65, 280), (67, 280), (67, 280), (65, 280), (64, 280), (62, 280),
        (60, 280), (60, 280), (62, 280), (64, 280), (64, 420), (62, 140), (62, 560),
        (64, 280), (64, 280), (65, 280), (67, 280), (67, 280), (65, 280), (64, 280), (62, 280),
        (60, 280), (60, 280), (62, 280), (64, 280), (62, 420), (60, 140), (60, 700),
    )),
}

# Bass and harmony notes for each four-beat bar of the C-major melody.
AIRPLANE_BAR_MS = 4 * 330
AIRPLANE_BACKING = ((48, 55), (48, 55), (55, 59), (48, 55),
                    (48, 55), (48, 55), (55, 59), (48, 55))


def parse_melody(plan):
    notes = plan.get("notes") if isinstance(plan, dict) else None
    if not isinstance(notes, list) or not 4 <= len(notes) <= 24:
        raise ValueError("Invalid melody length")
    result = []
    for pair in notes:
        if not isinstance(pair, list) or len(pair) != 2 or any(type(value) is not int for value in pair):
            raise ValueError("Invalid melody note")
        pitch, milliseconds = pair
        if (pitch != 0 and not 48 <= pitch <= 84) or not 120 <= milliseconds <= 800:
            raise ValueError("Melody note out of range")
        result.append((pitch, milliseconds))
    if sum(duration for _, duration in result) > 12_000 or len({pitch for pitch, _ in result if pitch}) < 2:
        raise ValueError("Melody has no variety or exceeds 12 seconds")
    return result


def pitch_frequency(pitch):
    return 440 * 2 ** ((pitch - 69) / 12) if pitch else 0


def buzzer_notes(notes):
    return [(pitch_frequency(pitch), milliseconds / 1000) for pitch, milliseconds in notes]


def articulated_frames(notes):
    for pitches, duration in notes:
        yield pitches, duration * 0.8
        yield (0,) * len(pitches), duration * 0.2


TREE_STAR_BEAT = 4
TREE_STAR_TONES = (81, 86, 91)


def tree_star_notes(beat_seconds):
    return [(pitch_frequency(pitch), beat_seconds / len(TREE_STAR_TONES)) for pitch in TREE_STAR_TONES]


def tree_event_frames(notes):
    for index, (note, beat_seconds) in enumerate(notes):
        bass = pitch_frequency(60 if index < 9 else 55) if note and index % 2 == 0 else 0
        if index == TREE_STAR_BEAT:
            for step, (tone, duration) in enumerate(tree_star_notes(beat_seconds)):
                yield (note, bass, tone), duration * .8
                yield (note, bass, 0) if step + 1 < len(TREE_STAR_TONES) else (0, 0, 0), duration * .2
        else:
            yield from articulated_frames([((note, bass, 0), beat_seconds)])


def long_tree_carol():
    return buzzer_notes(PRESETS["carol"][1] * 3)


def twinkle_frames():
    beat = TWINKLE_BEAT_MS / 1000
    elapsed_beats = 0
    for pitch, duration in TWINKLE_MELODY:
        beats = duration // TWINKLE_BEAT_MS
        if elapsed_beats < 6:
            voice = elapsed_beats // 2
            frequencies = [0, 0, 0]
            frequencies[voice] = pitch_frequency(pitch - 12 if voice == 1 else pitch)
            yield from articulated_frames([(tuple(frequencies), beats * beat)])
        else:
            lead = pitch_frequency(pitch)
            for offset in range(beats):
                position = elapsed_beats + offset
                bar = position // 4
                bass_pitch, harmony_pitch = TWINKLE_BARS[bar][1]
                bass = pitch_frequency(bass_pitch)
                harmony = pitch_frequency(harmony_pitch)
                if position >= 46:
                    bass, harmony = pitch_frequency(60), pitch_frequency(79)
                yield (lead, bass, 0), beat * .38
                yield (lead, bass, harmony), beat * .18
                yield (lead, 0, harmony), beat * .26
                yield (lead if offset + 1 < beats else 0, 0, 0), beat * .18
        elapsed_beats += beats


def buzzer_arrangement(kind, melody):
    if kind == "twinkle-trio":
        return list(twinkle_frames())
    if kind == "airplane-song":
        notes = []
        elapsed = 0
        for pitch, duration in melody:
            backing = AIRPLANE_BACKING[elapsed // AIRPLANE_BAR_MS] if pitch else (0, 0)
            notes.append((tuple(pitch_frequency(note) for note in (pitch, *backing)), duration / 1000))
            elapsed += duration
        return list(articulated_frames(notes))
    return None
