// Speed, pitch and reverb, then the equalizer. Changes are heard while a song plays.
//
// Changing the pitch is done by reading the song faster or slower (as a tape would), and changing
// the speed alone by overlapping short pieces of it (WSOLA). The two together give any mix.
#include "audio.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <numbers>

static constexpr float PI = std::numbers::pi_v<float>;
static std::atomic<float> speed_now{1}, tape_now{1}, pitch_now{0}, reverb_now{0}, bass_now{0};
static std::array<std::atomic<float>, 5> gains_now{};
/// Counts changes; every playing song sees it and works its filters out again.
static std::atomic<uint32_t> changes{0};

void set_effects(float speed, float tape, float pitch, float reverb, float bass) {
    auto within = [](float v, float low, float high, float usual) { return std::isfinite(v) ? std::clamp(v, low, high) : usual; };
    speed_now = within(speed, .5f, 2, 1);
    tape_now = within(tape, .5f, 2, 1);
    pitch_now = within(pitch, -12, 12, 0);
    reverb_now = within(reverb, 0, 1, 0);
    bass_now = within(bass, 0, 12, 0);
    changes++;
}
void set_equalizer(const float (&gains)[5]) {
    for (int i = 0; i < 5; i++) gains_now[i] = std::isfinite(gains[i]) ? std::clamp(gains[i], -12.f, 12.f) : 0;
    changes++;
}

// From here on sums may be reordered, which lets the compiler do several at once.
#pragma float_control(precise, off)

namespace {
constexpr size_t TAPS = 32, PHASES = 256, BACK = TAPS / 2 - 1;

/// Windowed-sinc reading of the song at any rate, without the harsh tones plain interpolation adds.
struct Tape {
    float rate;
    std::vector<float> table;
    explicit Tape(float rate) : rate(rate) {
        const float cut = std::min(1 / rate, 1.f) * .96f;
        table.reserve((PHASES + 1) * TAPS);
        for (size_t phase = 0; phase <= PHASES; phase++) {
            float sum = 0;
            for (size_t tap = 0; tap < TAPS; tap++) {
                const float x = (float)tap - (float)BACK - (float)phase / PHASES;
                const float sinc = std::abs(x) < 1e-6f ? cut : std::sin(PI * x * cut) / (PI * x);
                const float window = .5f + .5f * std::cos(2 * PI * x / TAPS);
                table.push_back(std::abs(x) < TAPS / 2.f ? sinc * window : 0);
                sum += table.back();
            }
            for (size_t tap = 0; tap < TAPS; tap++) table[phase * TAPS + tap] /= sum;
        }
    }
};

/// One channel of the classic Schroeder-Moorer room: eight damped echoes, then four smearing filters.
struct Room {
    struct Line {
        std::vector<float> held;
        size_t at = 0;
        float low = 0;
    };
    std::vector<Line> combs, passes;
    Room(unsigned rate, unsigned channel) {
        auto line = [&](size_t n) { return Line{std::vector<float>((n + 23 * (channel % 2)) * rate / 44100 + 1)}; };
        for (size_t n : {1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617}) combs.push_back(line(n));
        for (size_t n : {556, 441, 341, 225}) passes.push_back(line(n));
    }
    float next(float x) {
        float out = 0;
        for (auto &l : combs) {
            const float y = l.held[l.at];
            l.low = y * .7f + l.low * .3f;
            l.held[l.at] = x * .015f + l.low * .89f;
            if (++l.at == l.held.size()) l.at = 0;
            out += y;
        }
        for (auto &l : passes) {
            const float held = l.held[l.at];
            l.held[l.at] = out + held * .5f;
            if (++l.at == l.held.size()) l.at = 0;
            out = held - out;
        }
        return out;
    }
};

class Effects : public Source {
    std::unique_ptr<Source> inner;
    size_t c;
    /// Frames read from the song and still needed, and how many came before them.
    std::vector<float> song;
    size_t before = 0;
    /// Where the next piece is due in `song`, and where the last one would have gone on.
    double due = 0;
    size_t onward = NONE;
    bool over = false;
    /// Between the two steps: the right length, not yet the right pitch.
    std::vector<float> mid;
    double place = 0;
    std::unique_ptr<Tape> tape;
    /// The last few frames played plainly, for the taps that reach back when the tape starts.
    std::vector<float> last;
    std::vector<Room> rooms;
    std::vector<float> out;
    size_t given = 0;
    std::vector<float> ahead, near_;
    std::shared_ptr<std::atomic<double>> clock;
    static constexpr size_t NONE = SIZE_MAX;

