// How loud a song is, and what the visualizer sees of it.
#include "audio.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <complex>
#include <mutex>
#include <numbers>

static constexpr double PI = std::numbers::pi;

/// The change in level that brings a song to -14 LUFS, measured as in ITU-R BS.1770. Twelve short
/// pieces spread over the song are enough, and take a few milliseconds instead of a whole read.
float level_gain(Source &song) {
    const unsigned width = song.channels;
    const double rate = song.rate, length = song.length();
    // The standard's two filters: a lift of the highs, then a cut of the deepest lows.
    struct Biquad { double b0, b1, b2, a1, a2; };
    auto lift = [&] {
        const double k = std::tan(PI * 1681.974450955533 / rate), q = .7071752369554196, high = std::pow(10, 3.999843853973347 / 20), band = std::pow(high, .4996667741545416), a0 = 1 + k / q + k * k;
        return Biquad{(high + band * k / q + k * k) / a0, 2 * (k * k - high) / a0, (high - band * k / q + k * k) / a0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0};
    }();
    auto cut = [&] {
        const double k = std::tan(PI * 38.13547087602444 / rate), q = .5003270373238773, a0 = 1 + k / q + k * k;
        return Biquad{1, -2, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0};
    }();
    constexpr double PIECE = 2.4;
    const int pieces = length > PIECE * 12 ? 12 : 1;
    const size_t tenth = std::max<size_t>(1, (size_t)(rate / 10));
    std::vector<float> sound(tenth * width);
    std::vector<double> blocks;
    double peak = 0;
    for (int piece = 0; piece < pieces; piece++) {
        if (pieces > 1) song.seek((length - PIECE) * (piece + .5) / pieces);
        std::vector<std::array<double, 4>> held(width);
        double last[4]{};
        for (int part = 0; pieces == 1 ? part < 300 : part < (int)(PIECE * 10); part++) {
            if (song.read(sound.data(), tenth) < tenth) break;
            double power = 0;
            for (size_t i = 0; i < sound.size(); i++) {
                auto &z = held[i % width];
                const double x = sound[i];
                peak = std::max(peak, std::abs(x));
                const double y = lift.b0 * x + z[0];
                z[0] = lift.b1 * x - lift.a1 * y + z[1];
                z[1] = lift.b2 * x - lift.a2 * y;
                const double out = cut.b0 * y + z[2];
                z[2] = cut.b1 * y - cut.a1 * out + z[3];
                z[3] = cut.b2 * y - cut.a2 * out;
                power += out * out;
            }
            // A mono song plays from both speakers.
            last[part % 4] = power / tenth * (width == 1 ? 2 : 1);
            if (part >= 3) blocks.push_back((last[0] + last[1] + last[2] + last[3]) / 4);
        }
    }
    // Silence does not count, nor what is far quieter than the rest.
    auto mean = [&](double above) {
        double sum = 0;
        size_t count = 0;
        for (double block : blocks) if (block > above) sum += block, count++;
        return count ? sum / count : 0;
    };
    const double floor = std::pow(10, (-70 + .691) / 10), loud = mean(std::max(floor, mean(floor) / 10));
    if (loud <= 0 || peak <= 0) return 1;
    const double gain = std::pow(10, (-14 - (-.691 + 10 * std::log10(loud))) / 20);
    // A quiet song is raised only as far as its peaks allow.
    return (float)std::clamp(std::min(gain, std::max(1., .97 / peak)), .15, 4.);
}

/// 64 bands from low to high, each 0 to 255.
std::array<uint8_t, 64> bands_of(const std::array<float, 2048> &sound, double rate) {
    constexpr size_t N = 2048;
    static const auto window = [] {
        std::array<float, N> w;
        for (size_t i = 0; i < N; i++) w[i] = (float)(.5 - .5 * std::cos(2 * PI * i / N));
        return w;
    }();
    static const auto turns = [] {
        std::array<std::complex<float>, N / 2> t;
        for (size_t i = 0; i < N / 2; i++) t[i] = std::polar(1.f, (float)(-2 * PI * i / N));
        return t;
    }();
    std::array<std::complex<float>, N> a;
    for (size_t i = 0, j = 0; i < N; i++) {
        a[j] = sound[i] * window[i];
        size_t bit = N / 2;
        for (; j & bit; bit /= 2) j ^= bit;
        j |= bit;
    }
    for (size_t size = 2; size <= N; size *= 2)
        for (size_t start = 0; start < N; start += size)
            for (size_t k = 0; k < size / 2; k++) {
                const auto odd = a[start + k + size / 2] * turns[k * (N / size)], even = a[start + k];
                a[start + k] = even + odd;
                a[start + k + size / 2] = even - odd;
            }
    std::array<uint8_t, 64> out;
    for (size_t band = 0; band < 64; band++) {
        auto edge = [&](size_t n) { return 35 * std::pow(16000. / 35, n / 64.) * N / rate; };
        const double from = edge(band), to = edge(band + 1);
        double most = 0;
        // The lowest bands are narrower than one step of the transform, so they share between two.
        if (to - from < 1) {
            const size_t at = (size_t)from;
            most = std::lerp(std::abs(a[at]), std::abs(a[at + 1]), (float)(from - at));
        } else for (size_t i = (size_t)from; i < std::min((size_t)to + 1, N / 2); i++) most = std::max(most, (double)std::abs(a[i]));
        // Highs are always fainter in music; this evens them out for the eye.
        const double level = 20 * std::log10(most / (N / 4) + 1e-9) + band * .32;
        out[band] = (uint8_t)std::clamp((level + 62) / 56 * 255, 0., 255.);
    }
    return out;
}
