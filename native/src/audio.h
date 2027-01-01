// Playing a song: reading the file, effects, equalizer and the sound card.
#pragma once
#include "common.h"
#include <array>
#include <atomic>
#include <complex>
#include <memory>

struct Source {
    unsigned channels = 2, rate = 44100;
    virtual ~Source() = default;
    /// A short read means EOF unless the realtime decoder is still buffering.
    virtual size_t read(float *out, size_t frames) = 0;
    virtual bool buffering() const { return false; }
    virtual void seek(double seconds) = 0;
    /// In seconds, or 0 when it is not known.
    virtual double length() { return 0; }
};
std::unique_ptr<Source> open_song(const fs::path &file, bool realtime = false);

void set_effects(float speed, float tape, float pitch, float reverb, float bass);
void set_equalizer(const float (&gains)[5]);

/// Speed, pitch and reverb. `clock` is the place in the song that is heard now.
std::unique_ptr<Source> with_effects(std::unique_ptr<Source> song, std::shared_ptr<std::atomic<double>> clock);
std::unique_ptr<Source> with_equalizer(std::unique_ptr<Source> song);
/// Live Opus encoding for cached streams. Tests can count encoded packet bytes.
std::unique_ptr<Source> with_bitrate(std::unique_ptr<Source> song, size_t *bytes = nullptr);
void audio_quality(int kbps);

/// `fade` is for "load": the song before goes on under the new one for that many seconds.
json play(const std::string &action, const fs::path &file, double value, double fade = 0, bool cached = false);
/// Plays every song equally loud from now on, or as it was made.
void even_loudness(bool on);
float level_gain(Source &song);
/// What is heard right now, for the visualizer.
std::array<uint8_t, 64> spectrum();
std::array<uint8_t, 64> bands_of(const std::array<float, 2048> &sound, double rate);
/// The same for cava's bars: `bars` for the left speaker, then as many for the right one, before its scaling.
std::vector<int> cava(size_t bars);
/// The web view's process, which those two listen to while the page plays a song by itself.
void page_sound(unsigned process);
/// `both` holds the left speaker in its real part and the right one in the other.
std::vector<int> cava_bands(const std::vector<std::complex<float>> &both, size_t bars, double rate);
/// How many frames that takes.
size_t cava_reach(double rate);