    size_t have() const { return song.size() / c; }

    /// Reads on until `frames` are there. False once the song has run out.
    bool need(size_t frames) {
        while (!over && have() < frames) {
            const size_t old = song.size(), want = frames - have();
            song.resize(old + want * c);
            const size_t got = inner->read(song.data() + old, want);
            song.resize(old + got * c);
            if (got < want && inner->buffering()) return false;
            over = got < want;
        }
        return have() >= frames;
    }
    void forget() {
        const size_t keep = std::min({(size_t)due, onward, have()});
        // In larger steps, so the rest is not moved for every piece.
        if (keep > 8192) {
            song.erase(song.begin(), song.begin() + keep * c);
            before += keep;
            due -= (double)keep;
            if (onward != NONE) onward -= keep;
        }
    }
    void add(size_t from, size_t to) { mid.insert(mid.end(), song.begin() + from * c, song.begin() + to * c); }

    /// Adds the next piece of the song to `mid`, at `speed` and at its own pitch.
    bool stretch(float speed) {
        if (std::abs(speed - 1) < 1e-4f) {
            // Carries on from where the last overlapped piece stopped, so nothing clicks.
            const size_t from = onward != NONE ? onward : (size_t)due;
            if (!need(from + 512) && !over) return false;
            onward = NONE;
            const size_t to = std::min(from + 512, have());
            if (to <= from) return false;
            add(from, to);
            due = (double)to;
            forget();
            return true;
        }
        auto frames = [&](float ms) { return (size_t)(ms * rate / 1000); };
        // Longer pieces when slowed down, shorter when sped up: fewer repeats, fewer gaps.
        const size_t piece = frames(std::clamp(90 - 30 * (speed - .5f), 45.f, 90.f)), lap = frames(12), reach = frames(16);
        const size_t from = (size_t)due;
        if (onward == NONE) onward = from;
        if (!need(std::max(from + reach + piece, onward + lap))) {
            if (!over) return false;
            // The end: what is left is played as it is.
            const size_t rest = std::min(onward, have());
            onward = NONE;
            add(rest, have());
            due = (double)have();
            return rest < have();
        }
        // The place near `due` that looks most like what would have come next.
        auto sum = [&](size_t frame) { float s = 0; for (size_t n = 0; n < c; n++) s += song[frame * c + n]; return s; };
        ahead.resize((lap + 1) / 2);
        for (size_t i = 0; i < ahead.size(); i++) ahead[i] = sum(onward + i * 2);
        near_.resize(reach + lap);
        for (size_t i = 0; i < near_.size(); i++) near_[i] = sum(from + i);
        float best = std::numeric_limits<float>::lowest();
        size_t shift = 0;
        for (size_t offset = 0; offset < reach; offset++) {
            float like = 0, power = 1e-6f;
            for (size_t i = 0; i < ahead.size(); i++) {
                const float b = near_[offset + i * 2];
                like += ahead[i] * b;
                power += b * b;
            }
            const float score = like / std::sqrt(power);
            if (score > best) { best = score; shift = offset; }
        }
        const size_t start = from + shift;
        for (size_t i = 0; i < lap; i++) {
            const float mix = (float)i / lap;
            for (size_t n = 0; n < c; n++) mid.push_back(song[(onward + i) * c + n] * (1 - mix) + song[(start + i) * c + n] * mix);
        }
        add(start + lap, start + piece - lap);
        onward = start + piece - lap;
        due += (double)speed * (double)(piece - lap);
        forget();
        return true;
    }

    /// Fills `out` with the next moment of sound.
    bool fill() {
        out.clear();
        given = 0;
        const float speed = speed_now, tape_speed = tape_now, reverb = reverb_now, shift = std::pow(2.f, pitch_now / 12);
        const float length = speed / shift, pace = tape_speed * shift;
        if (std::abs(pace - 1) < 1e-4f) {
            if (tape) {
                // Back to the plain song from the frame the tape had reached.
                tape.reset();
                const size_t reached = ((size_t)std::llround(place) + BACK) * c;
                mid.erase(mid.begin(), mid.begin() + std::min(reached, mid.size()));
                place = 0;
            }
            while (mid.empty()) if (!stretch(length)) return false;
            const size_t back = last.size();
            last.insert(last.end(), mid.begin(), mid.end());
            last.erase(last.begin(), last.end() - back);
            out.swap(mid);
        } else {
            if (!tape) {
                mid.insert(mid.begin(), last.begin(), last.end());
                place = 0;
            }
            if (!tape || std::abs(tape->rate - pace) > 1e-4f) tape = std::make_unique<Tape>(pace);
            auto enough = [&] { return mid.size() >= ((size_t)place + TAPS + 1) * c; };
            while (!enough()) if (!stretch(length)) return false;
            while (enough() && out.size() < 2048 * c) {
                const size_t frame = (size_t)place;
                const float part = (float)(place - (double)frame) * PHASES;
                const size_t phase = (size_t)part;
                const float blend = part - (float)phase;
                const float *a = &tape->table[phase * TAPS], *b = a + TAPS, *from = &mid[frame * c];
                float taps[TAPS];
                for (size_t t = 0; t < TAPS; t++) taps[t] = a[t] + (b[t] - a[t]) * blend;
                for (size_t n = 0; n < c; n++) {
                    float y = 0;
                    for (size_t t = 0; t < TAPS; t++) y += from[t * c + n] * taps[t];
                    out.push_back(y);
                }
                place += pace;
            }
            const size_t done = std::min((size_t)place, mid.size() / c);
            mid.erase(mid.begin(), mid.begin() + done * c);
            place -= (double)done;
        }
        if (reverb > 0) {
            if (rooms.empty()) for (unsigned n = 0; n < c; n++) rooms.emplace_back(rate, n);
            for (size_t i = 0; i < out.size(); i++) out[i] = out[i] * (1 - reverb * .35f) + rooms[i % c].next(out[i]) * reverb;
        } else rooms.clear();
        const double waiting = (double)(mid.size() / c) * length;
        const double heard = (double)before + (onward != NONE ? (double)onward : due) - waiting;
        *clock = std::max(heard, 0.) / rate;
        return true;
    }

public:
    Effects(std::unique_ptr<Source> song, std::shared_ptr<std::atomic<double>> clock) : inner(std::move(song)), clock(std::move(clock)) {
        channels = std::max(inner->channels, 1u);
        rate = inner->rate;
        c = channels;
        last.resize(BACK * c);
    }
    size_t read(float *to, size_t frames) override {
        size_t done = 0;
        while (done < frames) {
            if (given == out.size() && !fill()) break;
            const size_t n = std::min(frames - done, (out.size() - given) / c);
            std::copy_n(out.data() + given, n * c, to + done * c);
            given += n * c;
            done += n;
        }
        return done;
    }
    bool buffering() const override { return inner->buffering(); }
    void seek(double seconds) override {
        inner->seek(seconds);
        song.clear();
        mid.clear();
        out.clear();
        rooms.clear();
        std::fill(last.begin(), last.end(), 0.f);
        tape.reset();
        given = 0;
        due = place = 0;
        onward = NONE;
        over = false;
        before = (size_t)(seconds * rate);
        *clock = seconds;
    }
};

using Filter = std::array<float, 5>;
/// Both from the "Audio EQ Cookbook": a bell around one frequency, and a shelf below one.
Filter peak(float rate, float frequency, float gain) {
    const float a = std::pow(10.f, gain / 40), w = 2 * PI * std::min(frequency, rate * .45f) / rate, alpha = std::sin(w) / 2;
    const float a0 = 1 + alpha / a;
    return {(1 + alpha * a) / a0, -2 * std::cos(w) / a0, (1 - alpha * a) / a0, -2 * std::cos(w) / a0, (1 - alpha / a) / a0};
}
Filter shelf(float rate, float frequency, float gain) {
    const float a = std::pow(10.f, gain / 40), w = 2 * PI * std::min(frequency, rate * .45f) / rate, cos = std::cos(w);
    const float k = 2 * std::sqrt(a) * std::sin(w) / std::numbers::sqrt2_v<float>;
    const float a0 = (a + 1) + (a - 1) * cos + k;
    return {a * ((a + 1) - (a - 1) * cos + k) / a0, 2 * a * ((a - 1) - (a + 1) * cos) / a0, a * ((a + 1) - (a - 1) * cos - k) / a0,
            -2 * ((a - 1) + (a + 1) * cos) / a0, ((a + 1) + (a - 1) * cos - k) / a0};
}

class Equalizer : public Source {
    std::unique_ptr<Source> inner;
    uint32_t seen = changes - 1;
    std::vector<Filter> filters;
    /// Two delayed values per band, for each channel.
    std::vector<std::array<std::array<float, 2>, 5>> memory;
    /// `limit` turns down only the moments that would clip, then eases back.
    float level = 1, limit = 1, release = 0;

    void tune() {
        float gains[5], boost = 0;
        bool flat = reverb_now <= 0;
        for (int i = 0; i < 5; i++) {
            gains[i] = gains_now[i] + (i == 0 ? bass_now.load() : 0);
            boost = std::max(boost, gains[i]);
            flat = flat && gains[i] == 0;
        }
        filters.clear();
        if (!flat) filters = {shelf((float)rate, 105, gains[0]), peak((float)rate, 230, gains[1]), peak((float)rate, 910, gains[2]),
                              peak((float)rate, 3600, gains[3]), peak((float)rate, 14000, gains[4])};
        // Make room for half of the biggest boost. Turning down by all of it left the boosted
        // band no louder than before; the limiter catches the peaks that remain.
        level = std::pow(10.f, -boost / 40);
        release = 1 - std::exp(-1 / (.25f * rate * channels));
        memory.assign(channels, {});
    }

public:
    explicit Equalizer(std::unique_ptr<Source> song) : inner(std::move(song)) {
        channels = inner->channels;
        rate = inner->rate;
    }
    size_t read(float *out, size_t frames) override {
        if (const uint32_t now = changes; now != seen) {
            seen = now;
            tune();
        }
        frames = inner->read(out, frames);
        if (filters.empty()) return frames;
        for (size_t i = 0; i < frames * channels; i++) {
            float x = out[i] * level;
            auto &held = memory[i % channels];
            for (size_t band = 0; band < 5; band++) {
                auto &[b0, b1, b2, a1, a2] = filters[band];
                auto &z = held[band];
                const float y = b0 * x + z[0];
                z[0] = b1 * x - a1 * y + z[1];
                z[1] = b2 * x - a2 * y;
                x = y;
            }
            if (std::abs(x) * limit > .98f) limit = .98f / std::abs(x);
            else limit += (1 - limit) * release;
            out[i] = x * limit;
        }
        return frames;
    }
    bool buffering() const override { return inner->buffering(); }
    void seek(double seconds) override {
        inner->seek(seconds);
        seen = changes - 1;
    }
};
}

std::unique_ptr<Source> with_effects(std::unique_ptr<Source> song, std::shared_ptr<std::atomic<double>> clock) {
    return std::make_unique<Effects>(std::move(song), std::move(clock));
}
std::unique_ptr<Source> with_equalizer(std::unique_ptr<Source> song) {
    return std::make_unique<Equalizer>(std::move(song));
}
